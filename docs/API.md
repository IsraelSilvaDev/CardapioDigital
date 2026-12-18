# API HTTP

Base local: `http://localhost:3000` (em produção, `https://<seu-projeto>.vercel.app`). Todas as respostas de API são JSON (`Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`).

**Sem eventos push:** a API não mantém SSE/WebSocket. Os front-ends descobrem alterações por **polling** nos endpoints de leitura (`GET /api/menu`, `GET /api/orders`, `GET /api/service-calls`, `GET /api/tables/overview`, `GET /api/tables/:code/tab` e `GET /api/metrics`): ≈5 s no cardápio do cliente e ≈3 s no painel, pausando quando a aba está oculta.

Erros seguem o formato:

```json
{ "error": "Mensagem legível" }
```

Códigos usados: `400` (validação), `403` (path traversal em estáticos), `404` (recurso/rota), `409` (conflito de estado: estabelecimento pausado, item indisponível, categoria com itens), `410` (rota SSE antiga desativada), `413` (corpo > 1 MB), `500` (erro interno ou `DATABASE_URL` ausente na Vercel).

## Sistema

### `GET /api/health`

```json
{ "ok": true, "driver": "postgres", "timestamp": "2026-12-17T12:00:00.000Z" }
```

`driver` é `postgres` quando `DATABASE_URL` está configurada ou `sqlite` no fallback local.

### `GET /api/events` (desativado)

Retorna `410 Gone`:

```json
{ "error": "Eventos SSE foram desativados. Use polling nos endpoints /api/orders, /api/tables/overview e /api/service-calls." }
```

Os clientes atuais usam polling dos endpoints de leitura; a rota permanece apenas para sinalizar explicitamente a desativação do SSE.

## Cardápio e configurações

### `GET /api/menu`

Retorna `{ settings, categories, items, tables }`:

