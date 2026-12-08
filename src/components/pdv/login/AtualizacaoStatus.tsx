import { CheckCircle2, Download, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { StatusAtualizacao } from "@/features/atualizacao/useAtualizacao";

/**
 * Indicador discreto de atualização abaixo do formulário de login — mesmo
 * visual e textos do MARIELA Backoffice. Nunca bloqueia nem interfere no login:
 * mesmo em "erro" (verificação indisponível) a vendedora entra normalmente.
 */
export function AtualizacaoStatus({ status }: { status: StatusAtualizacao }) {
  const { estado, versaoAtual, versaoDisponivel, notas, erro, podeBaixar } = status;
  const baseClass = "mt-6 flex items-center justify-center gap-2 text-center text-xs";

  switch (estado) {
    case "verificando":
      return (
        <p
          role="status"
          className={`${baseClass} text-muted-foreground/70`}
          data-atualizacao="verificando"
        >
          <Loader2 aria-hidden className="size-3.5 animate-spin" />
          Verificando atualizações...
        </p>
      );

    case "atualizado":
      return (
        <p
          role="status"
          className={`${baseClass} text-muted-foreground/70`}
          data-atualizacao="atualizado"
        >
          <CheckCircle2 aria-hidden className="size-3.5" />
          Você está na versão mais recente{versaoAtual ? ` (v${versaoAtual})` : ""}.
        </p>
      );

    case "disponivel":
      return (
        <div
          role="status"
          className="mt-6 flex flex-col items-center gap-2 text-center text-xs"
          data-atualizacao="disponivel"
        >
          <p className="text-muted-foreground" title={notas ?? undefined}>
            Nova versão disponível:{" "}
            <span className="font-medium text-foreground">v{versaoDisponivel}</span>
            {versaoAtual ? ` (atual: v${versaoAtual})` : ""}
          </p>
          {podeBaixar && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={status.baixarAgora}
              className="gap-1.5"
              data-atualizacao="baixar"
            >
              <Download aria-hidden className="size-3.5" />
              Baixar atualização
            </Button>
          )}
        </div>
      );

    case "erro":
      return (
        <div
          role="alert"
          className="mt-6 flex flex-col items-center gap-2 text-center text-xs"
          data-atualizacao="erro"
        >
          <p className="flex items-center gap-2 text-muted-foreground/70">
            <TriangleAlert aria-hidden className="size-3.5" />
            {erro ?? "Não foi possível verificar atualizações."}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={status.tentarNovamente}
            className="h-auto gap-1.5 px-2 py-1 text-xs text-muted-foreground"
            data-atualizacao="tentar-novamente"
          >
            <RefreshCw aria-hidden className="size-3" />
            Tentar novamente
          </Button>
        </div>
      );

    case "desativado": // fonte mock (desenvolvimento isolado): nada a verificar nem a baixar
    default:
      return null;
  }
}
