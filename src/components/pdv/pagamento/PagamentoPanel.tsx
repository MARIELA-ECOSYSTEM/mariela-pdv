import { ArrowLeft, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CampoDecimal } from "@/components/pdv/comum/CampoDecimal";
import { formatMoeda } from "@/lib/format";
import {
  cartaoDaForma,
  MENSAGEM_FIADO_SEM_CLIENTE,
  mensagemFaltaReceber,
  parcelasDoFiado,
  REGRAS_FORMA,
} from "@/lib/pagamento";
import { situacaoPagamento, type TipoSituacaoPagamento } from "@/lib/situacao-pagamento";
import { cn } from "@/lib/utils";
import {
  ROTULO_BANDEIRA,
  adquirentesParaPix,
  bandeirasDisponiveis,
  ehBandeira,
  encontrarAdquirente,
  parcelasPermitidas,
  suportaModalidade,
  textoDasParcelas,
} from "@/lib/adquirente";
import { arredondarCentavos } from "@/lib/desconto";
import { MENSAGEM_PREVIA_CARREGANDO } from "@/lib/previa-pagamento";
import type { ListaCarregada } from "@/features/pagamento/useOpcoesPagamento";
import type { PdvPagamentoTotais, PdvVendaTotais } from "@/lib/venda-totais";
import type { PdvAdquirente, PdvBandeira, PdvModalidadeCartao } from "@/types/adquirente";
import type { PdvEstadoPrevia } from "@/types/previa";
import type { RequestState } from "@/types/api";
import type { CodigoFormaPagamento, PdvFormaPagamento } from "@/types/pagamento";
import type { PdvPagamentoLinha } from "@/types/venda";
import type { PdvCliente } from "@/types/cliente";

const SELECT = "h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground";

const ESTILO_SITUACAO: Record<TipoSituacaoPagamento, string> = {
  falta: "bg-destructive/10 text-destructive",
  ajustar: "bg-destructive/10 text-destructive",
  bloqueado: "bg-muted text-muted-foreground",
  fiado: "bg-primary/10 text-primary",
  completo: "bg-success/15 text-success",
};

/**
 * Linha FIADO: o saldo que a cliente fica devendo (NÃO é dinheiro recebido) e
 * em quantas parcelas — de 1 a 12, separado de qualquer parcela de cartão.
 * Vencimentos e cobrança são regra do backend.
 */
