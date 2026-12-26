import { useRef, useState } from "react";
import { Loader2, Search, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  NOME_CLIENTE_MAXIMO,
  OBSERVACAO_CLIENTE_MAXIMO,
  TELEFONE_CLIENTE_MAXIMO,
  validarCadastroCliente,
  type CampoCadastroCliente,
  type ErrosCadastroCliente,
  type ValoresCadastroCliente,
} from "@/lib/cliente-cadastro";
import { PdvHttpError } from "@/services/api/client";
import { pdvDataSource } from "@/services/pdv-data-source";
import type { PdvCliente } from "@/types/cliente";

/**
 * Item 3 do backlog — cadastro RÁPIDO de cliente no atendimento (POST /api/v1/pdv/clientes pela porta de dados).
 *
 * - Campos: nome e telefone (obrigatórios), data de nascimento e observação (opcionais). Foto e endereço ficam no
 *   Backoffice.
 * - Validação local só para avisar antes do envio (`validarCadastroCliente`); o backend é a autoridade.
 * - Envio único: guarda síncrona por ref + botão desabilitado enquanto envia (duplo clique não cria duas requisições).
 * - Telefone já cadastrado (409): mensagem clara e atalho para BUSCAR esse telefone na mesma busca de sempre — nunca um
 *   segundo cadastro.
 * - Sucesso: `onCadastrado(cliente)` — quem chama seleciona o cliente na venda.
 */
export function ClienteCadastro({
  valoresIniciais,
  onCadastrado,
  onVoltar,
  onBuscarTelefone,
}: {
  valoresIniciais: ValoresCadastroCliente;
  onCadastrado: (cliente: PdvCliente) => void;
  onVoltar: () => void;
  /** 409 — volta para a busca já filtrada pelo telefone informado. */
  onBuscarTelefone: (telefone: string) => void;
}) {
  const [valores, setValores] = useState<ValoresCadastroCliente>(valoresIniciais);
  const [erros, setErros] = useState<ErrosCadastroCliente>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [telefoneDuplicado, setTelefoneDuplicado] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);

  function alterar(campo: CampoCadastroCliente, valor: string) {
    setValores((anteriores) => ({ ...anteriores, [campo]: valor }));
    setErros((anteriores) => ({ ...anteriores, [campo]: undefined }));
    setErroGeral(null);
    if (campo === "telefone") setTelefoneDuplicado(null);
  }

  async function enviar(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (enviandoRef.current) return;
    const { erros: novosErros, payload } = validarCadastroCliente(valores);
    setErros(novosErros);
    setTelefoneDuplicado(null);
    if (Object.values(novosErros).some(Boolean)) {
      setErroGeral(null);
      return;
    }
    enviandoRef.current = true;
    setEnviando(true);
    setErroGeral(null);
    try {
      const cliente = await pdvDataSource.clientes.criar(payload);
      onCadastrado(cliente);
    } catch (erro) {
      if (erro instanceof PdvHttpError && erro.status === 409) {
        setTelefoneDuplicado(payload.telefone);
        setErroGeral(erro.message);
      } else {
        setErroGeral(
          erro instanceof Error && erro.message
            ? erro.message
            : "Não foi possível cadastrar a cliente agora.",
        );
      }
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  const campo = (id: CampoCadastroCliente) => ({
    id: `cliente-${id}`,
    name: id,
    value: valores[id],
    disabled: enviando,
    "aria-invalid": erros[id] ? true : undefined,
    "aria-describedby": erros[id] ? `cliente-${id}-erro` : undefined,
  });

  const erroDoCampo = (id: CampoCadastroCliente) =>
    erros[id] ? (
      <p id={`cliente-${id}-erro`} className="text-xs text-destructive">
        {erros[id]}
      </p>
    ) : null;

  return (
    <form
      onSubmit={enviar}
      noValidate
      className="flex min-h-0 flex-col gap-3"
      aria-label="Cadastrar cliente"
    >
      <div className="space-y-1.5">
        <Label htmlFor="cliente-nome">Nome *</Label>
        <Input
          {...campo("nome")}
          autoFocus={!valores.nome}
          maxLength={NOME_CLIENTE_MAXIMO}
          autoComplete="off"
          onChange={(e) => alterar("nome", e.target.value)}
          placeholder="Nome da cliente"
          className="h-11"
        />
        {erroDoCampo("nome")}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="cliente-telefone">Telefone (WhatsApp) *</Label>
        <Input
          {...campo("telefone")}
          autoFocus={Boolean(valores.nome) && !valores.telefone}
          type="tel"
          inputMode="tel"
          maxLength={TELEFONE_CLIENTE_MAXIMO}
          autoComplete="off"
          onChange={(e) => alterar("telefone", e.target.value)}
          placeholder="(83) 99999-9999"
          className="h-11"
        />
        {erroDoCampo("telefone")}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="cliente-dataNascimento">Data de nascimento (opcional)</Label>
        <Input
          {...campo("dataNascimento")}
          type="date"
          onChange={(e) => alterar("dataNascimento", e.target.value)}
          className="h-11"
        />
        {erroDoCampo("dataNascimento")}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="cliente-observacao">Observação (opcional)</Label>
        <Textarea
          {...campo("observacao")}
          rows={2}
          maxLength={OBSERVACAO_CLIENTE_MAXIMO}
          onChange={(e) => alterar("observacao", e.target.value)}
          placeholder="Ex.: prefere tons claros"
        />
        {erroDoCampo("observacao")}
      </div>

      {erroGeral && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
        >
          <span className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>{erroGeral}</span>
          </span>
          {telefoneDuplicado && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => onBuscarTelefone(telefoneDuplicado)}
            >
              <Search className="size-4" /> Buscar cliente com este telefone
            </Button>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" onClick={onVoltar} disabled={enviando}>
          Voltar à busca
        </Button>
        <Button type="submit" disabled={enviando}>
          {enviando && <Loader2 className="size-4 animate-spin" />}
          {enviando ? "Salvando…" : "Salvar cliente"}
        </Button>
      </div>
    </form>
  );
}
