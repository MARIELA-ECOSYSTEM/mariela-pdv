/**
 * Fase 5.2 — formas de pagamento como lista fechada: regras, validação e payload
 * de POST /pdv/vendas. Funções puras, sem rede.
 */
import { describe, expect, it } from "vitest";
import { BANDEIRAS, type PdvAdquirente } from "@/types/adquirente";
import type { CodigoFormaPagamento } from "@/types/pagamento";
import {
  aplicarTroco,
  calcularTroco,
  ehCodigoFormaPagamento,
  LIMITE_PARCELAS_FIADO,
  MENSAGEM_FIADO_DUPLICADO,
  MENSAGEM_FIADO_SEM_CLIENTE,
  mensagemExcedente,
  mensagemFaltaReceber,
  montarPagamentosParaEnvio,
  normalizarFormas,
  parcelasDoFiado,
  REGRAS_FORMA,
  rotuloDaForma,
  validarPagamentos,
  type LinhaPagamento,
} from "./pagamento";

const TOTAL = 389.9;

/** Adquirentes ATIVAS (GET /pdv/pagamentos/adquirentes só devolve ativas com tarifa). */
const STONE: PdvAdquirente = {
  id: "stone",
  nome: "Stone",
  modalidades: {
    debito: { bandeiras: [...BANDEIRAS] },
    credito: {
      opcoes: [
        { parcelas: 1, bandeiras: [...BANDEIRAS] },
        { parcelas: 2, bandeiras: [...BANDEIRAS] },
        { parcelas: 3, bandeiras: [...BANDEIRAS] },
        { parcelas: 6, bandeiras: ["VISA", "MASTERCARD"] },
      ],
    },
  },
};
const SO_CREDITO: PdvAdquirente = {
  id: "cielo",
  nome: "Cielo",
  modalidades: {
    debito: null,
    credito: { opcoes: [{ parcelas: 1, bandeiras: ["VISA", "MASTERCARD"] }] },
  },
};
const ADQ = [STONE, SO_CREDITO];

const valida = (linhas: LinhaPagamento[], total = TOTAL, cliente = true) =>
  validarPagamentos(linhas, total, ADQ, cliente);

