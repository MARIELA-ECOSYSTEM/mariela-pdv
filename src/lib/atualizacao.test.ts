/**
 * Verificação de atualização — lógica pura, sem rede e sem Tauri: a versão
 * instalada e o `fetch` são falsos. Nenhuma requisição real ao GitHub.
 */
import { describe, expect, it, vi } from "vitest";
import {
  MENSAGEM_FALHA_ATUALIZACAO,
  PREFIXO_DOWNLOAD_PDV,
  URL_RELEASE_MAIS_RECENTE,
  parseVersao,
  verificarAtualizacao,
  versaoMaisNova,
  type DependenciasAtualizacao,
} from "./atualizacao";

const INSTALADOR = {
  name: "MARIELA.PDV_0.1.3_x64-setup.exe",
  browser_download_url: `${PREFIXO_DOWNLOAD_PDV}v0.1.3/MARIELA.PDV_0.1.3_x64-setup.exe`,
};

function resposta(corpo: unknown, status = 200): Response {
  return new Response(typeof corpo === "string" ? corpo : JSON.stringify(corpo), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function deps(
  buscar: DependenciasAtualizacao["buscar"],
  instalada: string | (() => Promise<string>) = "0.1.2",
  timeoutMs?: number,
): DependenciasAtualizacao & { buscar: ReturnType<typeof vi.fn> } {
  return {
    obterVersaoInstalada: typeof instalada === "string" ? async () => instalada : instalada,
    buscar: vi.fn(buscar),
    ...(timeoutMs ? { timeoutMs } : {}),
  };
}

describe("versões", () => {
  it("extrai X.Y.Z de 'v0.2.0', '0.2.0' e ignora pré-release", () => {
    expect(parseVersao("v0.2.0")).toEqual([0, 2, 0]);
    expect(parseVersao(" 0.2.0 ")).toEqual([0, 2, 0]);
    expect(parseVersao("v1.2.3-beta.1")).toEqual([1, 2, 3]);
  });

  it("recusa o que não é versão", () => {
    for (const v of ["", "latest", "v1.2", "1", null, undefined, 3, {}]) {
      expect(parseVersao(v), String(v)).toBeNull();
    }
  });

  it("compara por número, nunca por texto (0.10.0 > 0.9.0)", () => {
    expect(versaoMaisNova([0, 10, 0], [0, 9, 0])).toBe(true);
    expect(versaoMaisNova([0, 9, 0], [0, 10, 0])).toBe(false);
    expect(versaoMaisNova([1, 0, 0], [0, 99, 99])).toBe(true);
    expect(versaoMaisNova([0, 1, 2], [0, 1, 2])).toBe(false);
    expect(versaoMaisNova([0, 1, 10], [0, 1, 9])).toBe(true);
  });
});

describe("verificarAtualizacao", () => {
  it("consulta SOMENTE as releases do PDV (não as do Backoffice)", async () => {
    const d = deps(async () => resposta({ tag_name: "v0.1.2", assets: [] }));
    await verificarAtualizacao(d);
    expect(d.buscar).toHaveBeenCalledTimes(1);
    expect(d.buscar.mock.calls[0]![0]).toBe(
      "https://api.github.com/repos/MARIELA-ECOSYSTEM/mariela-pdv/releases/latest",
    );
    expect(URL_RELEASE_MAIS_RECENTE).not.toContain("backoffice");
  });

  it("1. já na versão mais recente (mesma versão publicada)", async () => {
    const r = await verificarAtualizacao(
      deps(async () => resposta({ tag_name: "v0.1.2", assets: [INSTALADOR] })),
    );
    expect(r).toEqual({ estado: "atualizado", versaoAtual: "0.1.2" });
  });

  it("1b. nenhuma release publicada (404 — só rascunhos): mais recente, como no Backoffice", async () => {
    const r = await verificarAtualizacao(deps(async () => resposta({ message: "Not Found" }, 404)));
    expect(r).toEqual({ estado: "atualizado", versaoAtual: "0.1.2" });
  });

  it("2. versão mais nova publicada: disponível, com a versão e o instalador", async () => {
    const r = await verificarAtualizacao(
      deps(async () =>
        resposta({ tag_name: "v0.1.3", body: " Correções \n", assets: [INSTALADOR] }),
      ),
    );
    expect(r).toEqual({
      estado: "disponivel",
      versaoAtual: "0.1.2",
      versaoDisponivel: "0.1.3",
      notas: "Correções",
      urlInstalador: INSTALADOR.browser_download_url,
    });
  });

  it("2b. versão nova sem instalador -setup.exe (ou de outro repositório): avisa, sem link", async () => {
    const r = await verificarAtualizacao(
      deps(async () =>
        resposta({
          tag_name: "v0.2.0",
          assets: [
            { name: "x.msi", browser_download_url: `${PREFIXO_DOWNLOAD_PDV}v0.2.0/x.msi` },
            {
              name: "MARIELA.Backoffice_0.2.0_x64-setup.exe",
              browser_download_url:
                "https://github.com/MARIELA-ECOSYSTEM/mariela-backoffice/releases/download/v0.2.0/b-setup.exe",
            },
          ],
        }),
      ),
    );
    expect(r).toMatchObject({
      estado: "disponivel",
      versaoDisponivel: "0.2.0",
      urlInstalador: null,
    });
  });

  it("3. versão instalada SUPERIOR à publicada: mais recente (nunca 'disponível')", async () => {
    const r = await verificarAtualizacao(
      deps(async () => resposta({ tag_name: "v0.1.1", assets: [INSTALADOR] }), "0.1.2"),
    );
    expect(r).toEqual({ estado: "atualizado", versaoAtual: "0.1.2" });
    const r2 = await verificarAtualizacao(
      deps(async () => resposta({ tag_name: "v0.9.0", assets: [INSTALADOR] }), "0.10.0"),
    );
    expect(r2).toEqual({ estado: "atualizado", versaoAtual: "0.10.0" });
  });

  it("4. falha de conexão: erro discreto, com a versão instalada preservada", async () => {
    const r = await verificarAtualizacao(
      deps(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    expect(r).toEqual({
      estado: "erro",
      versaoAtual: "0.1.2",
      mensagem: MENSAGEM_FALHA_ATUALIZACAO,
    });
  });

  it("4b. servidor com erro (HTTP 500/403): erro", async () => {
    for (const status of [500, 403]) {
      const r = await verificarAtualizacao(deps(async () => resposta({}, status)));
      expect(r.estado, String(status)).toBe("erro");
    }
  });

  it("5. timeout: a consulta é abortada e vira erro", async () => {
    const d = deps(
      (_url, init) =>
        new Promise<Response>((_, rejeitar) => {
          init.signal?.addEventListener("abort", () =>
            rejeitar(new DOMException("aborted", "AbortError")),
          );
        }),
      "0.1.2",
      20,
    );
    const r = await verificarAtualizacao(d);
    expect(r).toEqual({
      estado: "erro",
      versaoAtual: "0.1.2",
      mensagem: MENSAGEM_FALHA_ATUALIZACAO,
    });
    const init = d.buscar.mock.calls[0]![1] as RequestInit;
    expect(init.signal?.aborted).toBe(true);
  });

  it("6. resposta inválida (JSON quebrado) ou sem versão: erro — nunca 'mais recente'", async () => {
    const casos: unknown[] = ["{ quebrado", {}, { tag_name: "" }, { tag_name: "latest" }, null];
    for (const corpo of casos) {
      const r = await verificarAtualizacao(deps(async () => resposta(corpo ?? "null")));
      expect(r.estado, JSON.stringify(corpo)).toBe("erro");
    }
  });

  it("versão instalada ilegível ou indisponível (fora do app desktop): erro, sem consultar a rede", async () => {
    const d1 = deps(async () => resposta({ tag_name: "v9.9.9" }), "abc");
    expect((await verificarAtualizacao(d1)).estado).toBe("erro");
    expect(d1.buscar).not.toHaveBeenCalled();
    const d2 = deps(
      async () => resposta({ tag_name: "v9.9.9" }),
      async () => {
        throw new Error("not in tauri");
      },
    );
    expect(await verificarAtualizacao(d2)).toEqual({
      estado: "erro",
      versaoAtual: null,
      mensagem: MENSAGEM_FALHA_ATUALIZACAO,
    });
  });

  it("sem token nem credencial: só o cabeçalho Accept vai na consulta", async () => {
    const d = deps(async () => resposta({ tag_name: "v0.1.2" }));
    await verificarAtualizacao(d);
    const init = d.buscar.mock.calls[0]![1] as RequestInit;
    expect(init.headers).toEqual({ Accept: "application/vnd.github+json" });
    expect(init).not.toHaveProperty("credentials");
  });
});
