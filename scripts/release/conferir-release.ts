/**
 * F.13.3 — etapas de verificação da release desktop (usado por `.github/workflows/release.yml`).
 * Regras em `src/config/release-desktop.ts` (testadas no Vitest). Executar SEMPRE com
 * `bun --no-env-file` para o Bun não carregar arquivos `.env*` neste processo.
 *
 *   bun --no-env-file scripts/release/conferir-release.ts config <tag>   tag × versões e distribuição NSIS
 *   bun --no-env-file scripts/release/conferir-release.ts url            VITE_API_URL (variável de ambiente)
 *   bun --no-env-file scripts/release/conferir-release.ts escrever-env   cria o .env.production.local temporário
 *   bun --no-env-file scripts/release/conferir-release.ts escrever-csp   cria src-tauri/tauri.csp-producao.json
 *                                                                        (CSP com a origem exata da API — Fase 8.5)
 *   bun --no-env-file scripts/release/conferir-release.ts artefato <tag> confere o instalador e calcula o SHA-256
 *
 * Nunca imprime o valor de VITE_API_URL. Sai com código 1 (e `::error::`) em qualquer problema.
 */
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  ARQUIVO_CSP_PRODUCAO,
  conteudoEnvProducao,
  overlayCspProducao,
  nomeInstaladorEsperado,
  notasDaRelease,
  problemasDaRelease,
  problemasDoArtefato,
  problemasUrlRelease,
  versaoDaTag,
} from "../../src/config/release-desktop";

const ARQUIVO_ENV = ".env.production.local";
const PASTA_BUNDLE = "src-tauri/target/release/bundle";

function falhar(problemas: string[]): never {
  for (const p of problemas) console.log(`::error::${p}`);
  process.exit(1);
}

const ler = (caminho: string) => readFileSync(caminho, "utf8");
const [modo, tag] = process.argv.slice(2);

switch (modo) {
  case "config": {
    const problemas = problemasDaRelease(tag, {
      tauriConf: ler("src-tauri/tauri.conf.json"),
      cargoToml: ler("src-tauri/Cargo.toml"),
      cargoLock: ler("src-tauri/Cargo.lock"),
    });
    if (problemas.length) falhar(problemas);
    console.log(
      `Tag ${tag}: versão confere nos três arquivos; distribuição NSIS única, currentUser.`,
    );
    break;
  }
  case "url": {
    const problemas = problemasUrlRelease(process.env["VITE_API_URL"]);
    if (problemas.length) falhar(problemas);
    console.log("VITE_API_URL: presente, HTTPS, host remoto, sem /api/v1 (valor não exibido).");
    break;
  }
  case "escrever-env": {
    const url = process.env["VITE_API_URL"] ?? "";
    const problemas = problemasUrlRelease(url);
    if (problemas.length) falhar(problemas);
    if (existsSync(ARQUIVO_ENV)) falhar([`${ARQUIVO_ENV} já existe — não será sobrescrito.`]);
    writeFileSync(ARQUIVO_ENV, conteudoEnvProducao(url), "utf8");
    console.log(`${ARQUIVO_ENV} temporário criado (valores não exibidos).`);
    break;
  }
  case "escrever-csp": {
    // Fase 8.5 (E-08) — CSP de produção com a origem EXATA da API do build (valor não exibido).
    const { problemas, conteudo } = overlayCspProducao(
      ler("src-tauri/tauri.conf.json"),
      process.env["VITE_API_URL"],
    );
    if (problemas.length || !conteudo) falhar(problemas);
    if (existsSync(ARQUIVO_CSP_PRODUCAO))
      falhar([`${ARQUIVO_CSP_PRODUCAO} já existe — não será sobrescrito.`]);
    writeFileSync(ARQUIVO_CSP_PRODUCAO, conteudo, "utf8");
    console.log(`${ARQUIVO_CSP_PRODUCAO} temporário criado (origem da API não exibida).`);
    break;
  }
  case "artefato": {
    const versao = versaoDaTag(tag);
    if (!versao) falhar([`A tag "${tag ?? ""}" não está no formato vX.Y.Z.`]);
    const conf = JSON.parse(ler("src-tauri/tauri.conf.json")) as { productName: string };
    const nomeEsperado = nomeInstaladorEsperado(conf.productName, versao);
    const subpastas = existsSync(PASTA_BUNDLE)
      ? readdirSync(PASTA_BUNDLE).filter((n) => statSync(join(PASTA_BUNDLE, n)).isDirectory())
      : [];
    const pastaNsis = join(PASTA_BUNDLE, "nsis");
    const arquivosNsis = existsSync(pastaNsis)
      ? readdirSync(pastaNsis)
          .filter((n) => statSync(join(pastaNsis, n)).isFile())
          .map((n) => ({ nome: n, tamanho: statSync(join(pastaNsis, n)).size }))
      : [];
    const problemas = problemasDoArtefato({
      subpastasDoBundle: subpastas,
      arquivosNsis,
      nomeEsperado,
    });
    if (problemas.length) falhar(problemas);

    const caminho = `${PASTA_BUNDLE}/nsis/${nomeEsperado}`;
    const tamanho = statSync(caminho).size;
    const sha256 = createHash("sha256").update(readFileSync(caminho)).digest("hex").toUpperCase();
    const notas = notasDaRelease({ versao, nomeInstalador: nomeEsperado, tamanho, sha256 });
    const arquivoNotas = join(process.env["RUNNER_TEMP"] ?? ".", "notas-release.md");
    writeFileSync(arquivoNotas, notas, "utf8");

    if (process.env["GITHUB_OUTPUT"]) {
      appendFileSync(
        process.env["GITHUB_OUTPUT"],
        `caminho=${caminho}\nnotas=${arquivoNotas}\nsha256=${sha256}\n`,
      );
    }
    if (process.env["GITHUB_STEP_SUMMARY"])
      appendFileSync(process.env["GITHUB_STEP_SUMMARY"], notas);
    console.log(`Instalador ${nomeEsperado}: ${tamanho} bytes, SHA-256 ${sha256}.`);
    break;
  }
  default:
    falhar([
      `Modo desconhecido: "${modo ?? ""}". Use config, url, escrever-env, escrever-csp ou artefato.`,
    ]);
}
