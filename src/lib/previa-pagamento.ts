/**
 * Item 4 — prévia OFICIAL dos pagamentos no cartão (POST /pdv/pagamentos/previa).
 *
 * O PDV não calcula tarifa nem acréscimo: pergunta ao Backend, com os mesmos dados que vai enviar na venda (forma,
 * valor da linha, adquirente, bandeira e parcelas), quanto a cliente paga. No crédito acima de 3x o Backend devolve o
 * acréscimo (gross-up) e o total; a vendedora confirma esse total com a cliente e ele vai na venda como
 * `valorCobradoConfirmado` — o Backend recalcula na confirmação e recusa (409 `ACRESCIMO_NAO_CONFIRMADO`) se mudou.
 *
 * Funções puras: montam os pedidos, validam a resposta e decidem se a venda pode seguir para a conferência.
 */
import { aplicarTroco, cartaoDaForma, REGRAS_FORMA } from "@/lib/pagamento";
import { formatMoeda } from "@/lib/format";
import type { PdvEstadoPrevia, PdvPreviaPagamento, PdvPreviaPedido } from "@/types/previa";
import type { PdvPagamentoLinha } from "@/types/venda";

export const MENSAGEM_PREVIA_CARREGANDO = "Calculando o valor do pagamento no cartão…";
export const MENSAGEM_PREVIA_INVALIDA =
  "O cálculo do pagamento no cartão veio num formato inesperado. Verifique se o sistema está atualizado.";
export const MENSAGEM_PREVIA_INDISPONIVEL =
  "Não foi possível calcular o pagamento no cartão agora. Verifique a conexão e tente novamente.";
/** Código do 409 da venda quando o total com acréscimo confirmado não é mais o calculado (Backend, Item 4). */
export const CODIGO_ACRESCIMO_NAO_CONFIRMADO = "ACRESCIMO_NAO_CONFIRMADO";
export const MENSAGEM_ACRESCIMO_ALTERADO =
  "O total com acréscimo do cartão mudou desde a conferência (a configuração da maquininha pode ter sido alterada). " +
  "Nada foi registrado. Confira o novo total com a cliente e confirme de novo.";

export function mensagemConfirmarAcrescimo(valorCobrado: number): string {
  return `Confirme com a cliente o total de ${formatMoeda(valorCobrado)} no cartão (inclui o acréscimo do parcelamento).`;
}

const centavos = (valor: number) => Math.round(valor * 100);

/**
 * Pedido de prévia de uma linha — só cartões com a escolha COMPLETA (adquirente, bandeira e, no crédito, parcelas) e
 * valor aplicado maior que zero. `null` = a linha não precisa (ou ainda não pode ter) prévia.
 */
export function pedidoDePrevia(
  linha: PdvPagamentoLinha,
  valorAplicado: number,
): PdvPreviaPedido | null {
  const cartao = cartaoDaForma(linha.forma);
  if (!cartao || !linha.adquirenteId || !linha.bandeira) return null;
  if (!Number.isFinite(valorAplicado) || valorAplicado <= 0) return null;
  const parcelas = cartao === "debito" ? 1 : linha.parcelas;
  if (!parcelas || !Number.isInteger(parcelas) || parcelas < 1) return null;
  return {
    forma: linha.forma as PdvPreviaPedido["forma"],
    valor: centavos(valorAplicado) / 100,
    parcelas,
    adquirenteId: linha.adquirenteId,
    bandeira: linha.bandeira,
  };
}

/** Chave estável de um pedido (mesmos dados → mesma prévia). */
export function chaveDoPedido(pedido: PdvPreviaPedido): string {
  return JSON.stringify([
    pedido.forma,
    centavos(pedido.valor),
    pedido.parcelas ?? 1,
    pedido.adquirenteId ?? null,
    pedido.bandeira ?? null,
  ]);
}

export interface PedidoDaLinha {
  linhaId: string;
  pedido: PdvPreviaPedido;
  chave: string;
}

/** Os pedidos de prévia da venda, um por linha de cartão completa, pelo valor APLICADO (o mesmo enviado na venda). */
export function pedidosDaVenda(pagamentos: PdvPagamentoLinha[], total: number): PedidoDaLinha[] {
  return aplicarTroco(pagamentos, total).flatMap((linha) => {
    const pedido = pedidoDePrevia(linha, linha.valorAplicado);
    return pedido ? [{ linhaId: linha.id, pedido, chave: chaveDoPedido(pedido) }] : [];
  });
}

