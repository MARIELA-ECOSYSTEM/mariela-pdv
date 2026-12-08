import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { PREFIXO_WA_ME } from "@/lib/whatsapp-comprovante";

export const MENSAGEM_FALHA_WHATSAPP =
  "Não foi possível abrir o WhatsApp. Verifique se há um navegador ou o WhatsApp instalado e tente de novo.";

/**
 * G.5 — abre a conversa no WhatsApp (aplicativo ou navegador padrão), no mesmo
 * padrão do Backoffice. Só aceita links `https://wa.me/`: no desktop, pelo
 * plugin opener (permissão restrita a `https://wa.me/*` em
 * `src-tauri/capabilities/default.json`); fora do Tauri, numa nova aba.
 *
 * NÃO envia nada (mensagem, arquivo ou mídia) e não faz requisição: a
 * vendedora revisa, anexa o PDF e envia no próprio WhatsApp.
 * Falhas são lançadas como `Error` com mensagem para a interface.
 */
export async function abrirConversaWhatsapp(url: string): Promise<void> {
  if (!url.startsWith(PREFIXO_WA_ME)) throw new Error("Link de WhatsApp inválido.");
  try {
    if (isTauri()) {
      await openUrl(url);
      return;
    }
    // Com `noopener` o navegador devolve null mesmo quando abre, então o retorno não é usado.
    window.open(url, "_blank", "noopener,noreferrer");
  } catch {
    throw new Error(MENSAGEM_FALHA_WHATSAPP);
  }
}
