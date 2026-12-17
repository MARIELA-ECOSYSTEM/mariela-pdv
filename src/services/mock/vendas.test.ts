/**
 * G.2 — venda fictícia completa do modo mock (mesmo formato da resposta real).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { montarModeloComprovante } from "@/lib/comprovante";
import type { PdvVendaPayload } from "@/types/venda";
import { mockDataSource, montarVendaMock, problemaPagamentosMock, valorFinalMock } from "./index";

const PAYLOAD: PdvVendaPayload = {
  clienteId: "c1",
  itens: [{ produtoId: "p1", varianteId: "p1-lilas", tamanhoId: "p1-lilas-m", quantidade: 1 }],
  // Fase 5.2: o saldo é a linha FIADO, com as suas parcelas (sem totalParcelas).
  pagamentos: [
    { forma: "PIX", valor: 89.9 },
    { forma: "FIADO", valor: 300, parcelas: 3 },
  ],
};

afterEach(() => {
  vi.useRealTimers();
});

describe("venda mock", () => {
  it("tem os campos do comprovante e gera um modelo válido", () => {
    const venda = montarVendaMock(PAYLOAD, "chave-mock-1");

    expect(venda.itens?.[0]).toMatchObject({
      nome: "Vestido Midi Plissado",
      cor: "Lilás",
      tamanho: "M",
      quantidade: 1,
      subtotal: 389.9,
    });
    expect(venda).toMatchObject({
      clienteId: "c1",
      clienteNome: "Ana Beatriz Camargo",
      valorFinal: 389.9,
      valorPago: 89.9,
      valorPendente: 300,
    });
    expect(venda.parcelas).toHaveLength(3);
    expect(venda.parcelas?.reduce((s, p) => s + p.valor, 0)).toBeCloseTo(300, 2);

    const modelo = montarModeloComprovante(venda);
    expect(modelo?.situacao).toBe("parcial");
    expect(modelo?.aReceber?.valor).toBe(300);
  });

  it("Fase 5.2: o Fiado vira saldo pendente e parcelas; não aparece entre os pagamentos recebidos", () => {
    const venda = montarVendaMock(PAYLOAD, "chave-mock-fiado");
    expect(venda.pagamentos).toEqual([expect.objectContaining({ forma: "PIX", valor: 89.9 })]);
    expect(venda.pagamentos?.[0]).not.toHaveProperty("modalidade");
    // F-12 — o parcelamento do saldo é lido das parcelas registradas, não de um contador.
    expect(venda.parcelas).toHaveLength(3);
    expect(venda).not.toHaveProperty("totalParcelas");
  });

  it("Fase 5.2: o mock recusa como o Backend (soma diferente, FIADO sem cliente, campos antigos)", () => {
    const vf = valorFinalMock(PAYLOAD);
    expect(problemaPagamentosMock(PAYLOAD, vf)).toBeNull();
    expect(
      problemaPagamentosMock({ ...PAYLOAD, pagamentos: [{ forma: "PIX", valor: 89.9 }] }, vf),
    ).toMatch(
      /A soma dos pagamentos \(89\.90\) deve ser igual ao valor final da venda \(389\.90\)/,
    );
    const { clienteId: _semCliente, ...semCliente } = PAYLOAD;
    expect(problemaPagamentosMock(semCliente, vf)).toBe(
      "Cliente é obrigatório para vendas com saldo pendente (venda fiada).",
    );
    expect(
      problemaPagamentosMock({ ...PAYLOAD, totalParcelas: 3 } as unknown as PdvVendaPayload, vf),
    ).toMatch(/totalParcelas/);
    expect(
      problemaPagamentosMock(
        {
          ...PAYLOAD,
          pagamentos: [{ forma: "Dinheiro", valor: 389.9 }],
        } as unknown as PdvVendaPayload,
        vf,
      ),
    ).toMatch(/Forma de pagamento inválida/);
  });

  it("mesma chave → mesma venda (simulação da idempotência)", async () => {
    vi.useFakeTimers();
    const primeira = mockDataSource.vendas.criar(PAYLOAD, "chave-mock-repetida");
    await vi.advanceTimersByTimeAsync(1300);
    const segunda = mockDataSource.vendas.criar(PAYLOAD, "chave-mock-repetida");
    await vi.advanceTimersByTimeAsync(1300);

    expect(await segunda).toEqual(await primeira);
  });
});
