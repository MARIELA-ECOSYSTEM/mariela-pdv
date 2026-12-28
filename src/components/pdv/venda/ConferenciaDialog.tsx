import { useEffect, useState } from "react";
import { Loader2, TriangleAlert } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatMoeda } from "@/lib/format";
import { aplicarTroco, rotuloDaForma } from "@/lib/pagamento";
import { ROTULO_BANDEIRA, encontrarAdquirente, textoDasParcelas } from "@/lib/adquirente";
import { acrescimoTotal } from "@/lib/previa-pagamento";
import { LIMITE_OBSERVACAO_VENDA, problemaDaObservacao } from "@/lib/observacao-venda";
import { Textarea } from "@/components/ui/textarea";
import { totaisDoItem, type PdvPagamentoTotais, type PdvVendaTotais } from "@/lib/venda-totais";
import type { PdvAdquirente } from "@/types/adquirente";
import type { PdvEstadoPrevia } from "@/types/previa";
import type { PdvItemCarrinho } from "@/types/carrinho";
import type { PdvCliente } from "@/types/cliente";
import type { PdvPagamentoLinha } from "@/types/venda";

function Linha({
  rotulo,
  valor,
  destaque = false,
  negativo = false,
}: {
  rotulo: string;
  valor: number;
  destaque?: boolean;
  negativo?: boolean;
}) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className={destaque ? "font-medium" : "text-muted-foreground"}>{rotulo}</span>
      <span className={destaque ? "font-semibold" : "font-medium"}>
        {negativo && valor > 0 ? "− " : ""}
        {formatMoeda(valor)}
      </span>
    </div>
  );
}

/**
 * Conferência antes do envio — só o necessário para verificar a venda:
 * cliente, produtos, descontos efetivamente aplicados, total, pagamentos,
 * Fiado e troco. Linhas zeradas não aparecem. Ao chegar aqui o pagamento já
 * foi validado (nada falta receber), por isso não há "pendente" nem selo.
 */
