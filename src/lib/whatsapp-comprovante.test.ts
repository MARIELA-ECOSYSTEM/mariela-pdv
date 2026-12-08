/**
 * G.5 — telefone, mensagem e link do WhatsApp (funções puras, dados fictícios).
 * Nenhum link é aberto aqui.
 */
import { describe, expect, it } from "vitest";
import { montarModeloComprovante, type ModeloComprovante } from "@/lib/comprovante";
import type { PdvClienteComprovante, PdvVendaCriada } from "@/types/venda";
import {
  montarLinkWhatsappComprovante,
  montarMensagemComprovante,
  normalizarTelefoneWhatsapp,
} from "./whatsapp-comprovante";

function venda(extra: Partial<PdvVendaCriada> = {}): PdvVendaCriada {
  return {
    id: "v1",
    codigo: "VENDA-TESTE-0001",
    numero: "000001",
    dataVenda: "2026-12-07T19:46:00.000Z",
    status: "concluida",
    clienteId: "c1",
    clienteNome: "Cliente Fictícia",
    vendedorNome: "Vendedora Teste",
    itens: [
      {
        nome: "Vestido Midi",
        cor: "Lilás",
        tamanho: "M",
        quantidade: 1,
        precoOriginal: 638.9,
        precoPraticado: 638.9,
        emPromocao: false,
        descontoItem: 0,
        subtotal: 638.9,
      },
    ],
    valorBruto: 638.9,
    descontoPromocional: 0,
    descontoVenda: 0,
    descontoTotal: 0,
    valorFinal: 638.9,
    valorPago: 238.9,
    valorPendente: 400,
    pagamentos: [{ forma: "PIX", valor: 238.9, parcelas: 1, modalidade: null }],
    parcelas: [{ numero: 1, total: 1, valor: 400, vencimento: "2027-01-06T15:00:00.000Z" }],
    ...extra,
  };
}

const CLIENTE: PdvClienteComprovante = {
  id: "c1",
  codigo: "CLI-0001",
  nome: "Cliente Fictícia",
  telefone: "(11) 98812-4410",
};

function modelo(
  v: Partial<PdvVendaCriada> = {},
  c: PdvClienteComprovante | null = CLIENTE,
): ModeloComprovante {
  const m = montarModeloComprovante(venda(v), c);
  expect(m).not.toBeNull();
  return m!;
}

/** Modelo com outro telefone, sem passar pelo resto das regras. */
const comTelefone = (telefone: string | null) =>
  modelo({}, telefone === null ? { ...CLIENTE, telefone: undefined } : { ...CLIENTE, telefone });

describe("normalização do telefone (regra brasileira)", () => {
  it("(11) 98812-4410 vira 5511988124410", () => {
    expect(normalizarTelefoneWhatsapp("(11) 98812-4410")).toEqual({
      valido: true,
      numero: "5511988124410",
    });
  });

  it("com +55 (ou 55 sem +) não duplica o DDI", () => {
    expect(normalizarTelefoneWhatsapp("+55 (11) 98812-4410")).toEqual({
      valido: true,
      numero: "5511988124410",
    });
    expect(normalizarTelefoneWhatsapp("5511988124410")).toEqual({
      valido: true,
      numero: "5511988124410",
    });
  });

  it("fixo com 10 dígitos é aceito", () => {
    expect(normalizarTelefoneWhatsapp("(83) 3222-1234")).toEqual({
      valido: true,
      numero: "558332221234",
    });
  });

  it("11 dígitos começando com 55 é DDD 55 (RS), não DDI", () => {
    expect(normalizarTelefoneWhatsapp("(55) 99123-4567")).toEqual({
      valido: true,
      numero: "5555991234567",
    });
  });

  it("DDD inexistente é recusado", () => {
    const r = normalizarTelefoneWhatsapp("(20) 98812-4410");
    expect(r.valido).toBe(false);
    expect(!r.valido && r.motivo).toMatch(/DDD/);
  });

  it("celular sem o nono dígito é recusado (o dígito nunca é inventado)", () => {
    const r = normalizarTelefoneWhatsapp("(11) 8812-4410");
    expect(r.valido).toBe(false);
    expect(!r.valido && r.motivo).toMatch(/nono dígito/);
  });

  it("celular de 9 dígitos que não começa com 9 é recusado", () => {
    expect(normalizarTelefoneWhatsapp("(11) 88812-4410").valido).toBe(false);
  });

  it("telefone estrangeiro é recusado — o país nunca é adivinhado", () => {
    for (const t of ["+1 415 555 2671", "+351 912 345 678", "+44 20 7946 0958", "+5"]) {
      expect(normalizarTelefoneWhatsapp(t).valido, t).toBe(false);
    }
  });

  it("ausente, vazio ou só espaços é recusado com motivo claro", () => {
    for (const t of [null, undefined, "", "   "]) {
      expect(normalizarTelefoneWhatsapp(t)).toEqual({
        valido: false,
        motivo: "Cliente sem telefone cadastrado.",
      });
    }
  });

  it("letras, ramais e símbolos são recusados", () => {
    for (const t of [
      "(11) 98812-4410 ramal 12",
      "(11) 98812-4410 r. 12",
      "(11) 98812-441O",
      "11 98812-4410 #12",
      "11 98812-4410 x12",
      "(11) 98812-4410 1234",
    ]) {
      expect(normalizarTelefoneWhatsapp(t).valido, t).toBe(false);
    }
  });

  it("tamanhos errados são recusados", () => {
    for (const t of ["98812-4410", "123", "(11) 98812-44100", "55 11 98812-44100"]) {
      expect(normalizarTelefoneWhatsapp(t).valido, t).toBe(false);
    }
  });
});

