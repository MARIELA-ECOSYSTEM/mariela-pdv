/**
 * G.2 — o controle de venda guarda a venda REGISTRADA pelo backend e a cópia do
 * cliente, sem mudar idempotência, resultado desconhecido nem conflito.
 * Envio falso (sem backend, sem HTTP).
 */
import { describe, expect, it, vi } from "vitest";
import { PdvHttpError } from "@/services/api/client";
import type { PdvVendaCriada, PdvVendaPayload } from "@/types/venda";
import { criarControleVenda } from "./controle-venda";

const PAYLOAD = {
  itens: [],
  pagamentos: [{ forma: "PIX", valor: 100 }],
} as unknown as PdvVendaPayload;
const CLIENTE = {
  id: "c1",
  codigo: "CLI-0001",
  nome: "Ana Souza",
  telefone: "(83) 99999-1234",
  foto: "a.png",
};

const VENDA: PdvVendaCriada = {
  id: "venda-1",
  codigo: "VENDA-0001",
  numero: "000001",
  dataVenda: "2026-12-05T14:30:00.000Z",
  status: "concluida",
  clienteId: "c1",
  clienteNome: "Ana Souza",
  vendedorNome: "Vendedora",
  itens: [
    {
      nome: "Vestido",
      cor: "Lilás",
      tamanho: "M",
      quantidade: 1,
      precoPraticado: 100,
      subtotal: 100,
    },
  ],
  valorFinal: 100,
  valorPago: 100,
  valorPendente: 0,
  pagamentos: [{ forma: "PIX", valor: 100, parcelas: 1 }],
  parcelas: [],
};

function controle(enviar: (p: PdvVendaPayload, k: string) => Promise<PdvVendaCriada>) {
  let n = 0;
  return criarControleVenda({ enviar, gerarChave: () => `chave-${++n}` });
}

describe("venda confirmada e cópia do cliente", () => {
  it("concluída: guarda a venda registrada (cópia) e o cliente mínimo", async () => {
    const c = controle(vi.fn().mockResolvedValue(VENDA));

    await c.finalizar(PAYLOAD, { itens: [], total: 100, cliente: CLIENTE });

    expect(c.tentativa).toMatchObject({
      estado: "concluida",
      vendaId: "venda-1",
      codigo: "VENDA-0001",
      valorFinal: 100,
    });
    expect(c.tentativa?.vendaConfirmada).toMatchObject({
      codigo: "VENDA-0001",
      valorFinal: 100,
      clienteId: "c1",
    });
    expect(c.tentativa?.vendaConfirmada).not.toBe(VENDA); // cópia, não a referência
    expect(c.tentativa?.cliente).toEqual({
      id: "c1",
      codigo: "CLI-0001",
      nome: "Ana Souza",
      telefone: "(83) 99999-1234",
    });
  });

  it("a cópia do cliente não muda quando a tela limpa ou altera o cliente", async () => {
    const clienteDaTela = { ...CLIENTE };
    const c = controle(vi.fn().mockResolvedValue(VENDA));

    await c.finalizar(PAYLOAD, { itens: [], total: 100, cliente: clienteDaTela });
    clienteDaTela.nome = "Alterado";
    clienteDaTela.telefone = "";

    expect(c.tentativa?.cliente).toEqual({
      id: "c1",
      codigo: "CLI-0001",
      nome: "Ana Souza",
      telefone: "(83) 99999-1234",
    });
  });

  it("venda sem cliente: nenhuma cópia de cliente", async () => {
    const c = controle(
      vi.fn().mockResolvedValue({ ...VENDA, clienteId: null, clienteNome: "Consumidor final" }),
    );
    await c.finalizar(PAYLOAD, { itens: [], total: 100, cliente: null });
    expect(c.tentativa?.cliente).toBeUndefined();
    expect(c.tentativa?.vendaConfirmada?.clienteNome).toBe("Consumidor final");
  });

  it("resultado desconhecido e recusa NÃO geram venda confirmada; a repetição usa a mesma chave", async () => {
    const enviar = vi
      .fn()
      .mockRejectedValueOnce(new PdvHttpError("A operação demorou demais. Tente novamente."))
      .mockRejectedValueOnce(new PdvHttpError("Estoque insuficiente", 400))
      .mockResolvedValueOnce(VENDA);
    const c = controle(enviar);

    await c.finalizar(PAYLOAD, { itens: [], total: 100, cliente: CLIENTE });
    expect(c.tentativa).toMatchObject({ estado: "desconhecida", pendencia: "desconhecida" });
    expect(c.tentativa?.vendaConfirmada).toBeUndefined();

    await c.finalizar(PAYLOAD, { itens: [], total: 100, cliente: CLIENTE });
    expect(c.tentativa).toMatchObject({ estado: "erro", pendencia: "desconhecida" });
    expect(c.tentativa?.vendaConfirmada).toBeUndefined();

    await c.finalizar(PAYLOAD, { itens: [], total: 100, cliente: CLIENTE });
    expect(c.tentativa?.estado).toBe("concluida");
    expect(c.tentativa?.vendaConfirmada?.codigo).toBe("VENDA-0001");
    expect(enviar.mock.calls.map((call) => call[1])).toEqual(["chave-1", "chave-1", "chave-1"]);
  });

  it("conflito continua bloqueando o reenvio e não gera venda confirmada", async () => {
    const c = controle(
      vi
        .fn()
        .mockRejectedValue(
          new PdvHttpError(
            "Esta idempotencyKey já foi usada para registrar uma venda diferente.",
            409,
          ),
        ),
    );
    await c.finalizar(PAYLOAD, { itens: [], total: 100, cliente: CLIENTE });
    expect(c.tentativa).toMatchObject({ estado: "conflito", pendencia: "conflito" });
    expect(c.tentativa?.vendaConfirmada).toBeUndefined();
    expect(c.finalizar(PAYLOAD, { itens: [], total: 100 })).toBeNull();
  });

  it("depois de concluída, não há novo envio (comprovante é só leitura)", async () => {
    const enviar = vi.fn().mockResolvedValue(VENDA);
    const c = controle(enviar);
    await c.finalizar(PAYLOAD, { itens: [], total: 100, cliente: CLIENTE });
    expect(c.finalizar(PAYLOAD, { itens: [], total: 100, cliente: CLIENTE })).toBeNull();
    expect(enviar).toHaveBeenCalledTimes(1);
  });
});
