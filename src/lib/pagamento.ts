/**
 * Fase 5.2 — regras de pagamento do PDV sobre a LISTA FECHADA de formas
 * (`DINHEIRO`, `PIX`, `CARTAO_DE_DEBITO`, `CARTAO_DE_CREDITO`, `FIADO`).
 *
 * As regras essenciais abaixo espelham o Backend (Fase 5.1) para impedir, ainda
 * na tela, o que ele recusaria — o Backend continua sendo a autoridade final.
 * Nada aqui deduz a forma por texto, regex ou nome: só o código vale.
 *
 * Tarifa e parcelamento do cartão NÃO são configurados no PDV: vêm da
 * adquirente (GET /pdv/pagamentos/adquirentes). Item 4 — bandeiras por parcela
 * também vêm dela; o acréscimo do crédito acima de 3x vem da prévia oficial
 * (`lib/previa-pagamento.ts`), nunca de cálculo local.
 */
import {
  ROTULO_BANDEIRA,
  adquirentesParaPix,
  bandeirasDisponiveis,
  encontrarAdquirente,
  parcelasPermitidas,
  suportaModalidade,
} from "@/lib/adquirente";
import { formatMoeda } from "@/lib/format";
import type { PdvAdquirente, PdvBandeira, PdvModalidadeCartao } from "@/types/adquirente";
import {
  CODIGOS_FORMA_PAGAMENTO,
  type CodigoFormaPagamento,
  type PdvFormaPagamento,
} from "@/types/pagamento";

/** Limite de parcelas do FIADO (Backend: `LIMITE_PARCELAS_FIADO`). */
export const LIMITE_PARCELAS_FIADO = 12;

/**
 * Regras essenciais de cada código, iguais às do Backend. Usadas na validação
 * mesmo que a resposta de GET /pdv/pagamentos/formas venha diferente.
 */
export const REGRAS_FORMA: Readonly<Record<CodigoFormaPagamento, PdvFormaPagamento>> = {
  DINHEIRO: {
    codigo: "DINHEIRO",
    rotulo: "Dinheiro",
    exigeAdquirente: false,
    parcelasMax: 1,
    troco: true,
    gaveta: true,
  },
  PIX: {
    codigo: "PIX",
    rotulo: "PIX",
    exigeAdquirente: false,
    parcelasMax: 1,
    troco: false,
    gaveta: false,
  },
  CARTAO_DE_DEBITO: {
    codigo: "CARTAO_DE_DEBITO",
    rotulo: "Cartão de débito",
    exigeAdquirente: true,
    parcelasMax: 1,
    troco: false,
    gaveta: false,
  },
  CARTAO_DE_CREDITO: {
    codigo: "CARTAO_DE_CREDITO",
    rotulo: "Cartão de crédito",
    exigeAdquirente: true,
    parcelasMax: null,
    troco: false,
    gaveta: false,
  },
  FIADO: {
    codigo: "FIADO",
    rotulo: "Fiado",
    exigeAdquirente: false,
    parcelasMax: LIMITE_PARCELAS_FIADO,
    troco: false,
    gaveta: false,
  },
};

export function ehCodigoFormaPagamento(valor: unknown): valor is CodigoFormaPagamento {
  return (
    typeof valor === "string" && (CODIGOS_FORMA_PAGAMENTO as readonly string[]).includes(valor)
  );
}

/**
 * Rótulo para exibir uma forma: o oficial quando é um código; senão o texto
 * como veio (registro antigo devolvido pelo Backend, marcado como forma antiga).
 */
export function rotuloDaForma(forma: string): string {
  return ehCodigoFormaPagamento(forma) ? REGRAS_FORMA[forma].rotulo : forma.trim();
}

/** Tabela de tarifa da adquirente usada pelo cartão (`undefined` = não é cartão). */
export function cartaoDaForma(forma: CodigoFormaPagamento): PdvModalidadeCartao | undefined {
  if (forma === "CARTAO_DE_DEBITO") return "debito";
  if (forma === "CARTAO_DE_CREDITO") return "credito";
  return undefined;
}

export const formaEhCartao = (forma: CodigoFormaPagamento) => REGRAS_FORMA[forma].exigeAdquirente;

/**
 * Formas oferecidas na tela, a partir de GET /pdv/pagamentos/formas. Só os
 * cinco códigos conhecidos (qualquer outro item é ignorado), sem repetição e na
 * ORDEM OFICIAL — a ordem da resposta não é regra de negócio. O rótulo da API é
 * usado quando presente; as regras essenciais continuam as de `REGRAS_FORMA`.
 */
