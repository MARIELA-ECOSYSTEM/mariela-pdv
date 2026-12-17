/**
 * Fase 8.5 (E-09) — cliente TypeScript do armazenamento NATIVO da sessão do PDV (Windows Credential Manager), sobre os
 * três comandos Rust de `src-tauri/src/sessao.rs`: `sessao_carregar`, `sessao_gravar`, `sessao_apagar`.
 *
 * Porte do `cofre-sessao.ts` do MARIELA Backoffice (Fase 22.8.8.3, M3), com o formato próprio do PDV:
 *   { "v": 1, "accessToken": "…", "refreshToken": "…" }
 *
 * Regras:
 *   - Resultados EXPLÍCITOS (`{ ok: true, valor } | { ok: false, codigo }`): nada é lançado e nada é registrado em log.
 *     Os códigos são estáveis e nunca carregam tokens nem conteúdo.
 *   - Fora do Tauri (navegador, testes): `AMBIENTE_SEM_COFRE`, sem invocar nada e sem simular sucesso. Este módulo
 *     NUNCA recorre ao `localStorage`.
 *   - Todas as operações passam por UMA fila (uma termina antes da próxima começar).
 *   - `seq` (contrato nativo): começa no valor devolvido por `sessao_carregar`; cada gravação/exclusão usa o próximo
 *     número. Quando o `seq` fica INCERTO (operação obsoleta, falha de invocação, resposta inválida), a próxima
 *     operação relê o cofre antes de gravar. Conteúdo inválido é recusado aqui, antes de qualquer invocação.
 *   - A validação do formato v1 espelha exatamente a do Rust; o conteúdo lido do cofre é validado de novo aqui.
 */
import { invoke, isTauri } from "@tauri-apps/api/core";

export interface SessaoPdvV1 {
  v: 1;
  accessToken: string;
  refreshToken: string;
}

export type CodigoErroCofre =
  /** Credential Manager indisponível (Rust). */
  | "COFRE_INDISPONIVEL"
  /** Conteúdo fora do formato v1 (Rust ou validação local antes de invocar). */
  | "FORMATO_INVALIDO"
  /** `seq` não é maior que o último aceito pelo processo nativo (Rust). */
  | "GRAVACAO_OBSOLETA"
  /** Conteúdo acima de 2.560 bytes (Rust ou validação local antes de invocar). */
  | "TAMANHO_EXCEDIDO"
  /** Fora do Tauri: não há cofre nativo (nada foi invocado). */
  | "AMBIENTE_SEM_COFRE"
  /** A invocação falhou sem um código do contrato (comando inexistente, negado pela ACL, falha de IPC…). */
  | "FALHA_DE_INVOCACAO"
  /** O processo nativo respondeu algo fora do contrato (inclusive conteúdo do cofre que não passa na validação). */
  | "RESPOSTA_INVALIDA";

export type ResultadoCofre<T> = { ok: true; valor: T } | { ok: false; codigo: CodigoErroCofre };

/** Limite do Credential Manager (`CRED_MAX_CREDENTIAL_BLOB_SIZE`), em bytes UTF-8 — o mesmo do Rust. */
export const TAMANHO_MAXIMO_CONTEUDO = 2560;

const CODIGOS_NATIVOS: readonly CodigoErroCofre[] = [
  "COFRE_INDISPONIVEL",
  "FORMATO_INVALIDO",
  "GRAVACAO_OBSOLETA",
  "TAMANHO_EXCEDIDO",
];
const CAMPOS_SESSAO = ["v", "accessToken", "refreshToken"];
const ACCESS_TOKEN = /^[A-Za-z0-9\-_.~+/=]{1,2048}$/;
const REFRESH_TOKEN = /^[A-Za-z0-9\-_]{16,512}$/;

/** Mesmas regras de `validar_conteudo` (Rust), aplicadas ao valor já interpretado. */
export function sessaoPdvV1Valida(valor: unknown): valor is SessaoPdvV1 {
  if (typeof valor !== "object" || valor === null || Array.isArray(valor)) return false;
  const chaves = Object.keys(valor);
  if (chaves.length !== CAMPOS_SESSAO.length || !CAMPOS_SESSAO.every((c) => chaves.includes(c)))
    return false;
  const { v, accessToken, refreshToken } = valor as Record<string, unknown>;
  return (
    v === 1 &&
    typeof accessToken === "string" &&
    ACCESS_TOKEN.test(accessToken) &&
    typeof refreshToken === "string" &&
    REFRESH_TOKEN.test(refreshToken)
  );
}

/** Serializa com a ordem fixa dos campos (a mesma do Rust nos testes). */
export function serializarSessao(sessao: SessaoPdvV1): string {
  return JSON.stringify({
    v: 1,
    accessToken: sessao.accessToken,
    refreshToken: sessao.refreshToken,
  });
}

