/**
 * F.13.3 — regras PURAS da release desktop do MARIELA PDV (sem APIs do Node),
 * usadas pelo workflow `.github/workflows/release.yml` (via
 * `scripts/release/conferir-release.ts`) e testadas no Vitest.
 *
 *   - a tag `vX.Y.Z` confere com a versão de `tauri.conf.json`, `Cargo.toml`
 *     e do pacote `mariela-pdv` no `Cargo.lock`;
 *   - a distribuição é um único instalador NSIS, por usuário (`currentUser`);
 *   - a URL pública do backend (secret `PDV_API_URL`, só para mascarar os logs) segue
 *     as mesmas regras de produção da guarda da F.9;
 *   - o bundle gerado tem exatamente um instalador, com o nome esperado.
 *
 * Nenhuma mensagem expõe o valor da URL.
 */
import { problemasConfiguracaoProducao } from "./regras-ambiente";

export const NOME_DO_PACOTE = "mariela-pdv";

/** `v0.1.1` → `0.1.1`; qualquer outro formato → `null`. */
export function versaoDaTag(tag: string | undefined): string | null {
  return /^v(\d+\.\d+\.\d+)$/.exec(String(tag ?? "").trim())?.[1] ?? null;
}

const normalizar = (conteudo: string) => conteudo.replace(/\r\n?/g, "\n");

/** `version` da seção `[package]` do `Cargo.toml` (não a de dependências). */
export function versaoDoCargoToml(conteudo: string): string | null {
  const secao = /^\[package\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(normalizar(conteudo));
  return secao ? (/^version\s*=\s*"([^"]+)"\s*$/m.exec(secao[1] ?? "")?.[1] ?? null) : null;
}

/** Versão do bloco `[[package]]` cujo `name` é exatamente `nome`. */
export function versaoDoCargoLock(conteudo: string, nome = NOME_DO_PACOTE): string | null {
  for (const bloco of normalizar(conteudo).split(/^\[\[package\]\]\s*$/m)) {
    if (/^name\s*=\s*"([^"]+)"\s*$/m.exec(bloco)?.[1] === nome) {
      return /^version\s*=\s*"([^"]+)"\s*$/m.exec(bloco)?.[1] ?? null;
    }
  }
  return null;
}

interface TauriConf {
  productName?: string;
  version?: string;
  bundle?: { targets?: unknown; windows?: { nsis?: { installMode?: string } } };
}

/**
 * Tag × versão nos três arquivos oficiais e configuração de distribuição.
 * Devolve a lista de problemas (vazia = pode compilar).
 */
export function problemasDaRelease(
  tag: string | undefined,
  arquivos: { tauriConf: string; cargoToml: string; cargoLock: string },
): string[] {
  const esperada = versaoDaTag(tag);
  if (!esperada) return [`A tag "${tag ?? ""}" não está no formato vX.Y.Z.`];

  let conf: TauriConf;
  try {
    conf = JSON.parse(arquivos.tauriConf) as TauriConf;
  } catch {
    return ["src-tauri/tauri.conf.json não é um JSON válido."];
  }

  const problemas: string[] = [];
  const versoes: Record<string, string | null> = {
    "src-tauri/tauri.conf.json": conf.version ?? null,
    "src-tauri/Cargo.toml": versaoDoCargoToml(arquivos.cargoToml),
    [`src-tauri/Cargo.lock (${NOME_DO_PACOTE})`]: versaoDoCargoLock(arquivos.cargoLock),
  };
  for (const [arquivo, versao] of Object.entries(versoes)) {
    if (versao !== esperada) {
      problemas.push(
        versao === null
          ? `${arquivo}: versão não encontrada (esperada ${esperada}).`
          : `${arquivo}: versão ${versao}, mas a tag é v${esperada}.`,
      );
    }
  }

  const targets = conf.bundle?.targets;
  if (!(Array.isArray(targets) && targets.length === 1 && targets[0] === "nsis")) {
    problemas.push(
      'bundle.targets precisa ser exatamente ["nsis"] (um único instalador, sem MSI).',
    );
  }
  if (conf.bundle?.windows?.nsis?.installMode !== "currentUser") {
    problemas.push('bundle.windows.nsis.installMode precisa ser "currentUser".');
  }
  return problemas;
}

/** URL pública do backend para a release: mesmas regras de produção da F.9. */
export function problemasUrlRelease(url: string | undefined): string[] {
  const problemas = problemasConfiguracaoProducao({ fonte: "api", apiUrl: url ?? "" });
  return problemas.map((p) =>
    p === "VITE_API_URL não está configurada."
      ? "VITE_API_URL não está configurada. Defina o secret de repositório PDV_API_URL (Settings → Secrets and variables → Actions → Secrets)."
      : p,
  );
}

