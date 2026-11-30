/**
 * Configuração do MARIELA PDV.
 *
 * VITE_API_URL       — URL base do mariela-backend (ex.: https://mariela-backend.onrender.com).
 *                      Sem barra final e SEM `/api/v1` — os prefixos `/api/v1/pdv/...`
 *                      já são adicionados pelo código (ver PDV_API_PREFIX). Documentado em .env.example.
 * VITE_PDV_DATA_SOURCE — "mock" (padrão em desenvolvimento) ou "api". Define qual adaptador é usado.
 *
 * Regra: NÃO existe fallback silencioso. Se a fonte for "api" e VITE_API_URL
 * estiver ausente, a aplicação falha de forma explícita em vez de voltar ao mock.
 *
 * Em PRODUÇÃO (`import.meta.env.PROD`, sinalizado pelo Vite em `vite build`
 * sem `--mode development`) a mesma regra é reforçada de forma ATIVA: um
 * build de produção nunca pode operar em mock por omissão/erro de
 * configuração — ver `validarConfiguracaoProducao` abaixo, chamada uma única
 * vez na inicialização (import.tsx/router), nunca em cada requisição.
 */

import {
  ehHostLocal,
  problemasConfiguracaoDesenvolvimento,
  problemasConfiguracaoProducao,
} from "./regras-ambiente";

// Regras puras compartilhadas com a guarda do build desktop (F.9).
export { ehHostLocal, problemasConfiguracaoDesenvolvimento, problemasConfiguracaoProducao };

export type PdvDataSourceKind = "mock" | "api";

const rawBaseUrl = (import.meta.env["VITE_API_URL"] as string | undefined)?.trim() ?? "";

export const PDV_API_BASE_URL = rawBaseUrl.replace(/\/+$/, "");

const rawSource = (
  (import.meta.env["VITE_PDV_DATA_SOURCE"] as string | undefined)?.trim() ?? "mock"
).toLowerCase();

export const PDV_DATA_SOURCE: PdvDataSourceKind = rawSource === "api" ? "api" : "mock";

/**
 * Validação ativa de produção — chamada uma única vez na inicialização do
 * app (nunca por requisição). Em `import.meta.env.PROD`:
 *   - VITE_PDV_DATA_SOURCE precisa ser exatamente "api" (nunca cai em mock
 *     por omissão/erro de digitação, ao contrário do comportamento em dev);
 *   - VITE_API_URL precisa existir, ser HTTPS e de host NÃO local (F.9);
 *   - VITE_API_URL não pode conter o prefixo `/api/v1` (duplicaria o prefixo
 *     que o código já adiciona — ver PDV_API_PREFIX — e quebraria 100% das
 *     chamadas com 404).
 * As regras são as mesmas da guarda do build desktop (`regras-ambiente.ts`).
 * Lança um erro explícito e operacionalmente compreensível — nunca mascara a
 * falha caindo silenciosamente em mock. Não expõe o valor da URL.
 */
export function validarConfiguracaoProducao(): void {
  if (!import.meta.env.PROD) return;

  const problemas = problemasConfiguracaoProducao({ fonte: rawSource, apiUrl: PDV_API_BASE_URL });

  if (problemas.length > 0) {
    throw new Error(
      `MARIELA PDV: configuração de produção inválida — o aplicativo não pode iniciar em MOCK por engano.\n` +
        problemas.map((p) => `  - ${p}`).join("\n"),
    );
  }
}

/**
 * F.7 (E-01) — VITE_PDV_PERMITIR_API_REMOTA=sim libera, conscientemente, um
 * backend NÃO local durante o desenvolvimento local. Sem ela, o PDV servido
 * em localhost só aceita falar com um backend local (ver
 * `validarConfiguracaoDesenvolvimento`).
 */
const rawPermitirApiRemota =
  (import.meta.env["VITE_PDV_PERMITIR_API_REMOTA"] as string | undefined)?.trim() ?? "";

export const PDV_PERMITIR_API_REMOTA = rawPermitirApiRemota.toLowerCase() === "sim";

/**
 * Validação de DESENVOLVIMENTO — chamada uma única vez na inicialização, junto
 * de `validarConfiguracaoProducao`. Só age no navegador, em
 * `import.meta.env.DEV`. Lança um erro explícito em vez de deixar o PDV local
 * operar silenciosamente contra um backend remoto (ex.: produção).
 */
export function validarConfiguracaoDesenvolvimento(): void {
  if (!import.meta.env.DEV || typeof window === "undefined") return;
  const problemas = problemasConfiguracaoDesenvolvimento({
    fonte: PDV_DATA_SOURCE,
    apiUrl: PDV_API_BASE_URL,
    hostDaPagina: window.location.hostname,
    permitirApiRemota: PDV_PERMITIR_API_REMOTA,
  });
  if (problemas.length > 0) {
    throw new Error(
      `MARIELA PDV: configuração de desenvolvimento insegura — o PDV local não pode operar contra um servidor remoto por engano.\n` +
        problemas.map((p) => `  - ${p}`).join("\n"),
    );
  }
}

/** Timeout de rede das chamadas HTTP do PDV. */
export const PDV_REQUEST_TIMEOUT_MS = 15000;

/**
 * F.7 (D-01) — timeout do POST /pdv/auth/refresh. Estourar o tempo NÃO
 * encerra a sessão: é tratado como falha de conexão (ver `client.ts`).
 */
export const PDV_REFRESH_TIMEOUT_MS = 15000;

/**
 * Timeout do POST /pdv/vendas — maior que o padrão: a criação roda numa
 * transação no backend e o servidor pode estar "acordando". Mesmo assim, um
 * timeout aqui é tratado como RESULTADO DESCONHECIDO (a venda pode ter sido
 * registrada) e a repetição reutiliza a mesma idempotencyKey.
 */
export const PDV_VENDA_TIMEOUT_MS = 30000;

/**
 * Produtos por página do catálogo — o máximo que GET /pdv/produtos aceita
 * (`LIMITE_MAXIMO_PDV` = 60 no backend): menos idas ao servidor ao rolar.
 */
export const PDV_CATALOGO_POR_PAGINA = 60;

/** Prefixo único dos endpoints do PDV no mariela-backend. */
export const PDV_API_PREFIX = "/api/v1/pdv";

export function assertApiConfigurada(): string {
  if (!PDV_API_BASE_URL) {
    throw new Error(
      "VITE_API_URL não está configurada. Defina a URL do mariela-backend antes de usar VITE_PDV_DATA_SOURCE=api.",
    );
  }
  return PDV_API_BASE_URL;
}
