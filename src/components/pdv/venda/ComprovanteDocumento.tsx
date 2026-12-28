import { Fragment, type ReactNode } from "react";
import { formatMoeda } from "@/lib/format";
import type { ModeloComprovante } from "@/lib/comprovante";
import { cn } from "@/lib/utils";
import {
  RODAPE_COMPROVANTE,
  ROTULO_SITUACAO,
  dataCurta,
  dataHora,
  formatarData,
} from "./comprovante-exibicao";

/**
 * G.3 — "papel" do comprovante. Só EXIBE o modelo montado em
 * `lib/comprovante.ts` (venda registrada pelo backend): nenhum valor é
 * calculado aqui. Cores fixas de papel (claro) para ficar igual em qualquer
 * tema e servir de base para a impressão (G.4).
 */

function Rotulo({ children }: { children: ReactNode }) {
  return (
    <p className="comprovante-rotulo text-[0.65rem] font-semibold uppercase tracking-[0.18em] text-zinc-500">
      {children}
    </p>
  );
}

function Linha({
  rotulo,
  valor,
  destaque = false,
  testId,
}: {
  rotulo: string;
  valor: string;
  destaque?: boolean;
  testId?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-4",
        destaque ? "text-base font-semibold text-zinc-900" : "text-sm text-zinc-700",
      )}
      data-comprovante={testId}
    >
      <span>{rotulo}</span>
      <span className="tabular-nums">{valor}</span>
    </div>
  );
}

