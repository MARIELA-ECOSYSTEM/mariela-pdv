/**
 * Item 4 — prévias oficiais dos pagamentos no cartão (POST /pdv/pagamentos/previa), uma por combinação
 * (forma, valor, adquirente, bandeira, parcelas). Resultados guardados por chave do pedido: voltar a uma combinação já
 * calculada não refaz a consulta. Enquanto a vendedora digita, a consulta espera um instante (sem uma requisição por
 * tecla) — e, nesse meio-tempo, a linha conta como "calculando" (a venda não pode ser conferida).
 *
 * `invalidar()` descarta tudo e recalcula — usado em "Tentar novamente" e quando a venda volta com 409
 * `ACRESCIMO_NAO_CONFIRMADO` (a configuração mudou entre a prévia e a confirmação).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { MENSAGEM_PREVIA_INDISPONIVEL, type PedidoDaLinha } from "@/lib/previa-pagamento";
import { ehFalhaDeConexao, PdvHttpError } from "@/services/api/client";
import type { PdvPagamentosPort } from "@/services/ports";
import type { PdvEstadoPrevia } from "@/types/previa";

/** Espera depois da última alteração antes de consultar. */
export const ESPERA_PREVIA_MS = 300;

/** Mensagem para a vendedora: a recusa do Backend como veio (ex.: "Crédito em 5x não está configurado…"). */
export function mensagemDaFalhaDePrevia(error: unknown): string {
  if (error instanceof PdvHttpError) {
    if (ehFalhaDeConexao(error)) return MENSAGEM_PREVIA_INDISPONIVEL;
    return error.message || MENSAGEM_PREVIA_INDISPONIVEL;
  }
  return error instanceof Error && error.message ? error.message : MENSAGEM_PREVIA_INDISPONIVEL;
}

export function usePreviasPagamento(
  pedidos: PedidoDaLinha[],
  porta: Pick<PdvPagamentosPort, "previa">,
  esperaMs = ESPERA_PREVIA_MS,
): { estados: Record<string, PdvEstadoPrevia>; invalidar: () => void } {
  const [estados, setEstados] = useState<Record<string, PdvEstadoPrevia>>({});
  const cacheRef = useRef<Record<string, PdvEstadoPrevia>>({});
  const geracaoRef = useRef(0);
  const [geracao, setGeracao] = useState(0);
  const pedidosRef = useRef(pedidos);
  pedidosRef.current = pedidos;
  const chaves = [...new Set(pedidos.map((p) => p.chave))].sort().join("\n");

  useEffect(() => {
    const faltando = new Map<string, PedidoDaLinha>();
    for (const p of pedidosRef.current) if (!cacheRef.current[p.chave]) faltando.set(p.chave, p);
    if (faltando.size === 0) return;
    const minhaGeracao = geracaoRef.current;
    const definir = (chave: string, estado: PdvEstadoPrevia) => {
      if (geracaoRef.current !== minhaGeracao) return;
      cacheRef.current = { ...cacheRef.current, [chave]: estado };
      setEstados(cacheRef.current);
    };
    const timer = setTimeout(() => {
      for (const [chave, { pedido }] of faltando) {
        if (cacheRef.current[chave]) continue;
        definir(chave, { estado: "carregando" });
        porta.previa(pedido).then(
          (previa) => definir(chave, { estado: "ok", previa }),
          (error: unknown) =>
            definir(chave, { estado: "erro", mensagem: mensagemDaFalhaDePrevia(error) }),
        );
      }
    }, esperaMs);
    return () => clearTimeout(timer);
  }, [chaves, geracao, porta, esperaMs]);

  const invalidar = useCallback(() => {
    geracaoRef.current += 1;
    cacheRef.current = {};
    setEstados({});
    setGeracao((n) => n + 1);
  }, []);

  return { estados, invalidar };
}
