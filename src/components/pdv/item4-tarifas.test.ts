/**
 * Item 4 — tarifas por adquirente × modalidade × bandeira × parcelas no PDV.
 *
 * SIMULADO (jsdom, sem backend): a prévia vem de uma porta falsa com as respostas REAIS do Backend (e2e
 * `pdv-pagamentos.http.e2e.spec.ts`: 100,00 a 5% em 6x → 105,26). O PDV nunca calcula tarifa nem acréscimo: estes
 * testes conferem que ele pede a prévia certa, mostra os valores devolvidos, exige a confirmação e envia exatamente o
 * que foi previsto.
 */
import { act, createElement, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PagamentoPanel } from "@/components/pdv/pagamento/PagamentoPanel";
import { ConferenciaDialog } from "@/components/pdv/venda/ConferenciaDialog";
import { usePreviasPagamento } from "@/features/pagamento/usePreviasPagamento";
import { classificarFalhaVenda, criarControleVenda } from "@/features/venda/controle-venda";
import { copiarVendaConfirmada, montarModeloComprovante } from "@/lib/comprovante";
import { montarPagamentosParaEnvio, REGRAS_FORMA, validarPagamentos } from "@/lib/pagamento";
import {
  LIMITE_OBSERVACAO_VENDA,
  observacaoParaEnvio,
  problemaDaObservacao,
} from "@/lib/observacao-venda";
import {
  CODIGO_ACRESCIMO_NAO_CONFIRMADO,
  MENSAGEM_ACRESCIMO_ALTERADO,
  MENSAGEM_PREVIA_CARREGANDO,
  MENSAGEM_PREVIA_INDISPONIVEL,
  acrescimoTotal,
  cobrancasConfirmadas,
  lerPrevia,
  mensagemConfirmarAcrescimo,
  pedidoDePrevia,
  pedidosDaVenda,
  previasPorLinha,
  problemaDasPrevias,
  type PedidoDaLinha,
} from "@/lib/previa-pagamento";
import {
  calcularTotaisPagamento,
  calcularTotaisVenda,
  limitarDescontosDaVenda,
} from "@/lib/venda-totais";
import { PdvHttpError } from "@/services/api/client";
import type { PdvAdquirente } from "@/types/adquirente";
import type { PdvItemCarrinho } from "@/types/carrinho";
import type {
  PdvEstadoPrevia,
  PdvOrigemTarifa,
  PdvPreviaPagamento,
  PdvPreviaPedido,
} from "@/types/previa";
import type { PdvPagamentoLinha, PdvVendaCriada, PdvVendaPayload } from "@/types/venda";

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
  vi.useRealTimers();
});
const textoDoc = () => (document.body.textContent ?? "").replace(/\s+/g, " ");

const TODAS = ["VISA", "MASTERCARD", "ELO", "HIPERCARD", "AMERICAN_EXPRESS"] as const;
const ADQ_A: PdvAdquirente = {
  id: "adq-a",
  nome: "Maquininha A",
  modalidades: {
    debito: { bandeiras: [...TODAS] },
    credito: {
      opcoes: [
        { parcelas: 1, bandeiras: [...TODAS] },
        { parcelas: 3, bandeiras: [...TODAS] },
        { parcelas: 6, bandeiras: ["VISA", "MASTERCARD"] },
      ],
    },
    pix: { disponivel: true },
  },
};
const ADQ_B: PdvAdquirente = {
  id: "adq-b",
  nome: "Maquininha B",
  modalidades: { debito: null, credito: null, pix: { disponivel: true } },
};

/** Prévia como o Backend devolve (valores do e2e). */
function previaDoBackend(pedido: PdvPreviaPedido, acrescimo = 0): PdvPreviaPagamento {
  const valorCobrado = Math.round((pedido.valor + acrescimo) * 100) / 100;
  return {
    forma: pedido.forma,
    adquirenteId: pedido.adquirenteId ?? null,
    bandeira: pedido.bandeira ?? null,
    parcelas: pedido.parcelas ?? 1,
    valorOriginal: pedido.valor,
    acrescimo,
    valorCobrado,
    repasseAoCliente: acrescimo > 0,
    responsavel: "LOJA",
    origemConfiguracao: "PADRAO",
  };
}

