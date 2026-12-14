import { createContext, useContext } from "react";

// Etapa 5.9 — contexto e hook em módulo próprio (o provider fica em PdvTemaProvider.tsx), pelo mesmo motivo de
// pdv-auth-context.ts (react-refresh/only-export-components).

export type PdvTema = "claro" | "escuro";

export type PdvTemaContexto = {
  tema: PdvTema;
  alternarTema: () => void;
};

export const PdvTemaContext = createContext<PdvTemaContexto | null>(null);

export function usePdvTema(): PdvTemaContexto {
  const contexto = useContext(PdvTemaContext);
  if (!contexto) {
    throw new Error("usePdvTema deve ser usado dentro de PdvTemaProvider");
  }
  return contexto;
}
