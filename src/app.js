import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getSettings,
  hydrateFeedback,
  hydrateItem,
  hydrateOrder,
  hydrateServiceCall,
  hydrateTable,
  initDatabase,
  updateSettings
} from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

const VALID_ORDER_STATUSES = new Set([
  'received',
  'preparing',
  'ready',
  'delivered',
  'cancelled'
]);

export function createApp({ dbPath, databaseUrl } = {}) {
  const dbPromise = initDatabase({ dbPath, databaseUrl });

  async function handleRequest(req, res) {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        throw httpError(400, 'URL inválida.');
      }
      const method = (req.method || 'GET').toUpperCase();

      if (pathname.startsWith('/api/')) {
        const db = await dbPromise;
        await handleApi(req, res, url, pathname, method, db);
        return;
      }
      serveStatic(req, res, pathname);
    } catch (err) {
      const status = err.statusCode || 500;
      if (status >= 500) {
        console.error('[app] erro interno:', err);
      }
      if (!res.headersSent) {
        sendJson(res, status, { error: err.message || 'Erro interno no servidor.' });
      } else {
        res.end();
      }
    }
  }

  async function handleApi(req, res, url, pathname, method, db) {
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        driver: db.driver,
        timestamp: new Date().toISOString()
      });
    }

    if (method === 'GET' && pathname === '/api/events') {
      return sendJson(res, 410, {
        error: 'Eventos SSE foram desativados. Use polling nos endpoints /api/orders, /api/tables/overview e /api/service-calls.'
      });
    }

    if (method === 'GET' && pathname === '/api/menu') {
      const [settings, categories, itemRows, tableRows] = await Promise.all([
        getSettings(db),
        db.all('SELECT id, name, icon, sort_order FROM categories ORDER BY sort_order ASC, name ASC'),
        db.all('SELECT * FROM items ORDER BY sort_order ASC, name ASC'),
        db.all('SELECT code, label, created_at FROM tables_nfc ORDER BY code ASC')
      ]);
      const items = itemRows.map(hydrateItem);
      const tables = tableRows.map(hydrateTable);
      return sendJson(res, 200, { settings, categories, items, tables });
    }

    if (method === 'PUT' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      const settings = await updateSettings(db, body);
      return sendJson(res, 200, { settings });
    }

    if (method === 'POST' && pathname === '/api/categories') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: 'Nome da categoria é obrigatório.' });
      const id = slugify(body.id || name) || `cat-${Date.now()}`;
      const icon = String(body.icon || '🍽️').trim() || '🍽️';
      const maxRow = await db.get('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories');
      const sortOrder = body.sort_order === undefined ? Number(maxRow.m) + 1 : Number(body.sort_order);
      await db.run('INSERT INTO categories (id, name, icon, sort_order) VALUES (?, ?, ?, ?)', [
        id,
        name,
        icon,
        sortOrder
      ]);
      const category = await db.get('SELECT id, name, icon, sort_order FROM categories WHERE id = ?', [id]);
      return sendJson(res, 201, { category });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/categories/')) {
      const id = pathname.slice('/api/categories/'.length);
      const countRow = await db.get('SELECT COUNT(*) AS c FROM items WHERE category_id = ?', [id]);
      if (Number(countRow.c) > 0) {
        return sendJson(res, 409, { error: 'Remova ou mova os itens desta categoria antes de excluí-la.' });
      }
      await db.run('DELETE FROM categories WHERE id = ?', [id]);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && pathname === '/api/items') {
      const body = await readJsonBody(req);
      const item = await validateAndNormalizeItem(db, body);
      const maxRow = await db.get('SELECT COALESCE(MAX(sort_order), 0) AS m FROM items WHERE category_id = ?', [
        item.category_id
      ]);

      await db.run(
        `INSERT INTO items (
          id, category_id, name, description, ingredients, allergens,
          price_cents, prep_time_min, tags_json, quick_notes_json,
          modifiers_json, image_key, image_url, serves_label, available, featured, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          item.serves_label,
          Boolean(item.available),
          Boolean(item.featured),
          item.sort_order ?? Number(maxRow.m) + 1
        ]
      );

      const saved = hydrateItem(await db.get('SELECT * FROM items WHERE id = ?', [item.id]));
      return sendJson(res, 201, { item: saved });
    }

    if (method === 'PUT' && pathname.startsWith('/api/items/')) {
      const id = pathname.slice('/api/items/'.length);
      const existing = await db.get('SELECT * FROM items WHERE id = ?', [id]);
      if (!existing) return sendJson(res, 404, { error: 'Item não encontrado.' });

      const body = await readJsonBody(req);
      const item = await validateAndNormalizeItem(db, { ...hydrateItem(existing), ...body, id });

      await db.run(
        `UPDATE items SET
          category_id = ?, name = ?, description = ?, ingredients = ?, allergens = ?,
          price_cents = ?, prep_time_min = ?, tags_json = ?, quick_notes_json = ?,
          modifiers_json = ?, image_key = ?, image_url = ?, serves_label = ?, available = ?, featured = ?, sort_order = ?
        WHERE id = ?`,
        [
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
          item.serves_label,
          Boolean(item.available),
          Boolean(item.featured),
          item.sort_order ?? existing.sort_order,
          id
        ]
      );

      const saved = hydrateItem(await db.get('SELECT * FROM items WHERE id = ?', [id]));
      return sendJson(res, 200, { item: saved });
    }

    if (method === 'PATCH' && /^\/api\/items\/[^/]+\/availability$/.test(pathname)) {
      const id = pathname.split('/')[3];
      const existing = await db.get('SELECT * FROM items WHERE id = ?', [id]);
      if (!existing) return sendJson(res, 404, { error: 'Item não encontrado.' });
      const body = await readJsonBody(req);
      const available =
        body.available === undefined ? !Boolean(existing.available) : Boolean(body.available);
      await db.run('UPDATE items SET available = ? WHERE id = ?', [available, id]);
      const saved = hydrateItem(await db.get('SELECT * FROM items WHERE id = ?', [id]));
      return sendJson(res, 200, { item: saved });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/items/')) {
      const id = pathname.slice('/api/items/'.length);
      const result = await db.run('DELETE FROM items WHERE id = ?', [id]);
      if (result.changes === 0) return sendJson(res, 404, { error: 'Item não encontrado.' });
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/tables') {
      const tables = (await db.all('SELECT code, label, created_at FROM tables_nfc ORDER BY code ASC')).map(
        hydrateTable
      );
      return sendJson(res, 200, { tables });
    }

    if (method === 'GET' && pathname === '/api/tables/overview') {
      const overview = await buildTablesOverview(db);
      return sendJson(res, 200, { tables: overview });
    }

    if (method === 'GET' && /^\/api\/tables\/[^/]+\/tab$/.test(pathname)) {
      const code = normalizeTableCode(pathname.split('/')[3]);
      if (!code) return sendJson(res, 400, { error: 'Código da mesa inválido.' });
      const tab = await getTableTab(db, code);
      return sendJson(res, 200, tab);
    }

    if (method === 'POST' && /^\/api\/tables\/[^/]+\/close-tab$/.test(pathname)) {
      const code = normalizeTableCode(pathname.split('/')[3]);
      if (!code) return sendJson(res, 400, { error: 'Código da mesa inválido.' });
      const body = await readJsonBody(req);
      const result = await closeTableTab(db, code, body.payment_method);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/api/tables') {
      const body = await readJsonBody(req);
      const code = normalizeTableCode(body.code);
      if (!code) return sendJson(res, 400, { error: 'Código da mesa ou ponto NFC é obrigatório.' });
      const label = String(body.label || `Mesa ${code}`).trim();
      const now = new Date().toISOString();
      await db.run(
        `INSERT INTO tables_nfc (code, label, created_at) VALUES (?, ?, ?)
         ON CONFLICT(code) DO UPDATE SET label = excluded.label`,
        [code, label, now]
      );
      const table = hydrateTable(await db.get('SELECT code, label, created_at FROM tables_nfc WHERE code = ?', [code]));
      return sendJson(res, 201, { table });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/tables/')) {
      const code = normalizeTableCode(pathname.slice('/api/tables/'.length));
      await db.run('DELETE FROM tables_nfc WHERE code = ?', [code]);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/orders') {
      const status = (url.searchParams.get('status') || '').trim();
      const table = normalizeTableCode(url.searchParams.get('table') || '');
      const idsParam = (url.searchParams.get('ids') || '').trim();

      const conditions = [];
      const params = [];
      if (status && status !== 'all') {
        conditions.push('status = ?');
        params.push(status);
      }
      if (table) {
        conditions.push('table_code = ?');
        params.push(table);
      }
      if (idsParam) {
        const ids = idsParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 30);
        if (ids.length > 0) {
          conditions.push(`id IN (${ids.map(() => '?').join(',')})`);
          params.push(...ids);
        }
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const orderRows = await db.all(
        `SELECT * FROM orders ${whereClause} ORDER BY created_at DESC LIMIT 100`,
        params
      );

      const orders = await Promise.all(
        orderRows.map(async (row) => {
          const itemRows = await db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC', [row.id]);
          return hydrateOrder(row, itemRows);
        })
      );
      return sendJson(res, 200, { orders });
    }

    if (method === 'GET' && pathname.startsWith('/api/orders/')) {
      const id = pathname.slice('/api/orders/'.length);
      const row = await db.get('SELECT * FROM orders WHERE id = ?', [id]);
      if (!row) return sendJson(res, 404, { error: 'Pedido não encontrado.' });
      const itemRows = await db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC', [id]);
      return sendJson(res, 200, { order: hydrateOrder(row, itemRows) });
    }

    if (method === 'POST' && pathname === '/api/orders') {
      const body = await readJsonBody(req);
      const order = await createOrder(db, body);
      return sendJson(res, 201, { order });
    }

    if (method === 'PATCH' && /^\/api\/orders\/[^/]+\/status$/.test(pathname)) {
      const id = pathname.split('/')[3];
      const body = await readJsonBody(req);
      const nextStatus = String(body.status || '').trim();
      if (!VALID_ORDER_STATUSES.has(nextStatus)) {
        return sendJson(res, 400, { error: 'Status de pedido inválido.' });
      }
      const existing = await db.get('SELECT * FROM orders WHERE id = ?', [id]);
      if (!existing) return sendJson(res, 404, { error: 'Pedido não encontrado.' });

      const now = new Date().toISOString();
      await db.run('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?', [nextStatus, now, id]);
      const updatedRow = await db.get('SELECT * FROM orders WHERE id = ?', [id]);
      const itemRows = await db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC', [id]);
      const order = hydrateOrder(updatedRow, itemRows);
      return sendJson(res, 200, { order });
    }

    if (method === 'GET' && pathname === '/api/service-calls') {
      const status = (url.searchParams.get('status') || 'pending').trim();
      const rows =
        status === 'all'
          ? await db.all('SELECT * FROM service_calls ORDER BY created_at DESC LIMIT 60')
          : await db.all('SELECT * FROM service_calls WHERE status = ? ORDER BY created_at ASC', [status]);
      return sendJson(res, 200, { calls: rows.map(hydrateServiceCall) });
    }

    if (method === 'POST' && pathname === '/api/service-calls') {
      const body = await readJsonBody(req);
      const call = await createServiceCall(db, body);
      return sendJson(res, 201, { call });
    }

    if (method === 'PATCH' && /^\/api\/service-calls\/[^/]+\/resolve$/.test(pathname)) {
      const id = pathname.split('/')[3];
      const existing = await db.get('SELECT * FROM service_calls WHERE id = ?', [id]);
      if (!existing) return sendJson(res, 404, { error: 'Chamado não encontrado.' });
      const now = new Date().toISOString();
      await db.run("UPDATE service_calls SET status = 'resolved', resolved_at = ? WHERE id = ?", [now, id]);
      const updated = hydrateServiceCall(await db.get('SELECT * FROM service_calls WHERE id = ?', [id]));
      return sendJson(res, 200, { call: updated });
    }

    if (method === 'POST' && pathname === '/api/feedback') {
      const body = await readJsonBody(req);
      const rating = Math.round(Number(body.rating));
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        return sendJson(res, 400, { error: 'Avaliação deve ser entre 1 e 5 estrelas.' });
      }
      const id = crypto.randomUUID();
      const tableCode = normalizeTableCode(body.table_code) || 'BALCAO';
      const comment = String(body.comment || '').trim().slice(0, 400);
      const now = new Date().toISOString();
      await db.run('INSERT INTO feedback (id, table_code, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)', [
        id,
        tableCode,
        rating,
        comment,
        now
      ]);
      const saved = hydrateFeedback(await db.get('SELECT * FROM feedback WHERE id = ?', [id]));
      return sendJson(res, 201, { feedback: saved });
    }

    if (method === 'GET' && pathname === '/api/metrics') {
      return sendJson(res, 200, await getOperationalMetrics(db));
    }

    return sendJson(res, 404, { error: 'Rota da API não encontrada.' });
  }

  function serveStatic(req, res, pathname) {
    let relativePath = pathname;
    if (relativePath === '/' || /^\/mesa\/[^/]+\/?$/.test(relativePath)) {
      relativePath = '/index.html';
    } else if (relativePath === '/painel' || relativePath === '/admin') {
      relativePath = '/admin.html';
    }

    const safeTarget = path.normalize(path.join(PUBLIC_DIR, relativePath));
    if (!safeTarget.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.stat(safeTarget, (err, stats) => {
      if (err || !stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Página não encontrada');
        return;
      }
      const ext = path.extname(safeTarget).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
      });
      fs.createReadStream(safeTarget).pipe(res);
    });
  }

  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  async function close() {
    await new Promise((resolve) => {
      server.close(() => resolve());
    });
    try {
      const db = await dbPromise;
      await db.close();
    } catch {
      // nunca inicializado ou já fechado
    }
  }

  return { server, ready: dbPromise, handleRequest, close };
}

async function createOrder(db, body) {
  const settings = await getSettings(db);
  if (!settings.is_open) {
    throw httpError(409, 'O estabelecimento está pausado para novos pedidos no momento.');
  }

  const tableCode = normalizeTableCode(body.table_code) || 'BALCAO';
  const customerName = String(body.customer_name || '').trim().slice(0, 80);
  const generalNotes = String(body.general_notes || '').trim().slice(0, 500);
  const channel = body.channel === 'whatsapp' ? 'whatsapp' : 'kitchen';
  const includeServiceFee = body.include_service_fee !== false;
  const requestedItems = Array.isArray(body.items) ? body.items : [];

  if (requestedItems.length === 0) {
    throw httpError(400, 'Adicione pelo menos um item antes de enviar o pedido.');
  }

  const preparedItems = [];
  let subtotalCents = 0;

  for (const entry of requestedItems) {
    const itemId = String(entry.item_id || '').trim();
    const quantity = Number(entry.quantity);
    if (!itemId || !Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      throw httpError(400, 'Quantidade ou identificador de item inválido.');
    }

    const dbItem = hydrateItem(await db.get('SELECT * FROM items WHERE id = ?', [itemId]));
    if (!dbItem) {
      throw httpError(404, `Item "${itemId}" não encontrado no cardápio.`);
    }
    if (!dbItem.available) {
      throw httpError(409, `O item "${dbItem.name}" está indisponível no momento.`);
    }

    const selectedModifierIds = Array.isArray(entry.modifier_option_ids)
      ? entry.modifier_option_ids.map(String)
      : [];
    const resolvedModifiers = [];
    let modifiersDeltaCents = 0;

    for (const group of dbItem.modifiers) {
      const groupOptionMap = new Map(group.options.map((opt) => [opt.id, opt]));
      const chosenForGroup = selectedModifierIds.filter((id) => groupOptionMap.has(id));

      if (group.required && chosenForGroup.length === 0) {
        throw httpError(400, `Selecione "${group.name}" para o item "${dbItem.name}".`);
      }

      const effectiveChosen = group.multi ? chosenForGroup : chosenForGroup.slice(0, 1);
      for (const optId of effectiveChosen) {
        const opt = groupOptionMap.get(optId);
        modifiersDeltaCents += Number(opt.price_cents) || 0;
        resolvedModifiers.push({
          group_id: group.id,
          group_name: group.name,
          option_id: opt.id,
          label: opt.label,
          price_cents: Number(opt.price_cents) || 0
        });
      }
    }

    const unitPriceCents = dbItem.price_cents + modifiersDeltaCents;
    const lineTotalCents = unitPriceCents * quantity;
    subtotalCents += lineTotalCents;

    preparedItems.push({
      item_id: dbItem.id,
      item_name: dbItem.name,
      quantity,
      unit_price_cents: unitPriceCents,
      modifiers: resolvedModifiers,
      notes: String(entry.notes || '').trim().slice(0, 300),
      is_allergy: Boolean(entry.is_allergy),
      line_total_cents: lineTotalCents
    });
  }

  const feePercent = includeServiceFee ? Number(settings.service_fee_percent || 0) : 0;
  const serviceFeeCents = Math.round((subtotalCents * feePercent) / 100);
  const totalCents = subtotalCents + serviceFeeCents;

  const orderId = crypto.randomUUID();
  const now = new Date().toISOString();

  return db.transaction(async (tx) => {
    const orderNumber = await tx.nextOrderNumber();

    await tx.run(
      `INSERT INTO orders (
        id, order_number, table_code, customer_name, general_notes,
        status, subtotal_cents, service_fee_cents, total_cents,
        channel, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, ?)`,
      [
        orderId,
        orderNumber,
        tableCode,
        customerName,
        generalNotes,
        subtotalCents,
        serviceFeeCents,
        totalCents,
        channel,
        now,
        now
      ]
    );

    for (const line of preparedItems) {
      await tx.run(
        `INSERT INTO order_items (
          order_id, item_id, item_name, quantity, unit_price_cents,
          modifiers_json, notes, is_allergy, line_total_cents
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          line.item_id,
          line.item_name,
          line.quantity,
          line.unit_price_cents,
          JSON.stringify(line.modifiers),
          line.notes,
          Boolean(line.is_allergy),
          line.line_total_cents
        ]
      );
    }

    const orderRow = await tx.get('SELECT * FROM orders WHERE id = ?', [orderId]);
    const itemRows = await tx.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC', [orderId]);
    return hydrateOrder(orderRow, itemRows);
  });
}