const CREDITO_6X: PdvPagamentoLinha = {
  id: "l1",
  forma: "CARTAO_DE_CREDITO",
  valor: 100,
  adquirenteId: "adq-a",
  parcelas: 6,
  bandeira: "VISA",
};

describe("prévia: pedidos, validação e decisão de conferir (puro)", () => {
  it("só linhas de cartão COMPLETAS pedem prévia, pelo valor aplicado; PIX, dinheiro e fiado nunca", () => {
    const pedidos = pedidosDaVenda(
      [
        CREDITO_6X,
        { id: "l2", forma: "CARTAO_DE_CREDITO", valor: 10, adquirenteId: "adq-a", parcelas: 3 }, // sem bandeira
        { id: "l3", forma: "CARTAO_DE_DEBITO", valor: 20, adquirenteId: "adq-a", bandeira: "ELO" },
        { id: "l4", forma: "PIX", valor: 30, adquirenteId: "adq-a" },
        { id: "l5", forma: "DINHEIRO", valor: 40 },
      ],
      200,
    );
    expect(pedidos.map((p) => p.linhaId)).toEqual(["l1", "l3"]);
    expect(pedidos[0]!.pedido).toEqual({
      forma: "CARTAO_DE_CREDITO",
      valor: 100,
      parcelas: 6,
      adquirenteId: "adq-a",
      bandeira: "VISA",
    });
    expect(pedidos[1]!.pedido).toMatchObject({
      forma: "CARTAO_DE_DEBITO",
      parcelas: 1,
      bandeira: "ELO",
    });
  });

  it("R$ 100,00 a 5% em 6x: o PDV mostra o que o Backend devolveu (105,26) — sem calcular", () => {
    const pedido = pedidosDaVenda([CREDITO_6X], 100)[0]!.pedido;
    const previa = lerPrevia(previaDoBackend(pedido, 5.26), pedido);
    expect(previa).toMatchObject({
      valorOriginal: 100,
      acrescimo: 5.26,
      valorCobrado: 105.26,
      repasseAoCliente: true,
    });
  });

  it("carregando / erro / acréscimo sem confirmação bloqueiam; confirmação do total ATUAL libera", () => {
    const pedidos = pedidosDaVenda([CREDITO_6X], 100);
    const chave = pedidos[0]!.chave;
    const ok: PdvEstadoPrevia = { estado: "ok", previa: previaDoBackend(pedidos[0]!.pedido, 5.26) };

    // Sem estado ainda (consulta aguardando) = calculando.
    expect(problemaDasPrevias([CREDITO_6X], previasPorLinha(pedidos, {}), {})).toBe(
      MENSAGEM_PREVIA_CARREGANDO,
    );
    const erro = previasPorLinha(pedidos, {
      [chave]: {
        estado: "erro",
        mensagem: "Crédito em 6x não está configurado para esta adquirente.",
      },
    });
    expect(problemaDasPrevias([CREDITO_6X], erro, {})).toBe(
      "Cartão de crédito: Crédito em 6x não está configurado para esta adquirente.",
    );
    const previas = previasPorLinha(pedidos, { [chave]: ok });
    expect(problemaDasPrevias([CREDITO_6X], previas, {})).toBe(mensagemConfirmarAcrescimo(105.26));
    // Confirmação de um total ANTIGO (ex.: antes de a tabela mudar) não vale.
    expect(problemaDasPrevias([CREDITO_6X], previas, { l1: 105.27 })).toBe(
      mensagemConfirmarAcrescimo(105.26),
    );
    expect(problemaDasPrevias([CREDITO_6X], previas, { l1: 105.26 })).toBeNull();
    expect(cobrancasConfirmadas(previas, { l1: 105.26 })).toEqual({ l1: 105.26 });
    expect(cobrancasConfirmadas(previas, { l1: 105.27 })).toEqual({});
    expect(acrescimoTotal(previas)).toBe(5.26);
  });

  it("crédito até 3x (sem acréscimo): não pede confirmação nem envia valorCobradoConfirmado", () => {
    const tres = { ...CREDITO_6X, parcelas: 3 };
    const pedidos = pedidosDaVenda([tres], 100);
    const previas = previasPorLinha(pedidos, {
      [pedidos[0]!.chave]: { estado: "ok", previa: previaDoBackend(pedidos[0]!.pedido, 0) },
    });
    expect(problemaDasPrevias([tres], previas, {})).toBeNull();
    const envio = montarPagamentosParaEnvio([tres], 100, cobrancasConfirmadas(previas, {}));
    expect(envio[0]).not.toHaveProperty("valorCobradoConfirmado");
    expect(envio[0]).toMatchObject({ valor: 100, parcelas: 3, bandeira: "VISA" });
  });

  it("contrato: todas as origens do Backend, inclusive SEM_ADQUIRENTE, são lidas sem alteração", () => {
    const pedido = pedidosDaVenda([CREDITO_6X], 100)[0]!.pedido;
    const origens: PdvOrigemTarifa[] = ["ESPECIFICA", "PADRAO", "PIX", "SEM_ADQUIRENTE"];
    for (const origem of origens) {
      const previa = lerPrevia({ ...previaDoBackend(pedido), origemConfiguracao: origem }, pedido);
      expect(previa.origemConfiguracao).toBe(origem);
    }
    expect(
      lerPrevia({ ...previaDoBackend(pedido), origemConfiguracao: undefined }, pedido),
    ).toHaveProperty("origemConfiguracao", null);
  });

  it("PIX sem adquirente continua isento e SEM prévia (nenhum pedido ao Backend)", () => {
    const pix: PdvPagamentoLinha = { id: "p1", forma: "PIX", valor: 50 };
    expect(pedidoDePrevia(pix, 50)).toBeNull();
    expect(pedidosDaVenda([pix], 50)).toEqual([]);
  });
});

