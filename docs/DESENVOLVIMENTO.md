# Desenvolvimento e testes

## Pré-requisitos

- Node.js 22+ (no local, o driver SQLite usa `node:sqlite`).
- `npm install` para instalar a dependência `pg` (PostgreSQL/Supabase). O front-end não tem dependências nem bundler.

## Executando

```bash
npm install
npm start     # servidor em http://localhost:3000 (SQLite local se DATABASE_URL ausente)
npm run dev   # reinicia com node --watch ao salvar arquivos
npm test      # executa tests/*.test.js com node --test
```

Para usar PostgreSQL localmente/Supabase em desenvolvimento:

```bash
cp .env.example .env.local
# preencha DATABASE_URL (Transaction pooler, porta 6543, ?sslmode=require)
npm start
```

Prioridade do banco: `DATABASE_URL` definida → PostgreSQL; caso contrário → SQLite em `DB_PATH`/`data/cardapio.db`.

Os testes usam bancos SQLite temporários (`fs.mkdtempSync`) e portas efêmeras (`listen(0)`), sem tocar em `data/cardapio.db` nem em `DATABASE_URL`.

## Organização do código

| Arquivo | Papel |
| --- | --- |
| `api/index.js` | Entrada serverless da Vercel: exige `DATABASE_URL`, restaura a URL original reescrita e chama `app.handleRequest` |
| `vercel.json` | `outputDirectory: "public"`, rewrites de `/api/:path*`, `/mesa/:path*`, `/painel`, `/admin` e `maxDuration` da função |
| `src/server.js` | Bootstrap local: carrega `.env.local`/`.env`, listen, shutdown gracioso |
| `src/env.js` | Leitor simples de `.env.local`/`.env` sem sobrescrever variáveis já presentes no ambiente |
| `src/app.js` | Roteamento HTTP, API REST assíncrona, validação e regras de negócio (`createApp`/`handleRequest`) |
| `src/db.js` | Adaptadores PostgreSQL (`pg`) e SQLite (`node:sqlite`), schema, seed, transações e hidratação |
| `supabase/schema.sql` | DDL PostgreSQL idempotente (tabelas, índices, sequência) para o SQL Editor do Supabase |
| `public/index.html` | Shell do app do cliente (modais, header, scripts) |
| `public/admin.html` | Shell do painel (abas, modais, formulários) |
| `public/js/customer.js` | Estado, render, eventos do cliente e polling (~5 s) |
| `public/js/admin.js` | Estado, render, eventos do painel e polling (~3 s) |
| `public/js/api.js` | Cliente HTTP para a API |
| `public/js/format.js` | Formatação e textos compartilhados |
| `public/js/food-art.js` | SVGs de ilustração dos itens |
| `public/js/qr-svg.js` | Codificador/gerador de QR Code SVG |
| `public/styles/tokens.css` | Design tokens (cores, tipografia, raios, sombras) |
| `public/styles/customer.css` | Estilos do cliente (mobile-first) |
| `public/styles/admin.css` | Estilos do painel |
| `tests/api.test.js` | Testes funcionais da API, polling, rewrite da Vercel, ciclo operacional e QR |
| `tests/homologation.test.js` | Testes de assets, segurança, persistência e concorrência |
| `.env.example` | Modelo de variáveis de ambiente (sem segredos) |

## Convenções

- **ESM em todo o projeto** (`"type": "module"` no `package.json`).
- **Valores monetários em centavos inteiros** (`price_cents`, `total_cents` etc.); conversão para exibição em `formatCurrency`.
- **Datas em ISO 8601** geradas no servidor (`new Date().toISOString()`); no PostgreSQL as colunas são `TIMESTAMPTZ` e a hidratação converte `Date` para ISO.
- **Snake_case** em colunas e payloads da API; **camelCase** em variáveis/estado do front-end.
- **Escaping:** todo conteúdo dinâmico interpolado em HTML no front-end passa por `escapeHtml` (`format.js`).
- **SQL sempre parametrizado** (`?` no código; `toPgSql()` converte para `$1, $2...`), sem interpolação de entrada do usuário.
- **Comandos de banco assíncronos:** `db.all/get/run/query` retornam Promises tanto no SQLite quanto no PostgreSQL; sempre use `await`.
- **Transações:** operações que alteram múltiplas tabelas usam `db.transaction(async (tx) => ...)` (`createOrder`, `createServiceCall`, `closeTableTab`).
- **Validação no servidor:** o front-end não é fonte de verdade para preços, disponibilidade, modificadores obrigatórios, limites de texto/quantidade ou status.
- **Atualizações no front-end:** não há SSE; alterações são descobertas por polling. Novos dados exibidos devem ser cobertos por um dos endpoints de leitura já consultados periodicamente ou adicionar a consulta ao ciclo (`pollCustomerData`/`pollAdminData`) e à comparação de snapshot.
- **Novas colunas:** adicione `CREATE TABLE` atualizado em `src/db.js` e em `supabase/schema.sql`; para bancos SQLite existentes, adicione `ensureColumn(...)` em `runSqliteMigrations`. Nunca remova dados de usuários no seed.

