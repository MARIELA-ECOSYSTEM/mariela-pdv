/**
 * SIMULADO (jsdom, sem backend): o ClienteDialog REAL (busca + cadastro do Item 3) renderizado com react-dom/client
 * + act, passando pelo adaptador de API REAL (`clientesApi` → `pdvRequest`) com um `fetch` falso. Nenhuma chamada real.
 *
 * Cobre: entrada no cadastro a partir da busca (com pré-preenchimento), validação local sem envio, sucesso com
 * seleção automática e fechamento, envio único (duplo clique), telefone duplicado (409) com volta à busca filtrada,
 * erro genérico, "Voltar à busca" e a busca/seleção de sempre (regressão) — e a associação à venda pelo `clienteId`.
 */
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdvTokenStorage } from "@/lib/pdv-token-storage";
import { _resetRefreshState } from "@/services/api/client";
import type { PdvCliente } from "@/types/cliente";
import { ClienteDialog } from "./ClienteDialog";
import { ClienteResumo } from "./ClienteResumo";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ANA: PdvCliente = {
  id: "cli-ana",
  codigo: "CLI-0001",
  nome: "Ana Souza",
  foto: null,
  telefone: "(83) 99999-0000",
};
const NOVA: PdvCliente = {
  id: "cli-nova",
  codigo: "CLI-0042",
  nome: "Maria Clara",
  foto: null,
  telefone: "(83) 98765-4321",
};

interface Chamada {
  metodo: string;
  url: string;
  corpo: unknown;
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let chamadas: Chamada[] = [];
/** Resposta do próximo POST /pdv/clientes. */
let respostaPost: () => Promise<Response>;
/** Clientes devolvidos pela busca (filtrados pelo termo, como o backend). */
let base: PdvCliente[] = [];

function json(status: number, corpo: unknown) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  localStorage.clear();
  _resetRefreshState();
  PdvTokenStorage.setTokens("access", "refresh");
  chamadas = [];
  base = [ANA];
  respostaPost = async () => json(201, { data: NOVA });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const metodo = init?.method ?? "GET";
      chamadas.push({ metodo, url, corpo: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (metodo === "POST") return respostaPost();
      const termo = new URL(url).searchParams.get("busca")?.toLowerCase() ?? "";
      const digitos = termo.replace(/\D/g, "");
      const data = base.filter(
        (c) =>
          !termo ||
          c.nome.toLowerCase().includes(termo) ||
          (digitos.length > 0 && (c.telefone ?? "").replace(/\D/g, "").includes(digitos)),
      );
      return json(200, { data, meta: { total: data.length } });
    }),
  );
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = "";
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Tela mínima igual à rota do PDV: o cliente escolhido no diálogo vira `clienteId` do payload da venda. */
function Tela({ onFechar }: { onFechar: () => void }) {
  const [aberto, setAberto] = useState(true);
  const [cliente, setCliente] = useState<PdvCliente | null>(null);
  const payload = { ...(cliente ? { clienteId: cliente.id } : {}), itens: [] };
  return createElement(
    "div",
    null,
    createElement(ClienteResumo, { cliente, onAbrirCliente: () => setAberto(true) }),
    createElement("pre", { "data-testid": "payload" }, JSON.stringify(payload)),
    createElement(ClienteDialog, {
      aberto,
      onFechar: () => {
        setAberto(false);
        onFechar();
      },
      onSelecionar: setCliente,
    }),
  );
}

async function montar() {
  const onFechar = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container!);
    root.render(createElement(Tela, { onFechar }));
  });
  await esperar(() => texto().includes("Ana Souza"));
  return { onFechar };
}

const texto = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
const botao = (nome: string | RegExp) =>
  [...document.querySelectorAll("button")].find((b) =>
    typeof nome === "string" ? b.textContent?.trim() === nome : nome.test(b.textContent ?? ""),
  ) as HTMLButtonElement | undefined;
const campo = (id: string) => document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
const payloadDaVenda = () =>
  JSON.parse(document.querySelector('[data-testid="payload"]')!.textContent!) as {
    clienteId?: string;
  };
const posts = () => chamadas.filter((c) => c.metodo === "POST");

function digitar(el: HTMLInputElement | HTMLTextAreaElement, valor: string) {
  const prototipo =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototipo, "value")!.set!;
  act(() => {
    setter.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function clicar(el: HTMLElement | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    el!.click();
  });
}

