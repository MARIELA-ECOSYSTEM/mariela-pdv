/**
 * G.4 — impressão do comprovante pelo diálogo nativo (`window.print()`).
 *
 * "Salvar em PDF" é o próprio diálogo do sistema (ex.: "Microsoft Print to
 * PDF"): nenhuma biblioteca de PDF. Este módulo só cuida da APRESENTAÇÃO:
 *  - marca o <html> com o formato escolhido (o CSS de `@media print` em
 *    styles.css esconde tudo que não é o comprovante);
 *  - injeta a regra `@page` do formato (A4 ou cupom de 80 mm).
 * Não conhece a venda nem o controle de venda: não envia nada, não altera nada.
 */

export type FormatoComprovante = "a4" | "cupom";

export const FORMATOS_COMPROVANTE: { valor: FormatoComprovante; rotulo: string }[] = [
  { valor: "a4", rotulo: "A4" },
  { valor: "cupom", rotulo: "Cupom 80 mm" },
];

/** Atributo no <html> que ativa o isolamento de impressão (ver styles.css). */
export const ATRIBUTO_IMPRESSAO = "data-comprovante-impressao";
/** <style> com a regra `@page` do formato atual. */
export const ID_ESTILO_PAGINA = "comprovante-pagina";

/** Cupom: largura do papel e altura mínima da "página" contínua. */
export const LARGURA_CUPOM_MM = 80;
export const ALTURA_MINIMA_CUPOM_MM = 100;
/** Folga para arredondamentos de layout (evita uma 2ª página de 1 linha). */
const FOLGA_CUPOM_MM = 6;

const MM_POR_PX = 25.4 / 96;

export function pxParaMm(px: number): number {
  return px * MM_POR_PX;
}

/**
 * Altura da página do cupom: TODO o conteúdo numa única "página" contínua,
 * para não cortar itens nem parcelas entre páginas.
 */
export function alturaCupomMm(alturaConteudoPx: number): number {
  const medida = Number.isFinite(alturaConteudoPx) ? pxParaMm(alturaConteudoPx) : 0;
  return Math.max(ALTURA_MINIMA_CUPOM_MM, Math.ceil(medida + FOLGA_CUPOM_MM));
}

/**
 * Regra `@page`. Margem zero: o espaçamento fica dentro do comprovante e o
 * navegador não imprime cabeçalho/rodapé próprios (URL, data, paginação).
 */
export function regraPagina(formato: FormatoComprovante, alturaConteudoPx = 0): string {
  if (formato === "cupom") {
    return `@page { size: ${LARGURA_CUPOM_MM}mm ${alturaCupomMm(alturaConteudoPx)}mm; margin: 0; }`;
  }
  return "@page { size: A4 portrait; margin: 0; }";
}

/** Prepara o documento para imprimir no formato (idempotente). */
export function prepararPagina(
  formato: FormatoComprovante,
  conteudo: HTMLElement | null,
  doc: Document = document,
): void {
  doc.documentElement.setAttribute(ATRIBUTO_IMPRESSAO, formato);
  let estilo = doc.getElementById(ID_ESTILO_PAGINA) as HTMLStyleElement | null;
  if (!estilo) {
    estilo = doc.createElement("style");
    estilo.id = ID_ESTILO_PAGINA;
    doc.head.appendChild(estilo);
  }
  const altura = conteudo?.getBoundingClientRect().height ?? 0;
  estilo.textContent = regraPagina(formato, altura);
}

/** Desfaz a preparação (ao fechar o comprovante). */
export function limparPagina(doc: Document = document): void {
  doc.documentElement.removeAttribute(ATRIBUTO_IMPRESSAO);
  doc.getElementById(ID_ESTILO_PAGINA)?.remove();
}

export type ResultadoImpressao = { ok: true } | { ok: false; mensagem: string };

export const MENSAGEM_FALHA_IMPRESSAO =
  "Não foi possível abrir a impressão. A venda continua registrada — tente novamente.";

/**
 * Abre o diálogo de impressão do sistema. Cancelar o diálogo é um retorno
 * normal (o comprovante continua aberto); uma falha vira mensagem e NUNCA
 * afeta a venda.
 */
export function imprimirComprovante(
  formato: FormatoComprovante,
  conteudo: HTMLElement | null,
  janela: Pick<Window, "print"> = window,
  doc: Document = document,
): ResultadoImpressao {
  try {
    prepararPagina(formato, conteudo, doc);
    janela.print();
    return { ok: true };
  } catch {
    return { ok: false, mensagem: MENSAGEM_FALHA_IMPRESSAO };
  }
}
