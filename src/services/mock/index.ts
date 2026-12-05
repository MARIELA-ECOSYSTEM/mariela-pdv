/**
 * Adaptador MOCK do MARIELA PDV.
 * Reproduz exatamente as mesmas portas do adaptador de API real, com dados
 * locais de src/data/mock.pdv.ts. Serve apenas para operar a interface antes
 * da integração com o mariela-backend.
 *
 * Nenhum comportamento aqui deve ser copiado para o adaptador real: o backend
 * é a autoridade sobre preço, estoque, caixa, venda e autenticação.
 */
import {
  MOCK_ADQUIRENTES,
  MOCK_CLIENTES,
  MOCK_FORMAS_PAGAMENTO,
  MOCK_PRODUTOS,
} from "@/data/mock.pdv";
import { PdvTokenStorage } from "@/lib/pdv-token-storage";
import { PdvHttpError } from "@/services/api/client";
import type { PdvDataSource } from "@/services/ports";
import type { PdvBuscaParams, PdvPagina } from "@/types/api";
import type { PdvLoginPayload, PdvVendedor } from "@/types/auth";
import type { PdvCaixa } from "@/types/caixa";
import type { PdvCliente } from "@/types/cliente";
import type { PdvDesconto } from "@/types/desconto";
import type { PdvProduto } from "@/types/produto";
import type { PdvVendaCriada, PdvVendaPayload } from "@/types/venda";

function espera<T>(valor: T, ms: number): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(valor), ms));
}

function contemTermo(texto: string | undefined | null, termo: string): boolean {
  return (texto ?? "").toLowerCase().includes(termo);
}

let caixaMock: PdvCaixa | null = null;

/** G.2 — vendas fictícias por chave: mesma chave → mesma venda (como o backend). */
const vendasMock = new Map<string, PdvVendaCriada>();

const centavos = (v: number) => Math.round(v * 100) / 100;

function descontoMock(base: number, desconto: PdvDesconto | undefined): number {
  if (!desconto || desconto.valor <= 0) return 0;
  const valor = desconto.tipo === "percentual" ? (base * desconto.valor) / 100 : desconto.valor;
  return centavos(Math.min(base, valor));
}

/**
 * G.2 — venda FICTÍCIA completa (mesmo formato da resposta real de
 * POST /pdv/vendas), só para operar a interface em modo mock. Nenhuma regra
 * daqui vale para o adaptador real: lá o backend é a autoridade dos valores.
 */
export function montarVendaMock(payload: PdvVendaPayload, idempotencyKey: string): PdvVendaCriada {
  const sequencial = vendasMock.size + 1;
  const agora = new Date();
  const itens = payload.itens.map((item) => {
    const produto = MOCK_PRODUTOS.find((p) => p.id === item.produtoId);
    const variante = produto?.variantes.find((v) => v.id === item.varianteId);
    const tamanho = variante?.tamanhos.find((t) => t.id === item.tamanhoId);
    const preco = produto?.preco ?? 0;
    const bruto = centavos(preco * item.quantidade);
    const descontoItem = descontoMock(bruto, item.desconto);
    return {
      produtoId: item.produtoId,
      codProduto: produto?.codigo ?? item.produtoId,
      nome: produto?.nome ?? "Produto",
      cor: variante?.cor ?? null,
      tamanho: tamanho?.tamanho ?? null,
      quantidade: item.quantidade,
      precoOriginal: preco,
      precoPraticado: preco,
      emPromocao: false,
      descontoItem,
      subtotal: centavos(bruto - descontoItem),
    };
  });
  const valorBruto = centavos(itens.reduce((s, i) => s + (i.precoOriginal ?? 0) * i.quantidade, 0));
  const subtotal = centavos(itens.reduce((s, i) => s + i.subtotal, 0));
  const descontoVenda = descontoMock(subtotal, payload.descontoVenda);
  const valorFinal = centavos(subtotal - descontoVenda);
  const valorPago = centavos(payload.pagamentos.reduce((s, p) => s + p.valor, 0));
  const valorPendente = centavos(Math.max(0, valorFinal - valorPago));
  const totalParcelas = valorPendente > 0 ? (payload.totalParcelas ?? 1) : 1;
  const valorParcela = centavos(valorPendente / totalParcelas);
  const cliente = MOCK_CLIENTES.find((c) => c.id === payload.clienteId);
  return {
    id: `mock-venda-${idempotencyKey.slice(0, 8)}`,
    codigo: `VENDA-MOCK-${String(sequencial).padStart(4, "0")}`,
    numero: String(sequencial).padStart(6, "0"),
    dataVenda: agora.toISOString(),
    status: valorPendente > 0 ? "em_pagamento" : "concluida",
    clienteId: cliente?.id ?? null,
    clienteNome: cliente?.nome ?? "Consumidor final",
    vendedorNome: "Vendedor",
    caixaCodigo: "CAIXA-MOCK",
    itens,
    valorBruto,
    descontoPromocional: 0,
    descontoVenda,
    descontoTotal: centavos(valorBruto - valorFinal),
    valorFinal,
    valorPago,
    valorPendente,
    formaPagamento: payload.pagamentos[0]?.forma ?? "Fiado",
    totalParcelas,
    pagamentos: payload.pagamentos.map((p) => ({
      forma: p.forma,
      valor: p.valor,
      parcelas: p.parcelas ?? 1,
      modalidade: p.modalidade ?? null,
      dataPagamento: agora.toISOString(),
    })),
    parcelas:
      valorPendente > 0
        ? Array.from({ length: totalParcelas }, (_, i) => {
            const vencimento = new Date(agora);
            vencimento.setDate(vencimento.getDate() + i * 30);
            return {
              numero: i + 1,
              total: totalParcelas,
              valor:
                i === totalParcelas - 1
                  ? centavos(valorPendente - valorParcela * (totalParcelas - 1))
                  : valorParcela,
              vencimento: vencimento.toISOString(),
              pagoEm: null,
            };
          })
        : [],
  };
}

