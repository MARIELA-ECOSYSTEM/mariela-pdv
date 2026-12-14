import { createContext, useContext } from "react";
import type { PdvAuthStatus, PdvVendedor } from "@/types/auth";

// Etapa 5.9 — contexto e hook em módulo próprio (o provider fica em PdvAuthProvider.tsx): um módulo de componente
// que também exporta hooks impede o Fast Refresh de atualizar o componente isoladamente e pode recriar a
// identidade do contexto durante o HMR (react-refresh/only-export-components). Mesmo padrão do Backoffice.

export interface PdvAuthContextValue {
  status: PdvAuthStatus;
  vendedor: PdvVendedor | null;
  erro: string | null;
  entrar: (login: string, senha: string) => Promise<boolean>;
  sair: () => void;
}

export const PdvAuthContext = createContext<PdvAuthContextValue | null>(null);

export function usePdvAuth() {
  const ctx = useContext(PdvAuthContext);
  if (!ctx) throw new Error("usePdvAuth deve ser usado dentro de PdvAuthProvider");
  return ctx;
}