export function normalizarFormas(resposta: unknown): PdvFormaPagamento[] {
  if (!Array.isArray(resposta)) return [];
  const recebidas = new Map<CodigoFormaPagamento, PdvFormaPagamento>();
  for (const item of resposta) {
    const codigo = (item as { codigo?: unknown } | null)?.codigo;
    if (!ehCodigoFormaPagamento(codigo) || recebidas.has(codigo)) continue;
    const bruto = item as Partial<PdvFormaPagamento>;
    const regra = REGRAS_FORMA[codigo];
    const parcelasMax =
      typeof bruto.parcelasMax === "number" && Number.isInteger(bruto.parcelasMax)
        ? bruto.parcelasMax
        : bruto.parcelasMax === null
          ? null
          : regra.parcelasMax;
    recebidas.set(codigo, {
      codigo,
      rotulo:
        typeof bruto.rotulo === "string" && bruto.rotulo.trim()
          ? bruto.rotulo.trim()
          : regra.rotulo,
      exigeAdquirente:
        typeof bruto.exigeAdquirente === "boolean" ? bruto.exigeAdquirente : regra.exigeAdquirente,
      parcelasMax,
      troco: typeof bruto.troco === "boolean" ? bruto.troco : regra.troco,
      gaveta: typeof bruto.gaveta === "boolean" ? bruto.gaveta : regra.gaveta,
    });
  }
  return CODIGOS_FORMA_PAGAMENTO.flatMap((codigo) => {
    const forma = recebidas.get(codigo);
    return forma ? [forma] : [];
  });
}

/** Parcelas oferecidas no FIADO: 1 até o menor entre o limite da API e 12. */
export function parcelasDoFiado(formas: PdvFormaPagamento[] = []): number[] {
  const daApi = formas.find((f) => f.codigo === "FIADO")?.parcelasMax;
  const maximo = Math.min(
    LIMITE_PARCELAS_FIADO,
    typeof daApi === "number" && daApi >= 1 ? daApi : LIMITE_PARCELAS_FIADO,
  );
  return Array.from({ length: maximo }, (_, i) => i + 1);
}

// ---------------------------------------------------------------------------
// Composição de pagamentos
// ---------------------------------------------------------------------------

export interface LinhaPagamento {
  forma: CodigoFormaPagamento;
  valor: number;
  parcelas?: number | undefined;
  adquirenteId?: string | undefined;
  /** Item 4 — só nos cartões. */
  bandeira?: PdvBandeira | undefined;
}

function centavos(valor: number): number {
  return Number.isFinite(valor) && valor > 0 ? Math.round(valor * 100) : 0;
}

export interface PdvTroco {
  /** Valor a devolver à cliente — sai sempre do DINHEIRO recebido. */
  troco: number;
  /**
   * Valor acima do total que NÃO pode virar troco (não há dinheiro suficiente
   * para absorvê-lo — ex.: PIX ou cartão acima do total). > 0 = inválido.
   */
  excedente: number;
}

/**
 * Na linha DINHEIRO a vendedora digita o valor RECEBIDO da cliente. O que passa
 * do total da venda vira troco, limitado ao dinheiro recebido. PIX, cartão e
 * FIADO nunca têm troco: o que passar do total com eles é excedente.
 */
export function calcularTroco(
  pagamentos: Array<{ forma: string; valor: number }>,
  total: number,
): PdvTroco {
  const cobertura = pagamentos.reduce((soma, p) => soma + centavos(p.valor), 0);
  const excesso = Math.max(0, cobertura - centavos(total));
  const dinheiro = pagamentos
    .filter((p) => p.forma === "DINHEIRO")
    .reduce((soma, p) => soma + centavos(p.valor), 0);
  const troco = Math.min(excesso, dinheiro);
  return { troco: troco / 100, excedente: (excesso - troco) / 100 };
}

/**
 * Valor APLICADO à venda de cada linha: o troco é descontado das linhas de
 * DINHEIRO (da última para a primeira); as demais ficam como estão.
 */
export function aplicarTroco<T extends { forma: string; valor: number }>(
  pagamentos: T[],
  total: number,
): Array<T & { valorAplicado: number }> {
  let restante = centavos(calcularTroco(pagamentos, total).troco);
  const aplicados = pagamentos.map((p) => centavos(p.valor));
  for (let i = pagamentos.length - 1; i >= 0 && restante > 0; i -= 1) {
    if (pagamentos[i]!.forma !== "DINHEIRO") continue;
    const desconto = Math.min(aplicados[i]!, restante);
    aplicados[i] = aplicados[i]! - desconto;
    restante -= desconto;
  }
  return pagamentos.map((p, i) => ({ ...p, valorAplicado: aplicados[i]! / 100 }));
}

