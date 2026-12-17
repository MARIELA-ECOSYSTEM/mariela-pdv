/**
 * Fase 8.5 (E-08) — a CSP do app desktop (`src-tauri/tauri.conf.json`) e a CSP de PRODUÇÃO (versionada + origem
 * exata da API, `overlayCspProducao`). Verificação ESTÁTICA das diretivas; a aplicação real da política pelo
 * navegador é provada em `tests/ui/csp.ui.mjs` (bundle de produção).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { overlayCspProducao } from "./release-desktop";

const TEXTO_CONF = readFileSync(resolve(process.cwd(), "src-tauri/tauri.conf.json"), "utf8");
const CONF = JSON.parse(TEXTO_CONF) as {
  app: {
    security: {
      csp: Record<string, string>;
      devCsp: unknown;
      dangerousDisableAssetCspModification: unknown;
    };
  };
};
const CSP = CONF.app.security.csp;
const fontes = (diretiva: string) => (CSP[diretiva] ?? "").split(/\s+/).filter(Boolean);

describe("CSP do PDV desktop (versionada)", () => {
  it("existe (não é null) e tem exatamente as diretivas esperadas", () => {
    expect(CSP).toEqual({
      "default-src": "'self'",
      "script-src": "'self'",
      "style-src": "'self' 'unsafe-inline'",
      "font-src": "'self'",
      "img-src": "'self' https://media.mariela.app",
      "media-src": "'none'",
      "connect-src": "'self' ipc: http://ipc.localhost https://api.github.com",
      "object-src": "'none'",
      "frame-src": "'none'",
      "base-uri": "'self'",
      "form-action": "'self'",
    });
  });

  it("sem unsafe-eval, sem curinga e sem esquema genérico em nenhuma diretiva", () => {
    for (const [diretiva, valor] of Object.entries(CSP)) {
      expect(valor, diretiva).not.toMatch(/unsafe-eval|wasm-unsafe-eval/);
      for (const fonte of valor.split(/\s+/)) {
        expect(fonte, `${diretiva}: ${fonte}`).not.toContain("*");
        expect(["https:", "http:", "data:", "blob:", "filesystem:", "ws:", "wss:"]).not.toContain(
          fonte,
        );
      }
    }
  });

  it("scripts: só o próprio app ('self' + os hashes que o Tauri injeta); nada de unsafe-inline em scripts", () => {
    expect(fontes("script-src")).toEqual(["'self'"]);
    // O Tauri só NÃO injeta hashes/nonces em style-src (necessário para os estilos inline da UI e do comprovante).
    expect(CONF.app.security.dangerousDisableAssetCspModification).toEqual(["style-src"]);
  });

  it("fontes só locais (E-10): nenhum Google Fonts na política", () => {
    expect(fontes("font-src")).toEqual(["'self'"]);
    expect(TEXTO_CONF).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });

  it("nenhuma API versionada: a origem do backend entra só no build de produção", () => {
    expect(fontes("connect-src").filter((f) => f.startsWith("https://"))).toEqual([
      "https://api.github.com",
    ]);
    expect(TEXTO_CONF).not.toContain("onrender.com");
  });

  it("CSP de desenvolvimento desativada só no `tauri dev` (devCsp null), como no Backoffice", () => {
    expect(CONF.app.security.devCsp).toBeNull();
  });
});

describe("CSP de produção (overlay do release)", () => {
  it("acrescenta SOMENTE a origem exata da API do build ao connect-src", () => {
    const { problemas, conteudo } = overlayCspProducao(
      TEXTO_CONF,
      "https://api-ficticia.exemplo.invalid/",
    );
    expect(problemas).toEqual([]);
    expect(JSON.parse(conteudo ?? "{}")).toEqual({
      app: {
        security: {
          csp: {
            "connect-src":
              "'self' ipc: http://ipc.localhost https://api.github.com https://api-ficticia.exemplo.invalid",
          },
        },
      },
    });
  });

  it("caminho e porta: só a ORIGEM entra (nunca o caminho)", () => {
    const { conteudo } = overlayCspProducao(TEXTO_CONF, "https://api.exemplo.invalid:8443/base");
    expect(conteudo).toContain('https://api.exemplo.invalid:8443"');
    expect(conteudo).not.toContain("/base");
  });

  it("recusa URL ausente, sem HTTPS, local ou com /api/v1 (mesmas regras da F.9) — sem gerar nada", () => {
    for (const url of [
      undefined,
      "",
      "http://api.exemplo.invalid",
      "https://127.0.0.1",
      "https://localhost",
      "https://api.exemplo.invalid/api/v1",
    ]) {
      const r = overlayCspProducao(TEXTO_CONF, url);
      expect(r.conteudo, String(url)).toBeNull();
      expect(r.problemas.length, String(url)).toBeGreaterThan(0);
    }
  });

  it("recusa CSP versionada sem connect-src, com curinga ou já contendo a API", () => {
    const sem = JSON.stringify({ app: { security: { csp: null } } });
    expect(overlayCspProducao(sem, "https://api.exemplo.invalid").conteudo).toBeNull();
    const curinga = JSON.stringify({
      app: { security: { csp: { "connect-src": "'self' https://*.exemplo.invalid" } } },
    });
    expect(overlayCspProducao(curinga, "https://api.exemplo.invalid").conteudo).toBeNull();
    const jaTem = JSON.stringify({
      app: { security: { csp: { "connect-src": "'self' https://api.exemplo.invalid" } } },
    });
    expect(overlayCspProducao(jaTem, "https://api.exemplo.invalid").conteudo).toBeNull();
  });

  it("as mensagens de problema nunca contêm a URL informada", () => {
    const url = "http://api-secreta.exemplo.invalid/api/v1";
    const { problemas } = overlayCspProducao(TEXTO_CONF, url);
    expect(problemas.join(" ")).not.toContain("api-secreta");
  });
});