async function validateAndNormalizeItem(db, body) {
  const name = String(body.name || '').trim();
  const categoryId = String(body.category_id || '').trim();
  const priceCents = Math.round(Number(body.price_cents));

  if (!name) throw httpError(400, 'Nome do item é obrigatório.');
  if (!categoryId) throw httpError(400, 'Categoria é obrigatória.');
  const catExists = await db.get('SELECT id FROM categories WHERE id = ?', [categoryId]);
  if (!catExists) throw httpError(400, 'Categoria selecionada não existe.');
  if (!Number.isFinite(priceCents) || priceCents < 0) {
    throw httpError(400, 'Preço inválido.');
  }

  const id = String(body.id || '').trim() || `${slugify(name)}-${crypto.randomBytes(2).toString('hex')}`;
  const prepTimeMin = Math.max(1, Math.min(180, Math.round(Number(body.prep_time_min || 15))));

  return {
    id,
    category_id: categoryId,
    name: name.slice(0, 120),
    description: String(body.description || '').trim().slice(0, 600),
    ingredients: String(body.ingredients || '').trim().slice(0, 400),
    allergens: String(body.allergens || '').trim().slice(0, 200),
    price_cents: priceCents,
    prep_time_min: prepTimeMin,
    tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean) : [],
    quick_notes: Array.isArray(body.quick_notes)
      ? body.quick_notes.map((n) => String(n).trim()).filter(Boolean)
      : [],
    modifiers: Array.isArray(body.modifiers) ? body.modifiers : [],
    image_key: String(body.image_key || 'burger').trim() || 'burger',
    image_url: sanitizeImageUrl(body.image_url),
    serves_label: String(body.serves_label || '').trim().slice(0, 60),
    available: body.available === undefined ? true : Boolean(body.available),
    featured: Boolean(body.featured),
    sort_order: body.sort_order === undefined ? undefined : Number(body.sort_order)
  };
}