## Como adicionar um novo campo ou endpoint

1. **Schema:** atualize `POSTGRES_SCHEMA_SQL`/`SQLITE_SCHEMA_SQL` e `supabase/schema.sql` em `src/db.js`; para coluna nova em tabela existente, adicione `ensureColumn` em `runSqliteMigrations` (e `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` no PostgreSQL, se necessário).
2. **Hidratação:** inclua o campo em `hydrateItem`/`hydrateOrder`/etc. quando aplicável.
3. **API:** adicione a rota assíncrona em `handleApi` (`src/app.js`), valide/normalize a entrada e retorne JSON.
4. **Front-end:** adicione o método em `public/js/api.js`, use-o em `customer.js`/`admin.js` e, se o dado precisar atualizar sozinho, inclua-o no polling e na comparação de assinatura/snapshot.
5. **Testes:** cubra o caminho feliz e os erros de validação em `tests/api.test.js` (e persistência em `homologation.test.js`, se aplicável).
6. **Documentação:** atualize `docs/API.md`, `docs/BANCO-DE-DADOS.md` e, se necessário, `docs/ARQUITETURA.md`.

## Testes existentes

### `tests/api.test.js`

- Rotas HTML do cliente (`/`, `/mesa/05`) e painel (`/painel`).
- Menu inicial com configurações, categorias, itens e mesas.
- Cálculo de pedido no servidor (modificadores, taxa de serviço, observações).
- Rejeição por modificador obrigatório ausente e item indisponível.
- Bloqueio de pedidos com estabelecimento pausado e reabertura.
- `GET /api/events` retorna `410` (SSE desativado) e as transições de status são visíveis pelos endpoints de polling.
- Restauração da URL original (`restoreOriginalUrl`) no formato de rewrite da Vercel, preservando a query string.
- CRUD de itens e mesas.
- Ciclo completo: alergia, chamados, comanda consolidada, pedido de conta, fechamento de mesa, feedback e métricas.
- Geração de matriz e SVG de QR Code.

### `tests/homologation.test.js`

- Rotas HTML e assets estáticos com MIME types corretos.
- Segurança: path traversal (simples e codificado), URI malformada, JSON inválido, sanitização de `image_url` (`javascript:` vira vazio).
- Persistência entre reinícios do servidor: pedidos, mesas, feedback e numeração monotônica de pedidos.
- Atualização de disponibilidade visível via `GET /api/menu` (polling) e pedidos concorrentes de mesas diferentes gerando números únicos.

### Validação manual do driver PostgreSQL

Com um PostgreSQL acessível (local ou Supabase), defina `DATABASE_URL` para um banco vazio e execute um fluxo equivalente ao smoke test: `GET /api/health` (`driver: "postgres"`), `GET /api/menu` (seed), criação de pedido com modificadores/observações, transição de status, chamados, pedido de conta/fechamento, feedback, métricas, CRUD de item/mesa, reinício do servidor (persistência) e pedidos concorrentes com números únicos. O schema em `supabase/schema.sql` também pode ser aplicado manualmente no SQL Editor do Supabase.

## Segurança e limitações

### O que já está implementado

- Senhas/credenciais inexistentes no repositório; `DATABASE_URL` fica em `.env.local` (gitignored) ou nas variáveis da Vercel.
- SQL parametrizado em todas as consultas.
- Sanitização de `image_url` (apenas caminho relativo ou `http`/`https`).
- Escape de HTML no front-end para dados dinâmicos.
- Limite de corpo JSON de 1 MB.
- Proteção contra path traversal no servidor de arquivos estáticos local.
- Validação de quantidades, preços, limites de texto, status e códigos de mesa no servidor.

### Limitações conhecidas

- **Sem autenticação/autorização:** `/painel`, `/admin` e todas as rotas `/api/*` são acessíveis a qualquer cliente que alcance o endereço. Antes de expor publicamente, proteja o painel e rotas administrativas (autenticação na aplicação ou Vercel Deployment Protection/proxy).
- **Polling em vez de tempo real instantâneo:** mudanças aparecem em até ~5 s no cliente e ~3 s no painel; não há SSE/WebSocket.
- **Sem rate limiting/CSRF:** reforce na plataforma/proxy para internet.
- **Sem exclusão de pedidos/categorias em cascata via UI:** `DELETE /api/categories/:id` é bloqueado se houver itens na categoria; não há endpoint para apagar pedidos ou feedback.
- **URL base NFC não persistida:** no painel, a URL base fica em memória e volta à origem da página ao recarregar.
- **QR Code interno limitado:** versões 1–6, nível L, modo Byte (URLs muito longas não geram QR).
- **Sem migração automática de dados SQLite → PostgreSQL:** o seed popula tabelas vazias; dados locais precisam ser exportados/importados manualmente.
- **Sequência PostgreSQL com possíveis lacunas:** rollback de transação pode pular um `order_number`, mas nunca duplica.
- **Uma instância de app por processo/instância serverless:** sem estado em memória compartilhado; o PostgreSQL é a fonte de verdade.