- `categories`: `[{ id, name, icon, sort_order }]`
- `items`: itens hidratados (ver [Banco de dados](BANCO-DE-DADOS.md#items))
- `tables`: `[{ code, label, created_at }]`

### `PUT /api/settings`

Atualiza parcialmente as configurações. Apenas as chaves abaixo são aceitas (outras são ignoradas):

| Chave                  | Tipo/valores                                  | Normalização                          |
| ---------------------- | --------------------------------------------- | ------------------------------------- |
| `restaurant_name`      | string                                        | trim                                  |
| `tagline`              | string                                        | trim                                  |
| `whatsapp_number`      | string                                        | trim                                  |
| `service_fee_percent`  | número                                        | limitado a 0–30                       |
| `order_mode`           | `kitchen` \| `whatsapp` \| `both`             | inválido vira `both`                  |
| `is_open`              | booleano                                      | `Boolean(val)`                        |

Retorna `{ settings }`.

### `POST /api/categories`

Corpo: `{ name (obrigatório), icon?, id?, sort_order? }`. Sem `id`, gera slug do nome (ou `cat-<timestamp>`). Retorna `201 { category }`.

### `DELETE /api/categories/:id`

Retorna `200 { ok: true }`. Se a categoria possuir itens, retorna `409`.

### `POST /api/items`

Corpo (campos validados/normalizados):

| Campo           | Descrição                                                                 |
| --------------- | ------------------------------------------------------------------------- |
| `name`          | obrigatório, até 120 caracteres                                            |
| `category_id`   | obrigatório, deve existir                                                  |
| `price_cents`   | inteiro >= 0                                                               |
| `description`   | até 600 caracteres                                                         |
| `ingredients`   | até 400 caracteres                                                         |
| `allergens`     | até 200 caracteres                                                         |
| `prep_time_min` | 1–180 (padrão 15)                                                          |
| `tags`          | array de strings (selos)                                                   |
| `quick_notes`   | array de strings (sugestões de observação)                                 |
| `modifiers`     | array de grupos `{ id, name, required, multi, options: [{ id, label, price_cents }] }` |
| `image_key`     | ilustração padrão (padrão `burger`)                                        |
| `image_url`     | caminho relativo iniciando em `/` ou URL `http(s)`; outros valores viram `""` |
| `serves_label`  | até 60 caracteres                                                          |
| `available`     | booleano (padrão `true`)                                                   |
| `featured`      | booleano (padrão `false`)                                                  |
| `sort_order`    | número (padrão: próximo da categoria)                                      |
| `id`            | opcional; sem ele, `<slug>-<4 hex>`                                       |

Retorna `201 { item }`.

### `PUT /api/items/:id`

Mesmo corpo de criação; campos omitidos preservam o valor atual. Retorna `200 { item }` ou `404`.

### `PATCH /api/items/:id/availability`

Corpo opcional `{ available: boolean }`; se omitido, alterna o valor atual. Retorna `200 { item }`.

### `DELETE /api/items/:id`

Retorna `200 { ok: true }` ou `404`.

## Mesas e comandas

### `GET /api/tables`

Retorna `{ tables: [{ code, label, created_at }] }`.

### `POST /api/tables`

Corpo: `{ code (obrigatório), label? }`. O código é normalizado (`trim`, maiúsculas, remove caracteres fora de `A-Z0-9_-`, máx. 24). Faz upsert (atualiza o label se o código existir). Retorna `201 { table }`.

### `DELETE /api/tables/:code`

Retorna `200 { ok: true }`.

### `GET /api/tables/overview`

Retorna `{ tables: [{ code, label, created_at, open_orders_count, bill_status, total_cents, pending_calls }] }`.

### `GET /api/tables/:code/tab`

Comanda consolidada da mesa:

```json
{
  "table": { "code": "05", "label": "Mesa 05 - Janela" },
  "bill_status": "open",
  "subtotal_cents": 4290,
  "service_fee_cents": 429,
  "total_cents": 4719,
  "orders": [ /* pedidos não pagos e não cancelados */ ],
  "pending_calls": [ /* chamados pendentes */ ]
}
```

- `bill_status`: `empty` (sem pedidos abertos), `open` (com pedidos) ou `requested` (algum pedido com conta pedida).
- `table.label`: se o código não estiver cadastrado, retorna `Balcão / Retirada` para `BALCAO` ou `Mesa <código>`.

### `POST /api/tables/:code/close-tab`

Corpo opcional: `{ payment_method }`.

Efeitos (em transação):

- Pedidos abertos (`bill_status != 'paid'` e `status != 'cancelled'`): `bill_status = 'paid'`, forma de pagamento atualizada (se informada), status em `received`/`preparing`/`ready` vira `delivered`, `closed_at` preenchido.
- Chamados pendentes da mesa são marcados como `resolved`.

Retorna:

```json
{ "ok": true, "closed_orders": 2, "closed_total_cents": 8480, "closed_at": "..." }
```

Após o fechamento, `GET /api/tables/:code/tab` passa a retornar `bill_status: "empty"` e `orders: []`; o cliente detecta a mudança no próximo ciclo de polling.

## Pedidos

### `POST /api/orders`

Corpo:

```json
{
  "table_code": "05",
  "customer_name": "Maria",
  "general_notes": "Trazer entradas primeiro",
  "channel": "kitchen",
  "include_service_fee": true,
  "items": [
    {
      "item_id": "smash-artesanal",
      "quantity": 2,
      "modifier_option_ids": ["ao-ponto", "bacon-artesanal"],
      "notes": "Sem cebola, molho à parte",
      "is_allergy": false
    }
  ]
}
```

Regras:

- Estabelecimento pausado (`is_open = false`) → `409`.
- Lista de itens vazia → `400`.
- Quantidade inteira entre 1 e 50 → senão `400`.
- Item inexistente → `404`; item indisponível → `409`.
- Grupo de modificador obrigatório sem opção selecionada → `400`.
- Grupo `multi: false` usa apenas a primeira opção marcada; grupo `multi: true` aceita várias.
- Preço unitário = preço do item + soma dos modificadores; total da linha = unitário × quantidade.
- Taxa de serviço = `round(subtotal × service_fee_percent / 100)` quando `include_service_fee !== false`.
- `channel`: `whatsapp` ou `kitchen` (padrão).
- `table_code` é normalizado; vazio vira `BALCAO`.
- Numeração `order_number` é sequencial a partir de 101 (PostgreSQL: `nextval('order_number_seq')`; SQLite: `MAX(order_number) + 1` dentro de transação), sem duplicatas mesmo com pedidos concorrentes.
- Campos de texto têm limites: cliente 80, observação geral 500, observação do item 300.

Retorna `201 { order }`. O painel detecta o novo pedido no próximo ciclo de polling.

### `GET /api/orders`

Query params opcionais: `status` (ignorado se `all`), `table`, `ids` (lista separada por vírgula, até 30 IDs). Retorna até 100 pedidos mais recentes: `{ orders }`.

### `GET /api/orders/:id`

Retorna `{ order }` ou `404`.

### `PATCH /api/orders/:id/status`

Corpo: `{ "status": "received" | "preparing" | "ready" | "delivered" | "cancelled" }`. Retorna `200 { order }` ou `400`/`404`. O cliente acompanha a mudança via `GET /api/tables/:code/tab` (ou `GET /api/orders/:id`) no próximo ciclo de polling.

## Atendimento (chamados)

### `POST /api/service-calls`

Corpo:

```json
{
  "table_code": "05",
  "call_type": "waiter",
  "reason": "Chamar Garçom — precisamos de cadeirinha",
  "payment_method": "",
  "split_ways": 1
}
```

- `call_type`: `waiter`, `water`, `cutlery` ou `bill` (inválido vira `waiter`).
- `reason`: até 200 caracteres.
- `payment_method`: até 40 caracteres (`credit`, `debit`, `pix`, `cash` no front-end).
- `split_ways`: inteiro 1–20.
- Quando `call_type === 'bill'`, atualiza os pedidos abertos da mesa para `bill_status = 'requested'` com forma de pagamento e divisões.

Retorna `201 { call }`. O painel detecta o chamado pendente em `GET /api/service-calls?status=pending` no próximo ciclo de polling.

### `GET /api/service-calls`

Query `status` (padrão `pending`). Com `all`, retorna os 60 mais recentes; caso contrário filtra por status em ordem cronológica. Retorna `{ calls }`.

### `PATCH /api/service-calls/:id/resolve`

Marca como `resolved` e preenche `resolved_at`. Retorna `200 { call }` ou `404`. O cliente percebe a resolução quando o chamado some de `pending_calls` em `GET /api/tables/:code/tab`.

## Feedback e métricas

### `POST /api/feedback`

Corpo: `{ table_code, rating, comment? }`.

- `rating`: inteiro de 1 a 5 (obrigatório).
- `comment`: até 400 caracteres.
- `table_code` vazio vira `BALCAO`.

Retorna `201 { feedback }`. Métricas e avaliações recentes ficam disponíveis em `GET /api/metrics`.

### `GET /api/metrics`

```json
{
  "total_orders": 12,
  "revenue_paid_cents": 150000,
  "revenue_open_cents": 32000,
  "avg_ticket_cents": 15166,
  "feedback_count": 5,
  "avg_rating": 4.8,
  "recent_feedback": [ /* últimas 20 avaliações */ ]
}
```

- Pedidos cancelados não entram nas somas.
- `avg_ticket_cents` = (fechado + em aberto) / total de pedidos não cancelados.
- `avg_rating` arredondado para 1 casa decimal.

## Rotas estáticas

| Rota                         | Arquivo servido              |
| ---------------------------- | ---------------------------- |
| `/`                          | `public/index.html`          |
| `/mesa/:codigo` (e `/mesa/:codigo/`) | `public/index.html`  |
| `/painel`, `/admin`          | `public/admin.html`          |
| `/styles/*`, `/js/*`         | Arquivos correspondentes em `public/` |

HTML é servido com `Cache-Control: no-cache`; demais assets com `public, max-age=300`. Caminhos fora de `public/` retornam `403`; arquivos inexistentes retornam `404`.

Em produção na Vercel, `vercel.json` publica `public/` como estáticos (com rewrites de `/mesa/:path*`, `/painel` e `/admin` para os HTMLs) e encaminha `/api/*` para a função `api/index.js`, que restaura o caminho original antes de entregar a requisição a `createApp()`.
