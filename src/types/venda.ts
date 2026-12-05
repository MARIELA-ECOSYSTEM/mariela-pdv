import type { PdvItemCarrinho } from "./carrinho";
import type { PdvDesconto } from "./desconto";

/**
 * `forma` é string livre por contrato do backend — não transformar em enum
 * fechado no frontend.
 *
 * `parcelas`, `tarifa` e `valorLiquido` existem apenas no estado local: a
 * tarifa da adquirente e as regras de parcelamento são configuradas no
 * Backoffice e chegarão pela API. O frontend nunca calcula tarifa e, enquanto
 * o contrato de venda não receber esses campos, envia somente `forma` e `valor`.
 */
export interface PdvPagamentoLinha {
  /** Identificador local da linha (apenas UI). Não é enviado ao backend. */
  id: string;
  forma: string;
  valor: number;
  /** Quantidade de parcelas no crédito (1 quando à vista). */
  parcelas?: number | undefined;
  /**
   * Adquirente (maquininha) escolhida pelo operador. A lista de adquirentes é
   * configuração do Backoffice — o frontend não mantém lista fixa.
   */
  adquirenteId?: string | undefined;

  /** Tarifa da maquininha informada pelo backend — nunca calculada aqui. */
  tarifa?: number | null | undefined;
  /** Valor líquido informado pelo backend — nunca calculado aqui. */
  valorLiquido?: number | null | undefined;
}

/**
 * - `erro`: o backend RESPONDEU recusando (4xx) — a venda comprovadamente não foi criada.
 * - `desconhecida`: sem resposta conclusiva (timeout, rede, 5xx) — a venda PODE ter sido criada.
 * - `conflito`: o backend informou que esta idempotencyKey já registrou uma venda
 *   DIFERENTE — ou seja, a tentativa anterior FOI registrada.
 */
export type PdvVendaEstado =
  "rascunho" | "processando" | "em_pagamento" | "concluida" | "erro" | "desconhecida" | "conflito";

/**
 * Corpo de POST /api/v1/pdv/vendas (espelha CriarVendaPdvDto).
 * O frontend envia intenção: itens, quantidades, desconto, pagamentos e cliente.
 * NÃO envia preço, total nem troco — o backend é a autoridade sobre valores,
 * estoque e regras de negócio.
 *
 * Item espelha exatamente `ItemVendaPdvDto`: `varianteId`/`tamanhoId` são
 * obrigatórios (nunca fabricados no frontend — vêm do carrinho, que por sua
 * vez só os aceita de um `PdvProdutoVariante`/`PdvProdutoTamanho` reais).
 *
 * `desconto`/`descontoVenda` usam o vocabulário do frontend (`PdvDesconto`,
 * tipo "percentual"|"monetario") — a tradução para o formato real do backend
 * (`{tipo: "percentual"|"valor", valor}`, `desconto-pdv.dto.ts`) acontece em
 * `services/api/vendas.api.ts`, mesmo padrão de tradução já usado em
 * `auth.api.ts`/`produtos.api.ts`. Enviar a INTENÇÃO bruta do operador (não
 * um valor em R$ pré-calculado no frontend) deixa o backend recalcular contra
 * o preço real dele, na mesma ordem que já usa (bruto do item → desconto do
 * item → subtotal do item → soma = subtotal da venda → desconto da venda
 * sobre esse subtotal — `VendasService.criar`, confirmado linha a linha).
 *
 * `pagamentos` nunca inclui uma linha "Fiado": ela representa saldo NÃO
 * recebido no ato, então é excluída do array antes do envio (ver
 * `routes/index.tsx`) — o próprio `valorPendente` do backend (valorFinal
 * menos os pagamentos reais) já cobre esse saldo, e `totalParcelas` informa
 * em quantas parcelas ele deve ser dividido.
 */
export interface PdvVendaPayload {
  clienteId?: string | undefined;
  /** Nome de campo do backend é `descontoVenda`, não `desconto`. Omitido quando zero. */
  descontoVenda?: PdvDesconto | undefined;
  itens: Array<{
    produtoId: string;
    varianteId: string;
    tamanhoId: string;
    quantidade: number;
    /** Desconto sobre o preço praticado desta linha. Omitido quando zero. */
    desconto?: PdvDesconto | undefined;
  }>;
  /** Nunca inclui a linha local "Fiado" — ver nota acima. */
  pagamentos: Array<{
    forma: string;
    valor: number;
    parcelas?: number | undefined;
    /** Só em débito/crédito — com o `adquirenteId` real (GET /pdv/pagamentos/adquirentes). */
    modalidade?: "debito" | "credito" | undefined;
    adquirenteId?: string | undefined;
  }>;
  /** Quantidade de parcelas para dividir o saldo pendente (Fiado), quando houver. */
  totalParcelas?: number | undefined;
}

