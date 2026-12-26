/**
 * Endpoints reais de clientes:
 *   GET  /api/v1/pdv/clientes  → { data: [...], meta: {...} } (PdvApiClient já desembrulha `.data`)
 *   POST /api/v1/pdv/clientes  → { data: cliente } — Item 3 do backlog: cadastro rápido no atendimento.
 *
 * Edição e exclusão de clientes continuam exclusivas do Backoffice.
 */
import { PDV_API_PREFIX } from "@/config/pdv.config";
import { PdvApiClient } from "./client";
import type { PdvClientesPort } from "@/services/ports";
import type { PdvBuscaParams } from "@/types/api";
import type { PdvCliente, PdvClienteCadastro } from "@/types/cliente";

export const clientesApi: PdvClientesPort = {
  listar(params?: PdvBuscaParams): Promise<PdvCliente[]> {
    const query = params?.busca ? `?busca=${encodeURIComponent(params.busca)}` : "";
    return PdvApiClient.get<PdvCliente[]>(`${PDV_API_PREFIX}/clientes${query}`);
  },
  criar(payload: PdvClienteCadastro): Promise<PdvCliente> {
    // Só os campos aceitos pelo backend; opcionais vazios não são enviados.
    const corpo: PdvClienteCadastro = {
      nome: payload.nome,
      telefone: payload.telefone,
      ...(payload.dataNascimento ? { dataNascimento: payload.dataNascimento } : {}),
      ...(payload.observacao ? { observacao: payload.observacao } : {}),
    };
    return PdvApiClient.post<PdvCliente>(`${PDV_API_PREFIX}/clientes`, corpo);
  },
};
