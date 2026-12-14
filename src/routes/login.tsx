import { useEffect } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarielaMarca } from "@/components/pdv/MarielaMarca";
import { LoginFormulario } from "@/components/pdv/login/LoginFormulario";
import { AtualizacaoStatus } from "@/components/pdv/login/AtualizacaoStatus";
import { useAtualizacao } from "@/features/atualizacao/useAtualizacao";
import { usePdvAuth } from "@/features/auth/pdv-auth-context";
import { usePdvTema } from "@/features/tema/pdv-tema-context";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Entrar — MARIELA PDV" },
      {
        name: "description",
        content: "Acesso do vendedor ao ponto de venda MARIELA em loja física.",
      },
      { property: "og:title", content: "Entrar — MARIELA PDV" },
      {
        property: "og:description",
        content: "Acesso do vendedor ao ponto de venda MARIELA em loja física.",
      },
    ],
  }),
  component: LoginPage,
});

/**
 * F.14 — mesma composição visual do login do MARIELA Backoffice v0.1.6: painel
 * da marca em roxo profundo à esquerda e formulário sobre o fundo claro à
 * direita. Só aparência: a autenticação e o formulário são os de sempre.
 */
function LoginPage() {
  const { status, erro, entrar } = usePdvAuth();
  const { tema, alternarTema } = usePdvTema();
  const navigate = useNavigate();
  // Verificação de atualização (mesmo mecanismo do Backoffice). Independente do
  // login: nunca bloqueia o formulário, mesmo se falhar.
  const atualizacao = useAtualizacao();

  useEffect(() => {
    if (status === "autenticado") void navigate({ to: "/" });
  }, [status, navigate]);

  const carregando = status === "autenticando";

  /** Mesmo fluxo de antes: autentica e, se der certo, vai para o PDV. */
  async function entrarComDados(codigo: string, senha: string) {
    const ok = await entrar(codigo, senha);
    if (ok) void navigate({ to: "/" });
  }

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.15fr_1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-plum px-16 py-16 text-plum-foreground lg:flex">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-32 top-1/4 size-[26rem] rounded-full bg-lilac/10 blur-3xl"
        />
        <div className="relative">
          <span className="block font-brand text-4xl font-medium tracking-[0.34em] text-lilac">
            MARIELA
          </span>
          <span
            aria-hidden
            className="mt-4 block h-px w-40 bg-linear-to-r from-lilac/85 to-transparent opacity-70"
          />
          <span className="mt-4 block text-[0.6rem] font-medium uppercase tracking-[0.3em] text-plum-foreground/50">
            Ponto de venda
          </span>
        </div>
        <div className="relative max-w-md">
          <h2 className="font-brand text-[2.75rem] font-medium leading-[1.15]">
            Moda feminina, atendimento impecável.
          </h2>
          <p className="mt-5 text-sm leading-relaxed text-plum-foreground/65">
            Ponto de venda da loja física. Rápido no balcão, elegante como a marca.
          </p>
        </div>
        <p className="relative text-[0.6rem] uppercase tracking-[0.22em] text-plum-foreground/40">
          Acesso restrito · Mariela Loja
        </p>
      </section>

      <section className="relative flex items-center justify-center bg-background px-6 py-14">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={alternarTema}
          className="absolute right-6 top-6 text-muted-foreground"
          aria-label={tema === "escuro" ? "Usar tema claro" : "Usar tema escuro"}
          title={tema === "escuro" ? "Usar tema claro" : "Usar tema escuro"}
        >
          {tema === "escuro" ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>

        <div className="w-full max-w-sm">
          {/* Telas estreitas (sem o painel da marca): assinatura compacta. */}
          <div className="mb-10 lg:hidden">
            <MarielaMarca tamanho="lg" />
          </div>

          <span className="block text-[0.6875rem] font-medium uppercase leading-4 tracking-[0.16em] text-muted-foreground">
            Acesso da vendedora
          </span>
          <h1 className="mt-2 font-brand text-4xl font-medium text-foreground">Entrar no PDV</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Entre com seu código e senha para abrir a operação de venda.
          </p>

          <LoginFormulario
            carregando={carregando}
            // `erro` só existe após falha de login (status "erro") ou sessão
            // expirada (status "deslogado") e é limpo ao entrar/sair — por isso
            // é exibido nos dois casos.
            erro={erro && (status === "erro" || status === "deslogado") ? erro : null}
            onEntrar={entrarComDados}
          />

          <AtualizacaoStatus status={atualizacao} />

          {status === "carregando" && (
            <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Verificando sessão…
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
