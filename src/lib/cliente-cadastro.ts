/**
 * Item 3 do backlog — validação do cadastro rápido de cliente no PDV.
 *
 * Espelha as regras JÁ existentes no backend (`CriarClienteDto` + `ClientesService.criar`), só para avisar a vendedora
 * antes do envio. O backend continua sendo a autoridade (inclusive da duplicidade de telefone, que só ele conhece).
 * Nenhuma regra nova: nome obrigatório (até 120), telefone com DDD + número (10 ou 11 dígitos, até 20 caracteres
 * digitados), data de nascimento opcional em ISO, observação opcional (até 400).
 */
import type { PdvClienteCadastro } from "@/types/cliente";

export const NOME_CLIENTE_MAXIMO = 120;
export const TELEFONE_CLIENTE_MAXIMO = 20;
export const OBSERVACAO_CLIENTE_MAXIMO = 400;
const DIGITOS_TELEFONE_VALIDOS = [10, 11];

export interface ValoresCadastroCliente {
  nome: string;
  telefone: string;
  dataNascimento: string;
  observacao: string;
}

export type CampoCadastroCliente = keyof ValoresCadastroCliente;
export type ErrosCadastroCliente = Partial<Record<CampoCadastroCliente, string>>;

export const VALORES_CADASTRO_VAZIO: ValoresCadastroCliente = {
  nome: "",
  telefone: "",
  dataNascimento: "",
  observacao: "",
};

export function digitosDoTelefone(telefone: string): string {
  return telefone.replace(/\D/g, "");
}

function dataIsoValida(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const data = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}

/** Erros por campo (vazio = pode enviar) e o corpo pronto para `POST /pdv/clientes` (opcionais vazios omitidos). */
export function validarCadastroCliente(valores: ValoresCadastroCliente): {
  erros: ErrosCadastroCliente;
  payload: PdvClienteCadastro;
} {
  const nome = valores.nome.trim();
  const telefone = valores.telefone.trim();
  const dataNascimento = valores.dataNascimento.trim();
  const observacao = valores.observacao.trim();
  const erros: ErrosCadastroCliente = {};

  if (!nome) erros.nome = "Informe o nome da cliente.";
  else if (nome.length > NOME_CLIENTE_MAXIMO)
    erros.nome = `Máximo de ${NOME_CLIENTE_MAXIMO} caracteres.`;

  if (!telefone) erros.telefone = "Informe o telefone (WhatsApp) com DDD.";
  else if (telefone.length > TELEFONE_CLIENTE_MAXIMO)
    erros.telefone = `Máximo de ${TELEFONE_CLIENTE_MAXIMO} caracteres.`;
  else if (!DIGITOS_TELEFONE_VALIDOS.includes(digitosDoTelefone(telefone).length))
    erros.telefone = "Informe DDD + número (10 ou 11 dígitos).";

  if (dataNascimento && !dataIsoValida(dataNascimento))
    erros.dataNascimento = "Data de nascimento inválida.";

  if (observacao.length > OBSERVACAO_CLIENTE_MAXIMO)
    erros.observacao = `Máximo de ${OBSERVACAO_CLIENTE_MAXIMO} caracteres.`;

  return {
    erros,
    payload: {
      nome,
      telefone,
      ...(dataNascimento ? { dataNascimento } : {}),
      ...(observacao ? { observacao } : {}),
    },
  };
}

/**
 * Pré-preenchimento a partir do que foi digitado na busca: só dígitos/máscara de telefone → telefone; senão → nome.
 * Evita a vendedora digitar de novo o que acabou de procurar.
 */
export function valoresIniciaisDaBusca(busca: string): ValoresCadastroCliente {
  const termo = busca.trim();
  if (!termo) return VALORES_CADASTRO_VAZIO;
  const pareceTelefone = /^[\d\s()+.-]+$/.test(termo) && digitosDoTelefone(termo).length >= 8;
  return pareceTelefone
    ? { ...VALORES_CADASTRO_VAZIO, telefone: termo }
    : { ...VALORES_CADASTRO_VAZIO, nome: termo };
}