describe("mensagem", () => {
  it("contém loja, número da venda e valor — exatamente no padrão aprovado", () => {
    const msg = montarMensagemComprovante(modelo())!;
    expect(msg).toBe(
      [
        "Olá! Aqui é da MARIELA — Moda Feminina.",
        "",
        `Segue o comprovante da sua compra nº 000001, no valor de ${new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(638.9)}.`,
        "",
        "Vou anexar o PDF do comprovante nesta conversa.",
        "",
        "Obrigada pela preferência!",
      ].join("\n"),
    );
    expect(msg).toMatch(/R\$\s*638,90/);
  });

  it("não contém nome, telefone, código do cliente, itens, parcelas ou saldo", () => {
    const msg = montarMensagemComprovante(modelo())!;
    for (const proibido of [
      "Cliente Fictícia",
      "Fictícia",
      "98812",
      "4410",
      "CLI-0001",
      "Vestido",
      "Lilás",
      "400,00",
      "238,90",
      "PIX",
      "parcela",
      "saldo",
    ]) {
      expect(msg.toLowerCase(), proibido).not.toContain(proibido.toLowerCase());
    }
  });

  it("venda sem número usa o código", () => {
    expect(montarMensagemComprovante(modelo({ numero: undefined }))).toContain(
      "compra nº VENDA-TESTE-0001,",
    );
    expect(montarMensagemComprovante(modelo({ numero: "  " }))).toContain(
      "compra nº VENDA-TESTE-0001,",
    );
  });

  it("sem número e sem código: nenhuma mensagem", () => {
    const m = modelo();
    expect(
      montarMensagemComprovante({ ...m, venda: { ...m.venda, numero: null, codigo: "" } }),
    ).toBe(null);
  });
});

describe("link wa.me", () => {
  it("válido: https://wa.me/55DDDNUMERO?text=mensagem codificada", () => {
    const r = montarLinkWhatsappComprovante(modelo());
    expect(r.valido).toBe(true);
    if (!r.valido) return;
    expect(r.numero).toBe("5511988124410");
    expect(r.url.startsWith("https://wa.me/5511988124410?text=")).toBe(true);
    const texto = r.url.slice("https://wa.me/5511988124410?text=".length);
    expect(texto).toBe(encodeURIComponent(r.mensagem));
    expect(decodeURIComponent(texto)).toBe(r.mensagem);
  });

  it("acentos, travessão, R$, quebras de linha, &, ? e # ficam codificados", () => {
    const m = modelo({ numero: "A&B?C#D" });
    const r = montarLinkWhatsappComprovante(m);
    expect(r.valido).toBe(true);
    if (!r.valido) return;
    const texto = r.url.split("?text=")[1]!;
    // Um único "?" (o do parâmetro) e nenhum caractere especial cru no texto.
    expect(r.url.split("?")).toHaveLength(2);
    expect(texto).not.toMatch(/[\s&?#$—áéí\n]/);
    for (const trecho of ["%C3%A1", "%E2%80%94", "R%24", "%0A%0A", "%26", "%3F", "%23", "%C3%A9"]) {
      expect(texto, trecho).toContain(trecho);
    }
    expect(decodeURIComponent(texto)).toBe(r.mensagem);
    expect(r.mensagem).toContain("nº A&B?C#D,");
  });

  it("cliente não identificado (consumidor final) é recusado", () => {
    const r = montarLinkWhatsappComprovante(modelo({ clienteId: null, clienteNome: undefined }));
    expect(r).toEqual({ valido: false, motivo: "Venda sem cliente identificado." });
  });

  it("clienteId divergente: o modelo não traz o telefone e o link é recusado", () => {
    const m = modelo({}, { ...CLIENTE, id: "c2" });
    expect(m.cliente.telefone).toBeNull();
    expect(montarLinkWhatsappComprovante(m)).toEqual({
      valido: false,
      motivo: "Cliente sem telefone cadastrado.",
    });
  });

  it("sem cópia do cliente: link recusado", () => {
    expect(montarLinkWhatsappComprovante(modelo({}, null)).valido).toBe(false);
  });

  it("telefone ausente ou inválido: link recusado com o motivo", () => {
    expect(montarLinkWhatsappComprovante(comTelefone(null))).toEqual({
      valido: false,
      motivo: "Cliente sem telefone cadastrado.",
    });
    const r = montarLinkWhatsappComprovante(comTelefone("(20) 98812-4410"));
    expect(r.valido).toBe(false);
    expect(!r.valido && r.motivo).toMatch(/DDD/);
  });

  it("venda sem número e sem código é recusada", () => {
    const m = modelo();
    const r = montarLinkWhatsappComprovante({
      ...m,
      venda: { ...m.venda, numero: null, codigo: "" },
    });
    expect(r.valido).toBe(false);
  });

  it("modelo ausente é recusado", () => {
    expect(montarLinkWhatsappComprovante(null).valido).toBe(false);
  });
});
