// @vitest-environment node
/**
 * F.13.3 — regras da release desktop (tag × versão, NSIS único, URL pública, artefato e notas).
 * Valores de URL FICTÍCIOS; os arquivos reais do repositório são só lidos. Nenhum build.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  conteudoEnvProducao,
  nomeInstaladorEsperado,
  notasDaRelease,
  problemasDaRelease,
  problemasDoArtefato,
  problemasUrlRelease,
  versaoDaTag,
  versaoDoCargoLock,
  versaoDoCargoToml,
} from "./release-desktop";

const ler = (relativo: string) => readFileSync(resolve(process.cwd(), relativo), "utf8");
const ARQUIVOS = {
  tauriConf: ler("src-tauri/tauri.conf.json"),
  cargoToml: ler("src-tauri/Cargo.toml"),
  cargoLock: ler("src-tauri/Cargo.lock"),
};
const URL_FICTICIA = "https://backend.exemplo.invalid";

describe("tag", () => {
  it("aceita só vX.Y.Z", () => {
    expect(versaoDaTag("v0.1.1")).toBe("0.1.1");
    for (const t of ["0.1.1", "v0.1", "v0.1.1-beta", "vX.Y.Z", "", undefined]) {
      expect(versaoDaTag(t)).toBeNull();
    }
  });
});

describe("versão e distribuição (arquivos reais do repositório)", () => {
  it("v0.1.1 confere nos três arquivos, com NSIS único e currentUser", () => {
    expect(problemasDaRelease("v0.1.1", ARQUIVOS)).toEqual([]);
  });

  it("tag de outra versão falha nos três arquivos (antes do build)", () => {
    const p = problemasDaRelease("v0.1.2", ARQUIVOS);
    expect(p).toHaveLength(3);
    expect(p.every((m) => /mas a tag é v0\.1\.2/.test(m))).toBe(true);
  });

  it("tag fora do formato falha", () => {
    expect(problemasDaRelease("release-1", ARQUIVOS)).toEqual([
      'A tag "release-1" não está no formato vX.Y.Z.',
    ]);
  });

  it("lê a versão do [package] e do bloco mariela-pdv, não de dependências", () => {
    expect(versaoDoCargoToml(ARQUIVOS.cargoToml)).toBe("0.1.1");
    expect(versaoDoCargoLock(ARQUIVOS.cargoLock)).toBe("0.1.1");
  });

  it("MSI, 'all' ou installMode diferente reprovam", () => {
    const conf = JSON.parse(ARQUIVOS.tauriConf) as Record<string, unknown> & {
      bundle: { targets: unknown; windows: { nsis: { installMode?: string } } };
    };
    for (const targets of ["all", ["nsis", "msi"], ["msi"]]) {
      const alterado = JSON.stringify({ ...conf, bundle: { ...conf.bundle, targets } });
      expect(problemasDaRelease("v0.1.1", { ...ARQUIVOS, tauriConf: alterado })).toEqual([
        'bundle.targets precisa ser exatamente ["nsis"] (um único instalador, sem MSI).',
      ]);
    }
    const porMaquina = JSON.stringify({
      ...conf,
      bundle: { ...conf.bundle, windows: { nsis: { installMode: "perMachine" } } },
    });
    expect(problemasDaRelease("v0.1.1", { ...ARQUIVOS, tauriConf: porMaquina })).toEqual([
      'bundle.windows.nsis.installMode precisa ser "currentUser".',
    ]);
  });
});

describe("URL pública do backend (variável de repositório)", () => {
  it("válida: HTTPS, host remoto, sem /api/v1", () => {
    expect(problemasUrlRelease(URL_FICTICIA)).toEqual([]);
  });

  it("ausente: orienta a criar a variável de repositório", () => {
    expect(problemasUrlRelease(undefined)[0]).toMatch(/variável de repositório VITE_API_URL/);
    expect(problemasUrlRelease("")[0]).toMatch(/não está configurada/);
  });

  it("HTTP, host local ou /api/v1 reprovam — sem expor o valor", () => {
    const casos = [
      "http://segredo.exemplo.invalid",
      "https://127.0.0.42",
      `${URL_FICTICIA}/api/v1`,
    ];
    for (const url of casos) {
      const p = problemasUrlRelease(url);
      expect(p.length).toBeGreaterThan(0);
      expect(p.join("\n")).not.toMatch(/segredo\.exemplo\.invalid|127\.0\.0\.42|backend\.exemplo/);
    }
  });

  it("o .env.production.local temporário tem só as duas variáveis, sem barra final", () => {
    expect(conteudoEnvProducao(`${URL_FICTICIA}/`)).toBe(
      `VITE_PDV_DATA_SOURCE=api\nVITE_API_URL=${URL_FICTICIA}\n`,
    );
  });
});

describe("artefato", () => {
  const nome = nomeInstaladorEsperado("MARIELA PDV", "0.1.1");

  it("nome esperado do instalador NSIS x64", () => {
    expect(nome).toBe("MARIELA PDV_0.1.1_x64-setup.exe");
  });

  it("válido: só nsis, um único instalador com o nome esperado e não vazio", () => {
    expect(
      problemasDoArtefato({
        subpastasDoBundle: ["nsis"],
        arquivosNsis: [{ nome, tamanho: 2_204_040 }],
        nomeEsperado: nome,
      }),
    ).toEqual([]);
  });

  it("reprova MSI junto, nenhum ou dois instaladores, nome de outra versão e arquivo vazio", () => {
    const comMsi = problemasDoArtefato({
      subpastasDoBundle: ["msi", "nsis"],
      arquivosNsis: [{ nome, tamanho: 1 }],
      nomeEsperado: nome,
    });
    expect(comMsi).toEqual(["O bundle tem formatos além do NSIS: msi."]);

    expect(
      problemasDoArtefato({ subpastasDoBundle: ["nsis"], arquivosNsis: [], nomeEsperado: nome }),
    ).toEqual(["Esperado exatamente 1 instalador NSIS; encontrados 0."]);

    expect(
      problemasDoArtefato({
        subpastasDoBundle: ["nsis"],
        arquivosNsis: [
          { nome, tamanho: 1 },
          { nome: "MARIELA PDV_0.1.0_x64-setup.exe", tamanho: 1 },
        ],
        nomeEsperado: nome,
      }),
    ).toEqual(["Esperado exatamente 1 instalador NSIS; encontrados 2."]);

    expect(
      problemasDoArtefato({
        subpastasDoBundle: ["nsis"],
        arquivosNsis: [{ nome: "MARIELA PDV_0.1.0_x64-setup.exe", tamanho: 0 }],
        nomeEsperado: nome,
      }),
    ).toEqual([
      `Instalador "MARIELA PDV_0.1.0_x64-setup.exe" diferente do esperado "${nome}".`,
      "O instalador está vazio.",
    ]);
  });

  it("notas da release: versão, tipo de instalador e SHA-256 — sem URL", () => {
    const notas = notasDaRelease({
      versao: "0.1.1",
      nomeInstalador: nome,
      tamanho: 10,
      sha256: "AB12",
    });
    expect(notas).toContain("# MARIELA PDV v0.1.1");
    expect(notas).toContain("NSIS");
    expect(notas).toContain("SHA-256: `AB12`");
    expect(notas).not.toMatch(/https?:\/\//);
  });
});