describe("descontos comerciais preservados; o repasse incide sobre o valor depois dos descontos", () => {
  const ITEM: PdvItemCarrinho = {
    linhaId: "p1:v1:t1",
    produtoId: "p1",
    varianteId: "v1",
    tamanhoId: "t1",
    quantidade: 2,
    nome: "Vestido",
    cor: "Azul",
    tamanho: "M",
    imagemUrl: null,
    precoUnitario: 100,
    estoqueDisponivel: 5,
    desconto: { tipo: "percentual", valor: 10 },
  };

  it("10% no item + 5% na venda → total 171,00; a prévia e a venda usam 171,00; os descontos vão intactos", () => {
    const descontoVenda = { tipo: "percentual" as const, valor: 5 };
    const totais = calcularTotaisVenda([ITEM], descontoVenda);
    expect(totais.total).toBe(171);
    const linha: PdvPagamentoLinha = { ...CREDITO_6X, valor: totais.total };
    const pedidos = pedidosDaVenda([linha], totais.total);
    expect(pedidos[0]!.pedido.valor).toBe(171);
    // O Backend calcula o acréscimo sobre 171,00 (5% em 6x → 180,00); o PDV só repassa o total confirmado.
    const previas = previasPorLinha(pedidos, {
      [pedidos[0]!.chave]: { estado: "ok", previa: previaDoBackend(pedidos[0]!.pedido, 9) },
    });
    const envio = montarPagamentosParaEnvio(
      [linha],
      totais.total,
      cobrancasConfirmadas(previas, { l1: 180 }),
    );
    expect(envio).toEqual([
      {
        forma: "CARTAO_DE_CREDITO",
        valor: 171,
        adquirenteId: "adq-a",
        parcelas: 6,
        bandeira: "VISA",
        valorCobradoConfirmado: 180,
      },
    ]);
    // Os descontos do payload continuam sendo a intenção do operador (nunca a tarifa).
    const descontos = limitarDescontosDaVenda([ITEM], descontoVenda);
    expect(descontos.descontoVenda).toEqual(descontoVenda);
    expect(descontos.itens[0]!.desconto).toEqual({ tipo: "percentual", valor: 10 });
  });

  it("dinheiro + crédito 6x: só a linha do cartão tem prévia e acréscimo; o dinheiro não muda", () => {
    const linhas: PdvPagamentoLinha[] = [
      { id: "d", forma: "DINHEIRO", valor: 71 },
      { ...CREDITO_6X, valor: 100 },
    ];
    const pedidos = pedidosDaVenda(linhas, 171);
    expect(pedidos).toHaveLength(1);
    const envio = montarPagamentosParaEnvio(linhas, 171, { l1: 105.26 });
    expect(envio[0]).toEqual({ forma: "DINHEIRO", valor: 71 });
    expect(envio[1]).toMatchObject({ valor: 100, valorCobradoConfirmado: 105.26 });
  });
});

