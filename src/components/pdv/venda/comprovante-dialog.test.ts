/**
 * G.3 — interface do comprovante (jsdom + react-dom/client + act, sem backend).
 * O envio é sempre falso: nenhuma requisição real acontece.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarControleVenda } from "@/features/venda/controle-venda";
import { montarModeloComprovante } from "@/lib/comprovante";
import type { PdvVendaCriada, PdvVendaPayload, PdvVendaTentativa } from "@/types/venda";
import { ComprovanteDocumento } from "./ComprovanteDocumento";
import { VendaDialog } from "./VendaDialog";

// G.5 — a abertura do WhatsApp é sempre falsa: nenhum link real é aberto.
const whatsapp = vi.hoisted(() => ({ abrir: vi.fn() }));
vi.mock("@/services/whatsapp/abrir-conversa", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/whatsapp/abrir-conversa")>()),
  abrirConversaWhatsapp: whatsapp.abrir,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  whatsapp.abrir.mockReset().mockResolvedValue(undefined);
});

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
    pagamentos: [{ forma: "PIX", valor: 100, parcelas: 1 }],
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
    onRepetirOriginal: vi.fn(),
    onRegistrarTelaComoNova: vi.fn(),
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

  it("G.4/G.7: impressão ativa; consumidor final → WhatsApp desabilitado, motivo e PDF manual", () => {
    montarVendaDialog(tentativaConcluida());
    clicar(sel("abrir"));
    expect((sel("acao-imprimir") as HTMLButtonElement).disabled).toBe(false);
    expect((sel("acao-whatsapp") as HTMLButtonElement).disabled).toBe(true);
    expect(texto("whatsapp-motivo")).toBe(
      "Envio direto pelo WhatsApp indisponível: Venda sem cliente identificado.",
    );
    expect(texto("orientacao-manual")).toBe(
      "Você pode salvar o comprovante em PDF e compartilhar manualmente.",
    );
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

describe("G.9 — venda concluída: só 'NOVA VENDA' encerra (comprovante protegido)", () => {
  const conteudoVenda = () => document.querySelector<HTMLElement>('[data-venda="dialogo"]');
  /** O X do DialogContent (último botão filho, com o texto acessível "Close"). */
  const botaoX = () => {
    const ultimo = conteudoVenda()?.lastElementChild;
    return ultimo instanceof HTMLButtonElement && ultimo.textContent?.includes("Close")
      ? ultimo
      : null;
  };
  const esc = (alvo: Element) =>
    act(() => {
      alvo.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
  /** Clique fora: o Radix registra o ouvinte de pointerdown no próximo tick. */
  const cliqueFora = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };
  const botaoNovaVenda = () =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "NOVA VENDA",
    ) ?? null;

  function semEfeito(cb: ReturnType<typeof montarVendaDialog>) {
    expect(cb.onNovaVenda).not.toHaveBeenCalled();
    expect(cb.onVoltarAoCarrinho).not.toHaveBeenCalled();
    expect(cb.onTentarNovamente).not.toHaveBeenCalled();
    expect(conteudoVenda()).not.toBeNull();
    expect(corpo()).toContain("Venda concluída");
  }

  it("Esc não fecha a venda concluída nem inicia nova venda", () => {
    const cb = montarVendaDialog(tentativaConcluida());
    esc(conteudoVenda()!);
    esc(conteudoVenda()!);
    semEfeito(cb);
  });

  it("controle: o MESMO Esc fecha um estado não concluído (o evento simulado chega ao diálogo)", () => {
    const cb = montarVendaDialog(tentativaConcluida({ estado: "erro", mensagemErro: "x" }));
    esc(conteudoVenda()!);
    expect(cb.onVoltarAoCarrinho).toHaveBeenCalledTimes(1);
    expect(cb.onNovaVenda).not.toHaveBeenCalled();
  });

  it("X: escondido na venda concluída e, mesmo acionado, não fecha nem inicia nova venda", () => {
    const cb = montarVendaDialog(tentativaConcluida());
    expect(conteudoVenda()!.className).toContain("[&>button:last-child]:hidden");
    const x = botaoX();
    expect(x).not.toBeNull();
    clicar(x);
    semEfeito(cb);
  });

  it("controle: o MESMO X fecha um estado não concluído e fica visível", () => {
    const cb = montarVendaDialog(tentativaConcluida({ estado: "erro", mensagemErro: "x" }));
    expect(conteudoVenda()!.className).not.toContain("[&>button:last-child]:hidden");
    clicar(botaoX());
    expect(cb.onVoltarAoCarrinho).toHaveBeenCalledTimes(1);
    expect(cb.onNovaVenda).not.toHaveBeenCalled();
  });

  it("clique fora não fecha a venda concluída nem inicia nova venda", async () => {
    const cb = montarVendaDialog(tentativaConcluida());
    await cliqueFora();
    semEfeito(cb);
  });

  it("controle: o MESMO clique fora fecha um estado não concluído", async () => {
    const cb = montarVendaDialog(tentativaConcluida({ estado: "erro", mensagemErro: "x" }));
    await cliqueFora();
    expect(cb.onVoltarAoCarrinho).toHaveBeenCalledTimes(1);
    expect(cb.onNovaVenda).not.toHaveBeenCalled();
  });

  it("dois Esc seguidos (fecha o comprovante, depois a venda): o 2º não descarta nada", () => {
    const cb = montarVendaDialog(tentativaConcluida());
    clicar(sel("abrir"));
    esc(sel("dialogo")!); // fecha só o comprovante (comportamento existente)
    expect(sel("documento")).toBeNull();
    esc(conteudoVenda()!); // antes da G.9, isto iniciava uma nova venda
    semEfeito(cb);
  });

  it("depois das tentativas de fechar, o comprovante continua acessível", async () => {
    const cb = montarVendaDialog(tentativaConcluida());
    esc(conteudoVenda()!);
    clicar(botaoX());
    await cliqueFora();
    clicar(sel("abrir"));
    expect(sel("documento")).not.toBeNull();
    expect(texto("codigo")).toBe("VENDA-2026-12-05-0010");
    semEfeito(cb);
  });

  it("'NOVA VENDA' chama onNovaVenda exatamente uma vez", () => {
    const cb = montarVendaDialog(tentativaConcluida());
    clicar(botaoNovaVenda());
    expect(cb.onNovaVenda).toHaveBeenCalledTimes(1);
    expect(cb.onVoltarAoCarrinho).not.toHaveBeenCalled();
  });

  it("'NOVA VENDA' com o controle real: limpa a tentativa e a próxima venda usa chave nova", async () => {
    const enviar = vi.fn().mockResolvedValue(venda());
    let n = 0;
    const controle = criarControleVenda({ enviar, gerarChave: () => `chave-${++n}` });
    const payload = {
      itens: [],
      pagamentos: [{ forma: "PIX", valor: 100 }],
    } as unknown as PdvVendaPayload;
    await controle.finalizar(payload, { itens: [], total: 100 });
    expect(controle.tentativa?.estado).toBe("concluida");

    const onNovaVenda = vi.fn(() => {
      controle.iniciarNovaVenda();
    });
    renderizar(
      createElement(VendaDialog, {
        tentativa: controle.tentativa,
        onVoltarAoCarrinho: vi.fn(),
        onNovaVenda,
        onTentarNovamente: vi.fn(),
        onRepetirOriginal: vi.fn(),
        onRegistrarTelaComoNova: vi.fn(),
      }),
    );
    esc(conteudoVenda()!);
    expect(controle.tentativa?.estado).toBe("concluida"); // Esc não limpou nada
    clicar(botaoNovaVenda());
    expect(onNovaVenda).toHaveBeenCalledTimes(1);
    expect(controle.tentativa).toBeNull();

    await controle.finalizar(payload, { itens: [], total: 100 });
    expect(enviar).toHaveBeenCalledTimes(2);
    expect(enviar.mock.calls[0]![1]).toBe("chave-1");
    expect(enviar.mock.calls[1]![1]).toBe("chave-2");
  });

  it("pendências preservadas: processando não fecha; desconhecida/conflito voltam ao carrinho com a mesma tentativa", () => {
    let cb = montarVendaDialog(tentativaConcluida({ estado: "processando" }));
    esc(conteudoVenda()!);
    expect(cb.onVoltarAoCarrinho).not.toHaveBeenCalled();
    expect(cb.onNovaVenda).not.toHaveBeenCalled();
    expect(corpo()).toContain("Registrando a venda");

    for (const estado of ["desconhecida", "conflito"] as const) {
      cb = montarVendaDialog(tentativaConcluida({ estado, mensagemErro: "x" }));
      esc(conteudoVenda()!);
      expect(cb.onVoltarAoCarrinho, estado).toHaveBeenCalledTimes(1);
      expect(cb.onNovaVenda, estado).not.toHaveBeenCalled();
    }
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
          { forma: "DINHEIRO", valor: 40, parcelas: 1 },
          { forma: "CARTAO_DE_CREDITO", valor: 60, parcelas: 3 },
        ],
      }),
    );
    const linhas = selTodos("pagamento").map((e) => e.textContent?.replace(/\s+/g, " "));
    expect(linhas).toHaveLength(2);
    expect(linhas[0]).toMatch(/Dinheiro\s*R\$\s*40,00/);
    expect(linhas[1]).toMatch(/Cartão de crédito · 3x\s*R\$\s*60,00/);
    expect(texto("valor-pago")).toMatch(/R\$\s*100,00/);
  });

  it("Fiado parcial: valor pago, saldo pendente e parcelas com vencimento", () => {
    documento(
      venda({
        clienteId: "c1",
        clienteNome: "Ana Souza",
        valorPago: 40,
        valorPendente: 60,
        pagamentos: [{ forma: "PIX", valor: 40, parcelas: 1 }],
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

/** G.7 — mensagem oficial (cópia independente da constante, para comparar). */
const TEXTO_APROVADO =
  "Que alegria ter você como nossa cliente! 💜\n\nMuito obrigada por escolher a Mariela e fazer parte da nossa história. Seu comprovante está aqui, preparado com carinho!\n\nSempre que precisar, estaremos à disposição. 🥰\n\nCom carinho,\nMariela Moda Feminina 💜";

const ORIENTACAO_MANUAL = "Você pode salvar o comprovante em PDF e compartilhar manualmente.";

/** Nenhum texto do comprovante pode afirmar envio ou entrega. */
const AFIRMA_ENVIO = /enviad[oa]|entregue|foi enviado|mensagem enviada|comprovante enviado/i;

describe("G.5/G.7 — WhatsApp (abertura manual, sem envio)", () => {
  const ANA = { id: "c1", codigo: "CLI-0001", nome: "Ana Souza", telefone: "(83) 99999-1234" };

  function comCliente(extra: Partial<PdvVendaTentativa> = {}, cliente = ANA) {
    return tentativaConcluida({
      vendaConfirmada: venda({ clienteId: cliente.id, clienteNome: cliente.nome }),
      cliente,
      ...extra,
    });
  }

  const botao = () => sel("acao-whatsapp") as HTMLButtonElement;
  const clicarAsync = async (el: Element | null) => {
    expect(el).not.toBeNull();
    await act(async () => (el as HTMLElement).click());
  };
  const urlAberta = (i = 0) => whatsapp.abrir.mock.calls[i]?.[0] as string;
  const textoDialogo = () => sel("dialogo")?.textContent?.replace(/\s+/g, " ") ?? "";

  it("telefone válido: 'Abrir conversa no WhatsApp' habilitado e PDF manual visível", () => {
    montarVendaDialog(comCliente());
    clicar(sel("abrir"));
    expect(botao().disabled).toBe(false);
    expect(botao().textContent?.trim()).toBe("Abrir conversa no WhatsApp");
    expect((sel("acao-imprimir") as HTMLButtonElement).disabled).toBe(false);
    expect(texto("orientacao-manual")).toBe(ORIENTACAO_MANUAL);
    expect(sel("whatsapp-motivo")).toBeNull();
    expect(sel("whatsapp-aberto")).toBeNull(); // nada foi aberto ainda
  });

  it("sem telefone ou com telefone inválido: desabilitado, motivo legível e PDF manual", () => {
    montarVendaDialog(comCliente({}, { ...ANA, telefone: "" }));
    clicar(sel("abrir"));
    expect(botao().disabled).toBe(true);
    expect(texto("whatsapp-motivo")).toBe(
      "Envio direto pelo WhatsApp indisponível: Cliente sem telefone cadastrado.",
    );
    expect(texto("orientacao-manual")).toBe(ORIENTACAO_MANUAL);
    expect((sel("acao-imprimir") as HTMLButtonElement).disabled).toBe(false);
    clicar(sel("acao-fechar"));

    montarVendaDialog(
      comCliente({ idempotencyKey: "chave-x" }, { ...ANA, telefone: "(20) 99999-1234" }),
    );
    clicar(sel("abrir"));
    expect(botao().disabled).toBe(true);
    expect(texto("whatsapp-motivo")).toContain("DDD");
    expect(texto("orientacao-manual")).toBe(ORIENTACAO_MANUAL);
    expect((sel("acao-imprimir") as HTMLButtonElement).disabled).toBe(false);
  });

  it("cliente da cópia diferente do da venda: desabilitado", () => {
    montarVendaDialog(
      tentativaConcluida({
        vendaConfirmada: venda({ clienteId: "c1", clienteNome: "Ana Souza" }),
        cliente: { ...ANA, id: "c2" },
      }),
    );
    clicar(sel("abrir"));
    expect(botao().disabled).toBe(true);
    expect(sel("whatsapp-motivo")).not.toBeNull();
    expect(texto("orientacao-manual")).toBe(ORIENTACAO_MANUAL);
  });

  it("nada abre sozinho: montar, abrir o comprovante e trocar A4/Cupom não chamam a abertura", () => {
    montarVendaDialog(comCliente());
    expect(whatsapp.abrir).not.toHaveBeenCalled();
    clicar(sel("abrir"));
    clicar(sel("formato-cupom"));
    clicar(sel("formato-a4"));
    clicar(sel("acao-fechar"));
    clicar(sel("abrir"));
    expect(whatsapp.abrir).not.toHaveBeenCalled();
  });

  it("um clique = uma abertura, com a URL desta venda; clique repetido durante a abertura é ignorado", async () => {
    let concluir: () => void = () => {};
    whatsapp.abrir.mockImplementation(() => new Promise<void>((r) => (concluir = r)));
    montarVendaDialog(comCliente());
    clicar(sel("abrir"));

    await clicarAsync(botao());
    expect(botao().disabled).toBe(true); // em andamento
    await clicarAsync(botao());
    expect(whatsapp.abrir).toHaveBeenCalledTimes(1);
    await act(async () => concluir());
    expect(botao().disabled).toBe(false);

    const url = urlAberta();
    expect(url.startsWith("https://wa.me/5583999991234?text=")).toBe(true);
    const msg = decodeURIComponent(url.split("?text=")[1]!);
    expect(msg).toBe(TEXTO_APROVADO);
    expect(msg).not.toContain("Ana");
    expect(msg).not.toContain("000010");
  });

  it("conversa aberta: informa a abertura e orienta anexar e enviar — nunca afirma envio", async () => {
    montarVendaDialog(comCliente());
    clicar(sel("abrir"));
    expect(textoDialogo()).not.toMatch(AFIRMA_ENVIO);

    await clicarAsync(botao());
    const status = sel("whatsapp-aberto");
    expect(status?.getAttribute("role")).toBe("status");
    expect(texto("whatsapp-aberto")).toMatch(
      /^Conversa aberta no WhatsApp às \d{2}:\d{2}\. Anexe o PDF do comprovante e envie pelo WhatsApp\.$/,
    );
    expect(textoDialogo()).not.toMatch(AFIRMA_ENVIO);
    // O caminho manual continua lá.
    expect(texto("orientacao-manual")).toBe(ORIENTACAO_MANUAL);
    expect((sel("acao-imprimir") as HTMLButtonElement).disabled).toBe(false);
  });

  it("reabrir a conversa só por novo clique explícito (uma abertura por clique)", async () => {
    montarVendaDialog(comCliente());
    clicar(sel("abrir"));
    await clicarAsync(botao());
    expect(whatsapp.abrir).toHaveBeenCalledTimes(1);
    expect(botao().disabled).toBe(false);
    await clicarAsync(botao());
    expect(whatsapp.abrir).toHaveBeenCalledTimes(2);
    expect(urlAberta(1)).toBe(urlAberta(0));
  });

  it("troca A4/Cupom não altera o link", async () => {
    montarVendaDialog(comCliente());
    clicar(sel("abrir"));
    await clicarAsync(botao());
    clicar(sel("formato-cupom"));
    await clicarAsync(botao());
    expect(whatsapp.abrir).toHaveBeenCalledTimes(2);
    expect(urlAberta(1)).toBe(urlAberta(0));
  });

  it("falha ao abrir: alerta no diálogo; o comprovante continua aberto", async () => {
    whatsapp.abrir.mockRejectedValue(new Error("Não foi possível abrir o WhatsApp."));
    montarVendaDialog(comCliente());
    clicar(sel("abrir"));
    await clicarAsync(botao());
    expect(sel("erro-whatsapp")?.getAttribute("role")).toBe("alert");
    expect(texto("erro-whatsapp")).toBe("Não foi possível abrir o WhatsApp.");
    expect(sel("documento")).not.toBeNull();
    expect(botao().disabled).toBe(false);
    // Falha: sem "conversa aberta", e o PDF manual segue disponível.
    expect(sel("whatsapp-aberto")).toBeNull();
    expect(texto("orientacao-manual")).toBe(ORIENTACAO_MANUAL);
    expect((sel("acao-imprimir") as HTMLButtonElement).disabled).toBe(false);
    expect(textoDialogo()).not.toMatch(AFIRMA_ENVIO);
  });

  it("falha depois de uma abertura bem-sucedida: o aviso de 'conversa aberta' sai", async () => {
    montarVendaDialog(comCliente());
    clicar(sel("abrir"));
    await clicarAsync(botao());
    expect(sel("whatsapp-aberto")).not.toBeNull();
    whatsapp.abrir.mockRejectedValueOnce(new Error("Não foi possível abrir o WhatsApp."));
    await clicarAsync(botao());
    expect(sel("whatsapp-aberto")).toBeNull();
    expect(sel("erro-whatsapp")).not.toBeNull();
  });

  it("nova venda não herda telefone, link nem erro da anterior", async () => {
    whatsapp.abrir.mockRejectedValueOnce(new Error("falhou"));
    montarVendaDialog(comCliente());
    clicar(sel("abrir"));
    await clicarAsync(botao());
    expect(sel("erro-whatsapp")).not.toBeNull();

    montarVendaDialog(null); // NOVA VENDA

    const carol = { id: "c2", codigo: "CLI-0002", nome: "Carol", telefone: "(21) 98455-6612" };
    montarVendaDialog(
      tentativaConcluida({
        idempotencyKey: "chave-2",
        vendaConfirmada: venda({
          id: "v2",
          codigo: "VENDA-2",
          numero: "000011",
          clienteId: "c2",
          clienteNome: "Carol",
        }),
        cliente: carol,
      }),
    );
    clicar(sel("abrir"));
    expect(sel("erro-whatsapp")).toBeNull();
    await clicarAsync(botao());
    const url = urlAberta(1);
    expect(url.startsWith("https://wa.me/5521984556612?text=")).toBe(true);
    expect(url).not.toContain("5583999991234");
    // A venda 2 abriu: o aviso é dela.
    expect(sel("whatsapp-aberto")).not.toBeNull();

    // E uma venda seguinte SEM cliente não reaproveita o telefone nem o aviso anterior.
    montarVendaDialog(null);
    montarVendaDialog(
      tentativaConcluida({
        idempotencyKey: "chave-3",
        vendaConfirmada: venda({ id: "v3", codigo: "VENDA-3" }),
      }),
    );
    clicar(sel("abrir"));
    expect(botao().disabled).toBe(true);
    expect(sel("whatsapp-aberto")).toBeNull();
    expect(sel("erro-whatsapp")).toBeNull();
  });

  it("nenhuma requisição: usar o WhatsApp não chama fetch nem a finalização", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("proibido"));
    const cb = montarVendaDialog(comCliente());
    clicar(sel("abrir"));
    await clicarAsync(botao());
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(cb.onNovaVenda).not.toHaveBeenCalled();
    expect(cb.onTentarNovamente).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("integridade da venda ao usar o comprovante", () => {
  it("abrir e fechar não chama a finalização de novo e preserva a venda confirmada", async () => {
    const enviar = vi.fn().mockResolvedValue(venda({ clienteId: "c1", clienteNome: "Ana Souza" }));
    let n = 0;
    const controle = criarControleVenda({ enviar, gerarChave: () => `chave-${++n}` });
    await controle.finalizar(
      { itens: [], pagamentos: [{ forma: "PIX", valor: 100 }] } as unknown as PdvVendaPayload,
      {
        itens: [],
        total: 100,
        cliente: { id: "c1", nome: "Ana Souza", telefone: "(83) 99999-1234" },
      },
    );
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

describe("Correção D1 — o que a tela mostra quando a resposta se perdeu ou a chave conflita", () => {
  const original: PdvVendaPayload = {
    itens: [{ produtoId: "p", varianteId: "v", tamanhoId: "t", quantidade: 1 }],
    pagamentos: [{ forma: "PIX", valor: 100 }],
  };
  const botao = (rotulo: string) =>
    Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === rotulo) ??
    null;

  it("sem confirmação: mostra a venda ENVIADA e 'Tentar novamente' repete a original", () => {
    const cb = montarVendaDialog({
      idempotencyKey: "chave-1",
      estado: "desconhecida",
      pendencia: "desconhecida",
      payloadOriginal: original,
      mensagemErro: "Não recebemos a confirmação do sistema.",
    });
    expect(corpo()).toContain("Venda sem confirmação");
    expect(corpo()).toContain("Venda enviada (será repetida exatamente assim)");
    expect(corpo()).toContain("PIX");
    clicar(botao("Tentar novamente"));
    expect(cb.onRepetirOriginal).toHaveBeenCalledTimes(1);
    expect(cb.onTentarNovamente).not.toHaveBeenCalled();
  });

  it("alterada: nunca 'Venda concluída'; mostra a original; nova venda só com dois toques", () => {
    const cb = montarVendaDialog({
      idempotencyKey: "chave-1",
      estado: "alterada",
      pendencia: "desconhecida",
      payloadOriginal: original,
      mensagemErro: "A tentativa anterior desta venda ficou sem confirmação.",
    });
    expect(corpo()).toContain("Venda alterada sem confirmação da anterior");
    expect(corpo()).not.toContain("Venda concluída");
    expect(corpo()).toContain("Venda original (pode já estar registrada)");
    expect(corpo()).toContain("PIX");

    clicar(botao("Registrar a tela atual como nova venda"));
    expect(cb.onRegistrarTelaComoNova).not.toHaveBeenCalled();
    expect(corpo()).toContain("PODE já estar registrada");
    clicar(botao("Confirmo: é outra venda"));
    expect(cb.onRegistrarTelaComoNova).toHaveBeenCalledTimes(1);

    clicar(botao("Repetir a venda original"));
    expect(cb.onRepetirOriginal).toHaveBeenCalledTimes(1);
  });

  it("conflito (409): mostra a venda GRAVADA com a forma e os valores; nunca 'Venda concluída'", () => {
    montarVendaDialog({
      idempotencyKey: "chave-1",
      estado: "conflito",
      pendencia: "conflito",
      mensagemErro: "Esta venda já foi registrada no sistema com dados diferentes.",
      vendaRegistrada: {
        codigo: "VENDA-2026-12-09-0019",
        formaPagamento: "PIX",
        valorFinal: 100,
        valorPendente: 0,
        parcelasFiado: 0,
        pagamentos: [{ forma: "PIX", valor: 100 }],
      },
    });
    expect(corpo()).toContain("Esta venda já foi registrada com outros dados");
    expect(corpo()).toContain("Registrada: venda VENDA-2026-12-09-0019");
    expect(document.querySelector('[data-pagamento-registrado="PIX"]')?.textContent).toMatch(
      /R\$\s*100,00/,
    );
    expect(corpo()).not.toContain("Venda concluída");
  });

  it("registrada com pagamento divergente: título de alerta, pagamento REGISTRADO, 'NOVA VENDA' disponível", () => {
    const cb = montarVendaDialog(
      tentativaConcluida({
        estado: "registrada_divergente",
        mensagemErro:
          "O sistema registrou esta venda com um pagamento DIFERENTE do que você enviou.",
      }),
    );
    expect(corpo()).toContain("Venda registrada com pagamento diferente");
    expect(corpo()).not.toContain("Venda concluída");
    expect(document.querySelector('[data-venda-resumo="registrado"]')?.textContent).toContain(
      "PIX",
    );
    clicar(botao("NOVA VENDA"));
    expect(cb.onNovaVenda).toHaveBeenCalledTimes(1);
  });

  it("concluída: mostra o pagamento REGISTRADO pelo backend (inclusive o fiado a receber)", () => {
    montarVendaDialog(
      tentativaConcluida({
        vendaConfirmada: venda({
          valorPago: 30,
          valorPendente: 70,
          pagamentos: [{ forma: "DINHEIRO", valor: 30, parcelas: 1 }],
          parcelas: [
            { numero: 1, total: 2, valor: 35, vencimento: "2027-01-01T00:00:00.000Z" },
            { numero: 2, total: 2, valor: 35, vencimento: "2027-02-01T00:00:00.000Z" },
          ],
        }),
      }),
    );
    const resumo = document.querySelector('[data-venda-resumo="registrado"]')?.textContent ?? "";
    expect(resumo).toContain("Dinheiro");
    expect(resumo).toMatch(/Fiado \(a receber\) · 2x/);
    expect(resumo).toMatch(/R\$\s*70,00/);
  });
});
