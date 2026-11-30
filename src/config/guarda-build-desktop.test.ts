/**
 * F.9 — plugin da guarda do build desktop, exercitado com uma configuração
 * resolvida FALSA e arquivos FALSOS (nenhum build, nenhum disco, nenhum HTTP).
 */
import { describe, expect, it, vi } from "vitest";
import type { ResolvedConfig } from "vite";
import { criarGuardaBuildDesktop, lerVariaveisDeProducao } from "./guarda-build-desktop";

const URL_FICTICIA = "https://backend.exemplo.invalid";
const RAIZ = "C:/projeto-ficticio";

function configFalsa(env: Record<string, string>, command: "build" | "serve" = "build") {
  return { command, root: RAIZ, env } as unknown as ResolvedConfig;
}

/** Simula o disco: só os arquivos informados existem. */
function disco(arquivos: Record<string, string>) {
  return vi.fn((caminho: string) => arquivos[caminho] ?? null);
}

function executar(plugin: ReturnType<typeof criarGuardaBuildDesktop>, config: ResolvedConfig) {
  const hook = plugin.configResolved as (c: ResolvedConfig) => void;
  return () => hook.call({}, config);
}

const VALIDO = { VITE_PDV_DATA_SOURCE: "api", VITE_API_URL: URL_FICTICIA };
const ARQUIVO_VALIDO = `VITE_PDV_DATA_SOURCE=api\nVITE_API_URL=${URL_FICTICIA}\n`;

describe("guarda do build desktop", () => {
  it("é um plugin só de build", () => {
    const plugin = criarGuardaBuildDesktop({ ativo: true, lerArquivo: disco({}) });
    expect(plugin.apply).toBe("build");
  });

  it("Lovable/web (BUILD_TARGET ≠ desktop): inativa — nem lê arquivos, mesmo com configuração ruim", () => {
    const lerArquivo = disco({});
    const plugin = criarGuardaBuildDesktop({ ativo: false, lerArquivo });

    expect(executar(plugin, configFalsa({ VITE_PDV_DATA_SOURCE: "mock" }))).not.toThrow();
    expect(lerArquivo).not.toHaveBeenCalled();
  });

  it("desenvolvimento (serve): inativa", () => {
    const plugin = criarGuardaBuildDesktop({ ativo: true, lerArquivo: disco({}) });
    expect(executar(plugin, configFalsa({}, "serve"))).not.toThrow();
  });

  it("desktop sem arquivo de produção (URL vinda de .env.local): BLOQUEIA antes de gerar artefatos", () => {
    const plugin = criarGuardaBuildDesktop({ ativo: true, lerArquivo: disco({}) });
    expect(executar(plugin, configFalsa(VALIDO))).toThrow(/build desktop BLOQUEADO/);
  });

  it("desktop com URL ausente / fonte errada / HTTP / host local / /api/v1: BLOQUEIA", () => {
    const casos: Array<Record<string, string>> = [
      { VITE_PDV_DATA_SOURCE: "api", VITE_API_URL: "" },
      { VITE_PDV_DATA_SOURCE: "mock", VITE_API_URL: URL_FICTICIA },
      { VITE_PDV_DATA_SOURCE: "api", VITE_API_URL: "http://backend.exemplo.invalid" },
      { VITE_PDV_DATA_SOURCE: "api", VITE_API_URL: "https://127.0.0.1:3100" },
      { VITE_PDV_DATA_SOURCE: "api", VITE_API_URL: `${URL_FICTICIA}/api/v1` },
    ];
    for (const env of casos) {
      const arquivo = Object.entries(env)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n");
      const plugin = criarGuardaBuildDesktop({
        ativo: true,
        lerArquivo: disco({ [`${RAIZ}/.env.production.local`]: arquivo }),
      });
      expect(executar(plugin, configFalsa(env))).toThrow(/build desktop BLOQUEADO/);
    }
  });

  it("desktop com .env.production.local válido e sem sobrescrita: permite", () => {
    const plugin = criarGuardaBuildDesktop({
      ativo: true,
      lerArquivo: disco({ [`${RAIZ}/.env.production.local`]: ARQUIVO_VALIDO }),
    });
    expect(executar(plugin, configFalsa(VALIDO))).not.toThrow();
  });

  it("desktop com .env.production (versionado) válido: permite (mecanismo equivalente)", () => {
    const plugin = criarGuardaBuildDesktop({
      ativo: true,
      lerArquivo: disco({ [`${RAIZ}/.env.production`]: ARQUIVO_VALIDO }),
    });
    expect(executar(plugin, configFalsa(VALIDO))).not.toThrow();
  });

  it("a mensagem de bloqueio não expõe o valor da URL", () => {
    const plugin = criarGuardaBuildDesktop({ ativo: true, lerArquivo: disco({}) });
    const env = { VITE_PDV_DATA_SOURCE: "api", VITE_API_URL: "http://segredo.exemplo.invalid" };
    expect(executar(plugin, configFalsa(env))).toThrow(
      expect.objectContaining({ message: expect.not.stringMatching(/segredo\.exemplo\.invalid/) }),
    );
  });
});

describe("lerVariaveisDeProducao", () => {
  it(".env.production.local vence .env.production (mesma ordem do Vite)", () => {
    const lerArquivo = disco({
      [`${RAIZ}/.env.production`]:
        "VITE_API_URL=https://a.exemplo.invalid\nVITE_PDV_DATA_SOURCE=api",
      [`${RAIZ}/.env.production.local`]: "VITE_API_URL=https://b.exemplo.invalid",
    });
    expect(lerVariaveisDeProducao(`${RAIZ}/`, lerArquivo)).toEqual({
      VITE_API_URL: "https://b.exemplo.invalid",
      VITE_PDV_DATA_SOURCE: "api",
    });
  });

  it("nunca lê .env.local nem .env.development", () => {
    const lerArquivo = disco({});
    lerVariaveisDeProducao(RAIZ, lerArquivo);
    const lidos = lerArquivo.mock.calls.map(([c]) => c);
    expect(lidos).toEqual([`${RAIZ}/.env.production`, `${RAIZ}/.env.production.local`]);
  });
});
