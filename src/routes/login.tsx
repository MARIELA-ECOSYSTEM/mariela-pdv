import { useEffect } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { MarielaMarca } from "@/components/pdv/MarielaMarca";
import { LoginFormulario } from "@/components/pdv/login/LoginFormulario";
import { usePdvAuth } from "@/features/auth/PdvAuthProvider";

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

function LoginPage() {
  const { status, erro, entrar } = usePdvAuth();
  const navigate = useNavigate();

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
    <main className="flex min-h-screen">
      <section className="gradient-brand relative hidden flex-1 flex-col justify-between p-14 lg:flex">
        <MarielaMarca invertido tamanho="lg" />
        <div className="max-w-md">
          <p className="brand-title text-3xl leading-snug text-primary-foreground">
            Moda feminina, atendimento impecável
          </p>
          <p className="mt-4 text-sm text-primary-foreground/75">
            Ponto de venda da loja física. Rápido no balcão, elegante como a marca.
          </p>
        </div>
        <p className="text-xs uppercase tracking-[0.3em] text-primary-foreground/50">
          Ecossistema Mariela
        </p>
      </section>

      <section className="flex flex-1 items-center justify-center bg-background px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="lg:hidden">
            <MarielaMarca tamanho="lg" />
          </div>

          <h1 className="mt-10 text-2xl font-semibold text-foreground">Acesso do vendedor</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Entre com seus dados para abrir a operação de venda.
          </p>

          <LoginFormulario
            carregando={carregando}
            // `erro` só existe após falha de login (status "erro") ou sessão
            // expirada (status "deslogado") e é limpo ao entrar/sair — por isso
            // é exibido nos dois casos.
            erro={erro && (status === "erro" || status === "deslogado") ? erro : null}
            onEntrar={entrarComDados}
          />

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
