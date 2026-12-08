/**
 * Verificação de atualização do app desktop — mesmo mecanismo do MARIELA
 * Backoffice (`src/hooks/use-updater.ts`), apontando para as releases do PDV.
 *
 *  - Versão instalada: `getVersion()` do Tauri (a versão do executável em
 *    execução, de `tauri.conf.json`/`Cargo.toml`).
 *  - Versão publicada: API pública de Releases do GitHub,
 *    `GET /repos/MARIELA-ECOSYSTEM/mariela-pdv/releases/latest` (sem token;
 *    a API envia CORS). Releases em RASCUNHO não aparecem aqui: só contam as
 *    publicadas.
 *  - Comparação semântica de X.Y.Z (nunca de texto): 0.10.0 > 0.9.0.
 *  - Nada é baixado nem instalado pelo app: no máximo o link do instalador
 *    (`*-setup.exe` da release) é aberto no navegador padrão.
 *
 * Funções puras + dependências injetadas, para testar sem rede e sem Tauri.
 * Nunca lança: toda falha vira o estado "erro" (o login nunca é bloqueado).
 */

export const REPOSITORIO_PDV = "MARIELA-ECOSYSTEM/mariela-pdv";
export const URL_RELEASE_MAIS_RECENTE = `https://api.github.com/repos/${REPOSITORIO_PDV}/releases/latest`;
/** Prefixo obrigatório do link do instalador (mesmo escopo da permissão do opener). */
export const PREFIXO_DOWNLOAD_PDV = `https://github.com/${REPOSITORIO_PDV}/releases/download/`;
export const TIMEOUT_ATUALIZACAO_MS = 8000;

export const MENSAGEM_FALHA_ATUALIZACAO = "Não foi possível verificar se há uma nova versão agora.";

export type Semver = readonly [number, number, number];

/** Extrai X.Y.Z de "v0.2.0" ou "0.2.0" (ignora sufixo de pré-release). `null` se não houver. */
export function parseVersao(valor: unknown): Semver | null {
  if (typeof valor !== "string") return null;
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(valor.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** `a` é mais nova que `b` — comparação numérica de major, minor e patch. */
export function versaoMaisNova(a: Semver, b: Semver): boolean {
  if (a[0] !== b[0]) return a[0] > b[0];
  if (a[1] !== b[1]) return a[1] > b[1];
  return a[2] > b[2];
}

const formatar = (v: Semver) => `${v[0]}.${v[1]}.${v[2]}`;

export type ResultadoAtualizacao =
  | { estado: "atualizado"; versaoAtual: string }
  | {
      estado: "disponivel";
      versaoAtual: string;
      versaoDisponivel: string;
      notas: string | null;
      /** Link do instalador `*-setup.exe` da release; `null` se a release não tiver. */
      urlInstalador: string | null;
    }
  | { estado: "erro"; versaoAtual: string | null; mensagem: string };

export interface DependenciasAtualizacao {
  obterVersaoInstalada: () => Promise<string>;
  buscar: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
}

interface ReleaseGithub {
  tag_name?: unknown;
  body?: unknown;
  assets?: unknown;
}

function urlDoInstalador(assets: unknown): string | null {
  if (!Array.isArray(assets)) return null;
  for (const asset of assets) {
    const nome = (asset as { name?: unknown })?.name;
    const url = (asset as { browser_download_url?: unknown })?.browser_download_url;
    if (
      typeof nome === "string" &&
      nome.endsWith("-setup.exe") &&
      typeof url === "string" &&
      url.startsWith(PREFIXO_DOWNLOAD_PDV)
    ) {
      return url;
    }
  }
  return null;
}

export async function verificarAtualizacao(
  deps: DependenciasAtualizacao,
): Promise<ResultadoAtualizacao> {
  let versaoAtual: string | null = null;
  try {
    const instalada = parseVersao(await deps.obterVersaoInstalada());
    if (!instalada)
      return { estado: "erro", versaoAtual: null, mensagem: MENSAGEM_FALHA_ATUALIZACAO };
    versaoAtual = formatar(instalada);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? TIMEOUT_ATUALIZACAO_MS);
    let resposta: Response;
    try {
      resposta = await deps.buscar(URL_RELEASE_MAIS_RECENTE, {
        headers: { Accept: "application/vnd.github+json" },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    // Nenhuma release PUBLICADA (só rascunhos ou nenhuma): nada mais novo — igual ao Backoffice.
    if (resposta.status === 404) return { estado: "atualizado", versaoAtual };
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);

    const release = (await resposta.json()) as ReleaseGithub | null;
    const publicada = parseVersao(release?.tag_name);
    // Resposta sem versão legível: não dá para afirmar "mais recente" — é falha de verificação.
    if (!publicada) return { estado: "erro", versaoAtual, mensagem: MENSAGEM_FALHA_ATUALIZACAO };

    if (!versaoMaisNova(publicada, instalada)) return { estado: "atualizado", versaoAtual };

    return {
      estado: "disponivel",
      versaoAtual,
      versaoDisponivel: formatar(publicada),
      notas: typeof release?.body === "string" && release.body.trim() ? release.body.trim() : null,
      urlInstalador: urlDoInstalador(release?.assets),
    };
  } catch {
    // Rede, timeout (abort), HTTP de erro ou JSON inválido. Sem log de dados.
    return { estado: "erro", versaoAtual, mensagem: MENSAGEM_FALHA_ATUALIZACAO };
  }
}
