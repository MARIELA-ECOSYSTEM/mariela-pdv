/**
 * F.9 — regras puras de ambiente (produção, leitura de .env e guarda do build
 * desktop). Apenas configurações FICTÍCIAS; nenhuma chamada HTTP.
 */
import { describe, expect, it } from "vitest";
import {
  lerVariaveisEnv,
  problemasBuildDesktop,
  problemasConfiguracaoProducao,
} from "./regras-ambiente";

const URL_FICTICIA = "https://backend.exemplo.invalid";

describe("problemasConfiguracaoProducao", () => {
  it("configuração válida: api + HTTPS + host remoto + sem /api/v1", () => {
    expect(problemasConfiguracaoProducao({ fonte: "api", apiUrl: URL_FICTICIA })).toEqual([]);
    expect(problemasConfiguracaoProducao({ fonte: " API ", apiUrl: `${URL_FICTICIA}/` })).toEqual(
      [],
    );
  });

  it("URL ausente", () => {
    expect(problemasConfiguracaoProducao({ fonte: "api", apiUrl: "" })).toEqual([
      "VITE_API_URL não está configurada.",
    ]);
  });

  it("fonte incorreta (mock, vazia ou outra)", () => {
    for (const fonte of ["mock", "", "apii"]) {
      const p = problemasConfiguracaoProducao({ fonte, apiUrl: URL_FICTICIA });
      expect(p).toHaveLength(1);
      expect(p[0]).toMatch(/VITE_PDV_DATA_SOURCE precisa ser "api"/);
    }
  });

  it("HTTP em vez de HTTPS", () => {
    const p = problemasConfiguracaoProducao({
      fonte: "api",
      apiUrl: "http://backend.exemplo.invalid",
    });
    expect(p).toEqual(["VITE_API_URL precisa usar HTTPS em produção."]);
  });

  it("host local", () => {
    for (const apiUrl of ["https://localhost", "https://127.0.0.1:3100", "https://[::1]"]) {
      const p = problemasConfiguracaoProducao({ fonte: "api", apiUrl });
      expect(p.some((m) => /host local/.test(m))).toBe(true);
    }
  });

  it("URL contendo /api/v1", () => {
    for (const apiUrl of [
      `${URL_FICTICIA}/api/v1`,
      `${URL_FICTICIA}/api/v1/`,
      `${URL_FICTICIA}/api/v1/pdv`,
    ]) {
      const p = problemasConfiguracaoProducao({ fonte: "api", apiUrl });
      expect(p.some((m) => m.includes('"/api/v1"'))).toBe(true);
    }
  });

  it("URL inválida", () => {
    expect(problemasConfiguracaoProducao({ fonte: "api", apiUrl: "não é url" })).toEqual([
      "VITE_API_URL não é uma URL válida.",
    ]);
  });

  it("as mensagens nunca expõem o valor da URL", () => {
    const todas = [
      ...problemasConfiguracaoProducao({
        fonte: "mock",
        apiUrl: "http://segredo.exemplo.invalid/api/v1",
      }),
      ...problemasConfiguracaoProducao({ fonte: "api", apiUrl: "https://127.0.0.42" }),
    ].join("\n");
    expect(todas).not.toMatch(/segredo\.exemplo\.invalid|127\.0\.0\.42/);
  });
});

describe("lerVariaveisEnv", () => {
  it("lê KEY=VALOR, ignora comentários e linhas vazias, aceita aspas, export e CRLF", () => {
    const conteudo = [
      "# comentário",
      "",
      "VITE_PDV_DATA_SOURCE=api",
      'VITE_API_URL="https://backend.exemplo.invalid"',
      "export VITE_X='com espaço'",
      "VITE_Y=valor # comentário no fim",
      "VITE_VAZIA=",
      "linha inválida",
    ].join("\r\n");

    expect(lerVariaveisEnv(conteudo)).toEqual({
      VITE_PDV_DATA_SOURCE: "api",
      VITE_API_URL: "https://backend.exemplo.invalid",
      VITE_X: "com espaço",
      VITE_Y: "valor",
      VITE_VAZIA: "",
    });
  });
});

describe("problemasBuildDesktop", () => {
  const producao = { VITE_PDV_DATA_SOURCE: "api", VITE_API_URL: URL_FICTICIA };

  it("válido: configuração segura e vinda do arquivo de produção", () => {
    expect(problemasBuildDesktop({ ...producao }, producao)).toEqual([]);
  });

  it("sem arquivo de produção (ex.: só .env.local): bloqueia mesmo com valores seguros", () => {
    const p = problemasBuildDesktop({ ...producao }, {});
    expect(p).toHaveLength(2);
    expect(p.every((m) => /não está definida em \.env\.production/.test(m))).toBe(true);
  });

  it("valor efetivo sobrescrito (processo/outro arquivo): bloqueia", () => {
    const p = problemasBuildDesktop(
      { VITE_PDV_DATA_SOURCE: "api", VITE_API_URL: "https://outro.exemplo.invalid" },
      producao,
    );
    expect(p).toEqual([
      "VITE_API_URL efetiva no build é diferente da definida no arquivo de produção (sobrescrita por variável do processo ou outro arquivo). Remova a sobrescrita.",
    ]);
  });

  it("arquivo de produção com configuração insegura: bloqueia pelas regras de produção", () => {
    const inseguro = { VITE_PDV_DATA_SOURCE: "mock", VITE_API_URL: "http://127.0.0.1:3100" };
    const p = problemasBuildDesktop({ ...inseguro }, inseguro);
    expect(p.some((m) => /VITE_PDV_DATA_SOURCE precisa ser "api"/.test(m))).toBe(true);
    expect(p.some((m) => /HTTPS/.test(m))).toBe(true);
    expect(p.some((m) => /host local/.test(m))).toBe(true);
  });
});
