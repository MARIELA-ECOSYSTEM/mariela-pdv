/**
 * G.2 — modelo do comprovante: só a venda REGISTRADA pelo backend, sem recálculo.
 */
import { describe, expect, it } from "vitest";
import type { PdvVendaCriada } from "@/types/venda";
import {
  CABECALHO_COMPROVANTE,
  copiarClienteParaComprovante,
  copiarVendaConfirmada,
  montarModeloComprovante,
} from "./comprovante";

/** Venda como devolvida pelo backend (valores fictícios). */
function venda(extra: Partial<PdvVendaCriada> = {}): PdvVendaCriada {
  return {
    id: "v1",
    codigo: "VENDA-2026-12-05-0010",
    numero: "000010",
    dataVenda: "2026-12-05T14:30:00.000Z",
    status: "concluida",
    clienteId: null,
    clienteNome: "Consumidor final",
    vendedorNome: "Vendedora Teste",
    caixaCodigo: "CAIXA-0001",
    itens: [
      {
        produtoId: "p1",
        codProduto: "VST-1",
        nome: "Vestido Midi",
        cor: "Lilás",
        tamanho: "M",
        quantidade: 1,
        precoOriginal: 100,
        precoPraticado: 100,
        emPromocao: false,
        descontoItem: 0,
        subtotal: 100,
      },
    ],
    valorBruto: 100,
    descontoPromocional: 0,
    descontoVenda: 0,
    descontoTotal: 0,
    valorFinal: 100,
    valorPago: 100,
    valorPendente: 0,
    formaPagamento: "PIX",
    pagamentos: [{ forma: "PIX", valor: 100, parcelas: 1 }],
    parcelas: [],
    ...extra,
  };
}

