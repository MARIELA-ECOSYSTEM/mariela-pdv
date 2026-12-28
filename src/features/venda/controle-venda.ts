/**
 * Ciclo de vida da tentativa de venda e da sua idempotencyKey.
 *
 * Módulo puro (sem React) para ser testável e para que a regra fique num
 * único lugar. Reaproveita a idempotência do backend (`VendasService.criar`,
 * Correção D1): mesma chave + MESMA operação → devolve a venda já registrada;
 * mesma chave + qualquer dado diferente (itens, cliente, descontos,
 * pagamentos) → 409 `IDEMPOTENCY_KEY_CONFLICT`, com a venda gravada. Nada de
 * fila, banco local ou sincronização.
 *
 * INVARIANTE (Correção D1, Fase 5.4/F06): uma chave só é enviada com o
 * payload ORIGINAL dela. O primeiro envio guarda uma cópia (`payloadOriginal`);
 * todo reenvio com a mesma chave manda exatamente essa cópia — nunca o que
 * está na tela depois de uma edição.
 *
 * Regras:
 *  1. "Tentar novamente" (`repetirOriginal`) reenvia o payload original com a
 *     mesma chave — repetição, timeout, falha de rede ou erro do servidor.
 *  2. Finalizar com a venda IGUAL à original reaproveita a chave.
 *  3. Finalizar com a venda ALTERADA:
 *     - se a tentativa anterior PODE ter sido registrada (pendência
 *       `desconhecida`): NADA é enviado; a tentativa vai para `alterada` e a
 *       vendedora decide — repetir a venda original ou, de forma explícita,
 *       registrar a tela atual como NOVA venda (chave nova, com o aviso de que
 *       a anterior pode já existir);
 *     - se nada pode ter sido registrado com a chave anterior (só recusas
 *       definitivas, 4xx): começa uma tentativa nova, com chave nova.
 *  4. A chave só é renovada nesses casos explícitos, depois de concluída
 *     ("Nova venda"), ou por decisão consciente após um conflito.
 *  5. Enquanto um envio está em andamento, qualquer novo envio é ignorado.
 *  6. Sucesso só é "concluída" se os pagamentos gravados pelo backend
 *     correspondem aos enviados; senão a venda fica `registrada_divergente`,
 *     mostrando o que foi gravado (defesa também contra um backend antigo).
 */
import { copiarClienteParaComprovante, copiarVendaConfirmada } from "@/lib/comprovante";
import {
  CODIGO_ACRESCIMO_NAO_CONFIRMADO,
  MENSAGEM_ACRESCIMO_ALTERADO,
} from "@/lib/previa-pagamento";
import { PdvHttpError } from "@/services/api/client";
import type { PdvItemCarrinho } from "@/types/carrinho";
import type { PdvCliente } from "@/types/cliente";
import type {
  PdvVendaCriada,
  PdvVendaPayload,
  PdvVendaRegistradaResumo,
  PdvVendaTentativa,
} from "@/types/venda";

export const MENSAGEM_RESULTADO_DESCONHECIDO =
  "Não recebemos a confirmação do sistema. A venda PODE ter sido registrada. " +
  "Toque em “Tentar novamente”: o sistema repete exatamente esta venda e não registra em dobro.";

export const MENSAGEM_CONFLITO =
  "Esta venda já foi registrada no sistema com dados diferentes dos que você enviou agora. " +
  "Nada foi registrado nesta tentativa. Confira abaixo o que está registrado antes de continuar.";

export const MENSAGEM_ALTERADA =
  "A tentativa anterior desta venda ficou sem confirmação e PODE ter sido registrada com os dados originais. " +
  "Você alterou a venda depois disso, então nada foi enviado agora.";

export const MENSAGEM_DIVERGENTE =
  "O sistema registrou esta venda com um pagamento DIFERENTE do que você enviou. " +
  "Confira com a cliente e com o caixa o pagamento registrado abaixo.";

export type FalhaVenda = "erro" | "desconhecida" | "conflito";

/** Código do 409 do backend para chave reaproveitada com dados diferentes (Correção D1). */
export const CODIGO_CONFLITO_IDEMPOTENCIA = "IDEMPOTENCY_KEY_CONFLICT";