function ResumoFiado({
  pagamento,
  opcoes,
  cliente,
  onAlterarParcelas,
}: {
  pagamento: PdvPagamentoLinha;
  opcoes: number[];
  cliente: PdvCliente | null;
  onAlterarParcelas: (id: string, parcelas: number) => void;
}) {
  const parcelas = pagamento.parcelas ?? 1;

  return (
    <div className="space-y-1.5 rounded-md bg-surface p-2" data-pagamento="fiado">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`fiado-${pagamento.id}`} className="text-[0.7rem] text-muted-foreground">
          Parcelas do fiado
        </label>
        <select
          id={`fiado-${pagamento.id}`}
          value={parcelas}
          onChange={(e) => onAlterarParcelas(pagamento.id, Number(e.target.value))}
          className={SELECT}
        >
          {opcoes.map((n) => (
            <option key={n} value={n}>
              {n}x
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-0.5 text-[0.7rem] text-muted-foreground">
        <p>
          A receber depois{cliente ? ` de ${cliente.nome}` : ""}: {formatMoeda(pagamento.valor)} —
          não é dinheiro recebido agora.
        </p>
        {pagamento.valor > 0 && (
          <p className="font-medium text-foreground">
            {textoDasParcelas(pagamento.valor, parcelas)}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Item 4 — prévia OFICIAL do Backend para a linha de cartão: o valor da compra e, no crédito acima de 3x, o acréscimo
 * do parcelamento e o total que a cliente paga — com a confirmação obrigatória da vendedora. Nunca mostra percentual
 * nem valor da tarifa (configuração interna da loja).
 */
function PreviaCartao({
  pagamento,
  previa,
  confirmado,
  onConfirmar,
  onRecalcular,
}: {
  pagamento: PdvPagamentoLinha;
  previa: PdvEstadoPrevia | undefined;
  confirmado: number | undefined;
  onConfirmar: (id: string, valorCobrado: number | undefined) => void;
  onRecalcular: () => void;
}) {
  if (!previa) return null;
  if (previa.estado === "carregando") {
    return (
      <p
        className="flex items-center gap-1.5 text-[0.7rem] text-muted-foreground"
        data-previa="carregando"
      >
        <Loader2 className="size-3 animate-spin" />
        {MENSAGEM_PREVIA_CARREGANDO}
      </p>
    );
  }
  if (previa.estado === "erro") {
    return (
      <div
        role="alert"
        data-previa="erro"
        className="flex items-center justify-between gap-2 rounded-md bg-destructive/10 p-2 text-[0.7rem] text-destructive"
      >
        <span>{previa.mensagem}</span>
        <Button variant="outline" size="sm" className="h-7 text-[0.7rem]" onClick={onRecalcular}>
          Tentar novamente
        </Button>
      </div>
    );
  }
  const { valorOriginal, acrescimo, valorCobrado, parcelas } = previa.previa;
  if (acrescimo <= 0) {
    return (
      <p className="text-[0.7rem] text-muted-foreground" data-previa="sem-acrescimo">
        Sem acréscimo para a cliente: {formatMoeda(valorCobrado)} no cartão
        {parcelas > 1 ? ` (${textoDasParcelas(valorCobrado, parcelas)})` : ""}.
      </p>
    );
  }
  const marcado = confirmado === valorCobrado;
  return (
    <div
      className="space-y-1.5 rounded-md border border-primary/40 bg-primary/5 p-2"
      data-previa="com-acrescimo"
    >
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-[0.7rem]">
        <dt className="text-muted-foreground">Valor da compra</dt>
        <dd className="text-right tabular-nums">{formatMoeda(valorOriginal)}</dd>
        <dt className="text-muted-foreground">Acréscimo do parcelamento</dt>
        <dd className="text-right tabular-nums">+ {formatMoeda(acrescimo)}</dd>
        <dt className="font-medium text-foreground">Total a cobrar no cartão</dt>
        <dd className="text-right font-semibold tabular-nums text-primary">
          {formatMoeda(valorCobrado)}
        </dd>
      </dl>
      <p className="text-[0.7rem] font-medium text-foreground">
        {textoDasParcelas(valorCobrado, parcelas)}
      </p>
      <label className="flex items-start gap-2 text-[0.7rem]">
        <input
          type="checkbox"
          id={`confirmar-acrescimo-${pagamento.id}`}
          className="mt-0.5"
          checked={marcado}
          onChange={(e) => onConfirmar(pagamento.id, e.target.checked ? valorCobrado : undefined)}
        />
        <span>
          A cliente concorda em pagar {formatMoeda(valorCobrado)} no cartão (inclui o acréscimo do
          parcelamento).
        </span>
      </label>
    </div>
  );
}

/**
 * Item 4 — linha PIX: a adquirente é OPCIONAL. Uma só → já vem escolhida (a vendedora pode trocar por "Sem adquirente
 * (isento)"); várias → escolha livre. Sem adquirente o PIX é isento e segue normalmente — nunca bloqueia a venda.
 */
function ResumoPix({
  pagamento,
  adquirentes,
  estadoAdquirentes,
  onRecarregar,
  onAlterarAdquirente,
}: {
  pagamento: PdvPagamentoLinha;
  /** Já filtradas: as que recebem PIX. */
  adquirentes: PdvAdquirente[];
  estadoAdquirentes: RequestState;
  onRecarregar: () => void;
  onAlterarAdquirente: (id: string, adquirenteId: string) => void;
}) {
  if (estadoAdquirentes === "loading" || estadoAdquirentes === "idle") {
    return (
      <p className="flex items-center gap-1.5 rounded-md bg-surface p-2 text-[0.7rem] text-muted-foreground">
        <Loader2 className="size-3 animate-spin" />
        Carregando adquirentes…
      </p>
    );
  }
  if (estadoAdquirentes === "error") {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md bg-surface p-2 text-[0.7rem] text-muted-foreground">
        <span>
          Não foi possível carregar as adquirentes. O PIX segue sem identificar a adquirente.
        </span>
        <Button variant="outline" size="sm" className="h-7 text-[0.7rem]" onClick={onRecarregar}>
          Tentar novamente
        </Button>
      </div>
    );
  }
  if (adquirentes.length === 0) return null;
  return (
    <div
      className="flex items-center justify-between gap-2 rounded-md bg-surface p-2"
      data-pagamento="pix"
    >
      <label
        htmlFor={`pix-adquirente-${pagamento.id}`}
        className="text-[0.7rem] text-muted-foreground"
      >
        Adquirente do PIX (opcional)
      </label>
      <select
        id={`pix-adquirente-${pagamento.id}`}
        value={pagamento.adquirenteId ?? ""}
        onChange={(e) => onAlterarAdquirente(pagamento.id, e.target.value)}
        className={SELECT}
      >
        {" "}
        <option value="">Sem adquirente (isento)</option>
        {adquirentes.map((a) => (
          <option key={a.id} value={a.id}>
            {a.nome}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Linha de cartão: maquininha (só as que aceitam este cartão, vindas da API),
 * no crédito o parcelamento autorizado nela e (Item 4) a bandeira aceita na
 * combinação, seguida da prévia oficial do valor.
 */
function ResumoCartao({
  pagamento,
  cartao,
  adquirentes,
  estadoAdquirentes,
  previa,
  confirmado,
  onRecarregar,
  onRecalcularPrevias,
  onAlterarAdquirente,
  onAlterarParcelas,
  onAlterarBandeira,
  onConfirmarAcrescimo,
}: {
  pagamento: PdvPagamentoLinha;
  cartao: PdvModalidadeCartao;
  /** Já filtradas pelo cartão desta linha. */
  adquirentes: PdvAdquirente[];
  estadoAdquirentes: RequestState;
  previa: PdvEstadoPrevia | undefined;
  confirmado: number | undefined;
  onRecarregar: () => void;
  onRecalcularPrevias: () => void;
  onAlterarAdquirente: (id: string, adquirenteId: string) => void;
  onAlterarParcelas: (id: string, parcelas: number) => void;
  onAlterarBandeira: (id: string, bandeira: PdvBandeira | undefined) => void;
  onConfirmarAcrescimo: (id: string, valorCobrado: number | undefined) => void;
}) {
  if (estadoAdquirentes === "loading" || estadoAdquirentes === "idle") {
    return (
      <p className="flex items-center gap-1.5 rounded-md bg-surface p-2 text-[0.7rem] text-muted-foreground">
        <Loader2 className="size-3 animate-spin" />
        Carregando maquininhas…
      </p>
    );
  }
  if (estadoAdquirentes === "error") {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md bg-destructive/10 p-2 text-[0.7rem] text-destructive">
        <span>Não foi possível carregar as maquininhas.</span>
        <Button variant="outline" size="sm" className="h-7 text-[0.7rem]" onClick={onRecarregar}>
          Tentar novamente
        </Button>
      </div>
    );
  }
  if (adquirentes.length === 0) {
    return (
      <p className="rounded-md bg-destructive/10 p-2 text-[0.7rem] text-destructive">
        Nenhuma maquininha aceita {cartao === "credito" ? "crédito" : "débito"}. Peça ao responsável
        para configurar no Backoffice.
      </p>
    );
  }

  const credito = cartao === "credito";
  const adquirente = encontrarAdquirente(adquirentes, pagamento.adquirenteId);
  const permitidas = parcelasPermitidas(adquirente);
  const parcelas = pagamento.parcelas ?? 1;
  const bandeiras = bandeirasDisponiveis(adquirente, cartao, credito ? parcelas : 1);
  // Percentual, valor da tarifa e valor líquido são informação financeira interna
  // da loja: não aparecem para a vendedora. O backend calcula, aplica e registra.

  return (
    <div className="space-y-1.5 rounded-md bg-surface p-2" data-pagamento="cartao">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={`adquirente-${pagamento.id}`}
          className="text-[0.7rem] text-muted-foreground"
        >
          Maquininha
        </label>
        <select
          id={`adquirente-${pagamento.id}`}
          value={pagamento.adquirenteId ?? ""}
          onChange={(e) => onAlterarAdquirente(pagamento.id, e.target.value)}
          className={SELECT}
        >
          <option value="">Selecione</option>
          {adquirentes.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nome}
            </option>
          ))}
        </select>
      </div>

      {credito && (
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={`parcelas-${pagamento.id}`}
            className="text-[0.7rem] text-muted-foreground"
          >
            Parcelamento no cartão
          </label>
          {permitidas.length === 0 ? (
            <span className="text-[0.7rem] text-muted-foreground">
              Escolha a maquininha para ver as parcelas
            </span>
          ) : (
            <select
              id={`parcelas-${pagamento.id}`}
              value={parcelas}
              onChange={(e) => onAlterarParcelas(pagamento.id, Number(e.target.value))}
              className={SELECT}
            >
              {permitidas.map((n) => (
                <option key={n} value={n}>
                  {n}x
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`bandeira-${pagamento.id}`} className="text-[0.7rem] text-muted-foreground">
          Bandeira
        </label>
        {adquirente ? (
          <select
            id={`bandeira-${pagamento.id}`}
            value={pagamento.bandeira ?? ""}
            onChange={(e) =>
              onAlterarBandeira(
                pagamento.id,
                ehBandeira(e.target.value) ? e.target.value : undefined,
              )
            }
            className={SELECT}
            disabled={bandeiras.length === 0}
          >
            <option value="">Selecione</option>
            {bandeiras.map((b) => (
              <option key={b} value={b}>
                {ROTULO_BANDEIRA[b]}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-[0.7rem] text-muted-foreground">
            Escolha a maquininha para ver as bandeiras
          </span>
        )}
      </div>

      <PreviaCartao
        pagamento={pagamento}
        previa={previa}
        confirmado={confirmado}
        onConfirmar={onConfirmarAcrescimo}
        onRecalcular={onRecalcularPrevias}
      />
    </div>
  );
}

export function PagamentoPanel({
  pagamentos,
  totaisVenda,
  totais,
  formas,
  adquirentes,
  problema = null,
  onRecarregarOpcoes,
  onSelecionarCliente,
  cliente = null,
  enviando,
  bloqueado = false,
  onAdicionar,
  onAlterarValor,
  onAlterarParcelas,
  onAlterarAdquirente,
  onAlterarBandeira = () => {},
  previas = {},
  confirmacoes = {},
  onConfirmarAcrescimo = () => {},
  onRecalcularPrevias = () => {},
  onRemover,
  onVoltar,
  onConferir,
}: {
  pagamentos: PdvPagamentoLinha[];
  totaisVenda: PdvVendaTotais;
  totais: PdvPagamentoTotais;
  /** GET /pdv/pagamentos/formas — lista fechada, com estado de carregamento. */
  formas: ListaCarregada<PdvFormaPagamento>;
  /** GET /pdv/pagamentos/adquirentes — com estado de carregamento. */
  adquirentes: ListaCarregada<PdvAdquirente>;
  /** Pagamento incompleto/inválido (ver validarPagamentos) — impede conferir. */
  problema?: string | null;
  onRecarregarOpcoes: () => void;
  /** Abre o diálogo de cliente já existente (o mesmo do cabeçalho). */
  onSelecionarCliente?: () => void;
  cliente?: PdvCliente | null;
  enviando: boolean;
  /** Sem caixa aberto (abertura é exclusiva do Backoffice) a venda não conclui. */
  bloqueado?: boolean;
  onAdicionar: (forma: CodigoFormaPagamento) => void;
  onAlterarValor: (id: string, valor: number) => void;
  onAlterarParcelas: (id: string, parcelas: number) => void;
  onAlterarAdquirente: (id: string, adquirenteId: string) => void;
  /** Item 4 — bandeira de uma linha de cartão. */
  onAlterarBandeira?: (id: string, bandeira: PdvBandeira | undefined) => void;
  /** Item 4 — prévia oficial por id de linha (só linhas de cartão completas). */
  previas?: Readonly<Record<string, PdvEstadoPrevia | undefined>>;
  /** Item 4 — total com acréscimo confirmado pela vendedora, por id de linha. */
  confirmacoes?: Readonly<Record<string, number | undefined>>;
  onConfirmarAcrescimo?: (id: string, valorCobrado: number | undefined) => void;
  onRecalcularPrevias?: () => void;
  onRemover: (id: string) => void;
  onVoltar: () => void;
  onConferir: () => void;
}) {
  const descontoTotal = arredondarCentavos(totaisVenda.descontoItens + totaisVenda.descontoVenda);
  const temFiado = totais.fiado > 0.001;
  const faltaReceber = totais.pendente > 0.001;
  const jaTemFiado = pagamentos.some((p) => p.forma === "FIADO");
  const rotulo = (codigo: CodigoFormaPagamento) =>
    formas.dados.find((f) => f.codigo === codigo)?.rotulo ?? REGRAS_FORMA[codigo].rotulo;
  const situacao = situacaoPagamento({
    quantidadePagamentos: pagamentos.length,
    totais,
    problema,
    bloqueado,
    clienteNome: cliente?.nome,
  });
  // "Falta receber" aparece UMA vez, na situação do pagamento — a mesma
  // mensagem vinda da validação não é repetida embaixo (o bloqueio continua).
  const problemaExibido =
    problema && faltaReceber && problema === mensagemFaltaReceber(totais.pendente)
      ? null
      : problema;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Cabeçalho da etapa */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
        <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={onVoltar}>
          <ArrowLeft className="size-4" />
          Voltar ao carrinho
        </Button>
        <p className="text-sm font-medium uppercase tracking-[0.14em] text-muted-foreground">
          Pagamento
        </p>
      </div>

      {/* Conteúdo rolável da etapa */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {/* Total da venda — único lugar do painel onde o total aparece */}
        <div className="space-y-1 rounded-lg border border-border bg-surface px-3 py-2">
          {descontoTotal > 0 && (
            <>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="font-medium text-surface-foreground">
                  {formatMoeda(totaisVenda.subtotalBruto)}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Desconto</span>
                <span className="font-medium text-surface-foreground">
                  − {formatMoeda(descontoTotal)}
                </span>
              </div>
            </>
          )}
          <div
            className={cn(
              "flex items-end justify-between",
              descontoTotal > 0 && "border-t border-border pt-1.5",
            )}
          >
            <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
              Total
            </span>
            <span className="text-lg font-semibold text-primary">
              {formatMoeda(totaisVenda.total)}
            </span>
          </div>
        </div>

        {/* Lista FECHADA de formas (GET /pdv/pagamentos/formas) */}
        {formas.estado === "loading" || formas.estado === "idle" ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Carregando formas de pagamento…
          </p>
        ) : formas.estado === "error" ? (
          <div className="flex items-center justify-between gap-2 rounded-md bg-destructive/10 p-2 text-xs text-destructive">
            <span>Não foi possível carregar as formas de pagamento.</span>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={onRecarregarOpcoes}
            >
              Tentar novamente
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-pagamento="formas">
            {formas.dados.map((forma) => (
              <Button
                key={forma.codigo}
                variant="outline"
                className="h-10 text-xs"
                disabled={forma.codigo === "FIADO" && jaTemFiado}
                title={
                  forma.codigo === "FIADO" && jaTemFiado
                    ? "A venda já tem uma linha de Fiado."
                    : undefined
                }
                onClick={() => onAdicionar(forma.codigo)}
                data-forma={forma.codigo}
              >
                {forma.rotulo}
              </Button>
            ))}
          </div>
        )}

        {pagamentos.length > 0 && (
          <ul className="space-y-2">
            {pagamentos.map((p, indice) => {
              const cartao = cartaoDaForma(p.forma);
              const fiado = p.forma === "FIADO";
              return (
                <li
                  key={p.id}
                  className="space-y-1.5 rounded-lg border border-border p-2"
                  data-linha={p.forma}
                >
                  <p className="text-[0.65rem] uppercase tracking-[0.18em] text-muted-foreground">
                    {fiado ? "A receber (Fiado)" : `Pagamento ${indice + 1}`}
                  </p>
                  <div className="flex items-center gap-2">
                    <span className="flex-1 text-sm font-medium">{rotulo(p.forma)}</span>
                    <CampoDecimal
                      valor={p.valor}
                      casasFixas
                      onChange={(valor) => onAlterarValor(p.id, valor)}
                      ariaLabel={
                        p.forma === "DINHEIRO"
                          ? "Valor recebido em dinheiro"
                          : fiado
                            ? "Valor a receber no Fiado"
                            : `Valor em ${rotulo(p.forma)}`
                      }
                      className="h-9 w-28"
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 text-muted-foreground hover:text-destructive"
                      onClick={() => onRemover(p.id)}
                      aria-label="Remover forma de pagamento"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>

                  {p.forma === "DINHEIRO" && (
                    <p className="text-[0.7rem] text-muted-foreground">
                      Digite o valor recebido da cliente. O troco é calculado sozinho.
                    </p>
                  )}

                  {cartao && (
                    <ResumoCartao
                      pagamento={p}
                      cartao={cartao}
                      adquirentes={adquirentes.dados.filter((a) => suportaModalidade(a, cartao))}
                      estadoAdquirentes={adquirentes.estado}
                      previa={previas[p.id]}
                      confirmado={confirmacoes[p.id]}
                      onRecarregar={onRecarregarOpcoes}
                      onRecalcularPrevias={onRecalcularPrevias}
                      onAlterarAdquirente={onAlterarAdquirente}
                      onAlterarParcelas={onAlterarParcelas}
                      onAlterarBandeira={onAlterarBandeira}
                      onConfirmarAcrescimo={onConfirmarAcrescimo}
                    />
                  )}

                  {p.forma === "PIX" && (
                    <ResumoPix
                      pagamento={p}
                      adquirentes={adquirentesParaPix(adquirentes.dados)}
                      estadoAdquirentes={adquirentes.estado}
                      onRecarregar={onRecarregarOpcoes}
                      onAlterarAdquirente={onAlterarAdquirente}
                    />
                  )}

                  {fiado && (
                    <ResumoFiado
                      pagamento={p}
                      opcoes={parcelasDoFiado(formas.dados)}
                      cliente={cliente}
                      onAlterarParcelas={onAlterarParcelas}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Soma em tempo real, pago agora, a receber, troco e UMA situação */}
      {pagamentos.length > 0 && (
        <div
          className="shrink-0 space-y-1.5 border-t border-border bg-surface px-4 py-3"
          data-pagamento="resumo"
        >
          <div className="flex items-center justify-between text-sm" data-resumo="soma">
            <span className="text-muted-foreground">Soma dos pagamentos</span>
            <span className="font-medium text-surface-foreground">
              {formatMoeda(totais.recebido)} de {formatMoeda(totaisVenda.total)}
            </span>
          </div>
          {temFiado && (
            <>
              <div className="flex items-center justify-between text-sm" data-resumo="pago-agora">
                <span className="text-muted-foreground">Pago agora</span>
                <span className="font-medium text-surface-foreground">
                  {formatMoeda(totais.pagoAgora)}
                </span>
              </div>
              <div className="flex items-center justify-between text-sm" data-resumo="a-receber">
                <span className="text-muted-foreground">A receber (Fiado)</span>
                <span className="font-medium text-surface-foreground">
                  {formatMoeda(totais.fiado)}
                </span>
              </div>
            </>
          )}
          {totais.troco > 0.001 && (
            <div
              className="flex items-center justify-between rounded-lg bg-accent px-3 py-2 text-sm"
              data-resumo="troco"
            >
              <span className="font-medium text-accent-foreground">Troco a devolver</span>
              <span className="font-semibold text-accent-foreground">
                {formatMoeda(totais.troco)}
              </span>
            </div>
          )}
          {situacao && (
            <p
              data-situacao={situacao.tipo}
              className={cn(
                "rounded-md px-2 py-1.5 text-center text-sm font-semibold",
                ESTILO_SITUACAO[situacao.tipo],
              )}
            >
              {situacao.texto}
              {situacao.detalhe && (
                <span className="block text-[0.7rem] font-normal">{situacao.detalhe}</span>
              )}
            </p>
          )}
        </div>
      )}

      {/* Ação principal da etapa — conferência antes do envio */}
      <div className="shrink-0 space-y-2 border-t border-border p-4">
        {bloqueado && (
          <p className="text-center text-[0.7rem] leading-snug text-destructive">
            Sem caixa aberto: solicite a abertura pelo MARIELA Backoffice para finalizar a venda.
          </p>
        )}
        {problemaExibido && (
          <div
            role="alert"
            className="space-y-1.5 text-center text-[0.7rem] leading-snug text-destructive"
          >
            <p>{problemaExibido}</p>
            {/* Fiado sem cliente: atalho para o MESMO diálogo de cliente do cabeçalho. */}
            {problemaExibido === MENSAGEM_FIADO_SEM_CLIENTE && onSelecionarCliente && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={onSelecionarCliente}
              >
                Selecionar cliente
              </Button>
            )}
          </div>
        )}
        <Button
          className="h-14 w-full text-base tracking-[0.12em]"
          disabled={
            pagamentos.length === 0 || enviando || bloqueado || totais.excedente > 0 || !!problema
          }
          onClick={onConferir}
        >
          {enviando ? <Loader2 className="size-5 animate-spin" /> : null}
          CONFERIR VENDA
        </Button>
      </div>
    </div>
  );
}