export const mockDataSource: PdvDataSource = {
  kind: "mock",

  auth: {
    async login(payload: PdvLoginPayload): Promise<PdvVendedor> {
      await espera(null, 900);
      if (!payload.login.trim() || payload.senha.trim().length < 3) {
        throw new PdvHttpError("Login ou senha incorretos. Confira e tente novamente.", 401);
      }
      const vendedor: PdvVendedor = {
        id: "mock-vendedor",
        codigo: payload.login.trim(),
        nome: payload.login.trim(),
        foto: null,
        ativo: true,
      };
      PdvTokenStorage.setTokens("mock-access-token", "mock-refresh-token");
      return vendedor;
    },
    async logout(): Promise<void> {
      PdvTokenStorage.clear();
      caixaMock = null;
    },
    async me(): Promise<PdvVendedor> {
      if (!PdvTokenStorage.getAccessToken()) {
        throw new PdvHttpError("Sua sessão expirou. Entre novamente para continuar.", 401);
      }
      return { id: "mock-vendedor", codigo: "VEN-0001", nome: "Vendedor", foto: null, ativo: true };
    },
  },

  caixa: {
    atual(): Promise<PdvCaixa | null> {
      return espera(caixaMock, 700);
    },
    async abrir(valorAbertura: number): Promise<PdvCaixa> {
      caixaMock = {
        id: "mock-caixa",
        abertoEm: new Date().toISOString(),
        valorAbertura,
      };
      return espera(caixaMock, 900);
    },
  },

  produtos: {
    listar(params?: PdvBuscaParams): Promise<PdvPagina<PdvProduto>> {
      const termo = (params?.busca ?? "").trim().toLowerCase();
      const lista = termo
        ? MOCK_PRODUTOS.filter((p) => contemTermo(p.nome, termo) || contemTermo(p.codigo, termo))
        : MOCK_PRODUTOS;
      // Mesma paginação do backend (page/limit → meta).
      const limit = params?.limit ?? 30;
      const pagina = params?.page ?? 1;
      return espera(
        {
          itens: lista.slice((pagina - 1) * limit, pagina * limit),
          pagina,
          totalPaginas: Math.max(1, Math.ceil(lista.length / limit)),
          total: lista.length,
        },
        600,
      );
    },
    async obter(id: string): Promise<PdvProduto> {
      const produto = MOCK_PRODUTOS.find((p) => p.id === id);
      if (!produto) throw new PdvHttpError("Não encontramos o que você buscou.", 404);
      return espera(produto, 300);
    },
  },

  clientes: {
    listar(params?: PdvBuscaParams): Promise<PdvCliente[]> {
      const termo = (params?.busca ?? "").trim().toLowerCase();
      const digitos = termo.replace(/\D/g, "");
      const lista = MOCK_CLIENTES.filter(
        (c) =>
          !termo ||
          contemTermo(c.nome, termo) ||
          contemTermo(c.codigo, termo) ||
          (digitos.length > 0 && (c.telefone ?? "").replace(/\D/g, "").includes(digitos)),
      );
      return espera(lista, 350);
    },
  },

  pagamentos: {
    listarFormas(): Promise<string[]> {
      return espera(MOCK_FORMAS_PAGAMENTO, 300);
    },
    listarAdquirentes() {
      return espera(MOCK_ADQUIRENTES, 300);
    },
  },

  vendas: {
    async criar(payload: PdvVendaPayload, idempotencyKey: string): Promise<PdvVendaCriada> {
      // Mesma chave → mesma venda (simulação da idempotência do backend real).
      const venda = vendasMock.get(idempotencyKey) ?? montarVendaMock(payload, idempotencyKey);
      vendasMock.set(idempotencyKey, venda);
      return espera(venda, 1200);
    },
  },
};