/**
 * Decide o que uma falha significa para a venda:
 *  - sem status (timeout/rede/resposta ilegível) ou 5xx → `desconhecida`;
 *  - 409 `IDEMPOTENCY_KEY_CONFLICT` (ou o texto antigo de reuso de chave) →
 *    `conflito`: a chave já registrou uma venda com outros dados;
 *  - outro 409 (ex.: concorrência de escrita esgotada) → `desconhecida`, por
 *    cautela;
 *  - demais 4xx → `erro`: o backend respondeu recusando, nada foi criado —
 *    inclusive 401 `SESSAO_NAO_RENOVADA` (F.7: a sessão não pôde ser
 *    confirmada por falha de conexão; a venda foi barrada pela autenticação,
 *    a chave é mantida e uma pendência anterior continua valendo);
 *  - erro que não veio da camada HTTP (ex.: configuração ausente antes do
 *    envio) → `erro`.
 */
export function classificarFalhaVenda(error: unknown): {
  tipo: FalhaVenda;
  mensagem: string;
  vendaRegistrada?: PdvVendaRegistradaResumo | undefined;
  codigo?: string | undefined;
} {
  if (!(error instanceof PdvHttpError)) {
    return {
      tipo: "erro",
      mensagem:
        error instanceof Error && error.message
          ? error.message
          : "Não foi possível concluir a venda.",
    };
  }
  const { status } = error;
  if (
    status === 409 &&
    (error.code === CODIGO_CONFLITO_IDEMPOTENCIA ||
      /idempotencykey j[aá] foi usada|chave de idempot[eê]ncia j[aá] foi usada/i.test(
        error.message,
      ))
  ) {
    return {
      tipo: "conflito",
      mensagem: MENSAGEM_CONFLITO,
      vendaRegistrada: lerVendaRegistrada(error.detalhes),
    };
  }
  // Item 4 — o total com acréscimo confirmado não é mais o calculado pelo Backend: recusa DEFINITIVA (o Backend
  // confere a idempotência ANTES dos pagamentos, então nada foi gravado com esta tentativa). A tela recalcula a prévia.
  if (status === 409 && error.code === CODIGO_ACRESCIMO_NAO_CONFIRMADO) {
    return { tipo: "erro", mensagem: MENSAGEM_ACRESCIMO_ALTERADO, codigo: error.code };
  }
  if (status === undefined || status >= 500 || status === 409) {
    return { tipo: "desconhecida", mensagem: MENSAGEM_RESULTADO_DESCONHECIDO };
  }
  return { tipo: "erro", mensagem: error.message || "Não foi possível concluir a venda." };
}

/** `detalhes.vendaRegistrada` do 409 — só aceito com o formato mínimo esperado. */
function lerVendaRegistrada(detalhes: unknown): PdvVendaRegistradaResumo | undefined {
  const bruto = (detalhes as { vendaRegistrada?: unknown } | undefined)?.vendaRegistrada as
    Partial<PdvVendaRegistradaResumo> | undefined;
  if (!bruto || typeof bruto.codigo !== "string" || !Array.isArray(bruto.pagamentos)) {
    return undefined;
  }
  return {
    codigo: bruto.codigo,
    formaPagamento: typeof bruto.formaPagamento === "string" ? bruto.formaPagamento : undefined,
    valorFinal: typeof bruto.valorFinal === "number" ? bruto.valorFinal : undefined,
    valorPago: typeof bruto.valorPago === "number" ? bruto.valorPago : undefined,
    valorPendente: typeof bruto.valorPendente === "number" ? bruto.valorPendente : undefined,
    parcelasFiado: typeof bruto.parcelasFiado === "number" ? bruto.parcelasFiado : undefined,
    clienteNome: typeof bruto.clienteNome === "string" ? bruto.clienteNome : undefined,
    pagamentos: bruto.pagamentos
      .filter(
        (p): p is { forma: string; valor: number } =>
          !!p && typeof p.forma === "string" && typeof p.valor === "number",
      )
      .map((p) => ({ forma: p.forma, valor: p.valor })),
  };
}

// ---------------------------------------------------------------------------
// Comparação de payloads e conferência do que foi gravado
// ---------------------------------------------------------------------------

/** Cópia profunda, sem `undefined` e com chaves ordenadas — a ordem das listas é preservada. */
function canonico(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(canonico);
  if (valor && typeof valor === "object") {
    return Object.keys(valor as Record<string, unknown>)
      .sort()
      .filter((k) => (valor as Record<string, unknown>)[k] !== undefined)
      .reduce<Record<string, unknown>>((acc, k) => {
        acc[k] = canonico((valor as Record<string, unknown>)[k]);
        return acc;
      }, {});
  }
  return valor;
}

