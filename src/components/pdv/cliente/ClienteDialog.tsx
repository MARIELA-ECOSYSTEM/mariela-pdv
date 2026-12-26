import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ClienteBusca } from "@/components/pdv/cliente/ClienteBusca";
import { ClienteCadastro } from "@/components/pdv/cliente/ClienteCadastro";
import { valoresIniciaisDaBusca, type ValoresCadastroCliente } from "@/lib/cliente-cadastro";
import type { PdvCliente } from "@/types/cliente";

/**
 * Seleção do cliente da venda. Item 3 do backlog — o MESMO diálogo também cadastra: "Cadastrar novo cliente" troca a
 * busca pelo formulário (pré-preenchido com o termo procurado) e, ao salvar, o cliente criado é SELECIONADO pelo mesmo
 * `onSelecionar` da busca (a venda segue com `clienteId`, como sempre). Continuar sem cliente segue possível.
 */
export function ClienteDialog({
  aberto,
  onFechar,
  onSelecionar,
}: {
  aberto: boolean;
  onFechar: () => void;
  onSelecionar: (cliente: PdvCliente) => void;
}) {
  const [modo, setModo] = useState<"busca" | "cadastro">("busca");
  const [valoresIniciais, setValoresIniciais] = useState<ValoresCadastroCliente>(() =>
    valoresIniciaisDaBusca(""),
  );
  const [buscaInicial, setBuscaInicial] = useState("");
  // Remonta a busca quando ela precisa começar com um termo novo (volta do 409).
  const [versaoBusca, setVersaoBusca] = useState(0);

  // Cada abertura começa na busca, vazia.
  useEffect(() => {
    if (aberto) {
      setModo("busca");
      setBuscaInicial("");
      setVersaoBusca((v) => v + 1);
    }
  }, [aberto]);

  function selecionar(cliente: PdvCliente) {
    onSelecionar(cliente);
    onFechar();
  }

  const cadastro = modo === "cadastro";

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="flex max-h-[85vh] max-w-lg flex-col overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{cadastro ? "Cadastrar cliente" : "Selecionar cliente"}</DialogTitle>
          <DialogDescription>
            {cadastro
              ? "Nome e telefone são obrigatórios. Ao salvar, a cliente já fica selecionada na venda."
              : "Busque por nome ou telefone."}
          </DialogDescription>
        </DialogHeader>

        {cadastro ? (
          <ClienteCadastro
            valoresIniciais={valoresIniciais}
            onCadastrado={selecionar}
            onVoltar={() => setModo("busca")}
            onBuscarTelefone={(telefone) => {
              setBuscaInicial(telefone);
              setVersaoBusca((v) => v + 1);
              setModo("busca");
            }}
          />
        ) : (
          <>
            <ClienteBusca
              key={versaoBusca}
              ativo={aberto}
              autoFocus
              buscaInicial={buscaInicial}
              onSelecionar={selecionar}
              onCadastrar={(busca) => {
                setValoresIniciais(valoresIniciaisDaBusca(busca));
                setModo("cadastro");
              }}
            />

            <Button variant="ghost" onClick={onFechar}>
              Continuar sem cliente
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
