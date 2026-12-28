/**
 * Leitura da configuração de adquirentes para a interface.
 *
 * Não existe regra fixa "1x até 12x": as parcelas oferecidas vêm sempre da
 * configuração da adquirente. Tarifa e valor líquido só são apresentados quando
 * a configuração/API os informa — o backend segue autoridade dos valores finais.
 */
import { arredondarCentavos } from "@/lib/desconto";
import { formatMoeda } from "@/lib/format";
import {
  BANDEIRAS,
  type PdvAdquirente,
  type PdvBandeira,
  type PdvModalidadeCartao,
} from "@/types/adquirente";

/** Item 4 — rótulos das bandeiras (mesmos do Backoffice). */
export const ROTULO_BANDEIRA: Readonly<Record<PdvBandeira, string>> = {
  VISA: "Visa",
  MASTERCARD: "Mastercard",
  ELO: "Elo",
  HIPERCARD: "Hipercard",
  AMERICAN_EXPRESS: "American Express",
};

export function ehBandeira(valor: unknown): valor is PdvBandeira {
  return typeof valor === "string" && (BANDEIRAS as readonly string[]).includes(valor);
}

/**
 * Item 4 — bandeiras aceitas numa combinação (adquirente × cartão × parcelas), na ordem oficial, como o Backend as
 * informa. Vazio = combinação sem bandeira disponível (o Backend recusaria).
 */
export function bandeirasDisponiveis(
  adquirente: PdvAdquirente | undefined,
  cartao: PdvModalidadeCartao,
  parcelas: number | undefined,
): PdvBandeira[] {
  if (!adquirente) return [];
  const informadas =
    cartao === "debito"
      ? adquirente.modalidades.debito?.bandeiras
      : adquirente.modalidades.credito?.opcoes?.find((o) => o.parcelas === parcelas)?.bandeiras;
  const lista = (informadas ?? []).filter(ehBandeira);
  return BANDEIRAS.filter((b) => lista.includes(b));
}

/** Mantém a bandeira escolhida se ainda aceita na combinação; senão a escolha volta a ficar em aberto. */
export function ajustarBandeira(
  adquirente: PdvAdquirente | undefined,
  cartao: PdvModalidadeCartao,
  parcelas: number | undefined,
  bandeira: PdvBandeira | undefined,
): PdvBandeira | undefined {
  return bandeira && bandeirasDisponiveis(adquirente, cartao, parcelas).includes(bandeira)
    ? bandeira
    : undefined;
}

/** Item 4 — adquirentes que recebem PIX (o Backend marca todas as ativas com `pix.disponivel`). */
export function adquirentesParaPix(adquirentes: PdvAdquirente[]): PdvAdquirente[] {
  return adquirentes.filter((a) => a.modalidades.pix?.disponivel === true);
}

export function encontrarAdquirente(
  adquirentes: PdvAdquirente[],
  id: string | undefined | null,
): PdvAdquirente | undefined {
  if (!id) return undefined;
  return adquirentes.find((a) => a.id === id);
}

export function suportaModalidade(
  adquirente: PdvAdquirente | undefined,
  modalidade: PdvModalidadeCartao,
): boolean {
  if (!adquirente) return false;
  if (modalidade === "debito") return !!adquirente.modalidades.debito;
  return (adquirente.modalidades.credito?.opcoes?.length ?? 0) > 0;
}

/** Parcelas autorizadas para o crédito daquela adquirente, em ordem crescente. */
export function parcelasPermitidas(adquirente: PdvAdquirente | undefined): number[] {
  const opcoes = adquirente?.modalidades.credito?.opcoes ?? [];
  return opcoes
    .map((o) => Math.floor(o.parcelas))
    .filter((n) => Number.isFinite(n) && n >= 1)
    .sort((a, b) => a - b);
}

/** Mantém a escolha do operador quando autorizada; senão cai na menor opção. */
export function ajustarParcelas(
  adquirente: PdvAdquirente | undefined,
  parcelas: number | undefined,
): number | undefined {
  const permitidas = parcelasPermitidas(adquirente);
  if (permitidas.length === 0) return undefined;
  if (parcelas && permitidas.includes(parcelas)) return parcelas;
  return permitidas[0];
}

/** Valor de cada parcela apenas para apresentação ao operador. */
export function valorParcela(valor: number, parcelas: number | undefined): number {
  const n = Math.max(1, Math.floor(parcelas ?? 1));
  if (!Number.isFinite(valor) || valor <= 0) return 0;
  return arredondarCentavos(valor / n);
}

/**
 * Fase 8.6 (C-11/O-07) — divisão em centavos como o backend grava as parcelas do FIADO (`montarParcelas`): todas com
 * o valor arredondado da divisão e a ÚLTIMA com o resto, para a soma fechar exatamente. `null` para valor inválido.
 */
export function valoresDasParcelas(
  valor: number,
  parcelas: number | undefined,
): { quantidade: number; valor: number; ultima: number } | null {
  const quantidade = Math.max(1, Math.floor(parcelas ?? 1));
  if (!Number.isFinite(valor) || valor <= 0) return null;
  const base = arredondarCentavos(valor / quantidade);
  const ultima = arredondarCentavos(valor - base * (quantidade - 1));
  return { quantidade, valor: base, ultima };
}

/**
 * Texto das parcelas para o operador: "3x de R$ 50,00" quando a divisão é exata; senão diz o valor da última
 * ("3x — 2 de R$ 33,33 e a última de R$ 33,34"), em vez de um "3x de R$ 33,33" que não soma o total.
 */
export function textoDasParcelas(valor: number, parcelas: number | undefined): string {
  const divisao = valoresDasParcelas(valor, parcelas);
  if (!divisao) return "";
  const { quantidade, valor: base, ultima } = divisao;
  if (quantidade === 1 || ultima === base) return `${quantidade}x de ${formatMoeda(base)}`;
  return `${quantidade}x — ${quantidade - 1} de ${formatMoeda(base)} e a última de ${formatMoeda(ultima)}`;
}