function sanitizeImageUrl(raw) {
  const value = String(raw || '').trim().slice(0, 500);
  if (!value) return '';
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return value;
  } catch {
    // invalid URL
  }
  return '';
}

function normalizeTableCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);
}

function slugify(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 48);
}

async function getTableTab(db, tableCode) {
  const tableRow = await db.get('SELECT code, label FROM tables_nfc WHERE code = ?', [tableCode]);
  const tableInfo = tableRow || {
    code: tableCode,
    label: tableCode === 'BALCAO' ? 'Balcão / Retirada' : `Mesa ${tableCode}`
  };

  const orderRows = await db.all(
    `SELECT * FROM orders
     WHERE table_code = ? AND bill_status != 'paid' AND status != 'cancelled'
     ORDER BY created_at ASC`,
    [tableCode]
  );

  const orders = await Promise.all(
    orderRows.map(async (row) => {
      const itemRows = await db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC', [row.id]);
      return hydrateOrder(row, itemRows);
    })
  );

  const subtotalCents = orders.reduce((s, o) => s + o.subtotal_cents, 0);
  const serviceFeeCents = orders.reduce((s, o) => s + o.service_fee_cents, 0);
  const totalCents = orders.reduce((s, o) => s + o.total_cents, 0);
  const billStatus = orders.some((o) => o.bill_status === 'requested')
    ? 'requested'
    : orders.length > 0
      ? 'open'
      : 'empty';

  const pendingCalls = (
    await db.all(
      "SELECT * FROM service_calls WHERE table_code = ? AND status = 'pending' ORDER BY created_at DESC",
      [tableCode]
    )
  ).map(hydrateServiceCall);

  return {
    table: tableInfo,
    bill_status: billStatus,
    subtotal_cents: subtotalCents,
    service_fee_cents: serviceFeeCents,
    total_cents: totalCents,
    orders,
    pending_calls: pendingCalls
  };
}

