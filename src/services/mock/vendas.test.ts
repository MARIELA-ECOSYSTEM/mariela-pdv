/**
 * G.2 — venda fictícia completa do modo mock (mesmo formato da resposta real).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { montarModeloComprovante } from "@/lib/comprovante";
import type { PdvVendaPayload } from "@/types/venda";
import { mockDataSource, montarVendaMock } from "./index";

const PAYLOAD: PdvVendaPayload = {
  clienteId: "c1",
  itens: [{ produtoId: "p1", varianteId: "p1-lilas", tamanhoId: "p1-lilas-m", quantidade: 1 }],
  pagamentos: [{ forma: "PIX", valor: 89.9 }],
  totalParcelas: 3,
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

  it("mesma chave → mesma venda (simulação da idempotência)", async () => {
    vi.useFakeTimers();
    const primeira = mockDataSource.vendas.criar(PAYLOAD, "chave-mock-repetida");
    await vi.advanceTimersByTimeAsync(1300);
    const segunda = mockDataSource.vendas.criar(PAYLOAD, "chave-mock-repetida");
    await vi.advanceTimersByTimeAsync(1300);

    expect(await segunda).toEqual(await primeira);
  });
});
