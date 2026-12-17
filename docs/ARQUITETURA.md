# Arquitetura

## Visão geral

O sistema é uma aplicação monolítica Node.js com dois front-ends estáticos servidos pelo mesmo processo HTTP:

```text
Celular do cliente (NFC/QR) ──┐
                               ├── HTTP + SSE ──> Node.js (src/server.js → src/app.js)
Painel / cozinha / admin ──────┘                         │
                                                         └── node:sqlite ──> data/cardapio.db
```

- **Back-end:** servidor HTTP nativo (`node:http`), sem framework. `src/app.js` concentra roteamento, SSE, validação e regras de negócio; `src/db.js` concentra schema, migrações, seed e hidratação de registros.
- **Banco:** SQLite embutido via `node:sqlite` (`DatabaseSync`), em modo WAL e com `foreign_keys = ON`. Não requer servidor de banco nem dependências externas.
- **Front-end:** HTML + CSS + módulos ES nativos, sem bundler. Dois pontos de entrada:
  - `public/index.html` + `public/js/customer.js` → cliente.
  - `public/admin.html` + `public/js/admin.js` → painel.
- **Tempo real:** Server-Sent Events (SSE) em `/api/events`, com escopo por mesa, por pedido ou administrativo (global).

## Componentes do back-end

### `src/server.js`

Bootstrap do processo:

- Lê `PORT` (padrão `3000`), `HOST` (padrão `0.0.0.0`) e `DB_PATH` (padrão `data/cardapio.db`).
- Chama `createApp({ dbPath })`, inicia `server.listen` e registra handlers de `SIGINT`/`SIGTERM` para fechar conexões SSE, servidor e banco (`close()`).

### `src/app.js`

Responsabilidades:

1. **Criação do app** (`createApp`): inicializa banco, mantém o conjunto de clientes SSE e um heartbeat de 25 s (`: ping`) para manter conexões vivas.
2. **Roteamento**:
   - Qualquer caminho iniciado em `/api/` vai para `handleApi`.
   - Demais caminhos são servidos estaticamente a partir de `public/`, com mapeamento:
     - `/` e `/mesa/:codigo` → `index.html`
     - `/painel` e `/admin` → `admin.html`
   - Proteção contra path traversal normalizando o caminho e exigindo que permaneça dentro de `PUBLIC_DIR`.
3. **Leitura de corpo JSON** (`readJsonBody`): limite de 1 MB, rejeita JSON inválido com `400` e payload grande com `413`.
4. **Regras de negócio**:
   - `createOrder`: recalcula preços no servidor a partir do banco (nunca confia no preço do cliente), valida disponibilidade, modificadores obrigatórios, limites de quantidade (1–50), taxa de serviço e numeração sequencial de pedidos dentro de transação `BEGIN IMMEDIATE`.
   - `validateAndNormalizeItem`: valida campos, limites de tamanho e sanitiza `image_url` (apenas caminhos relativos ou `http(s)`).
   - `createServiceCall`: valida tipo de chamado (`waiter`, `water`, `cutlery`, `bill`); quando é `bill`, marca os pedidos abertos da mesa com `bill_status = 'requested'`, forma de pagamento e divisão.
   - `closeTableTab`: marca pedidos abertos da mesa como `paid`, promove pedidos em andamento para `delivered`, registra `closed_at` e resolve chamados pendentes.
   - `getTableTab` / `buildTablesOverview` / `getOperationalMetrics`: consultas agregadas para comanda da mesa, visão geral e indicadores.
5. **SSE** (`broadcastEvent`): envia eventos nomeados para os clientes conectados respeitando o escopo:
   - `scope = 'admin'` (sem `table` nem `orderId`): recebe todos os eventos.
   - `scope = 'table'`: recebe apenas eventos cujo `payload.table_code` coincide com a mesa, além de `menu:updated`.
   - `scope = 'order'`: recebe apenas eventos cujo `payload.id` coincide com o pedido.

### `src/db.js`

- `initDatabase(dbPath)`: cria diretório, abre o banco, aplica pragmas, cria tabelas (`CREATE TABLE IF NOT EXISTS`), roda migrações incrementais e popula dados iniciais apenas quando as tabelas estão vazias.
- `runMigrations`: adiciona colunas novas em bancos já existentes (`items.serves_label`, `orders.bill_status`, `orders.payment_method`, `orders.split_ways`, `orders.closed_at`, `order_items.is_allergy`).
- `seedInitialData`: configurações padrão, 5 categorias, 12 itens e 6 mesas/pontos NFC.
- Helpers: `getSettings`, `updateSettings` (com whitelist e normalização), `hydrateItem`, `hydrateOrder`.

## Front-end

### Cliente (`public/js/customer.js`)

