/**
 * F.7 (D-01) — venda × refresh de sessão. SIMULADO: controle de venda real
 * sobre `vendasApi`/`PdvApiClient` reais e um `fetch` falso (sem backend, sem
 * HTTP real). O backend falso registra vendas por idempotencyKey.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { PdvTokenStorage } from "@/lib/pdv-token-storage";
import {
  CODIGO_SESSAO_NAO_RENOVADA,
  MENSAGEM_SESSAO_NAO_RENOVADA,
  _resetRefreshState,
  onSessaoExpirada,
} from "@/services/api/client";
import { vendasApi } from "@/services/api/vendas.api";
import type { PdvVendaPayload } from "@/types/venda";
import { criarControleVenda } from "./controle-venda";
import { MENSAGEM_SAIDA_DESCONHECIDA, motivoBloqueioSaida } from "./protecao-saida";

const PAYLOAD: PdvVendaPayload = {
  itens: [{ produtoId: "p1", varianteId: "v1", tamanhoId: "t1", quantidade: 1 }],
  pagamentos: [{ forma: "DINHEIRO", valor: 10 }],
} as PdvVendaPayload;
const RESUMO = { itens: [], total: 10 };

function resposta(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Backend falso: access token "valido" autoriza; "expirado" recebe 401. O
 * refresh obedece a `refreshFalha` (rede) ou devolve um token válido.
 */
function criarBackend() {
  const estado = {
    refreshFalha: false,
    perderRespostaDaVenda: false,
    vendas: new Map<string, string>(),
    chavesRecebidas: [] as string[],
  };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/auth/refresh")) {
      if (estado.refreshFalha) throw new TypeError("Failed to fetch");
      return resposta({ data: { accessToken: "valido", refreshToken: "refresh-2" } });
    }
    const autorizado =
      (init?.headers as Record<string, string> | undefined)?.["Authorization"] === "Bearer valido";
    if (!autorizado) return resposta({ message: "expirado" }, 401);
    const corpo = JSON.parse(String(init?.body)) as { idempotencyKey: string };
    estado.chavesRecebidas.push(corpo.idempotencyKey);
    const id = estado.vendas.get(corpo.idempotencyKey) ?? `venda-${estado.vendas.size + 1}`;
    estado.vendas.set(corpo.idempotencyKey, id);
    if (estado.perderRespostaDaVenda) {
      estado.perderRespostaDaVenda = false;
      throw new TypeError("Failed to fetch"); // registrou, mas a resposta não chegou
    }
    return resposta({ data: { id, codigo: `VENDA-${id}`, valorFinal: 10 } }, 201);
  });
  return { estado, fetchMock };
}

let backend: ReturnType<typeof criarBackend>;
let aviso: Mock<() => void>;
let cancelarAviso: () => void;
let chaves: number;

function novoControle() {
  return criarControleVenda({
    enviar: (p, chave) => vendasApi.criar(p, chave),
    gerarChave: () => `chave-${++chaves}`,
  });
}

beforeEach(() => {
  localStorage.clear();
  _resetRefreshState();
  PdvTokenStorage.setTokens("expirado", "refresh-1");
  backend = criarBackend();
  vi.stubGlobal("fetch", backend.fetchMock);
  aviso = vi.fn<() => void>();
  cancelarAviso = onSessaoExpirada(aviso);
  chaves = 0;
});

afterEach(() => {
  cancelarAviso();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("venda com sessão expirada e rede instável no refresh", () => {
  it("refresh válido: a venda segue normalmente com a mesma chave", async () => {
    const controle = novoControle();

    await controle.finalizar(PAYLOAD, RESUMO);

    expect(controle.tentativa).toMatchObject({ estado: "concluida", vendaId: "venda-1" });
    expect(backend.estado.chavesRecebidas).toEqual(["chave-1"]);
    expect(aviso).not.toHaveBeenCalled();
  });

  it("falha de rede no refresh: venda NÃO criada, sem logout, mensagem de conexão; repetição usa a mesma chave", async () => {
    backend.estado.refreshFalha = true;
    const controle = novoControle();

    await controle.finalizar(PAYLOAD, RESUMO);

    expect(controle.tentativa).toMatchObject({
      estado: "erro",
      idempotencyKey: "chave-1",
      mensagemErro: MENSAGEM_SESSAO_NAO_RENOVADA,
    });
    expect(backend.estado.vendas.size).toBe(0);
    // Sessão preservada: nenhum aviso de expiração e tokens intactos — a tela
    // (e o carrinho, que vive nela) continua montada.
    expect(aviso).not.toHaveBeenCalled();
    expect(PdvTokenStorage.getRefreshToken()).toBe("refresh-1");

    backend.estado.refreshFalha = false;
    await controle.finalizar(PAYLOAD, RESUMO); // "Tentar novamente"

    expect(controle.tentativa).toMatchObject({ estado: "concluida", idempotencyKey: "chave-1" });
    expect(backend.estado.vendas.size).toBe(1);
    expect(chaves).toBe(1);
  });

  it("resultado desconhecido + refresh sem rede: a pendência e a chave continuam; nenhuma venda em dobro", async () => {
    PdvTokenStorage.setTokens("valido", "refresh-1");
    backend.estado.perderRespostaDaVenda = true;
    const controle = novoControle();

    await controle.finalizar(PAYLOAD, RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "desconhecida", pendencia: "desconhecida" });
    expect(backend.estado.vendas.size).toBe(1); // registrou, sem confirmação

    // O token expira e a rede cai bem no refresh da repetição.
    PdvTokenStorage.setTokens("expirado");
    backend.estado.refreshFalha = true;
    await controle.finalizar(PAYLOAD, RESUMO);

    expect(controle.tentativa).toMatchObject({
      estado: "erro",
      pendencia: "desconhecida",
      idempotencyKey: "chave-1",
    });
    expect(motivoBloqueioSaida(controle.tentativa)).toBe(MENSAGEM_SAIDA_DESCONHECIDA);
    expect(aviso).not.toHaveBeenCalled();

    backend.estado.refreshFalha = false;
    await controle.finalizar(PAYLOAD, RESUMO);

    expect(controle.tentativa).toMatchObject({ estado: "concluida", vendaId: "venda-1" });
    expect(backend.estado.vendas.size).toBe(1);
    expect(new Set(backend.estado.chavesRecebidas)).toEqual(new Set(["chave-1"]));
  });

  it("refresh RECUSADO pelo backend: a sessão termina (logout) — comportamento mantido", async () => {
    backend.fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/auth/refresh") ? resposta({}, 401) : resposta({}, 401),
    );
    const controle = novoControle();

    await controle.finalizar(PAYLOAD, RESUMO);

    expect(aviso).toHaveBeenCalledTimes(1);
    expect(PdvTokenStorage.getAccessToken()).toBeNull();
    expect(controle.tentativa?.estado).toBe("erro");
    expect(controle.tentativa?.mensagemErro).not.toBe(MENSAGEM_SESSAO_NAO_RENOVADA);
    expect(CODIGO_SESSAO_NAO_RENOVADA).toBe("SESSAO_NAO_RENOVADA");
  });
});
