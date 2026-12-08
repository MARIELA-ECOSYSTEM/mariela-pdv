/**
 * Aviso de atualização no login (jsdom). `getVersion` do Tauri, o `fetch` e o
 * opener são falsos: nenhuma consulta real ao GitHub, nada é baixado ou aberto.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ getVersion: vi.fn(), openUrl: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: tauri.getVersion }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: tauri.openUrl }));

import { PREFIXO_DOWNLOAD_PDV, type DependenciasAtualizacao } from "@/lib/atualizacao";
import { useAtualizacao } from "@/features/atualizacao/useAtualizacao";
import { AtualizacaoStatus } from "./AtualizacaoStatus";
import { LoginFormulario } from "./LoginFormulario";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeEach(() => {
  tauri.getVersion.mockReset();
  tauri.openUrl.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Opcoes = Parameters<typeof useAtualizacao>[0];

/** Tela mínima: o formulário de login REAL + o aviso, como em routes/login.tsx. */
function Tela({ opcoes, onEntrar }: { opcoes: Opcoes; onEntrar: (c: string, s: string) => void }) {
  const status = useAtualizacao(opcoes);
  return createElement(
    "div",
    null,
    createElement(LoginFormulario, { carregando: false, erro: null, onEntrar }),
    createElement(AtualizacaoStatus, { status }),
  );
}

async function montar(opcoes: Opcoes, onEntrar = vi.fn()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container!);
    root.render(createElement(Tela, { opcoes, onEntrar }));
  });
  return onEntrar;
}

/** Deixa as promessas pendentes terminarem (consulta falsa resolvida). */
const aguardar = () => act(async () => new Promise((r) => setTimeout(r, 0)));

const sel = (nome: string) => document.querySelector(`[data-atualizacao="${nome}"]`);
const texto = (nome: string) => sel(nome)?.textContent?.replace(/\s+/g, " ").trim() ?? null;

function json(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), { status });
}

function deps(
  buscar: DependenciasAtualizacao["buscar"],
  instalada = "0.1.2",
): DependenciasAtualizacao {
  return { obterVersaoInstalada: async () => instalada, buscar };
}

const INSTALADOR = {
  name: "MARIELA.PDV_0.1.3_x64-setup.exe",
  browser_download_url: `${PREFIXO_DOWNLOAD_PDV}v0.1.3/MARIELA.PDV_0.1.3_x64-setup.exe`,
};