async function buildTablesOverview(db) {
  const tables = (await db.all('SELECT code, label, created_at FROM tables_nfc ORDER BY code ASC')).map(
    hydrateTable
  );
  return Promise.all(
    tables.map(async (t) => {
      const tab = await getTableTab(db, t.code);
      return {
        ...t,
        open_orders_count: tab.orders.length,
        bill_status: tab.bill_status,
        total_cents: tab.total_cents,
        pending_calls: tab.pending_calls
      };
    })
  );
}

async function createServiceCall(db, body) {
  const tableCode = normalizeTableCode(body.table_code) || 'BALCAO';
  const callType = ['waiter', 'bill', 'water', 'cutlery'].includes(body.call_type) ? body.call_type : 'waiter';
  const reason = String(body.reason || '').trim().slice(0, 200);
  const paymentMethod = String(body.payment_method || '').trim().slice(0, 40);
  const splitWays = Math.max(1, Math.min(20, Math.round(Number(body.split_ways || 1))));

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  return db.transaction(async (tx) => {
    await tx.run(
      `INSERT INTO service_calls (
        id, table_code, call_type, reason, payment_method, split_ways, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [id, tableCode, callType, reason, paymentMethod, splitWays, now]
    );

    if (callType === 'bill') {
      await tx.run(
        `UPDATE orders
         SET bill_status = 'requested', payment_method = ?, split_ways = ?, updated_at = ?
         WHERE table_code = ? AND bill_status = 'open' AND status != 'cancelled'`,
        [paymentMethod, splitWays, now, tableCode]
      );
    }

    return hydrateServiceCall(await tx.get('SELECT * FROM service_calls WHERE id = ?', [id]));
  });
}

async function closeTableTab(db, tableCode, paymentMethod = '') {
  const now = new Date().toISOString();
  const method = String(paymentMethod || '').trim().slice(0, 40);

  return db.transaction(async (tx) => {
    const openRows = await tx.get(
      `SELECT COUNT(*) AS c, COALESCE(SUM(total_cents), 0) AS total
       FROM orders WHERE table_code = ? AND bill_status != 'paid' AND status != 'cancelled'`,
      [tableCode]
    );

    await tx.run(
      `UPDATE orders
       SET bill_status = 'paid',
           payment_method = CASE WHEN ? != '' THEN ? ELSE payment_method END,
           status = CASE WHEN status IN ('received', 'preparing', 'ready') THEN 'delivered' ELSE status END,
           closed_at = ?,
           updated_at = ?
       WHERE table_code = ? AND bill_status != 'paid' AND status != 'cancelled'`,
      [method, method, now, now, tableCode]
    );

    await tx.run(
      `UPDATE service_calls
       SET status = 'resolved', resolved_at = ?
       WHERE table_code = ? AND status = 'pending'`,
      [now, tableCode]
    );

    return {
      ok: true,
      closed_orders: Number(openRows.c || 0),
      closed_total_cents: Number(openRows.total || 0),
      closed_at: now
    };
  });
}

async function getOperationalMetrics(db) {
  const [orderStats, feedbackStats, recentFeedbackRows] = await Promise.all([
    db.get(`
      SELECT
        COUNT(*) AS total_orders,
        COALESCE(SUM(CASE WHEN bill_status = 'paid' THEN total_cents ELSE 0 END), 0) AS paid_cents,
        COALESCE(SUM(CASE WHEN bill_status != 'paid' THEN total_cents ELSE 0 END), 0) AS open_cents
      FROM orders
      WHERE status != 'cancelled'
    `),
    db.get(`
      SELECT COUNT(*) AS count, COALESCE(AVG(rating), 0) AS avg_rating
      FROM feedback
    `),
    db.all('SELECT * FROM feedback ORDER BY created_at DESC LIMIT 20')
  ]);

  const totalOrders = Number(orderStats.total_orders || 0);
  const paidCents = Number(orderStats.paid_cents || 0);
  const openCents = Number(orderStats.open_cents || 0);
  const totalRevenue = paidCents + openCents;

  return {
    total_orders: totalOrders,
    revenue_paid_cents: paidCents,
    revenue_open_cents: openCents,
    avg_ticket_cents: totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0,
    feedback_count: Number(feedbackStats.count || 0),
    avg_rating: Number(Number(feedbackStats.avg_rating || 0).toFixed(1)),
    recent_feedback: recentFeedbackRows.map(hydrateFeedback)
  };
}

async function readJsonBody(req) {
  let preParsed;
  try {
    preParsed = req.body;
  } catch {
    throw httpError(400, 'JSON inválido no corpo da requisição.');
  }

  const parseRaw = (raw) => {
    if (!raw || !String(raw).trim()) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      throw httpError(400, 'JSON inválido no corpo da requisição.');
    }
  };

  if (preParsed !== undefined && preParsed !== null) {
    if (Buffer.isBuffer(preParsed)) return parseRaw(preParsed.toString('utf8'));
    if (typeof preParsed === 'string') return parseRaw(preParsed);
    if (typeof preParsed === 'object') return preParsed;
  }

  if (req.readableEnded) return {};

  return new Promise((resolve, reject) => {
    if (typeof req.on !== 'function') {
      resolve({});
      return;
    }
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(httpError(413, 'Payload excede o limite de 1MB.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(httpError(400, 'JSON inválido no corpo da requisição.'));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function sendJson(res, statusCode, payload) {
  const data = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(data);
}
