import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SQLITE_PATH = path.resolve(__dirname, '../data/cardapio.db');

const DEFAULT_SETTINGS = {
  restaurant_name: 'Bistrô da Praça',
  tagline: 'Cozinha artesanal • Pedido direto da mesa via NFC',
  whatsapp_number: '',
  service_fee_percent: 10,
  order_mode: 'both', // 'kitchen' | 'whatsapp' | 'both'
  is_open: true,
  currency: 'BRL'
};

const SEED_CATEGORIES = [
  { id: 'entradas', name: 'Entradas', icon: '🥖', sort_order: 1 },
  { id: 'burgers', name: 'Burgers & Grelhados', icon: '🍔', sort_order: 2 },
  { id: 'pratos', name: 'Massas & Bowls', icon: '🍝', sort_order: 3 },
  { id: 'bebidas', name: 'Bebidas', icon: '🍹', sort_order: 4 },
  { id: 'sobremesas', name: 'Sobremesas', icon: '🍮', sort_order: 5 }
];

const SEED_ITEMS = [
  {
    id: 'bruschetta-pomodoro',
    category_id: 'entradas',
    name: 'Bruschetta Pomodoro & Burrata',
    description: 'Fatias de pão de fermentação natural tostadas no azeite de ervas, tomates confitados, burrata cremosa e manjericão fresco.',
    ingredients: 'Pão sourdough, tomate cereja confitado, queijo burrata, alho assado, azeite extravirgem, manjericão e flor de sal.',
    allergens: 'Contém glúten e lactose.',
    price_cents: 3490,
    prep_time_min: 12,
    tags: ['Mais Pedido', 'Vegetariano'],
    quick_notes: ['Sem alho', 'Pão bem torrado', 'Azeite à parte'],
    modifiers: [
      {
        id: 'porcao',
        name: 'Tamanho da porção',
        required: false,
        multi: false,
        options: [
          { id: '2un', label: '2 unidades (Individual)', price_cents: 0 },
          { id: '4un', label: '4 unidades (Para dividir)', price_cents: 2400 }
        ]
      }
    ],
    image_key: 'bruschetta',
    image_url: '',
    serves_label: 'Serve 1 a 2 pessoas',
    available: 1,
    featured: 1,
    sort_order: 1
  },
  {
    id: 'batata-trufada',
    category_id: 'entradas',
    name: 'Fritas Rústicas com Páprica & Parmesão',
    description: 'Batatas cortadas à mão, crocantes por fora e macias por dentro, finalizadas com páprica defumada, alecrim e aioli da casa.',
    ingredients: 'Batata asterix, páprica defumada, queijo parmesão maturado, alecrim fresco e maionese aioli artesanal.',
    allergens: 'Contém ovos e lactose.',
    price_cents: 2890,
    prep_time_min: 14,
    tags: ['Vegetariano', 'Sem Glúten'],
    quick_notes: ['Sem queijo', 'Sem alho no molho', 'Bem crocante', 'Pouco sal'],
    modifiers: [
      {
        id: 'adicionais-fritas',
        name: 'Turbine sua porção',
        required: false,
        multi: true,
        options: [
          { id: 'bacon', label: 'Bacon crocante', price_cents: 800 },
          { id: 'cheddar', label: 'Cheddar cremoso extra', price_cents: 700 },
          { id: 'aioli-extra', label: 'Potinho extra de aioli', price_cents: 450 }
        ]
      }
    ],
    image_key: 'fries',
    image_url: '',
    available: 1,
    featured: 0,
    sort_order: 2
  },
  {
    id: 'smash-artesanal',
    category_id: 'burgers',
    name: 'Smash da Praça Duplo',
    description: 'Dois blends de angus 90g prensados na chapa quente com crosta crocante, queijo cheddar inglês, cebola caramelizada e molho especial no brioche.',
    ingredients: 'Pão brioche selado na manteiga, 180g de blend bovino, duplo cheddar inglês, cebola caramelizada, picles artesanal e molho da casa.',
    allergens: 'Contém glúten, lactose e ovos.',
    price_cents: 4290,
    prep_time_min: 18,
    tags: ['Mais Pedido'],
    quick_notes: ['Sem cebola', 'Sem picles', 'Molho à parte', 'Sem queijo'],
    modifiers: [
      {
        id: 'ponto',
        name: 'Ponto da carne',
        required: true,
        multi: false,
        options: [
          { id: 'ao-ponto', label: 'Ao ponto (suculento)', price_cents: 0 },
          { id: 'mal-passado', label: 'Ao ponto para mal', price_cents: 0 },
          { id: 'bem-passado', label: 'Bem passado', price_cents: 0 }
        ]
      },
      {
        id: 'extras-burger',
        name: 'Adicionais',
        required: false,
        multi: true,
        options: [
          { id: 'bacon-artesanal', label: 'Bacon artesanal', price_cents: 750 },
          { id: 'ovo', label: 'Ovo caipira mole', price_cents: 500 },
          { id: 'fritas-combo', label: 'Acompanha fritas individuais', price_cents: 1200 }
        ]
      }
    ],
    image_key: 'burger',
    image_url: '',
    serves_label: 'Individual',
    available: 1,
    featured: 1,
    sort_order: 1
  },
  {
    id: 'burger-cogumelos',
    category_id: 'burgers',
    name: 'Veggie Crispy & Cogumelos',
    description: 'Hambúrguer artesanal de grão-de-bico e cogumelos paris salteados, queijo prato derretido, rúcula fresca e maionese de ervas.',
    ingredients: 'Pão brioche, disco de cogumelos frescos e grão-de-bico, queijo prato, rúcula, tomate italiano e maionese verde.',
    allergens: 'Contém glúten e lactose.',
    price_cents: 3890,
    prep_time_min: 18,
    tags: ['Vegetariano'],
    quick_notes: ['Sem queijo', 'Sem tomate', 'Maionese à parte'],
    modifiers: [
      {
        id: 'extras-veggie',
        name: 'Adicionais',
        required: false,
        multi: true,
        options: [
          { id: 'cebola-crispy', label: 'Cebola crispy', price_cents: 550 },
          { id: 'fritas-combo', label: 'Acompanha fritas individuais', price_cents: 1200 }
        ]
      }
    ],
    image_key: 'burger',
    image_url: '',
    serves_label: 'Individual',
    available: 1,
    featured: 0,
    sort_order: 2
  },
  {
    id: 'anchobeef-grelhado',
    category_id: 'burgers',
    name: 'Bife Ancho na Brasa',
    description: 'Corte nobre de 300g grelhado na parrilla com manteiga de ervas, acompanhado de legumes tostados e farofa crocante.',
    ingredients: 'Bife ancho 300g, manteiga composta com tomilho, abobrinha, cenoura, tomate na brasa e farofa panko.',
    allergens: 'Contém lactose e glúten (na farofa).',
    price_cents: 7890,
    prep_time_min: 25,
    tags: ['Mais Pedido'],
    quick_notes: ['Sem farofa', 'Sem manteiga', 'Sal à parte'],
    modifiers: [
      {
        id: 'ponto-ancho',
        name: 'Ponto da carne',
        required: true,
        multi: false,
        options: [
          { id: 'mal-passado', label: 'Mal passado', price_cents: 0 },
          { id: 'ao-ponto', label: 'Ao ponto', price_cents: 0 },
          { id: 'bem-passado', label: 'Bem passado', price_cents: 0 }
        ]
      },
      {
        id: 'acompanhamento-ancho',
        name: 'Acompanhamento extra',
        required: false,
        multi: true,
        options: [
          { id: 'chimichurri', label: 'Molho chimichurri da casa', price_cents: 400 },
          { id: 'arroz-biro', label: 'Arroz biro-biro', price_cents: 1400 }
        ]
      }
    ],
    image_key: 'steak',
    image_url: '',
    serves_label: 'Serve 1 pessoa (300g)',
    available: 1,
    featured: 1,
    sort_order: 3
  },
  {
    id: 'rigatoni-ragu',
    category_id: 'pratos',
    name: 'Rigatoni ao Ragu de Costela',
    description: 'Massa italiana al dente envolvida em ragu de costela cozido lentamente por 8 horas no vinho tinto, finalizado com pecorino.',
    ingredients: 'Rigatoni grano duro, costela bovina desfiada, tomate pelati, vinho tinto seco, ervas frescas e queijo pecorino.',
    allergens: 'Contém glúten e lactose.',
    price_cents: 5690,
    prep_time_min: 20,
    tags: ['Mais Pedido'],
    quick_notes: ['Sem queijo por cima', 'Queijo à parte', 'Massa bem cozida'],
    modifiers: [
      {
        id: 'extras-pasta',
        name: 'Toques especiais',
        required: false,
        multi: true,
        options: [
          { id: 'burrata-meia', label: 'Meia burrata cremosa', price_cents: 1600 },
          { id: 'pimenta-calabresa', label: 'Pimenta calabresa fresca', price_cents: 0 }
        ]
      }
    ],
    image_key: 'pasta',
    image_url: '',
    serves_label: 'Individual generoso',
    available: 1,
    featured: 0,
    sort_order: 1
  },
  {
    id: 'bowl-salmao',
    category_id: 'pratos',
    name: 'Poke Bowl Salmão & Manga',
    description: 'Base de arroz gohan temperado com salmão fresco em cubos, manga palmer, avocado, edamame, pepino agridoce e gergelim.',
    ingredients: 'Salmão fresco, arroz japonês, manga, abacate, edamame, pepino sunomono, cebola roxa crispy, molho ponzu e gergelim.',
    allergens: 'Contém peixe, soja e gergelim.',
    price_cents: 5490,
    prep_time_min: 15,
    tags: ['Sem Glúten'],
    quick_notes: ['Sem cebola roxa', 'Molho à parte', 'Sem gergelim'],
    modifiers: [
      {
        id: 'picancia-poke',
        name: 'Nível de picância',
        required: true,
        multi: false,
        options: [
          { id: 'suave', label: 'Suave (molho ponzu clássico)', price_cents: 0 },
          { id: 'picante', label: 'Com sriracha picante', price_cents: 0 }
        ]
      }
    ],
    image_key: 'bowl',
    image_url: '',
    available: 1,
    featured: 1,
    sort_order: 2
  },
  {
    id: 'soda-tangerina',
    category_id: 'bebidas',
    name: 'Soda Artesanal de Tangerina & Alecrim',
    description: 'Refrescante combinação de redução natural de tangerina, ramo de alecrim fresco e água com gás bem gelada.',
    ingredients: 'Suco reduzido de tangerina, xarope cítrico artesanal, água gaseificada, gelo cristal e alecrim.',
    allergens: 'Sem alérgenos conhecidos.',
    price_cents: 1690,
    prep_time_min: 5,
    tags: ['Vegetariano', 'Sem Glúten'],
    quick_notes: ['Pouco gelo', 'Sem gelo', 'Com limão extra'],
    modifiers: [],
    image_key: 'drink',
    image_url: '',
    available: 1,
    featured: 0,
    sort_order: 1
  },
  {
    id: 'suco-maracuja',
    category_id: 'bebidas',
    name: 'Suco Natural Maracujá com Hortelã',
    description: 'Polpa fresca da fruta batida na hora com folhas de hortelã. Preparado sem conservantes.',
    ingredients: 'Polpa de maracujá fresco, hortelã e água filtrada.',
    allergens: 'Sem alérgenos conhecidos.',
    price_cents: 1490,
    prep_time_min: 5,
    tags: ['Mais Pedido', 'Vegetariano', 'Sem Glúten'],
    quick_notes: ['Sem açúcar', 'Com adoçante à parte', 'Pouco gelo', 'Bem gelado'],
    modifiers: [
      {
        id: 'adocar',
        name: 'Preferência de açúcar',
        required: true,
        multi: false,
        options: [
          { id: 'natural', label: 'Sem açúcar (natural)', price_cents: 0 },
          { id: 'pouco-acucar', label: 'Pouco açúcar demerara', price_cents: 0 },
          { id: 'adocado', label: 'Normal', price_cents: 0 }
        ]
      }
    ],
    image_key: 'juice',
    image_url: '',
    available: 1,
    featured: 0,
    sort_order: 2
  },
  {
    id: 'agua-com-gas',
    category_id: 'bebidas',
    name: 'Água Mineral 350ml',
    description: 'Água mineral gelada com ou sem gás.',
    ingredients: 'Água mineral natural.',
    allergens: 'Sem alérgenos.',
    price_cents: 790,
    prep_time_min: 2,
    tags: ['Sem Glúten'],
    quick_notes: ['Com rodela de limão', 'Sem gelo', 'Temperatura ambiente'],
    modifiers: [
      {
        id: 'tipo-agua',
        name: 'Escolha',
        required: true,
        multi: false,
        options: [
          { id: 'sem-gas', label: 'Sem gás', price_cents: 0 },
          { id: 'com-gas', label: 'Com gás', price_cents: 0 }
        ]
      }
    ],
    image_key: 'drink',
    image_url: '',
    available: 1,
    featured: 0,
    sort_order: 3
  },
  {
    id: 'pudim-fava',
    category_id: 'sobremesas',
    name: 'Pudim de Leite com Fava de Baunilha',
    description: 'Textura aveludada sem furinhos, infusionado com baunilha natural e calda de caramelo âmbar.',
    ingredients: 'Leite condensado artesanal, leite integral, gemas peneiradas, fava de baunilha e caramelo.',
    allergens: 'Contém lactose e ovos.',
    price_cents: 2190,
    prep_time_min: 5,
    tags: ['Mais Pedido', 'Vegetariano', 'Sem Glúten'],
    quick_notes: ['Pouca calda', 'Calda extra à parte', 'Trazer após os pratos'],
    modifiers: [],
    image_key: 'dessert',
    image_url: '',
    available: 1,
    featured: 1,
    sort_order: 1
  },
  {
    id: 'torta-chocolate',
    category_id: 'sobremesas',
    name: 'Torta Mousse Meio Amargo 70%',
    description: 'Base crocante de cacau com ganache cremosa de chocolate belga 70% e flor de sal.',
    ingredients: 'Chocolate 70% cacau, creme de leite fresco, manteiga, biscoito de cacau e flor de sal.',
    allergens: 'Contém glúten e lactose.',
    price_cents: 2490,
    prep_time_min: 6,
    tags: ['Vegetariano'],
    quick_notes: ['Sem flor de sal', 'Com 2 colheres', 'Trazer depois do jantar'],
    modifiers: [
      {
        id: 'sorvete',
        name: 'Acompanhamento',
        required: false,
        multi: false,
        options: [
          { id: 'sem-sorvete', label: 'Somente a torta', price_cents: 0 },
          { id: 'com-sorvete', label: 'Com bola de sorvete de creme', price_cents: 850 }
        ]
      }
    ],
    image_key: 'cake',
    image_url: '',
    available: 1,
    featured: 0,
    sort_order: 2
  }
];

