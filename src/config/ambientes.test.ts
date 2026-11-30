// @vitest-environment node
/**
 * F.7 (E-01) — separação de ambientes, verificada com o PRÓPRIO `loadEnv` do
 * Vite (o mesmo que o @lovable.dev/vite-tanstack-config usa para injetar
 * `import.meta.env`). Roda numa pasta temporária com o `.env.development`
 * REAL do repositório e um `.env.local` FALSO — o `.env.local` real nunca é
 * lido. Nenhuma chamada HTTP.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadEnv } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lerVariaveisDeProducao } from "./guarda-build-desktop";
import { problemasBuildDesktop, problemasConfiguracaoDesenvolvimento } from "./regras-ambiente";

const DEV_REAL = readFileSync(resolve(process.cwd(), ".env.development"), "utf8");
const VARIAVEIS = ["VITE_API_URL", "VITE_PDV_DATA_SOURCE", "VITE_PDV_PERMITIR_API_REMOTA"];

let pasta: string;
const processoOriginal: Record<string, string | undefined> = {};

beforeEach(() => {
  pasta = mkdtempSync(join(tmpdir(), "pdv-env-"));
  // Variáveis do processo vencem os arquivos no loadEnv — isola o teste delas
  // (o vitest.config define valores de teste para a suíte).
  for (const v of VARIAVEIS) {
    processoOriginal[v] = process.env[v];
    delete process.env[v];
  }
});

afterEach(() => {
  rmSync(pasta, { recursive: true, force: true });
  for (const v of VARIAVEIS) {
    if (processoOriginal[v] === undefined) delete process.env[v];
    else process.env[v] = processoOriginal[v];
  }
});

describe(".env.development versionado", () => {
  it("define fonte mock e nenhuma URL de API (nada remoto)", () => {
    const linhas = DEV_REAL.split(/\r?\n/).filter((l) => /^\s*[A-Z_]+=/.test(l));
    const valores = Object.fromEntries(linhas.map((l) => l.split("=").map((s) => s.trim())));
    expect(valores["VITE_PDV_DATA_SOURCE"]).toBe("mock");
    expect(valores["VITE_API_URL"]).toBe("");
    expect(linhas.some((l) => /https?:\/\//i.test(l))).toBe(false);
  });

  it("em modo development, vence um .env.local que aponta para produção", () => {
    writeFileSync(join(pasta, ".env.development"), DEV_REAL);
    writeFileSync(
      join(pasta, ".env.local"),
      "VITE_API_URL=https://producao.exemplo.invalid\nVITE_PDV_DATA_SOURCE=api\n",
    );

    const env = loadEnv("development", pasta, "VITE_");

    expect(env["VITE_API_URL"]).toBe("");
    expect(env["VITE_PDV_DATA_SOURCE"]).toBe("mock");
  });

  it("um .env.development.local (não versionado) liga o backend LOCAL por cima do padrão", () => {
    writeFileSync(join(pasta, ".env.development"), DEV_REAL);
    writeFileSync(join(pasta, ".env.local"), "VITE_API_URL=https://producao.exemplo.invalid\n");
    writeFileSync(
      join(pasta, ".env.development.local"),
      "VITE_PDV_DATA_SOURCE=api\nVITE_API_URL=http://127.0.0.1:3100\n",
    );

    const env = loadEnv("development", pasta, "VITE_");

    expect(env["VITE_API_URL"]).toBe("http://127.0.0.1:3100");
    expect(env["VITE_PDV_DATA_SOURCE"]).toBe("api");
  });
});

describe("F.9 — separação desenvolvimento × produção (loadEnv real + guarda)", () => {
  const PROD_FICTICIA = "VITE_PDV_DATA_SOURCE=api\nVITE_API_URL=https://producao.exemplo.invalid\n";

  /** O que a guarda do build desktop decidiria para esta pasta. */
  function guarda(): string[] {
    const efetivo = loadEnv("production", pasta, "VITE_");
    const producao = lerVariaveisDeProducao(pasta, (caminho) => {
      try {
        return readFileSync(caminho, "utf8");
      } catch {
        return null;
      }
    });
    return problemasBuildDesktop(efetivo, producao);
  }

  it("produção nunca carrega .env.development; desenvolvimento nunca carrega .env.production*", () => {
    writeFileSync(join(pasta, ".env.development"), DEV_REAL);
    writeFileSync(join(pasta, ".env.production.local"), PROD_FICTICIA);

    const prod = loadEnv("production", pasta, "VITE_");
    const dev = loadEnv("development", pasta, "VITE_");

    expect(prod["VITE_PDV_DATA_SOURCE"]).toBe("api");
    expect(prod["VITE_API_URL"]).toBe("https://producao.exemplo.invalid");
    expect(dev["VITE_PDV_DATA_SOURCE"]).toBe("mock");
    expect(dev["VITE_API_URL"]).toBe("");
  });

  it("build desktop com a URL só em .env.local (situação anterior à F.9): BLOQUEADO", () => {
    writeFileSync(join(pasta, ".env.development"), DEV_REAL);
    writeFileSync(join(pasta, ".env.local"), PROD_FICTICIA);

    const problemas = guarda();

    expect(problemas.length).toBeGreaterThan(0);
    expect(problemas.every((p) => /não está definida em \.env\.production/.test(p))).toBe(true);
  });

  it("build desktop com .env.production.local válido (e .env.local vazio): permitido", () => {
    writeFileSync(join(pasta, ".env.development"), DEV_REAL);
    writeFileSync(join(pasta, ".env.local"), "");
    writeFileSync(join(pasta, ".env.production.local"), PROD_FICTICIA);

    expect(guarda()).toEqual([]);
  });

  it("build desktop com variável de processo sobrescrevendo o arquivo de produção: BLOQUEADO", () => {
    writeFileSync(join(pasta, ".env.production.local"), PROD_FICTICIA);
    process.env["VITE_API_URL"] = "https://outro.exemplo.invalid";

    expect(guarda()).toEqual([
      "VITE_API_URL efetiva no build é diferente da definida no arquivo de produção (sobrescrita por variável do processo ou outro arquivo). Remova a sobrescrita.",
    ]);
  });
});

describe("F.9 — script de homologação local", () => {
  const pacote = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };

  it("dev:homolog liga a API do backend LOCAL só para o comando (cross-env), em vite dev", () => {
    const script = pacote.scripts["dev:homolog"] ?? "";
    expect(script).toMatch(/^cross-env /);
    expect(script).toContain("VITE_PDV_DATA_SOURCE=api");
    expect(script).toContain("VITE_API_URL=http://127.0.0.1:3100");
    expect(script).toMatch(/ vite dev$/);
    expect(script).not.toMatch(/PERMITIR_API_REMOTA|https:\/\//);
  });

  it("a configuração do dev:homolog passa na guarda de desenvolvimento da F.7 (página local)", () => {
    expect(
      problemasConfiguracaoDesenvolvimento({
        fonte: "api",
        apiUrl: "http://127.0.0.1:3100",
        hostDaPagina: "127.0.0.1",
        permitirApiRemota: false,
      }),
    ).toEqual([]);
  });

  it("dev e build desktop não foram alterados para usar backend remoto", () => {
    expect(pacote.scripts["dev"]).toBe("vite dev");
    expect(pacote.scripts["build:desktop"]).toBe("cross-env BUILD_TARGET=desktop vite build");
  });
});