// ---------------------------------------------------------------------------
// Validação (antes de conferir a venda)
// ---------------------------------------------------------------------------

export const MENSAGEM_FIADO_SEM_CLIENTE =
  "Venda no Fiado precisa de cliente. Selecione a cliente antes de conferir.";

export const MENSAGEM_FIADO_DUPLICADO =
  "A venda aceita só uma linha de Fiado. Remova a linha repetida.";

export function mensagemFaltaReceber(falta: number): string {
  return `Falta receber ${formatMoeda(falta)}. Adicione outro pagamento ou lance a diferença no Fiado.`;
}

export function mensagemExcedente(excedente: number): string {
  return `Os pagamentos passam do total em ${formatMoeda(excedente)}. Só dinheiro tem troco — ajuste os valores.`;
}

/**
 * Item 4 — PIX: a adquirente é OPCIONAL. Sem ela, o PIX é isento (ex.: PIX direto na conta da loja) e nunca é
 * bloqueado; com ela, o Backend aplica a configuração PIX dessa adquirente. Só uma adquirente escolhida que não está
 * mais disponível impede seguir (a vendedora troca ou volta para "Sem adquirente").
 */
function problemaDoPix(p: LinhaPagamento, adquirentes: PdvAdquirente[]): string | null {
  if ((p.parcelas ?? 1) !== 1) return "PIX é sempre em 1 parcela.";
  if (p.bandeira) return "PIX não tem bandeira. Remova a bandeira da linha.";
  if (p.adquirenteId && !adquirentesParaPix(adquirentes).some((a) => a.id === p.adquirenteId)) {
    return "A adquirente escolhida no PIX não está mais disponível. Escolha outra ou “Sem adquirente”.";
  }
  return null;
}

function problemaDaLinha(
  p: LinhaPagamento,
  valorAplicado: number,
  adquirentes: PdvAdquirente[],
): string | null {
  if (!ehCodigoFormaPagamento(p.forma)) {
    return `“${String(p.forma)}” não é uma forma de pagamento válida. Remova esta linha.`;
  }
  const regra = REGRAS_FORMA[p.forma];
  if (!Number.isFinite(p.valor) || p.valor <= 0) {
    return `Informe um valor maior que zero em ${regra.rotulo}.`;
  }

  if (p.forma === "PIX") return problemaDoPix(p, adquirentes);

  if (!regra.exigeAdquirente) {
    if (p.bandeira) return `${regra.rotulo} não tem bandeira. Remova a bandeira da linha.`;
    if (p.adquirenteId) return `${regra.rotulo} não usa maquininha. Remova a maquininha da linha.`;
    if (p.forma === "FIADO") {
      const n = p.parcelas ?? 1;
      if (!Number.isInteger(n) || n < 1 || n > LIMITE_PARCELAS_FIADO) {
        return `O Fiado deve ter de 1 a ${LIMITE_PARCELAS_FIADO} parcelas.`;
      }
      return null;
    }
    if ((p.parcelas ?? 1) !== 1) return `${regra.rotulo} é sempre em 1 parcela.`;
    return null;
  }

  // Cartões. Uma linha de dinheiro absorvida pelo troco não chega aqui (não é cartão).
  if (valorAplicado <= 0) return null;
  const cartao = cartaoDaForma(p.forma)!;
  if (!p.adquirenteId) return `Escolha a maquininha do pagamento em ${regra.rotulo}.`;
  const adquirente = encontrarAdquirente(adquirentes, p.adquirenteId);
  if (!adquirente) {
    return `A maquininha escolhida em ${regra.rotulo} não está mais disponível. Escolha outra.`;
  }
  if (!suportaModalidade(adquirente, cartao)) {
    return `A maquininha ${adquirente.nome} não aceita ${cartao === "credito" ? "crédito" : "débito"}.`;
  }
  if (cartao === "debito") {
    if ((p.parcelas ?? 1) !== 1) return "Cartão de débito é sempre em 1 parcela.";
  } else if (!parcelasPermitidas(adquirente).includes(p.parcelas ?? 0)) {
    return `Escolha o parcelamento do pagamento em ${regra.rotulo}.`;
  }
  // Item 4 — a bandeira é obrigatória e precisa estar entre as aceitas na combinação.
  const parcelas = cartao === "debito" ? 1 : p.parcelas;
  if (!p.bandeira) return `Escolha a bandeira do cartão em ${regra.rotulo}.`;
  if (!bandeirasDisponiveis(adquirente, cartao, parcelas).includes(p.bandeira)) {
    return `A bandeira ${ROTULO_BANDEIRA[p.bandeira] ?? p.bandeira} não é aceita em ${regra.rotulo} nesta maquininha${
      cartao === "credito" ? ` em ${parcelas}x` : ""
    }. Escolha outra.`;
  }
  return null;
}

