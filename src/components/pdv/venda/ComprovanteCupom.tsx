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
 * G.4 — comprovante no formato CUPOM (bobina de 80 mm). Mesmo modelo e mesmos
 * dados do A4, só a apresentação muda: uma coluna, texto compacto, preto no
 * branco. Nenhum valor é calculado aqui.
 */

function Separador() {
  return <div className="my-2 border-t border-dashed border-zinc-400" aria-hidden />;
}

function Linha({
  rotulo,
  valor,
  forte = false,
  testId,
}: {
  rotulo: ReactNode;
  valor: string;
  forte?: boolean;
  testId?: string;
}) {
  return (
    <div
      className={cn("flex items-baseline justify-between gap-2", forte && "font-bold")}
      data-comprovante={testId}
    >
      <span className="min-w-0">{rotulo}</span>
      <span className="shrink-0 tabular-nums">{valor}</span>
    </div>
  );
}

export function ComprovanteCupom({
  modelo,
  moldura = true,
}: {
  modelo: ModeloComprovante;
  moldura?: boolean;
}) {
  const { loja, venda, cliente, totais, aReceber } = modelo;

  return (
    <article
      className={cn(
        "comprovante-papel bg-white text-[11px] leading-snug text-black",
        moldura ? "mx-auto w-[80mm] px-[4mm] py-[5mm] shadow-md" : "w-full",
      )}
      aria-label={`Comprovante da venda ${venda.codigo}`}
      data-comprovante="documento"
      data-formato="cupom"
    >
      <header className="comprovante-bloco text-center">
        <p className="brand-title text-xl leading-none text-brand" data-comprovante="marca">
          {loja.marca}
        </p>
        <p className="mt-0.5 text-[9px] uppercase tracking-[0.28em]">{loja.subtitulo}</p>
      </header>

      <Separador />

      <section className="comprovante-bloco space-y-0.5">
        <Linha rotulo="Venda" valor={venda.codigo} testId="codigo" />
        {venda.numero && <Linha rotulo="Nº" valor={venda.numero} testId="numero" />}
        <Linha rotulo="Data" valor={formatarData(venda.data, dataHora) ?? "—"} testId="data" />
        <Linha
          rotulo="Cliente"
          valor={cliente.identificado ? cliente.nome : "Consumidor final"}
          testId="cliente"
        />
        {cliente.identificado && (cliente.codigo || cliente.telefone) && (
          <p className="text-right" data-comprovante="cliente-detalhe">
            {[cliente.codigo, cliente.telefone].filter(Boolean).join(" · ")}
          </p>
        )}
        <Linha rotulo="Vendedora" valor={modelo.vendedora ?? "—"} testId="vendedora" />
      </section>

      <Separador />

      <section data-comprovante="itens">
        {modelo.itens.map((item, i) => {
          const promocao =
            item.emPromocao &&
            item.precoOriginal !== null &&
            item.precoOriginal !== item.precoPraticado;
          return (
            <div key={i} className="comprovante-bloco py-1">
              <p className="font-semibold">{item.nome}</p>
              {item.variacao && <p>{item.variacao}</p>}
              <Linha
                rotulo={
                  <>
                    {item.quantidade} x{" "}
                    {promocao && (
                      <span className="line-through">{formatMoeda(item.precoOriginal!)}</span>
                    )}{" "}
                    {formatMoeda(item.precoPraticado)}
                  </>
                }
                valor={formatMoeda(item.subtotal)}
              />
              {item.descontoItem > 0 && (
                <Linha rotulo="Desconto" valor={`− ${formatMoeda(item.descontoItem)}`} />
              )}
            </div>
          );
        })}
      </section>

      <Separador />

      <section className="comprovante-bloco space-y-0.5" data-comprovante="totais">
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
        <div className="pt-1 text-[13px]">
          <Linha rotulo="TOTAL" valor={formatMoeda(totais.valorFinal)} forte testId="total" />
        </div>
      </section>

      <Separador />

      <section className="comprovante-bloco space-y-0.5" data-comprovante="pagamentos">
        <Linha rotulo="Pagamento" valor={ROTULO_SITUACAO[modelo.situacao]} testId="situacao" />
        {modelo.pagamentos.length === 0 ? (
          <p>Nenhum pagamento no ato.</p>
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
        {totais.valorPago !== null && (
          <Linha
            rotulo="Valor pago"
            valor={formatMoeda(totais.valorPago)}
            forte
            testId="valor-pago"
          />
        )}
        {aReceber && (
          <Linha
            rotulo="Saldo pendente"
            valor={formatMoeda(aReceber.valor)}
            forte
            testId="saldo-pendente"
          />
        )}
      </section>

      {aReceber && aReceber.parcelas.length > 0 && (
        <>
          <Separador />
          <section className="space-y-0.5" data-comprovante="parcelas">
            <p className="comprovante-rotulo font-semibold">Parcelas a receber (Fiado)</p>
            {aReceber.parcelas.map((p) => (
              <div key={p.numero} className="comprovante-bloco flex justify-between gap-2">
                <span className="tabular-nums">
                  {p.numero}/{p.total}
                </span>
                <span className="tabular-nums">{formatarData(p.vencimento, dataCurta) ?? "—"}</span>
                <span className="tabular-nums">{formatMoeda(p.valor)}</span>
              </div>
            ))}
          </section>
        </>
      )}

      <Separador />

      <footer className="comprovante-bloco text-center text-[10px]">
        <p>{RODAPE_COMPROVANTE[0]}</p>
        <p>{RODAPE_COMPROVANTE[1]}</p>
      </footer>
    </article>
  );
}
