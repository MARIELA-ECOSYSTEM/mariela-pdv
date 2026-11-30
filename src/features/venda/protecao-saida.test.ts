/**
 * F.7 (V-01) — proteção da venda pendente ao sair. Testes puros + controle de
 * venda real sobre um envio falso (sem backend, sem HTTP).
 */
import { describe, expect, it, vi } from "vitest";
import { PdvHttpError } from "@/services/api/client";
import type { PdvVendaPayload, PdvVendaTentativa } from "@/types/venda";
import { criarControleVenda } from "./controle-venda";
import {
  MENSAGEM_SAIDA_CONFLITO,
  MENSAGEM_SAIDA_DESCONHECIDA,
  MENSAGEM_SAIDA_ENVIANDO,
  motivoBloqueioSaida,
  protegerFechamentoDaJanela,
} from "./protecao-saida";

const base: PdvVendaTentativa = { idempotencyKey: "chave-1", estado: "rascunho" };
const PAYLOAD = { itens: [], pagamentos: [] } as unknown as PdvVendaPayload;
const RESUMO = { itens: [], total: 10 };

describe("motivoBloqueioSaida", () => {
  it("sem venda em andamento: pode sair", () => {
    expect(motivoBloqueioSaida(null)).toBeNull();
    expect(motivoBloqueioSaida(base)).toBeNull();
  });

  it("envio em andamento: não pode sair", () => {
    expect(motivoBloqueioSaida({ ...base, estado: "processando" })).toBe(MENSAGEM_SAIDA_ENVIANDO);
  });

  it("resultado desconhecido: não pode sair — também depois de voltar ao carrinho", () => {
    expect(
      motivoBloqueioSaida({ ...base, estado: "desconhecida", pendencia: "desconhecida" }),
    ).toBe(MENSAGEM_SAIDA_DESCONHECIDA);
    expect(motivoBloqueioSaida({ ...base, estado: "rascunho", pendencia: "desconhecida" })).toBe(
      MENSAGEM_SAIDA_DESCONHECIDA,
    );
    // Uma recusa depois do desconhecido mantém a pendência — continua bloqueado.
    expect(motivoBloqueioSaida({ ...base, estado: "erro", pendencia: "desconhecida" })).toBe(
      MENSAGEM_SAIDA_DESCONHECIDA,
    );
  });

  it("conflito não resolvido: não pode sair", () => {
    expect(motivoBloqueioSaida({ ...base, estado: "conflito", pendencia: "conflito" })).toBe(
      MENSAGEM_SAIDA_CONFLITO,
    );
    expect(motivoBloqueioSaida({ ...base, estado: "rascunho", pendencia: "conflito" })).toBe(
      MENSAGEM_SAIDA_CONFLITO,
    );
  });

  it("recusa do backend sem pendência (nada criado) ou venda concluída: pode sair", () => {
    expect(motivoBloqueioSaida({ ...base, estado: "erro" })).toBeNull();
    expect(motivoBloqueioSaida({ ...base, estado: "concluida" })).toBeNull();
  });
});

describe("aviso ao fechar/recarregar a janela", () => {
  function disparar(alvo: EventTarget) {
    const evento = new Event("beforeunload", { cancelable: true });
    alvo.dispatchEvent(evento);
    return evento.defaultPrevented;
  }

  it("ativo: o fechamento pede confirmação; removido: não pede mais", () => {
    const alvo = new EventTarget();
    expect(disparar(alvo)).toBe(false);

    const remover = protegerFechamentoDaJanela(alvo as unknown as Window);
    expect(disparar(alvo)).toBe(true);

    remover();
    expect(disparar(alvo)).toBe(false);
  });
});

describe("tentativa de sair não descarta a chave", () => {
  it("resultado desconhecido: sair é recusado e a repetição usa a MESMA chave", async () => {
    const enviar = vi
      .fn()
      .mockRejectedValueOnce(new PdvHttpError("A operação demorou demais. Tente novamente."))
      .mockResolvedValueOnce({ id: "venda-1", codigo: "VENDA-1", valorFinal: 10 });
    let chaves = 0;
    const controle = criarControleVenda({ enviar, gerarChave: () => `chave-${++chaves}` });

    await controle.finalizar(PAYLOAD, RESUMO);
    expect(controle.tentativa).toMatchObject({ estado: "desconhecida", pendencia: "desconhecida" });

    // A vendedora tenta sair: a tela consulta o motivo e NÃO encerra a sessão
    // nem mexe no controle — e "Nova venda" também segue recusada.
    expect(motivoBloqueioSaida(controle.tentativa)).toBe(MENSAGEM_SAIDA_DESCONHECIDA);
    expect(controle.iniciarNovaVenda()).toBe(false);
    controle.voltarAoCarrinho();
    expect(motivoBloqueioSaida(controle.tentativa)).toBe(MENSAGEM_SAIDA_DESCONHECIDA);

    await controle.finalizar(PAYLOAD, RESUMO); // "Tentar novamente"

    expect(enviar.mock.calls.map((c) => c[1])).toEqual(["chave-1", "chave-1"]);
    expect(chaves).toBe(1);
    expect(controle.tentativa?.estado).toBe("concluida");
    expect(motivoBloqueioSaida(controle.tentativa)).toBeNull();
  });

  it("envio em andamento: sair é recusado até a resposta chegar", async () => {
    let concluir!: (v: unknown) => void;
    const enviar = vi.fn(() => new Promise((r) => (concluir = r)));
    const controle = criarControleVenda({ enviar: enviar as never, gerarChave: () => "chave-1" });

    const envio = controle.finalizar(PAYLOAD, RESUMO);
    expect(motivoBloqueioSaida(controle.tentativa)).toBe(MENSAGEM_SAIDA_ENVIANDO);

    concluir({ id: "venda-1", codigo: "VENDA-1", valorFinal: 10 });
    await envio;
    expect(motivoBloqueioSaida(controle.tentativa)).toBeNull();
  });
});
