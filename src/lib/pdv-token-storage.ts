/**
 * PdvTokenStorage — armazenamento de tokens exclusivo do MARIELA PDV.
 * Chaves e credencial próprias: nunca compartilhar com o Backoffice.
 *
 * Fase 8.5 (E-09) — os tokens NÃO ficam mais no `localStorage`:
 *   - Fonte síncrona: MEMÓRIA do processo (o cliente HTTP lê o token a cada requisição, sem I/O).
 *   - Persistência: SOMENTE o Windows Credential Manager, pelos comandos nativos (`cofre-sessao.ts` →
 *     `src-tauri/src/sessao.rs`). Toda mudança atualiza a memória na hora e é gravada no cofre numa fila; quem
 *     precisa da confirmação (login, renovação, logout) aguarda a Promise devolvida.
 *   - Na abertura do app, `prepararSessaoPdv()` carrega a sessão do cofre para a memória, UMA vez por processo.
 *   - Fora do Tauri (navegador em desenvolvimento, testes): só memória — a sessão dura até recarregar a página.
 *     Nunca há alternativa insegura (`localStorage`/`sessionStorage`).
 *   - Cofre indisponível ou conteúdo inválido: a sessão continua na memória deste processo (o PDV funciona), mas
 *     não sobrevive a reabrir o app; nada é registrado em log e nenhum erro carrega token.
 *   - As chaves ANTIGAS (`mariela-pdv.accessToken`/`refreshToken`, até a v0.1.4) são APAGADAS do `localStorage` na
 *     abertura, sem cópia: não há sessão real a preservar (o sistema ainda não foi usado pela loja), e um token
 *     deixado para trás seria justamente o risco que esta fase elimina.
 */
import { criarCofreSessao, type CodigoErroCofre, type CofreSessaoPdv } from "./cofre-sessao";

/** Aviso quando o cofre não guardou a sessão (sem nenhum dado da sessão). */
export const AVISO_COFRE_INDISPONIVEL =
  "Não foi possível guardar a sessão neste computador. Você pode vender normalmente, mas ao reabrir o PDV será preciso entrar de novo.";

/** Chaves usadas até a v0.1.4 — só para APAGAR os resíduos; nunca mais lidas nem gravadas. */
export const CHAVES_LEGADAS_DE_TOKEN = ["mariela-pdv.accessToken", "mariela-pdv.refreshToken"];

export type EstadoCofre =
  /** Fora do Tauri: só memória. */
  | "sem_cofre"
  /** Última operação no cofre confirmada. */
  | "ok"
  /** Última operação no cofre falhou: a sessão atual não sobrevive a reabrir o app. */
  | "falhou";

let accessToken: string | null = null;
let refreshToken: string | null = null;
let cofre: CofreSessaoPdv = criarCofreSessao();
let estado: EstadoCofre = "sem_cofre";
let ultimaPersistencia: Promise<EstadoCofre> = Promise.resolve(estado);
let preparacao: Promise<EstadoCofre> | null = null;
/** Conta as mudanças da sessão neste processo (login, renovação, logout). */
let mutacoes = 0;

function registrar(resultado: { ok: true } | { ok: false; codigo: CodigoErroCofre }): EstadoCofre {
  estado = resultado.ok ? "ok" : resultado.codigo === "AMBIENTE_SEM_COFRE" ? "sem_cofre" : "falhou";
  return estado;
}

/** Grava no cofre o estado ATUAL da memória (lido na hora — nunca um estado antigo). */
function persistir(): Promise<EstadoCofre> {
  ultimaPersistencia = (async () => {
    if (accessToken && refreshToken) {
      return registrar(await cofre.gravar({ v: 1, accessToken, refreshToken }));
    }
    // Sem o par completo não há sessão persistível: o cofre é LIMPO, para nunca ressuscitar uma sessão anterior.
    return registrar(await cofre.apagar());
  })();
  return ultimaPersistencia;
}

function apagarResiduosLegados(): void {
  try {
    if (typeof window === "undefined") return;
    for (const chave of CHAVES_LEGADAS_DE_TOKEN) window.localStorage.removeItem(chave);
  } catch {
    // Armazenamento do navegador indisponível: não há o que limpar.
  }
}

/**
 * Prepara a sessão do processo: apaga os resíduos legados e carrega a sessão do cofre para a memória. Idempotente
 * (uma vez por processo). Nunca lança; o estado devolvido diz se o cofre respondeu.
 */
export function prepararSessaoPdv(): Promise<EstadoCofre> {
  preparacao ??= (async () => {
    apagarResiduosLegados();
    const mutacoesAntes = mutacoes;
    const lido = await cofre.carregar();
    if (lido.ok) {
      // Qualquer mudança da sessão durante a leitura (login, logout) prevalece: o que foi lido já é antigo e nunca
      // sobrescreve a memória — em especial, um logout nunca é desfeito por uma leitura que começou antes dele.
      if (lido.valor && mutacoes === mutacoesAntes) {
        accessToken = lido.valor.accessToken;
        refreshToken = lido.valor.refreshToken;
      }
      estado = "ok";
    } else {
      registrar(lido);
    }
    return estado;
  })();
  return preparacao;
}

export const PdvTokenStorage = {
  getAccessToken(): string | null {
    return accessToken;
  },
  getRefreshToken(): string | null {
    return refreshToken;
  },
  /** Atualiza a memória na hora e grava no cofre. Sem `refreshToken`, mantém o atual (como antes). */
  setTokens(novoAccess: string, novoRefresh?: string): Promise<EstadoCofre> {
    mutacoes += 1;
    accessToken = novoAccess;
    if (novoRefresh) refreshToken = novoRefresh;
    return persistir();
  },
  /** Limpa a memória na hora e apaga a credencial do cofre (logout ou sessão encerrada). */
  clear(): Promise<EstadoCofre> {
    mutacoes += 1;
    accessToken = null;
    refreshToken = null;
    return persistir();
  },
  /** Resultado da gravação mais recente no cofre (aguarda a fila). */
  aguardarPersistencia(): Promise<EstadoCofre> {
    return ultimaPersistencia;
  },
  estadoCofre(): EstadoCofre {
    return estado;
  },
};

/** SOMENTE testes: estado inicial de um processo novo, com um cofre injetado (ou o padrão). */
export function _redefinirSessaoParaTestes(novoCofre: CofreSessaoPdv = criarCofreSessao()): void {
  accessToken = null;
  refreshToken = null;
  mutacoes = 0;
  cofre = novoCofre;
  estado = "sem_cofre";
  ultimaPersistencia = Promise.resolve(estado);
  preparacao = null;
}