/** Conteúdo do `.env.production.local` TEMPORÁRIO do job de build. */
export function conteudoEnvProducao(url: string): string {
  return `VITE_PDV_DATA_SOURCE=api\nVITE_API_URL=${url.trim().replace(/\/+$/, "")}\n`;
}

/**
 * Fase 8.5 (E-08) — configuração TEMPORÁRIA do Tauri (`tauri build --config <arquivo>`) que libera, no `connect-src`
 * da CSP, SOMENTE a origem exata da API embutida no build. A CSP versionada (`tauri.conf.json`) não libera API
 * nenhuma: a URL de produção é o secret `PDV_API_URL`, nunca versionada nem exibida. Assim a CSP e o bundle apontam
 * sempre para a MESMA API, e um build sem este arquivo falha fechado (o app não alcança API nenhuma).
 */
export const ARQUIVO_CSP_PRODUCAO = "src-tauri/tauri.csp-producao.json";

/** Fontes do `connect-src` (string separada por espaços ou lista, como no Tauri). */
function fontesDaDiretiva(valor: unknown): string[] | null {
  if (typeof valor === "string") return valor.split(/\s+/).filter(Boolean);
  if (Array.isArray(valor) && valor.every((v) => typeof v === "string")) return valor as string[];
  return null;
}

export function overlayCspProducao(
  tauriConf: string,
  url: string | undefined,
): { problemas: string[]; conteudo: string | null } {
  const problemas = problemasUrlRelease(url);
  if (problemas.length) return { problemas, conteudo: null };
  const origem = new URL((url ?? "").trim()).origin;
  const conf = JSON.parse(tauriConf) as { app?: { security?: { csp?: Record<string, unknown> } } };
  const csp = conf.app?.security?.csp;
  const base = csp ? fontesDaDiretiva(csp["connect-src"]) : null;
  if (!base) {
    return {
      problemas: ["tauri.conf.json sem `app.security.csp.connect-src` (a CSP é obrigatória)."],
      conteudo: null,
    };
  }
  if (base.some((f) => f.includes("*"))) {
    return { problemas: ["O `connect-src` versionado não pode ter curinga."], conteudo: null };
  }
  if (base.includes(origem)) {
    return {
      problemas: ["O `connect-src` versionado já contém a origem da API (ela vem só do build)."],
      conteudo: null,
    };
  }
  const overlay = { app: { security: { csp: { "connect-src": [...base, origem].join(" ") } } } };
  return { problemas: [], conteudo: `${JSON.stringify(overlay, null, 2)}\n` };
}

/** Nome do instalador NSIS gerado pelo Tauri para o Windows x64. */
export function nomeInstaladorEsperado(productName: string, versao: string): string {
  return `${productName}_${versao}_x64-setup.exe`;
}

/**
 * Confere o bundle gerado: só a pasta `nsis`, exatamente um `.exe` com o nome
 * esperado e não vazio.
 */
export function problemasDoArtefato(entrada: {
  subpastasDoBundle: string[];
  arquivosNsis: Array<{ nome: string; tamanho: number }>;
  nomeEsperado: string;
}): string[] {
  const problemas: string[] = [];
  const outras = entrada.subpastasDoBundle.filter((p) => p !== "nsis");
  if (outras.length > 0)
    problemas.push(`O bundle tem formatos além do NSIS: ${outras.join(", ")}.`);
  if (!entrada.subpastasDoBundle.includes("nsis")) problemas.push("O bundle não tem a pasta nsis.");

  const instaladores = entrada.arquivosNsis.filter((a) => a.nome.toLowerCase().endsWith(".exe"));
  if (instaladores.length !== 1) {
    problemas.push(`Esperado exatamente 1 instalador NSIS; encontrados ${instaladores.length}.`);
    return problemas;
  }
  const [instalador] = instaladores;
  if (instalador!.nome !== entrada.nomeEsperado) {
    problemas.push(
      `Instalador "${instalador!.nome}" diferente do esperado "${entrada.nomeEsperado}".`,
    );
  }
  if (!(instalador!.tamanho > 0)) problemas.push("O instalador está vazio.");
  return problemas;
}

/** Corpo da release em rascunho (versão, tipo de instalador e SHA-256). */
export function notasDaRelease(dados: {
  versao: string;
  nomeInstalador: string;
  tamanho: number;
  sha256: string;
}): string {
  return [
    `# MARIELA PDV v${dados.versao}`,
    "",
    "Instalador único para Windows (NSIS), instalação por usuário — não exige administrador.",
    "",
    `- Arquivo: \`${dados.nomeInstalador}\``,
    `- Tamanho: ${dados.tamanho} bytes`,
    `- SHA-256: \`${dados.sha256}\``,
    "",
    "Release criada em RASCUNHO pelo workflow; a publicação é manual, depois da revisão.",
    "",
  ].join("\n");
}
