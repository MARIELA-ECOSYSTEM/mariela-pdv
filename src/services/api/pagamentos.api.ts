/**
 * Endpoints reais de configuração de pagamento (somente leitura):
 *   GET /api/v1/pdv/pagamentos/formas        → { data: RegraFormaPagamento[] }
 *   GET /api/v1/pdv/pagamentos/adquirentes   → { data: AdquirentePdv[] }
 * (PdvApiClient já desembrulha `.data`.)
 *
 * Fase 5.2 — as formas são a lista FECHADA do Backend (Fase 5.1): objetos
 * `{ codigo, rotulo, exigeAdquirente, parcelasMax, troco, gaveta }`, nunca mais
 * `string[]`. `normalizarFormas` aceita só os cinco códigos conhecidos; uma
 * resposta sem nenhum deles (ex.: Backend antigo, que devolvia textos) é
 * tratada como ERRO — a tela mostra "Tentar novamente" em vez de oferecer
 * formas que o Backend recusaria.
 *
 * As adquirentes já vêm no formato de `PdvAdquirente` (`AdquirentePdv`):
 * `{ id, nome, modalidades: { debito, credito } }` — só ativas e com tarifa.
 */
import { PDV_API_PREFIX } from "@/config/pdv.config";
import { normalizarFormas } from "@/lib/pagamento";
import { PdvApiClient } from "./client";
import type { PdvPagamentosPort } from "@/services/ports";
import type { PdvAdquirente } from "@/types/adquirente";
import type { PdvFormaPagamento } from "@/types/pagamento";

export const MENSAGEM_FORMAS_INVALIDAS =
  "As formas de pagamento vieram num formato inesperado. Verifique se o sistema está atualizado.";

export const pagamentosApi: PdvPagamentosPort = {
  async listarFormas(): Promise<PdvFormaPagamento[]> {
    const resposta = await PdvApiClient.get<unknown>(`${PDV_API_PREFIX}/pagamentos/formas`);
    const formas = normalizarFormas(resposta);
    if (formas.length === 0) throw new Error(MENSAGEM_FORMAS_INVALIDAS);
    return formas;
  },
  listarAdquirentes(): Promise<PdvAdquirente[]> {
    return PdvApiClient.get<PdvAdquirente[]>(`${PDV_API_PREFIX}/pagamentos/adquirentes`);
  },
};
