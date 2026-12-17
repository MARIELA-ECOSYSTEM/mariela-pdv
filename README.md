# Welcome to your Lovable project

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Open your project in the [Lovable editor](https://lovable.dev) and keep building.

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: connect the project to GitHub and every change made in Lovable is committed straight to your repository.
- **Full ownership**: this code is yours. Push to your repository and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Built with

- TanStack Start
- TypeScript
- React
- Tailwind CSS

## MARIELA PDV — arquitetura de dados

Fluxo:

```text
UI (src/components/pdv, src/routes)
  ↓
Portas / hooks do PDV (src/services/ports.ts, src/features/*)
  ↓
Adaptador selecionado (src/services/pdv-data-source.ts)
  ├── mock  → src/services/mock  (dados locais de apresentação)
  └── api   → src/services/api   (PdvApiClient)
                ↓
              HTTP  →  MARIELA Backend (mariela-backend)
```

O PDV não possui banco próprio, não acessa MongoDB e não reproduz regras de
negócio: preço, estoque, caixa, venda e autenticação são autoridade do backend.

### Variáveis de ambiente

Veja `.env.example`.

- `VITE_API_URL` — URL base do mariela-backend, sem barra final. Todos os
  endpoints ficam sob `${VITE_API_URL}/api/v1/pdv`.
- `VITE_PDV_DATA_SOURCE` — `mock` (padrão) ou `api`. Não há fallback silencioso
  para mock quando `api` está configurado.

| Ambiente           | Comando               | Configuração                                                                                        |
| ------------------ | --------------------- | --------------------------------------------------------------------------------------------------- |
| Desenvolvimento    | `bun run dev`         | `.env.development` (versionado): mock, sem backend                                                  |
| Homologação local  | `bun run dev:homolog` | API do backend local `http://127.0.0.1:3100`, só para esse comando                                  |
| Produção (desktop) | `bun run tauri:build` | `.env.production.local` (fora do Git); o build é bloqueado se a configuração faltar ou for insegura |

Não coloque a URL de produção em `.env.local` (vale em todos os modos) e não
compartilhe arquivos `.env*.local`.

### Endpoints reais preparados

| Área       | Endpoint                                                       |
| ---------- | -------------------------------------------------------------- |
| Auth       | `POST /api/v1/pdv/auth/login`                                  |
| Auth       | `POST /api/v1/pdv/auth/refresh` (interno ao PdvApiClient)      |
| Auth       | `POST /api/v1/pdv/auth/logout`                                 |
| Auth       | `GET /api/v1/pdv/auth/me`                                      |
| Caixa      | `GET /api/v1/pdv/caixa/atual`                                  |
| Caixa      | `POST /api/v1/pdv/caixa/abertura`                              |
| Produtos   | `GET /api/v1/pdv/produtos`                                     |
| Produtos   | `GET /api/v1/pdv/produtos/:id`                                 |
| Clientes   | `GET /api/v1/pdv/clientes` (envelope `{ data, meta }`)         |
| Pagamentos | `GET /api/v1/pdv/pagamentos/formas` (lista fechada de códigos) |
| Pagamentos | `GET /api/v1/pdv/pagamentos/adquirentes` (ativas, com tarifas) |
| Vendas     | `POST /api/v1/pdv/vendas`                                      |

Não existem (e não devem ser usados): `GET /api/v1/pdv/produtos/:id/variantes`,
`POST /api/v1/pdv/clientes`, `GET /api/v1/pdv/vendas/minhas`.

### Formas de pagamento (v0.1.4)

Lista fechada, igual à do Backend desde a Fase 5.1: `DINHEIRO`, `PIX`,
`CARTAO_DE_DEBITO`, `CARTAO_DE_CREDITO` e `FIADO`. As linhas da venda somam
exatamente o total; o saldo que a cliente fica devendo é a linha `FIADO`
(no máximo uma, com cliente, de 1 a 12 parcelas em `parcelas`). Não existem
`modalidade` nem `totalParcelas`. Detalhes em
[`docs/formas-pagamento.md`](docs/formas-pagamento.md).

### Idempotência

A finalização gera uma única chave por tentativa com `crypto.randomUUID()`,
enviada no header `Idempotency-Key`. O retry da mesma tentativa reutiliza a
mesma chave. Se o backend adotar outro mecanismo, ajustar apenas
`src/services/api/vendas.api.ts`.

### Autenticação isolada

Nada é importado do Backoffice. Fase 8.5 (E-09): os tokens de acesso e de
renovação ficam no **Windows Credential Manager** (credencial própria
`com.mariela.pdv:sessao:v1`, comandos nativos `sessao_*` restritos à janela
`main`), nunca no `localStorage`; na memória do processo só enquanto o app
está aberto. Fora do Tauri (navegador em desenvolvimento) a sessão fica só na
memória. O `localStorage` guarda apenas o vendedor exibido
(`mariela-pdv.vendedor`, sem segredo).

### Segurança do app desktop (Fase 8.5)

- **CSP** em `src-tauri/tauri.conf.json`, sem curinga nem `unsafe-eval`. A API
  NÃO é versionada: o release acrescenta ao `connect-src` só a origem exata da
  URL do build (`conferir-release.ts escrever-csp` → `--config`).
- **Fontes locais** (`src/assets/fonts`): nada do Google Fonts em execução.
- **Sem mock no instalador**: o adaptador mock é importado sob demanda só fora
  do build de produção; o CI confere o bundle
  (`scripts/ci/verificar-bundle-sem-mock.mjs`) e a CSP num navegador real
  (`tests/ui/csp.ui.mjs`).

### Scripts

- `npm run test` — testes (Vitest)
- `npm run typecheck`
- `npm run build`
