/**
 * G.2 — modelo do comprovante de venda.
 *
 * Fonte de verdade: EXCLUSIVAMENTE a venda devolvida pelo backend após a
 * confirmação (`POST /pdv/vendas`). Nada aqui recalcula valores nem usa o
 * carrinho local: os números são repassados exatamente como registrados.
 * Funções puras — sem React, sem rede, sem efeitos sobre a venda.
 */
import { ROTULO_BANDEIRA, ehBandeira } from "@/lib/adquirente";
import { rotuloDaForma } from "@/lib/pagamento";
import type { PdvCliente } from "@/types/cliente";
import type {
  PdvClienteComprovante,
  PdvVendaCriada,
  PdvVendaItemRegistrado,
  PdvVendaPagamentoRegistrado,
  PdvVendaParcelaRegistrada,
} from "@/types/venda";

/** Cabeçalho fixo da primeira versão (decisão aprovada na G.1). */
export const CABECALHO_COMPROVANTE = { marca: "MARIELA", subtitulo: "Moda Feminina" } as const;

/** Cópia mínima do cliente (id, código, nome, telefone) — nada mais é guardado. */
export function copiarClienteParaComprovante(
  cliente: Pick<PdvCliente, "id" | "codigo" | "nome" | "telefone"> | null | undefined,
): PdvClienteComprovante | undefined {
  if (!cliente) return undefined;
  return {
    id: cliente.id,
    nome: cliente.nome,
    ...(cliente.codigo ? { codigo: cliente.codigo } : {}),
    ...(cliente.telefone ? { telefone: cliente.telefone } : {}),
  };
}

const copiarItem = (i: PdvVendaItemRegistrado): PdvVendaItemRegistrado => ({
  produtoId: i.produtoId,
  codProduto: i.codProduto,
  nome: i.nome,
  cor: i.cor ?? null,
  tamanho: i.tamanho ?? null,
  quantidade: i.quantidade,
  precoOriginal: i.precoOriginal,
  precoPraticado: i.precoPraticado,
  emPromocao: i.emPromocao,
  descontoItem: i.descontoItem,
  subtotal: i.subtotal,
});

/**
 * Item 4 — do snapshot da tarifa, o comprovante guarda só a COBRANÇA à cliente (bandeira, acréscimo do parcelamento e
 * total cobrado), nunca dados internos. Sem acréscimo, nada da tarifa é copiado.
 */
const copiarPagamento = (p: PdvVendaPagamentoRegistrado): PdvVendaPagamentoRegistrado => {
  const tarifa = p.tarifaAplicada;
  const acrescimo = typeof tarifa?.acrescimo === "number" ? tarifa.acrescimo : 0;
  const valorCobrado = typeof tarifa?.valorCobrado === "number" ? tarifa.valorCobrado : null;
  return {
    forma: p.forma,
    valor: p.valor,
    parcelas: p.parcelas,
    dataPagamento: p.dataPagamento,
    ...(tarifa?.bandeira || (acrescimo > 0 && valorCobrado !== null)
      ? {
          tarifaAplicada: {
            ...(tarifa?.bandeira ? { bandeira: tarifa.bandeira } : {}),
            ...(acrescimo > 0 && valorCobrado !== null ? { acrescimo, valorCobrado } : {}),
          },
        }
      : {}),
  };
};

const copiarParcela = (p: PdvVendaParcelaRegistrada): PdvVendaParcelaRegistrada => ({
  numero: p.numero,
  total: p.total,
  valor: p.valor,
  vencimento: p.vencimento,
  pagoEm: p.pagoEm ?? null,
});

/**
 * Cópia (profunda) só dos campos do comprovante. Descarta o que a resposta
 * traz e o comprovante não usa (ex.: tarifa da adquirente, histórico interno).
 */
export function copiarVendaConfirmada(venda: PdvVendaCriada): PdvVendaCriada {
  return {
    id: venda.id,
    codigo: venda.codigo,
    numero: venda.numero,
    dataVenda: venda.dataVenda,
    status: venda.status,
    clienteId: venda.clienteId ?? null,
    clienteNome: venda.clienteNome,
    vendedorNome: venda.vendedorNome,
    caixaCodigo: venda.caixaCodigo ?? null,
    itens: venda.itens?.map(copiarItem),
    valorBruto: venda.valorBruto,
    descontoPromocional: venda.descontoPromocional,
    descontoVenda: venda.descontoVenda,
    descontoTotal: venda.descontoTotal,
    valorFinal: venda.valorFinal,
    valorPago: venda.valorPago,
    valorPendente: venda.valorPendente,
    formaPagamento: venda.formaPagamento,
    // Fase 8.3 (F-12) — `totalParcelas` não é copiado: a quantidade de parcelas é `parcelas.length`.
    pagamentos: venda.pagamentos?.map(copiarPagamento),
    parcelas: venda.parcelas?.map(copiarParcela),
  };
}

