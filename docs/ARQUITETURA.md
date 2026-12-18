# Arquitetura

## Visão geral

A aplicação tem dois front-ends estáticos (cliente e painel) e uma API HTTP única. Em produção roda na **Vercel** (estáticos + função serverless) com **PostgreSQL no Supabase**. Em desenvolvimento local pode rodar com o mesmo PostgreSQL ou com SQLite embutido.

```text
Celular do cliente (NFC/QR) ──┐
                               ├── HTTPS ──> Vercel CDN (public/: HTML/CSS/JS)
Painel / cozinha / admin ──────┘                  │
                                                  ├── /api/* (rewrite) ──> api/index.js (Serverless Function)
                                                  │                              │
                                                  │                              └── src/app.js (regras/rotas assíncronas)
                                                  │                                        │
                                                  │                                        └── src/db.js (pg Pool) ──> Supabase PostgreSQL
                                                  │
                                                  └── /, /mesa/:codigo, /painel, /admin (rewrites para HTML)

Desenvolvimento local: node src/server.js → src/app.js → PostgreSQL (DATABASE_URL)
                                                       ou SQLite local (data/cardapio.db)
```

- **Back-end:** servidor HTTP nativo (`node:http`) encapsulado em `createApp()`, sem framework. `src/app.js` concentra roteamento, validação e regras de negócio; `src/db.js` concentra schema, seed, hidratação e acesso ao banco.
- **Banco em produção:** PostgreSQL (Supabase) via `pg` (`Pool`), com `JSONB`, `BOOLEAN`, `TIMESTAMPTZ` e transações. A connection string vem de `DATABASE_URL` (Transaction pooler, porta 6543). O schema fica em `supabase/schema.sql` e também é criado automaticamente se necessário.
- **Banco local:** SQLite embutido via `node:sqlite` (`DatabaseSync`), em modo WAL e com `foreign_keys = ON`, usado quando `DATABASE_URL` não está definida. Os testes sempre forçam SQLite temporário ao passar `dbPath`.
- **Front-end:** HTML + CSS + módulos ES nativos, sem bundler. Dois pontos de entrada:
  - `public/index.html` + `public/js/customer.js` → cliente.
  - `public/admin.html` + `public/js/admin.js` → painel.
- **Atualizações:** **polling** (sem SSE/WebSocket): cliente a cada 5 s; painel a cada 3 s; ambos pausam quando `document.hidden` e consultam imediatamente ao voltar para a aba.

## Componentes do back-end

### `api/index.js` (Vercel)

- Exporta o handler Node `(req, res)` usado pela função serverless.
- `restoreOriginalUrl(req)`: o rewrite `"/api/:path*" → "/api?__path=:path*"` faz a função receber `/api?__path=...`; o helper reconstrói `/api/<rota>?<query original>` antes de chamar `app.handleRequest`.
- `getApp()`: cria uma única instância de `createApp({ databaseUrl })` por instância da função e exige `DATABASE_URL`; se ausente, responde `500` com mensagem clara.
- `vercel.json`: define `outputDirectory: "public"`, `framework: null`, `maxDuration: 30` para `api/index.js` e os rewrites de API e páginas (`/mesa/:path*` → `/index.html`; `/painel` e `/admin` → `/admin.html`).

### `src/server.js` e `src/env.js`

- Bootstrap local: `loadLocalEnv()` lê `.env.local` e `.env` (sem sobrescrever variáveis já presentes no ambiente).
- Lê `PORT`, `HOST`, `DB_PATH` e `DATABASE_URL`. Se `DATABASE_URL` existir, usa PostgreSQL; senão, SQLite em `DB_PATH`/`data/cardapio.db`.
- Aguarda `ready` (inicialização do banco) antes de abrir o `server.listen`, registra handlers de `SIGINT`/`SIGTERM` e fecha servidor + pool SQLite/Postgres em `close()`.

### `src/app.js`

Responsabilidades:

1. **Criação do app** (`createApp({ dbPath, databaseUrl })`): cria `dbPromise` via `initDatabase` e retorna `{ server, ready, handleRequest, close }`. As rotas aguardam o banco e usam `async/await`.
2. **Roteamento**:
   - Caminhos iniciados em `/api/` vão para `handleApi`.
   - Demais caminhos são servidos estaticamente a partir de `public/` no servidor local, com mapeamento:
     - `/` e `/mesa/:codigo` → `index.html`
     - `/painel` e `/admin` → `admin.html`
   - Proteção contra path traversal normalizando o caminho e exigindo que permaneça dentro de `PUBLIC_DIR`. Na Vercel os estáticos e rewrites de página são tratados pela plataforma.
   - `GET /api/events` responde `410` (SSE desativado; usar polling).
