/**
 * Fase 8.5 (E-02) — o bundle de PRODUÇÃO (o que o Tauri empacota: `dist/client`) não pode conter o adaptador mock
 * nem os dados fictícios de demonstração.
 *
 *   node scripts/ci/verificar-bundle-sem-mock.mjs [pasta-do-bundle]     (padrão: dist/client)
 *
 * Marcadores:
 *   - DERIVADOS dos próprios dados fictícios (`src/data/mock.pdv.ts` e `src/services/mock/`): todo `nome: "…"` com
 *     duas palavras ou mais e 10+ caracteres (nomes de produtos, clientes etc.) que seja EXCLUSIVO dos dados
 *     fictícios (não aparece em nenhum outro arquivo de `src`) — a lista acompanha os dados sem manutenção manual e
 *     nunca acusa um texto legítimo da interface;
 *   - SENTINELAS fixas, exclusivas do adaptador mock.
 * Falha (código 1) se algum marcador aparecer em qualquer arquivo de texto do bundle, se a pasta não existir ou se
 * houver marcadores de menos (a verificação nunca passa "em branco"). Só imprime os marcadores e os arquivos.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const FONTES_DE_DADOS_FICTICIOS = ["src/data/mock.pdv.ts", "src/services/mock"];
export const SENTINELAS = [
  "mock-access-token",
  "mock-refresh-token",
  "mock-vendedor",
  "mock-caixa",
];
export const MINIMO_DE_MARCADORES = 8;
const EXTENSOES_DE_TEXTO = new Set([
  ".js",
  ".mjs",
  ".css",
  ".html",
  ".json",
  ".map",
  ".txt",
  ".svg",
]);

function arquivos(pasta) {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = path.join(pasta, nome);
    return statSync(caminho).isDirectory() ? arquivos(caminho) : [caminho];
  });
}

/** `nome: "…"` com 2+ palavras e 10+ caracteres, sem duplicatas. */
export function marcadoresDosDados(textos) {
  const nomes = new Set();
  for (const texto of textos) {
    for (const [, nome] of texto.matchAll(/\bnome:\s*"([^"\\]{10,})"/g)) {
      if (/\S\s+\S/.test(nome)) nomes.add(nome);
    }
  }
  return [...nomes];
}

/** Só os nomes que NÃO aparecem no código que não é mock (um texto legítimo nunca vira marcador). */
export function exclusivosDoMock(nomes, textosForaDoMock) {
  return nomes.filter((n) => !textosForaDoMock.some((t) => t.includes(n)));
}

/** Arquivos de texto do bundle que contêm cada marcador: `[{ marcador, arquivos }]`. */
export function marcadoresEncontrados(arquivosDoBundle, marcadores) {
  return marcadores
    .map((marcador) => ({
      marcador,
      arquivos: arquivosDoBundle.filter((a) => a.conteudo.includes(marcador)).map((a) => a.nome),
    }))
    .filter((r) => r.arquivos.length > 0);
}

function main() {
  const raiz = process.cwd();
  const pasta = path.resolve(raiz, process.argv[2] ?? path.join("dist", "client"));
  if (!existsSync(pasta)) {
    console.log(`::error::Pasta do bundle inexistente: ${path.relative(raiz, pasta)}`);
    process.exit(1);
  }
  const ehFonteTs = (a) => /\.tsx?$/.test(a) && !/\.test\.tsx?$/.test(a);
  const fontes = FONTES_DE_DADOS_FICTICIOS.map((f) => path.join(raiz, f));
  const doMock = fontes
    .flatMap((f) => (statSync(f).isDirectory() ? arquivos(f) : [f]))
    .filter(ehFonteTs);
  const foraDoMock = arquivos(path.join(raiz, "src"))
    .filter(ehFonteTs)
    .filter((a) => !fontes.some((f) => a === f || a.startsWith(f + path.sep)));
  const nomes = exclusivosDoMock(
    marcadoresDosDados(doMock.map((a) => readFileSync(a, "utf8"))),
    foraDoMock.map((a) => readFileSync(a, "utf8")),
  );
  const marcadores = [...SENTINELAS, ...nomes];
  if (marcadores.length < MINIMO_DE_MARCADORES) {
    console.log(
      `::error::Só ${marcadores.length} marcadores de dados fictícios (mínimo ${MINIMO_DE_MARCADORES}): a verificação não seria confiável.`,
    );
    process.exit(1);
  }
  const doBundle = arquivos(pasta)
    .filter((a) => EXTENSOES_DE_TEXTO.has(path.extname(a).toLowerCase()))
    .map((a) => ({ nome: path.relative(raiz, a), conteudo: readFileSync(a, "utf8") }));
  if (doBundle.length === 0) {
    console.log(`::error::Nenhum arquivo de texto em ${path.relative(raiz, pasta)}.`);
    process.exit(1);
  }
  const achados = marcadoresEncontrados(doBundle, marcadores);
  if (achados.length > 0) {
    for (const { marcador, arquivos: onde } of achados) {
      console.log(
        `::error::Dado fictício no bundle de produção: "${marcador}" em ${onde.join(", ")}`,
      );
    }
    process.exit(1);
  }
  console.log(
    `Bundle sem mock: ${doBundle.length} arquivos de texto, ${marcadores.length} marcadores (${SENTINELAS.length} sentinelas + ${marcadores.length - SENTINELAS.length} nomes dos dados fictícios), nenhum encontrado.`,
  );
}

const executadoDiretamente =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (executadoDiretamente) main();
