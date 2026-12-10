/**
 * Testes SIMULADOS (sem backend real): o controle de venda roda sobre o
 * `vendasApi`/`PdvApiClient` reais, e o `fetch` é substituído por um backend
 * falso que reproduz a idempotência de `VendasService.criar`:
 *   - mesma chave + MESMA operação → devolve a venda já registrada;
 *   - mesma chave + qualquer dado diferente (itens, pagamentos…) → 409
 *     `IDEMPOTENCY_KEY_CONFLICT`, com a venda gravada (Correção D1).
 * A "perda de resposta" simula o pior caso: o backend REGISTRA a venda e a
 * resposta não chega ao PDV (timeout/queda de rede).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PDV_REQUEST_TIMEOUT_MS, PDV_VENDA_TIMEOUT_MS } from "@/config/pdv.config";
import { PdvTokenStorage } from "@/lib/pdv-token-storage";
import { montarPagamentosParaEnvio } from "@/lib/pagamento";
import { PdvHttpError, _resetRefreshState } from "@/services/api/client";
import { vendasApi } from "@/services/api/vendas.api";
import type { PdvVendaPayload, PdvVendaTentativa } from "@/types/venda";
import {
  classificarFalhaVenda,
  criarControleVenda,
  mesmoPayload,
  pagamentosConferem,
  type ResumoVenda,
} from "./controle-venda";

type Falha = "perde-resposta" | "rede-antes" | "erro-500-antes" | "estoque";

interface CorpoVenda {
  idempotencyKey: string;
  itens: Array<{ produtoId: string; varianteId: string; quantidade: number }>;
  pagamentos: Array<{ forma: string; valor: number }>;
  [campo: string]: unknown;
}

function resposta(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function erroDeRede() {
  return new TypeError("Failed to fetch");
}

function criarBackendSimulado() {
  const vendas = new Map<
    string,
    {
      id: string;
      assinatura: string;
      pagamentos: Array<{ forma: string; valor: number }>;
      fiado: { valor: number; parcelas?: number } | undefined;
    }
  >();
  const corpos: CorpoVenda[] = [];
  const falhas: Falha[] = [];

  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const corpo = JSON.parse(init.body as string) as CorpoVenda;
    corpos.push(corpo);
    const falha = falhas.shift();

    // Falhas que acontecem ANTES de o backend registrar algo.
    if (falha === "rede-antes") throw erroDeRede();
    if (falha === "erro-500-antes") return resposta({ message: "boom" }, 500);
    if (falha === "estoque") {
      return resposta(
        {
          code: "VALIDATION_ERROR",
          message: "Dados inválidos.",
          errors: [
            { field: "quantidade", message: "Estoque insuficiente para Vestido. Disponível: 0." },
          ],
        },
        400,
      );
    }

    // Correção D1 — como o backend corrigido: a impressão digital é a operação INTEIRA (tudo menos a chave).
    const { idempotencyKey: _chave, ...operacao } = corpo;
    const assinatura = JSON.stringify(operacao);
    const existente = vendas.get(corpo.idempotencyKey);
    if (existente && existente.assinatura !== assinatura) {
      return resposta(
        {
          statusCode: 409,
          code: "IDEMPOTENCY_KEY_CONFLICT",
          message:
            "Esta chave de idempotência já foi usada para registrar uma venda com dados diferentes. Nada foi registrado agora.",
          errors: [],
          detalhes: {
            vendaRegistrada: {
              codigo: `VND-${existente.id}`,
              formaPagamento: existente.pagamentos[0]?.forma ?? "FIADO",
              valorFinal: 89.9,
              valorPendente: existente.fiado?.valor ?? 0,
              parcelasFiado: existente.fiado ? (existente.fiado.parcelas ?? 1) : 0,
              pagamentos: existente.pagamentos,
            },
          },
        },
        409,
      );
    }
    const venda = existente ?? {
      id: `venda-${vendas.size + 1}`,
      assinatura,
      pagamentos: corpo.pagamentos
        .filter((p) => p.forma !== "FIADO")
        .map((p) => ({ forma: p.forma, valor: p.valor })),
      fiado: corpo.pagamentos.find((p) => p.forma === "FIADO") as
        { valor: number; parcelas?: number } | undefined,
    };
    vendas.set(corpo.idempotencyKey, venda);

    // A venda FOI registrada, mas a resposta se perde no caminho.
    if (falha === "perde-resposta") throw erroDeRede();

    return resposta({
      data: {
        id: venda.id,
        codigo: `VND-${venda.id}`,
        valorFinal: 89.9,
        status: "concluida",
        pagamentos: venda.pagamentos,
        parcelas: venda.fiado
          ? Array.from({ length: venda.fiado.parcelas ?? 1 }, (_, i) => ({
              numero: i + 1,
              total: venda.fiado!.parcelas ?? 1,
              valor: 1,
              vencimento: "2027-01-01T00:00:00.000Z",
            }))
          : [],
      },
    });
  });

  return { vendas, corpos, falhas, fetchMock };
}

const RESUMO: ResumoVenda = { itens: [], total: 89.9 };

function payload(
  quantidade = 1,
  pagamentos: PdvVendaPayload["pagamentos"] = [{ forma: "PIX", valor: 89.9 }],
): PdvVendaPayload {
  return {
    itens: [{ produtoId: "p1", varianteId: "v1", tamanhoId: "t1", quantidade }],
    pagamentos,
  };
}

let backend: ReturnType<typeof criarBackendSimulado>;
let estados: Array<PdvVendaTentativa | null>;
let contadorChaves: number;

function novoControle() {
  return criarControleVenda({
    enviar: (p, chave) => vendasApi.criar(p, chave),
    gerarChave: () => `chave-${++contadorChaves}`,
    aoMudar: (t) => estados.push(t),
  });
}

beforeEach(() => {
  localStorage.clear();
  _resetRefreshState();
  PdvTokenStorage.setTokens("access", "refresh");
  backend = criarBackendSimulado();
  vi.stubGlobal("fetch", backend.fetchMock);
  estados = [];
  contadorChaves = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("idempotência da venda", () => {
  it("fluxo normal: uma venda, uma chave, confirmação oficial do backend", async () => {
    const controle = novoControle();

    await controle.finalizar(payload(), RESUMO);

    expect(controle.tentativa).toMatchObject({
      estado: "concluida",
      idempotencyKey: "chave-1",
      vendaId: "venda-1",
      codigo: "VND-venda-1",
      valorFinal: 89.9,
    });
    expect(backend.vendas.size).toBe(1);
  });

  it("resposta perdida depois de o backend registrar: resultado DESCONHECIDO e repetição com a MESMA chave não duplica", async () => {
    const controle = novoControle();
    backend.falhas.push("perde-resposta");

    await controle.finalizar(payload(), RESUMO);
    expect(controle.tentativa).toMatchObject({
      estado: "desconhecida",
      pendencia: "desconhecida",
      idempotencyKey: "chave-1",
    });
    expect(controle.tentativa?.mensagemErro).toMatch(/PODE ter sido registrada/);

    await controle.finalizar(payload(), RESUMO); // "Tentar novamente"

    expect(controle.tentativa).toMatchObject({ estado: "concluida", vendaId: "venda-1" });
    expect(controle.tentativa?.pendencia).toBeUndefined();
    expect(backend.corpos.map((c) => c.idempotencyKey)).toEqual(["chave-1", "chave-1"]);
    expect(backend.vendas.size).toBe(1);
  });

  it("falha de rede ANTES de registrar: a repetição com a mesma chave registra exatamente uma venda", async () => {
    const controle = novoControle();
    backend.falhas.push("rede-antes");

    await controle.finalizar(payload(), RESUMO);
    expect(controle.tentativa?.estado).toBe("desconhecida");
    expect(backend.vendas.size).toBe(0);

    await controle.finalizar(payload(), RESUMO);
    expect(controle.tentativa?.estado).toBe("concluida");
    expect(backend.vendas.size).toBe(1);
  });

  it("erro 5xx é tratado como resultado desconhecido (não gera chave nova)", async () => {
    const controle = novoControle();
    backend.falhas.push("erro-500-antes");

    await controle.finalizar(payload(), RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "desconhecida", idempotencyKey: "chave-1" });

    await controle.finalizar(payload(), RESUMO);
    expect(backend.corpos.map((c) => c.idempotencyKey)).toEqual(["chave-1", "chave-1"]);
  });

  it("duplo clique em concluir: só um envio sai", async () => {
    const controle = novoControle();

    const primeiro = controle.finalizar(payload(), RESUMO);
    const segundo = controle.finalizar(payload(), RESUMO);
    expect(primeiro).not.toBeNull();
    expect(segundo).toBeNull();
    await primeiro;

    expect(backend.fetchMock).toHaveBeenCalledTimes(1);
    expect(backend.vendas.size).toBe(1);
  });

  it("depois de concluída, a mesma venda não pode ser reenviada", async () => {
    const controle = novoControle();
    await controle.finalizar(payload(), RESUMO);

    expect(controle.finalizar(payload(), RESUMO)).toBeNull();
    expect(backend.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("voltar ao carrinho após resultado desconhecido mantém a chave e a pendência; finalizar de novo não duplica", async () => {
    const controle = novoControle();
    backend.falhas.push("perde-resposta");
    await controle.finalizar(payload(), RESUMO);

    controle.voltarAoCarrinho();
    expect(controle.tentativa).toMatchObject({
      estado: "rascunho",
      idempotencyKey: "chave-1",
      pendencia: "desconhecida",
    });
    // Sem resolução, "nova venda" não pode descartar a chave.
    expect(controle.iniciarNovaVenda()).toBe(false);

    await controle.finalizar(payload(), RESUMO);
    expect(controle.tentativa?.estado).toBe("concluida");
    expect(backend.vendas.size).toBe(1);
  });

  it("Correção D1 — carrinho editado depois de uma venda sem confirmação: NADA é enviado com a chave antiga; o estado pede a decisão", async () => {
    const controle = novoControle();
    backend.falhas.push("perde-resposta");
    await controle.finalizar(payload(1), RESUMO);
    controle.voltarAoCarrinho();

    // Vendedora altera a quantidade e finaliza de novo.
    expect(controle.finalizar(payload(2), RESUMO)).toBeNull();

    expect(controle.tentativa).toMatchObject({
      estado: "alterada",
      pendencia: "desconhecida",
      idempotencyKey: "chave-1",
    });
    expect(controle.tentativa?.mensagemErro).toMatch(/PODE ter sido registrada/);
    expect(backend.corpos).toHaveLength(1); // nenhum segundo envio
    expect(backend.vendas.size).toBe(1);
    expect(controle.iniciarNovaVenda()).toBe(false); // ainda sem resolução
  });

  it("Correção D1 — registrar a tela alterada como NOVA venda só por decisão explícita, com chave nova", async () => {
    const controle = novoControle();
    backend.falhas.push("perde-resposta");
    await controle.finalizar(payload(1), RESUMO);
    controle.voltarAoCarrinho();
    controle.finalizar(payload(2), RESUMO); // → alterada, nada enviado

    expect(controle.registrarComoNovaVenda()).toBe(true);
    expect(controle.tentativa).toBeNull();

    await controle.finalizar(payload(2), RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "concluida", idempotencyKey: "chave-2" });
    expect(backend.vendas.size).toBe(2);
  });

  it("chave só é renovada por decisão consciente após conflito (409 IDEMPOTENCY_KEY_CONFLICT)", async () => {
    const controle = novoControle();
    // Uma venda com a chave-1 já existe no backend com OUTRO pagamento (ex.: caixa trocado entre tentativas).
    backend.vendas.set("chave-1", {
      id: "venda-x",
      assinatura: "outra-operacao",
      pagamentos: [{ forma: "PIX", valor: 89.9 }],
      fiado: undefined,
    });
    await controle.finalizar(payload(1, [{ forma: "DINHEIRO", valor: 89.9 }]), RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "conflito", pendencia: "conflito" });
    controle.voltarAoCarrinho();
    expect(controle.finalizar(payload(1, [{ forma: "DINHEIRO", valor: 89.9 }]), RESUMO)).toBeNull();
    expect(controle.repetirOriginal()).toBeNull();

    expect(controle.registrarComoNovaVenda()).toBe(true);
    await controle.finalizar(payload(1, [{ forma: "DINHEIRO", valor: 89.9 }]), RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "concluida", idempotencyKey: "chave-2" });
  });

  it("registrarComoNovaVenda é recusado sem conflito (ex.: resultado apenas desconhecido)", async () => {
    const controle = novoControle();
    backend.falhas.push("perde-resposta");
    await controle.finalizar(payload(), RESUMO);

    expect(controle.registrarComoNovaVenda()).toBe(false);
    expect(controle.tentativa?.idempotencyKey).toBe("chave-1");
  });

  it("recusa do backend (4xx): nada foi criado, mensagem do backend é exibida e a chave é mantida para corrigir e reenviar", async () => {
    const controle = novoControle();
    backend.falhas.push("estoque");

    await controle.finalizar(payload(), RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "erro", idempotencyKey: "chave-1" });
    expect(controle.tentativa?.pendencia).toBeUndefined();
    expect(controle.tentativa?.mensagemErro).toMatch(/Estoque insuficiente/);

    controle.voltarAoCarrinho();
    await controle.finalizar(payload(), RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "concluida", idempotencyKey: "chave-1" });
    expect(backend.vendas.size).toBe(1);
  });

  it("recusa depois de um resultado desconhecido NÃO apaga a pendência", async () => {
    const controle = novoControle();
    backend.falhas.push("perde-resposta", "estoque");

    await controle.finalizar(payload(), RESUMO);
    await controle.finalizar(payload(), RESUMO);

    expect(controle.tentativa).toMatchObject({ estado: "erro", pendencia: "desconhecida" });
    expect(controle.iniciarNovaVenda()).toBe(false);
  });

  it("nova venda depois de concluída gera chave nova", async () => {
    const controle = novoControle();
    await controle.finalizar(payload(), RESUMO);

    expect(controle.iniciarNovaVenda()).toBe(true);
    await controle.finalizar(payload(), RESUMO);

    expect(backend.corpos.map((c) => c.idempotencyKey)).toEqual(["chave-1", "chave-2"]);
    expect(backend.vendas.size).toBe(2);
  });

  it("estado é publicado para a interface a cada transição", async () => {
    const controle = novoControle();
    await controle.finalizar(payload(), RESUMO);
    expect(estados.map((e) => e?.estado)).toEqual(["processando", "concluida"]);
  });
});

describe("timeout do POST /pdv/vendas", () => {
  it("usa o timeout próprio da venda e trata o estouro como resultado desconhecido", async () => {
    expect(PDV_VENDA_TIMEOUT_MS).toBeGreaterThan(PDV_REQUEST_TIMEOUT_MS);
    vi.useFakeTimers();
    const fetchPendurado = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          );
        }),
    );
    vi.stubGlobal("fetch", fetchPendurado);
    const controle = novoControle();

    const envio = controle.finalizar(payload(), RESUMO);
    await vi.advanceTimersByTimeAsync(PDV_REQUEST_TIMEOUT_MS + 1);
    expect(controle.tentativa?.estado).toBe("processando");

    await vi.advanceTimersByTimeAsync(PDV_VENDA_TIMEOUT_MS);
    await envio;
    expect(controle.tentativa).toMatchObject({ estado: "desconhecida", idempotencyKey: "chave-1" });
  });
});

describe("payload enviado ao backend com dinheiro e troco", () => {
  it("dinheiro R$ 100 numa venda de R$ 89,90: envia R$ 89,90, sem troco, com a idempotencyKey", async () => {
    const controle = novoControle();
    const pagamentos = montarPagamentosParaEnvio([{ forma: "DINHEIRO", valor: 100 }], 89.9);

    await controle.finalizar(payload(1, pagamentos), RESUMO);

    const corpo = backend.corpos[0]!;
    expect(corpo.pagamentos).toEqual([{ forma: "DINHEIRO", valor: 89.9 }]);
    expect(corpo["troco"]).toBeUndefined();
    expect(corpo.idempotencyKey).toBe("chave-1");
    expect(controle.tentativa?.estado).toBe("concluida");
  });
});

describe("payload com cartão (Fase B) sobre a idempotência da Fase A", () => {
  it("crédito com adquirente real: código, adquirenteId e parcelas vão no corpo (sem modalidade); retry reaproveita a chave", async () => {
    const controle = novoControle();
    backend.falhas.push("perde-resposta");
    const pagamentos = montarPagamentosParaEnvio(
      [
        {
          forma: "CARTAO_DE_CREDITO",
          valor: 89.9,
          adquirenteId: "665f1c2e9b1d4a0012345678",
          parcelas: 6,
        },
      ],
      89.9,
    );

    await controle.finalizar(payload(1, pagamentos), RESUMO);
    await controle.finalizar(payload(1, pagamentos), RESUMO);

    expect(backend.corpos.map((c) => c.pagamentos)).toEqual([
      [
        {
          forma: "CARTAO_DE_CREDITO",
          valor: 89.9,
          adquirenteId: "665f1c2e9b1d4a0012345678",
          parcelas: 6,
        },
      ],
      [
        {
          forma: "CARTAO_DE_CREDITO",
          valor: 89.9,
          adquirenteId: "665f1c2e9b1d4a0012345678",
          parcelas: 6,
        },
      ],
    ]);
    expect(backend.corpos.map((c) => c.idempotencyKey)).toEqual(["chave-1", "chave-1"]);
    expect(controle.tentativa?.estado).toBe("concluida");
    expect(backend.vendas.size).toBe(1);
  });
});

describe("Fase 5.2 — recusas 400 do Backend (formato real de ApiException.validation)", () => {
  it.each([
    "A soma dos pagamentos (89.90) deve ser igual ao valor final da venda (389.90). Use uma linha FIADO para o saldo que a cliente fica devendo.",
    "Crédito em 4x não está configurado para esta adquirente.",
    "A adquirente informada está inativa.",
    "Cliente é obrigatório para vendas com saldo pendente (venda fiada).",
    "FIADO deve ter de 1 a 12 parcelas.",
  ])("mostra a mensagem específica, mantém a chave e não cria venda: %s", async (mensagem) => {
    const fetch400 = vi.fn(async () =>
      resposta(
        { message: "Dados inválidos.", errors: [{ field: "pagamentos", message: mensagem }] },
        400,
      ),
    );
    vi.stubGlobal("fetch", fetch400);
    const controle = novoControle();

    await controle.finalizar(payload(), RESUMO);

    expect(controle.tentativa).toMatchObject({
      estado: "erro",
      mensagemErro: mensagem,
      idempotencyKey: "chave-1",
    });
    expect(controle.tentativa?.pendencia).toBeUndefined();
    // Corrigir e reenviar reaproveita a MESMA chave (nunca uma segunda venda).
    await controle.finalizar(payload(), RESUMO);
    const chaves = fetch400.mock.calls.map(
      (c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string).idempotencyKey,
    );
    expect(chaves).toEqual(["chave-1", "chave-1"]);
  });
});

describe("classificarFalhaVenda", () => {
  it.each([
    [new PdvHttpError("A operação demorou demais."), "desconhecida"],
    [new PdvHttpError("Sem conexão."), "desconhecida"],
    [new PdvHttpError("indisponível", 503), "desconhecida"],
    [new PdvHttpError("conflito de escrita", 409), "desconhecida"],
    [
      new PdvHttpError(
        "Esta idempotencyKey já foi usada para registrar uma venda diferente. Gere uma nova chave para esta operação.",
        409,
      ),
      "conflito",
    ],
    [new PdvHttpError("Estoque insuficiente", 400), "erro"],
    [new PdvHttpError("Sessão expirada", 401), "erro"],
    [new Error("VITE_API_URL não está configurada."), "erro"],
  ] as const)("%s → %s", (erro, esperado) => {
    expect(classificarFalhaVenda(erro).tipo).toBe(esperado);
  });

  it("conflito nunca mostra o texto técnico de idempotencyKey à vendedora", () => {
    const { mensagem } = classificarFalhaVenda(
      new PdvHttpError("Esta idempotencyKey já foi usada para registrar uma venda diferente.", 409),
    );
    expect(mensagem).not.toMatch(/idempotency/i);
  });
});

describe("Correção D1 (Fase 5.4, F06) — uma chave só viaja com o payload ORIGINAL", () => {
  const PIX = [{ forma: "PIX" as const, valor: 89.9 }];
  const DINHEIRO = [{ forma: "DINHEIRO" as const, valor: 89.9 }];

  it("F06: venda em PIX com resposta perdida; a vendedora troca para DINHEIRO; nada é reenviado com a chave; resolver repete o PIX e mostra o PIX gravado", async () => {
    const controle = novoControle();
    backend.falhas.push("perde-resposta");

    // 1-3. Envia em PIX; o backend registra e a resposta se perde → sem confirmação.
    await controle.finalizar(payload(1, PIX), RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "desconhecida", idempotencyKey: "chave-1" });
    expect(backend.vendas.size).toBe(1);

    // 4-5. Tenta finalizar com DINHEIRO: a chave original NÃO é reutilizada com o novo pagamento.
    controle.voltarAoCarrinho();
    expect(controle.finalizar(payload(1, DINHEIRO), RESUMO)).toBeNull();
    expect(controle.tentativa?.estado).toBe("alterada");
    expect(backend.corpos).toHaveLength(1);
    expect(backend.corpos.some((c) => c.pagamentos[0]?.forma === "DINHEIRO")).toBe(false);

    // 6. Resolve a tentativa pendente: repete a venda ORIGINAL (mesma chave, mesmo corpo).
    await controle.repetirOriginal();
    expect(backend.corpos).toHaveLength(2);
    expect(backend.corpos[1]).toEqual(backend.corpos[0]);

    // 7. A interface recebe a forma realmente gravada: PIX.
    expect(controle.tentativa?.estado).toBe("concluida");
    expect(controle.tentativa?.vendaConfirmada?.pagamentos).toEqual([
      { forma: "PIX", valor: 89.9 },
    ]);
    expect(backend.vendas.size).toBe(1);
  });

  it("retry idêntico após perda de resposta reaproveita chave e corpo; uma única venda", async () => {
    const controle = novoControle();
    backend.falhas.push("perde-resposta");
    await controle.finalizar(payload(1, PIX), RESUMO);
    await controle.repetirOriginal();
    expect(backend.corpos.map((c) => c.idempotencyKey)).toEqual(["chave-1", "chave-1"]);
    expect(backend.corpos[1]).toEqual(backend.corpos[0]);
    expect(controle.tentativa?.estado).toBe("concluida");
    expect(backend.vendas.size).toBe(1);
  });

  it("rede recusada ANTES de registrar e HTTP 503: resultado desconhecido; o retry manda o original; uma venda", async () => {
    for (const falha of ["rede-antes", "erro-500-antes"] as const) {
      backend = criarBackendSimulado();
      vi.stubGlobal("fetch", backend.fetchMock);
      const controle = novoControle();
      backend.falhas.push(falha);
      await controle.finalizar(payload(1, PIX), RESUMO);
      expect(controle.tentativa?.estado).toBe("desconhecida");
      await controle.repetirOriginal();
      expect(controle.tentativa?.estado).toBe("concluida");
      expect(backend.vendas.size).toBe(1);
      expect(new Set(backend.corpos.map((c) => JSON.stringify(c))).size).toBe(1);
    }
  });

  it("o original é uma CÓPIA: mexer no objeto da tela depois do envio não muda o que é reenviado", async () => {
    const controle = novoControle();
    backend.falhas.push("perde-resposta");
    const tela = payload(1, [{ forma: "PIX", valor: 89.9 }]);
    await controle.finalizar(tela, RESUMO);
    tela.pagamentos[0]!.forma = "DINHEIRO";
    tela.itens[0]!.quantidade = 5;
    await controle.repetirOriginal();
    expect(backend.corpos[1]).toEqual(backend.corpos[0]);
    expect(backend.corpos[1]!.pagamentos[0]!.forma).toBe("PIX");
  });

  it("recusa definitiva (4xx, nada criado) e venda corrigida: tentativa NOVA com chave nova", async () => {
    const controle = novoControle();
    backend.falhas.push("estoque");
    await controle.finalizar(payload(2, PIX), RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "erro", idempotencyKey: "chave-1" });
    expect(controle.tentativa?.pendencia).toBeUndefined();

    controle.voltarAoCarrinho();
    await controle.finalizar(payload(1, PIX), RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "concluida", idempotencyKey: "chave-2" });
    expect(backend.vendas.size).toBe(1);
  });

  it("HTTP 409 IDEMPOTENCY_KEY_CONFLICT: estado `conflito`, nunca `concluida`, com a venda GRAVADA (forma e valores)", async () => {
    backend.vendas.set("chave-1", {
      id: "venda-x",
      assinatura: "outra",
      pagamentos: [{ forma: "PIX", valor: 89.9 }],
      fiado: undefined,
    });
    const controle = novoControle();
    await controle.finalizar(payload(1, DINHEIRO), RESUMO);
    expect(controle.tentativa?.estado).toBe("conflito");
    expect(controle.tentativa?.vendaRegistrada).toMatchObject({
      codigo: "VND-venda-x",
      formaPagamento: "PIX",
      valorFinal: 89.9,
      pagamentos: [{ forma: "PIX", valor: 89.9 }],
    });
    expect(controle.tentativa?.vendaConfirmada).toBeUndefined();
    expect(controle.tentativa?.mensagemErro).not.toMatch(/idempotency/i);
  });

  it("defesa contra backend que devolve OUTRO pagamento como sucesso: `registrada_divergente`, nunca `concluida`", async () => {
    const enviar = vi.fn().mockResolvedValue({
      id: "v1",
      codigo: "VND-1",
      valorFinal: 89.9,
      pagamentos: [{ forma: "PIX", valor: 89.9 }],
      parcelas: [],
    });
    const controle = criarControleVenda({ enviar, gerarChave: () => "k" });
    await controle.finalizar(payload(1, DINHEIRO), RESUMO);
    expect(controle.tentativa?.estado).toBe("registrada_divergente");
    expect(controle.tentativa?.mensagemErro).toMatch(/pagamento DIFERENTE/);
    expect(controle.tentativa?.vendaConfirmada?.pagamentos).toEqual([
      { forma: "PIX", valor: 89.9, parcelas: undefined, dataPagamento: undefined },
    ]);
    // A venda existe: não há reenvio, e a próxima venda pode começar.
    expect(controle.finalizar(payload(1, DINHEIRO), RESUMO)).toBeNull();
    expect(controle.repetirOriginal()).toBeNull();
    expect(controle.iniciarNovaVenda()).toBe(true);
  });

  it("nova venda intencional depois de concluída: chave nova", async () => {
    const controle = novoControle();
    await controle.finalizar(payload(1, PIX), RESUMO);
    expect(controle.iniciarNovaVenda()).toBe(true);
    await controle.finalizar(payload(1, DINHEIRO), RESUMO);
    expect(backend.corpos.map((c) => c.idempotencyKey)).toEqual(["chave-1", "chave-2"]);
  });
});

describe("mesmoPayload e pagamentosConferem", () => {
  it("mesmoPayload ignora ordem das propriedades e campos undefined; respeita a ordem das listas", () => {
    const a: PdvVendaPayload = {
      itens: [{ produtoId: "p", varianteId: "v", tamanhoId: "t", quantidade: 1 }],
      pagamentos: [
        { forma: "PIX", valor: 10 },
        { forma: "DINHEIRO", valor: 5 },
      ],
    };
    const b = {
      pagamentos: [
        { valor: 10, forma: "PIX", adquirenteId: undefined },
        { valor: 5, forma: "DINHEIRO" },
      ],
      descontoVenda: undefined,
      itens: [{ quantidade: 1, tamanhoId: "t", varianteId: "v", produtoId: "p" }],
    } as PdvVendaPayload;
    expect(mesmoPayload(a, b)).toBe(true);
    expect(mesmoPayload(a, { ...a, pagamentos: [a.pagamentos[1]!, a.pagamentos[0]!] })).toBe(false);
    expect(mesmoPayload(a, { ...a, clienteId: "c" })).toBe(false);
    expect(
      mesmoPayload(a, {
        ...a,
        pagamentos: [{ forma: "PIX", valor: 10, adquirenteId: "x" }, a.pagamentos[1]!],
      }),
    ).toBe(false);
  });

  it("pagamentosConferem: linhas recebidas na ordem (forma e valor) e FIADO ⇔ parcelas", () => {
    const enviado: PdvVendaPayload = {
      itens: [],
      pagamentos: [
        { forma: "DINHEIRO", valor: 30 },
        { forma: "FIADO", valor: 70, parcelas: 3 },
      ],
    };
    const parcelas = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ numero: i + 1, total: n, valor: 1, vencimento: "x" }));
    expect(
      pagamentosConferem(enviado, {
        id: "1",
        pagamentos: [{ forma: "DINHEIRO", valor: 30 }],
        parcelas: parcelas(3),
      }),
    ).toBe(true);
    expect(
      pagamentosConferem(enviado, {
        id: "1",
        pagamentos: [{ forma: "PIX", valor: 30 }],
        parcelas: parcelas(3),
      }),
    ).toBe(false);
    expect(
      pagamentosConferem(enviado, {
        id: "1",
        pagamentos: [{ forma: "DINHEIRO", valor: 30.01 }],
        parcelas: parcelas(3),
      }),
    ).toBe(false);
    expect(
      pagamentosConferem(enviado, {
        id: "1",
        pagamentos: [{ forma: "DINHEIRO", valor: 30 }],
        parcelas: parcelas(2),
      }),
    ).toBe(false);
    expect(
      pagamentosConferem(enviado, {
        id: "1",
        pagamentos: [{ forma: "DINHEIRO", valor: 30 }],
        parcelas: [],
      }),
    ).toBe(false);
    expect(pagamentosConferem(enviado, { id: "1" })).toBe(true); // sem dados para conferir: não acusa
  });
});