3. **Leitura de corpo JSON** (`readJsonBody`): aceita `req.body` já parseado pela Vercel (objeto, Buffer ou string), com fallback para stream local; limite de 1 MB, JSON inválido → `400`, payload grande → `413`.
4. **Regras de negócio (todas assíncronas)**:
   - `createOrder`: recalcula preços no servidor, valida disponibilidade, modificadores obrigatórios, quantidades (1–50), taxa de serviço e gera `order_number` dentro de transação.
   - `validateAndNormalizeItem`: valida campos, limites de tamanho e sanitiza `image_url` (apenas caminho relativo ou `http(s)`).
   - `createServiceCall`: valida `call_type` (`waiter`, `water`, `cutlery`, `bill`); quando `bill`, marca pedidos abertos da mesa com `bill_status = 'requested'`, forma de pagamento e divisão.
   - `closeTableTab`: marca pedidos abertos como `paid`, promove pedidos em andamento para `delivered`, preenche `closed_at` e resolve chamados pendentes — tudo em transação.
   - `getTableTab` / `buildTablesOverview` / `getOperationalMetrics`: consultas agregadas para comanda da mesa, visão geral e indicadores.
5. **Sem broadcast em memória:** não há mais conjunto de clientes SSE. Os front-ends descobrem mudanças consultando os endpoints de leitura nos ciclos de polling.

### `src/db.js`

- `initDatabase({ dbPath, databaseUrl })`:
  - `databaseUrl` explícita ou `DATABASE_URL` → adaptador PostgreSQL (`initPostgres`).
  - `dbPath` explícito → SQLite local (precedência usada pelos testes para isolar `DATABASE_URL`).
  - Nenhum dos dois → `DATABASE_URL` se existir, senão SQLite padrão.
- **Adaptador PostgreSQL:** `pg.Pool` (máx. 5 conexões, SSL para hosts remotos, `allowExitOnIdle` para serverless); verifica/executa o DDL idempotente; faz seed de tabelas vazias; sincroniza `order_number_seq` com pedidos já existentes. `db.all/get/run/query` são assíncronos e traduzem placeholders `?` para `$1, $2...`; `db.transaction(fn)` abre `BEGIN`/`COMMIT`/`ROLLBACK` em um client dedicado.
- **Adaptador SQLite:** aplica pragmas, schema, migrações incrementais e seed; expõe a mesma interface assíncrona; transações são enfileiradas e usam `BEGIN IMMEDIATE`; `nextOrderNumber` calcula `MAX(order_number) + 1`.
- **Hidratação:** `hydrateItem`, `hydrateOrder`, `hydrateServiceCall`, `hydrateFeedback`, `hydrateTable` normalizam tipos (números, booleanos, arrays JSONB/TEXT e datas `Date`/ISO para string ISO).

## Front-end

### Cliente (`public/js/customer.js`)

- **Estado** em memória + persistência em `localStorage`:
  - `cardapio_nfc_cart_v1` — carrinho.
  - `cardapio_nfc_orders_v1` — IDs dos pedidos acompanhados.
  - `cardapio_nfc_table_v1` — mesa selecionada.
  - `cardapio_nfc_customer_name_v1` — nome do cliente.
- **Identificação da mesa:** lê `/mesa/:codigo` ou query `mesa`/`table`/`m`; normaliza para maiúsculas, apenas `A-Z0-9_-`; se ausente, usa a mesa salva ou a primeira cadastrada.
- **Boot:** `detectTableFromUrl` → `loadMenu` (`GET /api/menu`) → `refreshTableTab` (`GET /api/tables/:code/tab`) → `startPolling()` → renderização.
- **Polling (`CUSTOMER_POLL_INTERVAL_MS = 5000`):**
  - Ignora execução quando `document.hidden` ou quando já existe ciclo em andamento; ao voltar para a aba (`visibilitychange`), consulta imediatamente.
  - `refreshMenuIfChanged()`: busca `/api/menu`, compara assinatura de settings/categorias/itens/mesas e só re-renderiza se mudou.
  - Busca `/api/tables/:code/tab` e compara snapshot anterior (`orderStatuses`, `pendingCallIds`, `hasOpenTab`):
    - mudança de status de pedido → toast `Pedido #N: <status>`;
    - chamado pendente que sumiu → toast `Atendente a caminho da sua mesa!`;
    - comanda antes aberta que virou vazia → `justClosedMessage = true` + toast `Conta encerrada! Obrigado pela visita.`;
    - novo pedido na mesa → atualiza cabeçalho/comanda sem toast (mesmo comportamento anterior).
  - Ao trocar de mesa, `startPolling({ resetBaseline: true })` + `refreshTableTab()` evitam toasts falsos.
- **Pedido:** monta payload com itens, modificadores escolhidos, observações e flag de alergia; envia `POST /api/orders`; se canal `whatsapp`, abre `wa.me/<numero>?text=...` com mensagem gerada por `buildWhatsappMessage` em `format.js`.
- **Módulos auxiliares:** `api.js` (wrapper `fetch`), `format.js` (moeda, datas, `escapeHtml`, textos), `food-art.js` (SVGs), `qr-svg.js` (QR Code próprio em modo Byte, correção L, versões 1–6).

### Painel (`public/js/admin.js`)

