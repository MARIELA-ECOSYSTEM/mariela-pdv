import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info, MessageCircle, Printer, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ModeloComprovante } from "@/lib/comprovante";
import {
  FORMATOS_COMPROVANTE,
  type FormatoComprovante,
  imprimirComprovante,
  limparPagina,
  prepararPagina,
} from "@/lib/impressao-comprovante";
import { cn } from "@/lib/utils";
import { montarLinkWhatsappComprovante } from "@/lib/whatsapp-comprovante";
import { abrirConversaWhatsapp, MENSAGEM_FALHA_WHATSAPP } from "@/services/whatsapp/abrir-conversa";
import { ComprovanteCupom } from "./ComprovanteCupom";
import { ComprovanteDocumento } from "./ComprovanteDocumento";

function Comprovante({
  formato,
  modelo,
  moldura,
}: {
  formato: FormatoComprovante;
  modelo: ModeloComprovante;
  moldura: boolean;
}) {
  return formato === "cupom" ? (
    <ComprovanteCupom modelo={modelo} moldura={moldura} />
  ) : (
    <ComprovanteDocumento modelo={modelo} moldura={moldura} />
  );
}

/**
 * G.3/G.4 — pré-visualização e impressão do comprovante da venda concluída.
 *
 * Só leitura: recebe o modelo pronto (venda registrada pelo backend) e não
 * tem acesso ao controle de venda — abrir, trocar o formato, imprimir ou
 * fechar não envia nada nem altera a venda. Fechar volta à "Venda concluída".
 *
 * Impressão: `window.print()` (o diálogo do sistema também salva em PDF).
 * Uma cópia do comprovante, fora da tela, é a ÚNICA coisa que imprime (ver
 * styles.css).
 *
 * WhatsApp (G.5): só no clique, abre `wa.me` com o telefone e a mensagem
 * montados DESTE modelo (nunca de outra venda ou da tela). Nada é enviado nem
 * anexado: a vendedora anexa o PDF salvo e decide se envia.
 */
