/**
 * SIMULADO: `fetch` substituído; as respostas reproduzem o contrato real
 * coberto pelo e2e do backend (`pdv-pagamentos.http.e2e.spec.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdvTokenStorage } from "@/lib/pdv-token-storage";
import { PdvHttpError, _resetRefreshState } from "./client";
import { apiDataSource } from "./index";
import { MENSAGEM_FORMAS_INVALIDAS, pagamentosApi } from "./pagamentos.api";
import { MENSAGEM_PREVIA_INVALIDA } from "@/lib/previa-pagamento";

function resposta(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Item 4 — formato real de `AdquirentePdv`: combinações e bandeiras, sem percentuais. */
const ADQUIRENTES_DA_API = [
  {
    id: "665f1c2e9b1d4a0012345678",
    nome: "Stone",
    modalidades: {
      debito: { bandeiras: ["VISA", "MASTERCARD", "ELO", "HIPERCARD", "AMERICAN_EXPRESS"] },
      credito: {
        opcoes: [
          {
            parcelas: 1,
            bandeiras: ["VISA", "MASTERCARD", "ELO", "HIPERCARD", "AMERICAN_EXPRESS"],
          },
          { parcelas: 6, bandeiras: ["VISA"] },
        ],
      },
      pix: { disponivel: true },
    },
  },
  {
    id: "665f1c2e9b1d4a0087654321",
    nome: "Cielo",
    modalidades: {
      debito: null,
      credito: { opcoes: [{ parcelas: 3, bandeiras: ["ELO"] }] },
      pix: { disponivel: true },
    },
  },
];

beforeEach(() => {
  localStorage.clear();
  _resetRefreshState();
  PdvTokenStorage.setTokens("access", "refresh");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Resposta real de `GET /pdv/pagamentos/formas` desde a Fase 5.1 (`listarFormasPagamento`). */
const FORMAS_DA_API = [
  {
    codigo: "DINHEIRO",
    rotulo: "Dinheiro",
    exigeAdquirente: false,
    parcelasMax: 1,
    troco: true,
    gaveta: true,
  },
  {
    codigo: "PIX",
    rotulo: "PIX",
    exigeAdquirente: false,
    parcelasMax: 1,
    troco: false,
    gaveta: false,
  },
  {
    codigo: "CARTAO_DE_DEBITO",
    rotulo: "Cartão de débito",
    exigeAdquirente: true,
    parcelasMax: 1,
    troco: false,
    gaveta: false,
  },
  {
    codigo: "CARTAO_DE_CREDITO",
    rotulo: "Cartão de crédito",
    exigeAdquirente: true,
    parcelasMax: null,
    troco: false,
    gaveta: false,
  },
  {
    codigo: "FIADO",
    rotulo: "Fiado",
    exigeAdquirente: false,
    parcelasMax: 12,
    troco: false,
    gaveta: false,
  },
];

describe("GET /api/v1/pdv/pagamentos/formas (lista fechada, Fase 5.1)", () => {
  it("chama o endpoint real com o token do PDV e devolve os cinco objetos", async () => {
    const fetchMock = vi.fn(async () => resposta({ data: FORMAS_DA_API }));
    vi.stubGlobal("fetch", fetchMock);

    const formas = await pagamentosApi.listarFormas();

    expect(formas).toEqual(FORMAS_DA_API);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://backend.test/api/v1/pdv/pagamentos/formas");
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer access");
  });

  it("a ordem da resposta não vale como regra: a tela recebe a ordem oficial", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta({ data: [...FORMAS_DA_API].reverse() })),
    );
    const formas = await pagamentosApi.listarFormas();
    expect(formas.map((f) => f.codigo)).toEqual([
      "DINHEIRO",
      "PIX",
      "CARTAO_DE_DEBITO",
      "CARTAO_DE_CREDITO",
      "FIADO",
    ]);
  });

  it("item desconhecido ou repetido é ignorado (nunca vira forma de pagamento)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        resposta({
          data: [
            FORMAS_DA_API[1],
            { codigo: "VALE", rotulo: "Vale-presente" },
            { ...FORMAS_DA_API[1], rotulo: "PIX duplicado" },
            "Dinheiro",
          ],
        }),
      ),
    );
    expect(await pagamentosApi.listarFormas()).toEqual([FORMAS_DA_API[1]]);
  });

  it("contrato antigo (string[]) ou lista vazia: erro, sem lista de reserva", async () => {
    for (const data of [["Dinheiro", "PIX", "Cartão de Crédito"], [], null]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => resposta({ data })),
      );
      await expect(pagamentosApi.listarFormas(), JSON.stringify(data)).rejects.toThrow(
        MENSAGEM_FORMAS_INVALIDAS,
      );
    }
  });

  it("falha da API vira PdvHttpError (sem fallback)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta({ message: "erro" }, 500)),
    );
    await expect(pagamentosApi.listarFormas()).rejects.toBeInstanceOf(PdvHttpError);
  });
});

