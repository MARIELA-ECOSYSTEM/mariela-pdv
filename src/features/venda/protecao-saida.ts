/**
 * F.7 (V-01) — proteção da venda pendente ao SAIR do PDV.
 *
 * A chave de idempotência e a pendência vivem só na memória da tela (ver
 * `controle-venda.ts`). Sair (logout), recarregar ou fechar a janela as
 * descartaria: refazer a venda geraria uma chave NOVA e, se a anterior tiver
 * sido registrada sem confirmação, a venda ficaria em dobro. Por isso:
 *  - "Sair" é recusado (com o motivo) enquanto houver envio em andamento,
 *    resultado desconhecido ou conflito não resolvido;
 *  - fechar/recarregar a janela pede confirmação do navegador nas mesmas
 *    condições (limite: o texto do aviso é do navegador, e a pessoa ainda
 *    pode confirmar a saída).
 * Nada é persistido: a resolução continua sendo "Tentar novamente" (mesma
 * chave) ou as ações já existentes de conflito.
 */
import type { PdvVendaTentativa } from "@/types/venda";

export const MENSAGEM_SAIDA_ENVIANDO =
  "A venda está sendo registrada agora. Aguarde a confirmação antes de sair.";

export const MENSAGEM_SAIDA_DESCONHECIDA =
  "Há uma venda sem confirmação. Abra a conferência e toque em “Tentar novamente” para confirmá-la antes de sair — sair agora pode fazer a venda ser registrada em dobro.";

export const MENSAGEM_SAIDA_CONFLITO =
  "Esta venda já foi registrada com outros dados. Resolva esta venda (confira no Backoffice ou registre a tela atual como nova venda) antes de sair.";

/** Motivo para NÃO sair agora; `null` = pode sair. */
export function motivoBloqueioSaida(tentativa: PdvVendaTentativa | null): string | null {
  if (!tentativa) return null;
  if (tentativa.estado === "processando") return MENSAGEM_SAIDA_ENVIANDO;
  // Venda registrada (inclusive com pagamento divergente, já exibido): nada pendente desta chave.
  if (tentativa.estado === "concluida" || tentativa.estado === "registrada_divergente") return null;
  if (tentativa.estado === "conflito" || tentativa.pendencia === "conflito") {
    return MENSAGEM_SAIDA_CONFLITO;
  }
  if (tentativa.estado === "desconhecida" || tentativa.pendencia === "desconhecida") {
    return MENSAGEM_SAIDA_DESCONHECIDA;
  }
  // `erro` sem pendência: o backend recusou, nada foi criado — pode sair.
  return null;
}

/**
 * Pede a confirmação do navegador ao fechar/recarregar a janela. Devolve a
 * função que remove o aviso (chamar quando a pendência for resolvida).
 */
export function protegerFechamentoDaJanela(
  alvo: Pick<Window, "addEventListener" | "removeEventListener">,
): () => void {
  const aoSair = (evento: BeforeUnloadEvent) => {
    evento.preventDefault();
    // Navegadores mais antigos exigem `returnValue` preenchido para avisar.
    evento.returnValue = "";
  };
  alvo.addEventListener("beforeunload", aoSair);
  return () => alvo.removeEventListener("beforeunload", aoSair);
}