export function ConferenciaDialog({
  aberto,
  cliente,
  itens,
  totais,
  pagamentos,
  pagamentoTotais,
  adquirentes = [],
  previas = {},
  observacao = "",
  onAlterarObservacao,
  enviando,
  pendencia,
  onVoltar,
  onConfirmar,
  onRegistrarComoNovaVenda,
}: {
  aberto: boolean;
  cliente: PdvCliente | null;
  itens: PdvItemCarrinho[];
  totais: PdvVendaTotais;
  pagamentos: PdvPagamentoLinha[];
  pagamentoTotais: PdvPagamentoTotais;
  adquirentes?: PdvAdquirente[];
  /** Item 4 — prévia oficial por id de linha (cartões): acréscimo e total cobrado da cliente. */
  previas?: Readonly<Record<string, PdvEstadoPrevia | undefined>>;
  /** Item 4 — observação da venda (opcional), editável até a confirmação. */
  observacao?: string;
  onAlterarObservacao?: (texto: string) => void;
  enviando: boolean;
  /** Tentativa anterior desta venda ainda não resolvida (ver controle-venda.ts). */
  pendencia?: "desconhecida" | "conflito" | undefined;
  onVoltar: () => void;
  onConfirmar: () => void;
  onRegistrarComoNovaVenda: () => void;
}) {
  const temDesconto = totais.descontoItens > 0 || totais.descontoVenda > 0;
  const temFiado = pagamentoTotais.fiado > 0.001;
  const temTroco = pagamentoTotais.troco > 0.001;
  // Valor efetivamente aplicado à venda por linha (dinheiro descontado do troco).
  const aplicados = aplicarTroco(pagamentos, totais.total);
  // Item 4 — acréscimo do crédito acima de 3x (da prévia oficial): a cliente paga a compra + o acréscimo no cartão.
  const acrescimo = acrescimoTotal(previas);
  const conflito = pendencia === "conflito";
  // Registrar como nova venda exige um segundo toque explícito.
  const [confirmandoNova, setConfirmandoNova] = useState(false);
  useEffect(() => {
    if (!aberto || !conflito) setConfirmandoNova(false);
  }, [aberto, conflito]);

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && !enviando && onVoltar()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Conferir venda</DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          {pendencia === "desconhecida" && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/10 p-3 text-sm"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-primary" />
              <p>
                A tentativa anterior desta venda ficou <strong>sem confirmação</strong>. Finalizar
                repete <strong>exatamente a venda enviada antes</strong>: se ela já tiver sido
                registrada, o sistema <strong>não registra de novo</strong>. Se você alterou itens,
                cliente, descontos ou pagamentos, nada será enviado antes de você decidir o que
                fazer.
              </p>
            </div>
          )}

          {conflito && (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
            >
              <p className="flex items-start gap-2 font-medium text-destructive">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />A tentativa anterior desta venda
                JÁ FOI registrada, com outros dados.
              </p>
              <p className="text-muted-foreground">
                Confira a venda anterior no Backoffice. A venda abaixo ainda NÃO foi registrada. Só
                registre como nova venda se a cliente está levando estes itens além da venda
                anterior.
              </p>
              {confirmandoNova ? (
                <div className="flex flex-col gap-2 sm:flex-row">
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
                      onRegistrarComoNovaVenda();
                    }}
                  >
                    Confirmo: é uma nova venda
                  </Button>
                </div>
              ) : (
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => setConfirmandoNova(true)}
                >
                  Registrar estes itens como nova venda
                </Button>
              )}
            </div>
          )}

          <p className="text-sm">
            <span className="text-muted-foreground">Cliente: </span>
            <span className="font-medium">{cliente?.nome ?? "Sem cliente"}</span>
          </p>

          {/* Produtos */}
          <section className="space-y-2">
            <p className="text-sm font-medium uppercase tracking-[0.14em] text-muted-foreground">
              Produtos
            </p>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {itens.map((item) => {
                const t = totaisDoItem(item);
                return (
                  <li key={item.linhaId} className="flex gap-3 p-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{item.nome}</p>
                      <p className="text-xs text-muted-foreground">
                        {[item.cor, item.tamanho].filter(Boolean).join(" · ") || "Única"} ·{" "}
                        {item.quantidade} × {formatMoeda(item.precoUnitario)}
                      </p>
                      {t.desconto > 0 && (
                        <p className="text-xs text-muted-foreground">
                          Desconto do item: − {formatMoeda(t.desconto)} (
                          {String(t.percentualDesconto).replace(".", ",")}%)
                        </p>
                      )}
                    </div>
                    <div className="text-right">
                      {t.desconto > 0 && (
                        <p className="text-[0.7rem] text-muted-foreground line-through">
                          {formatMoeda(t.bruto)}
                        </p>
                      )}
                      <p className="text-sm font-semibold">{formatMoeda(t.liquido)}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Resumo financeiro — descontos só quando existem */}
          <section className="space-y-2 rounded-lg border border-border bg-surface p-3">
            {temDesconto && (
              <>
                <Linha rotulo="Subtotal dos produtos" valor={totais.subtotalBruto} />
                {totais.descontoItens > 0 && (
                  <Linha rotulo="Descontos dos itens" valor={totais.descontoItens} negativo />
                )}
                {totais.descontoVenda > 0 && (
                  <Linha rotulo="Desconto da venda" valor={totais.descontoVenda} negativo />
                )}
              </>
            )}
            <div
              className={
                temDesconto
                  ? "flex items-end justify-between border-t border-border pt-2"
                  : "flex items-end justify-between"
              }
            >
              <span className="text-sm font-medium uppercase tracking-[0.14em] text-muted-foreground">
                Total da venda
              </span>
              <span className="text-xl font-semibold text-primary">
                {formatMoeda(totais.total)}
              </span>
            </div>
            {acrescimo > 0 && (
              <div className="space-y-1 border-t border-border pt-2" data-conferencia="acrescimo">
                <Linha rotulo="Acréscimo do parcelamento no cartão" valor={acrescimo} />
                <Linha
                  rotulo="Total cobrado da cliente"
                  valor={Math.round((totais.total + acrescimo) * 100) / 100}
                  destaque
                />
              </div>
            )}
          </section>

          {/* Pagamentos */}
          <section className="space-y-2">
            <p className="text-sm font-medium uppercase tracking-[0.14em] text-muted-foreground">
              Pagamentos
            </p>
            {pagamentos.length === 0 ? (
              <p className="rounded-lg border border-border p-3 text-sm text-muted-foreground">
                Nenhum pagamento informado.
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {pagamentos.map((p, indice) => {
                  const adquirente = encontrarAdquirente(adquirentes, p.adquirenteId);
                  const aplicado = aplicados[indice]?.valorAplicado ?? p.valor;
                  const comTroco = p.forma === "DINHEIRO" && aplicado < p.valor;
                  const fiado = p.forma === "FIADO";
                  const parcelado =
                    (p.forma === "CARTAO_DE_CREDITO" || fiado) && !!p.parcelas && p.parcelas > 1;
                  const estadoPrevia = previas[p.id];
                  const previa = estadoPrevia?.estado === "ok" ? estadoPrevia.previa : null;
                  // Com acréscimo, as parcelas do cartão são do total cobrado (da prévia), não da compra.
                  const cobradoNoCartao =
                    previa && previa.acrescimo > 0 ? previa.valorCobrado : null;
                  const parcelasTexto = parcelado
                    ? textoDasParcelas(cobradoNoCartao ?? p.valor, p.parcelas)
                    : null;
                  const bandeira = p.bandeira ? ROTULO_BANDEIRA[p.bandeira] : null;
                  return (
                    <li key={p.id} className="flex items-center justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {fiado ? "Fiado — a receber" : rotuloDaForma(p.forma)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {fiado
                            ? [cliente ? `de ${cliente.nome}` : null, parcelasTexto]
                                .filter(Boolean)
                                .join(" · ")
                            : `${adquirente ? `${adquirente.nome} · ` : ""}${bandeira ? `${bandeira} · ` : ""}${
                                parcelasTexto ?? "À vista"
                              }${comTroco ? ` · Recebido ${formatMoeda(p.valor)}` : ""}`}
                        </p>
                        {previa && cobradoNoCartao !== null && (
                          <p className="text-xs text-muted-foreground" data-conferencia="cobrado">
                            Compra {formatMoeda(previa.valorOriginal)} + acréscimo{" "}
                            {formatMoeda(previa.acrescimo)} ={" "}
                            <span className="font-medium text-foreground">
                              {formatMoeda(cobradoNoCartao)} no cartão
                            </span>
                          </p>
                        )}
                      </div>
                      <span className="text-sm font-semibold">{formatMoeda(aplicado)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            {(temFiado || temTroco) && (
              <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
                {/* O Fiado já aparece (uma vez) na lista acima; aqui só o que é pago agora. */}
                {temFiado && (
                  <Linha rotulo="Pago agora" valor={pagamentoTotais.pagoAgora} destaque />
                )}
                {temTroco && (
                  <Linha rotulo="Troco a devolver" valor={pagamentoTotais.troco} destaque />
                )}
              </div>
            )}
          </section>

          {/* Item 4 — observação da venda: opcional, texto livre; não entra em nenhum cálculo. */}
          {onAlterarObservacao && (
            <section className="space-y-1.5">
              <label
                htmlFor="observacao-venda"
                className="text-sm font-medium uppercase tracking-[0.14em] text-muted-foreground"
              >
                Observação da venda (opcional)
              </label>
              <Textarea
                id="observacao-venda"
                rows={2}
                maxLength={LIMITE_OBSERVACAO_VENDA}
                value={observacao}
                disabled={enviando}
                placeholder="Ex.: PIX recebido em conta CNPJ Nubank."
                onChange={(e) => onAlterarObservacao(e.target.value)}
              />
              <p className="text-right text-[0.7rem] text-muted-foreground">
                {observacao.trim().length}/{LIMITE_OBSERVACAO_VENDA}
              </p>
            </section>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              variant="secondary"
              className="h-12 flex-1 text-base"
              disabled={enviando}
              onClick={onVoltar}
            >
              VOLTAR E EDITAR
            </Button>
            <Button
              className="h-12 flex-1 text-base"
              disabled={enviando || conflito || !!problemaDaObservacao(observacao)}
              onClick={onConfirmar}
            >
              {enviando ? (
                <>
                  <Loader2 className="size-5 animate-spin" />
                  FINALIZANDO VENDA…
                </>
              ) : (
                "FINALIZAR VENDA"
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
