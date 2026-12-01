import { useState } from "react";
import { Eye, EyeOff, Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Formulário de login do PDV (código da vendedora + senha).
 *
 * - No envio, os valores são lidos dos PRÓPRIOS campos do formulário
 *   (`FormData`), não só do estado React: um preenchimento automático do
 *   navegador que ainda não disparou `onChange` não chega vazio à API.
 * - Campos vazios são barrados aqui, com mensagem clara, em vez de seguirem
 *   para o backend (que responderia 400 "Código/Senha é obrigatório").
 * - O contrato não muda: quem traduz para `{ codigo, senha }` é `auth.api.ts`.
 */
export function LoginFormulario({
  carregando,
  erro,
  onEntrar,
}: {
  carregando: boolean;
  /** Erro vindo da autenticação (credencial inválida, sessão expirada…). */
  erro: string | null;
  onEntrar: (codigo: string, senha: string) => void | Promise<unknown>;
}) {
  const [codigo, setCodigo] = useState("");
  const [senha, setSenha] = useState("");
  const [senhaVisivel, setSenhaVisivel] = useState(false);
  const [erroLocal, setErroLocal] = useState<string | null>(null);

  function enviar(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (carregando) return;
    const dados = new FormData(event.currentTarget);
    const codigoAtual = String(dados.get("codigo") ?? "").trim();
    const senhaAtual = String(dados.get("senha") ?? "");
    if (!codigoAtual && !senhaAtual) {
      setErroLocal("Informe o código da vendedora e a senha.");
      return;
    }
    if (!codigoAtual) {
      setErroLocal("Informe o código da vendedora.");
      return;
    }
    if (!senhaAtual) {
      setErroLocal("Informe a senha.");
      return;
    }
    setErroLocal(null);
    void onEntrar(codigoAtual, senhaAtual);
  }

  const mensagem = erroLocal ?? erro;

  // F.14 — aparência dos campos do login do Backoffice (fundo de cartão, borda
  // que reage ao hover, anel de foco suave). Só classes; o componente Input é o de sempre.
  const estiloCampo =
    "h-10 bg-card text-sm placeholder:text-muted-foreground/70 hover:border-primary/30 focus-visible:border-primary/45 focus-visible:ring-[3px] focus-visible:ring-ring/20";

  return (
    <form onSubmit={enviar} noValidate className="mt-8 space-y-5">
      <div className="space-y-2">
        <Label htmlFor="login">Código da vendedora</Label>
        <Input
          id="login"
          name="codigo"
          autoFocus
          autoComplete="username"
          value={codigo}
          onChange={(e) => {
            setCodigo(e.target.value);
            setErroLocal(null);
          }}
          placeholder="Ex.: VEN-0001"
          className={estiloCampo}
          disabled={carregando}
          aria-invalid={erroLocal !== null && !codigo.trim() ? true : undefined}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="senha">Senha</Label>
        <div className="relative">
          <Input
            id="senha"
            name="senha"
            type={senhaVisivel ? "text" : "password"}
            autoComplete="current-password"
            value={senha}
            onChange={(e) => {
              setSenha(e.target.value);
              setErroLocal(null);
            }}
            placeholder="••••••••"
            className={`${estiloCampo} pr-10`}
            disabled={carregando}
            aria-invalid={erroLocal !== null && !senha ? true : undefined}
          />
          {/* type="button": nunca envia o formulário. Só troca a exibição; o valor não muda. */}
          <button
            type="button"
            onClick={() => setSenhaVisivel((v) => !v)}
            aria-label={senhaVisivel ? "Ocultar senha" : "Mostrar senha"}
            aria-pressed={senhaVisivel}
            aria-controls="senha"
            title={senhaVisivel ? "Ocultar senha" : "Mostrar senha"}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {senhaVisivel ? (
              <EyeOff aria-hidden className="size-4" />
            ) : (
              <Eye aria-hidden className="size-4" />
            )}
          </button>
        </div>
      </div>

      {mensagem && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {mensagem}
        </p>
      )}

      <Button type="submit" className="h-10 w-full shadow-none" disabled={carregando}>
        {carregando ? <Loader2 className="size-4 animate-spin" /> : null}
        {carregando ? "Entrando…" : "Entrar"}
      </Button>
    </form>
  );
}
