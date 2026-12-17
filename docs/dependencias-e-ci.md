# Dependências e CI — Fase 8.2

## Política

- `bun audit` roda no CI (job `validacao`) **sem exceções**: qualquer advisory, de qualquer gravidade, reprova.
- Atualizações dirigidas: só os pacotes vulneráveis e os que os travam, na menor versão segura e compatível.
  - Transitivos: `bun audit fix` sem `--latest` (dentro das faixas declaradas pelos dependentes).
  - Sem overrides novos (o `rolldown: 1.2.1` veio do template e foi mantido).

## O que mudou na Fase 8.2

| Pacote                                          | Antes               | Depois                                                                                                                                                                                                          | Motivo                                                                                    |
| ----------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `@tanstack/react-start` (e `start-server-core`) | 1.168.32 (1.169.17) | 1.170.1 (1.169.46)                                                                                                                                                                                              | GHSA-qx66-fv34-fjm8 (crítica)                                                             |
| `@tanstack/react-router` / `router-plugin`      | 1.170.18 / 1.168.23 | 1.171.0 / 1.170.1                                                                                                                                                                                               | versões exigidas pelo `react-start` 1.170.1                                               |
| `vite`                                          | 8.1.5               | 8.2.6                                                                                                                                                                                                           | GHSA-p4f5-76q4-ffq7 (crítica) e outras ≤ 8.1.5                                            |
| `zod`                                           | ^3.25.76            | ^4.6.7                                                                                                                                                                                                          | GHSA-mrhx-c7xc-m3w5 (alta). Nenhum arquivo do PDV importa `zod`; ele não entra no bundle. |
| `typescript-eslint`                             | 8.65.0              | 8.76.0 (faixa `^8.76.0`)                                                                                                                                                                                        | passa a usar `minimatch ^11`                                                              |
| `vitest`                                        | 5.0.0               | 5.1.2 (faixa `^5.1.2`)                                                                                                                                                                                          | `@vitest/mocker` 5.1.2 (GHSA-qxg6-89mg-rqv8, GHSA-xp26-3454-mjgp)                         |
| Transitivos (`bun audit fix`)                   | —                   | `cross-spawn` 7.1.1, `shell-quote` 1.11.0, `brace-expansion` 1.1.21/5.0.12, `js-yaml` 4.3.2, `launch-editor` 2.14.2, `semver` 6.3.2/7.8.6, `source-map-js` 1.2.2, `undici` 8.12.2, `ws` 8.23.0; `nanoid` 3.3.20 | advisories críticos, altos e moderados                                                    |

Ajustes de código decorrentes:

- `__root.tsx`: o TanStack Router 1.171 tipa `error` como `unknown`.
- `vite.config.ts` e `guarda-build-desktop.ts` passam a importar com extensão `.ts`, exigida pelo carregador nativo de config do Vite 8.2+.

## Jobs do CI

- **`validacao` (ubuntu-24.04):** install congelado, TypeScript, testes, lint e **audit**. Além disso:
  - **Build de produção desktop.** O `.env.production.local` temporário é criado pelo mesmo `escrever-env` do release, com URL fictícia `https://backend-ci.exemplo.invalid`. O build roda com a guarda ativa e confere que a URL foi embutida.
  - **Recusas obrigatórias da guarda:** sem arquivo de produção, fonte `mock` e URL sem HTTPS. Cada caso precisa falhar _pela guarda_ ("build desktop BLOQUEADO").
- **`rust` (windows-2025):** Rust 1.100.0 (a mesma do `release.yml`). Roda `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` e `cargo test --locked`. O crate do PDV ainda não tem testes Rust próprios.

## Avisos de build conhecidos (sem correção local segura)

- **`inlineDynamicImports option is ignored…`:** vem do bundle do servidor SSR (nitro) do build **web**, pelos presets de `@lovable.dev/vite-tanstack-config` e do `nitro`.
  - Continua nas versões mais novas desses pacotes (16/12/2026).
  - Impacto: nenhum no app desktop. O `build:desktop` desliga o nitro e não emite o aviso.
  - Acompanhamento: revisar a cada atualização desses pacotes.
- **`The plugin "vite-tsconfig-paths" is detected…`** (Vite 8.2): o plugin é adicionado pela config da Lovable. É só informativo.
