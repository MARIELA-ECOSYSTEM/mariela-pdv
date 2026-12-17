/**
 * F.9 — guarda do build DESKTOP (Tauri), registrada no `vite.config.ts`.
 *
 * Ativa somente quando `BUILD_TARGET=desktop` (scripts `build:desktop` /
 * `tauri build`). Os demais fluxos — `vite dev`, o preview e a publicação da
 * Lovable, `build:dev` — não são afetados.
 *
 * Roda em `configResolved`, ANTES de qualquer artefato ser gerado (nem
 * `dist/` é limpo): se a configuração de produção estiver ausente, insegura
 * ou não vier de `.env.production` / `.env.production.local`, o build falha
 * com a lista de problemas (sem expor o valor da URL).
 *
 * A leitura de arquivos é injetada (`lerArquivo`) para manter este módulo sem
 * APIs do Node e testável sem tocar no disco.
 */
import type { Plugin } from "vite";
// Fase 8.2 — extensão explícita (carregado pelo `vite.config.ts`; ver a nota lá).
import { ARQUIVOS_PRODUCAO, lerVariaveisEnv, problemasBuildDesktop } from "./regras-ambiente.ts";

export const NOME_GUARDA_BUILD_DESKTOP = "mariela-pdv:guarda-build-desktop";

/** Variáveis definidas nos arquivos de produção, mescladas na ordem do Vite. */
export function lerVariaveisDeProducao(
  raiz: string,
  lerArquivo: (caminho: string) => string | null,
): Record<string, string> {
  const variaveis: Record<string, string> = {};
  for (const arquivo of ARQUIVOS_PRODUCAO) {
    const conteudo = lerArquivo(`${raiz.replace(/[\\/]+$/, "")}/${arquivo}`);
    if (conteudo !== null) Object.assign(variaveis, lerVariaveisEnv(conteudo));
  }
  return variaveis;
}

export function criarGuardaBuildDesktop(opcoes: {
  /** `true` só quando `BUILD_TARGET=desktop`. */
  ativo: boolean;
  lerArquivo: (caminho: string) => string | null;
}): Plugin {
  return {
    name: NOME_GUARDA_BUILD_DESKTOP,
    apply: "build",
    configResolved(config) {
      if (!opcoes.ativo || config.command !== "build") return;
      const producao = lerVariaveisDeProducao(config.root, opcoes.lerArquivo);
      const problemas = problemasBuildDesktop(config.env, producao);
      if (problemas.length > 0) {
        throw new Error(
          "MARIELA PDV: build desktop BLOQUEADO — configuração de produção ausente ou insegura.\n" +
            problemas.map((p) => `  - ${p}`).join("\n") +
            "\nDefina VITE_PDV_DATA_SOURCE=api e VITE_API_URL (HTTPS, origem do backend de produção) em .env.production.local, fora do Git. Não use .env.local para produção.",
        );
      }
    },
  };
}