function digitar(input: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function entrarComDados() {
  digitar(document.getElementById("login") as HTMLInputElement, "VEN-0001");
  digitar(document.getElementById("senha") as HTMLInputElement, "segredo-teste");
  const botao = document.querySelector('button[type="submit"]') as HTMLButtonElement;
  expect(botao.disabled).toBe(false);
  await act(async () => botao.click());
}

describe("aviso de atualização no login", () => {
  it("verificando: mostra o estado enquanto a consulta está em andamento", async () => {
    await montar({ desativado: false, dependencias: deps(() => new Promise(() => {})) });
    expect(texto("verificando")).toBe("Verificando atualizações...");
  });

  it("1. atualizado: 'Você está na versão mais recente (vX.Y.Z).'", async () => {
    await montar({
      desativado: false,
      dependencias: deps(async () => json({ tag_name: "v0.1.2", assets: [INSTALADOR] })),
    });
    await aguardar();
    expect(texto("atualizado")).toBe("Você está na versão mais recente (v0.1.2).");
    expect(sel("baixar")).toBeNull();
  });

  it("2. nova versão: informa qual é e abre o instalador do PDV só no clique", async () => {
    await montar({
      desativado: false,
      dependencias: deps(async () => json({ tag_name: "v0.1.3", assets: [INSTALADOR] })),
    });
    await aguardar();
    expect(texto("disponivel")).toContain("Nova versão disponível: v0.1.3 (atual: v0.1.2)");
    expect(tauri.openUrl).not.toHaveBeenCalled(); // nada abre sozinho
    await act(async () => (sel("baixar") as HTMLButtonElement).click());
    expect(tauri.openUrl).toHaveBeenCalledTimes(1);
    expect(tauri.openUrl).toHaveBeenCalledWith(INSTALADOR.browser_download_url);
  });

  it("3. instalada superior à publicada: continua 'mais recente'", async () => {
    await montar({
      desativado: false,
      dependencias: deps(async () => json({ tag_name: "v0.1.1", assets: [INSTALADOR] })),
    });
    await aguardar();
    expect(texto("atualizado")).toBe("Você está na versão mais recente (v0.1.2).");
  });

  it("4/5/6. falha (rede, timeout ou resposta inválida): aviso discreto e 'Tentar novamente'", async () => {
    let chamadas = 0;
    await montar({
      desativado: false,
      dependencias: deps(async () => {
        chamadas += 1;
        if (chamadas === 1) throw new TypeError("Failed to fetch");
        return json({ tag_name: "v0.1.2" });
      }),
    });
    await aguardar();
    expect(sel("erro")?.getAttribute("role")).toBe("alert");
    expect(texto("erro")).toContain("Não foi possível verificar se há uma nova versão agora.");
    await act(async () => (sel("tentar-novamente") as HTMLButtonElement).click());
    await aguardar();
    expect(chamadas).toBe(2);
    expect(texto("atualizado")).toBe("Você está na versão mais recente (v0.1.2).");
  });

  it("7. a consulta NÃO impede o login — nem pendente, nem com falha", async () => {
    // Pendente para sempre:
    let onEntrar = await montar({
      desativado: false,
      dependencias: deps(() => new Promise(() => {})),
    });
    await entrarComDados();
    expect(onEntrar).toHaveBeenCalledTimes(1);
    expect(sel("verificando")).not.toBeNull();
    act(() => root?.unmount());
    container?.remove();

    // Com falha:
    onEntrar = await montar({
      desativado: false,
      dependencias: deps(async () => {
        throw new TypeError("offline");
      }),
    });
    await aguardar();
    expect(sel("erro")).not.toBeNull();
    await entrarComDados();
    expect(onEntrar).toHaveBeenCalledTimes(1);
  });

  it("8. a versão exibida é a do executável (getVersion do Tauri), não de outro arquivo", async () => {
    tauri.getVersion.mockResolvedValue("9.8.7"); // valor-sentinela: só pode vir do getVersion
    const fetchFalso = vi.fn(async () => json({ message: "Not Found" }, 404));
    vi.stubGlobal("fetch", fetchFalso);
    await montar({ desativado: false }); // dependências PADRÃO do hook
    await aguardar();
    expect(tauri.getVersion).toHaveBeenCalledTimes(1);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(texto("atualizado")).toBe("Você está na versão mais recente (v9.8.7).");
  });

  it("8b. getVersion lê a versão do app: tauri.conf.json e Cargo.toml estão iguais", () => {
    const conf = JSON.parse(
      readFileSync(resolve(process.cwd(), "src-tauri/tauri.conf.json"), "utf8"),
    );
    const cargo = readFileSync(resolve(process.cwd(), "src-tauri/Cargo.toml"), "utf8");
    const versaoCargo = /^version\s*=\s*"([^"]+)"/m.exec(cargo)?.[1];
    expect(conf.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(versaoCargo).toBe(conf.version);
  });

  it("modo mock (desenvolvimento isolado): nada é consultado e nada aparece, como no Backoffice", async () => {
    const fetchFalso = vi.fn();
    vi.stubGlobal("fetch", fetchFalso);
    await montar({ desativado: true });
    await aguardar();
    expect(fetchFalso).not.toHaveBeenCalled();
    expect(tauri.getVersion).not.toHaveBeenCalled();
    expect(document.querySelector("[data-atualizacao]")).toBeNull();
  });

  it("link de instalador fora das releases do PDV nunca é aberto", async () => {
    await montar({
      desativado: false,
      dependencias: deps(async () =>
        json({
          tag_name: "v0.1.3",
          assets: [
            { name: "x-setup.exe", browser_download_url: "https://exemplo.com/x-setup.exe" },
          ],
        }),
      ),
    });
    await aguardar();
    expect(texto("disponivel")).toContain("v0.1.3");
    expect(sel("baixar")).toBeNull();
    expect(tauri.openUrl).not.toHaveBeenCalled();
  });
});