async function esperar(condicao: () => boolean, ms = 3000) {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > ms) throw new Error(`condição não atingida. Tela: ${texto()}`);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
}

async function abrirCadastroComBusca(termo: string) {
  digitar(campo("cliente-busca") as HTMLInputElement, termo);
  await esperar(() => chamadas.some((c) => c.url.includes(`busca=${encodeURIComponent(termo)}`)));
  await clicar(botao(/Cadastrar novo cliente/));
  await esperar(() => !!document.getElementById("cliente-nome"));
}

describe("ClienteDialog — cadastro de cliente pelo PDV (Item 3)", () => {
  it("busca e seleção de sempre continuam funcionando (regressão) e viram o clienteId da venda", async () => {
    const { onFechar } = await montar();
    expect(payloadDaVenda().clienteId).toBeUndefined();
    await clicar(botao(/Ana Souza/));
    expect(onFechar).toHaveBeenCalledTimes(1);
    expect(payloadDaVenda().clienteId).toBe(ANA.id);
    expect(texto()).toContain("WhatsApp: (83) 99999-0000");
    expect(posts()).toHaveLength(0);
  });

  it("“Cadastrar novo cliente” abre o formulário pré-preenchido com o termo (nome ou telefone)", async () => {
    await montar();
    await abrirCadastroComBusca("Maria Clara");
    expect(texto()).toContain("Cadastrar cliente");
    expect(campo("cliente-nome").value).toBe("Maria Clara");
    expect(campo("cliente-telefone").value).toBe("");
    expect(document.getElementById("cliente-dataNascimento")).toBeTruthy();
    expect(document.getElementById("cliente-observacao")).toBeTruthy();
    // Só os campos aprovados: nada de foto, endereço ou Instagram.
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(texto()).not.toMatch(/endereço|cidade|instagram|foto/i);

    await clicar(botao("Voltar à busca"));
    await esperar(() => !!document.getElementById("cliente-busca"));
    await clicar(botao(/Cadastrar novo cliente/));
    await esperar(() => !!document.getElementById("cliente-nome"));
    expect(campo("cliente-nome").value).toBe("");

    await clicar(botao("Voltar à busca"));
    await esperar(() => !!document.getElementById("cliente-busca"));
    digitar(campo("cliente-busca") as HTMLInputElement, "(83) 98765-4321");
    await clicar(botao(/Cadastrar novo cliente/));
    await esperar(() => !!document.getElementById("cliente-telefone"));
    expect(campo("cliente-telefone").value).toBe("(83) 98765-4321");
    expect(campo("cliente-nome").value).toBe("");
  });

  it("validação local: obrigatórios e telefone inválido mostram o erro no campo e NADA é enviado", async () => {
    await montar();
    await abrirCadastroComBusca("x");
    digitar(campo("cliente-nome"), "   ");
    await clicar(botao("Salvar cliente"));
    expect(texto()).toContain("Informe o nome da cliente.");
    expect(texto()).toContain("Informe o telefone (WhatsApp) com DDD.");
    expect(campo("cliente-nome").getAttribute("aria-invalid")).toBe("true");

    digitar(campo("cliente-nome"), "Maria Clara");
    digitar(campo("cliente-telefone"), "9999");
    await clicar(botao("Salvar cliente"));
    expect(texto()).toContain("Informe DDD + número (10 ou 11 dígitos).");
    expect(texto()).not.toContain("Informe o nome da cliente.");
    expect(posts()).toHaveLength(0);
  });

  it("sucesso: um POST com os campos; a cliente criada fica SELECIONADA, o diálogo fecha e a venda leva o clienteId", async () => {
    const { onFechar } = await montar();
    await abrirCadastroComBusca("Maria Clara");
    digitar(campo("cliente-telefone"), "(83) 98765-4321");
    digitar(campo("cliente-dataNascimento"), "1992-08-15");
    digitar(campo("cliente-observacao"), " Prefere tons claros ");
    await clicar(botao("Salvar cliente"));
    await esperar(() => onFechar.mock.calls.length === 1);

    expect(posts()).toEqual([
      {
        metodo: "POST",
        url: "http://backend.test/api/v1/pdv/clientes",
        corpo: {
          nome: "Maria Clara",
          telefone: "(83) 98765-4321",
          dataNascimento: "1992-08-15",
          observacao: "Prefere tons claros",
        },
      },
    ]);
    expect(payloadDaVenda().clienteId).toBe(NOVA.id);
    expect(texto()).toContain("Maria Clara");
    expect(texto()).toContain("WhatsApp: (83) 98765-4321");
    expect(document.getElementById("cliente-nome")).toBeNull();
  });

  it("envio único: duplo clique durante o carregamento gera UM POST; o botão fica desabilitado", async () => {
    let liberar!: () => void;
    respostaPost = () =>
      new Promise<Response>((resolve) => {
        liberar = () => resolve(json(201, { data: NOVA }));
      });
    const { onFechar } = await montar();
    await abrirCadastroComBusca("Maria Clara");
    digitar(campo("cliente-telefone"), "83987654321");
    const salvar = botao("Salvar cliente")!;
    await clicar(salvar);
    await clicar(botao(/Salvando/) ?? salvar);
    await act(async () => {
      (
        document.querySelector('form[aria-label="Cadastrar cliente"]') as HTMLFormElement
      ).requestSubmit();
    });
    expect(posts()).toHaveLength(1);
    expect(botao(/Salvando/)?.disabled).toBe(true);
    await act(async () => liberar());
    await esperar(() => onFechar.mock.calls.length === 1);
    expect(posts()).toHaveLength(1);
    expect(payloadDaVenda().clienteId).toBe(NOVA.id);
  });

  it("telefone duplicado (409): mensagem do backend, nenhum cliente selecionado; o atalho volta à busca filtrada pelo telefone e permite selecionar a existente", async () => {
    respostaPost = async () =>
      json(409, {
        statusCode: 409,
        code: "CONFLICT",
        message: "Já existe um cliente cadastrado com este telefone.",
        errors: [],
      });
    const { onFechar } = await montar();
    await abrirCadastroComBusca("Ana Nova");
    digitar(campo("cliente-telefone"), "(83) 99999-0000");
    await clicar(botao("Salvar cliente"));
    await esperar(() => texto().includes("Já existe um cliente cadastrado com este telefone."));
    expect(onFechar).not.toHaveBeenCalled();
    expect(payloadDaVenda().clienteId).toBeUndefined();
    // O que foi digitado continua no formulário.
    expect(campo("cliente-nome").value).toBe("Ana Nova");

    await clicar(botao(/Buscar cliente com este telefone/));
    await esperar(() => !!document.getElementById("cliente-busca"));
    expect(campo("cliente-busca").value).toBe("(83) 99999-0000");
    await esperar(() =>
      chamadas.some(
        (c) =>
          c.metodo === "GET" && c.url.endsWith(`busca=${encodeURIComponent("(83) 99999-0000")}`),
      ),
    );
    await esperar(() => !!botao(/Ana Souza/));
    await clicar(botao(/Ana Souza/));
    expect(payloadDaVenda().clienteId).toBe(ANA.id);
    expect(posts()).toHaveLength(1);
  });

  it("erro de conexão: mensagem clara, formulário mantido, nada selecionado; nova tentativa funciona", async () => {
    respostaPost = async () => {
      throw new TypeError("Failed to fetch");
    };
    const { onFechar } = await montar();
    await abrirCadastroComBusca("Maria Clara");
    digitar(campo("cliente-telefone"), "83987654321");
    await clicar(botao("Salvar cliente"));
    await esperar(() =>
      texto().includes("Não foi possível falar com o servidor. Verifique a conexão."),
    );
    expect(onFechar).not.toHaveBeenCalled();
    expect(botao(/Buscar cliente com este telefone/)).toBeUndefined();

    respostaPost = async () => json(201, { data: NOVA });
    await clicar(botao("Salvar cliente"));
    await esperar(() => onFechar.mock.calls.length === 1);
    expect(payloadDaVenda().clienteId).toBe(NOVA.id);
  });

  it("“Continuar sem cliente” fecha sem selecionar (venda sem cliente segue possível)", async () => {
    const { onFechar } = await montar();
    await clicar(botao("Continuar sem cliente"));
    expect(onFechar).toHaveBeenCalledTimes(1);
    expect(payloadDaVenda().clienteId).toBeUndefined();
    expect(texto()).toContain("Consumidor não identificado");
  });
});