/** G.2 — item como REGISTRADO pelo backend (cópia gravada na venda; nunca o carrinho local). */
export interface PdvVendaItemRegistrado {
  produtoId?: string | undefined;
  codProduto?: string | undefined;
  nome: string;
  cor?: string | null | undefined;
  tamanho?: string | null | undefined;
  quantidade: number;
  precoOriginal?: number | undefined;
  precoPraticado: number;
  emPromocao?: boolean | undefined;
  descontoItem?: number | undefined;
  subtotal: number;
}

/** G.2 — pagamento recebido no ato, como registrado (o Fiado nunca aparece aqui). */
export interface PdvVendaPagamentoRegistrado {
  forma: string;
  valor: number;
  parcelas?: number | undefined;
  modalidade?: "dinheiro" | "pix" | "debito" | "credito" | null | undefined;
  dataPagamento?: string | undefined;
}

/** G.2 — parcela do saldo pendente (Fiado), como registrada. Datas em ISO 8601. */
export interface PdvVendaParcelaRegistrada {
  numero: number;
  total: number;
  valor: number;
  vencimento: string;
  pagoEm?: string | null | undefined;
}

/**
 * Resposta de POST /api/v1/pdv/vendas (a Venda serializada pelo backend).
 * `codigo`/`valorFinal` são a confirmação oficial exibida à vendedora; os
 * demais campos (G.2) são os dados REGISTRADOS usados pelo comprovante —
 * todos opcionais aqui porque o contrato HTTP não muda e o PDV não exige
 * nenhum deles para concluir a venda.
 */
export interface PdvVendaCriada {
  id: string;
  codigo?: string | undefined;
  valorFinal?: number | undefined;
  status?: string | undefined;
  /** Número de exibição (6 dígitos). */
  numero?: string | undefined;
  /** ISO 8601. */
  dataVenda?: string | undefined;
  clienteId?: string | null | undefined;
  clienteNome?: string | undefined;
  vendedorNome?: string | undefined;
  caixaCodigo?: string | null | undefined;
  itens?: PdvVendaItemRegistrado[] | undefined;
  valorBruto?: number | undefined;
  descontoPromocional?: number | undefined;
  descontoVenda?: number | undefined;
  descontoTotal?: number | undefined;
  valorPago?: number | undefined;
  valorPendente?: number | undefined;
  formaPagamento?: string | undefined;
  totalParcelas?: number | undefined;
  pagamentos?: PdvVendaPagamentoRegistrado[] | undefined;
  parcelas?: PdvVendaParcelaRegistrada[] | undefined;
}

/**
 * G.2 — cópia MÍNIMA do cliente no momento da finalização, para o comprovante
 * (o cliente da tela é limpo em "Nova venda"). Só o necessário: nada além disto.
 */
export interface PdvClienteComprovante {
  id: string;
  codigo?: string | undefined;
  nome: string;
  telefone?: string | undefined;
}

/** Estado local da tentativa de venda (somente frontend). */
export interface PdvVendaTentativa {
  /** Reutilizada em TODA repetição da mesma intenção de venda (ver controle-venda.ts). */
  idempotencyKey: string;
  estado: PdvVendaEstado;
  mensagemErro?: string | undefined;
  itens?: PdvItemCarrinho[] | undefined;
  /** Total calculado no cliente apenas para exibição. */
  total?: number | undefined;
  vendaId?: string | undefined;
  /** Código oficial devolvido pelo backend. */
  codigo?: string | undefined;
  /** Valor final oficial devolvido pelo backend. */
  valorFinal?: number | undefined;
  /** G.2 — dados da venda REGISTRADA pelo backend (só em `concluida`), para o comprovante. */
  vendaConfirmada?: PdvVendaCriada | undefined;
  /** G.2 — cópia mínima do cliente desta tentativa (independe do estado da tela). */
  cliente?: PdvClienteComprovante | undefined;
  /**
   * Resultado de uma tentativa anterior AINDA não resolvida com esta mesma
   * chave: `desconhecida` (pode ter sido registrada) ou `conflito` (foi
   * registrada com outros itens). Ausente = nada pendente de verificação.
   */
  pendencia?: "desconhecida" | "conflito" | undefined;
}
