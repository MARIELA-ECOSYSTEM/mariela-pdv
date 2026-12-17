/**
 * PdvApiClient — camada HTTP própria do MARIELA PDV.
 *
 * Independente do Backoffice: não importa apiClient, auth-context, use-auth,
 * TokenStorage nem session do Backoffice.
 *
 * Recursos: base URL por VITE_API_URL, timeout, erro tipado (PdvHttpError),
 * Bearer token, refresh com single-flight (um refresh por vez), retry único
 * após refresh e logout quando a sessão não pode ser renovada.
 *
 * Envelope: TODA resposta de sucesso do mariela-backend vem embrulhada em
 * `{ data: ... }` (listagens vêm em `{ data: [...], meta: {...} }`) — ver
 * `ResponseInterceptor` global do backend. Esse desembrulho é feito UMA ÚNICA
 * VEZ aqui: os serviços de API (`auth.api.ts`, `caixa.api.ts`, etc.) recebem
 * diretamente o conteúdo de `data`, nunca o envelope HTTP. Não desembrulhar
 * `.data` de novo em nenhum outro lugar.
 */
import {
  PDV_API_PREFIX,
  PDV_REFRESH_TIMEOUT_MS,
  PDV_REQUEST_TIMEOUT_MS,
  assertApiConfigurada,
} from "@/config/pdv.config";
import { PdvTokenStorage } from "@/lib/pdv-token-storage";
import type { PdvApiError } from "@/types/api";

export interface PdvRequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  /** Chave de idempotência (ex.: criação de venda). */
  idempotencyKey?: string;
  /** Timeout próprio desta chamada (padrão: PDV_REQUEST_TIMEOUT_MS). */
  timeoutMs?: number;
  /**
   * Devolve o corpo inteiro (`{ data, meta }`) em vez de só `data` — usado
   * apenas por listagens paginadas que precisam do `meta`.
   */
  manterEnvelope?: boolean;
  /** Uso interno do retry pós-refresh. */
  _retried?: boolean;
}

export class PdvHttpError extends Error implements PdvApiError {
  status?: number | undefined;
  code?: string | undefined;
  /**
   * Correção D1 — `detalhes` do envelope de erro do backend, quando vier (ex.:
   * a venda já gravada num 409 `IDEMPOTENCY_KEY_CONFLICT`). Só leitura.
   */
  detalhes?: Record<string, unknown> | undefined;
  constructor(message: string, status?: number, code?: string, detalhes?: Record<string, unknown>) {
    super(message);
    this.name = "PdvHttpError";
    this.status = status;
    this.code = code;
    this.detalhes = detalhes;
  }
}

function mensagemOperacional(status: number): string {
  if (status === 401) return "Sua sessão expirou. Entre novamente para continuar.";
  if (status === 403) return "Você não tem permissão para esta operação.";
  if (status === 404) return "Não encontramos o que você buscou.";
  if (status === 409) return "Esta operação conflita com o estado atual.";
  if (status >= 500) return "O sistema está indisponível neste momento. Tente novamente.";
  return "Não foi possível concluir a operação.";
}

/**
 * O backend NÃO tem um código distinto por cenário de conflito/validação
 * (`ApiException.conflict`/`.validation` sempre usam `code: "CONFLICT"`/
 * `"VALIDATION_ERROR"` genéricos — confirmado em `common/exceptions/
 * api.exception.ts`). A informação específica ("Estoque insuficiente para
 * X. Disponível: N.", "Já existe um caixa aberto.", "Esta idempotencyKey já
 * foi usada...") vive só no texto: em `errors[0].message` (erros de campo,
 * ex. estoque) ou em `message` (demais casos). Por isso a estratégia correta
 * não é mapear código→mensagem (não existe granularidade nos códigos), e sim
 * repassar o texto que o backend já escreve pronto para o operador — nunca
 * mascarar com uma frase genérica quando o backend já foi específico.
 * Erros 5xx são a exceção: preferimos sempre a mensagem genérica própria,
 * nunca repassar texto de erro interno/infra ao vendedor.
 */
function mensagemDoBackend(
  status: number,
  corpo: { message?: string; errors?: Array<{ message?: string }> } | undefined,
): string | undefined {
  if (status >= 500) return undefined;
  return corpo?.errors?.[0]?.message ?? corpo?.message;
}

/** Assinantes avisados quando a sessão é perdida de forma irreversível. */
type SessaoExpiradaHandler = () => void;
const ouvintesSessaoExpirada = new Set<SessaoExpiradaHandler>();

export function onSessaoExpirada(handler: SessaoExpiradaHandler): () => void {
  ouvintesSessaoExpirada.add(handler);
  return () => ouvintesSessaoExpirada.delete(handler);
}

function encerrarSessao() {
  // Memória limpa na hora; a credencial do cofre é apagada na fila (Fase 8.5).
  void PdvTokenStorage.clear();
  ouvintesSessaoExpirada.forEach((h) => h());
}

/**
 * F.7 (D-01) — o access token expirou e a sessão NÃO pôde ser confirmada por
 * falha de conexão (rede, timeout ou servidor indisponível no refresh). A
 * sessão local é MANTIDA: nada de logout, carrinho e venda continuam na tela.
 * O status é 401 porque a requisição original foi recusada pela autenticação
 * — ou seja, NADA foi processado (para uma venda: nenhuma venda criada).
 */
export const CODIGO_SESSAO_NAO_RENOVADA = "SESSAO_NAO_RENOVADA";
export const MENSAGEM_SESSAO_NAO_RENOVADA =
  "Não foi possível falar com o servidor para confirmar sua sessão. Verifique a conexão e tente novamente.";

