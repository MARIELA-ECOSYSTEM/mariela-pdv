/**
 * G.3/G.4 — textos e formatação de EXIBIÇÃO compartilhados pelos formatos do
 * comprovante (A4 e cupom). Nada aqui calcula valores da venda.
 */
import type { SituacaoComprovante } from "@/lib/comprovante";

export const dataHora = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});
export const dataCurta = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" });

export function formatarData(
  iso: string | null | undefined,
  formato: Intl.DateTimeFormat,
): string | null {
  if (!iso) return null;
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? null : formato.format(data);
}

export const ROTULO_SITUACAO: Record<SituacaoComprovante, string> = {
  quitada: "Quitada",
  parcial: "Pagamento parcial",
  a_receber: "A receber",
};

/** Rodapé aprovado na G.3. */
export const RODAPE_COMPROVANTE = [
  "Obrigada pela preferência!",
  "Comprovante de venda · não é documento fiscal.",
] as const;
