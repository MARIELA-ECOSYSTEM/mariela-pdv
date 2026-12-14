/**
 * Fase 7 — imagens do PDV com a galeria por variante (o backend já entrega `imagem` = capa do produto e
 * `variantes[].foto` = principal da galeria de cada cor). SIMULADO (jsdom, sem backend), mesmo harness de
 * `correcoes-f1.test.ts`: componentes REAIS com react-dom/client + act.
 */
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProdutoImagem } from "@/components/pdv/ProdutoImagem";
import { ProdutoDialog } from "@/components/pdv/produto/ProdutoDialog";
import { imagemParaExibir } from "@/lib/imagem-produto";
import type { PdvItemCarrinho } from "@/types/carrinho";
import type { PdvProduto } from "@/types/produto";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;
function render(el: ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    root = createRoot(container!);
    root.render(el);
  });
}
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = "";
  root = undefined;
});
const imagens = () => [...document.querySelectorAll("img")];
const reservas = () => document.querySelectorAll("[data-testid='produto-imagem-reserva']").length;
const botao = (texto: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(texto));

const PRODUTO: PdvProduto = {
  id: "p1",
  nome: "Vestido Midi",
  codigo: "PROD-0001",
  preco: 199.9,
  imagemUrl: "https://media.exemplo.test/products/p1/capa.jpg",
  disponivel: true,
  variantes: [
    {
      id: "v-preto",
      cor: "Preto",
      foto: "https://media.exemplo.test/products/p1/preto.jpg",
      quantidade: 2,
      disponivel: true,
      tamanhos: [{ id: "t-p", tamanho: "P", quantidade: 2, disponivel: true }],
    },
    {
      id: "v-vinho",
      cor: "Vinho",
      foto: "https://media.exemplo.test/products/p1/vinho.jpg",
      quantidade: 3,
      disponivel: true,
      tamanhos: [{ id: "t-m", tamanho: "M", quantidade: 3, disponivel: true }],
    },
    {
      id: "v-bege",
      cor: "Bege",
      foto: null,
      quantidade: 1,
      disponivel: true,
      tamanhos: [{ id: "t-g", tamanho: "G", quantidade: 1, disponivel: true }],
    },
  ],
};

describe("imagemParaExibir", () => {
  it("cor escolhida com foto → a foto da cor; cor sem foto ou nenhuma cor → a capa; sem nada → null", () => {
    expect(imagemParaExibir(PRODUTO, PRODUTO.variantes[1])).toBe(PRODUTO.variantes[1]!.foto);
    expect(imagemParaExibir(PRODUTO, PRODUTO.variantes[2])).toBe(PRODUTO.imagemUrl);
    expect(imagemParaExibir(PRODUTO, undefined)).toBe(PRODUTO.imagemUrl);
    expect(imagemParaExibir({ imagemUrl: null }, { foto: null })).toBeNull();
  });
});

describe("ProdutoImagem", () => {
  it("produto com imagem: mostra a imagem (lazy, com o nome como texto alternativo)", () => {
    render(
      createElement(ProdutoImagem, {
        produto: { nome: "Vestido", imagemUrl: "https://x.test/a.jpg" },
      }),
    );
    expect(imagens()).toHaveLength(1);
    expect(imagens()[0]!.getAttribute("src")).toBe("https://x.test/a.jpg");
    expect(imagens()[0]!.getAttribute("alt")).toBe("Vestido");
    expect(imagens()[0]!.getAttribute("loading")).toBe("lazy");
    expect(reservas()).toBe(0);
  });

  it("produto sem imagem: bloco de marca com a inicial, nenhuma imagem", () => {
    render(createElement(ProdutoImagem, { produto: { nome: "vestido", imagemUrl: null } }));
    expect(imagens()).toHaveLength(0);
    expect(reservas()).toBe(1);
    expect(document.body.textContent).toContain("V");
  });

  it("imagem indisponível (erro ao carregar): troca pelo bloco de marca, sem ícone quebrado", () => {
    render(
      createElement(ProdutoImagem, {
        produto: { nome: "Vestido", imagemUrl: "https://x.test/sumiu.jpg" },
      }),
    );
    act(() => {
      imagens()[0]!.dispatchEvent(new Event("error"));
    });
    expect(imagens()).toHaveLength(0);
    expect(reservas()).toBe(1);
  });
});

describe("ProdutoDialog — foto por cor (Fase 7)", () => {
  function abrir(onAdicionar = vi.fn<(item: PdvItemCarrinho) => void>()) {
    render(
      createElement(ProdutoDialog, {
        produto: PRODUTO,
        aberto: true,
        onFechar: () => undefined,
        onAdicionar,
      }),
    );
    return onAdicionar;
  }
  const srcDoDialogo = () => imagens().map((i) => i.getAttribute("src"));

  it("variantes com imagens diferentes: escolher a cor troca a foto exibida; cor sem foto mostra a capa", () => {
    abrir();
    act(() => botao("Vinho")!.click());
    expect(srcDoDialogo()).toEqual([PRODUTO.variantes[1]!.foto]);
    act(() => botao("Preto")!.click());
    expect(srcDoDialogo()).toEqual([PRODUTO.variantes[0]!.foto]);
    act(() => botao("Bege")!.click());
    expect(srcDoDialogo()).toEqual([PRODUTO.imagemUrl]);
  });

  it("o item adicionado ao carrinho leva a foto da cor vendida (regressão do fluxo de venda: ids e preço intactos)", () => {
    const onAdicionar = abrir();
    act(() => botao("Vinho")!.click());
    act(() => botao("M")!.click());
    act(() => botao("Adicionar")!.click());
    expect(onAdicionar).toHaveBeenCalledTimes(1);
    expect(onAdicionar.mock.calls[0]![0]).toMatchObject({
      produtoId: "p1",
      varianteId: "v-vinho",
      tamanhoId: "t-m",
      cor: "Vinho",
      precoUnitario: 199.9,
      imagemUrl: PRODUTO.variantes[1]!.foto,
    });
  });
});
