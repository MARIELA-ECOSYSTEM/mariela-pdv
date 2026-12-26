import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdvTokenStorage } from "@/lib/pdv-token-storage";
import { clientesApi } from "./clientes.api";
import { _resetRefreshState } from "./client";

beforeEach(() => {
  localStorage.clear();
  _resetRefreshState();
  PdvTokenStorage.setTokens("access", "refresh");
});

afterEach(() => vi.restoreAllMocks());

describe("clientesApi.listar", () => {
  it("desembrulha { data, meta } e envia o termo como `busca`", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: "cli1",
                codigo: "CLI-0001",
                nome: "Ana Souza",
                foto: null,
                telefone: "11999990000",
              },
            ],
            meta: { total: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const lista = await clientesApi.listar({ busca: "ana souza" });

    expect(lista).toEqual([
      { id: "cli1", codigo: "CLI-0001", nome: "Ana Souza", foto: null, telefone: "11999990000" },
    ]);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe("http://backend.test/api/v1/pdv/clientes?busca=ana%20souza");
  });
});

describe("clientesApi.criar (Item 3)", () => {
  const criado = {
    id: "cli9",
    codigo: "CLI-0009",
    nome: "Bia Lima",
    foto: null,
    telefone: "(83) 98888-7777",
  };

  it("POST /api/v1/pdv/clientes com o token do PDV, só os campos aceitos; desembrulha { data }", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: criado }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const cliente = await clientesApi.criar({
      nome: "Bia Lima",
      telefone: "(83) 98888-7777",
      dataNascimento: "1995-01-20",
      observacao: "VIP",
    });

    expect(cliente).toEqual(criado);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://backend.test/api/v1/pdv/clientes");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer access");
    expect(JSON.parse(String(init.body))).toEqual({
      nome: "Bia Lima",
      telefone: "(83) 98888-7777",
      dataNascimento: "1995-01-20",
      observacao: "VIP",
    });
  });

  it("opcionais vazios não são enviados", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ data: criado }), { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await clientesApi.criar({
      nome: "Bia Lima",
      telefone: "83988887777",
      dataNascimento: "",
      observacao: "",
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ nome: "Bia Lima", telefone: "83988887777" });
  });

  it("409 do backend: PdvHttpError com status 409 e a mensagem do backend", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              statusCode: 409,
              code: "CONFLICT",
              message: "Já existe um cliente cadastrado com este telefone.",
              errors: [],
            }),
            { status: 409, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );
    await expect(clientesApi.criar({ nome: "X", telefone: "83988887777" })).rejects.toMatchObject({
      name: "PdvHttpError",
      status: 409,
      code: "CONFLICT",
      message: "Já existe um cliente cadastrado com este telefone.",
    });
  });
});