describe("modelo do comprovante", () => {
  it("venda comum sem cliente: Consumidor final, sem telefone, quitada", () => {
    const m = montarModeloComprovante(venda())!;
    expect(m.loja).toEqual(CABECALHO_COMPROVANTE);
    expect(m.loja).toEqual({ marca: "MARIELA", subtitulo: "Moda Feminina" });
    expect(m.venda).toEqual({
      id: "v1",
      codigo: "VENDA-2026-12-05-0010",
      numero: "000010",
      data: "2026-12-05T14:30:00.000Z",
    });
    expect(m.cliente).toEqual({
      identificado: false,
      nome: "Consumidor final",
      codigo: null,
      telefone: null,
    });
    expect(m.vendedora).toBe("Vendedora Teste");
    expect(m.itens[0]).toMatchObject({
      nome: "Vestido Midi",
      variacao: "Lilás · M",
      quantidade: 1,
      subtotal: 100,
    });
    expect(m.pagamentos).toEqual([
      { forma: "PIX", valor: 100, parcelas: 1, rotulo: "PIX", acrescimo: 0, valorCobrado: null },
    ]);
    expect(m.aReceber).toBeNull();
    expect(m.situacao).toBe("quitada");
  });

  it("cliente identificado com telefone: usa a cópia do MESMO cliente da venda", () => {
    const m = montarModeloComprovante(venda({ clienteId: "c1", clienteNome: "Ana Souza" }), {
      id: "c1",
      codigo: "CLI-0001",
      nome: "Ana Souza",
      telefone: "(83) 99999-1234",
    })!;
    expect(m.cliente).toEqual({
      identificado: true,
      nome: "Ana Souza",
      codigo: "CLI-0001",
      telefone: "(83) 99999-1234",
    });
  });

  it("cópia de OUTRO cliente nunca empresta o telefone", () => {
    const m = montarModeloComprovante(venda({ clienteId: "c1", clienteNome: "Ana Souza" }), {
      id: "c2",
      nome: "Outra Pessoa",
      telefone: "(11) 98888-0000",
    })!;
    expect(m.cliente.telefone).toBeNull();
    expect(m.cliente.nome).toBe("Ana Souza");
  });

  it("venda sem cliente ignora uma cópia de cliente (ex.: estado da tela)", () => {
    const m = montarModeloComprovante(venda(), {
      id: "c1",
      nome: "Ana",
      telefone: "(83) 99999-1234",
    })!;
    expect(m.cliente).toMatchObject({ identificado: false, telefone: null });
  });

  it("descontos por item e da venda: repassados como registrados", () => {
    const m = montarModeloComprovante(
      venda({
        itens: [
          {
            nome: "Blusa",
            cor: "Off White",
            tamanho: "P",
            quantidade: 2,
            precoOriginal: 120,
            precoPraticado: 100,
            emPromocao: true,
            descontoItem: 10,
            subtotal: 190,
          },
        ],
        valorBruto: 240,
        descontoPromocional: 40,
        descontoVenda: 19,
        descontoTotal: 69,
        valorFinal: 171,
        valorPago: 171,
      }),
    )!;
    expect(m.itens[0]).toMatchObject({
      precoOriginal: 120,
      precoPraticado: 100,
      emPromocao: true,
      descontoItem: 10,
      subtotal: 190,
    });
    expect(m.totais).toEqual({
      valorBruto: 240,
      descontoPromocional: 40,
      descontoVenda: 19,
      descontoTotal: 69,
      valorFinal: 171,
      valorPago: 171,
      valorPendente: 0,
    });
  });

  it("múltiplos pagamentos com parcelas no rótulo", () => {
    const m = montarModeloComprovante(
      venda({
        pagamentos: [
          { forma: "DINHEIRO", valor: 40, parcelas: 1 },
          { forma: "CARTAO_DE_CREDITO", valor: 60, parcelas: 3 },
        ],
      }),
    )!;
    expect(m.pagamentos.map((p) => p.rotulo)).toEqual(["Dinheiro", "Cartão de crédito · 3x"]);
    expect(m.pagamentos.map((p) => p.valor)).toEqual([40, 60]);
  });

  it("Fase 5.2: código → rótulo oficial; texto antigo (forma antiga) fica como foi gravado", () => {
    const m = montarModeloComprovante(
      venda({
        pagamentos: [
          { forma: "PIX", valor: 10, parcelas: 1 },
          { forma: "CARTAO_DE_DEBITO", valor: 20, parcelas: 1 },
          { forma: "Vale-presente", valor: 70, parcelas: 1 },
        ],
      }),
    )!;
    expect(m.pagamentos.map((p) => p.rotulo)).toEqual(["PIX", "Cartão de débito", "Vale-presente"]);
  });

  it("pagamento parcial + Fiado: situação parcial, saldo e parcelas com vencimento", () => {
    const parcelas = [
      { numero: 1, total: 2, valor: 30, vencimento: "2026-12-05T14:30:00.000Z", pagoEm: null },
      { numero: 2, total: 2, valor: 30, vencimento: "2027-01-04T14:30:00.000Z", pagoEm: null },
    ];
    const m = montarModeloComprovante(
      venda({
        clienteId: "c1",
        clienteNome: "Ana Souza",
        valorPago: 40,
        valorPendente: 60,
        pagamentos: [{ forma: "PIX", valor: 40, parcelas: 1 }],
        parcelas,
      }),
    )!;
    expect(m.situacao).toBe("parcial");
    expect(m.aReceber).toEqual({ valor: 60, parcelas });
  });

  it("F-12: as parcelas do saldo vêm das parcelas registradas, mesmo se a resposta trouxer `totalParcelas` divergente", () => {
    const parcelas = [
      { numero: 1, total: 3, valor: 20, vencimento: "2026-12-05T14:30:00.000Z", pagoEm: null },
      { numero: 2, total: 3, valor: 20, vencimento: "2027-01-04T14:30:00.000Z", pagoEm: null },
      { numero: 3, total: 3, valor: 20, vencimento: "2027-02-03T14:30:00.000Z", pagoEm: null },
    ];
    const resposta = {
      ...venda({
        clienteId: "c1",
        valorPago: 40,
        valorPendente: 60,
        pagamentos: [{ forma: "PIX", valor: 40, parcelas: 1 }],
        parcelas,
      }),
      totalParcelas: 1,
    } as unknown as PdvVendaCriada;
    const m = montarModeloComprovante(copiarVendaConfirmada(resposta))!;
    expect(m.aReceber?.parcelas).toHaveLength(3);
    expect(m.aReceber?.parcelas.reduce((s, p) => s + p.valor, 0)).toBe(60);
  });

  it("F-12: várias formas recebidas + Fiado — cada forma com o seu valor, saldo à parte", () => {
    const m = montarModeloComprovante(
      venda({
        clienteId: "c1",
        valorFinal: 100,
        valorPago: 70,
        valorPendente: 30,
        pagamentos: [
          { forma: "DINHEIRO", valor: 20, parcelas: 1 },
          { forma: "PIX", valor: 50, parcelas: 1 },
        ],
        parcelas: [{ numero: 1, total: 1, valor: 30, vencimento: "2026-12-05T14:30:00.000Z" }],
      }),
    )!;
    expect(m.pagamentos.map((p) => [p.rotulo, p.valor])).toEqual([
      ["Dinheiro", 20],
      ["PIX", 50],
    ]);
    expect(m.aReceber).toEqual({ valor: 30, parcelas: [expect.objectContaining({ valor: 30 })] });
    expect(m.situacao).toBe("parcial");
  });

  it("100% Fiado: situação a receber, sem pagamentos no ato", () => {
    const m = montarModeloComprovante(
      venda({
        clienteId: "c1",
        valorPago: 0,
        valorPendente: 100,
        pagamentos: [],
        parcelas: [{ numero: 1, total: 1, valor: 100, vencimento: "2026-12-05T14:30:00.000Z" }],
      }),
    )!;
    expect(m.situacao).toBe("a_receber");
    expect(m.pagamentos).toEqual([]);
    expect(m.aReceber?.valor).toBe(100);
  });

  it("integridade: NUNCA recalcula — mesmo se a soma dos itens não bater, vale o registrado", () => {
    const m = montarModeloComprovante(
      venda({ valorFinal: 87.65, valorBruto: 999, valorPago: 87.65 }),
    )!;
    expect(m.totais.valorFinal).toBe(87.65);
    expect(m.totais.valorBruto).toBe(999);
    expect(m.itens[0]?.subtotal).toBe(100);
  });

  it("resposta incompleta (sem código, valor final ou itens): sem comprovante", () => {
    expect(montarModeloComprovante(venda({ codigo: undefined }))).toBeNull();
    expect(montarModeloComprovante(venda({ valorFinal: undefined }))).toBeNull();
    expect(montarModeloComprovante(venda({ itens: [] }))).toBeNull();
    expect(montarModeloComprovante({ id: "x", status: "concluida" })).toBeNull();
    expect(montarModeloComprovante(null)).toBeNull();
  });
});

