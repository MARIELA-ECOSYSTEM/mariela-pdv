// @vitest-environment node
/**
 * F.13.1 — distribuição desktop padronizada com o MARIELA Backoffice:
 *   - um único instalador Windows: NSIS (`-setup.exe`), por usuário, sem MSI;
 *   - versão do aplicativo consistente nos três arquivos oficiais
 *     (`tauri.conf.json`, `Cargo.toml` e o pacote `mariela-pdv` no `Cargo.lock`).
 * Só leitura dos arquivos versionados — nenhum build.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const VERSAO_ESPERADA = "0.1.1";

const ler = (relativo: string) =>
  readFileSync(resolve(process.cwd(), relativo), "utf8").replace(/\r\n?/g, "\n");

const tauriConf = JSON.parse(ler("src-tauri/tauri.conf.json")) as {
  version?: string;
  identifier?: string;
  productName?: string;
  bundle?: {
    targets?: string | string[];
    windows?: { nsis?: { installMode?: string; installerIcon?: string }; wix?: unknown };
  };
};

/** `version` da seção `[package]` do Cargo.toml (não a de dependências). */
function versaoDoCargoToml(conteudo: string): string | null {
  const secao = /^\[package\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(conteudo);
  return secao ? (/^version\s*=\s*"([^"]+)"\s*$/m.exec(secao[1] ?? "")?.[1] ?? null) : null;
}

/** Versão do bloco `[[package]]` cujo `name` é exatamente `nome`. */
function versaoDoCargoLock(conteudo: string, nome: string): string | null {
  for (const bloco of conteudo.split(/^\[\[package\]\]\s*$/m)) {
    if (/^name\s*=\s*"([^"]+)"\s*$/m.exec(bloco)?.[1] === nome) {
      return /^version\s*=\s*"([^"]+)"\s*$/m.exec(bloco)?.[1] ?? null;
    }
  }
  return null;
}

describe("instalador único (NSIS)", () => {
  it("bundle.targets contém exclusivamente nsis", () => {
    expect(tauriConf.bundle?.targets).toEqual(["nsis"]);
  });

  it("MSI não é target (nem 'all', que incluiria MSI) e não há configuração WiX", () => {
    const targets = tauriConf.bundle?.targets;
    expect(targets).not.toBe("all");
    expect(Array.isArray(targets) ? targets : [targets]).not.toContain("msi");
    expect(tauriConf.bundle?.windows?.wix).toBeUndefined();
  });

  it("instalação por usuário (currentUser), sem exigir administrador", () => {
    expect(tauriConf.bundle?.windows?.nsis?.installMode).toBe("currentUser");
    expect(tauriConf.bundle?.windows?.nsis?.installerIcon).toBe("icons/icon.ico");
  });

  it("identidade do PDV preservada", () => {
    expect(tauriConf.productName).toBe("MARIELA PDV");
    expect(tauriConf.identifier).toBe("com.mariela.pdv");
  });
});

describe(`versão ${VERSAO_ESPERADA} consistente`, () => {
  it("tauri.conf.json, Cargo.toml e Cargo.lock (pacote mariela-pdv) têm a mesma versão", () => {
    expect(tauriConf.version).toBe(VERSAO_ESPERADA);
    expect(versaoDoCargoToml(ler("src-tauri/Cargo.toml"))).toBe(VERSAO_ESPERADA);
    expect(versaoDoCargoLock(ler("src-tauri/Cargo.lock"), "mariela-pdv")).toBe(VERSAO_ESPERADA);
  });
});