describe("usePreviasPagamento — uma consulta por combinação, erros com a mensagem do Backend", () => {
  function Sonda({
    pedidos,
    porta,
    onEstado,
  }: {
    pedidos: PedidoDaLinha[];
    porta: { previa: (p: PdvPreviaPedido) => Promise<PdvPreviaPagamento> };
    onEstado: (r: ReturnType<typeof usePreviasPagamento>) => void;
  }) {
    const resultado = usePreviasPagamento(pedidos, porta, 0);
    onEstado(resultado);
    return null;
  }

  async function esperar() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  }

  it("consulta uma vez, guarda por chave e `invalidar()` recalcula", async () => {
    const previa = vi.fn(async (p: PdvPreviaPedido) => previaDoBackend(p, 5.26));
    const pedidos = pedidosDaVenda([CREDITO_6X], 100);
    let ultimo: ReturnType<typeof usePreviasPagamento> | undefined;
    render(createElement(Sonda, { pedidos, porta: { previa }, onEstado: (r) => (ultimo = r) }));
    await esperar();
    expect(previa).toHaveBeenCalledTimes(1);
    expect(ultimo!.estados[pedidos[0]!.chave]).toMatchObject({ estado: "ok" });
    act(() =>
      root!.render(
        createElement(Sonda, { pedidos, porta: { previa }, onEstado: (r) => (ultimo = r) }),
      ),
    );
    await esperar();
    expect(previa).toHaveBeenCalledTimes(1);
    act(() => ultimo!.invalidar());
    await esperar();
    expect(previa).toHaveBeenCalledTimes(2);
  });

  it("configuração ausente → mensagem do Backend; falha de conexão → mensagem de indisponibilidade", async () => {
    const pedidos = pedidosDaVenda([CREDITO_6X], 100);
    let ultimo: ReturnType<typeof usePreviasPagamento> | undefined;
    const recusa = vi.fn(async () => {
      throw new PdvHttpError(
        "Crédito em 6x não está configurado para esta adquirente.",
        400,
        "VALIDATION_ERROR",
      );
    });
    render(
      createElement(Sonda, { pedidos, porta: { previa: recusa }, onEstado: (r) => (ultimo = r) }),
    );
    await esperar();
    expect(ultimo!.estados[pedidos[0]!.chave]).toEqual({
      estado: "erro",
      mensagem: "Crédito em 6x não está configurado para esta adquirente.",
    });
    act(() => root?.unmount());
    root = undefined;
    const rede = vi.fn(async () => {
      throw new PdvHttpError("Não foi possível falar com o servidor. Verifique a conexão.");
    });
    render(
      createElement(Sonda, { pedidos, porta: { previa: rede }, onEstado: (r) => (ultimo = r) }),
    );
    await esperar();
    expect(ultimo!.estados[pedidos[0]!.chave]).toEqual({
      estado: "erro",
      mensagem: MENSAGEM_PREVIA_INDISPONIVEL,
    });
  });
});