/** Formato A4 (também a pré-visualização padrão). `moldura` = cartão na tela. */
export function ComprovanteDocumento({
  modelo,
  moldura = true,
}: {
  modelo: ModeloComprovante;
  moldura?: boolean;
}) {
  const { loja, venda, cliente, totais, aReceber } = modelo;
  const data = formatarData(venda.data, dataHora);

  return (
    <article
      className={cn(
        "comprovante-papel w-full bg-white text-zinc-900",
        moldura && "mx-auto max-w-2xl rounded-lg border border-zinc-200 px-8 py-7 shadow-sm",
      )}
      aria-label={`Comprovante da venda ${venda.codigo}`}
      data-comprovante="documento"
      data-formato="a4"
    >
      {/* Cabeçalho da loja (fixo na primeira versão) */}
      <header className="comprovante-bloco border-b border-zinc-200 pb-4 text-center">
        <p className="brand-title text-3xl leading-none text-brand" data-comprovante="marca">
          {loja.marca}
        </p>
        <p className="mt-1 text-xs font-medium uppercase tracking-[0.28em] text-zinc-500">
          {loja.subtitulo}
        </p>
      </header>

      {/* Venda */}
      <section className="comprovante-bloco grid grid-cols-2 gap-x-6 gap-y-3 border-b border-zinc-200 py-4">
        <div>
          <Rotulo>Venda</Rotulo>
          <p className="text-sm font-semibold" data-comprovante="codigo">
            {venda.codigo}
          </p>
          {venda.numero && (
            <p className="text-xs text-zinc-500" data-comprovante="numero">
              Nº {venda.numero}
            </p>
          )}
        </div>
        <div className="text-right">
          <Rotulo>Data</Rotulo>
          <p className="text-sm font-medium" data-comprovante="data">
            {data ?? "—"}
          </p>
        </div>
        <div>
          <Rotulo>Cliente</Rotulo>
          <p className="text-sm font-medium" data-comprovante="cliente">
            {cliente.identificado ? cliente.nome : "Consumidor final"}
          </p>
          {cliente.identificado && (cliente.codigo || cliente.telefone) && (
            <p className="text-xs text-zinc-500" data-comprovante="cliente-detalhe">
              {[cliente.codigo, cliente.telefone].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <div className="text-right">
          <Rotulo>Vendedora</Rotulo>
          <p className="text-sm font-medium" data-comprovante="vendedora">
            {modelo.vendedora ?? "—"}
          </p>
        </div>
      </section>

      {/* Produtos */}
      <section className="border-b border-zinc-200 py-4">
        <Rotulo>Produtos</Rotulo>
        <table className="mt-2 w-full text-sm" data-comprovante="itens">
          <thead>
            <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
              <th className="py-1.5 font-medium">Produto</th>
              <th className="py-1.5 text-center font-medium">Qtd</th>
              <th className="py-1.5 text-right font-medium">Preço</th>
              <th className="py-1.5 text-right font-medium">Desconto</th>
              <th className="py-1.5 text-right font-medium">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {modelo.itens.map((item, i) => {
              const promocao =
                item.emPromocao &&
                item.precoOriginal !== null &&
                item.precoOriginal !== item.precoPraticado;
              return (
                <tr key={i} className="border-b border-zinc-100 align-top last:border-0">
                  <td className="py-2 pr-3">
                    <p className="font-medium">{item.nome}</p>
                    {item.variacao && <p className="text-xs text-zinc-500">{item.variacao}</p>}
                  </td>
                  <td className="py-2 text-center tabular-nums">{item.quantidade}</td>
                  <td className="py-2 text-right tabular-nums">
                    {promocao && (
                      <span className="block text-xs text-zinc-400 line-through">
                        {formatMoeda(item.precoOriginal!)}
                      </span>
                    )}
                    {formatMoeda(item.precoPraticado)}
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    {item.descontoItem > 0 ? `− ${formatMoeda(item.descontoItem)}` : "—"}
                  </td>
                  <td className="py-2 text-right font-medium tabular-nums">
                    {formatMoeda(item.subtotal)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {/* Totais — exatamente como registrados */}
      <section
        className="comprovante-bloco space-y-1.5 border-b border-zinc-200 py-4"
        data-comprovante="totais"
      >
        {totais.valorBruto !== null && (
          <Linha rotulo="Subtotal" valor={formatMoeda(totais.valorBruto)} testId="subtotal" />
        )}
        {totais.descontoPromocional > 0 && (
          <Linha
            rotulo="Descontos promocionais"
            valor={`− ${formatMoeda(totais.descontoPromocional)}`}
            testId="desconto-promocional"
          />
        )}
        {totais.descontoVenda > 0 && (
          <Linha
            rotulo="Desconto da venda"
            valor={`− ${formatMoeda(totais.descontoVenda)}`}
            testId="desconto-venda"
          />
        )}
        {totais.descontoTotal > 0 && (
          <Linha
            rotulo="Total de descontos"
            valor={`− ${formatMoeda(totais.descontoTotal)}`}
            testId="desconto-total"
          />
        )}
        <div className="pt-1">
          <Linha
            rotulo="Total da venda"
            valor={formatMoeda(totais.valorFinal)}
            destaque
            testId="total"
          />
        </div>
      </section>

      {/* Pagamentos */}
      <section
        className="comprovante-bloco space-y-1.5 border-b border-zinc-200 py-4"
        data-comprovante="pagamentos"
      >
        <div className="flex items-center justify-between">
          <Rotulo>Pagamento</Rotulo>
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-[0.14em]",
              modelo.situacao === "quitada"
                ? "bg-emerald-50 text-emerald-700"
                : "bg-amber-50 text-amber-700",
            )}
            data-comprovante="situacao"
          >
            {ROTULO_SITUACAO[modelo.situacao]}
          </span>
        </div>
        {modelo.pagamentos.length === 0 ? (
          <p className="text-sm text-zinc-500">Nenhum pagamento no ato.</p>
        ) : (
          modelo.pagamentos.map((p, i) => (
            <Fragment key={i}>
              <Linha rotulo={p.rotulo} valor={formatMoeda(p.valor)} testId="pagamento" />
              {/* Item 4 — crédito com acréscimo do parcelamento: o que a cliente pagou no cartão. */}
              {p.valorCobrado !== null && (
                <>
                  <Linha
                    rotulo="Acréscimo do parcelamento"
                    valor={formatMoeda(p.acrescimo)}
                    testId="acrescimo"
                  />
                  <Linha
                    rotulo="Cobrado no cartão"
                    valor={formatMoeda(p.valorCobrado)}
                    testId="cobrado"
                  />
                </>
              )}
            </Fragment>
          ))
        )}
        {(totais.valorPago !== null || aReceber) && (
          <div className="space-y-1.5 pt-2">
            {totais.valorPago !== null && (
              <Linha
                rotulo="Valor pago"
                valor={formatMoeda(totais.valorPago)}
                destaque
                testId="valor-pago"
              />
            )}
            {aReceber && (
              <Linha
                rotulo="Saldo pendente"
                valor={formatMoeda(aReceber.valor)}
                destaque
                testId="saldo-pendente"
              />
            )}
          </div>
        )}
      </section>

      {/* Fiado — parcelas como registradas */}
      {aReceber && aReceber.parcelas.length > 0 && (
        <section className="border-b border-zinc-200 py-4" data-comprovante="parcelas">
          <Rotulo>Parcelas a receber (Fiado)</Rotulo>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                <th className="py-1.5 font-medium">Parcela</th>
                <th className="py-1.5 font-medium">Vencimento</th>
                <th className="py-1.5 text-right font-medium">Valor</th>
              </tr>
            </thead>
            <tbody>
              {aReceber.parcelas.map((p) => (
                <tr key={p.numero} className="border-b border-zinc-100 last:border-0">
                  <td className="py-1.5 tabular-nums">
                    {p.numero}/{p.total}
                  </td>
                  <td className="py-1.5 tabular-nums">
                    {formatarData(p.vencimento, dataCurta) ?? "—"}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{formatMoeda(p.valor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <footer className="comprovante-bloco pt-4 text-center text-xs text-zinc-500">
        <p>{RODAPE_COMPROVANTE[0]}</p>
        <p className="mt-1">{RODAPE_COMPROVANTE[1]}</p>
      </footer>
    </article>
  );
}
