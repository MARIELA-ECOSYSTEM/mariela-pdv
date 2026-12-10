import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, CircleHelp, Clock, FileText, Loader2, TriangleAlert } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { montarModeloComprovante } from "@/lib/comprovante";
import { formatMoeda } from "@/lib/format";
import { rotuloDaForma } from "@/lib/pagamento";
import { cn } from "@/lib/utils";
import type { PdvVendaTentativa } from "@/types/venda";
import { ComprovanteDialog } from "./ComprovanteDialog";

interface LinhaResumo {
  forma: string;
  valor: number;
  parcelas?: number | undefined;
}

/** Linhas de pagamento (rótulo + valor) — dados REGISTRADOS ou o original enviado, conforme o caso. */
function ListaPagamentos({
  titulo,
  linhas,
  fiado,
  atributo,
}: {
  titulo: string;
  linhas: LinhaResumo[];
  fiado?: { valor: number; parcelas?: number | undefined } | undefined;
  atributo: string;
}) {
  return (
    <div
      className="w-full rounded-lg border border-border bg-surface p-3 text-left text-sm"
      data-venda-resumo={atributo}
    >
      <p className="mb-1.5 text-[0.65rem] uppercase tracking-[0.18em] text-muted-foreground">
        {titulo}
      </p>
      {linhas.length === 0 && !fiado ? (
        <p className="text-muted-foreground">Nenhum pagamento.</p>
      ) : (
        <ul className="space-y-1">
          {linhas.map((l, i) => (
            <li
              key={i}
              className="flex items-center justify-between gap-2"
              data-pagamento-registrado={l.forma}
            >
              <span>
                {rotuloDaForma(l.forma)}
                {l.parcelas && l.parcelas > 1 ? ` · ${l.parcelas}x` : ""}
              </span>
              <span className="font-medium">{formatMoeda(l.valor)}</span>
            </li>
          ))}
          {fiado && fiado.valor > 0.001 && (
            <li
              className="flex items-center justify-between gap-2"
              data-pagamento-registrado="FIADO"
            >
              <span>
                Fiado (a receber)
                {fiado.parcelas && fiado.parcelas > 1 ? ` · ${fiado.parcelas}x` : ""}
              </span>
              <span className="font-medium">{formatMoeda(fiado.valor)}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * Resultado do envio da venda. Regras de fechamento:
 *  - processando: não fecha;
 *  - concluída (G.9) e registrada com pagamento divergente: NÃO fecha — Esc, X
 *    e clique fora não fazem nada; só o botão "NOVA VENDA" encerra a venda (e
 *    descarta o comprovante). O carrinho já vendido nunca volta para a tela;
 *  - demais: fechar volta ao carrinho mantendo a MESMA tentativa (mesma chave).
 *
 * Correção D1 — "Tentar novamente" depois de um resultado desconhecido repete
 * a venda ORIGINAL (mesma chave, mesmo payload). Venda alterada depois de uma
 * tentativa sem confirmação: nada é enviado até a vendedora escolher entre
 * repetir a original ou registrar a tela como NOVA venda (dois toques). Em
 * conflito e na divergência, o que aparece é o que está GRAVADO.
 */
export function VendaDialog({
  tentativa,
  onVoltarAoCarrinho,
  onNovaVenda,
  onTentarNovamente,
  onRepetirOriginal,
  onRegistrarTelaComoNova,
}: {
  tentativa: PdvVendaTentativa | null;
  onVoltarAoCarrinho: () => void;
  onNovaVenda: () => void;
  /** Recusa definitiva (`erro`): envia a venda da tela (o controle decide a chave). */
  onTentarNovamente: () => void;
  /** Resultado desconhecido ou venda alterada: reenvia o ORIGINAL com a mesma chave. */
  onRepetirOriginal: () => void;
  /** Venda alterada: registrar a tela atual como NOVA venda (chave nova). */
  onRegistrarTelaComoNova: () => void;
}) {
  const aberto = !!tentativa && tentativa.estado !== "rascunho";
  const estado = tentativa?.estado;
  const registradaDivergente = estado === "registrada_divergente";
  const resolvida = estado === "concluida" || registradaDivergente;

  // G.3 — comprovante: só da venda REGISTRADA, montado da venda devolvida pelo backend.
  // Leitura pura: não envia nada nem altera a tentativa.
  const vendaConfirmada = resolvida ? tentativa?.vendaConfirmada : undefined;
  const clienteComprovante = tentativa?.cliente;
  const modelo = useMemo(
    () => montarModeloComprovante(vendaConfirmada, clienteComprovante),
    [vendaConfirmada, clienteComprovante],
  );
  // Ligado à chave da tentativa: uma nova venda nunca herda o comprovante aberto.
  const [comprovanteDaChave, setComprovanteDaChave] = useState<string | null>(null);
  const comprovanteAberto =
    !!modelo && !!tentativa && comprovanteDaChave === tentativa.idempotencyKey;

  // Registrar a tela como nova venda exige um segundo toque explícito.
  const [confirmandoNova, setConfirmandoNova] = useState(false);
  useEffect(() => {
    if (estado !== "alterada") setConfirmandoNova(false);
  }, [estado]);

  function fechar() {
    if (estado === "processando") return;
    // G.9 — venda registrada: fechar não descarta o comprovante nem inicia outra
    // venda. A única saída é o botão explícito "NOVA VENDA".
    if (resolvida) return;
    onVoltarAoCarrinho();
  }

  const registradas: LinhaResumo[] = (vendaConfirmada?.pagamentos ?? []).map((p) => ({
    forma: p.forma,
    valor: p.valor,
    parcelas: p.parcelas,
  }));
  const fiadoRegistrado =
    vendaConfirmada && (vendaConfirmada.parcelas?.length ?? 0) > 0
      ? { valor: vendaConfirmada.valorPendente ?? 0, parcelas: vendaConfirmada.parcelas?.length }
      : undefined;
  const original = tentativa?.payloadOriginal;
  const linhasOriginais: LinhaResumo[] = (original?.pagamentos ?? [])
    .filter((p) => p.forma !== "FIADO")
    .map((p) => ({ forma: p.forma, valor: p.valor, parcelas: p.parcelas }));
  const fiadoOriginal = original?.pagamentos.find((p) => p.forma === "FIADO");
  const vendaRegistrada = tentativa?.vendaRegistrada;

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && fechar()}>
      <DialogContent
        // Registrada: sem o X (não teria efeito) e com Esc/clique fora barrados.
        className={cn("max-w-md", resolvida && "[&>button:last-child]:hidden")}
        onEscapeKeyDown={(e) => {
          if (resolvida) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (resolvida) e.preventDefault();
        }}
        data-venda="dialogo"
        data-venda-estado={estado}
      >
        <DialogHeader>
          <DialogTitle>
            {estado === "processando" && "Registrando a venda"}
            {estado === "em_pagamento" && "Aguardando pagamento"}
            {estado === "concluida" && "Venda concluída"}
            {estado === "registrada_divergente" && "Venda registrada com pagamento diferente"}
            {estado === "erro" && "A venda não foi concluída"}
            {estado === "desconhecida" && "Venda sem confirmação"}
            {estado === "alterada" && "Venda alterada sem confirmação da anterior"}
            {estado === "conflito" && "Esta venda já foi registrada com outros dados"}
          </DialogTitle>
        </DialogHeader>

        {estado === "processando" && (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <Loader2 className="size-8 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">
              Não feche esta janela. Estamos registrando a venda.
            </p>
          </div>
        )}

        {estado === "em_pagamento" && (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <Clock className="size-8 text-primary" />
            <p className="text-sm text-muted-foreground">
              A venda está em pagamento. Conclua o recebimento com a cliente.
            </p>
          </div>
        )}

        {resolvida && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            {registradaDivergente ? (
              <TriangleAlert className="size-10 text-destructive" />
            ) : (
              <CheckCircle2 className="size-10 text-success" />
            )}
            <p className="text-2xl font-semibold text-foreground">
              {formatMoeda(tentativa?.valorFinal ?? tentativa?.total ?? 0)}
            </p>
            {tentativa?.codigo && (
              <p className="text-sm font-medium text-foreground">Venda {tentativa.codigo}</p>
            )}
            {registradaDivergente ? (
              <p className="text-sm text-destructive" role="alert">
                {tentativa?.mensagemErro}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {tentativa?.itens?.length ?? 0} item(ns) vendidos com sucesso.
              </p>
            )}
            {vendaConfirmada && (
              <ListaPagamentos
                titulo="Pagamento registrado"
                linhas={registradas}
                fiado={fiadoRegistrado}
                atributo="registrado"
              />
            )}
            {modelo ? (
              <Button
                variant="secondary"
                className="mt-2 h-11 w-full"
                onClick={() => setComprovanteDaChave(tentativa?.idempotencyKey ?? null)}
                data-comprovante="abrir"
              >
                <FileText className="size-4" />
                Ver comprovante
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground" data-comprovante="indisponivel">
                Comprovante indisponível para esta venda. A venda está registrada.
              </p>
            )}
            <Button className="mt-2 h-12 w-full text-base" onClick={onNovaVenda}>
              NOVA VENDA
            </Button>
          </div>
        )}

        {estado === "erro" && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <TriangleAlert className="size-8 text-destructive" />
            <p className="text-sm text-muted-foreground">
              {tentativa?.mensagemErro ??
                "Não foi possível registrar a venda. O carrinho continua aqui."}
            </p>
            <div className="mt-2 flex w-full gap-2">
              <Button variant="secondary" className="flex-1" onClick={onVoltarAoCarrinho}>
                Voltar ao carrinho
              </Button>
              <Button className="flex-1" onClick={onTentarNovamente}>
                Tentar novamente
              </Button>
            </div>
          </div>
        )}

        {estado === "desconhecida" && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <CircleHelp className="size-8 text-primary" />
            <p className="text-sm text-muted-foreground">{tentativa?.mensagemErro}</p>
            {original && (
              <ListaPagamentos
                titulo="Venda enviada (será repetida exatamente assim)"
                linhas={linhasOriginais}
                fiado={fiadoOriginal}
                atributo="original"
              />
            )}
            <div className="mt-2 flex w-full flex-col gap-2">
              <Button className="h-12 w-full text-base" onClick={onRepetirOriginal}>
                Tentar novamente
              </Button>
              <Button variant="secondary" className="w-full" onClick={onVoltarAoCarrinho}>
                Voltar ao carrinho
              </Button>
            </div>
          </div>
        )}

        {estado === "alterada" && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <TriangleAlert className="size-8 text-destructive" />
            <p className="text-sm text-muted-foreground" role="alert">
              {tentativa?.mensagemErro}
            </p>
            {original && (
              <ListaPagamentos
                titulo="Venda original (pode já estar registrada)"
                linhas={linhasOriginais}
                fiado={fiadoOriginal}
                atributo="original"
              />
            )}
            <div className="mt-2 flex w-full flex-col gap-2">
              <Button className="h-12 w-full text-base" onClick={onRepetirOriginal}>
                Repetir a venda original
              </Button>
              {confirmandoNova ? (
                <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
                  <p className="text-destructive">
                    A venda original PODE já estar registrada. Registrar a tela atual cria OUTRA
                    venda. Confirme só se a cliente está levando estes itens além da venda original.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      className="flex-1"
                      onClick={() => setConfirmandoNova(false)}
                    >
                      Cancelar
                    </Button>
                    <Button
                      variant="destructive"
                      className="flex-1"
                      onClick={() => {
                        setConfirmandoNova(false);
                        onRegistrarTelaComoNova();
                      }}
                    >
                      Confirmo: é outra venda
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => setConfirmandoNova(true)}
                >
                  Registrar a tela atual como nova venda
                </Button>
              )}
              <Button variant="secondary" className="w-full" onClick={onVoltarAoCarrinho}>
                Voltar ao carrinho
              </Button>
            </div>
          </div>
        )}

        {estado === "conflito" && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <TriangleAlert className="size-8 text-destructive" />
            <p className="text-sm text-muted-foreground" role="alert">
              {tentativa?.mensagemErro}
            </p>
            {vendaRegistrada && (
              <>
                <p className="text-sm font-medium text-foreground">
                  Registrada: venda {vendaRegistrada.codigo}
                  {vendaRegistrada.valorFinal !== undefined
                    ? ` · ${formatMoeda(vendaRegistrada.valorFinal)}`
                    : ""}
                </p>
                <ListaPagamentos
                  titulo="Pagamento registrado"
                  linhas={vendaRegistrada.pagamentos}
                  fiado={
                    (vendaRegistrada.parcelasFiado ?? 0) > 0
                      ? {
                          valor: vendaRegistrada.valorPendente ?? 0,
                          parcelas: vendaRegistrada.parcelasFiado,
                        }
                      : undefined
                  }
                  atributo="registrado"
                />
              </>
            )}
            <Button variant="secondary" className="mt-2 w-full" onClick={onVoltarAoCarrinho}>
              Voltar ao carrinho
            </Button>
          </div>
        )}
      </DialogContent>
      {modelo && (
        <ComprovanteDialog
          aberto={comprovanteAberto}
          modelo={modelo}
          onFechar={() => setComprovanteDaChave(null)}
        />
      )}
    </Dialog>
  );
}
