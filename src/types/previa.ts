import type { PdvBandeira } from "./adquirente";
import type { CodigoFormaPagamento } from "./pagamento";

/**
 * Item 4 — corpo de POST /api/v1/pdv/pagamentos/previa (`PreviaPagamentoDto` do Backend). `valor` é o valor da linha
 * (a compra já com os descontos comerciais). Nada é gravado: a confirmação de verdade é POST /pdv/vendas, onde o
 * Backend recalcula tudo.
 */
export interface PdvPreviaPedido {
  forma: Exclude<CodigoFormaPagamento, "FIADO" | "DINHEIRO">;
  valor: number;
  parcelas?: number | undefined;
  adquirenteId?: string | undefined;
  bandeira?: PdvBandeira | undefined;
}

/**
 * Item 4 — de onde veio a tarifa (`ORIGENS_TARIFA` do Backend). `SEM_ADQUIRENTE` = PIX sem adquirente (isento); o PDV
 * não pede prévia nesse caso, mas o tipo acompanha o contrato.
 */
export type PdvOrigemTarifa = "ESPECIFICA" | "PADRAO" | "PIX" | "SEM_ADQUIRENTE";

/**
 * Item 4 — resposta da prévia para o PDV (`PreviaPagamentoPdv` do Backend): só valores e quem arca com a tarifa.
 * Nunca o percentual, o valor da tarifa nem o líquido.
 */
export interface PdvPreviaPagamento {
  forma: string;
  adquirenteId: string | null;
  bandeira: PdvBandeira | null;
  parcelas: number;
  valorOriginal: number;
  acrescimo: number;
  valorCobrado: number;
  /** `true` = crédito acima de 3x: o total inclui o acréscimo e precisa ser confirmado com a cliente. */
  repasseAoCliente: boolean;
  responsavel: "LOJA" | "CLIENTE" | null;
  origemConfiguracao: PdvOrigemTarifa | null;
}

/** Situação da prévia de uma linha na tela. */
export type PdvEstadoPrevia =
  | { estado: "carregando" }
  | { estado: "erro"; mensagem: string }
  | { estado: "ok"; previa: PdvPreviaPagamento };