- **Estado** com `activeTab` (`orders`, `tables`, `menu`, `nfc`, `metrics`, `settings`), filtros, dados carregados e `nfcBaseUrl` (inicializado com `window.location.origin`).
- **Carregamento inicial (`refreshAllData`):** `GET /api/menu`, `GET /api/orders`, `GET /api/service-calls?status=pending`, `GET /api/tables/overview`, `GET /api/metrics`; registra baseline de IDs/assinaturas.
- **Polling (`ADMIN_POLL_INTERVAL_MS = 3000`):**
  - Pausa quando a aba está oculta, evita ciclos sobrepostos e consulta imediatamente ao voltar.
  - Compara com o baseline anterior: novos IDs de pedidos/chamados disparam chime (se som habilitado) e toast; mudanças de menu re-renderizam cardápio/configurações/NFC; mudanças de pedidos/mesas/chamados/métricas atualizam apenas as seções afetadas.
  - O indicador do topo mostra `Conectado` em sucesso e `Reconectando...` em falha transitória de rede.
- **Ações:**
  - Avançar/cancelar status de pedido (`PATCH /api/orders/:id/status`).
  - Imprimir comanda em janela dedicada (inclui destaque de alergia e observações).
  - Resolver chamados e fechar conta da mesa.
  - CRUD de itens/categorias via modal com editor dinâmico de grupos de modificadores.
  - Cadastro/exclusão de mesas e geração de URL/QR por mesa.
  - Gravação NFC via `NDEFReader` (Web NFC) quando disponível; senão orienta uso do NFC Tools/QR.
  - Impressão de plaquinhas em grade 2 colunas com QR e URL.
  - Métricas e avaliações recentes.

## Fluxos principais

### 1. Pedido do cliente até a cozinha

1. Cliente abre `/mesa/05` (via NFC/QR) ou escolhe a mesa.
2. Monta o carrinho (modificadores, observações, alergia) e envia.
3. `POST /api/orders` valida e grava pedido + itens em transação; gera `order_number` sequencial (começa em 101; `nextval` no PostgreSQL ou `MAX + 1` no SQLite).
4. No próximo ciclo de polling (até ~3 s), o painel detecta o novo pedido, toca o alerta, atualiza a fila/mesas/métricas e mostra o toast `Novo pedido #N (mesa)`.
5. Cozinha avança o status; o cliente detecta a mudança no próximo ciclo (~5 s) e atualiza a comanda com toast do novo status.

### 2. Chamado de garçom / conta

1. Cliente envia `POST /api/service-calls` (tipo `waiter`, `water`, `cutlery` ou `bill`).
2. Se `bill`, os pedidos abertos da mesa passam para `bill_status = 'requested'` com forma de pagamento e número de divisões.
3. O painel detecta o chamado pendente no polling, exibe banner de alerta e toca som; ao marcar "Atendido", o chamado some da lista de pendentes.
4. O cliente detecta que o chamado pendente foi resolvido e mostra `Atendente a caminho da sua mesa!`.
5. Para fechar a conta, o painel chama `POST /api/tables/:code/close-tab`: pedidos vão para `paid`, status em andamento vira `delivered`, chamados pendentes são resolvidos e a comanda fica vazia. O cliente detecta a comanda fechada e mostra a mensagem de conta encerrada.

### 3. Atualização do cardápio

Alterações em configurações, categorias, itens, disponibilidade e mesas mudam a assinatura retornada por `GET /api/menu`; no próximo ciclo de polling (até ~5 s no cliente, ~3 s no painel) os front-ends recarregam o cardápio e re-renderizam. No painel, o polling também atualiza a lista de mesas/QR/NFC.

## Decisões de projeto

- **Vercel + Supabase PostgreSQL:** requisito de deploy; serverless não mantém filesystem nem processos de longa duração.
- **Adaptador SQLite mantido para desenvolvimento/testes:** permite rodar localmente sem infraestrutura e mantém a suíte rápida/determinística; os dois adaptadores compartilham o mesmo contrato assíncrono e as mesmas queries com placeholders `?`.
- **Polling em vez de SSE/WebSocket:** escolhido para funcionar de forma previsível em funções serverless (sem conexões longas); intervalos de 5 s (cliente) e 3 s (painel), com pausa em aba oculta e comparação por snapshot/assinatura para evitar re-renderizações e notificações duplicadas.
- **Preços em centavos inteiros e cálculo no servidor:** o cliente envia apenas IDs/quantidades/observações; preços, modificadores e totais são derivados do banco.
- **Transações + sequência:** PostgreSQL usa `order_number_seq` (segura para múltiplas instâncias serverless; pode gerar lacunas em rollback, mas nunca duplica); SQLite usa transação imediata e fila local.
- **Dependência mínima:** front-end sem framework/bundler; back-end nativo + `pg`. QR Code e ilustrações são gerados no próprio projeto.
- **Sem autenticação (limitação conhecida):** ver [Desenvolvimento e testes](DESENVOLVIMENTO.md#segurança-e-limitações).
