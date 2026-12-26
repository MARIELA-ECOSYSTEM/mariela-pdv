/**
 * SIMULADO — adaptador mock (modo de apresentação): o cadastro de cliente do Item 3 segue as mesmas recusas do
 * backend e o cliente criado é encontrado na busca e entra na venda fictícia pelo `clienteId`.
 */
import { describe, expect, it } from "vitest";
import { mockDataSource } from "@/services/mock";
import { MOCK_CLIENTES, MOCK_PRODUTOS } from "@/data/mock.pdv";

describe("mock — clientes.criar (Item 3)", () => {
  it("cria, aparece na busca e entra na venda fictícia pelo clienteId", async () => {
    const criado = await mockDataSource.clientes.criar({
      nome: "  Cliente Mock Nova  ",
      telefone: "(83) 91234-5678",
    });
    expect(criado).toMatchObject({
      nome: "Cliente Mock Nova",
      telefone: "(83) 91234-5678",
      foto: null,
    });

    const busca = await mockDataSource.clientes.listar({ busca: "91234" });
    expect(busca.map((c) => c.id)).toContain(criado.id);

    const produto = MOCK_PRODUTOS.find((p) => p.variantes.some((v) => v.tamanhos.length > 0))!;
    const variante = produto.variantes.find((v) => v.tamanhos.length > 0)!;
    const venda = await mockDataSource.vendas.criar(
      {
        clienteId: criado.id,
        itens: [
          {
            produtoId: produto.id,
            varianteId: variante.id,
            tamanhoId: variante.tamanhos[0]!.id,
            quantidade: 1,
          },
        ],
        pagamentos: [{ forma: "FIADO", valor: produto.preco, parcelas: 1 }],
      },
      "chave-mock-item3-0001",
    );
    expect(venda.clienteId).toBe(criado.id);
    expect(venda.clienteNome).toBe("Cliente Mock Nova");
  }, 10_000);

  it("telefone já cadastrado (só dígitos) → 409; campos inválidos → 400", async () => {
    const existente = MOCK_CLIENTES.find((c) => c.telefone)!;
    await expect(
      mockDataSource.clientes.criar({ nome: "Duplicada", telefone: ` ${existente.telefone!} ` }),
    ).rejects.toMatchObject({
      status: 409,
      message: "Já existe um cliente cadastrado com este telefone.",
    });
    await expect(
      mockDataSource.clientes.criar({ nome: "   ", telefone: "83912340000" }),
    ).rejects.toMatchObject({
      status: 400,
    });
  });
});