describe("tela de pagamento — bandeira, PIX e prévia (sem percentual)", () => {
  function renderPainel(
    pagamentos: PdvPagamentoLinha[],
    previas: Record<string, PdvEstadoPrevia> = {},
    adquirentes: PdvAdquirente[] = [ADQ_A, ADQ_B],
    total = 100,
    onAlterarAdquirente: (id: string, adquirenteId: string) => void = () => {},
  ) {
    const totaisVenda = {
      subtotalBruto: total,
      descontoItens: 0,
      subtotalAposItens: total,
      descontoVenda: 0,
      total,
    };
    const onConfirmar = vi.fn();
    function Painel() {
      const [confirmacoes, setConfirmacoes] = useState<Record<string, number>>({});
      return createElement(PagamentoPanel, {
        pagamentos,
        totaisVenda,
        totais: calcularTotaisPagamento(pagamentos, total),
        formas: { estado: "success", dados: Object.values(REGRAS_FORMA) },
        adquirentes: { estado: "success", dados: adquirentes },
        problema:
          validarPagamentos(pagamentos, total, adquirentes, false) ??
          problemaDasPrevias(pagamentos, previas, confirmacoes),
        onRecarregarOpcoes: () => {},
        cliente: null,
        enviando: false,
        bloqueado: false,
        onAdicionar: () => {},
        onAlterarValor: () => {},
        onAlterarParcelas: () => {},
        onAlterarAdquirente,
        onAlterarBandeira: () => {},
        previas,
        confirmacoes,
        onConfirmarAcrescimo: (id: string, v: number | undefined) => {
          onConfirmar(id, v);
          setConfirmacoes((a) => (v === undefined ? {} : { ...a, [id]: v }));
        },
        onRemover: () => {},
        onVoltar: () => {},
        onConferir: () => {},
      });
    }
    render(createElement(Painel));
    const conferir = () =>
      [...document.querySelectorAll("button")].find((b) =>
        /CONFERIR VENDA/.test(b.textContent ?? ""),
      ) as HTMLButtonElement;
    return { conferir, onConfirmar };
  }

  it("cartão: a bandeira oferece só as aceitas na combinação; sem bandeira a venda não segue", () => {
    const { conferir } = renderPainel([{ ...CREDITO_6X, bandeira: undefined }]);
    const opcoes = [...document.querySelectorAll("#bandeira-l1 option")].map((o) => o.textContent);
    expect(opcoes).toEqual(["Selecione", "Visa", "Mastercard"]);
    expect(textoDoc()).toContain("Escolha a bandeira do cartão em Cartão de crédito.");
    expect(conferir().disabled).toBe(true);
  });

  it("prévia carregando: mostra que está calculando e não deixa conferir", () => {
    const { conferir } = renderPainel([CREDITO_6X], { l1: { estado: "carregando" } });
    expect(document.querySelector('[data-previa="carregando"]')).not.toBeNull();
    expect(conferir().disabled).toBe(true);
  });

  it("falha na prévia: a mensagem aparece com 'Tentar novamente' e a venda não segue", () => {
    const { conferir } = renderPainel([CREDITO_6X], {
      l1: { estado: "erro", mensagem: "Crédito em 6x não está configurado para esta adquirente." },
    });
    expect(document.querySelector('[data-previa="erro"]')?.textContent).toContain(
      "Tentar novamente",
    );
    expect(conferir().disabled).toBe(true);
  });

  it("6x com acréscimo: valor da compra, acréscimo e total — sem percentual; só confirma marcando", () => {
    const pedido = pedidosDaVenda([CREDITO_6X], 100)[0]!.pedido;
    const { conferir, onConfirmar } = renderPainel([CREDITO_6X], {
      l1: { estado: "ok", previa: previaDoBackend(pedido, 5.26) },
    });
    const bloco = document.querySelector('[data-previa="com-acrescimo"]')!;
    const texto = (bloco.textContent ?? "").replace(/\s+/g, " ");
    expect(texto).toMatch(/Valor da compra\s*R\$\s*100,00/);
    expect(texto).toMatch(/Acréscimo do parcelamento\s*\+ R\$\s*5,26/);
    expect(texto).toMatch(/Total a cobrar no cartão\s*R\$\s*105,26/);
    expect(texto).toMatch(/6x/);
    expect(textoDoc()).not.toMatch(/%/);
    expect(conferir().disabled).toBe(true);
    const caixa = document.querySelector<HTMLInputElement>("#confirmar-acrescimo-l1")!;
    act(() => caixa.click());
    expect(onConfirmar).toHaveBeenCalledWith("l1", 105.26);
    expect(conferir().disabled).toBe(false);
  });

  it("até 3x: 'sem acréscimo para a cliente' e conferência liberada", () => {
    const tres = { ...CREDITO_6X, parcelas: 3 };
    const pedido = pedidosDaVenda([tres], 100)[0]!.pedido;
    const { conferir } = renderPainel([tres], {
      l1: { estado: "ok", previa: previaDoBackend(pedido, 0) },
    });
    expect(document.querySelector('[data-previa="sem-acrescimo"]')?.textContent).toMatch(
      /Sem acréscimo/,
    );
    expect(document.querySelector("#confirmar-acrescimo-l1")).toBeNull();
    expect(conferir().disabled).toBe(false);
  });

  it("PIX com várias adquirentes: escolha LIVRE, com 'Sem adquirente (isento)'; sem escolher, a venda segue", () => {
    const { conferir } = renderPainel([{ id: "p", forma: "PIX", valor: 100 }]);
    const opcoes = [...document.querySelectorAll("#pix-adquirente-p option")].map(
      (o) => o.textContent,
    );
    expect(opcoes).toEqual(["Sem adquirente (isento)", "Maquininha A", "Maquininha B"]);
    expect(textoDoc()).toContain("Adquirente do PIX (opcional)");
    expect(conferir().disabled).toBe(false);
  });

  it("PIX com uma adquirente (ex.: tarifa PIX configurada nela): vem escolhida, mas dá para trocar por 'Sem adquirente'", () => {
    const onAlterar = vi.fn();
    const { conferir } = renderPainel(
      [{ id: "p", forma: "PIX", valor: 100, adquirenteId: "adq-b" }],
      {},
      [ADQ_B],
      100,
      onAlterar,
    );
    const select = document.querySelector<HTMLSelectElement>("#pix-adquirente-p")!;
    expect(select.value).toBe("adq-b");
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Sem adquirente (isento)",
      "Maquininha B",
    ]);
    expect(conferir().disabled).toBe(false);
    act(() => {
      select.value = "";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onAlterar).toHaveBeenCalledWith("p", "");
    // A tarifa PIX (se houver) é do Backend: o PDV não pede prévia para PIX nem calcula nada.
    expect(
      pedidosDaVenda([{ id: "p", forma: "PIX", valor: 100, adquirenteId: "adq-b" }], 100),
    ).toEqual([]);
    expect(
      montarPagamentosParaEnvio(
        [{ id: "p", forma: "PIX", valor: 100, adquirenteId: "adq-b" }],
        100,
      ),
    ).toEqual([{ forma: "PIX", valor: 100, adquirenteId: "adq-b" }]);
  });
  it("PIX sem nenhuma adquirente: segue normalmente (ausência de configuração não bloqueia)", () => {
    const { conferir } = renderPainel([{ id: "p", forma: "PIX", valor: 100 }], {}, []);
    expect(document.querySelector("#pix-adquirente-p")).toBeNull();
    expect(conferir().disabled).toBe(false);
  });
});