export function ComprovanteDialog({
  aberto,
  modelo,
  onFechar,
}: {
  aberto: boolean;
  modelo: ModeloComprovante;
  onFechar: () => void;
}) {
  const [formato, setFormato] = useState<FormatoComprovante>("a4");
  const [erroImpressao, setErroImpressao] = useState<string | null>(null);
  const copiaImpressao = useRef<HTMLDivElement>(null);

  // Enquanto o comprovante está aberto, a página de impressão já fica pronta
  // (inclusive para Ctrl+P). Ao fechar, tudo é desfeito.
  useLayoutEffect(() => {
    if (!aberto) return;
    prepararPagina(formato, copiaImpressao.current);
    return () => limparPagina();
  }, [aberto, formato, modelo]);

  function imprimir() {
    setErroImpressao(null);
    const resultado = imprimirComprovante(formato, copiaImpressao.current);
    if (!resultado.ok) setErroImpressao(resultado.mensagem);
  }

  function escolherFormato(valor: FormatoComprovante) {
    setErroImpressao(null);
    setFormato(valor);
  }

  // G.5 — link derivado só do modelo (independe do formato A4/Cupom).
  const linkWhatsapp = useMemo(() => montarLinkWhatsappComprovante(modelo), [modelo]);
  // O erro fica preso à venda em que aconteceu: outra venda nunca o herda.
  const [erroWhatsapp, setErroWhatsapp] = useState<{ vendaId: string; mensagem: string } | null>(
    null,
  );
  // G.7 — "conversa aberta" (NUNCA "enviado"): o PDV não sabe se algo foi enviado.
  const [conversaAberta, setConversaAberta] = useState<{ vendaId: string; hora: string } | null>(
    null,
  );
  const [abrindoWhatsapp, setAbrindoWhatsapp] = useState(false);
  const abrindoRef = useRef(false);

  async function abrirWhatsapp() {
    if (!linkWhatsapp.valido || abrindoRef.current) return;
    abrindoRef.current = true;
    setAbrindoWhatsapp(true);
    setErroWhatsapp(null);
    const vendaId = modelo.venda.id;
    try {
      await abrirConversaWhatsapp(linkWhatsapp.url);
      const hora = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      setConversaAberta({ vendaId, hora });
    } catch (error) {
      setConversaAberta(null);
      const mensagem =
        error instanceof Error && error.message ? error.message : MENSAGEM_FALHA_WHATSAPP;
      setErroWhatsapp({ vendaId, mensagem });
    } finally {
      abrindoRef.current = false;
      setAbrindoWhatsapp(false);
    }
  }

  const erroWhatsappAtual =
    erroWhatsapp && erroWhatsapp.vendaId === modelo.venda.id ? erroWhatsapp.mensagem : null;
  const conversaAbertaAtual =
    conversaAberta && conversaAberta.vendaId === modelo.venda.id ? conversaAberta.hora : null;

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onFechar()}>
      <DialogContent
        className="flex h-[90vh] max-w-5xl flex-col gap-0 overflow-hidden p-0 [&>button:last-child]:hidden"
        data-comprovante="dialogo"
      >
        <DialogHeader className="flex-row flex-wrap items-center justify-between gap-4 space-y-0 border-b border-border bg-card px-6 py-4 text-left">
          <div className="min-w-0">
            <DialogTitle>Comprovante da venda</DialogTitle>
            <DialogDescription className="truncate">
              {modelo.venda.codigo} · pré-visualização
            </DialogDescription>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2" data-comprovante="acoes">
            <div
              role="group"
              aria-label="Formato do comprovante"
              className="flex rounded-md border border-border bg-surface p-0.5"
            >
              {FORMATOS_COMPROVANTE.map((f) => (
                <button
                  key={f.valor}
                  type="button"
                  aria-pressed={formato === f.valor}
                  onClick={() => escolherFormato(f.valor)}
                  className={cn(
                    "cursor-pointer rounded px-3 py-1.5 text-sm font-medium transition-colors",
                    formato === f.valor
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  data-comprovante={`formato-${f.valor}`}
                >
                  {f.rotulo}
                </button>
              ))}
            </div>
            <Button onClick={imprimir} data-comprovante="acao-imprimir">
              <Printer className="size-4" />
              Imprimir / PDF
            </Button>
            <Button
              variant="secondary"
              disabled={!linkWhatsapp.valido || abrindoWhatsapp}
              title={linkWhatsapp.valido ? undefined : linkWhatsapp.motivo}
              onClick={abrirWhatsapp}
              data-comprovante="acao-whatsapp"
            >
              <MessageCircle className="size-4" />
              Abrir conversa no WhatsApp
            </Button>
            <Button variant="outline" onClick={onFechar} data-comprovante="acao-fechar">
              <X className="size-4" />
              Fechar
            </Button>
          </div>
        </DialogHeader>

        {erroImpressao && (
          <div
            role="alert"
            className="flex items-center gap-2 border-b border-border bg-destructive/10 px-6 py-2 text-sm text-destructive"
            data-comprovante="erro-impressao"
          >
            <TriangleAlert className="size-4 shrink-0" />
            {erroImpressao}
          </div>
        )}

        {erroWhatsappAtual && (
          <div
            role="alert"
            className="flex items-center gap-2 border-b border-border bg-destructive/10 px-6 py-2 text-sm text-destructive"
            data-comprovante="erro-whatsapp"
          >
            <TriangleAlert className="size-4 shrink-0" />
            {erroWhatsappAtual}
          </div>
        )}

        {conversaAbertaAtual && !erroWhatsappAtual && (
          <div
            role="status"
            className="flex items-center gap-2 border-b border-border bg-primary/10 px-6 py-2 text-sm text-foreground"
            data-comprovante="whatsapp-aberto"
          >
            <MessageCircle className="size-4 shrink-0" />
            Conversa aberta no WhatsApp às {conversaAbertaAtual}. Anexe o PDF do comprovante e envie
            pelo WhatsApp.
          </div>
        )}

        <div
          className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-card px-6 py-2 text-xs text-muted-foreground"
          data-comprovante="whatsapp-info"
        >
          <Info className="size-3.5 shrink-0" />
          {!linkWhatsapp.valido && (
            <span data-comprovante="whatsapp-motivo">
              Envio direto pelo WhatsApp indisponível: {linkWhatsapp.motivo}
            </span>
          )}
          <span data-comprovante="orientacao-manual">
            Você pode salvar o comprovante em PDF e compartilhar manualmente.
          </span>
        </div>

        <div
          className="flex-1 overflow-y-auto bg-muted/40 px-6 py-8"
          data-comprovante="previa"
          data-formato={formato}
        >
          <Comprovante formato={formato} modelo={modelo} moldura />
        </div>
      </DialogContent>

      {aberto &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={copiaImpressao}
            className="comprovante-impressao"
            data-formato={formato}
            data-comprovante="impressao"
            aria-hidden
          >
            <Comprovante formato={formato} modelo={modelo} moldura={false} />
          </div>,
          document.body,
        )}
    </Dialog>
  );
}
