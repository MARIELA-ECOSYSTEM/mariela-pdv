/**
 * Portas (interfaces) da camada de dados do MARIELA PDV.
 *
 * A interface consome SOMENTE estas portas. Existem duas implementações:
 *   - mock  (src/services/mock/*)  — dados locais de apresentação
 *   - api   (src/services/api/*)   — HTTP contra o mariela-backend
 *
 * A troca é feita por configuração (VITE_PDV_DATA_SOURCE), sem reescrever
 * componentes de interface. Nenhuma porta declara operação que não exista no
 * backend real (não há criar cliente, listar variantes ou listar minhas vendas).
 */
import type { PdvAdquirente } from "@/types/adquirente";
import type { PdvBuscaParams, PdvPagina } from "@/types/api";
import type { PdvLoginPayload, PdvVendedor } from "@/types/auth";
import type { PdvCaixa } from "@/types/caixa";
import type { PdvCliente, PdvClienteCadastro } from "@/types/cliente";
import type { PdvFormaPagamento } from "@/types/pagamento";
import type { PdvPreviaPagamento, PdvPreviaPedido } from "@/types/previa";
import type { PdvProduto } from "@/types/produto";
import type { PdvVendaCriada, PdvVendaPayload } from "@/types/venda";

export interface PdvAuthPort {
  /** POST /api/v1/pdv/auth/login */
  login(payload: PdvLoginPayload): Promise<PdvVendedor>;
  /** POST /api/v1/pdv/auth/logout */
  logout(): Promise<void>;
  /** GET /api/v1/pdv/auth/me */
  me(): Promise<PdvVendedor>;
}

export interface PdvCaixaPort {
  /** GET /api/v1/pdv/caixa/atual — null quando não há caixa aberto. */
  atual(): Promise<PdvCaixa | null>;
  /** POST /api/v1/pdv/caixa/abertura */
  abrir(valorAbertura: number): Promise<PdvCaixa>;
}

export interface PdvProdutosPort {
  /** GET /api/v1/pdv/produtos?busca=&page=&limit= — uma página do catálogo. */
  listar(params?: PdvBuscaParams): Promise<PdvPagina<PdvProduto>>;
  /** GET /api/v1/pdv/produtos/:id */
  obter(id: string): Promise<PdvProduto>;
}

export interface PdvClientesPort {
  /** GET /api/v1/pdv/clientes — envelope { data, meta }. */
  listar(params?: PdvBuscaParams): Promise<PdvCliente[]>;
  /**
   * Item 3 do backlog — POST /api/v1/pdv/clientes: cadastra e devolve o cliente
   * no mesmo formato da busca. Telefone já cadastrado → 409 (`PdvHttpError`).
   */
  criar(payload: PdvClienteCadastro): Promise<PdvCliente>;
}

export interface PdvPagamentosPort {
  /**
   * GET /api/v1/pdv/pagamentos/formas — a lista FECHADA de formas (Fase 5.1):
   * `{ codigo, rotulo, exigeAdquirente, parcelasMax, troco, gaveta }`.
   */
  listarFormas(): Promise<PdvFormaPagamento[]>;
  /** GET /api/v1/pdv/pagamentos/adquirentes — ativas, com modalidades, parcelamentos e bandeiras autorizados. */
  listarAdquirentes(): Promise<PdvAdquirente[]>;
  /**
   * Item 4 — POST /api/v1/pdv/pagamentos/previa: valor original, acréscimo e total cobrado da cliente para a
   * combinação pedida (nunca o percentual). Resposta validada contra o pedido (`lerPrevia`). Nada é gravado.
   */
  previa(pedido: PdvPreviaPedido): Promise<PdvPreviaPagamento>;
}

export interface PdvVendasPort {
  /**
   * POST /api/v1/pdv/vendas
   * A mesma idempotencyKey deve ser reutilizada em retries da MESMA tentativa.
   */
  criar(payload: PdvVendaPayload, idempotencyKey: string): Promise<PdvVendaCriada>;
}

export interface PdvDataSource {
  readonly kind: "mock" | "api";
  auth: PdvAuthPort;
  caixa: PdvCaixaPort;
  produtos: PdvProdutosPort;
  clientes: PdvClientesPort;
  pagamentos: PdvPagamentosPort;
  vendas: PdvVendasPort;
}