- **Estado** em memória + persistência em `localStorage`:
  - `cardapio_nfc_cart_v1` — carrinho.
  - `cardapio_nfc_orders_v1` — IDs dos pedidos acompanhados.
  - `cardapio_nfc_table_v1` — mesa selecionada.
  - `cardapio_nfc_customer_name_v1` — nome do cliente.
- **Identificação da mesa:** lê `/mesa/:codigo` ou query `mesa`/`table`/`m`; normaliza para maiúsculas, apenas `A-Z0-9_-`; se ausente, usa a mesa salva ou a primeira cadastrada.
- **Boot:** `detectTableFromUrl` → `loadMenu` (`GET /api/menu`) → `refreshTableTab` (`GET /api/tables/:code/tab`) → `connectRealtime` → renderização.
- **Tempo real:** `EventSource('/api/events?table=CODIGO')`; reage a `menu:updated` (recarrega cardápio), `order:created`, `order:updated`, `service_call:resolved` e `table:closed` (atualiza comanda e mostra toasts).
- **Pedido:** monta payload com itens, modificadores escolhidos, observações e flag de alergia; envia `POST /api/orders`; se canal `whatsapp`, abre `wa.me/<numero>?text=...` com mensagem gerada por `buildWhatsappMessage` em `format.js`.
- **Módulos auxiliares:**
  - `api.js`: wrapper `fetch` com tratamento de erro padronizado (`data.error`).
  - `format.js`: formatação `pt-BR` (moeda, hora, tempo decorrido), `escapeHtml`, metadados de status, pagamento e chamados, mensagem de WhatsApp.
  - `food-art.js`: ilustrações SVG inline por `image_key` (`burger`, `fries`, `bruschetta`, `steak`, `pasta`, `bowl`, `drink`, `juice`, `dessert`, `cake` etc.); usa `image_url` quando presente.
  - `qr-svg.js`: gerador de QR Code próprio em modo Byte, correção de erro L, versões 1–6 (até 136 bytes de dados; acima disso retorna string vazia), máscara 0.

### Painel (`public/js/admin.js`)

- **Estado** com `activeTab` (`orders`, `tables`, `menu`, `nfc`, `metrics`, `settings`), filtros, dados carregados e `nfcBaseUrl` (inicializado com `window.location.origin`).
- **Carregamento:** `GET /api/menu`, `GET /api/orders`, `GET /api/tables/overview`, `GET /api/service-calls`, `GET /api/metrics`.
- **Tempo real:** `EventSource('/api/events')` (escopo admin). Novos pedidos e chamados disparam toast + chime Web Audio (quando som habilitado); atualizações recarregam listas e métricas.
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
3. `POST /api/orders` valida e grava pedido + itens em transação; gera `order_number` sequencial (começa em 101).
4. Servidor emite `order:created` via SSE:
   - Painel (admin) insere o pedido na fila, toca alerta e atualiza mesas/métricas.
   - Cliente da mesma mesa atualiza a comanda.
5. Cozinha avança status; cada mudança emite `order:updated` e o cliente vê o progresso e recebe toast.

### 2. Chamado de garçom / conta

1. Cliente envia `POST /api/service-calls` (tipo `waiter`, `water`, `cutlery` ou `bill`).
2. Se `bill`, os pedidos abertos da mesa passam para `bill_status = 'requested'` com forma de pagamento e número de divisões.
3. Painel recebe `service_call:created`, exibe banner de alerta e toca som; ao marcar "Atendido", emite `service_call:resolved` e o cliente é notificado.
4. Para fechar a conta, o painel chama `POST /api/tables/:code/close-tab`: pedidos vão para `paid`, status em andamento vira `delivered`, chamados pendentes são resolvidos e o evento `table:closed` libera a mesa para o próximo cliente.

### 3. Atualização do cardápio

Alterações em configurações, categorias, itens e disponibilidade emitem `menu:updated`; todos os clientes recarregam `GET /api/menu` e o painel re-renderiza cardápio/configurações.

## Decisões de projeto

- **Zero dependências:** reduz superfície de ataque e simplifica deploy; QR Code e ilustrações são gerados no próprio projeto.
- **Preços em centavos inteiros:** evita erros de ponto flutuante; formatação apenas na camada de apresentação.
- **Cálculo de pedido no servidor:** o cliente envia apenas IDs de itens/modificadores e quantidades; preços e totais são derivados do banco.
- **SQLite em WAL + transações imediatas:** adequado para o volume de um restaurante e seguro para pedidos concorrentes no mesmo processo.
- **SSE em vez de WebSocket:** suficiente para notificações unidirecionais do servidor, com reconexão automática do navegador.
- **Sem autenticação (limitação conhecida):** ver [Desenvolvimento e testes](DESENVOLVIMENTO.md#segurança-e-limitações).
