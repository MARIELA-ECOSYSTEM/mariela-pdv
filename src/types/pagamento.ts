/**
 * Fase 5.2 — formas de pagamento como LISTA FECHADA (contrato do Backend desde a
 * Fase 5.1, `mariela-backend/src/modules/vendas/formas-pagamento.ts`).
 *
 * Só estes cinco códigos existem. Não há forma cadastrada, editável nem texto
 * livre: o código é o que vai em `POST /pdv/vendas` (`pagamentos[].forma`); o
 * rótulo é só para a tela.
 */
export const CODIGOS_FORMA_PAGAMENTO = [
  "DINHEIRO",
  "PIX",
  "CARTAO_DE_DEBITO",
  "CARTAO_DE_CREDITO",
  "FIADO",
] as const;

export type CodigoFormaPagamento = (typeof CODIGOS_FORMA_PAGAMENTO)[number];

/**
 * Item de `GET /pdv/pagamentos/formas` (`RegraFormaPagamento` do Backend).
 * `parcelasMax: null` = definido pela adquirente (crédito).
 */
export interface PdvFormaPagamento {
  codigo: CodigoFormaPagamento;
  rotulo: string;
  exigeAdquirente: boolean;
  parcelasMax: number | null;
  troco: boolean;
  gaveta: boolean;
}
