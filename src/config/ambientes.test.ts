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