/** `true` quando os dois payloads pedem a MESMA operação (itens, cliente, descontos e pagamentos). */
export function mesmoPayload(a: PdvVendaPayload, b: PdvVendaPayload): boolean {
  return JSON.stringify(canonico(a)) === JSON.stringify(canonico(b));
}

/** Cópia profunda do corpo como foi montado (mesma ordem de propriedades; `undefined` omitido, como no JSON enviado). */
function copiarPayload(payload: PdvVendaPayload): PdvVendaPayload {
  return JSON.parse(JSON.stringify(payload)) as PdvVendaPayload;
}

const centavos = (valor: number) => Math.round(valor * 100);

/**
 * Os pagamentos GRAVADOS correspondem aos enviados? Linhas recebidas (tudo
 * menos FIADO) na mesma ordem, mesma forma e valor; FIADO enviado ⇔ parcelas
 * gravadas, na mesma quantidade. Sem `pagamentos` na resposta não há como
 * conferir — não acusa divergência.
 */
export function pagamentosConferem(enviado: PdvVendaPayload, venda: PdvVendaCriada): boolean {
  if (!Array.isArray(venda.pagamentos)) return true;
  const recebidas = enviado.pagamentos.filter((p) => p.forma !== "FIADO");
  if (recebidas.length !== venda.pagamentos.length) return false;
  const linhasBatem = recebidas.every((p, i) => {
    const gravado = venda.pagamentos![i]!;
    return gravado.forma === p.forma && centavos(gravado.valor) === centavos(p.valor);
  });
  if (!linhasBatem) return false;
  const fiado = enviado.pagamentos.find((p) => p.forma === "FIADO");
  if (!Array.isArray(venda.parcelas)) return true;
  if (!fiado) return venda.parcelas.length === 0;
  return venda.parcelas.length === (fiado.parcelas ?? 1);
}

// ---------------------------------------------------------------------------
// Controle
// ---------------------------------------------------------------------------

export interface ResumoVenda {
  itens: PdvItemCarrinho[];
  total: number;
  /** G.2 — cliente da tela no momento do envio; só uma cópia mínima é guardada. */
  cliente?: Pick<PdvCliente, "id" | "codigo" | "nome" | "telefone"> | null | undefined;
}

export interface ControleVenda {
  /** Estado atual (null = nenhuma tentativa; a próxima gera chave nova). */
  readonly tentativa: PdvVendaTentativa | null;
  /**
   * Envia a venda da tela. Devolve `null` quando NADA é enviado: já há um
   * envio em andamento, a venda já foi registrada, há conflito não resolvido
   * ou a venda foi alterada depois de uma tentativa sem confirmação (estado
   * `alterada`, à espera da decisão da vendedora).
   */
  finalizar(payload: PdvVendaPayload, resumo: ResumoVenda): Promise<void> | null;
  /** "Tentar novamente": reenvia o payload ORIGINAL com a MESMA chave. */
  repetirOriginal(): Promise<void> | null;
  /** Fecha o resultado e volta à edição — a chave, o original e a pendência são mantidos. */
  voltarAoCarrinho(): void;
  /**
   * Decisão consciente de registrar a tela atual como NOVA venda (chave nova):
   * depois de um conflito, ou de uma alteração sobre uma tentativa sem
   * confirmação. A tentativa anterior PODE já estar registrada.
   */
  registrarComoNovaVenda(): boolean;
  /**
   * Venda registrada (ou nenhuma pendência) → limpa para a próxima venda
   * (chave nova). Recusado enquanto houver resultado desconhecido/conflito.
   */
  iniciarNovaVenda(): boolean;
}

/** Estados em que a venda desta chave está comprovadamente registrada (nada mais é enviado com ela). */
function registrada(t: PdvVendaTentativa | null): boolean {
  return t?.estado === "concluida" || t?.estado === "registrada_divergente";
}