describe("conferência: compra, acréscimo e total cobrado da cliente", () => {
  it("mostra bandeira, o acréscimo e o total no cartão; o total da venda continua o da compra", () => {
    const pedido = pedidosDaVenda([CREDITO_6X], 100)[0]!.pedido;
    render(
      createElement(ConferenciaDialog, {
        aberto: true,
        cliente: null,
        itens: [],
        totais: {
          subtotalBruto: 100,
          descontoItens: 0,
          subtotalAposItens: 100,
          descontoVenda: 0,
          total: 100,
        },
        pagamentos: [CREDITO_6X],
        pagamentoTotais: calcularTotaisPagamento([CREDITO_6X], 100),
        adquirentes: [ADQ_A],
        previas: { l1: { estado: "ok", previa: previaDoBackend(pedido, 5.26) } },
        enviando: false,
        onVoltar: () => {},
        onConfirmar: () => {},
        onRegistrarComoNovaVenda: () => {},
      }),
    );
    const texto = textoDoc();
    expect(texto).toContain("Maquininha A · Visa · 6x");
    expect(texto).toMatch(/Compra R\$ 100,00 \+ acréscimo R\$ 5,26 = R\$ 105,26 no cartão/);
    expect(texto).toMatch(/Acréscimo do parcelamento no cartão\s*R\$\s*5,26/);
    expect(texto).toMatch(/Total cobrado da cliente\s*R\$\s*105,26/);
    expect(texto).not.toMatch(/%/);
  });
});