export interface ItemComprovante {
  nome: string;
  /** "Cor · Tamanho" (só o que existir). */
  variacao: string;
  quantidade: number;
  precoOriginal: number | null;
  precoPraticado: number;
  emPromocao: boolean;
  descontoItem: number;
  subtotal: number;
}

export interface PagamentoComprovante {
  forma: string;
  /** Valor da compra pago nesta forma (sem o acréscimo do parcelamento). */
  valor: number;
  parcelas: number;
  /** Ex.: "Cartão de crédito · Visa · 6x". */
  rotulo: string;
  /** Item 4 — acréscimo do parcelamento cobrado da cliente no cartão (0 = sem acréscimo). */
  acrescimo: number;
  /** Item 4 — total cobrado no cartão (compra + acréscimo); `null` sem acréscimo. */
  valorCobrado: number | null;
}

export type SituacaoComprovante = "quitada" | "parcial" | "a_receber";

export interface ModeloComprovante {
  loja: { marca: string; subtitulo: string };
  venda: { id: string; codigo: string; numero: string | null; data: string | null };
  cliente: { identificado: boolean; nome: string; codigo: string | null; telefone: string | null };
  vendedora: string | null;
  itens: ItemComprovante[];
  totais: {
    valorBruto: number | null;
    descontoPromocional: number;
    descontoVenda: number;
    descontoTotal: number;
    valorFinal: number;
    valorPago: number | null;
    valorPendente: number;
  };
  pagamentos: PagamentoComprovante[];
  /** Saldo do Fiado, quando há valor pendente. */
  aReceber: { valor: number; parcelas: PdvVendaParcelaRegistrada[] } | null;
  situacao: SituacaoComprovante;
}

/**
 * Venda confirmada → modelo de exibição. Devolve `null` quando a resposta não
 * tem o mínimo para um comprovante fiel (código, valor final e itens) — nesse
 * caso a venda continua concluída; só o comprovante fica indisponível.
 *
 * O telefone só é usado quando a cópia do cliente é da MESMA cliente
 * registrada na venda (`clienteId`).
 */
export function montarModeloComprovante(
  venda: PdvVendaCriada | null | undefined,
  cliente?: PdvClienteComprovante | null,
): ModeloComprovante | null {
  if (!venda?.codigo || typeof venda.valorFinal !== "number" || !venda.itens?.length) return null;

  const identificado = !!venda.clienteId;
  const mesmoCliente = identificado && !!cliente && cliente.id === venda.clienteId;
  const valorPendente = venda.valorPendente ?? 0;
  const valorPago = venda.valorPago ?? null;

  return {
    loja: { ...CABECALHO_COMPROVANTE },
    venda: {
      id: venda.id,
      codigo: venda.codigo,
      numero: venda.numero ?? null,
      data: venda.dataVenda ?? null,
    },
    cliente: {
      identificado,
      nome: venda.clienteNome ?? (mesmoCliente ? cliente!.nome : "Consumidor final"),
      codigo: mesmoCliente ? (cliente!.codigo ?? null) : null,
      telefone: mesmoCliente ? (cliente!.telefone ?? null) : null,
    },
    vendedora: venda.vendedorNome ?? null,
    itens: venda.itens.map((i) => ({
      nome: i.nome,
      variacao: [i.cor, i.tamanho].filter((v): v is string => !!v).join(" · "),
      quantidade: i.quantidade,
      precoOriginal: i.precoOriginal ?? null,
      precoPraticado: i.precoPraticado,
      emPromocao: !!i.emPromocao,
      descontoItem: i.descontoItem ?? 0,
      subtotal: i.subtotal,
    })),
    totais: {
      valorBruto: venda.valorBruto ?? null,
      descontoPromocional: venda.descontoPromocional ?? 0,
      descontoVenda: venda.descontoVenda ?? 0,
      descontoTotal: venda.descontoTotal ?? 0,
      valorFinal: venda.valorFinal,
      valorPago,
      valorPendente,
    },
    pagamentos: (venda.pagamentos ?? []).map((p) => {
      const parcelas = p.parcelas ?? 1;
      const bandeira = p.tarifaAplicada?.bandeira;
      const acrescimo = p.tarifaAplicada?.acrescimo ?? 0;
      const valorCobrado = acrescimo > 0 ? (p.tarifaAplicada?.valorCobrado ?? null) : null;
      return {
        forma: p.forma,
        valor: p.valor,
        parcelas,
        // Código → rótulo oficial (ex.: CARTAO_DE_CREDITO → "Cartão de crédito"); texto antigo fica como veio.
        rotulo: [
          rotuloDaForma(p.forma),
          ehBandeira(bandeira) ? ROTULO_BANDEIRA[bandeira] : null,
          parcelas > 1 ? `${parcelas}x` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        acrescimo: valorCobrado !== null ? acrescimo : 0,
        valorCobrado,
      };
    }),
    aReceber: valorPendente > 0 ? { valor: valorPendente, parcelas: venda.parcelas ?? [] } : null,
    situacao: valorPendente > 0 ? ((valorPago ?? 0) > 0 ? "parcial" : "a_receber") : "quitada",
  };
}
