/**
 * Item 4 — "Observação da venda": texto livre e OPCIONAL da vendedora sobre a operação (ex.: "PIX recebido em conta
 * CNPJ Nubank."). Vai em `POST /pdv/vendas` como `observacao` e é gravada em `Venda.observacao` (o Backend também faz
 * trim e limita a 400). Nunca participa de cálculo, validação de pagamento, tarifa, acréscimo ou desconto.
 */

/** Mesmo limite do Backend (`LIMITE_OBSERVACAO_VENDA`, `Venda.observacao` com `maxlength: 400`). */
export const LIMITE_OBSERVACAO_VENDA = 400;

/** Texto como vai no payload: sem espaços nas pontas; vazio → `undefined` (o campo é omitido). */
export function observacaoParaEnvio(texto: string | null | undefined): string | undefined {
  const limpo = (texto ?? "").trim();
  return limpo ? limpo : undefined;
}

/** Motivo que impede conferir por causa da observação — ou null. */
export function problemaDaObservacao(texto: string | null | undefined): string | null {
  const limpo = (texto ?? "").trim();
  return limpo.length > LIMITE_OBSERVACAO_VENDA
    ? `A observação da venda pode ter no máximo ${LIMITE_OBSERVACAO_VENDA} caracteres.`
    : null;
}