describe("lista fechada de formas", () => {
  it("só os cinco códigos existem", () => {
    for (const c of ["DINHEIRO", "PIX", "CARTAO_DE_DEBITO", "CARTAO_DE_CREDITO", "FIADO"]) {
      expect(ehCodigoFormaPagamento(c), c).toBe(true);
    }
    for (const t of [
      "Dinheiro",
      "pix",
      "Débito",
      "Crédito",
      "Cartão",
      "Fiado",
      "VALE",
      "",
      null,
      1,
    ]) {
      expect(ehCodigoFormaPagamento(t), String(t)).toBe(false);
    }
  });

  it("regras de cada código iguais às do Backend (Fase 5.1)", () => {
    expect(REGRAS_FORMA.DINHEIRO).toMatchObject({
      exigeAdquirente: false,
      parcelasMax: 1,
      troco: true,
      gaveta: true,
    });
    expect(REGRAS_FORMA.PIX).toMatchObject({
      exigeAdquirente: false,
      parcelasMax: 1,
      troco: false,
      gaveta: false,
    });
    expect(REGRAS_FORMA.CARTAO_DE_DEBITO).toMatchObject({
      exigeAdquirente: true,
      parcelasMax: 1,
      troco: false,
      gaveta: false,
    });
    expect(REGRAS_FORMA.CARTAO_DE_CREDITO).toMatchObject({
      exigeAdquirente: true,
      parcelasMax: null,
      troco: false,
      gaveta: false,
    });
    expect(REGRAS_FORMA.FIADO).toMatchObject({
      exigeAdquirente: false,
      parcelasMax: 12,
      troco: false,
      gaveta: false,
    });
    // Só DINHEIRO entra na gaveta e tem troco.
    const codigos = Object.keys(REGRAS_FORMA) as CodigoFormaPagamento[];
    expect(codigos.filter((c) => REGRAS_FORMA[c].gaveta)).toEqual(["DINHEIRO"]);
    expect(codigos.filter((c) => REGRAS_FORMA[c].troco)).toEqual(["DINHEIRO"]);
  });

  it("rótulos legíveis; texto antigo aparece como veio", () => {
    expect(rotuloDaForma("DINHEIRO")).toBe("Dinheiro");
    expect(rotuloDaForma("PIX")).toBe("PIX");
    expect(rotuloDaForma("CARTAO_DE_DEBITO")).toBe("Cartão de débito");
    expect(rotuloDaForma("CARTAO_DE_CREDITO")).toBe("Cartão de crédito");
    expect(rotuloDaForma("FIADO")).toBe("Fiado");
    expect(rotuloDaForma(" Vale-presente ")).toBe("Vale-presente");
  });

  it("normaliza a resposta: objetos com código conhecido, sem repetição, na ordem oficial", () => {
    const formas = normalizarFormas([
      {
        codigo: "FIADO",
        rotulo: "Fiado",
        exigeAdquirente: false,
        parcelasMax: 12,
        troco: false,
        gaveta: false,
      },
      { codigo: "VALE", rotulo: "Vale" },
      "Dinheiro",
      null,
      { codigo: "PIX", rotulo: "  " },
      { codigo: "PIX", rotulo: "Outro PIX" },
    ]);
    expect(formas.map((f) => f.codigo)).toEqual(["PIX", "FIADO"]);
    expect(formas[0]!.rotulo).toBe("PIX"); // rótulo vazio da API → rótulo oficial
    expect(normalizarFormas(["Dinheiro", "PIX"])).toEqual([]); // contrato antigo
    expect(normalizarFormas({ data: [] })).toEqual([]);
  });

  it("parcelas do FIADO: 1 a 12 (nunca acima de 12, mesmo se a API disser mais)", () => {
    expect(parcelasDoFiado()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const comLimite = (parcelasMax: number | null) =>
      parcelasDoFiado([
        {
          codigo: "FIADO",
          rotulo: "Fiado",
          exigeAdquirente: false,
          parcelasMax,
          troco: false,
          gaveta: false,
        },
      ]);
    expect(comLimite(6)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(comLimite(24)).toHaveLength(LIMITE_PARCELAS_FIADO);
    expect(comLimite(null)).toHaveLength(LIMITE_PARCELAS_FIADO);
  });
});

describe("formas individuais (total exato)", () => {
  it("DINHEIRO: válido e envia só forma e valor", () => {
    const linhas: LinhaPagamento[] = [{ forma: "DINHEIRO", valor: TOTAL }];
    expect(valida(linhas, TOTAL, false)).toBeNull();
    expect(montarPagamentosParaEnvio(linhas, TOTAL)).toEqual([{ forma: "DINHEIRO", valor: TOTAL }]);
  });

  it("PIX: válido e envia só forma e valor", () => {
    const linhas: LinhaPagamento[] = [{ forma: "PIX", valor: TOTAL, parcelas: 1 }];
    expect(valida(linhas, TOTAL, false)).toBeNull();
    expect(montarPagamentosParaEnvio(linhas, TOTAL)).toEqual([{ forma: "PIX", valor: TOTAL }]);
  });

  it("CARTAO_DE_DEBITO: adquirente com débito e 1 parcela", () => {
    const linhas: LinhaPagamento[] = [
      {
        forma: "CARTAO_DE_DEBITO",
        valor: TOTAL,
        adquirenteId: "stone",
        bandeira: "VISA",
        parcelas: 1,
      },
    ];
    expect(valida(linhas, TOTAL, false)).toBeNull();
    expect(montarPagamentosParaEnvio(linhas, TOTAL)).toEqual([
      {
        forma: "CARTAO_DE_DEBITO",
        valor: TOTAL,
        adquirenteId: "stone",
        bandeira: "VISA",
        parcelas: 1,
      },
    ]);
  });

  it("CARTAO_DE_CREDITO: adquirente e parcelas configuradas nela", () => {
    const linhas: LinhaPagamento[] = [
      {
        forma: "CARTAO_DE_CREDITO",
        valor: TOTAL,
        adquirenteId: "stone",
        bandeira: "VISA",
        parcelas: 6,
      },
    ];
    expect(valida(linhas, TOTAL, false)).toBeNull();
    expect(montarPagamentosParaEnvio(linhas, TOTAL)).toEqual([
      {
        forma: "CARTAO_DE_CREDITO",
        valor: TOTAL,
        adquirenteId: "stone",
        bandeira: "VISA",
        parcelas: 6,
      },
    ]);
  });

  it("FIADO (venda inteiramente fiada): com cliente, parcelas na própria linha", () => {
    const linhas: LinhaPagamento[] = [{ forma: "FIADO", valor: TOTAL, parcelas: 3 }];
    expect(valida(linhas, TOTAL, true)).toBeNull();
    expect(montarPagamentosParaEnvio(linhas, TOTAL)).toEqual([
      { forma: "FIADO", valor: TOTAL, parcelas: 3 },
    ]);
  });
});

describe("combinações (soma exata)", () => {
  const casos: Array<[string, LinhaPagamento[]]> = [
    [
      "Dinheiro + PIX",
      [
        { forma: "DINHEIRO", valor: 100 },
        { forma: "PIX", valor: 289.9 },
      ],
    ],
    [
      "Dinheiro + cartão",
      [
        { forma: "DINHEIRO", valor: 89.9 },
        {
          forma: "CARTAO_DE_CREDITO",
          valor: 300,
          adquirenteId: "stone",
          bandeira: "VISA",
          parcelas: 3,
        },
      ],
    ],
    [
      "PIX + cartão",
      [
        { forma: "PIX", valor: 189.9 },
        {
          forma: "CARTAO_DE_DEBITO",
          valor: 200,
          adquirenteId: "stone",
          bandeira: "VISA",
          parcelas: 1,
        },
      ],
    ],
    [
      "Dinheiro + FIADO",
      [
        { forma: "DINHEIRO", valor: 89.9 },
        { forma: "FIADO", valor: 300, parcelas: 2 },
      ],
    ],
    [
      "PIX + FIADO",
      [
        { forma: "PIX", valor: 238.9 },
        { forma: "FIADO", valor: 151, parcelas: 12 },
      ],
    ],
    [
      "Dinheiro + cartão + FIADO",
      [
        { forma: "DINHEIRO", valor: 50 },
        {
          forma: "CARTAO_DE_CREDITO",
          valor: 139.9,
          adquirenteId: "cielo",
          bandeira: "VISA",
          parcelas: 1,
        },
        { forma: "FIADO", valor: 200, parcelas: 4 },
      ],
    ],
  ];

  it.each(casos)("%s: válida e o payload soma exatamente o total", (_nome, linhas) => {
    expect(valida(linhas)).toBeNull();
    const envio = montarPagamentosParaEnvio(linhas, TOTAL);
    expect(envio).toHaveLength(linhas.length);
    const soma = envio.reduce((s, p) => s + Math.round(p.valor * 100), 0) / 100;
    expect(soma).toBe(TOTAL);
    expect(envio.map((p) => p.forma)).toEqual(linhas.map((l) => l.forma));
  });

  it("Dinheiro + FIADO: o Fiado vai como linha com parcelas; nunca como dinheiro recebido", () => {
    const envio = montarPagamentosParaEnvio(
      [
        { forma: "DINHEIRO", valor: 89.9 },
        { forma: "FIADO", valor: 300, parcelas: 2 },
      ],
      TOTAL,
    );
    expect(envio).toEqual([
      { forma: "DINHEIRO", valor: 89.9 },
      { forma: "FIADO", valor: 300, parcelas: 2 },
    ]);
  });
});

describe("troco (só DINHEIRO)", () => {
  it("R$ 100 numa venda de R$ 89,90: envia R$ 89,90 e o troco R$ 10,10 nunca vai no payload", () => {
    const linhas: LinhaPagamento[] = [{ forma: "DINHEIRO", valor: 100 }];
    expect(calcularTroco(linhas, 89.9)).toEqual({ troco: 10.1, excedente: 0 });
    expect(valida(linhas, 89.9, false)).toBeNull();
    const envio = montarPagamentosParaEnvio(linhas, 89.9);
    expect(envio).toEqual([{ forma: "DINHEIRO", valor: 89.9 }]);
    expect(JSON.stringify(envio)).not.toMatch(/troco/);
  });

  it("o troco não aumenta a venda: PIX + dinheiro, o troco sai só do dinheiro", () => {
    const linhas: LinhaPagamento[] = [
      { forma: "PIX", valor: 300 },
      { forma: "DINHEIRO", valor: 100 },
    ];
    expect(calcularTroco(linhas, TOTAL)).toEqual({ troco: 10.1, excedente: 0 });
    expect(aplicarTroco(linhas, TOTAL).map((p) => p.valorAplicado)).toEqual([300, 89.9]);
    const envio = montarPagamentosParaEnvio(linhas, TOTAL);
    expect(envio.reduce((s, p) => s + p.valor, 0)).toBeCloseTo(TOTAL, 2);
  });

  it("dinheiro inteiro absorvido pelo troco não é enviado (o DTO exige valor > 0)", () => {
    const linhas: LinhaPagamento[] = [
      {
        forma: "CARTAO_DE_DEBITO",
        valor: TOTAL,
        adquirenteId: "stone",
        bandeira: "VISA",
        parcelas: 1,
      },
      { forma: "DINHEIRO", valor: 20 },
    ];
    expect(calcularTroco(linhas, TOTAL)).toEqual({ troco: 20, excedente: 0 });
    expect(montarPagamentosParaEnvio(linhas, TOTAL)).toEqual([
      {
        forma: "CARTAO_DE_DEBITO",
        valor: TOTAL,
        adquirenteId: "stone",
        bandeira: "VISA",
        parcelas: 1,
      },
    ]);
  });

  it("troco em PIX: recusado (valor acima do total vira excedente)", () => {
    const linhas: LinhaPagamento[] = [{ forma: "PIX", valor: 400 }];
    expect(calcularTroco(linhas, TOTAL)).toEqual({ troco: 0, excedente: 10.1 });
    expect(valida(linhas)).toBe(mensagemExcedente(10.1));
  });

  it("troco em cartão: recusado", () => {
    const linhas: LinhaPagamento[] = [
      {
        forma: "CARTAO_DE_CREDITO",
        valor: 400,
        adquirenteId: "stone",
        bandeira: "VISA",
        parcelas: 1,
      },
    ];
    expect(valida(linhas)).toBe(mensagemExcedente(10.1));
  });
});

describe("validações", () => {
  it("valor menor que o total", () => {
    expect(valida([{ forma: "PIX", valor: 89.9 }])).toBe(mensagemFaltaReceber(300));
  });

  it("valor maior que o total (sem dinheiro para virar troco)", () => {
    expect(valida([{ forma: "PIX", valor: 389.91 }])).toBe(mensagemExcedente(0.01));
    expect(
      valida([
        { forma: "PIX", valor: 300 },
        { forma: "FIADO", valor: 100, parcelas: 1 },
      ]),
    ).toBe(mensagemExcedente(10.1));
  });

  it("valor negativo, zero ou inválido", () => {
    for (const valor of [-10, 0, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(valida([{ forma: "PIX", valor }]), String(valor)).toBe(
        "Informe um valor maior que zero em PIX.",
      );
    }
    expect(
      valida([
        { forma: "DINHEIRO", valor: TOTAL + 10 },
        { forma: "PIX", valor: -10 },
      ]),
    ).toBe("Informe um valor maior que zero em PIX.");
  });

  it("duas linhas FIADO", () => {
    expect(
      valida([
        { forma: "FIADO", valor: 189.9, parcelas: 1 },
        { forma: "FIADO", valor: 200, parcelas: 2 },
      ]),
    ).toBe(MENSAGEM_FIADO_DUPLICADO);
  });

  it("FIADO sem cliente", () => {
    expect(valida([{ forma: "FIADO", valor: TOTAL, parcelas: 1 }], TOTAL, false)).toBe(
      MENSAGEM_FIADO_SEM_CLIENTE,
    );
  });

  it("FIADO com 0 ou 13 parcelas (ou não inteiro)", () => {
    for (const parcelas of [0, 13, 2.5, -1]) {
      expect(valida([{ forma: "FIADO", valor: TOTAL, parcelas }]), String(parcelas)).toBe(
        "O Fiado deve ter de 1 a 12 parcelas.",
      );
    }
    expect(valida([{ forma: "FIADO", valor: TOTAL, parcelas: 12 }])).toBeNull();
    expect(valida([{ forma: "FIADO", valor: TOTAL, parcelas: 1 }])).toBeNull();
  });

  it("FIADO com maquininha", () => {
    expect(valida([{ forma: "FIADO", valor: TOTAL, parcelas: 1, adquirenteId: "stone" }])).toBe(
      "Fiado não usa maquininha. Remova a maquininha da linha.",
    );
  });

  it("débito com mais de uma parcela", () => {
    expect(
      valida([
        {
          forma: "CARTAO_DE_DEBITO",
          valor: TOTAL,
          adquirenteId: "stone",
          bandeira: "VISA",
          parcelas: 2,
        },
      ]),
    ).toBe("Cartão de débito é sempre em 1 parcela.");
  });

  it("cartão sem adquirente", () => {
    expect(valida([{ forma: "CARTAO_DE_DEBITO", valor: TOTAL }])).toBe(
      "Escolha a maquininha do pagamento em Cartão de débito.",
    );
    expect(valida([{ forma: "CARTAO_DE_CREDITO", valor: TOTAL, parcelas: 1 }])).toBe(
      "Escolha a maquininha do pagamento em Cartão de crédito.",
    );
  });

  it("adquirente inativa (fora da lista de ativas da API)", () => {
    expect(
      valida([{ forma: "CARTAO_DE_CREDITO", valor: TOTAL, adquirenteId: "inativa", parcelas: 1 }]),
    ).toBe("A maquininha escolhida em Cartão de crédito não está mais disponível. Escolha outra.");
  });

  it("débito numa adquirente sem tarifa de débito", () => {
    expect(
      valida([
        {
          forma: "CARTAO_DE_DEBITO",
          valor: TOTAL,
          adquirenteId: "cielo",
          bandeira: "VISA",
          parcelas: 1,
        },
      ]),
    ).toBe("A maquininha Cielo não aceita débito.");
  });

  it("crédito sem tarifa configurada para as parcelas escolhidas", () => {
    for (const parcelas of [4, 12, 0, undefined]) {
      expect(
        valida([
          {
            forma: "CARTAO_DE_CREDITO",
            valor: TOTAL,
            adquirenteId: "stone",
            bandeira: "VISA",
            parcelas,
          },
        ]),
        String(parcelas),
      ).toBe("Escolha o parcelamento do pagamento em Cartão de crédito.");
    }
    expect(
      valida([
        {
          forma: "CARTAO_DE_CREDITO",
          valor: TOTAL,
          adquirenteId: "cielo",
          bandeira: "VISA",
          parcelas: 2,
        },
      ]),
    ).toBe("Escolha o parcelamento do pagamento em Cartão de crédito.");
  });

  it("dinheiro com adquirente; PIX com adquirente que não recebe PIX (Item 4)", () => {
    // Item 4 — o PIX pode identificar a adquirente, mas só uma das que o Backend marca com PIX disponível.
    expect(valida([{ forma: "PIX", valor: TOTAL, adquirenteId: "stone" }])).toBe(
      "A adquirente escolhida no PIX não está mais disponível. Escolha outra ou “Sem adquirente”.",
    );
    expect(valida([{ forma: "DINHEIRO", valor: TOTAL, adquirenteId: "stone" }])).toBe(
      "Dinheiro não usa maquininha. Remova a maquininha da linha.",
    );
  });

  it("PIX ou dinheiro parcelado", () => {
    expect(valida([{ forma: "PIX", valor: TOTAL, parcelas: 2 }])).toBe(
      "PIX é sempre em 1 parcela.",
    );
  });

  it("código inválido ou texto livre", () => {
    for (const forma of ["Dinheiro", "Crédito", "Cartão", "VALE", ""]) {
      expect(valida([{ forma: forma as CodigoFormaPagamento, valor: TOTAL }]), forma).toMatch(
        /não é uma forma de pagamento válida/,
      );
    }
  });
});

describe("payload de POST /pdv/vendas (sem campos do contrato antigo)", () => {
  const linhas = [
    { forma: "DINHEIRO", valor: 50, modalidade: "dinheiro", tarifa: 1, totalParcelas: 3 },
    {
      forma: "CARTAO_DE_CREDITO",
      valor: 139.9,
      adquirenteId: "cielo",
      parcelas: 1,
      modalidade: "credito",
      id: "linha-local",
    },
    { forma: "FIADO", valor: 200, parcelas: 4, totalParcelas: 4, modalidade: null },
  ] as unknown as LinhaPagamento[];

  it("modalidade nunca é enviada (nem se estiver presa na linha)", () => {
    const envio = montarPagamentosParaEnvio(linhas, TOTAL);
    for (const p of envio) expect(p).not.toHaveProperty("modalidade");
  });

  it("totalParcelas nunca é enviado: as parcelas do Fiado vão em `parcelas`", () => {
    const envio = montarPagamentosParaEnvio(linhas, TOTAL);
    expect(JSON.stringify(envio)).not.toMatch(/totalParcelas/);
    expect(envio.find((p) => p.forma === "FIADO")).toEqual({
      forma: "FIADO",
      valor: 200,
      parcelas: 4,
    });
  });

  it("só os campos do DTO: forma, valor, parcelas, adquirenteId, bandeira e valorCobradoConfirmado (nada local)", () => {
    const permitidos = new Set([
      "forma",
      "valor",
      "parcelas",
      "adquirenteId",
      "bandeira",
      "valorCobradoConfirmado",
    ]);
    for (const p of montarPagamentosParaEnvio(linhas, TOTAL)) {
      for (const chave of Object.keys(p)) expect(permitidos.has(chave), chave).toBe(true);
    }
  });

  it("parcelas do Fiado não se confundem com as do cartão", () => {
    const envio = montarPagamentosParaEnvio(
      [
        {
          forma: "CARTAO_DE_CREDITO",
          valor: 189.9,
          adquirenteId: "stone",
          bandeira: "VISA",
          parcelas: 2,
        },
        { forma: "FIADO", valor: 200, parcelas: 10 },
      ],
      TOTAL,
    );
    expect(envio).toEqual([
      {
        forma: "CARTAO_DE_CREDITO",
        valor: 189.9,
        adquirenteId: "stone",
        bandeira: "VISA",
        parcelas: 2,
      },
      { forma: "FIADO", valor: 200, parcelas: 10 },
    ]);
  });
});

describe("Item 4 — bandeira, adquirente do PIX e total confirmado no payload", () => {
  const PIX_A: PdvAdquirente = {
    id: "pa",
    nome: "PIX A",
    modalidades: { pix: { disponivel: true } },
  };
  const PIX_B: PdvAdquirente = {
    id: "pb",
    nome: "PIX B",
    modalidades: { pix: { disponivel: true } },
  };

  it("cartão sem bandeira não segue; bandeira fora da combinação também não", () => {
    expect(
      valida([{ forma: "CARTAO_DE_CREDITO", valor: TOTAL, adquirenteId: "stone", parcelas: 3 }]),
    ).toBe("Escolha a bandeira do cartão em Cartão de crédito.");
    expect(valida([{ forma: "CARTAO_DE_DEBITO", valor: TOTAL, adquirenteId: "stone" }])).toBe(
      "Escolha a bandeira do cartão em Cartão de débito.",
    );
    expect(
      valida([
        {
          forma: "CARTAO_DE_CREDITO",
          valor: TOTAL,
          adquirenteId: "stone",
          parcelas: 6,
          bandeira: "ELO",
        },
      ]),
    ).toBe(
      "A bandeira Elo não é aceita em Cartão de crédito nesta maquininha em 6x. Escolha outra.",
    );
    expect(
      valida([
        {
          forma: "CARTAO_DE_CREDITO",
          valor: TOTAL,
          adquirenteId: "stone",
          parcelas: 6,
          bandeira: "MASTERCARD",
        },
      ]),
    ).toBeNull();
  });

  it("dinheiro e fiado não têm bandeira", () => {
    expect(valida([{ forma: "DINHEIRO", valor: TOTAL, bandeira: "VISA" }])).toBe(
      "Dinheiro não tem bandeira. Remova a bandeira da linha.",
    );
    expect(valida([{ forma: "PIX", valor: TOTAL, bandeira: "VISA" }])).toBe(
      "PIX não tem bandeira. Remova a bandeira da linha.",
    );
  });

  it("PIX: a adquirente é OPCIONAL — com uma, várias ou nenhuma, o PIX sem adquirente (isento) segue", () => {
    const linha: LinhaPagamento = { forma: "PIX", valor: TOTAL };
    expect(validarPagamentos([linha], TOTAL, [PIX_A], false)).toBeNull();
    expect(validarPagamentos([{ ...linha, adquirenteId: "pa" }], TOTAL, [PIX_A], false)).toBeNull();
    expect(validarPagamentos([linha], TOTAL, [PIX_A, PIX_B], false)).toBeNull();
    expect(
      validarPagamentos([{ ...linha, adquirenteId: "pb" }], TOTAL, [PIX_A, PIX_B], false),
    ).toBeNull();
    // Ausência de configuração ou de adquirente nunca bloqueia o PIX.
    expect(validarPagamentos([linha], TOTAL, [], false)).toBeNull();
    expect(validarPagamentos([linha], TOTAL, ADQ, false)).toBeNull();
    // Só uma adquirente escolhida que deixou de existir impede seguir.
    expect(validarPagamentos([{ ...linha, adquirenteId: "sumiu" }], TOTAL, [PIX_A], false)).toBe(
      "A adquirente escolhida no PIX não está mais disponível. Escolha outra ou “Sem adquirente”.",
    );
  });

  it("PIX sem adquirente: o payload vai sem adquirenteId (nunca uma adquirente fictícia) e o flag da tela não vai", () => {
    expect(
      montarPagamentosParaEnvio(
        [{ id: "x", forma: "PIX", valor: TOTAL, pixSemAdquirente: true } as LinhaPagamento],
        TOTAL,
      ),
    ).toEqual([{ forma: "PIX", valor: TOTAL }]);
  });
  it("payload: PIX com a adquirente escolhida; cartões com bandeira; o valor é sempre o da compra", () => {
    expect(
      montarPagamentosParaEnvio(
        [
          { forma: "PIX", valor: 89.9, adquirenteId: "pa" },
          { forma: "CARTAO_DE_DEBITO", valor: 300, adquirenteId: "stone", bandeira: "ELO" },
        ],
        TOTAL,
      ),
    ).toEqual([
      { forma: "PIX", valor: 89.9, adquirenteId: "pa" },
      {
        forma: "CARTAO_DE_DEBITO",
        valor: 300,
        adquirenteId: "stone",
        parcelas: 1,
        bandeira: "ELO",
      },
    ]);
  });

  it("valorCobradoConfirmado só no crédito e só para a linha confirmada (por id)", () => {
    const envio = montarPagamentosParaEnvio(
      [
        {
          id: "l1",
          forma: "CARTAO_DE_CREDITO",
          valor: 300,
          adquirenteId: "stone",
          parcelas: 6,
          bandeira: "VISA",
        },
        {
          id: "l2",
          forma: "CARTAO_DE_DEBITO",
          valor: 89.9,
          adquirenteId: "stone",
          bandeira: "VISA",
        },
      ],
      TOTAL,
      { l1: 319.15, l2: 999 },
    );
    expect(envio[0]).toEqual({
      forma: "CARTAO_DE_CREDITO",
      valor: 300,
      adquirenteId: "stone",
      parcelas: 6,
      bandeira: "VISA",
      valorCobradoConfirmado: 319.15,
    });
    expect(envio[1]).not.toHaveProperty("valorCobradoConfirmado");
    // Sem confirmação, o campo não vai (o Backend recusa com 409 se houver acréscimo).
    expect(
      montarPagamentosParaEnvio(
        [
          {
            id: "l1",
            forma: "CARTAO_DE_CREDITO",
            valor: TOTAL,
            adquirenteId: "stone",
            parcelas: 6,
            bandeira: "VISA",
          },
        ],
        TOTAL,
      )[0],
    ).not.toHaveProperty("valorCobradoConfirmado");
  });
});