describe("cópias guardadas", () => {
  it("cliente: só id, código, nome e telefone", () => {
    const original = { id: "c1", codigo: "CLI-1", nome: "Ana", telefone: "(83) 9", foto: "x.png" };
    expect(copiarClienteParaComprovante(original)).toEqual({
      id: "c1",
      codigo: "CLI-1",
      nome: "Ana",
      telefone: "(83) 9",
    });
    expect(copiarClienteParaComprovante(null)).toBeUndefined();
  });

  it("venda: cópia profunda só dos campos do comprovante (sem tarifa nem histórico)", () => {
    const resposta = {
      ...venda(),
      historico: [{ tipo: "criacao" }],
      totalParcelas: 1,
      pagamentos: [
        {
          forma: "Cartão de Crédito",
          valor: 100,
          parcelas: 1,
          modalidade: "credito" as const,
          tarifaAplicada: { percentual: 3 },
        },
      ],
    } as unknown as PdvVendaCriada;
    const copia = copiarVendaConfirmada(resposta);

    expect(copia).not.toHaveProperty("historico");
    // F-12: o contador antigo não é guardado na cópia do comprovante.
    expect(copia).not.toHaveProperty("totalParcelas");
    expect(copia.pagamentos?.[0]).not.toHaveProperty("tarifaAplicada");
    // Fase 5.2: a modalidade da resposta não é usada pelo comprovante (a forma já diz tudo).
    expect(copia.pagamentos?.[0]).not.toHaveProperty("modalidade");
    resposta.itens![0]!.subtotal = 1;
    resposta.pagamentos![0]!.valor = 1;
    expect(copia.itens?.[0]?.subtotal).toBe(100);
    expect(copia.pagamentos?.[0]?.valor).toBe(100);
  });
});