/**
 * Valida a resposta da prévia contra o pedido: precisa ser exatamente a combinação pedida (forma, adquirente,
 * bandeira, parcelas e valor) e consistente (total = valor + acréscimo, acréscimo ≥ 0). Qualquer divergência é tratada
 * como resposta inválida — nunca se confirma um valor que não corresponde ao que será enviado.
 */
export function lerPrevia(resposta: unknown, pedido: PdvPreviaPedido): PdvPreviaPagamento {
  const r = resposta as Partial<PdvPreviaPagamento> | null | undefined;
  const numero = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  if (
    !r ||
    typeof r !== "object" ||
    !numero(r.valorOriginal) ||
    !numero(r.acrescimo) ||
    !numero(r.valorCobrado) ||
    !numero(r.parcelas) ||
    r.forma !== pedido.forma ||
    (r.adquirenteId ?? null) !== (pedido.adquirenteId ?? null) ||
    (r.bandeira ?? null) !== (pedido.bandeira ?? null) ||
    r.parcelas !== (pedido.parcelas ?? 1) ||
    centavos(r.valorOriginal) !== centavos(pedido.valor) ||
    r.acrescimo < 0 ||
    centavos(r.valorCobrado) !== centavos(r.valorOriginal) + centavos(r.acrescimo)
  ) {
    throw new Error(MENSAGEM_PREVIA_INVALIDA);
  }
  return {
    forma: r.forma,
    adquirenteId: r.adquirenteId ?? null,
    bandeira: r.bandeira ?? null,
    parcelas: r.parcelas,
    valorOriginal: r.valorOriginal,
    acrescimo: r.acrescimo,
    valorCobrado: r.valorCobrado,
    repasseAoCliente: r.repasseAoCliente === true || r.acrescimo > 0,
    responsavel: r.responsavel ?? null,
    origemConfiguracao: r.origemConfiguracao ?? null,
  };
}

/** Estado da prévia de cada linha (por id), a partir dos estados por chave de pedido. */
export function previasPorLinha(
  pedidos: PedidoDaLinha[],
  estados: Readonly<Record<string, PdvEstadoPrevia | undefined>>,
): Record<string, PdvEstadoPrevia> {
  const porLinha: Record<string, PdvEstadoPrevia> = {};
  for (const { linhaId, chave } of pedidos)
    porLinha[linhaId] = estados[chave] ?? { estado: "carregando" };
  return porLinha;
}

/**
 * Motivo que impede conferir a venda por causa das prévias — ou null. Cada linha de cartão completa precisa de uma
 * prévia válida; com acréscimo, de a vendedora ter confirmado EXATAMENTE o total da prévia atual.
 */
export function problemaDasPrevias(
  pagamentos: PdvPagamentoLinha[],
  previas: Readonly<Record<string, PdvEstadoPrevia | undefined>>,
  confirmacoes: Readonly<Record<string, number | undefined>>,
): string | null {
  for (const linha of pagamentos) {
    const estado = previas[linha.id];
    if (!estado) continue;
    const rotulo = REGRAS_FORMA[linha.forma]?.rotulo ?? linha.forma;
    if (estado.estado === "carregando") return MENSAGEM_PREVIA_CARREGANDO;
    if (estado.estado === "erro") return `${rotulo}: ${estado.mensagem}`;
    const { previa } = estado;
    if (previa.acrescimo > 0 && confirmacoes[linha.id] !== previa.valorCobrado) {
      return mensagemConfirmarAcrescimo(previa.valorCobrado);
    }
  }
  return null;
}

/** Totais com acréscimo confirmados, por id de linha, que vão na venda como `valorCobradoConfirmado`. */
export function cobrancasConfirmadas(
  previas: Readonly<Record<string, PdvEstadoPrevia | undefined>>,
  confirmacoes: Readonly<Record<string, number | undefined>>,
): Record<string, number> {
  const resultado: Record<string, number> = {};
  for (const [linhaId, estado] of Object.entries(previas)) {
    if (estado?.estado !== "ok" || estado.previa.acrescimo <= 0) continue;
    if (confirmacoes[linhaId] === estado.previa.valorCobrado) {
      resultado[linhaId] = estado.previa.valorCobrado;
    }
  }
  return resultado;
}

/** Soma dos acréscimos das prévias válidas (para mostrar o total cobrado da cliente na conferência). */
export function acrescimoTotal(
  previas: Readonly<Record<string, PdvEstadoPrevia | undefined>>,
): number {
  const soma = Object.values(previas).reduce(
    (total, estado) => total + (estado?.estado === "ok" ? centavos(estado.previa.acrescimo) : 0),
    0,
  );
  return soma / 100;
}
