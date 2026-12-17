import type { PdvItemCarrinho } from "./carrinho";
import type { PdvDesconto } from "./desconto";
import type { CodigoFormaPagamento } from "./pagamento";

/**
 * Linha de pagamento da tela (Fase 5.2). `forma` é um dos cinco códigos
 * fechados (`types/pagamento.ts`) — nunca texto livre.
 *  - DINHEIRO: `valor` é o RECEBIDO da cliente (o troco sai dele);
 *  - CARTAO_DE_DEBITO/CREDITO: `adquirenteId` e, no crédito, `parcelas`;
 *  - FIADO: `valor` é o saldo a receber e `parcelas` (1 a 12) o seu parcelamento.
 * A tarifa é aplicada pelo Backend; o PDV não a calcula.
 */
export interface PdvPagamentoLinha {
  /** Identificador local da linha (apenas UI). Não é enviado ao backend. */
  id: string;
  forma: CodigoFormaPagamento;
  valor: number;
  /** Crédito: parcelas da adquirente. FIADO: 1 a 12. Demais: 1. */
  parcelas?: number | undefined;
  /** Maquininha (só cartões) — da lista de GET /pdv/pagamentos/adquirentes. */
  adquirenteId?: string | undefined;
}

/**
 * - `erro`: o backend RESPONDEU recusando (4xx) — a venda comprovadamente não foi criada.
 * - `desconhecida`: sem resposta conclusiva (timeout, rede, 5xx) — a venda PODE ter sido criada.
 * - `conflito`: o backend informou que esta idempotencyKey já registrou uma venda
 *   com dados DIFERENTES — ou seja, a tentativa anterior FOI registrada (409
 *   `IDEMPOTENCY_KEY_CONFLICT`, com a venda gravada em `vendaRegistrada`).
 * - `alterada` (Correção D1): a vendedora mudou a venda depois de uma tentativa
 *   sem confirmação — NADA foi enviado; ela decide entre repetir a original ou
 *   registrar a tela como nova venda.
 * - `registrada_divergente` (Correção D1): o backend devolveu como registrada uma
 *   venda cujos pagamentos não correspondem aos enviados — nunca "concluída".
 */
export type PdvVendaEstado =
  | "rascunho"
  | "processando"
  | "em_pagamento"
  | "concluida"
  | "erro"
  | "desconhecida"
  | "conflito"
  | "alterada"
  | "registrada_divergente";

/**
 * Correção D1 — resumo da venda JÁ gravada sob a chave, enviado pelo backend no
 * 409 `IDEMPOTENCY_KEY_CONFLICT` (`detalhes.vendaRegistrada`). Só leitura.
 */
export interface PdvVendaRegistradaResumo {
  codigo: string;
  formaPagamento?: string | undefined;
  valorFinal?: number | undefined;
  valorPago?: number | undefined;
  valorPendente?: number | undefined;
  parcelasFiado?: number | undefined;
  clienteNome?: string | undefined;
  pagamentos: Array<{ forma: string; valor: number }>;
}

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
 * `pagamentos` (Fase 5.1/5.2) espelha `PagamentoVendaPdvDto`: as linhas somam
 * EXATAMENTE o valor final, e o saldo que a cliente fica devendo é a linha
 * `FIADO` (no máximo uma), com as suas `parcelas`. Não existem `modalidade` nem
 * `totalParcelas` — ver `montarPagamentosParaEnvio` (`lib/pagamento.ts`).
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
  pagamentos: Array<{
    forma: CodigoFormaPagamento;
    valor: number;
    /** Crédito: parcelas da adquirente. FIADO: 1 a 12. Débito: 1. */
    parcelas?: number | undefined;
    /** Só nos cartões — o `adquirenteId` real (GET /pdv/pagamentos/adquirentes). */
    adquirenteId?: string | undefined;
  }>;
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

/**
 * G.2 — pagamento recebido no ato, como registrado (o Fiado nunca aparece aqui:
 * vira `valorPendente` e `parcelas`). `forma` é o código; em registros antigos
 * pode vir o texto histórico (o comprovante mostra o rótulo ou esse texto).
 */
export interface PdvVendaPagamentoRegistrado {
  forma: string;
  valor: number;
  parcelas?: number | undefined;
  adquirenteId?: string | null | undefined;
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
  // Fase 8.3 (F-12) — sem `totalParcelas`: as parcelas do saldo são as próprias `parcelas` registradas.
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
  /**
   * Correção D1 — cópia do corpo ENVIADO no primeiro envio desta chave. Todo
   * reenvio com a mesma chave manda exatamente este payload (nunca a tela editada).
   */
  payloadOriginal?: PdvVendaPayload | undefined;
  /** Correção D1 — a venda já gravada sob a chave, quando o backend a informa no 409. */
  vendaRegistrada?: PdvVendaRegistradaResumo | undefined;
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
