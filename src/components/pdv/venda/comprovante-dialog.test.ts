/**
 * G.3 — interface do comprovante (jsdom + react-dom/client + act, sem backend).
 * O envio é sempre falso: nenhuma requisição real acontece.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { criarControleVenda } from "@/features/venda/controle-venda";
import { montarModeloComprovante } from "@/lib/comprovante";
import type { PdvVendaCriada, PdvVendaPayload, PdvVendaTentativa } from "@/types/venda";
import { ComprovanteDocumento } from "./ComprovanteDocumento";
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

const sel = (nome: string) => document.querySelector(`[data-comprovante="${nome}"]`);
const selTodos = (nome: string) =>
  Array.from(document.querySelectorAll(`[data-comprovante="${nome}"]`));
const texto = (nome: string) => sel(nome)?.textContent?.replace(/\s+/g, " ").trim() ?? null;
const clicar = (el: Element | null) => {
  expect(el).not.toBeNull();
  act(() => (el as HTMLElement).click());
};
const corpo = () => document.body.textContent?.replace(/\s+/g, " ") ?? "";

/** Venda como devolvida pelo backend (valores fictícios). */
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
    pagamentos: [{ forma: "PIX", valor: 100, parcelas: 1, modalidade: null }],
    parcelas: [],
    ...extra,
  };
}

