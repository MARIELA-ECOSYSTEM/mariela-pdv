/**
 * Adquirente (maquininha) como CONFIGURAÇÃO — nunca como regra de negócio do PDV.
 *
 * Cadastrada no Backoffice e entregue por GET /api/v1/pdv/pagamentos/adquirentes
 * (`AdquirentePdv`, mariela-backend `pdv-pagamentos.types.ts`):
 *
 *   Adquirente { id, nome, modalidades }
 *   └── modalidades
 *       ├── debito  → { bandeiras } | null                      (null = não aceita débito)
 *       ├── credito → { opcoes: [{ parcelas, bandeiras }] } | null
 *       └── pix     → { disponivel: true }                      (toda adquirente ativa recebe PIX)
 *
 * Item 4 — o PDV recebe só as COMBINAÇÕES disponíveis (bandeiras por parcela), nunca os percentuais: a tarifa é
 * configuração interna da loja. O valor que a cliente paga (com o acréscimo do crédito acima de 3x) vem da prévia
 * oficial do Backend (`PdvPreviaPagamento`). O frontend NUNCA calcula tarifa nem acréscimo.
 *
 * `id` é o `adquirenteId` exigido por POST /pdv/vendas nos cartões (e opcional no PIX).
 */

/** Item 4 — bandeiras aceitas (lista fixa do Backend, `BANDEIRAS`), com códigos estáveis. */
export const BANDEIRAS = ["VISA", "MASTERCARD", "ELO", "HIPERCARD", "AMERICAN_EXPRESS"] as const;
export type PdvBandeira = (typeof BANDEIRAS)[number];

export interface PdvAdquirenteParcelaConfig {
  /** Quantidade de parcelas autorizada (1x = crédito à vista). */
  parcelas: number;
  /** Bandeiras aceitas nesta quantidade de parcelas. */
  bandeiras?: PdvBandeira[] | undefined;
}

export interface PdvAdquirenteModalidades {
  debito?: { bandeiras?: PdvBandeira[] | undefined } | null | undefined;
  credito?: { opcoes: PdvAdquirenteParcelaConfig[] } | null | undefined;
  pix?: { disponivel: boolean } | null | undefined;
}

export interface PdvAdquirente {
  id: string;
  nome: string;
  observacao?: string | null | undefined;
  modalidades: PdvAdquirenteModalidades;
}

export type PdvModalidadeCartao = "debito" | "credito";
