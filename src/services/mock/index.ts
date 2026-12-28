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
import type { PdvCliente, PdvClienteCadastro } from "@/types/cliente";
import { digitosDoTelefone, validarCadastroCliente } from "@/lib/cliente-cadastro";
import type { PdvDesconto } from "@/types/desconto";
import type { PdvProduto } from "@/types/produto";
import type { PdvFormaPagamento } from "@/types/pagamento";
import type { PdvPreviaPagamento, PdvPreviaPedido } from "@/types/previa";
import type { PdvVendaCriada, PdvVendaPayload } from "@/types/venda";
import { bandeirasDisponiveis } from "@/lib/adquirente";
import { ehCodigoFormaPagamento, LIMITE_PARCELAS_FIADO } from "@/lib/pagamento";

function espera<T>(valor: T, ms: number): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(valor), ms));
}

function contemTermo(texto: string | undefined | null, termo: string): boolean {
  return (texto ?? "").toLowerCase().includes(termo);
}

let caixaMock: PdvCaixa | null = null;

/** Item 3 — clientes cadastrados pela tela em modo mock (somem ao recarregar). */
const clientesCadastradosMock: PdvCliente[] = [];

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
function itensMock(payload: PdvVendaPayload) {
  return payload.itens.map((item) => {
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
}

/** Valor final fictício (mesma ordem de descontos do Backend). */
export function valorFinalMock(payload: PdvVendaPayload): number {
  const subtotal = centavos(itensMock(payload).reduce((s, i) => s + i.subtotal, 0));
  return centavos(subtotal - descontoMock(subtotal, payload.descontoVenda));
}

/**
 * Fase 5.1/5.2 — as MESMAS recusas de linha do Backend (`validarLinhasDaVenda`
 * e as regras de forma), com as mesmas mensagens, para operar a tela em mock.
 * Não substitui o Backend: lá adquirente e tarifa também são conferidas no banco.
 */
export function problemaPagamentosMock(
  payload: PdvVendaPayload,
  valorFinal: number,
): string | null {
  const corpo = payload as unknown as Record<string, unknown>;
  if ("totalParcelas" in corpo) return "property totalParcelas should not exist";
  for (const linha of payload.pagamentos) {
    if ("modalidade" in (linha as object)) return "property modalidade should not exist";
    if (!ehCodigoFormaPagamento(linha.forma)) {
      return "Forma de pagamento inválida. Use: DINHEIRO, PIX, CARTAO_DE_DEBITO, CARTAO_DE_CREDITO, FIADO.";
    }
    if (!Number.isFinite(linha.valor) || linha.valor <= 0)
      return "Valor do pagamento deve ser maior que zero.";
  }
  const fiados = payload.pagamentos.filter((p) => p.forma === "FIADO");
  if (fiados.length > 1) return "A venda aceita no máximo uma linha FIADO.";
  const fiado = fiados[0];
  if (fiado) {
    if (!payload.clienteId)
      return "Cliente é obrigatório para vendas com saldo pendente (venda fiada).";
    if (fiado.adquirenteId) return "Adquirente não deve ser informada para FIADO.";
    const n = fiado.parcelas ?? 1;
    if (!Number.isInteger(n) || n < 1 || n > LIMITE_PARCELAS_FIADO) {
      return `FIADO deve ter de 1 a ${LIMITE_PARCELAS_FIADO} parcelas.`;
    }
  }
  for (const linha of payload.pagamentos) {
    const cartao = linha.forma === "CARTAO_DE_DEBITO" || linha.forma === "CARTAO_DE_CREDITO";
    if (linha.forma === "FIADO") continue;
    // Item 4 — o PIX pode identificar a adquirente que recebeu; dinheiro nunca.
    if (!cartao && linha.forma !== "PIX" && linha.adquirenteId)
      return "Adquirente não deve ser informado para este pagamento.";
    if (!cartao && linha.bandeira) return "Bandeira só pode ser informada em pagamento no cartão.";
    if (cartao && !linha.adquirenteId) return "Adquirente é obrigatório para pagamento no cartão.";
    if (linha.forma === "CARTAO_DE_CREDITO" && (linha.parcelas ?? 1) > 3) {
      // O mock não calcula acréscimo (Item 4): o crédito acima de 3x só existe contra o Backend real.
      return `Crédito em ${linha.parcelas}x não está configurado para esta adquirente.`;
    }
    if (linha.forma === "CARTAO_DE_CREDITO" && !linha.parcelas) {
      return "Parcelamento no crédito deve ser informado.";
    }
    if (linha.forma !== "CARTAO_DE_CREDITO" && (linha.parcelas ?? 1) !== 1) {
      return "Este pagamento deve ser em 1 parcela.";
    }
  }
  const soma = centavos(payload.pagamentos.reduce((s, p) => s + centavos(p.valor), 0));
  if (soma !== valorFinal) {
    return `A soma dos pagamentos (${soma.toFixed(2)}) deve ser igual ao valor final da venda (${valorFinal.toFixed(2)}). Use uma linha FIADO para o saldo que a cliente fica devendo.`;
  }
  return null;
}

export function montarVendaMock(payload: PdvVendaPayload, idempotencyKey: string): PdvVendaCriada {
  const sequencial = vendasMock.size + 1;
  const agora = new Date();
  const itens = itensMock(payload);
  const valorBruto = centavos(itens.reduce((s, i) => s + (i.precoOriginal ?? 0) * i.quantidade, 0));
  const subtotal = centavos(itens.reduce((s, i) => s + i.subtotal, 0));
  const descontoVenda = descontoMock(subtotal, payload.descontoVenda);
  const valorFinal = centavos(subtotal - descontoVenda);
  // FIADO é o saldo pendente (não vira pagamento recebido), com as parcelas da própria linha.
  const recebidos = payload.pagamentos.filter((p) => p.forma !== "FIADO");
  const fiado = payload.pagamentos.find((p) => p.forma === "FIADO");
  const valorPago = centavos(recebidos.reduce((s, p) => s + p.valor, 0));
  const valorPendente = fiado ? centavos(fiado.valor) : 0;
  const totalParcelas = fiado ? (fiado.parcelas ?? 1) : 1;
  const valorParcela = centavos(valorPendente / totalParcelas);
  const cliente = [...MOCK_CLIENTES, ...clientesCadastradosMock].find(
    (c) => c.id === payload.clienteId,
  );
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
    formaPagamento: recebidos[0]?.forma ?? (fiado ? "FIADO" : "A definir"),
    // Item 4 — observação da venda como o backend grava (sem espaços nas pontas).
    observacao: payload.observacao?.trim() ?? "",
    pagamentos: recebidos.map((p) => ({
      forma: p.forma,
      valor: p.valor,
      parcelas: p.parcelas ?? 1,
      dataPagamento: agora.toISOString(),
    })),
    parcelas:
      valorPendente > 0
        ? Array.from({ length: totalParcelas }, (_, i) => {
            const vencimento = new Date(agora);
            // Fase 8.6 (C-10) — como o backend: a 1ª parcela vence 30 dias após a venda (a n-ésima, n × 30).
            vencimento.setDate(vencimento.getDate() + (i + 1) * 30);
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
      await PdvTokenStorage.setTokens("mock-access-token", "mock-refresh-token");
      return vendedor;
    },
    async logout(): Promise<void> {
      await PdvTokenStorage.clear();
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
      const lista = [...MOCK_CLIENTES, ...clientesCadastradosMock].filter(
        (c) =>
          !termo ||
          contemTermo(c.nome, termo) ||
          contemTermo(c.codigo, termo) ||
          (digitos.length > 0 && (c.telefone ?? "").replace(/\D/g, "").includes(digitos)),
      );
      return espera(lista, 350);
    },
    /**
     * Item 3 — cadastro FICTÍCIO em memória (só para operar a tela em mock), com as mesmas recusas do backend: campos
     * inválidos → 400 e telefone já cadastrado (comparando só os dígitos) → 409, com as mesmas mensagens.
     */
    async criar(payload: PdvClienteCadastro): Promise<PdvCliente> {
      await espera(null, 500);
      const { erros, payload: corpo } = validarCadastroCliente({
        nome: payload.nome ?? "",
        telefone: payload.telefone ?? "",
        dataNascimento: payload.dataNascimento ?? "",
        observacao: payload.observacao ?? "",
      });
      const primeiroErro = Object.values(erros)[0];
      if (primeiroErro) throw new PdvHttpError(primeiroErro, 400, "VALIDATION_ERROR");
      const digitos = digitosDoTelefone(corpo.telefone);
      const todos = [...MOCK_CLIENTES, ...clientesCadastradosMock];
      if (todos.some((c) => digitosDoTelefone(c.telefone ?? "") === digitos)) {
        throw new PdvHttpError(
          "Já existe um cliente cadastrado com este telefone.",
          409,
          "CONFLICT",
        );
      }
      const numero = todos.length + 1;
      const cliente: PdvCliente = {
        id: `mock-cliente-${numero}`,
        codigo: `CLI-${String(numero).padStart(4, "0")}`,
        nome: corpo.nome,
        foto: null,
        telefone: corpo.telefone,
      };
      clientesCadastradosMock.push(cliente);
      return cliente;
    },
  },

  pagamentos: {
    listarFormas(): Promise<PdvFormaPagamento[]> {
      return espera(MOCK_FORMAS_PAGAMENTO, 300);
    },
    listarAdquirentes() {
      return espera(MOCK_ADQUIRENTES, 300);
    },
    /**
     * Item 4 — prévia FICTÍCIA: as maquininhas do mock só têm crédito até 3x (a loja absorve a tarifa), então o
     * total é sempre o valor da compra. Nenhum acréscimo é calculado aqui; combinações fora do mock são recusadas
     * com a mesma mensagem do Backend.
     */
    async previa(pedido: PdvPreviaPedido): Promise<PdvPreviaPagamento> {
      await espera(null, 250);
      const adquirente = MOCK_ADQUIRENTES.find((a) => a.id === pedido.adquirenteId);
      const cartao = pedido.forma === "CARTAO_DE_DEBITO" ? "debito" : "credito";
      const configurada =
        !!adquirente &&
        !!pedido.bandeira &&
        bandeirasDisponiveis(adquirente, cartao, pedido.parcelas).includes(pedido.bandeira);
      if (pedido.forma !== "PIX" && !configurada) {
        throw new PdvHttpError(
          cartao === "debito"
            ? "Pagamento no débito não está configurado para esta adquirente."
            : `Crédito em ${pedido.parcelas}x não está configurado para esta adquirente.`,
          400,
          "VALIDATION_ERROR",
        );
      }
      return {
        forma: pedido.forma,
        adquirenteId: pedido.adquirenteId ?? null,
        bandeira: pedido.bandeira ?? null,
        parcelas: pedido.parcelas ?? 1,
        valorOriginal: pedido.valor,
        acrescimo: 0,
        valorCobrado: pedido.valor,
        repasseAoCliente: false,
        responsavel: pedido.adquirenteId ? "LOJA" : null,
        origemConfiguracao: pedido.forma === "PIX" ? "PIX" : "PADRAO",
      };
    },
  },

  vendas: {
    async criar(payload: PdvVendaPayload, idempotencyKey: string): Promise<PdvVendaCriada> {
      // Mesma chave → mesma venda (simulação da idempotência do backend real).
      const existente = vendasMock.get(idempotencyKey);
      if (!existente) {
        // Mesmas recusas de linha do Backend (Fase 5.1), para a tela mostrar o 400.
        const problema = problemaPagamentosMock(payload, valorFinalMock(payload));
        if (problema) {
          await espera(null, 300);
          throw new PdvHttpError(problema, 400);
        }
      }
      const venda = existente ?? montarVendaMock(payload, idempotencyKey);
      vendasMock.set(idempotencyKey, venda);
      return espera(venda, 1200);
    },
  },
};
