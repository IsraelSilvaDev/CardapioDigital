# Banco de dados

Arquivo SQLite (padrão `data/cardapio.db`, configurável via `DB_PATH`), criado automaticamente na inicialização. O diretório é criado se não existir.

Pragmas aplicados:

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
```

Com WAL, o SQLite mantém também os arquivos `cardapio.db-wal` e `cardapio.db-shm` ao lado do banco. Para backup consistente, pare o servidor antes de copiar ou use a ferramenta de backup do SQLite.

## Diagrama de relacionamentos

```text
categories 1 ──── N items
orders     1 ──── N order_items
tables_nfc (code) ── referenciado por orders.table_code, service_calls.table_code, feedback.table_code
service_calls (independente; ligada por código de mesa e, para 'bill', atualiza orders)
settings (chave/valor)
feedback (independente; ligada por código de mesa)
```

Observação: apenas `items.category_id` e `order_items.order_id` possuem `FOREIGN KEY` declarada. `table_code` em pedidos, chamados e feedback é uma referência lógica (não há FK), permitindo registrar pedidos mesmo para mesas removidas posteriormente.

## Tabelas

### `settings`

| Coluna  | Tipo | Notas                    |
| ------- | ---- | ------------------------ |
| `key`   | TEXT | PK                       |
| `value` | TEXT | Valor serializado em JSON |

Chaves padrão: `restaurant_name`, `tagline`, `whatsapp_number`, `service_fee_percent`, `order_mode`, `is_open`, `currency`.

Valores iniciais:

| Chave                  | Valor padrão                                          |
| ---------------------- | ----------------------------------------------------- |
| `restaurant_name`      | `Bistrô da Praça`                                     |
| `tagline`              | `Cozinha artesanal • Pedido direto da mesa via NFC`   |
| `whatsapp_number`      | `""`                                                  |
| `service_fee_percent`  | `10`                                                  |
| `order_mode`           | `both` (`kitchen`, `whatsapp` ou `both`)              |
| `is_open`              | `true`                                                |
| `currency`             | `BRL`                                                 |

`getSettings` faz merge dos padrões com as linhas do banco; `updateSettings` só grava chaves permitidas.

### `categories`

| Coluna      | Tipo    | Notas                          |
| ----------- | ------- | ------------------------------ |
| `id`        | TEXT    | PK (slug)                      |
| `name`      | TEXT    | obrigatório                    |
| `icon`      | TEXT    | emoji, padrão `🍽️`             |
| `sort_order`| INTEGER | padrão 0                       |

Categorias iniciais: `entradas` (🥖), `burgers` (🍔), `pratos` (🍝), `bebidas` (🍹), `sobremesas` (🍮).

### `items`

| Coluna             | Tipo    | Notas                                                   |
| ------------------ | ------- | ------------------------------------------------------- |
| `id`               | TEXT    | PK (slug ou slug-4hex)                                  |
| `category_id`      | TEXT    | FK → `categories.id` (`ON DELETE CASCADE`)              |
| `name`             | TEXT    | obrigatório                                             |
| `description`      | TEXT    | padrão `''`                                             |
| `ingredients`      | TEXT    | padrão `''`                                             |
| `allergens`        | TEXT    | padrão `''`                                             |
| `price_cents`      | INTEGER | preço em centavos                                       |
| `prep_time_min`    | INTEGER | padrão 15                                               |
| `tags_json`        | TEXT    | JSON array de selos                                     |
| `quick_notes_json` | TEXT    | JSON array de sugestões de observação                   |
| `modifiers_json`   | TEXT    | JSON array de grupos de modificadores                   |
| `image_key`        | TEXT    | ilustração padrão, padrão `burger`                      |
| `image_url`        | TEXT    | URL/caminho de foto opcional                            |
| `serves_label`     | TEXT    | rendimento/porção (migração)                            |
| `available`        | INTEGER | 0/1, padrão 1                                           |
| `featured`         | INTEGER | 0/1, padrão 0                                           |
| `sort_order`       | INTEGER | padrão 0                                                |

Formato de `modifiers_json`:

```json
[
  {
    "id": "ponto",
    "name": "Ponto da carne",
    "required": true,
    "multi": false,
    "options": [
      { "id": "ao-ponto", "label": "Ao ponto (suculento)", "price_cents": 0 }
    ]
  }
]
```

O item hidratado (`hydrateItem`) expõe `tags`, `quick_notes`, `modifiers` como arrays e `available`/`featured` como booleanos.

Itens iniciais (12): Bruschetta Pomodoro & Burrata, Fritas Rústicas com Páprica & Parmesão, Smash da Praça Duplo, Veggie Crispy & Cogumelos, Bife Ancho na Brasa, Rigatoni ao Ragu de Costela, Poke Bowl Salmão & Manga, Soda Artesanal de Tangerina & Alecrim, Suco Natural Maracujá com Hortelã, Água Mineral 350ml, Pudim de Leite com Fava de Baunilha, Torta Mousse Meio Amargo 70%.

### `orders`

| Coluna             | Tipo    | Notas                                                        |
| ------------------ | ------- | ------------------------------------------------------------ |
| `id`               | TEXT    | PK (UUID v4)                                                 |
| `order_number`     | INTEGER | sequencial a partir de 101                                   |
| `table_code`       | TEXT    | código normalizado da mesa/ponto                             |
| `customer_name`    | TEXT    | padrão `''`                                                  |
| `general_notes`    | TEXT    | padrão `''`                                                  |
| `status`           | TEXT    | `received`, `preparing`, `ready`, `delivered`, `cancelled`   |
| `bill_status`      | TEXT    | `open`, `requested`, `paid` (migração)                       |
| `payment_method`   | TEXT    | `''`, `credit`, `debit`, `pix`, `cash` (migração)            |
| `split_ways`       | INTEGER | padrão 1 (migração)                                          |
| `subtotal_cents`   | INTEGER | soma das linhas                                              |
| `service_fee_cents`| INTEGER | taxa calculada                                               |
| `total_cents`      | INTEGER | subtotal + taxa                                              |
| `channel`          | TEXT    | `kitchen` ou `whatsapp`                                      |
| `created_at`       | TEXT    | ISO 8601                                                     |
| `updated_at`       | TEXT    | ISO 8601                                                     |
| `closed_at`        | TEXT    | ISO 8601 ou `''` (migração)                                  |

### `order_items`

| Coluna             | Tipo    | Notas                                                        |
| ------------------ | ------- | ------------------------------------------------------------ |
| `id`               | INTEGER | PK autoincrement                                             |
| `order_id`         | TEXT    | FK → `orders.id` (`ON DELETE CASCADE`)                       |
| `item_id`          | TEXT    | ID do item no momento do pedido                              |
| `item_name`        | TEXT    | nome congelado no momento do pedido                          |
| `quantity`         | INTEGER | 1–50                                                         |
| `unit_price_cents` | INTEGER | preço do item + modificadores                                |
| `modifiers_json`   | TEXT    | JSON array `{ group_id, group_name, option_id, label, price_cents }` |
| `notes`            | TEXT    | observação do item (até 300)                                 |
| `is_allergy`       | INTEGER | 0/1 (migração)                                               |
| `line_total_cents` | INTEGER | `unit_price_cents × quantity`                                |

### `tables_nfc`

| Coluna       | Tipo | Notas                                   |
| ------------ | ---- | --------------------------------------- |
| `code`       | TEXT | PK, normalizado (`A-Z0-9_-`, máx. 24)   |
| `label`      | TEXT | nome exibido                            |
| `created_at` | TEXT | ISO 8601                                |

Mesas iniciais: `01` (Salão), `02` (Salão), `03` (Varanda), `04` (Varanda), `05` (Janela), `BALCAO` (Balcão / Retirada).

### `service_calls`

| Coluna           | Tipo    | Notas                                                       |
| ---------------- | ------- | ----------------------------------------------------------- |
| `id`             | TEXT    | PK (UUID v4)                                                |
| `table_code`     | TEXT    | código da mesa                                              |
| `call_type`      | TEXT    | `waiter`, `water`, `cutlery`, `bill`                        |
| `reason`         | TEXT    | até 200 caracteres                                          |
| `payment_method` | TEXT    | usado em chamados de conta                                  |
| `split_ways`     | INTEGER | 1–20                                                        |
| `status`         | TEXT    | `pending` ou `resolved`                                     |
| `created_at`     | TEXT    | ISO 8601                                                    |
| `resolved_at`    | TEXT    | ISO 8601 ou `''`                                            |

### `feedback`

| Coluna       | Tipo    | Notas                       |
| ------------ | ------- | --------------------------- |
| `id`         | TEXT    | PK (UUID v4)                |
| `table_code` | TEXT    | código da mesa              |
| `rating`     | INTEGER | 1–5                         |
| `comment`    | TEXT    | até 400 caracteres          |
| `created_at` | TEXT    | ISO 8601                    |

## Migrações

`runMigrations(db)` verifica `PRAGMA table_info` e adiciona colunas ausentes em bancos já existentes:

| Tabela        | Coluna           | Definição                          |
| ------------- | ---------------- | ---------------------------------- |
| `items`       | `serves_label`   | `TEXT NOT NULL DEFAULT ''`         |
| `orders`      | `bill_status`    | `TEXT NOT NULL DEFAULT 'open'`     |
| `orders`      | `payment_method` | `TEXT NOT NULL DEFAULT ''`         |
| `orders`      | `split_ways`     | `INTEGER NOT NULL DEFAULT 1`       |
| `orders`      | `closed_at`      | `TEXT NOT NULL DEFAULT ''`         |
| `order_items` | `is_allergy`     | `INTEGER NOT NULL DEFAULT 0`       |

O seed (`seedInitialData`) só insere dados em tabelas vazias, portanto não sobrescreve dados existentes em reinícios. Para reiniciar o banco ao estado de fábrica, pare o servidor e remova os arquivos `data/cardapio.db*` (isso apaga pedidos, cardápio e configurações).
