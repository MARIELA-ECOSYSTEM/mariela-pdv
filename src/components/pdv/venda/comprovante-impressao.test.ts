/**
 * G.4 — impressão do comprovante (jsdom + react-dom/client + act, sem backend).
 * `window.print()` é sempre falso: nenhuma impressora nem diálogo real.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { criarControleVenda } from "@/features/venda/controle-venda";
import { montarModeloComprovante } from "@/lib/comprovante";
import {
  ALTURA_MINIMA_CUPOM_MM,
  ATRIBUTO_IMPRESSAO,
  ID_ESTILO_PAGINA,
  MENSAGEM_FALHA_IMPRESSAO,
  alturaCupomMm,
  imprimirComprovante,
  limparPagina,
  prepararPagina,
  regraPagina,
} from "@/lib/impressao-comprovante";
import type { PdvVendaCriada, PdvVendaPayload, PdvVendaTentativa } from "@/types/venda";
import { ComprovanteCupom } from "./ComprovanteCupom";
import { VendaDialog } from "./VendaDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  document.body.innerHTML = "";
  limparPagina();
  vi.restoreAllMocks();
});

function renderizar(elemento: ReturnType<typeof createElement>) {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    act(() => {
      root = createRoot(container!);
    });
  }
  act(() => root!.render(elemento));
}

const sel = (nome: string, base: ParentNode = document) =>
  base.querySelector(`[data-comprovante="${nome}"]`);
const texto = (nome: string, base: ParentNode = document) =>
  sel(nome, base)?.textContent?.replace(/\s+/g, " ").trim() ?? null;
const clicar = (el: Element | null) => {
  expect(el).not.toBeNull();
  act(() => (el as HTMLElement).click());
};
const corpo = () => document.body.textContent?.replace(/\s+/g, " ") ?? "";
const copia = () => sel("impressao") as HTMLElement | null;
const estiloPagina = () => document.getElementById(ID_ESTILO_PAGINA)?.textContent ?? null;
const atributoHtml = () => document.documentElement.getAttribute(ATRIBUTO_IMPRESSAO);

function venda(extra: Partial<PdvVendaCriada> = {}): PdvVendaCriada {
  return {
    id: "v1",
    codigo: "VENDA-2026-12-05-0010",
    numero: "000010",
    dataVenda: "2026-12-05T15:00:00.000Z",
    status: "concluida",
    clienteId: null,
    clienteNome: "Consumidor final",
    vendedorNome: "Vendedora Teste",
    itens: [
      {
        nome: "Vestido Midi",
        cor: "Lilás",
        tamanho: "M",
        quantidade: 1,
        precoOriginal: 100,
        precoPraticado: 100,
        emPromocao: false,
        descontoItem: 0,
        subtotal: 100,
      },
    ],
    valorBruto: 100,
    descontoPromocional: 0,
    descontoVenda: 0,
    descontoTotal: 0,
    valorFinal: 100,
    valorPago: 100,
    valorPendente: 0,
    pagamentos: [{ forma: "PIX", valor: 100, parcelas: 1 }],
    parcelas: [],
    ...extra,
  };
}

function tentativa(extra: Partial<PdvVendaTentativa> = {}): PdvVendaTentativa {
  return {
    idempotencyKey: "chave-1",
    estado: "concluida",
    vendaId: "v1",
    codigo: "VENDA-2026-12-05-0010",
    valorFinal: 100,
    vendaConfirmada: venda(),
    ...extra,
  };
}

function abrirComprovante(t: PdvVendaTentativa = tentativa()) {
  const cb = {
    onVoltarAoCarrinho: vi.fn(),
    onNovaVenda: vi.fn(),
    onTentarNovamente: vi.fn(),
    onRepetirOriginal: vi.fn(),
    onRegistrarTelaComoNova: vi.fn(),
  };
  renderizar(createElement(VendaDialog, { tentativa: t, ...cb }));
  clicar(sel("abrir"));
  return cb;
}

function espiarImpressao(impl: () => void = () => {}) {
  // jsdom não implementa window.print; aqui ele é sempre falso.
  if (!("print" in window)) Object.assign(window, { print: () => {} });
  return vi.spyOn(window, "print").mockImplementation(impl);
}

describe("regras de página", () => {
  it("A4: página A4 sem margens do navegador (sem cabeçalho/rodapé dele)", () => {
    expect(regraPagina("a4")).toBe("@page { size: A4 portrait; margin: 0; }");
  });

  it("cupom: 80 mm de largura e altura suficiente para todo o conteúdo", () => {
    expect(regraPagina("cupom", 0)).toBe(
      `@page { size: 80mm ${ALTURA_MINIMA_CUPOM_MM}mm; margin: 0; }`,
    );
    // 3000 px ≈ 793,75 mm de conteúdo → uma única página contínua maior que isso.
    expect(alturaCupomMm(3000)).toBeGreaterThan(793);
    expect(regraPagina("cupom", 3000)).toContain(`80mm ${alturaCupomMm(3000)}mm`);
    expect(alturaCupomMm(Number.NaN)).toBe(ALTURA_MINIMA_CUPOM_MM);
  });

  it("preparar é idempotente e limpar desfaz tudo", () => {
    prepararPagina("a4", null);
    prepararPagina("cupom", null);
    expect(document.querySelectorAll(`#${ID_ESTILO_PAGINA}`)).toHaveLength(1);
    expect(atributoHtml()).toBe("cupom");
    expect(estiloPagina()).toContain("80mm");
    limparPagina();
    expect(atributoHtml()).toBeNull();
    expect(estiloPagina()).toBeNull();
  });

  it("imprimirComprovante: chama print; falha vira mensagem (sem exceção)", () => {
    const ok = { print: vi.fn() };
    expect(imprimirComprovante("a4", null, ok)).toEqual({ ok: true });
    expect(ok.print).toHaveBeenCalledTimes(1);

    const falha = {
      print: vi.fn(() => {
        throw new Error("sem impressora");
      }),
    };
    expect(imprimirComprovante("cupom", null, falha)).toEqual({
      ok: false,
      mensagem: MENSAGEM_FALHA_IMPRESSAO,
    });
  });
});

describe("formato e impressão na janela do comprovante", () => {
  it("padrão A4: pré-visualização, cópia de impressão e @page em A4", () => {
    abrirComprovante();
    expect(sel("formato-a4")?.getAttribute("aria-pressed")).toBe("true");
    expect(sel("previa")?.getAttribute("data-formato")).toBe("a4");
    expect(copia()?.getAttribute("data-formato")).toBe("a4");
    expect(atributoHtml()).toBe("a4");
    expect(estiloPagina()).toContain("size: A4");
  });

  it("seleção de 80 mm: muda só a apresentação (mesmos dados)", () => {
    abrirComprovante();
    const totalA4 = texto("total", copia()!);

    clicar(sel("formato-cupom"));
    expect(sel("formato-cupom")?.getAttribute("aria-pressed")).toBe("true");
    expect(sel("formato-a4")?.getAttribute("aria-pressed")).toBe("false");
    expect(sel("previa")?.getAttribute("data-formato")).toBe("cupom");
    expect(copia()?.getAttribute("data-formato")).toBe("cupom");
    expect(copia()?.querySelector('[data-formato="cupom"]')).not.toBeNull();
    expect(atributoHtml()).toBe("cupom");
    expect(estiloPagina()).toContain("size: 80mm");
    expect(texto("total", copia()!)).toMatch(/R\$\s*100,00/);
    expect(totalA4).toMatch(/R\$\s*100,00/);

    clicar(sel("formato-a4"));
    expect(atributoHtml()).toBe("a4");
    expect(estiloPagina()).toContain("size: A4");
  });

  it("'Imprimir / PDF' chama window.print() com a página preparada no formato escolhido", () => {
    const vistoNaImpressao: (string | null)[] = [];
    const print = espiarImpressao(() => {
      vistoNaImpressao.push(atributoHtml(), estiloPagina());
    });
    abrirComprovante();
    clicar(sel("formato-cupom"));
    clicar(sel("acao-imprimir"));

    expect(print).toHaveBeenCalledTimes(1);
    expect(vistoNaImpressao[0]).toBe("cupom");
    expect(vistoNaImpressao[1]).toContain("80mm");
  });

  it("isolamento: a cópia impressa fica direto no <body>, sem botões nem barra de ações", () => {
    abrirComprovante();
    const c = copia()!;
    expect(c.parentElement).toBe(document.body);
    expect(c.classList.contains("comprovante-impressao")).toBe(true);
    expect(c.querySelector("button")).toBeNull();
    expect(sel("acoes", c)).toBeNull();
    expect(sel("documento", c)).not.toBeNull();
    // A janela do comprovante (com a barra de ações) NÃO está dentro da cópia.
    expect(c.contains(sel("dialogo"))).toBe(false);
  });

  it("isolamento: CSS de impressão esconde tudo que não é o comprovante", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8").replace(/\s+/g, " ");
    expect(css).toContain("@media print");
    expect(css).toContain(
      "html[data-comprovante-impressao] body > *:not(.comprovante-impressao) { display: none !important; }",
    );
    expect(css).toContain("background: #fff !important;");
    expect(css).toContain("overflow: visible !important;");
    expect(css).toContain("break-inside: avoid;");
    // Fora da impressão, a cópia nunca aparece na tela.
    expect(css).toMatch(/\.comprovante-impressao \{[^}]*left: -10000px;[^}]*visibility: hidden;/);
  });

  it("cancelar o diálogo de impressão volta ao comprovante (e dá para imprimir de novo)", () => {
    const print = espiarImpressao(); // retorna sem imprimir = usuário cancelou
    const cb = abrirComprovante();
    clicar(sel("acao-imprimir"));

    expect(sel("dialogo")).not.toBeNull();
    expect(sel("erro-impressao")).toBeNull();
    expect(corpo()).toContain("Venda concluída");

    clicar(sel("acao-imprimir"));
    expect(print).toHaveBeenCalledTimes(2);
    expect(cb.onNovaVenda).not.toHaveBeenCalled();
    expect(cb.onTentarNovamente).not.toHaveBeenCalled();
  });

  it("falha na impressão: aviso no comprovante, venda continua concluída", () => {
    espiarImpressao(() => {
      throw new Error("indisponível");
    });
    const cb = abrirComprovante();
    clicar(sel("acao-imprimir"));

    expect(texto("erro-impressao")).toContain("A venda continua registrada");
    expect(sel("dialogo")).not.toBeNull();
    expect(corpo()).toContain("Venda concluída");
    expect(cb.onNovaVenda).not.toHaveBeenCalled();
    expect(cb.onVoltarAoCarrinho).not.toHaveBeenCalled();
  });

  it("fechar o comprovante desfaz a preparação de impressão", () => {
    abrirComprovante();
    expect(copia()).not.toBeNull();
    clicar(sel("acao-fechar"));
    expect(copia()).toBeNull();
    expect(atributoHtml()).toBeNull();
    expect(estiloPagina()).toBeNull();
    expect(corpo()).toContain("Venda concluída");
  });
});

describe("conteúdo completo na cópia impressa", () => {
  function cupom(v: PdvVendaCriada, cliente?: Parameters<typeof montarModeloComprovante>[1]) {
    const modelo = montarModeloComprovante(v, cliente)!;
    renderizar(createElement(ComprovanteCupom, { modelo, moldura: false }));
    return container!;
  }

  it("A4 impresso: venda comum completa (cabeçalho, venda, cliente, item, total, rodapé)", () => {
    abrirComprovante();
    const c = copia()!;
    expect(texto("marca", c)).toBe("MARIELA");
    expect(texto("codigo", c)).toBe("VENDA-2026-12-05-0010");
    expect(texto("numero", c)).toBe("Nº 000010");
    expect(texto("data", c)).toContain("05/12/2026");
    expect(texto("cliente", c)).toBe("Consumidor final");
    expect(texto("vendedora", c)).toBe("Vendedora Teste");
    expect(texto("itens", c)).toContain("Vestido Midi");
    expect(texto("total", c)).toMatch(/R\$\s*100,00/);
    expect(c.textContent).toContain("Obrigada pela preferência!");
    expect(c.textContent).toContain("não é documento fiscal");
  });

  it("cupom: venda comum completa", () => {
    const c = cupom(venda({ clienteId: "c1", clienteNome: "Ana Souza" }), {
      id: "c1",
      codigo: "CLI-0001",
      nome: "Ana Souza",
      telefone: "(83) 99999-1234",
    });
    expect(texto("marca", c)).toBe("MARIELA");
    expect(c.textContent).toContain("Moda Feminina");
    expect(texto("codigo", c)).toContain("VENDA-2026-12-05-0010");
    expect(texto("numero", c)).toContain("000010");
    expect(texto("data", c)).toContain("05/12/2026");
    expect(texto("cliente", c)).toContain("Ana Souza");
    expect(texto("cliente-detalhe", c)).toBe("CLI-0001 · (83) 99999-1234");
    expect(texto("vendedora", c)).toContain("Vendedora Teste");
    expect(texto("itens", c)).toContain("Vestido Midi");
    expect(texto("itens", c)).toContain("Lilás · M");
    expect(texto("total", c)).toMatch(/TOTAL\s*R\$\s*100,00/);
    expect(texto("situacao", c)).toContain("Quitada");
    expect(c.textContent).toContain("Obrigada pela preferência!");
  });

  it("cupom: consumidor final", () => {
    const c = cupom(venda());
    expect(texto("cliente", c)).toContain("Consumidor final");
    expect(sel("cliente-detalhe", c)).toBeNull();
  });

  it("cupom: descontos e pagamento dividido como registrados", () => {
    const c = cupom(
      venda({
        itens: [
          {
            nome: "Blusa",
            cor: "Off White",
            tamanho: "P",
            quantidade: 2,
            precoOriginal: 120,
            precoPraticado: 100,
            emPromocao: true,
            descontoItem: 10,
            subtotal: 190,
          },
        ],
        valorBruto: 240,
        descontoPromocional: 40,
        descontoVenda: 19,
        descontoTotal: 69,
        valorFinal: 171,
        valorPago: 171,
        pagamentos: [
          { forma: "DINHEIRO", valor: 71, parcelas: 1 },
          { forma: "CARTAO_DE_CREDITO", valor: 100, parcelas: 3 },
        ],
      }),
    );
    const itens = texto("itens", c)!;
    expect(itens).toMatch(/2 x R\$\s*120,00 R\$\s*100,00/);
    expect(c.querySelector("[data-comprovante='itens'] .line-through")).not.toBeNull();
    expect(itens).toMatch(/Desconto\s*− R\$\s*10,00/);
    expect(itens).toMatch(/R\$\s*190,00/);
    expect(texto("subtotal", c)).toMatch(/R\$\s*240,00/);
    expect(texto("desconto-promocional", c)).toMatch(/− R\$\s*40,00/);
    expect(texto("desconto-venda", c)).toMatch(/− R\$\s*19,00/);
    expect(texto("desconto-total", c)).toMatch(/− R\$\s*69,00/);
    expect(texto("total", c)).toMatch(/R\$\s*171,00/);
    const pagamentos = Array.from(c.querySelectorAll("[data-comprovante='pagamento']")).map((e) =>
      e.textContent?.replace(/\s+/g, " "),
    );
    expect(pagamentos[0]).toMatch(/Dinheiro\s*R\$\s*71,00/);
    expect(pagamentos[1]).toMatch(/Cartão de crédito · 3x\s*R\$\s*100,00/);
    expect(texto("valor-pago", c)).toMatch(/R\$\s*171,00/);
  });

  it("cupom: Fiado com valor pago, saldo pendente e todas as parcelas", () => {
    const c = cupom(
      venda({
        clienteId: "c1",
        clienteNome: "Ana Souza",
        valorPago: 40,
        valorPendente: 60,
        pagamentos: [{ forma: "PIX", valor: 40, parcelas: 1 }],
        parcelas: [
          { numero: 1, total: 3, valor: 20, vencimento: "2027-01-04T15:00:00.000Z" },
          { numero: 2, total: 3, valor: 20, vencimento: "2027-02-03T15:00:00.000Z" },
          { numero: 3, total: 3, valor: 20, vencimento: "2027-03-05T15:00:00.000Z" },
        ],
      }),
    );
    expect(texto("situacao", c)).toContain("Pagamento parcial");
    expect(texto("valor-pago", c)).toMatch(/R\$\s*40,00/);
    expect(texto("saldo-pendente", c)).toMatch(/R\$\s*60,00/);
    const parcelas = texto("parcelas", c)!;
    for (const p of ["1/3", "2/3", "3/3", "04/01/2027", "03/02/2027", "05/03/2027"]) {
      expect(parcelas).toContain(p);
    }
    expect(c.querySelectorAll("[data-comprovante='parcelas'] .comprovante-bloco")).toHaveLength(3);
  });

  it("cupom: 100% Fiado, nenhum pagamento no ato", () => {
    const c = cupom(
      venda({
        clienteId: "c1",
        clienteNome: "Ana Souza",
        valorPago: 0,
        valorPendente: 100,
        pagamentos: [],
        parcelas: [{ numero: 1, total: 1, valor: 100, vencimento: "2027-01-04T15:00:00.000Z" }],
      }),
    );
    expect(texto("situacao", c)).toContain("A receber");
    expect(texto("pagamentos", c)).toContain("Nenhum pagamento no ato.");
    expect(texto("saldo-pendente", c)).toMatch(/R\$\s*100,00/);
  });
});

describe("integridade da venda ao imprimir", () => {
  it("trocar formato e imprimir não chama a finalização nem altera a venda confirmada", async () => {
    const print = espiarImpressao();
    const enviar = vi.fn().mockResolvedValue(venda());
    let n = 0;
    const controle = criarControleVenda({ enviar, gerarChave: () => `chave-${++n}` });
    await controle.finalizar(
      { itens: [], pagamentos: [{ forma: "PIX", valor: 100 }] } as unknown as PdvVendaPayload,
      {
        itens: [],
        total: 100,
      },
    );
    const t = controle.tentativa!;
    const antes = structuredClone(t);

    abrirComprovante(t);
    clicar(sel("formato-cupom"));
    clicar(sel("acao-imprimir"));
    clicar(sel("formato-a4"));
    clicar(sel("acao-imprimir"));
    clicar(sel("acao-fechar"));

    expect(print).toHaveBeenCalledTimes(2);
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(controle.tentativa).toBe(t);
    expect(controle.tentativa).toEqual(antes);
    expect(controle.tentativa?.estado).toBe("concluida");
  });
});
