import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * `PDV_DATA_SOURCE`/`PDV_API_BASE_URL` são calculados uma única vez, na
 * importação do módulo — por isso cada cenário precisa de `resetModules` +
 * reimportação dinâmica, depois de `stubEnv` já ter o valor certo.
 */
async function carregarConfig() {
  vi.resetModules();
  return import("./pdv.config");
}

describe("validarConfiguracaoProducao", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("em desenvolvimento (PROD=false), nunca lança — mock continua permitido", async () => {
    vi.stubEnv("PROD", false);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "");
    vi.stubEnv("VITE_API_URL", "");
    const { validarConfiguracaoProducao } = await carregarConfig();

    expect(() => validarConfiguracaoProducao()).not.toThrow();
  });

  it("produção sem VITE_PDV_DATA_SOURCE (cai no padrão mock) falha explicitamente", async () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "");
    vi.stubEnv("VITE_API_URL", "https://mariela-backend.onrender.com");
    const { validarConfiguracaoProducao } = await carregarConfig();

    expect(() => validarConfiguracaoProducao()).toThrow(/VITE_PDV_DATA_SOURCE/);
  });

  it("produção com VITE_PDV_DATA_SOURCE=mock falha explicitamente (nunca mock em produção)", async () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "mock");
    vi.stubEnv("VITE_API_URL", "https://mariela-backend.onrender.com");
    const { validarConfiguracaoProducao } = await carregarConfig();

    expect(() => validarConfiguracaoProducao()).toThrow(/VITE_PDV_DATA_SOURCE/);
  });

  it("produção sem VITE_API_URL falha explicitamente", async () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "api");
    vi.stubEnv("VITE_API_URL", "");
    const { validarConfiguracaoProducao } = await carregarConfig();

    expect(() => validarConfiguracaoProducao()).toThrow(/VITE_API_URL/);
  });

  it("produção com VITE_API_URL contendo /api/v1 falha (duplicaria o prefixo — P3)", async () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "api");
    vi.stubEnv("VITE_API_URL", "https://mariela-backend.onrender.com/api/v1");
    const { validarConfiguracaoProducao } = await carregarConfig();

    expect(() => validarConfiguracaoProducao()).toThrow(/api\/v1/);
  });

  it("F.9: produção com URL HTTP (sem TLS) falha explicitamente", async () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "api");
    vi.stubEnv("VITE_API_URL", "http://backend.exemplo.invalid");
    const { validarConfiguracaoProducao } = await carregarConfig();

    expect(() => validarConfiguracaoProducao()).toThrow(/HTTPS/);
  });

  it("F.9: produção apontando para host local falha explicitamente", async () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "api");
    vi.stubEnv("VITE_API_URL", "https://127.0.0.1:3100");
    const { validarConfiguracaoProducao } = await carregarConfig();

    expect(() => validarConfiguracaoProducao()).toThrow(/host local/);
  });

  it("produção não é afetada pela validação de desenvolvimento", async () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "api");
    vi.stubEnv("VITE_API_URL", "https://backend.exemplo.invalid");
    const { validarConfiguracaoDesenvolvimento } = await carregarConfig();

    expect(() => validarConfiguracaoDesenvolvimento()).not.toThrow();
  });

  it("produção com configuração válida (api + URL sem /api/v1) não lança", async () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "api");
    vi.stubEnv("VITE_API_URL", "https://mariela-backend.onrender.com");
    const { validarConfiguracaoProducao } = await carregarConfig();

    expect(() => validarConfiguracaoProducao()).not.toThrow();
  });
});

describe("F.7 (E-01) — desenvolvimento local nunca fala com servidor remoto por engano", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("ehHostLocal: loopback e localhost (inclusive tauri.localhost)", async () => {
    const { ehHostLocal } = await carregarConfig();
    for (const host of ["localhost", "127.0.0.1", "127.0.0.2", "::1", "[::1]", "tauri.localhost"]) {
      expect(ehHostLocal(host)).toBe(true);
    }
    for (const host of [
      "backend.exemplo.invalid",
      "192.168.0.10",
      "10.0.0.1",
      "localhost.exemplo.com",
    ]) {
      expect(ehHostLocal(host)).toBe(false);
    }
  });

  it("problemasConfiguracaoDesenvolvimento: só recusa api + página local + URL remota sem liberação", async () => {
    const { problemasConfiguracaoDesenvolvimento: p } = await carregarConfig();
    const base = {
      fonte: "api" as const,
      apiUrl: "https://backend.exemplo.invalid",
      hostDaPagina: "localhost",
      permitirApiRemota: false,
    };

    expect(p(base)).toHaveLength(1);
    expect(p(base)[0]).toMatch(/servidor não local/);
    // F.9: as mensagens não expõem o valor da URL.
    expect(p(base)[0]).not.toMatch(/backend\.exemplo\.invalid/);
    expect(p({ ...base, apiUrl: "http://127.0.0.1:3100" })).toEqual([]);
    expect(p({ ...base, fonte: "mock" })).toEqual([]);
    expect(p({ ...base, permitirApiRemota: true })).toEqual([]);
    // Página fora do desenvolvimento local (ex.: editor online): não interfere.
    expect(p({ ...base, hostDaPagina: "preview.exemplo.invalid" })).toEqual([]);
    expect(p({ ...base, apiUrl: "não é url" })[0]).toMatch(/não é uma URL válida/);
  });

  it("validarConfiguracaoDesenvolvimento: lança em dev local com API remota", async () => {
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "api");
    vi.stubEnv("VITE_API_URL", "https://backend.exemplo.invalid");
    vi.stubEnv("VITE_PDV_PERMITIR_API_REMOTA", "");
    const { validarConfiguracaoDesenvolvimento } = await carregarConfig();

    // jsdom serve a página em localhost.
    expect(window.location.hostname).toBe("localhost");
    expect(() => validarConfiguracaoDesenvolvimento()).toThrow(
      /configuração de desenvolvimento insegura/,
    );
  });

  it("validarConfiguracaoDesenvolvimento: aceita backend local, mock e liberação explícita", async () => {
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "api");
    vi.stubEnv("VITE_API_URL", "http://127.0.0.1:3100");
    let config = await carregarConfig();
    expect(() => config.validarConfiguracaoDesenvolvimento()).not.toThrow();

    vi.stubEnv("VITE_PDV_DATA_SOURCE", "mock");
    vi.stubEnv("VITE_API_URL", "https://backend.exemplo.invalid");
    config = await carregarConfig();
    expect(() => config.validarConfiguracaoDesenvolvimento()).not.toThrow();

    vi.stubEnv("VITE_PDV_DATA_SOURCE", "api");
    vi.stubEnv("VITE_PDV_PERMITIR_API_REMOTA", "sim");
    config = await carregarConfig();
    expect(() => config.validarConfiguracaoDesenvolvimento()).not.toThrow();
  });
});
