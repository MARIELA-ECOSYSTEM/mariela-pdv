/**
 * SIMULADO (jsdom, sem backend): formulário de login REAL renderizado com
 * react-dom/client + act. O `fetch` é falso — nenhum login real acontece.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdvTokenStorage } from "@/lib/pdv-token-storage";
import { authApi } from "@/services/api/auth.api";
import { _resetRefreshState } from "@/services/api/client";
import { LoginFormulario } from "./LoginFormulario";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function montar(props: Partial<Parameters<typeof LoginFormulario>[0]> = {}) {
  const onEntrar = props.onEntrar ?? vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    root = createRoot(container!);
    root.render(
      createElement(LoginFormulario, {
        carregando: props.carregando ?? false,
        erro: props.erro ?? null,
        onEntrar,
      }),
    );
  });
  const codigo = document.getElementById("login") as HTMLInputElement;
  const senha = document.getElementById("senha") as HTMLInputElement;
  const entrar = document.querySelector('button[type="submit"]') as HTMLButtonElement;
  const alternar = () =>
    document.querySelector('button[aria-controls="senha"]') as HTMLButtonElement;
  return { onEntrar, codigo, senha, entrar, alternar };
}

/** Digitação como o navegador faz: muda o valor e dispara `input` (React recebe onChange). */
function digitar(input: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Preenchimento automático que ainda NÃO avisou o React (valor só no campo). */
function preencherSemEvento(input: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, valor);
}

const clicar = (el: HTMLElement) => act(() => el.click());
const alerta = () => document.querySelector('[role="alert"]')?.textContent?.trim() ?? null;

beforeEach(() => {
  localStorage.clear();
  _resetRefreshState();
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("envio dos campos", () => {
  it("código e senha digitados chegam ao submit com os valores atuais", () => {
    const { onEntrar, codigo, senha, entrar } = montar();
    digitar(codigo, "VEN-0001");
    digitar(senha, "minha-senha");
    clicar(entrar);
    expect(onEntrar).toHaveBeenCalledWith("VEN-0001", "minha-senha");
  });

  it("valor preenchido pelo navegador sem evento ainda é enviado (lido do campo)", () => {
    const { onEntrar, codigo, senha, entrar } = montar();
    preencherSemEvento(codigo, "VEN-0002");
    preencherSemEvento(senha, "auto-senha");
    clicar(entrar);
    expect(onEntrar).toHaveBeenCalledWith("VEN-0002", "auto-senha");
  });

  it("espaços em volta do código são removidos; a senha é enviada exatamente como digitada", () => {
    const { onEntrar, codigo, senha, entrar } = montar();
    digitar(codigo, "  VEN-0001  ");
    digitar(senha, " com espaço ");
    clicar(entrar);
    expect(onEntrar).toHaveBeenCalledWith("VEN-0001", " com espaço ");
  });

  it("caminho completo: formulário → authApi.login → corpo { codigo, senha } (fetch simulado)", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              accessToken: "a",
              refreshToken: "r",
              vendedor: { id: "v1", codigo: "VEN-0001", nome: "Teste", foto: null, ativo: true },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    // Mesmo encaminhamento do PdvAuthProvider.entrar → pdvDataSource.auth.login({ login, senha }).
    const { codigo, senha, entrar } = montar({
      onEntrar: (c, s) => authApi.login({ login: c, senha: s }),
    });
    digitar(codigo, "VEN-0001");
    digitar(senha, "minha-senha");
    await act(async () => {
      entrar.click();
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://backend.test/api/v1/pdv/auth/login");
    expect(JSON.parse(init.body as string)).toEqual({ codigo: "VEN-0001", senha: "minha-senha" });
    PdvTokenStorage.clear();
  });
});

describe("validação local (antes de chamar a API)", () => {
  it("campos vazios: não envia e explica (placeholder não conta como valor)", () => {
    const { onEntrar, codigo, entrar } = montar();
    expect(codigo.value).toBe("");
    expect(codigo.placeholder).toBe("Ex.: VEN-0001");
    clicar(entrar);
    expect(onEntrar).not.toHaveBeenCalled();
    expect(alerta()).toBe("Informe o código da vendedora e a senha.");
  });

  it("sem senha: não envia e pede a senha", () => {
    const { onEntrar, codigo, entrar, senha } = montar();
    digitar(codigo, "VEN-0001");
    clicar(entrar);
    expect(onEntrar).not.toHaveBeenCalled();
    expect(alerta()).toBe("Informe a senha.");
    expect(senha.getAttribute("aria-invalid")).toBe("true");
  });

  it("sem código (só espaços): não envia e pede o código", () => {
    const { onEntrar, codigo, senha, entrar } = montar();
    digitar(codigo, "   ");
    digitar(senha, "x");
    clicar(entrar);
    expect(onEntrar).not.toHaveBeenCalled();
    expect(alerta()).toBe("Informe o código da vendedora.");
  });

  it("o aviso local some ao digitar", () => {
    const { codigo, entrar } = montar();
    clicar(entrar);
    expect(alerta()).not.toBeNull();
    digitar(codigo, "V");
    expect(alerta()).toBeNull();
  });

  it("carregando: campos desabilitados e o submit não dispara de novo", () => {
    const { onEntrar, codigo, senha, entrar } = montar({ carregando: true });
    expect(codigo.disabled).toBe(true);
    expect(senha.disabled).toBe(true);
    expect(entrar.disabled).toBe(true);
    expect(entrar.textContent).toContain("Entrando…");
    act(() => {
      entrar
        .closest("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onEntrar).not.toHaveBeenCalled();
  });
});

describe("erros de autenticação preservados", () => {
  it("erro vindo da autenticação é exibido", () => {
    montar({ erro: "Login ou senha incorretos. Confira e tente novamente." });
    expect(alerta()).toBe("Login ou senha incorretos. Confira e tente novamente.");
  });
});

describe("mostrar/ocultar senha", () => {
  it("alterna a exibição, não limpa o campo, não envia e expõe o estado acessível", () => {
    const { onEntrar, senha, alternar } = montar();
    digitar(senha, "segredo-123");
    const botao = alternar();
    expect(botao.type).toBe("button");
    expect(senha.type).toBe("password");
    expect(botao.getAttribute("aria-label")).toBe("Mostrar senha");
    expect(botao.getAttribute("aria-pressed")).toBe("false");

    clicar(botao);
    expect(senha.type).toBe("text");
    expect(senha.value).toBe("segredo-123");
    expect(botao.getAttribute("aria-label")).toBe("Ocultar senha");
    expect(botao.getAttribute("aria-pressed")).toBe("true");
    expect(onEntrar).not.toHaveBeenCalled();

    clicar(botao);
    expect(senha.type).toBe("password");
    expect(senha.value).toBe("segredo-123");
    expect(onEntrar).not.toHaveBeenCalled();
    expect(alerta()).toBeNull();
  });

  it("com a senha visível, o envio usa o mesmo valor", () => {
    const { onEntrar, codigo, senha, entrar, alternar } = montar();
    digitar(codigo, "VEN-0001");
    digitar(senha, "abc");
    clicar(alternar());
    clicar(entrar);
    expect(onEntrar).toHaveBeenCalledWith("VEN-0001", "abc");
  });
});
