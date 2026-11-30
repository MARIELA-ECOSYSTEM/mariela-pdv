/**
 * Regras PURAS de ambiente do MARIELA PDV (sem `import.meta.env`, sem APIs do
 * Node) — usadas pelo app (`pdv.config.ts`) E pela guarda do build desktop
 * (`guarda-build-desktop.ts`, carregada pelo `vite.config.ts`). Uma única
 * fonte de verdade para "o que é uma configuração segura".
 *
 * Nenhuma mensagem daqui expõe o VALOR de `VITE_API_URL` — só o nome da
 * variável e a característica que falhou.
 */

/** Host de loopback: localhost (e subdomínios, ex.: tauri.localhost), 127.x.x.x ou ::1. */
export function ehHostLocal(hostname: string): boolean {
  const host = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

/** Mesma normalização de `PDV_API_BASE_URL`: sem espaços e sem barra final. */
function normalizarUrl(apiUrl: string): string {
  return apiUrl.trim().replace(/\/+$/, "");
}

/**
 * F.7 (E-01) — problemas de uma configuração de DESENVOLVIMENTO: o PDV
 * servido localmente (página em localhost/127.0.0.1) operando com a API real
 * de um servidor NÃO local — por exemplo, um `.env.local` antigo apontando
 * para produção. Fora do desenvolvimento local (página em outro host, ex.:
 * editor online) ou em mock, nada é verificado.
 */
export function problemasConfiguracaoDesenvolvimento(config: {
  fonte: string;
  apiUrl: string;
  hostDaPagina: string;
  permitirApiRemota: boolean;
}): string[] {
  if (config.fonte !== "api" || config.permitirApiRemota || !ehHostLocal(config.hostDaPagina)) {
    return [];
  }
  // Sem URL, `assertApiConfigurada` já falha de forma explícita no primeiro uso.
  if (!config.apiUrl) return [];
  let hostApi: string;
  try {
    hostApi = new URL(config.apiUrl).hostname;
  } catch {
    return ["VITE_API_URL não é uma URL válida."];
  }
  if (ehHostLocal(hostApi)) return [];
  return [
    "VITE_API_URL aponta para um servidor não local. Em desenvolvimento local o PDV só fala com um backend local (localhost/127.0.0.1). " +
      "Use `bun run dev:homolog` (backend local) ou ajuste .env.development.local — ou, se for realmente intencional, defina VITE_PDV_PERMITIR_API_REMOTA=sim.",
  ];
}

/**
 * F.9 — regras de PRODUÇÃO (app em `import.meta.env.PROD` e build desktop):
 *   - VITE_PDV_DATA_SOURCE exatamente "api" (nunca mock por omissão/erro);
 *   - VITE_API_URL presente, URL válida, HTTPS e de host NÃO local;
 *   - VITE_API_URL sem "/api/v1" (o código já adiciona o prefixo).
 */
export function problemasConfiguracaoProducao(config: { fonte: string; apiUrl: string }): string[] {
  const problemas: string[] = [];
  const fonte = config.fonte.trim().toLowerCase();
  if (fonte !== "api") {
    problemas.push(
      `VITE_PDV_DATA_SOURCE precisa ser "api" em produção (valor atual: "${fonte || "(vazio)"}").`,
    );
  }

  const apiUrl = normalizarUrl(config.apiUrl);
  if (!apiUrl) {
    problemas.push("VITE_API_URL não está configurada.");
    return problemas;
  }
  let url: URL;
  try {
    url = new URL(apiUrl);
  } catch {
    problemas.push("VITE_API_URL não é uma URL válida.");
    return problemas;
  }
  if (url.protocol !== "https:") {
    problemas.push("VITE_API_URL precisa usar HTTPS em produção.");
  }
  if (ehHostLocal(url.hostname)) {
    problemas.push(
      "VITE_API_URL aponta para um host local (localhost/127.0.0.1) — inválido em produção.",
    );
  }
  if (/\/api\/v1(\/|$)/i.test(url.pathname)) {
    problemas.push(
      'VITE_API_URL não deve conter "/api/v1" — o próprio código já adiciona esse prefixo. Use apenas a origem do backend.',
    );
  }
  return problemas;
}

/**
 * Leitura mínima de um arquivo `.env` (KEY=VALOR por linha): ignora linhas
 * vazias e comentários, aceita `export `, aspas simples/duplas e comentário
 * no fim de valores sem aspas. Suficiente para os arquivos do PDV.
 */
export function lerVariaveisEnv(conteudo: string): Record<string, string> {
  const variaveis: Record<string, string> = {};
  for (const linhaBruta of conteudo.split(/\r?\n/)) {
    const linha = linhaBruta.trim();
    if (!linha || linha.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(linha);
    if (!m) continue;
    let valor = m[2] ?? "";
    const aspas = /^(["'])([\s\S]*)\1$/.exec(valor);
    if (aspas) valor = aspas[2] ?? "";
    else valor = valor.replace(/\s+#.*$/, "").trim();
    variaveis[m[1]!] = valor;
  }
  return variaveis;
}

/** Arquivos de produção aceitos pela guarda, em ordem crescente de prioridade (como no Vite). */
export const ARQUIVOS_PRODUCAO = [".env.production", ".env.production.local"] as const;

/** Variáveis que o build desktop exige definidas num arquivo de produção. */
export const VARIAVEIS_PRODUCAO = ["VITE_PDV_DATA_SOURCE", "VITE_API_URL"] as const;

/**
 * F.9 — guarda do build DESKTOP. Além das regras de produção, exige que as
 * duas variáveis venham de um ARQUIVO DE PRODUÇÃO (`.env.production` ou
 * `.env.production.local`) e que o valor efetivo do build seja exatamente o
 * desse arquivo. Assim o build nunca herda, por acidente, a URL de
 * `.env.local` (carregado em todos os modos) nem um valor esquecido em
 * variável do processo.
 *
 * @param efetivo  variáveis que o Vite resolveu para o build (`config.env`).
 * @param producao variáveis lidas dos arquivos de produção (já mescladas).
 */
export function problemasBuildDesktop(
  efetivo: Record<string, string | undefined>,
  producao: Record<string, string>,
): string[] {
  const problemas = problemasConfiguracaoProducao({
    fonte: efetivo["VITE_PDV_DATA_SOURCE"] ?? "",
    apiUrl: efetivo["VITE_API_URL"] ?? "",
  });
  for (const chave of VARIAVEIS_PRODUCAO) {
    if (!(chave in producao)) {
      problemas.push(
        `${chave} não está definida em ${ARQUIVOS_PRODUCAO.join(" nem em ")}. A configuração de produção precisa vir de um arquivo de produção (não de .env.local).`,
      );
    } else if ((producao[chave] ?? "").trim() !== (efetivo[chave] ?? "").trim()) {
      problemas.push(
        `${chave} efetiva no build é diferente da definida no arquivo de produção (sobrescrita por variável do processo ou outro arquivo). Remova a sobrescrita.`,
      );
    }
  }
  return problemas;
}