export function criarControleVenda(deps: {
  enviar: (payload: PdvVendaPayload, idempotencyKey: string) => Promise<PdvVendaCriada>;
  gerarChave: () => string;
  aoMudar?: (tentativa: PdvVendaTentativa | null) => void;
}): ControleVenda {
  let atual: PdvVendaTentativa | null = null;

  function definir(proxima: PdvVendaTentativa | null) {
    atual = proxima;
    deps.aoMudar?.(proxima);
  }

  async function executar(payload: PdvVendaPayload, chave: string) {
    try {
      const venda = await deps.enviar(payload, chave);
      if (atual?.idempotencyKey !== chave) return;
      const confere = pagamentosConferem(payload, venda);
      definir({
        ...atual,
        estado: confere ? "concluida" : "registrada_divergente",
        mensagemErro: confere ? undefined : MENSAGEM_DIVERGENTE,
        codigoErro: undefined,
        pendencia: undefined,
        vendaRegistrada: undefined,
        vendaId: venda.id,
        codigo: venda.codigo,
        valorFinal: venda.valorFinal,
        // G.2 — a venda como REGISTRADA pelo backend, para o comprovante (só leitura).
        vendaConfirmada: copiarVendaConfirmada(venda),
      });
    } catch (error) {
      if (atual?.idempotencyKey !== chave) return;
      const falha = classificarFalhaVenda(error);
      definir({
        ...atual,
        estado: falha.tipo,
        mensagemErro: falha.mensagem,
        codigoErro: falha.codigo,
        vendaRegistrada: falha.tipo === "conflito" ? falha.vendaRegistrada : atual.vendaRegistrada,
        // Uma recusa (`erro`) depois de um resultado desconhecido NÃO resolve a
        // dúvida (ex.: "estoque insuficiente" porque a 1ª venda já baixou o
        // estoque) — a pendência anterior é mantida.
        pendencia: falha.tipo === "erro" ? atual.pendencia : falha.tipo,
      });
    }
  }

  /** Envia o ORIGINAL da tentativa atual com a mesma chave. */
  function reenviarOriginal(): Promise<void> | null {
    if (!atual?.payloadOriginal) return null;
    const { idempotencyKey, payloadOriginal } = atual;
    definir({ ...atual, estado: "processando", mensagemErro: undefined, codigoErro: undefined });
    return executar(payloadOriginal, idempotencyKey);
  }

  return {
    get tentativa() {
      return atual;
    },

    finalizar(payload, resumo) {
      if (atual?.estado === "processando" || registrada(atual)) return null;
      // Em conflito, reenviar com a mesma chave só repetiria a recusa: exige a
      // decisão consciente de `registrarComoNovaVenda`.
      if (atual?.pendencia === "conflito") return null;

      if (atual?.payloadOriginal && !mesmoPayload(payload, atual.payloadOriginal)) {
        if (atual.pendencia === "desconhecida") {
          // A anterior PODE estar registrada com o original: nunca reaproveita a chave com dados novos.
          definir({ ...atual, estado: "alterada", mensagemErro: MENSAGEM_ALTERADA });
          return null;
        }
        // Só recusas definitivas com a chave anterior: nada foi registrado — tentativa nova, chave nova.
        atual = null;
      }

      if (atual?.payloadOriginal) return reenviarOriginal();

      const chave = deps.gerarChave();
      definir({
        idempotencyKey: chave,
        estado: "processando",
        payloadOriginal: copiarPayload(payload),
        itens: resumo.itens,
        total: resumo.total,
        // G.2 — cópia do cliente DESTE envio (a tela limpa o cliente em "Nova venda").
        cliente: copiarClienteParaComprovante(resumo.cliente),
      });
      return executar(atual!.payloadOriginal!, chave);
    },

    repetirOriginal() {
      if (!atual || atual.estado === "processando" || registrada(atual)) return null;
      if (atual.pendencia === "conflito") return null;
      return reenviarOriginal();
    },

    voltarAoCarrinho() {
      if (!atual || atual.estado === "processando" || registrada(atual)) return;
      definir({ ...atual, estado: "rascunho", mensagemErro: undefined, codigoErro: undefined });
    },

    registrarComoNovaVenda() {
      if (!atual || atual.estado === "processando") return false;
      const permitido = atual.pendencia === "conflito" || atual.estado === "alterada";
      if (!permitido) return false;
      definir(null);
      return true;
    },

    iniciarNovaVenda() {
      if (atual?.estado === "processando") return false;
      // Com resultado pendente de verificação (e sem registro), descartar a
      // chave poderia gerar uma segunda venda — não é permitido por aqui.
      if (atual && !registrada(atual) && atual.pendencia) return false;
      definir(null);
      return true;
    },
  };
}