describe("409 ACRESCIMO_NAO_CONFIRMADO: recusa definitiva, a tela recalcula", () => {
  const PAYLOAD: PdvVendaPayload = {
    itens: [{ produtoId: "p1", varianteId: "v1", tamanhoId: "t1", quantidade: 1 }],
    pagamentos: [
      {
        forma: "CARTAO_DE_CREDITO",
        valor: 100,
        adquirenteId: "adq-a",
        parcelas: 6,
        bandeira: "VISA",
        valorCobradoConfirmado: 105.26,
      },
    ],
  };

  it("é 'erro' (nada gravado), com a mensagem de total alterado e o código — nunca 'resultado desconhecido'", () => {
    const falha = classificarFalhaVenda(
      new PdvHttpError("O total com acréscimo mudou.", 409, CODIGO_ACRESCIMO_NAO_CONFIRMADO, {
        valorCobrado: 106.38,
      }),
    );
    expect(falha).toEqual({
      tipo: "erro",
      mensagem: MENSAGEM_ACRESCIMO_ALTERADO,
      codigo: CODIGO_ACRESCIMO_NAO_CONFIRMADO,
    });
    // Outros 409 continuam cautelosos.
    expect(classificarFalhaVenda(new PdvHttpError("Conflito", 409, "CONFLICT")).tipo).toBe(
      "desconhecida",
    );
  });

  it("o controle registra o código; a próxima tentativa com o total novo é uma operação nova (chave nova)", async () => {
    let chamadas = 0;
    const chaves: string[] = [];
    const controle = criarControleVenda({
      enviar: async (_payload, chave) => {
        chaves.push(chave);
        chamadas += 1;
        if (chamadas === 1) throw new PdvHttpError("mudou", 409, CODIGO_ACRESCIMO_NAO_CONFIRMADO);
        return {
          id: "v1",
          codigo: "V-1",
          valorFinal: 100,
          pagamentos: [{ forma: "CARTAO_DE_CREDITO", valor: 100 }],
        } as PdvVendaCriada;
      },
      gerarChave: () => `k${chaves.length + 1}`,
    });
    await controle.finalizar(PAYLOAD, { itens: [], total: 100 });
    expect(controle.tentativa).toMatchObject({
      estado: "erro",
      codigoErro: CODIGO_ACRESCIMO_NAO_CONFIRMADO,
    });
    expect(controle.tentativa?.pendencia).toBeUndefined();
    const novoTotal = {
      ...PAYLOAD,
      pagamentos: [{ ...PAYLOAD.pagamentos[0]!, valorCobradoConfirmado: 106.38 }],
    };
    await controle.finalizar(novoTotal, { itens: [], total: 100 });
    expect(controle.tentativa).toMatchObject({ estado: "concluida", codigoErro: undefined });
    expect(chaves).toEqual(["k1", "k2"]);
  });
});

describe("comprovante: o que a cliente pagou no cartão (sem dados internos da tarifa)", () => {
  it("crédito 6x com acréscimo: rótulo com bandeira, acréscimo e total cobrado; nada de percentual/tarifa", () => {
    const venda: PdvVendaCriada = {
      id: "v1",
      codigo: "VENDA-1",
      valorFinal: 100,
      valorPago: 100,
      valorPendente: 0,
      itens: [{ nome: "Vestido", quantidade: 1, precoPraticado: 100, subtotal: 100 }],
      pagamentos: [
        {
          forma: "CARTAO_DE_CREDITO",
          valor: 100,
          parcelas: 6,
          tarifaAplicada: {
            modalidade: "credito",
            bandeira: "VISA",
            parcelas: 6,
            valorOriginal: 100,
            acrescimo: 5.26,
            valorCobrado: 105.26,
            responsavel: "CLIENTE",
            // Campos internos que um backend antigo poderia mandar: nunca copiados.
            ...({ percentual: 5, valorTarifa: 5.26, valorLiquido: 100 } as object),
          },
        },
      ],
    };
    const copia = copiarVendaConfirmada(venda);
    expect(copia.pagamentos![0]!.tarifaAplicada).toEqual({
      bandeira: "VISA",
      acrescimo: 5.26,
      valorCobrado: 105.26,
    });
    const modelo = montarModeloComprovante(copia)!;
    expect(modelo.pagamentos[0]).toEqual({
      forma: "CARTAO_DE_CREDITO",
      valor: 100,
      parcelas: 6,
      rotulo: "Cartão de crédito · Visa · 6x",
      acrescimo: 5.26,
      valorCobrado: 105.26,
    });
  });

  it("até 3x (sem acréscimo): só a bandeira no rótulo", () => {
    const modelo = montarModeloComprovante(
      copiarVendaConfirmada({
        id: "v2",
        codigo: "VENDA-2",
        valorFinal: 50,
        itens: [{ nome: "Blusa", quantidade: 1, precoPraticado: 50, subtotal: 50 }],
        pagamentos: [
          {
            forma: "CARTAO_DE_DEBITO",
            valor: 50,
            parcelas: 1,
            tarifaAplicada: {
              bandeira: "ELO",
              acrescimo: 0,
              valorCobrado: 50,
              responsavel: "LOJA",
            },
          },
        ],
      }),
    )!;
    expect(modelo.pagamentos[0]).toMatchObject({
      rotulo: "Cartão de débito · Elo",
      acrescimo: 0,
      valorCobrado: null,
    });
  });
});

