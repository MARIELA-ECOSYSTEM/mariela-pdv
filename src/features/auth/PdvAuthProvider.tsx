import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import {
  AVISO_COFRE_INDISPONIVEL,
  PdvTokenStorage,
  prepararSessaoPdv,
} from "@/lib/pdv-token-storage";
import { ehFalhaDeConexao, onSessaoExpirada } from "@/services/api/client";
import { pdvDataSource } from "@/services/pdv-data-source";
import type { PdvAuthStatus, PdvVendedor } from "@/types/auth";
import { PdvAuthContext } from "./pdv-auth-context";

/**
 * Autenticação exclusiva do MARIELA PDV.
 *
 * - Nada é importado do Backoffice (sem auth-context, use-auth, session).
 * - Fase 8.5 (E-09) — tokens no Windows Credential Manager (credencial própria do
 *   PDV), nunca no localStorage; a sessão é carregada do cofre na abertura
 *   (`prepararSessaoPdv`). Ver `lib/pdv-token-storage.ts`.
 * - Toda a autenticação passa pela porta pdvDataSource.auth, então trocar o
 *   mock pela API real (POST /auth/login, POST /auth/logout, GET /auth/me)
 *   é apenas mudar VITE_PDV_DATA_SOURCE — nenhum componente muda.
 */

const VENDEDOR_KEY = "mariela-pdv.vendedor";

function lerVendedorLocal(): PdvVendedor | null {
  if (typeof window === "undefined") return null;
  try {
    const bruto = window.localStorage.getItem(VENDEDOR_KEY);
    return bruto ? (JSON.parse(bruto) as PdvVendedor) : null;
  } catch {
    return null;
  }
}

function gravarVendedorLocal(vendedor: PdvVendedor | null) {
  if (typeof window === "undefined") return;
  if (vendedor) window.localStorage.setItem(VENDEDOR_KEY, JSON.stringify(vendedor));
  else window.localStorage.removeItem(VENDEDOR_KEY);
}

export function PdvAuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<PdvAuthStatus>("carregando");
  const [vendedor, setVendedor] = useState<PdvVendedor | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const limparSessaoLocal = useCallback(() => {
    void PdvTokenStorage.clear();
    gravarVendedorLocal(null);
    setVendedor(null);
  }, []);

  // Restaura a sessão: carrega o cofre (Fase 8.5), token presente + GET /auth/me (ou equivalente do mock).
  useEffect(() => {
    let ativo = true;
    void (async () => {
      await prepararSessaoPdv();
      if (!ativo) return;
      if (!PdvTokenStorage.getAccessToken()) {
        setStatus("deslogado");
        return;
      }
      try {
        const atual = await pdvDataSource.auth.me();
        if (!ativo) return;
        const restaurado = lerVendedorLocal() ?? atual;
        setVendedor(restaurado);
        gravarVendedorLocal(restaurado);
        setStatus("autenticado");
      } catch (error) {
        if (!ativo) return;
        // F.7 (D-01): falha de CONEXÃO (rede, timeout, servidor indisponível,
        // sessão não confirmada no refresh) não é recusa da sessão — mantém os
        // tokens e o vendedor já conhecido neste dispositivo. Se o backend de
        // fato recusar a sessão depois, `onSessaoExpirada` encerra.
        const conhecido = lerVendedorLocal();
        if (ehFalhaDeConexao(error) && conhecido && PdvTokenStorage.getAccessToken()) {
          setVendedor(conhecido);
          setStatus("autenticado");
          return;
        }
        limparSessaoLocal();
        setStatus("deslogado");
      }
    })();
    return () => {
      ativo = false;
    };
  }, [limparSessaoLocal]);

  // Logout automático quando o refresh não consegue renovar a sessão.
  useEffect(
    () =>
      onSessaoExpirada(() => {
        limparSessaoLocal();
        setErro("Sua sessão expirou. Entre novamente para continuar.");
        setStatus("deslogado");
      }),
    [limparSessaoLocal],
  );

  const entrar = useCallback(async (login: string, senha: string) => {
    setErro(null);
    setStatus("autenticando");
    try {
      const autenticado = await pdvDataSource.auth.login({ login, senha });
      gravarVendedorLocal(autenticado);
      setVendedor(autenticado);
      setStatus("autenticado");
      // Fase 8.5 (E-09) — o login vale nesta abertura mesmo se o cofre falhar; só não sobrevive a reabrir o PDV.
      if ((await PdvTokenStorage.aguardarPersistencia()) === "falhou") {
        toast.warning(AVISO_COFRE_INDISPONIVEL);
      }
      return true;
    } catch (error) {
      setStatus("erro");
      setErro(
        error instanceof Error && error.message
          ? error.message
          : "Não foi possível entrar. Tente novamente.",
      );
      return false;
    }
  }, []);

  const sair = useCallback(() => {
    void pdvDataSource.auth.logout().catch(() => undefined);
    limparSessaoLocal();
    setErro(null);
    setStatus("deslogado");
  }, [limparSessaoLocal]);

  const value = useMemo(
    () => ({ status, vendedor, erro, entrar, sair }),
    [status, vendedor, erro, entrar, sair],
  );

  return <PdvAuthContext.Provider value={value}>{children}</PdvAuthContext.Provider>;
}
