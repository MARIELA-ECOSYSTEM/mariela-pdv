import { describe, expect, it } from "vitest";
import {
  VALORES_CADASTRO_VAZIO,
  validarCadastroCliente,
  valoresIniciaisDaBusca,
} from "./cliente-cadastro";

const valido = { ...VALORES_CADASTRO_VAZIO, nome: "Ana Souza", telefone: "(83) 99999-0000" };

describe("validarCadastroCliente (Item 3 — mesmas regras do backend)", () => {
  it("nome e telefone válidos: sem erros; corpo aparado e sem opcionais vazios", () => {
    const r = validarCadastroCliente({ ...valido, nome: "  Ana Souza  ", observacao: "   " });
    expect(r.erros).toEqual({});
    expect(r.payload).toEqual({ nome: "Ana Souza", telefone: "(83) 99999-0000" });
  });

  it("opcionais preenchidos entram no corpo", () => {
    const r = validarCadastroCliente({
      ...valido,
      dataNascimento: "1990-05-10",
      observacao: " Prefere tons claros ",
    });
    expect(r.erros).toEqual({});
    expect(r.payload).toEqual({
      nome: "Ana Souza",
      telefone: "(83) 99999-0000",
      dataNascimento: "1990-05-10",
      observacao: "Prefere tons claros",
    });
  });

  it("obrigatórios: nome vazio/só espaços e telefone vazio", () => {
    expect(validarCadastroCliente({ ...VALORES_CADASTRO_VAZIO, nome: "   " }).erros).toEqual({
      nome: "Informe o nome da cliente.",
      telefone: "Informe o telefone (WhatsApp) com DDD.",
    });
  });

  it("telefone: 10 ou 11 dígitos (com ou sem máscara), até 20 caracteres", () => {
    for (const telefone of ["8399990000", "(83) 99999-0000", "83 9 9999 0000"]) {
      expect(validarCadastroCliente({ ...valido, telefone }).erros).toEqual({});
    }
    for (const telefone of ["99990000", "123456789", "839999900001", "abc"]) {
      expect(validarCadastroCliente({ ...valido, telefone }).erros.telefone).toBe(
        "Informe DDD + número (10 ou 11 dígitos).",
      );
    }
    expect(
      validarCadastroCliente({ ...valido, telefone: "(83) 9 9999-0000 ramal" }).erros.telefone,
    ).toBe("Máximo de 20 caracteres.");
  });

  it("limites e data inválida", () => {
    const r = validarCadastroCliente({
      ...valido,
      nome: "x".repeat(121),
      dataNascimento: "1990-02-30",
      observacao: "x".repeat(401),
    });
    expect(r.erros).toEqual({
      nome: "Máximo de 120 caracteres.",
      dataNascimento: "Data de nascimento inválida.",
      observacao: "Máximo de 400 caracteres.",
    });
    expect(validarCadastroCliente({ ...valido, dataNascimento: "10/05/1990" }).erros).toEqual({
      dataNascimento: "Data de nascimento inválida.",
    });
  });
});

describe("valoresIniciaisDaBusca", () => {
  it("termo com cara de telefone vai para o telefone; texto vai para o nome; vazio não preenche", () => {
    expect(valoresIniciaisDaBusca("(83) 99999-0000")).toEqual({
      ...VALORES_CADASTRO_VAZIO,
      telefone: "(83) 99999-0000",
    });
    expect(valoresIniciaisDaBusca(" Maria Clara ")).toEqual({
      ...VALORES_CADASTRO_VAZIO,
      nome: "Maria Clara",
    });
    expect(valoresIniciaisDaBusca("123")).toEqual({ ...VALORES_CADASTRO_VAZIO, nome: "123" });
    expect(valoresIniciaisDaBusca("   ")).toEqual(VALORES_CADASTRO_VAZIO);
  });
});