const SEED_TABLES = [
  ['01', 'Mesa 01 - Salão'],
  ['02', 'Mesa 02 - Salão'],
  ['03', 'Mesa 03 - Varanda'],
  ['04', 'Mesa 04 - Varanda'],
  ['05', 'Mesa 05 - Janela'],
  ['BALCAO', 'Balcão / Retirada']
];

const SQLITE_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT '🍽️',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    ingredients TEXT NOT NULL DEFAULT '',
    allergens TEXT NOT NULL DEFAULT '',
    price_cents INTEGER NOT NULL,
    prep_time_min INTEGER NOT NULL DEFAULT 15,
    tags_json TEXT NOT NULL DEFAULT '[]',
    quick_notes_json TEXT NOT NULL DEFAULT '[]',
    modifiers_json TEXT NOT NULL DEFAULT '[]',
    image_key TEXT NOT NULL DEFAULT 'burger',
    image_url TEXT NOT NULL DEFAULT '',
    serves_label TEXT NOT NULL DEFAULT '',
    available INTEGER NOT NULL DEFAULT 1,
    featured INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    order_number INTEGER NOT NULL,
    table_code TEXT NOT NULL,
    customer_name TEXT NOT NULL DEFAULT '',
    general_notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'received',
    bill_status TEXT NOT NULL DEFAULT 'open',
    payment_method TEXT NOT NULL DEFAULT '',
    split_ways INTEGER NOT NULL DEFAULT 1,
    subtotal_cents INTEGER NOT NULL,
    service_fee_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL,
    channel TEXT NOT NULL DEFAULT 'kitchen',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    closed_at TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    item_name TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price_cents INTEGER NOT NULL,
    modifiers_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    is_allergy INTEGER NOT NULL DEFAULT 0,
    line_total_cents INTEGER NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tables_nfc (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS service_calls (
    id TEXT PRIMARY KEY,
    table_code TEXT NOT NULL,
    call_type TEXT NOT NULL DEFAULT 'waiter',
    reason TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT '',
    split_ways INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    resolved_at TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    table_code TEXT NOT NULL,
    rating INTEGER NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`;

const POSTGRES_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT '🍽️',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    ingredients TEXT NOT NULL DEFAULT '',
    allergens TEXT NOT NULL DEFAULT '',
    price_cents INTEGER NOT NULL,
    prep_time_min INTEGER NOT NULL DEFAULT 15,
    tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    quick_notes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    modifiers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    image_key TEXT NOT NULL DEFAULT 'burger',
    image_url TEXT NOT NULL DEFAULT '',
    serves_label TEXT NOT NULL DEFAULT '',
    available BOOLEAN NOT NULL DEFAULT TRUE,
    featured BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    order_number INTEGER NOT NULL UNIQUE,
    table_code TEXT NOT NULL,
    customer_name TEXT NOT NULL DEFAULT '',
    general_notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'received',
    bill_status TEXT NOT NULL DEFAULT 'open',
    payment_method TEXT NOT NULL DEFAULT '',
    split_ways INTEGER NOT NULL DEFAULT 1,
    subtotal_cents INTEGER NOT NULL,
    service_fee_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL,
    channel TEXT NOT NULL DEFAULT 'kitchen',
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    closed_at TIMESTAMPTZ
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    item_name TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price_cents INTEGER NOT NULL,
    modifiers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    notes TEXT NOT NULL DEFAULT '',
    is_allergy BOOLEAN NOT NULL DEFAULT FALSE,
    line_total_cents INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tables_nfc (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
  );

  CREATE TABLE IF NOT EXISTS service_calls (
    id TEXT PRIMARY KEY,
    table_code TEXT NOT NULL,
    call_type TEXT NOT NULL DEFAULT 'waiter',
    reason TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT '',
    split_ways INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL,
    resolved_at TIMESTAMPTZ
  );

  CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    table_code TEXT NOT NULL,
    rating INTEGER NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL
  );

  CREATE SEQUENCE IF NOT EXISTS order_number_seq START WITH 101;

  CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
  CREATE INDEX IF NOT EXISTS idx_orders_table ON orders(table_code);
  CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
  CREATE INDEX IF NOT EXISTS idx_service_calls_status ON service_calls(status);
  CREATE INDEX IF NOT EXISTS idx_service_calls_table ON service_calls(table_code);
`;

export async function initDatabase({ dbPath, databaseUrl } = {}) {
  const explicitUrl = databaseUrl === undefined ? '' : String(databaseUrl || '').trim();
  if (explicitUrl) {
    return initPostgres(explicitUrl);
  }

  // Um dbPath explícito (testes, CLI ou DB_PATH) força SQLite local e evita
  // que uma DATABASE_URL exportada no shell altere a suíte de testes.
  if (dbPath !== undefined) {
    return initSqlite(dbPath || DEFAULT_SQLITE_PATH);
  }

  const envUrl = String(process.env.DATABASE_URL || '').trim();
  if (envUrl) {
    return initPostgres(envUrl);
  }
  return initSqlite(DEFAULT_SQLITE_PATH);
}

async function initSqlite(dbPath) {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec(SQLITE_SCHEMA_SQL);
  runSqliteMigrations(raw);

  const db = makeSqliteAdapter(raw);
  await seedInitialData(db);
  return db;
}

function runSqliteMigrations(raw) {
  const ensureColumn = (table, column, definition) => {
    const cols = raw.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some((c) => c.name === column)) {
      raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  ensureColumn('items', 'serves_label', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('orders', 'bill_status', "TEXT NOT NULL DEFAULT 'open'");
  ensureColumn('orders', 'payment_method', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('orders', 'split_ways', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('orders', 'closed_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('order_items', 'is_allergy', 'INTEGER NOT NULL DEFAULT 0');
}

function normalizeSqliteParams(params = []) {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

function makeSqliteAdapter(raw) {
  const all = async (sql, params = []) => raw.prepare(sql).all(...normalizeSqliteParams(params));
  const get = async (sql, params = []) => raw.prepare(sql).get(...normalizeSqliteParams(params));
  const run = async (sql, params = []) => {
    const result = raw.prepare(sql).run(...normalizeSqliteParams(params));
    return { changes: Number(result.changes || 0) };
  };
  const nextOrderNumber = async () => {
    const row = raw.prepare('SELECT COALESCE(MAX(order_number), 100) AS m FROM orders').get();
    return Number(row.m) + 1;
  };

  let transactionQueue = Promise.resolve();

  const executeTransaction = async (fn) => {
    raw.exec('BEGIN IMMEDIATE');
    const tx = {
      all,
      get,
      run,
      query: async (sql, params = []) => ({ rows: await all(sql, params) }),
      nextOrderNumber
    };
    try {
      const result = await fn(tx);
      raw.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        raw.exec('ROLLBACK');
      } catch {
        // already rolled back
      }
      throw err;
    }
  };

  const db = {
    driver: 'sqlite',
    all,
    get,
    run,
    query: async (sql, params = []) => ({ rows: await all(sql, params) }),
    nextOrderNumber,
    transaction(fn) {
      const next = transactionQueue.then(
        () => executeTransaction(fn),
        () => executeTransaction(fn)
      );
      transactionQueue = next.catch(() => {});
      return next;
    },
    async close() {
      raw.close();
    }
  };

  return db;
}

async function initPostgres(connectionString) {
  const { Pool } = pg;

  const isLocal = /localhost|127\.0\.0\.1|\[::1\]/.test(connectionString);

  // O pg-connection-string atual trata sslmode=require como verify-full, o que
  // rejeita a cadeia de certificados do pooler do Supabase. Removemos o sslmode
  // da URI e configuramos o SSL explicitamente no Pool (o pg dá precedência ao
  // que vem na connection string sobre o objeto ssl).
  let normalizedConnectionString = connectionString;
  let sslmode = '';
  try {
    const parsedUrl = new URL(connectionString);
    sslmode = String(parsedUrl.searchParams.get('sslmode') || '').toLowerCase();
    if (parsedUrl.searchParams.has('sslmode')) {
      parsedUrl.searchParams.delete('sslmode');
      normalizedConnectionString = parsedUrl.toString();
    }
  } catch {
    // Mantém a string original se não for uma URL padrão.
  }

  const poolConfig = {
    connectionString: normalizedConnectionString,
    max: 5,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 15000,
    // Em serverless (Vercel) não queremos sockets ociosos segurando o processo.
    allowExitOnIdle: true,
    ssl: false
  };
  if (!isLocal && sslmode !== 'disable') {
    // Supabase exige SSL no pooler; a cadeia interna não é confiada pelo
    // sistema operacional da função serverless.
    poolConfig.ssl = { rejectUnauthorized: false };
  }

  const pool = new Pool(poolConfig);
  pool.on('error', (err) => {
    console.error('[db] erro em cliente ocioso do Postgres:', err.message);
  });

  await pool.query('SELECT 1');

  // Em cold starts, só executa o DDL completo se o schema ainda não existir.
  const schemaCheck = await pool.query(
    "SELECT to_regclass('public.orders') AS orders_table, to_regclass('public.order_number_seq') AS order_seq"
  );
  if (!schemaCheck.rows[0]?.orders_table || !schemaCheck.rows[0]?.order_seq) {
    await pool.query(POSTGRES_SCHEMA_SQL);
  }

  const db = makePgAdapter(pool);
  await seedInitialData(db);
  await syncOrderNumberSequence(pool);
  return db;
}

function toPgSql(sql) {
  let out = '';
  let placeholderIndex = 0;
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
      continue;
    }
    if (ch === '?' && !inSingleQuote) {
      placeholderIndex += 1;
      out += `$${placeholderIndex}`;
      continue;
    }
    out += ch;
  }
  return out;
}

function makePgAdapter(pool) {
  const makeExecutor = (client) => ({
    async all(sql, params = []) {
      const result = await client.query(toPgSql(sql), params);
      return result.rows;
    },
    async get(sql, params = []) {
      const result = await client.query(toPgSql(sql), params);
      return result.rows[0];
    },
    async run(sql, params = []) {
      const result = await client.query(toPgSql(sql), params);
      return { changes: result.rowCount || 0 };
    },
    async query(sql, params = []) {
      return client.query(toPgSql(sql), params);
    },
    async nextOrderNumber() {
      const result = await client.query("SELECT nextval('order_number_seq') AS n");
      return Number(result.rows[0].n);
    }
  });

  const executor = makeExecutor(pool);

  return {
    driver: 'postgres',
    ...executor,
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(makeExecutor(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // already rolled back
        }
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    }
  };
}

async function syncOrderNumberSequence(pool) {
  const seq = await pool.query('SELECT last_value, is_called FROM order_number_seq');
  const lastValue = Number(seq.rows[0]?.last_value || 0);
  const isCalled = Boolean(seq.rows[0]?.is_called);

  const maxRow = await pool.query('SELECT COALESCE(MAX(order_number), 0) AS max FROM orders');
  const max = Number(maxRow.rows[0]?.max || 0);
  if (max <= 0) return;

  // O próximo nextval será lastValue + 1 (se já chamada) ou lastValue (se nova).
  // Só avançamos a sequência para nunca colidir com pedidos importados/manuais.
  const nextValue = isCalled ? lastValue + 1 : lastValue;
  if (nextValue <= max) {
    await pool.query("SELECT setval('order_number_seq', $1, true)", [max]);
  }
}

async function seedInitialData(db) {
  const settingsCount = await db.get('SELECT COUNT(*) AS count FROM settings');
  if (Number(settingsCount.count) === 0) {
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      await db.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING',
        [key, JSON.stringify(value)]
      );
    }
  }

  const categoriesCount = await db.get('SELECT COUNT(*) AS count FROM categories');
  if (Number(categoriesCount.count) === 0) {
    for (const cat of SEED_CATEGORIES) {
      await db.run(
        'INSERT INTO categories (id, name, icon, sort_order) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
        [cat.id, cat.name, cat.icon, cat.sort_order]
      );
    }
  }

  const itemsCount = await db.get('SELECT COUNT(*) AS count FROM items');
  if (Number(itemsCount.count) === 0) {
    for (const item of SEED_ITEMS) {
      await db.run(
        `INSERT INTO items (
          id, category_id, name, description, ingredients, allergens,
          price_cents, prep_time_min, tags_json, quick_notes_json,
          modifiers_json, image_key, image_url, serves_label, available, featured, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`,
        [
          item.id,
          item.category_id,
          item.name,
          item.description,
          item.ingredients,
          item.allergens,
          item.price_cents,
          item.prep_time_min,
          JSON.stringify(item.tags),
          JSON.stringify(item.quick_notes),
          JSON.stringify(item.modifiers),
          item.image_key,
          item.image_url,
          item.serves_label || '',
          Boolean(item.available),
          Boolean(item.featured),
          item.sort_order
        ]
      );
    }
  }

  const tablesCount = await db.get('SELECT COUNT(*) AS count FROM tables_nfc');
  if (Number(tablesCount.count) === 0) {
    const now = new Date().toISOString();
    for (const [code, label] of SEED_TABLES) {
      await db.run(
        'INSERT INTO tables_nfc (code, label, created_at) VALUES (?, ?, ?) ON CONFLICT(code) DO NOTHING',
        [code, label, now]
      );
    }
  }
}

export async function getSettings(db) {
  const rows = await db.all('SELECT key, value FROM settings');
  const result = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    try {
      result[row.key] = JSON.parse(row.value);
    } catch {
      result[row.key] = row.value;
    }
  }
  return result;
}

export async function updateSettings(db, patch) {
  const allowed = new Set([
    'restaurant_name',
    'tagline',
    'whatsapp_number',
    'service_fee_percent',
    'order_mode',
    'is_open'
  ]);

  for (const [key, val] of Object.entries(patch || {})) {
    if (!allowed.has(key)) continue;
    let normalized = val;
    if (key === 'service_fee_percent') {
      const num = Number(val);
      normalized = Number.isFinite(num) ? Math.max(0, Math.min(30, num)) : 0;
    } else if (key === 'is_open') {
      normalized = Boolean(val);
    } else if (key === 'order_mode') {
      normalized = ['kitchen', 'whatsapp', 'both'].includes(val) ? val : 'both';
    } else {
      normalized = String(val ?? '').trim();
    }
    await db.run(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, JSON.stringify(normalized)]
    );
  }
  return getSettings(db);
}

export function hydrateItem(row) {
  if (!row) return null;
  return {
    id: row.id,
    category_id: row.category_id,
    name: row.name,
    description: row.description,
    ingredients: row.ingredients,
    allergens: row.allergens,
    price_cents: Number(row.price_cents),
    prep_time_min: Number(row.prep_time_min),
    tags: safeJsonParse(row.tags_json, []),
    quick_notes: safeJsonParse(row.quick_notes_json, []),
    modifiers: safeJsonParse(row.modifiers_json, []),
    image_key: row.image_key,
    image_url: row.image_url,
    serves_label: row.serves_label || '',
    available: Boolean(row.available),
    featured: Boolean(row.featured),
    sort_order: Number(row.sort_order)
  };
}

export function hydrateOrder(orderRow, itemRows) {
  if (!orderRow) return null;
  return {
    id: orderRow.id,
    order_number: Number(orderRow.order_number),
    table_code: orderRow.table_code,
    customer_name: orderRow.customer_name,
    general_notes: orderRow.general_notes,
    status: orderRow.status,
    bill_status: orderRow.bill_status || 'open',
    payment_method: orderRow.payment_method || '',
    split_ways: Number(orderRow.split_ways || 1),
    subtotal_cents: Number(orderRow.subtotal_cents),
    service_fee_cents: Number(orderRow.service_fee_cents),
    total_cents: Number(orderRow.total_cents),
    channel: orderRow.channel,
    created_at: toIsoString(orderRow.created_at),
    updated_at: toIsoString(orderRow.updated_at),
    closed_at: toIsoString(orderRow.closed_at),
    items: (itemRows || []).map((r) => ({
      id: Number(r.id),
      item_id: r.item_id,
      item_name: r.item_name,
      quantity: Number(r.quantity),
      unit_price_cents: Number(r.unit_price_cents),
      modifiers: safeJsonParse(r.modifiers_json, []),
      notes: r.notes,
      is_allergy: Boolean(r.is_allergy),
      line_total_cents: Number(r.line_total_cents)
    }))
  };
}

export function hydrateServiceCall(row) {
  if (!row) return null;
  return {
    ...row,
    split_ways: Number(row.split_ways || 1),
    created_at: toIsoString(row.created_at),
    resolved_at: toIsoString(row.resolved_at)
  };
}

export function hydrateFeedback(row) {
  if (!row) return null;
  return {
    ...row,
    rating: Number(row.rating),
    created_at: toIsoString(row.created_at)
  };
}

export function hydrateTable(row) {
  if (!row) return null;
  return {
    ...row,
    created_at: toIsoString(row.created_at)
  };
}

function toIsoString(value) {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function safeJsonParse(raw, fallback) {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