// ─── Transporte (injetável nos testes) ────────────────────────────────────────────────────────────────────────────

export interface TransporteCofre {
  disponivel(): boolean;
  invocar(comando: string, argumentos?: Record<string, unknown>): Promise<unknown>;
}

export const transporteTauri: TransporteCofre = {
  disponivel: () => {
    try {
      return isTauri();
    } catch {
      return false;
    }
  },
  invocar: (comando, argumentos) => invoke(comando, argumentos),
};

function codigoDoErro(erro: unknown): CodigoErroCofre {
  return typeof erro === "string" && (CODIGOS_NATIVOS as readonly string[]).includes(erro)
    ? (erro as CodigoErroCofre)
    : "FALHA_DE_INVOCACAO";
}

function bytesUtf8(texto: string): number {
  return new TextEncoder().encode(texto).length;
}

// ─── Cliente ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface CofreSessaoPdv {
  /** `valor: null` = nenhuma sessão gravada. */
  carregar(): Promise<ResultadoCofre<SessaoPdvV1 | null>>;
  gravar(sessao: SessaoPdvV1): Promise<ResultadoCofre<void>>;
  apagar(): Promise<ResultadoCofre<void>>;
}

export function criarCofreSessao(transporte: TransporteCofre = transporteTauri): CofreSessaoPdv {
  let fila: Promise<unknown> = Promise.resolve();
  let seq: number | null = null; // null = incerto: relê antes da próxima escrita

  function enfileirar<T>(operacao: () => Promise<T>): Promise<T> {
    const resultado = fila.then(operacao, operacao);
    fila = resultado.catch(() => undefined);
    return resultado;
  }

  async function carregarInterno(): Promise<ResultadoCofre<SessaoPdvV1 | null>> {
    if (!transporte.disponivel()) return { ok: false, codigo: "AMBIENTE_SEM_COFRE" };
    let resposta: unknown;
    try {
      resposta = await transporte.invocar("sessao_carregar");
    } catch (erro) {
      seq = null;
      return { ok: false, codigo: codigoDoErro(erro) };
    }
    const { conteudo, seq: seqNativo } = (resposta ?? {}) as { conteudo?: unknown; seq?: unknown };
    if (typeof seqNativo !== "number" || !Number.isSafeInteger(seqNativo) || seqNativo < 0) {
      seq = null;
      return { ok: false, codigo: "RESPOSTA_INVALIDA" };
    }
    seq = seqNativo;
    if (conteudo === null) return { ok: true, valor: null };
    if (typeof conteudo !== "string") return { ok: false, codigo: "RESPOSTA_INVALIDA" };
    let interpretado: unknown;
    try {
      interpretado = JSON.parse(conteudo);
    } catch {
      return { ok: false, codigo: "RESPOSTA_INVALIDA" };
    }
    return sessaoPdvV1Valida(interpretado)
      ? { ok: true, valor: interpretado }
      : { ok: false, codigo: "RESPOSTA_INVALIDA" };
  }

  /** Próximo `seq`, relendo o cofre se o atual estiver incerto. */
  async function proximoSeq(): Promise<ResultadoCofre<number>> {
    if (seq === null) {
      const lido = await carregarInterno();
      // O conteúdo pode estar corrompido; o que importa aqui é o seq, que vem em toda resposta bem-sucedida.
      if (seq === null) return { ok: false, codigo: lido.ok ? "RESPOSTA_INVALIDA" : lido.codigo };
    }
    seq += 1;
    return { ok: true, valor: seq };
  }

  async function escrever(
    comando: "sessao_gravar" | "sessao_apagar",
    argumentos: Record<string, unknown>,
  ): Promise<ResultadoCofre<void>> {
    const proximo = await proximoSeq();
    if (!proximo.ok) return proximo;
    try {
      await transporte.invocar(comando, { ...argumentos, seq: proximo.valor });
      return { ok: true, valor: undefined };
    } catch (erro) {
      seq = null;
      return { ok: false, codigo: codigoDoErro(erro) };
    }
  }

  return {
    carregar: () => enfileirar(carregarInterno),
    gravar: (sessao) =>
      enfileirar(async () => {
        if (!transporte.disponivel()) return { ok: false, codigo: "AMBIENTE_SEM_COFRE" as const };
        if (!sessaoPdvV1Valida(sessao)) return { ok: false, codigo: "FORMATO_INVALIDO" as const };
        const conteudo = serializarSessao(sessao);
        if (bytesUtf8(conteudo) > TAMANHO_MAXIMO_CONTEUDO)
          return { ok: false, codigo: "TAMANHO_EXCEDIDO" as const };
        return escrever("sessao_gravar", { conteudo });
      }),
    apagar: () =>
      enfileirar(async () => {
        if (!transporte.disponivel()) return { ok: false, codigo: "AMBIENTE_SEM_COFRE" as const };
        return escrever("sessao_apagar", {});
      }),
  };
}
