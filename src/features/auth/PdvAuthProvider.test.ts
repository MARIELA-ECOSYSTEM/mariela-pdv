/**
 * F.7 (D-01) — sessão no PdvAuthProvider REAL (jsdom, sem backend): `fetch`
 * falso; nenhuma chamada real é feita.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarCofreSessao } from "@/lib/cofre-sessao";
import { criarTransporteFalso, type CredencialFalsa } from "@/lib/cofre-sessao.fake";
import {
  AVISO_COFRE_INDISPONIVEL,
  PdvTokenStorage,
  _redefinirSessaoParaTestes,
} from "@/lib/pdv-token-storage";
import { PdvApiClient, _resetRefreshState } from "@/services/api/client";
import { PdvAuthProvider } from "./PdvAuthProvider";
import { usePdvAuth } from "./pdv-auth-context";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Fase 8.5 (E-09) — aviso de cofre indisponível (sonner) observado sem renderizar o Toaster.
const avisos = vi.hoisted(() => ({ warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: { warning: avisos.warning } }));

const VENDEDOR = { id: "v1", nome: "Vendedora Teste", codigo: "VEN-0001" };

function resposta(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let atual: ReturnType<typeof usePdvAuth> | undefined;

function Sonda() {
  atual = usePdvAuth();
  return null;
}

async function montar() {
  container = document.createElement("div");
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container!);
    root.render(createElement(PdvAuthProvider, null, createElement(Sonda)));
  });
  // Deixa a restauração (GET /auth/me + refresh) terminar.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  localStorage.clear();
  _resetRefreshState();
  atual = undefined;
  PdvTokenStorage.setTokens("access", "refresh");
  localStorage.setItem("mariela-pdv.vendedor", JSON.stringify(VENDEDOR));
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("restauração da sessão ao abrir o PDV", () => {
  it("backend fora do ar (falha de rede): mantém a sessão conhecida, sem logout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    await montar();

    expect(atual?.status).toBe("autenticado");
    expect(atual?.vendedor?.nome).toBe(VENDEDOR.nome);
    expect(PdvTokenStorage.getAccessToken()).toBe("access");
  });

  it("token expirado e rede caindo no refresh: mantém a sessão, sem logout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/auth/refresh")) throw new TypeError("Failed to fetch");
        return resposta({}, 401);
      }),
    );

    await montar();

    expect(atual?.status).toBe("autenticado");
    expect(PdvTokenStorage.getRefreshToken()).toBe("refresh");
  });

  it("refresh recusado pelo backend: encerra a sessão", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta({}, 401)),
    );

    await montar();

    expect(atual?.status).toBe("deslogado");
    expect(PdvTokenStorage.getAccessToken()).toBeNull();
  });
});

describe("durante a operação", () => {
  it("falha de rede no refresh de uma chamada: a vendedora continua autenticada (tela e carrinho preservados)", async () => {
    let tokenValido = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/auth/refresh")) throw new TypeError("Failed to fetch");
        if (url.endsWith("/auth/me")) return resposta({ data: VENDEDOR });
        return tokenValido ? resposta({ data: [] }) : resposta({}, 401);
      }),
    );
    await montar();
    expect(atual?.status).toBe("autenticado");

    tokenValido = false; // o access token expira durante o uso
    await act(async () => {
      await expect(PdvApiClient.get("/api/v1/pdv/produtos")).rejects.toMatchObject({
        code: "SESSAO_NAO_RENOVADA",
      });
    });

    expect(atual?.status).toBe("autenticado");
    expect(atual?.erro).toBeNull();
    expect(PdvTokenStorage.getAccessToken()).toBe("access");
  });
});

describe("Fase 8.5 (E-09) — sessão no cofre nativo", () => {
  const ACCESS = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ2MSJ9.YXNzaW5hdHVyYQ";
  const REFRESH = "refresh_sintetico_0123456789abcdefghij";

  it("ao abrir o PDV, a sessão gravada no cofre é restaurada (sem localStorage)", async () => {
    const credencial: CredencialFalsa = {
      conteudo: JSON.stringify({ v: 1, accessToken: ACCESS, refreshToken: REFRESH }),
    };
    _redefinirSessaoParaTestes(criarCofreSessao(criarTransporteFalso(credencial)));
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url.endsWith("/auth/me")).toBe(true);
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${ACCESS}`);
      return resposta({ data: VENDEDOR });
    });
    vi.stubGlobal("fetch", fetch);

    await montar();

    expect(atual?.status).toBe("autenticado");
    expect(PdvTokenStorage.getAccessToken()).toBe(ACCESS);
    expect(JSON.stringify({ ...localStorage })).not.toContain(ACCESS);
  });

  it("login com o cofre indisponível: entra, avisa (sem dados da sessão) e não usa localStorage", async () => {
    const transporte = criarTransporteFalso();
    _redefinirSessaoParaTestes(criarCofreSessao(transporte));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        resposta({ data: { accessToken: ACCESS, refreshToken: REFRESH, vendedor: VENDEDOR } }),
      ),
    );
    localStorage.removeItem("mariela-pdv.vendedor");
    await montar();
    expect(atual?.status).toBe("deslogado");

    transporte.falharCom = "COFRE_INDISPONIVEL";
    await act(async () => {
      expect(await atual!.entrar("VEN-0001", "senha-sintetica")).toBe(true);
    });

    expect(atual?.status).toBe("autenticado");
    expect(avisos.warning).toHaveBeenCalledWith(AVISO_COFRE_INDISPONIVEL);
    expect(AVISO_COFRE_INDISPONIVEL).not.toContain(ACCESS);
    expect(JSON.stringify({ ...localStorage })).not.toContain(REFRESH);
  });

  it("logout apaga a credencial do cofre", async () => {
    const credencial: CredencialFalsa = {
      conteudo: JSON.stringify({ v: 1, accessToken: ACCESS, refreshToken: REFRESH }),
    };
    _redefinirSessaoParaTestes(criarCofreSessao(criarTransporteFalso(credencial)));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/auth/me") ? resposta({ data: VENDEDOR }) : resposta({}, 204),
      ),
    );
    await montar();
    expect(atual?.status).toBe("autenticado");

    await act(async () => {
      atual!.sair();
      await PdvTokenStorage.aguardarPersistencia();
    });

    expect(atual?.status).toBe("deslogado");
    expect(credencial.conteudo).toBeNull();
  });
});