/**
 * Falha de CONEXÃO (não de autenticação nem de regra): sem resposta (rede/
 * timeout), servidor indisponível (5xx) ou sessão não confirmada por falha
 * de conexão no refresh. Nesses casos a sessão local não deve ser descartada.
 */
export function ehFalhaDeConexao(error: unknown): boolean {
  if (!(error instanceof PdvHttpError)) return false;
  if (error.code === CODIGO_SESSAO_NAO_RENOVADA) return true;
  return error.status === undefined || error.status >= 500;
}

/**
 * Resultado do refresh:
 *  - `renovada`: novo access token gravado;
 *  - `rejeitada`: o backend RECUSOU a sessão (401/403) ou não há refresh
 *    token local → a sessão acabou de verdade (logout);
 *  - `indisponivel`: rede, timeout, 5xx ou resposta ilegível → a sessão NÃO
 *    é descartada; a chamada original falha com erro de conexão.
 */
type ResultadoRefresh = "renovada" | "rejeitada" | "indisponivel";

/** Single-flight: um único refresh por vez, compartilhado entre chamadas concorrentes. */
let refreshEmAndamento: Promise<ResultadoRefresh> | null = null;

export function _resetRefreshState() {
  refreshEmAndamento = null;
}

async function renovarSessao(): Promise<ResultadoRefresh> {
  if (refreshEmAndamento) return refreshEmAndamento;
  refreshEmAndamento = (async (): Promise<ResultadoRefresh> => {
    const refresh = PdvTokenStorage.getRefreshToken();
    if (!refresh) return "rejeitada";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PDV_REFRESH_TIMEOUT_MS);
    try {
      const res = await fetch(`${assertApiConfigurada()}${PDV_API_PREFIX}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: refresh }),
        signal: controller.signal,
      });
      // Backend: refresh inválido/expirado/reutilizado → 401 (ApiException.refreshToken*).
      if (res.status === 401 || res.status === 403) return "rejeitada";
      if (!res.ok) return "indisponivel";
      // Resposta real: { data: { accessToken, refreshToken, expiresIn, vendedor } }.
      const corpo = (await res.json()) as {
        data?: { accessToken?: string; refreshToken?: string };
      };
      const dados = corpo.data;
      if (!dados?.accessToken) return "indisponivel";
      // Fase 8.5 (E-09) — o refresh token é ROTATIVO: aguarda o novo par ser gravado no cofre antes de seguir, para
      // que uma reabertura logo depois encontre o par vigente. Falha do cofre não desfaz a renovação (memória).
      await PdvTokenStorage.setTokens(dados.accessToken, dados.refreshToken);
      return "renovada";
    } catch {
      // Rede, timeout (abort) ou corpo ilegível: não é recusa da sessão.
      return "indisponivel";
    } finally {
      clearTimeout(timer);
    }
  })();
  try {
    return await refreshEmAndamento;
  } finally {
    refreshEmAndamento = null;
  }
}

export async function pdvRequest<T>(path: string, options: PdvRequestOptions = {}): Promise<T> {
  const baseUrl = assertApiConfigurada();
  const { body, idempotencyKey, headers, timeoutMs, manterEnvelope, _retried, ...rest } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs ?? PDV_REQUEST_TIMEOUT_MS);

  const token = PdvTokenStorage.getAccessToken();

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      ...rest,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    if (res.status === 401 && !_retried) {
      const resultado = await renovarSessao();
      if (resultado === "renovada") {
        // Retry único, reaproveitando a MESMA idempotencyKey da tentativa.
        return pdvRequest<T>(path, { ...options, _retried: true });
      }
      if (resultado === "indisponivel") {
        // Falha transitória: mantém a sessão (sem logout) — ver CODIGO_SESSAO_NAO_RENOVADA.
        throw new PdvHttpError(MENSAGEM_SESSAO_NAO_RENOVADA, 401, CODIGO_SESSAO_NAO_RENOVADA);
      }
      // Recusada pelo backend: a sessão acabou de verdade.
      encerrarSessao();
    }

    if (!res.ok) {
      let code: string | undefined;
      let mensagemEspecifica: string | undefined;
      let detalhes: Record<string, unknown> | undefined;
      try {
        const data = (await res.json()) as {
          code?: string;
          message?: string;
          errors?: Array<{ message?: string }>;
          detalhes?: unknown;
        };
        code = data?.code;
        mensagemEspecifica = mensagemDoBackend(res.status, data);
        if (res.status < 500 && data?.detalhes && typeof data.detalhes === "object") {
          detalhes = data.detalhes as Record<string, unknown>;
        }
      } catch {
        /* resposta sem corpo JSON */
      }
      throw new PdvHttpError(
        mensagemEspecifica ?? mensagemOperacional(res.status),
        res.status,
        code,
        detalhes,
      );
    }

    if (res.status === 204) return undefined as T;
    // Desembrulha o envelope { data } aplicado pelo backend a toda resposta
    // de sucesso (ver nota no topo do arquivo). Listagens já vêm como
    // { data: [...], meta }, então `corpo.data` também resolve para o array.
    const corpo = (await res.json()) as { data: T };
    if (manterEnvelope) return corpo as T;
    return corpo.data;
  } catch (error) {
    if (error instanceof PdvHttpError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new PdvHttpError("A operação demorou demais. Tente novamente.");
    }
    throw new PdvHttpError("Não foi possível falar com o servidor. Verifique a conexão.");
  } finally {
    clearTimeout(timer);
  }
}

export const PdvApiClient = {
  get: <T>(path: string, options?: PdvRequestOptions) =>
    pdvRequest<T>(path, { ...options, method: "GET" }),
  post: <T>(path: string, body?: unknown, options?: PdvRequestOptions) =>
    pdvRequest<T>(path, { ...options, method: "POST", body }),
};