/**
 * Problema que impede conferir a venda, em linguagem da vendedora — ou null.
 * Ordem: cada linha (código, valor, maquininha, parcelas) → no máximo um FIADO →
 * soma exata (nem a menos, nem a mais além do troco do dinheiro) → FIADO com cliente.
 */
export function validarPagamentos(
  pagamentos: LinhaPagamento[],
  total: number,
  adquirentes: PdvAdquirente[],
  temCliente = false,
): string | null {
  const aplicados = aplicarTroco(pagamentos, total);
  for (const p of aplicados) {
    const problema = problemaDaLinha(p, p.valorAplicado, adquirentes);
    if (problema) return problema;
  }

  if (pagamentos.filter((p) => p.forma === "FIADO").length > 1) return MENSAGEM_FIADO_DUPLICADO;

  const cobertura = pagamentos.reduce((soma, p) => soma + centavos(p.valor), 0);
  const falta = centavos(total) - cobertura;
  if (falta > 0) return mensagemFaltaReceber(falta / 100);
  const { excedente } = calcularTroco(pagamentos, total);
  if (excedente > 0) return mensagemExcedente(excedente);

  if (pagamentos.some((p) => p.forma === "FIADO") && !temCliente) {
    return MENSAGEM_FIADO_SEM_CLIENTE;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Payload de POST /pdv/vendas
// ---------------------------------------------------------------------------

/**
 * Linha de `pagamentos` de POST /pdv/vendas — exatamente `PagamentoVendaPdvDto`
 * (Fase 5.1 + Item 4): `forma` (código), `valor`, `parcelas`, `adquirenteId`,
 * `bandeira` e `valorCobradoConfirmado`. Não existe `modalidade` (o Backend a
 * deriva da forma) nem `totalParcelas` (as parcelas do saldo vão na própria
 * linha FIADO).
 */
export interface PdvPagamentoParaEnvio {
  forma: CodigoFormaPagamento;
  valor: number;
  parcelas?: number | undefined;
  adquirenteId?: string | undefined;
  bandeira?: PdvBandeira | undefined;
  valorCobradoConfirmado?: number | undefined;
}

/**
 * Traduz as linhas da tela para o payload. As linhas somam EXATAMENTE o total:
 *  - DINHEIRO vai pelo valor APLICADO (recebido − troco); o troco nunca vai, e
 *    uma linha de dinheiro inteira absorvida pelo troco não é enviada;
 *  - PIX: forma, valor e (Item 4) a adquirente que recebeu, quando escolhida;
 *  - CARTAO_DE_DEBITO: adquirente, bandeira e 1 parcela;
 *  - CARTAO_DE_CREDITO: adquirente, bandeira, as parcelas escolhidas e (Item 4,
 *    acima de 3x) o total com acréscimo da prévia que a vendedora confirmou
 *    (`cobrancasConfirmadas`, por id de linha) — o Backend recalcula e confere;
 *  - FIADO: o saldo que a cliente fica devendo, com as parcelas (1 a 12) — é a
 *    própria linha, não um pagamento recebido.
 * `valor` é sempre o valor da COMPRA (sem o acréscimo). Campos são montados um a
 * um: nada além do DTO vai no corpo.
 */
export function montarPagamentosParaEnvio<T extends LinhaPagamento & { id?: string }>(
  pagamentos: T[],
  total: number,
  cobrancasConfirmadas: Readonly<Record<string, number>> = {},
): PdvPagamentoParaEnvio[] {
  return aplicarTroco(pagamentos, total)
    .filter((p) => p.valorAplicado > 0)
    .map((p): PdvPagamentoParaEnvio => {
      const base = { forma: p.forma, valor: p.valorAplicado };
      switch (p.forma) {
        case "PIX":
          return p.adquirenteId ? { ...base, adquirenteId: p.adquirenteId } : base;
        case "CARTAO_DE_DEBITO":
          return { ...base, adquirenteId: p.adquirenteId, parcelas: 1, bandeira: p.bandeira };
        case "CARTAO_DE_CREDITO": {
          const confirmado = p.id === undefined ? undefined : cobrancasConfirmadas[p.id];
          return {
            ...base,
            adquirenteId: p.adquirenteId,
            parcelas: p.parcelas,
            bandeira: p.bandeira,
            ...(confirmado !== undefined ? { valorCobradoConfirmado: confirmado } : {}),
          };
        }
        case "FIADO":
          return { ...base, parcelas: p.parcelas ?? 1 };
        default:
          return base;
      }
    });
}