describe("GET /api/v1/pdv/pagamentos/adquirentes", () => {
  it("devolve as adquirentes reais, com ids e modalidades tal como a API envia", async () => {
    const fetchMock = vi.fn(async () => resposta({ data: ADQUIRENTES_DA_API }));
    vi.stubGlobal("fetch", fetchMock);

    const adquirentes = await pagamentosApi.listarAdquirentes();

    expect(adquirentes).toEqual(ADQUIRENTES_DA_API);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe("http://backend.test/api/v1/pdv/pagamentos/adquirentes");
  });

  it("falha da API vira PdvHttpError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    await expect(pagamentosApi.listarAdquirentes()).rejects.toBeInstanceOf(PdvHttpError);
  });
});

describe("Item 4 — POST /api/v1/pdv/pagamentos/previa", () => {
  const PEDIDO = {
    forma: "CARTAO_DE_CREDITO" as const,
    valor: 100,
    parcelas: 6,
    adquirenteId: "adq-1",
    bandeira: "VISA" as const,
  };
  /** Resposta real (`PreviaPagamentoPdv`, e2e do backend): 100,00 a 5% em 6x → 105,26. */
  const PREVIA_DA_API = {
    forma: "CARTAO_DE_CREDITO",
    adquirenteId: "adq-1",
    bandeira: "VISA",
    parcelas: 6,
    valorOriginal: 100,
    acrescimo: 5.26,
    valorCobrado: 105.26,
    repasseAoCliente: true,
    responsavel: "CLIENTE",
    origemConfiguracao: "PADRAO",
  };

  it("envia exatamente o DTO (forma, valor, parcelas, adquirenteId, bandeira) e devolve os valores", async () => {
    const fetchMock = vi.fn(async () => resposta({ data: PREVIA_DA_API }));
    vi.stubGlobal("fetch", fetchMock);
    const previa = await pagamentosApi.previa(PEDIDO);
    expect(previa).toMatchObject({ valorOriginal: 100, acrescimo: 5.26, valorCobrado: 105.26 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://backend.test/api/v1/pdv/pagamentos/previa");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(PEDIDO);
  });

  it("resposta que não corresponde ao pedido (outra bandeira, outro valor, total incoerente) é recusada", async () => {
    for (const errada of [
      { ...PREVIA_DA_API, bandeira: "ELO" },
      { ...PREVIA_DA_API, valorOriginal: 99.99 },
      { ...PREVIA_DA_API, parcelas: 5 },
      { ...PREVIA_DA_API, valorCobrado: 105.27 },
      { ...PREVIA_DA_API, acrescimo: -1, valorCobrado: 99 },
      { ...PREVIA_DA_API, valorCobrado: "105.26" },
      null,
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => resposta({ data: errada })),
      );
      await expect(pagamentosApi.previa(PEDIDO), JSON.stringify(errada)).rejects.toThrow(
        MENSAGEM_PREVIA_INVALIDA,
      );
    }
  });

  it("configuração ausente: a recusa do Backend chega com a mensagem dele", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        resposta(
          {
            statusCode: 400,
            code: "VALIDATION_ERROR",
            message: "Dados inválidos.",
            errors: [
              {
                field: "parcelas",
                message: "Crédito em 6x não está configurado para esta adquirente.",
              },
            ],
          },
          400,
        ),
      ),
    );
    await expect(pagamentosApi.previa(PEDIDO)).rejects.toThrow(
      "Crédito em 6x não está configurado para esta adquirente.",
    );
  });
});

it("o adaptador de API real usa pagamentosApi (não o mock)", () => {
  expect(apiDataSource.pagamentos).toBe(pagamentosApi);
});
