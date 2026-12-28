/**
 * Seleção do adaptador de dados do MARIELA PDV.
 *
 * VITE_PDV_DATA_SOURCE=mock (padrão) → dados locais de apresentação
 * VITE_PDV_DATA_SOURCE=api           → mariela-backend via HTTP (VITE_API_URL)
 *
 * Sem fallback silencioso: com a fonte "api" configurada, qualquer falha é
 * propagada como erro; a interface nunca volta ao mock automaticamente.
 *
 * Fase 8.5 (E-02) — o adaptador mock (e os dados fictícios de `src/data`) NUNCA
 * entra no pacote de produção: ele é carregado por import DINÂMICO, só fora do
 * build de produção. `!import.meta.env.PROD` vem PRIMEIRO: é um literal no
 * build de produção, então o ramo e o chunk do mock são eliminados — mesmo
 * padrão do Backoffice (`dependencias-envio.ts`). Produção com a fonte "mock" já
 * é recusada na inicialização (`validarConfiguracaoProducao`). Verificado no CI
 * por `scripts/ci/verificar-bundle-sem-mock.mjs`.
 */
import { PDV_DATA_SOURCE } from "@/config/pdv.config";
import { apiDataSource } from "@/services/api";
import type { PdvDataSource } from "@/services/ports";

let mockCarregado: Promise<PdvDataSource> | null = null;

/** Import dinâmico do mock, uma vez por processo (só existe fora do build de produção). */
function carregarMock(): Promise<PdvDataSource> {
  mockCarregado ??= import("@/services/mock").then((modulo) => modulo.mockDataSource);
  return mockCarregado;
}

/**
 * Mesmas portas do mock, carregado no primeiro uso. Todas as operações das
 * portas já são assíncronas, então a interface não percebe a diferença.
 */
function mockSobDemanda(): PdvDataSource {
  return {
    kind: "mock",
    auth: {
      login: async (payload) => (await carregarMock()).auth.login(payload),
      logout: async () => (await carregarMock()).auth.logout(),
      me: async () => (await carregarMock()).auth.me(),
    },
    caixa: {
      atual: async () => (await carregarMock()).caixa.atual(),
      abrir: async (valorAbertura) => (await carregarMock()).caixa.abrir(valorAbertura),
    },
    produtos: {
      listar: async (params) => (await carregarMock()).produtos.listar(params),
      obter: async (id) => (await carregarMock()).produtos.obter(id),
    },
    clientes: {
      listar: async (params) => (await carregarMock()).clientes.listar(params),
      criar: async (payload) => (await carregarMock()).clientes.criar(payload),
    },
    pagamentos: {
      listarFormas: async () => (await carregarMock()).pagamentos.listarFormas(),
      listarAdquirentes: async () => (await carregarMock()).pagamentos.listarAdquirentes(),
      previa: async (pedido) => (await carregarMock()).pagamentos.previa(pedido),
    },
    vendas: {
      criar: async (payload, chave) => (await carregarMock()).vendas.criar(payload, chave),
    },
  };
}

export const pdvDataSource: PdvDataSource =
  !import.meta.env.PROD && PDV_DATA_SOURCE !== "api" ? mockSobDemanda() : apiDataSource;

export const usandoMock = pdvDataSource.kind === "mock";
