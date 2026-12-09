# Formas de pagamento no PDV (Fase 5.2, v0.1.4)

> Contrato vigente desde a v0.1.4. Exige o Backend com a Fase 5.1
> (`mariela-backend/src/modules/vendas/formas-pagamento.ts`). Substitui o
> contrato antigo de forma em texto livre, `modalidade` e `totalParcelas`
> (ver `docs/homologacao/F5.2-encerramento-pagamentos.md`, observações
> O-04 e O-05, que deixam de valer).

## 1. Lista fechada

| Código              | Rótulo na tela    | Maquininha                               | Parcelas         | Troco | Gaveta |
| ------------------- | ----------------- | ---------------------------------------- | ---------------- | ----- | ------ |
| `DINHEIRO`          | Dinheiro          | não                                      | 1                | sim   | sim    |
| `PIX`               | PIX               | não                                      | 1                | não   | não    |
| `CARTAO_DE_DEBITO`  | Cartão de débito  | obrigatória, com tarifa de débito        | exatamente 1     | não   | não    |
| `CARTAO_DE_CREDITO` | Cartão de crédito | obrigatória, com tarifa para as parcelas | as da maquininha | não   | não    |
| `FIADO`             | Fiado             | não                                      | 1 a 12           | não   | não    |

- A tela carrega a lista de `GET /pdv/pagamentos/formas`
  (`{ codigo, rotulo, exigeAdquirente, parcelasMax, troco, gaveta }`) e
  mostra os códigos recebidos na **ordem oficial** acima (a ordem da resposta
  não é regra). Itens com código desconhecido são ignorados; uma resposta sem
  nenhum código conhecido (por exemplo, o `string[]` do Backend antigo) é
  tratada como erro, com "Tentar novamente".
- As regras essenciais de cada código ficam também no PDV
  (`REGRAS_FORMA`, `src/lib/pagamento.ts`) e são usadas na validação, mesmo
  que a resposta venha diferente. O rótulo da API é usado quando presente.
- Nenhuma forma é deduzida por texto, regex ou nome, e não existe cadastro
  local de formas.

## 2. Composição da venda

- Uma venda pode ter várias linhas; a soma das linhas é **exatamente** o total
  (nem a menos, nem a mais). Valores negativos, zero ou inválidos são recusados.
- **Dinheiro:** a vendedora digita o valor **recebido**. O que passar do total
  vira troco, só a partir do dinheiro; o payload leva o valor aplicado
  (recebido − troco) e nunca o troco. Uma linha de dinheiro inteira absorvida
  pelo troco não é enviada.
- **PIX e cartões** nunca têm troco: valor acima do total é recusado.
- **FIADO** é o saldo que a cliente fica devendo, não dinheiro recebido: no
  máximo uma linha, exige cliente, parcelas de 1 a 12 (separadas das parcelas
  de cartão). Na tela aparece como "A receber (Fiado)", e o resumo mostra a
  soma das linhas, o pago agora, o valor a receber e o troco.

## 3. Maquininhas e parcelas

- Só os cartões mostram maquininha, e só as que aceitam aquele cartão
  (`GET /pdv/pagamentos/adquirentes` devolve apenas ativas com tarifa).
- Débito: 1 parcela. Crédito: as parcelas com tarifa configurada na
  maquininha escolhida; trocar a maquininha reajusta as parcelas.
- Uma maquininha que saiu da lista de ativas, sem o cartão escolhido ou sem
  tarifa para as parcelas impede conferir a venda.

## 4. `POST /pdv/vendas`

Cada linha de `pagamentos` leva só os campos de `PagamentoVendaPdvDto`:

| Forma               | Campos enviados                                                      |
| ------------------- | -------------------------------------------------------------------- |
| `DINHEIRO`, `PIX`   | `forma`, `valor`                                                     |
| `CARTAO_DE_DEBITO`  | `forma`, `valor`, `adquirenteId`, `parcelas: 1`                      |
| `CARTAO_DE_CREDITO` | `forma`, `valor`, `adquirenteId`, `parcelas`                         |
| `FIADO`             | `forma`, `valor`, `parcelas` (o cliente vai em `clienteId` da venda) |

`modalidade` e `totalParcelas` não são enviados (o Backend recusa campos
desconhecidos com 400).

## 5. Erros

- Recusas 400 do Backend mostram a mensagem específica
  (`errors[0].message`: soma, adquirente, parcelas, cliente, forma). A venda não
  é criada, o carrinho e os pagamentos continuam na tela e a correção reenvia
  com a **mesma** chave de idempotência.
- Timeout, falha de rede e 5xx continuam como "resultado desconhecido": a
  repetição usa a mesma chave e o Backend não registra em dobro.

## 6. Comprovante

Os pagamentos registrados chegam com o código; o comprovante mostra o rótulo
("Cartão de crédito · 3x"). Um texto antigo gravado antes da Fase 5.1 aparece
como foi gravado.
