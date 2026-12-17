/**
 * Fase 8.5 (E-02) — seleção da fonte de dados: fora do build de produção, a demonstração (mock) continua funcionando,
 * carregada SOB DEMANDA (import dinâmico); com a fonte "api", o mock nem é carregado. A ausência do mock no bundle de
 * produção é verificada no CI (`scripts/ci/verificar-bundle-sem-mock.mjs`).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.doUnmock("@/services/mock");
});

describe("pdvDataSource", () => {
  it("fonte mock (desenvolvimento): portas do mock, carregadas no primeiro uso", async () => {
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "mock");
    vi.resetModules();
    const carregado = vi.fn();
    vi.doMock("@/services/mock", async (original) => {
      carregado();
      return original();
    });
    const { pdvDataSource, usandoMock } = await import("./pdv-data-source");
    expect(pdvDataSource.kind).toBe("mock");
    expect(usandoMock).toBe(true);
    expect(carregado).not.toHaveBeenCalled(); // nada carregado só por importar
    const formas = await pdvDataSource.pagamentos.listarFormas();
    expect(carregado).toHaveBeenCalledTimes(1);
    expect(formas.length).toBeGreaterThan(0);
    await pdvDataSource.pagamentos.listarAdquirentes();
    expect(carregado).toHaveBeenCalledTimes(1); // uma vez por processo
  });

  it("fonte api: adaptador HTTP, e o mock nunca é carregado", async () => {
    vi.stubEnv("VITE_PDV_DATA_SOURCE", "api");
    vi.resetModules();
    const carregado = vi.fn();
    vi.doMock("@/services/mock", async (original) => {
      carregado();
      return original();
    });
    const { pdvDataSource, usandoMock } = await import("./pdv-data-source");
    expect(pdvDataSource.kind).toBe("api");
    expect(usandoMock).toBe(false);
    expect(carregado).not.toHaveBeenCalled();
  });
});