describe("observação da venda (opcional)", () => {
  it("vazia ou só espaços não vai; texto vai sem espaços nas pontas; acima de 400 bloqueia", () => {
    expect(observacaoParaEnvio("")).toBeUndefined();
    expect(observacaoParaEnvio("   ")).toBeUndefined();
    expect(observacaoParaEnvio("  PIX recebido em conta CNPJ Nubank.  ")).toBe(
      "PIX recebido em conta CNPJ Nubank.",
    );
    expect(problemaDaObservacao("a".repeat(LIMITE_OBSERVACAO_VENDA))).toBeNull();
    expect(problemaDaObservacao("a".repeat(LIMITE_OBSERVACAO_VENDA + 1))).toBe(
      `A observação da venda pode ter no máximo ${LIMITE_OBSERVACAO_VENDA} caracteres.`,
    );
  });

  it("conferência: campo opcional, editável até confirmar; não impede finalizar; limite no próprio campo", () => {
    const onAlterar = vi.fn();
    function Conferencia() {
      const [texto, setTexto] = useState("");
      return createElement(ConferenciaDialog, {
        aberto: true,
        cliente: null,
        itens: [],
        totais: {
          subtotalBruto: 100,
          descontoItens: 0,
          subtotalAposItens: 100,
          descontoVenda: 0,
          total: 100,
        },
        pagamentos: [{ id: "p", forma: "PIX", valor: 100 }],
        pagamentoTotais: calcularTotaisPagamento([{ id: "p", forma: "PIX", valor: 100 }], 100),
        observacao: texto,
        onAlterarObservacao: (v: string) => {
          onAlterar(v);
          setTexto(v);
        },
        enviando: false,
        onVoltar: () => {},
        onConfirmar: () => {},
        onRegistrarComoNovaVenda: () => {},
      });
    }
    render(createElement(Conferencia));
    expect(textoDoc()).toContain("Observação da venda (opcional)");
    const campo = document.querySelector<HTMLTextAreaElement>("#observacao-venda")!;
    expect(campo.maxLength).toBe(LIMITE_OBSERVACAO_VENDA);
    const finalizar = () =>
      [...document.querySelectorAll("button")].find((b) =>
        /FINALIZAR VENDA/.test(b.textContent ?? ""),
      ) as HTMLButtonElement;
    expect(finalizar().disabled).toBe(false);
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(campo, "PIX recebido em outra conta da empresa.");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onAlterar).toHaveBeenLastCalledWith("PIX recebido em outra conta da empresa.");
    expect(textoDoc()).toContain(
      `${"PIX recebido em outra conta da empresa.".length}/${LIMITE_OBSERVACAO_VENDA}`,
    );
    expect(finalizar().disabled).toBe(false);
  });
});

describe("observação da venda é interna: nunca vai para o comprovante da cliente", () => {
  it("a venda devolvida com observação gera comprovante sem ela (nem na cópia, nem no modelo, nem na tela)", () => {
    const venda: PdvVendaCriada = {
      id: "v-obs",
      codigo: "VENDA-OBS",
      valorFinal: 100,
      valorPago: 100,
      valorPendente: 0,
      observacao: "PIX recebido em conta CNPJ Nubank.",
      itens: [{ nome: "Vestido", quantidade: 1, precoPraticado: 100, subtotal: 100 }],
      pagamentos: [{ forma: "PIX", valor: 100, parcelas: 1 }],
    };
    const copia = copiarVendaConfirmada(venda);
    expect(copia).not.toHaveProperty("observacao");
    const modelo = montarModeloComprovante(copia)!;
    expect(JSON.stringify(modelo)).not.toContain("Nubank");
  });
});
