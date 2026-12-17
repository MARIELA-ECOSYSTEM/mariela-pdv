import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarCofreSessao } from "@/lib/cofre-sessao";
import { criarTransporteFalso, type CredencialFalsa } from "@/lib/cofre-sessao.fake";
import { PdvTokenStorage, _redefinirSessaoParaTestes } from "@/lib/pdv-token-storage";
import { PDV_REFRESH_TIMEOUT_MS } from "@/config/pdv.config";
import {
  CODIGO_SESSAO_NAO_RENOVADA,
  MENSAGEM_SESSAO_NAO_RENOVADA,
  PdvApiClient,
  PdvHttpError,
  _resetRefreshState,
  ehFalhaDeConexao,
  onSessaoExpirada,
} from "./client";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  localStorage.clear();
  _resetRefreshState();
  PdvTokenStorage.setTokens("access-antigo", "refresh-valido");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PdvApiClient", () => {
  it("sucesso: envia Bearer token e desembrulha o envelope { data }", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: [{ id: "c1", nome: "Ana" }] }));
    vi.stubGlobal("fetch", fetchMock);

    const resultado = await PdvApiClient.get<Array<{ id: string }>>("/api/v1/pdv/clientes");

    expect(resultado[0]?.id).toBe("c1");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://backend.test/api/v1/pdv/clientes");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer access-antigo");
  });

  it("sucesso: { data: null } (ex.: caixa/atual sem caixa aberto) vira null, não um objeto truthy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ data: null })),
    );

    const resultado = await PdvApiClient.get<{ id: string } | null>("/api/v1/pdv/caixa/atual");

    expect(resultado).toBeNull();
  });

  it("erro HTTP sem message/errors: cai na mensagem operacional genérica", async () => {
    // O backend real não tem código distinto por cenário de conflito — todo
    // ApiException.conflict() usa code: "CONFLICT" (ver api.exception.ts).
    // Sem `message` no corpo, só resta a mensagem genérica por status.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ code: "CONFLICT" }, 409)),
    );

    await expect(PdvApiClient.get("/api/v1/pdv/caixa/atual")).rejects.toMatchObject({
      name: "PdvHttpError",
      status: 409,
      code: "CONFLICT",
      message: "Esta operação conflita com o estado atual.",
    });
  });

  it("erro HTTP com `message`: repassa o texto específico do backend (P5)", async () => {
    // Mesmo code "CONFLICT" genérico, mas o backend já escreveu um texto
    // específico e pronto para o operador — não deve ser trocado pela
    // mensagem genérica.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ code: "CONFLICT", message: "Já existe um caixa aberto." }, 409),
      ),
    );

    await expect(PdvApiClient.get("/api/v1/pdv/caixa/abertura")).rejects.toMatchObject({
      status: 409,
      message: "Já existe um caixa aberto.",
    });
  });

  it("erro HTTP com `errors[0].message`: prefere o erro de campo específico ao `message` genérico", async () => {
    // Caso real: estoque insuficiente é 400 VALIDATION_ERROR com message
    // genérica ("Dados inválidos.") e o texto específico em errors[0].
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            code: "VALIDATION_ERROR",
            message: "Dados inválidos.",
            errors: [
              {
                field: "quantidade",
                message: "Estoque insuficiente para Vestido (Preto, M). Disponível: 2.",
              },
            ],
          },
          400,
        ),
      ),
    );

    await expect(PdvApiClient.post("/api/v1/pdv/vendas")).rejects.toMatchObject({
      status: 400,
      message: "Estoque insuficiente para Vestido (Preto, M). Disponível: 2.",
    });
  });

  it("erro 5xx: NUNCA repassa o `message` do backend, mesmo se vier preenchido", async () => {
    // Erros de servidor podem vazar detalhe de infraestrutura — o vendedor
    // sempre vê a mensagem genérica própria, nunca texto interno.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { code: "INTERNAL_ERROR", message: "Cannot read properties of undefined" },
          500,
        ),
      ),
    );

    await expect(PdvApiClient.get("/api/v1/pdv/produtos")).rejects.toMatchObject({
      status: 500,
      message: "O sistema está indisponível neste momento. Tente novamente.",
    });
  });

  it("token expirado: faz refresh e repete a requisição uma única vez", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: "expirado" }, 401))
      .mockResolvedValueOnce(
        jsonResponse({ data: { accessToken: "access-novo", refreshToken: "r2" } }),
      )
      .mockResolvedValueOnce(jsonResponse({ data: { ok: true } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(PdvApiClient.get("/api/v1/pdv/auth/me")).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(PdvTokenStorage.getAccessToken()).toBe("access-novo");
  });

  it("Fase 8.5 (E-09): o par renovado (refresh rotativo) é gravado no cofre ANTES de repetir a requisição", async () => {
    const ACCESS_1 = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.YXNzaW5hdHVyYQ";
    const ACCESS_2 = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJiIn0.cmVub3ZhZG8";
    const REFRESH_1 = "refresh_sintetico_0123456789abcdefghij";
    const REFRESH_2 = "refresh_renovado_9876543210zyxwvutsr";
    const credencial: CredencialFalsa = { conteudo: null };
    _redefinirSessaoParaTestes(criarCofreSessao(criarTransporteFalso(credencial)));
    await PdvTokenStorage.setTokens(ACCESS_1, REFRESH_1);
    let noCofreAoRepetir: unknown = null;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/auth/refresh")) {
        return jsonResponse({ data: { accessToken: ACCESS_2, refreshToken: REFRESH_2 } });
      }
      if (PdvTokenStorage.getAccessToken() === ACCESS_2) {
        noCofreAoRepetir = JSON.parse(credencial.conteudo ?? "null");
        return jsonResponse({ data: { ok: true } });
      }
      return jsonResponse({}, 401);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await expect(PdvApiClient.get("/api/v1/pdv/auth/me")).resolves.toEqual({ ok: true });
    expect(noCofreAoRepetir).toEqual({ v: 1, accessToken: ACCESS_2, refreshToken: REFRESH_2 });
    expect(JSON.stringify({ ...localStorage })).not.toContain(REFRESH_2);
  });

  it("refresh concorrente: um único POST /auth/refresh para várias chamadas", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/auth/refresh")) {
        await new Promise((r) => setTimeout(r, 20));
        return jsonResponse({ data: { accessToken: "access-novo" } });
      }
      const token = PdvTokenStorage.getAccessToken();
      return token === "access-novo" ? jsonResponse({ data: { ok: true } }) : jsonResponse({}, 401);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await Promise.all([
      PdvApiClient.get("/api/v1/pdv/produtos"),
      PdvApiClient.get("/api/v1/pdv/clientes"),
      PdvApiClient.get("/api/v1/pdv/caixa/atual"),
    ]);

    const refreshes = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/auth/refresh"));
    expect(refreshes).toHaveLength(1);
  });

  it("logout: refresh falhando limpa tokens e avisa a sessão expirada", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({}, 401)),
    );
    const aviso = vi.fn();
    const cancelar = onSessaoExpirada(aviso);

    await expect(PdvApiClient.get("/api/v1/pdv/auth/me")).rejects.toBeInstanceOf(PdvHttpError);

    expect(aviso).toHaveBeenCalledTimes(1);
    expect(PdvTokenStorage.getAccessToken()).toBeNull();
    expect(PdvTokenStorage.getRefreshToken()).toBeNull();
    cancelar();
  });

  describe("F.7 (D-01): refresh com timeout e sem logout indevido", () => {
    /** 401 na chamada original; o refresh se comporta como `refresh` define. */
    function backend(refresh: (init?: RequestInit) => Promise<Response>) {
      return vi.fn((url: string, init?: RequestInit) =>
        url.endsWith("/auth/refresh") ? refresh(init) : Promise.resolve(jsonResponse({}, 401)),
      );
    }

    function esperarSemLogout(aviso: ReturnType<typeof vi.fn>) {
      expect(aviso).not.toHaveBeenCalled();
      expect(PdvTokenStorage.getAccessToken()).toBe("access-antigo");
      expect(PdvTokenStorage.getRefreshToken()).toBe("refresh-valido");
    }

    it("refresh rejeitado com 403: encerra a sessão", async () => {
      vi.stubGlobal(
        "fetch",
        backend(async () => jsonResponse({}, 403)),
      );
      const aviso = vi.fn();
      const cancelar = onSessaoExpirada(aviso);

      await expect(PdvApiClient.get("/api/v1/pdv/auth/me")).rejects.toMatchObject({ status: 401 });

      expect(aviso).toHaveBeenCalledTimes(1);
      expect(PdvTokenStorage.getAccessToken()).toBeNull();
      cancelar();
    });

    it("falha de rede no refresh: NÃO encerra a sessão e devolve erro de conexão", async () => {
      vi.stubGlobal(
        "fetch",
        backend(async () => {
          throw new TypeError("Failed to fetch");
        }),
      );
      const aviso = vi.fn();
      const cancelar = onSessaoExpirada(aviso);

      await expect(PdvApiClient.get("/api/v1/pdv/produtos")).rejects.toMatchObject({
        status: 401,
        code: CODIGO_SESSAO_NAO_RENOVADA,
        message: MENSAGEM_SESSAO_NAO_RENOVADA,
      });

      esperarSemLogout(aviso);
      cancelar();
    });

    it("servidor indisponível (5xx) no refresh: NÃO encerra a sessão", async () => {
      vi.stubGlobal(
        "fetch",
        backend(async () => jsonResponse({}, 503)),
      );
      const aviso = vi.fn();
      const cancelar = onSessaoExpirada(aviso);

      await expect(PdvApiClient.get("/api/v1/pdv/produtos")).rejects.toMatchObject({
        code: CODIGO_SESSAO_NAO_RENOVADA,
      });

      esperarSemLogout(aviso);
      cancelar();
    });

    it("refresh que não responde: estoura o timeout, NÃO encerra a sessão", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const fetchMock = backend(
          (init) =>
            new Promise((_, rejeitar) =>
              init?.signal?.addEventListener("abort", () =>
                rejeitar(new DOMException("Aborted", "AbortError")),
              ),
            ),
        );
        vi.stubGlobal("fetch", fetchMock);
        const aviso = vi.fn();
        const cancelar = onSessaoExpirada(aviso);

        const chamada = PdvApiClient.get("/api/v1/pdv/produtos");
        const verificacao = expect(chamada).rejects.toMatchObject({
          code: CODIGO_SESSAO_NAO_RENOVADA,
        });
        await vi.advanceTimersByTimeAsync(PDV_REFRESH_TIMEOUT_MS);
        await verificacao;

        const refresh = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/auth/refresh"));
        expect(refresh?.[1]?.signal).toBeInstanceOf(AbortSignal);
        esperarSemLogout(aviso);
        cancelar();
      } finally {
        vi.useRealTimers();
      }
    });

    it("depois de uma falha transitória, a próxima chamada renova normalmente", async () => {
      let refreshes = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          if (url.endsWith("/auth/refresh")) {
            refreshes += 1;
            if (refreshes === 1) throw new TypeError("Failed to fetch");
            return jsonResponse({ data: { accessToken: "access-novo", refreshToken: "r2" } });
          }
          return PdvTokenStorage.getAccessToken() === "access-novo"
            ? jsonResponse({ data: { ok: true } })
            : jsonResponse({}, 401);
        }),
      );

      await expect(PdvApiClient.get("/api/v1/pdv/produtos")).rejects.toMatchObject({
        code: CODIGO_SESSAO_NAO_RENOVADA,
      });
      await expect(PdvApiClient.get("/api/v1/pdv/produtos")).resolves.toEqual({ ok: true });
      expect(PdvTokenStorage.getAccessToken()).toBe("access-novo");
    });

    it("ehFalhaDeConexao: só rede, timeout, 5xx e sessão não confirmada", () => {
      expect(ehFalhaDeConexao(new PdvHttpError("rede"))).toBe(true);
      expect(ehFalhaDeConexao(new PdvHttpError("x", 503))).toBe(true);
      expect(ehFalhaDeConexao(new PdvHttpError("x", 401, CODIGO_SESSAO_NAO_RENOVADA))).toBe(true);
      expect(ehFalhaDeConexao(new PdvHttpError("x", 401))).toBe(false);
      expect(ehFalhaDeConexao(new PdvHttpError("x", 400))).toBe(false);
      expect(ehFalhaDeConexao(new Error("x"))).toBe(false);
    });
  });

  it("API indisponível: falha de rede vira mensagem de conexão", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    await expect(PdvApiClient.get("/api/v1/pdv/produtos")).rejects.toMatchObject({
      message: "Não foi possível falar com o servidor. Verifique a conexão.",
    });
  });
});