function tentativaConcluida(extra: Partial<PdvVendaTentativa> = {}): PdvVendaTentativa {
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

function montarVendaDialog(tentativa: PdvVendaTentativa | null) {
  const callbacks = {
    onVoltarAoCarrinho: vi.fn(),
    onNovaVenda: vi.fn(),
    onTentarNovamente: vi.fn(),
  };
  renderizar(createElement(VendaDialog, { tentativa, ...callbacks }));
  return callbacks;
}

function documento(v: PdvVendaCriada, cliente?: Parameters<typeof montarModeloComprovante>[1]) {
  const modelo = montarModeloComprovante(v, cliente);
  expect(modelo).not.toBeNull();
  renderizar(createElement(ComprovanteDocumento, { modelo: modelo! }));
}

describe("abrir e fechar o comprovante", () => {
  it("venda concluída: 'Ver comprovante' abre; 'Fechar' volta à venda concluída", () => {
    const cb = montarVendaDialog(tentativaConcluida());

    expect(corpo()).toContain("Venda concluída");
    expect(sel("documento")).toBeNull();

    clicar(sel("abrir"));
    expect(sel("documento")).not.toBeNull();
    expect(texto("codigo")).toBe("VENDA-2026-12-05-0010");

    clicar(sel("acao-fechar"));
    expect(sel("documento")).toBeNull();
    expect(corpo()).toContain("Venda concluída");
    expect(corpo()).toContain("NOVA VENDA");
    // Fechar o comprovante não é "Nova venda" nem qualquer outra ação da venda.
    expect(cb.onNovaVenda).not.toHaveBeenCalled();
    expect(cb.onVoltarAoCarrinho).not.toHaveBeenCalled();
    expect(cb.onTentarNovamente).not.toHaveBeenCalled();
  });

  it("Esc fecha só o comprovante; a venda concluída continua na tela", () => {
    const cb = montarVendaDialog(tentativaConcluida());
    clicar(sel("abrir"));
    const dialogo = sel("dialogo") as HTMLElement;
    act(() => {
      dialogo.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(sel("documento")).toBeNull();
    expect(corpo()).toContain("Venda concluída");
    expect(cb.onNovaVenda).not.toHaveBeenCalled();
  });

  it("G.4: impressão ativa; WhatsApp continua só como estrutura (desabilitado)", () => {
    montarVendaDialog(tentativaConcluida());
    clicar(sel("abrir"));
    expect((sel("acao-imprimir") as HTMLButtonElement).disabled).toBe(false);
    expect((sel("acao-whatsapp") as HTMLButtonElement).disabled).toBe(true);
  });

  it("modelo indisponível: sem botão, aviso discreto e a venda continua concluída", () => {
    montarVendaDialog(tentativaConcluida({ vendaConfirmada: venda({ itens: [] }) }));
    expect(sel("abrir")).toBeNull();
    expect(texto("indisponivel")).toContain("Comprovante indisponível");
    expect(corpo()).toContain("Venda concluída");
    expect(corpo()).toContain("NOVA VENDA");
  });

  it("sem venda confirmada (ex.: estado antigo): comprovante indisponível", () => {
    montarVendaDialog(tentativaConcluida({ vendaConfirmada: undefined }));
    expect(sel("abrir")).toBeNull();
    expect(sel("indisponivel")).not.toBeNull();
  });

  it("estados não concluídos nunca oferecem comprovante", () => {
    for (const estado of ["processando", "erro", "desconhecida", "conflito"] as const) {
      montarVendaDialog(tentativaConcluida({ estado, mensagemErro: "x" }));
      expect(sel("abrir")).toBeNull();
      expect(sel("indisponivel")).toBeNull();
    }
  });

  it("depois de NOVA VENDA, a próxima venda concluída não herda o comprovante aberto", () => {
    montarVendaDialog(tentativaConcluida());
    clicar(sel("abrir"));
    expect(sel("documento")).not.toBeNull();

    montarVendaDialog(null); // NOVA VENDA limpa a tentativa
    expect(sel("documento")).toBeNull();

    montarVendaDialog(
      tentativaConcluida({
        idempotencyKey: "chave-2",
        vendaConfirmada: venda({ id: "v2", codigo: "VENDA-2" }),
      }),
    );
    expect(sel("documento")).toBeNull();
    expect(sel("abrir")).not.toBeNull();
  });
});

describe("conteúdo do comprovante (somente o registrado)", () => {
  it("venda comum: cabeçalho, número, data, vendedora, item e total", () => {
    documento(venda());
    expect(texto("marca")).toBe("MARIELA");
    expect(corpo()).toContain("Moda Feminina");
    expect(texto("codigo")).toBe("VENDA-2026-12-05-0010");
    expect(texto("numero")).toBe("Nº 000010");
    expect(texto("data")).toContain("05/12/2026");
    expect(texto("vendedora")).toBe("Vendedora Teste");
    const itens = texto("itens")!;
    expect(itens).toContain("Vestido Midi");
    expect(itens).toContain("Lilás · M");
    expect(texto("subtotal")).toMatch(/Subtotal\s*R\$\s*100,00/);
    expect(texto("total")).toMatch(/Total da venda\s*R\$\s*100,00/);
    expect(texto("situacao")).toBe("Quitada");
    expect(sel("saldo-pendente")).toBeNull();
    expect(sel("parcelas")).toBeNull();
  });

  it("consumidor final: sem dados de contato", () => {
    documento(venda(), { id: "c9", nome: "Outra", telefone: "(83) 90000-0000" });
    expect(texto("cliente")).toBe("Consumidor final");
    expect(sel("cliente-detalhe")).toBeNull();
    expect(corpo()).not.toContain("90000-0000");
  });

  it("cliente identificado: nome, código e telefone da mesma cliente", () => {
    documento(venda({ clienteId: "c1", clienteNome: "Ana Souza" }), {
      id: "c1",
      codigo: "CLI-0001",
      nome: "Ana Souza",
      telefone: "(83) 99999-1234",
    });
    expect(texto("cliente")).toBe("Ana Souza");
    expect(texto("cliente-detalhe")).toBe("CLI-0001 · (83) 99999-1234");
  });

  it("descontos: preço original riscado, desconto do item e da venda como registrados", () => {
    documento(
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
      }),
    );
    const itens = texto("itens")!;
    expect(itens).toMatch(/R\$\s*120,00/);
    expect(itens).toMatch(/− R\$\s*10,00/);
    expect(itens).toMatch(/R\$\s*190,00/);
    expect(document.querySelector("[data-comprovante='itens'] .line-through")).not.toBeNull();
    expect(texto("subtotal")).toMatch(/R\$\s*240,00/);
    expect(texto("desconto-promocional")).toMatch(/− R\$\s*40,00/);
    expect(texto("desconto-venda")).toMatch(/− R\$\s*19,00/);
    expect(texto("desconto-total")).toMatch(/− R\$\s*69,00/);
    expect(texto("total")).toMatch(/R\$\s*171,00/);
  });

  it("integridade: exibe o total registrado mesmo que a soma dos itens não bata", () => {
    documento(venda({ valorFinal: 87.65, valorPago: 87.65 }));
    expect(texto("total")).toMatch(/R\$\s*87,65/);
  });

  it("pagamento dividido: cada forma com seu valor e parcelas no rótulo", () => {
    documento(
      venda({
        pagamentos: [
          { forma: "Dinheiro", valor: 40, parcelas: 1, modalidade: null },
          { forma: "Cartão de Crédito", valor: 60, parcelas: 3, modalidade: "credito" },
        ],
      }),
    );
    const linhas = selTodos("pagamento").map((e) => e.textContent?.replace(/\s+/g, " "));
    expect(linhas).toHaveLength(2);
    expect(linhas[0]).toMatch(/Dinheiro\s*R\$\s*40,00/);
    expect(linhas[1]).toMatch(/Cartão de Crédito · 3x\s*R\$\s*60,00/);
    expect(texto("valor-pago")).toMatch(/R\$\s*100,00/);
  });

  it("Fiado parcial: valor pago, saldo pendente e parcelas com vencimento", () => {
    documento(
      venda({
        clienteId: "c1",
        clienteNome: "Ana Souza",
        valorPago: 40,
        valorPendente: 60,
        pagamentos: [{ forma: "PIX", valor: 40, parcelas: 1, modalidade: null }],
        parcelas: [
          { numero: 1, total: 2, valor: 30, vencimento: "2027-01-04T15:00:00.000Z" },
          { numero: 2, total: 2, valor: 30, vencimento: "2027-02-03T15:00:00.000Z" },
        ],
      }),
    );
    expect(texto("situacao")).toBe("Pagamento parcial");
    expect(texto("valor-pago")).toMatch(/Valor pago\s*R\$\s*40,00/);
    expect(texto("saldo-pendente")).toMatch(/Saldo pendente\s*R\$\s*60,00/);
    const parcelas = texto("parcelas")!;
    expect(parcelas).toContain("1/2");
    expect(parcelas).toContain("2/2");
    expect(parcelas).toContain("04/01/2027");
    expect(parcelas).toContain("03/02/2027");
    expect(parcelas).toMatch(/R\$\s*30,00/);
  });

  it("100% Fiado: nenhum pagamento no ato, saldo pendente total", () => {
    documento(
      venda({
        clienteId: "c1",
        clienteNome: "Ana Souza",
        valorPago: 0,
        valorPendente: 100,
        pagamentos: [],
        parcelas: [{ numero: 1, total: 1, valor: 100, vencimento: "2027-01-04T15:00:00.000Z" }],
      }),
    );
    expect(texto("situacao")).toBe("A receber");
    expect(texto("pagamentos")).toContain("Nenhum pagamento no ato.");
    expect(texto("saldo-pendente")).toMatch(/R\$\s*100,00/);
    expect(texto("parcelas")).toContain("1/1");
  });
});

describe("integridade da venda ao usar o comprovante", () => {
  it("abrir e fechar não chama a finalização de novo e preserva a venda confirmada", async () => {
    const enviar = vi.fn().mockResolvedValue(venda({ clienteId: "c1", clienteNome: "Ana Souza" }));
    let n = 0;
    const controle = criarControleVenda({ enviar, gerarChave: () => `chave-${++n}` });
    await controle.finalizar({ itens: [], pagamentos: [] } as unknown as PdvVendaPayload, {
      itens: [],
      total: 100,
      cliente: { id: "c1", nome: "Ana Souza", telefone: "(83) 99999-1234" },
    });
    const tentativa = controle.tentativa!;
    const antes = structuredClone(tentativa);

    montarVendaDialog(tentativa);
    for (let i = 0; i < 3; i++) {
      clicar(sel("abrir"));
      expect(texto("cliente")).toBe("Ana Souza");
      clicar(sel("acao-fechar"));
    }

    expect(enviar).toHaveBeenCalledTimes(1);
    expect(controle.tentativa).toBe(tentativa);
    expect(controle.tentativa).toEqual(antes);
    expect(controle.tentativa?.estado).toBe("concluida");
  });
});
