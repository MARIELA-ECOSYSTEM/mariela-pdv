/**
 * Cliente no contrato do PDV (GET e POST /api/v1/pdv/clientes).
 * O contrato do PDV expõe somente estes campos — nenhum campo administrativo
 * do Backoffice deve ser assumido aqui.
 */

export interface PdvCliente {
  id: string;
  codigo?: string | undefined;
  nome: string;
  /** URL da foto do cliente, quando houver. */
  foto?: string | null | undefined;
  telefone?: string | undefined;
}

/**
 * Item 3 do backlog — corpo de POST /api/v1/pdv/clientes (cadastro rápido no
 * atendimento). Só estes campos: `foto` (exige upload) e `endereco` ficam no
 * Backoffice, e o backend recusa qualquer outro campo com 400.
 */
export interface PdvClienteCadastro {
  nome: string;
  /** Como digitado (com ou sem máscara); o backend exige DDD + número (10 ou 11 dígitos). */
  telefone: string;
  /** ISO `YYYY-MM-DD`. */
  dataNascimento?: string | undefined;
  observacao?: string | undefined;
}
