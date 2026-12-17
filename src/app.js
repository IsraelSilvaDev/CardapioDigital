import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getSettings,
  hydrateItem,
  hydrateOrder,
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

export function createApp({ dbPath = path.resolve(__dirname, '../data/cardapio.db') } = {}) {
  const db = initDatabase(dbPath);
  const sseClients = new Set();

  function broadcastEvent(eventName, payload) {
    const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      if (
        client.scope === 'table' &&
        client.tableCode &&
        eventName !== 'menu:updated' &&
        payload?.table_code !== client.tableCode
      ) {
        continue;
      }
      if (client.scope === 'order' && client.orderId && payload?.id !== client.orderId) {
        continue;
      }
      try {
        client.res.write(serialized);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  const heartbeatTimer = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.res.write(': ping\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }, 25000);
  heartbeatTimer.unref?.();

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
        await handleApi(req, res, url, pathname, method);
        return;
      }
      serveStatic(req, res, pathname);
    } catch (err) {
      const status = err.statusCode || 500;
      sendJson(res, status, { error: err.message || 'Erro interno no servidor.' });
    }
  }

  async function handleApi(req, res, url, pathname, method) {
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, timestamp: new Date().toISOString() });
    }

    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      });
      res.write('event: connected\ndata: {"ok":true}\n\n');

      const tableParam = (url.searchParams.get('table') || '').trim().toUpperCase();
      const orderParam = (url.searchParams.get('orderId') || '').trim();
      const scope = orderParam ? 'order' : tableParam ? 'table' : 'admin';

      const client = { res, scope, tableCode: tableParam, orderId: orderParam };
      sseClients.add(client);
      req.on('close', () => sseClients.delete(client));
      return;
    }

    if (method === 'GET' && pathname === '/api/menu') {
      const settings = getSettings(db);
      const categories = db
        .prepare('SELECT id, name, icon, sort_order FROM categories ORDER BY sort_order ASC, name ASC')
        .all();
      const items = db
        .prepare('SELECT * FROM items ORDER BY sort_order ASC, name ASC')
        .all()
        .map(hydrateItem);
      const tables = db
        .prepare('SELECT code, label, created_at FROM tables_nfc ORDER BY code ASC')
        .all();
      return sendJson(res, 200, { settings, categories, items, tables });
    }

    if (method === 'PUT' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      const settings = updateSettings(db, body);
      broadcastEvent('menu:updated', { type: 'settings', settings });
      return sendJson(res, 200, { settings });
    }

    if (method === 'POST' && pathname === '/api/categories') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: 'Nome da categoria é obrigatório.' });
      const id = slugify(body.id || name) || `cat-${Date.now()}`;
      const icon = String(body.icon || '🍽️').trim() || '🍽️';
      const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get().m;
      db.prepare('INSERT INTO categories (id, name, icon, sort_order) VALUES (?, ?, ?, ?)')
        .run(id, name, icon, Number(body.sort_order ?? maxOrder + 1));
      const category = db.prepare('SELECT id, name, icon, sort_order FROM categories WHERE id = ?').get(id);
      broadcastEvent('menu:updated', { type: 'category' });
      return sendJson(res, 201, { category });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/categories/')) {
      const id = pathname.slice('/api/categories/'.length);
      const count = db.prepare('SELECT COUNT(*) AS c FROM items WHERE category_id = ?').get(id).c;
      if (count > 0) {
        return sendJson(res, 409, { error: 'Remova ou mova os itens desta categoria antes de excluí-la.' });
      }
      db.prepare('DELETE FROM categories WHERE id = ?').run(id);
      broadcastEvent('menu:updated', { type: 'category' });
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && pathname === '/api/items') {
      const body = await readJsonBody(req);
      const item = validateAndNormalizeItem(db, body);
      const maxOrder = db
        .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM items WHERE category_id = ?')
        .get(item.category_id).m;

      db.prepare(`
        INSERT INTO items (
          id, category_id, name, description, ingredients, allergens,
          price_cents, prep_time_min, tags_json, quick_notes_json,
          modifiers_json, image_key, image_url, serves_label, available, featured, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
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
        item.available ? 1 : 0,
        item.featured ? 1 : 0,
        item.sort_order ?? maxOrder + 1
      );

      const saved = hydrateItem(db.prepare('SELECT * FROM items WHERE id = ?').get(item.id));
      broadcastEvent('menu:updated', { type: 'item', item: saved });
      return sendJson(res, 201, { item: saved });
    }

    if (method === 'PUT' && pathname.startsWith('/api/items/')) {
      const id = pathname.slice('/api/items/'.length);
      const existing = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Item não encontrado.' });

      const body = await readJsonBody(req);
      const item = validateAndNormalizeItem(db, { ...hydrateItem(existing), ...body, id });

      db.prepare(`
        UPDATE items SET
          category_id = ?, name = ?, description = ?, ingredients = ?, allergens = ?,
          price_cents = ?, prep_time_min = ?, tags_json = ?, quick_notes_json = ?,
          modifiers_json = ?, image_key = ?, image_url = ?, serves_label = ?, available = ?, featured = ?, sort_order = ?
        WHERE id = ?
      `).run(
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
        item.available ? 1 : 0,
        item.featured ? 1 : 0,
        item.sort_order ?? existing.sort_order,
        id
      );

      const saved = hydrateItem(db.prepare('SELECT * FROM items WHERE id = ?').get(id));
      broadcastEvent('menu:updated', { type: 'item', item: saved });
      return sendJson(res, 200, { item: saved });
    }

    if (method === 'PATCH' && /^\/api\/items\/[^/]+\/availability$/.test(pathname)) {
      const id = pathname.split('/')[3];
      const existing = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Item não encontrado.' });
      const body = await readJsonBody(req);
      const available = body.available === undefined ? (existing.available ? 0 : 1) : (body.available ? 1 : 0);
      db.prepare('UPDATE items SET available = ? WHERE id = ?').run(available, id);
      const saved = hydrateItem(db.prepare('SELECT * FROM items WHERE id = ?').get(id));
      broadcastEvent('menu:updated', { type: 'availability', item: saved });
      return sendJson(res, 200, { item: saved });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/items/')) {
      const id = pathname.slice('/api/items/'.length);
      const result = db.prepare('DELETE FROM items WHERE id = ?').run(id);
      if (result.changes === 0) return sendJson(res, 404, { error: 'Item não encontrado.' });
      broadcastEvent('menu:updated', { type: 'item_deleted', id });
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/tables') {
      const tables = db.prepare('SELECT code, label, created_at FROM tables_nfc ORDER BY code ASC').all();
      return sendJson(res, 200, { tables });
    }

    if (method === 'GET' && pathname === '/api/tables/overview') {
      const overview = buildTablesOverview(db);
      return sendJson(res, 200, { tables: overview });
    }

    if (method === 'GET' && /^\/api\/tables\/[^/]+\/tab$/.test(pathname)) {
      const code = normalizeTableCode(pathname.split('/')[3]);
      if (!code) return sendJson(res, 400, { error: 'Código da mesa inválido.' });
      const tab = getTableTab(db, code);
      return sendJson(res, 200, tab);
    }

    if (method === 'POST' && /^\/api\/tables\/[^/]+\/close-tab$/.test(pathname)) {
      const code = normalizeTableCode(pathname.split('/')[3]);
      if (!code) return sendJson(res, 400, { error: 'Código da mesa inválido.' });
      const body = await readJsonBody(req);
      const result = closeTableTab(db, code, body.payment_method);
      broadcastEvent('table:closed', { table_code: code, ...result });
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/api/tables') {
      const body = await readJsonBody(req);
      const code = normalizeTableCode(body.code);
      if (!code) return sendJson(res, 400, { error: 'Código da mesa ou ponto NFC é obrigatório.' });
      const label = String(body.label || `Mesa ${code}`).trim();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO tables_nfc (code, label, created_at) VALUES (?, ?, ?)
        ON CONFLICT(code) DO UPDATE SET label = excluded.label
      `).run(code, label, now);
      const table = db.prepare('SELECT code, label, created_at FROM tables_nfc WHERE code = ?').get(code);
      return sendJson(res, 201, { table });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/tables/')) {
      const code = normalizeTableCode(pathname.slice('/api/tables/'.length));
      db.prepare('DELETE FROM tables_nfc WHERE code = ?').run(code);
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
        const ids = idsParam.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 30);
        if (ids.length > 0) {
          conditions.push(`id IN (${ids.map(() => '?').join(',')})`);
          params.push(...ids);
        }
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const orderRows = db
        .prepare(`SELECT * FROM orders ${whereClause} ORDER BY created_at DESC LIMIT 100`)
        .all(...params);

      const getItems = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC');
      const orders = orderRows.map((row) => hydrateOrder(row, getItems.all(row.id)));
      return sendJson(res, 200, { orders });
    }

    if (method === 'GET' && pathname.startsWith('/api/orders/')) {
      const id = pathname.slice('/api/orders/'.length);
      const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      if (!row) return sendJson(res, 404, { error: 'Pedido não encontrado.' });
      const itemRows = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(id);
      return sendJson(res, 200, { order: hydrateOrder(row, itemRows) });
    }

    if (method === 'POST' && pathname === '/api/orders') {
      const body = await readJsonBody(req);
      const order = createOrder(db, body);
      broadcastEvent('order:created', order);
      return sendJson(res, 201, { order });
    }

    if (method === 'PATCH' && /^\/api\/orders\/[^/]+\/status$/.test(pathname)) {
      const id = pathname.split('/')[3];
      const body = await readJsonBody(req);
      const nextStatus = String(body.status || '').trim();
      if (!VALID_ORDER_STATUSES.has(nextStatus)) {
        return sendJson(res, 400, { error: 'Status de pedido inválido.' });
      }
      const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Pedido não encontrado.' });

      const now = new Date().toISOString();
      db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, now, id);
      const updatedRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      const itemRows = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(id);
      const order = hydrateOrder(updatedRow, itemRows);
      broadcastEvent('order:updated', order);
      return sendJson(res, 200, { order });
    }

    if (method === 'GET' && pathname === '/api/service-calls') {
      const status = (url.searchParams.get('status') || 'pending').trim();
      const rows =
        status === 'all'
          ? db.prepare('SELECT * FROM service_calls ORDER BY created_at DESC LIMIT 60').all()
          : db.prepare('SELECT * FROM service_calls WHERE status = ? ORDER BY created_at ASC').all(status);
      return sendJson(res, 200, { calls: rows });
    }

    if (method === 'POST' && pathname === '/api/service-calls') {
      const body = await readJsonBody(req);
      const call = createServiceCall(db, body);
      broadcastEvent('service_call:created', call);
      return sendJson(res, 201, { call });
    }

    if (method === 'PATCH' && /^\/api\/service-calls\/[^/]+\/resolve$/.test(pathname)) {
      const id = pathname.split('/')[3];
      const existing = db.prepare('SELECT * FROM service_calls WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Chamado não encontrado.' });
      const now = new Date().toISOString();
      db.prepare("UPDATE service_calls SET status = 'resolved', resolved_at = ? WHERE id = ?").run(now, id);
      const updated = db.prepare('SELECT * FROM service_calls WHERE id = ?').get(id);
      broadcastEvent('service_call:resolved', updated);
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
      db.prepare('INSERT INTO feedback (id, table_code, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, tableCode, rating, comment, now);
      const saved = db.prepare('SELECT * FROM feedback WHERE id = ?').get(id);
      broadcastEvent('feedback:created', saved);
      return sendJson(res, 201, { feedback: saved });
    }

    if (method === 'GET' && pathname === '/api/metrics') {
      return sendJson(res, 200, getOperationalMetrics(db));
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

  function close() {
    clearInterval(heartbeatTimer);
    for (const client of sseClients) {
      try {
        client.res.end();
      } catch {
        // ignore closed sockets
      }
    }
    sseClients.clear();
    return new Promise((resolve) => {
      server.close(() => {
        try {
          db.close();
        } catch {
          // already closed
        }
        resolve();
      });
    });
  }

  return { server, db, close };
}

function createOrder(db, body) {
  const settings = getSettings(db);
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

  const getItemStmt = db.prepare('SELECT * FROM items WHERE id = ?');
  const preparedItems = [];
  let subtotalCents = 0;

  for (const entry of requestedItems) {
    const itemId = String(entry.item_id || '').trim();
    const quantity = Number(entry.quantity);
    if (!itemId || !Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      throw httpError(400, 'Quantidade ou identificador de item inválido.');
    }

    const dbRow = getItemStmt.get(itemId);
    const dbItem = hydrateItem(dbRow);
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

  db.exec('BEGIN IMMEDIATE');
  try {
    const maxNumRow = db.prepare('SELECT COALESCE(MAX(order_number), 100) AS m FROM orders').get();
    const orderNumber = Number(maxNumRow.m) + 1;

    db.prepare(`
      INSERT INTO orders (
        id, order_number, table_code, customer_name, general_notes,
        status, subtotal_cents, service_fee_cents, total_cents,
        channel, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, ?)
    `).run(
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
    );

    const insertOrderItem = db.prepare(`
      INSERT INTO order_items (
        order_id, item_id, item_name, quantity, unit_price_cents,
        modifiers_json, notes, is_allergy, line_total_cents
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const line of preparedItems) {
      insertOrderItem.run(
        orderId,
        line.item_id,
        line.item_name,
        line.quantity,
        line.unit_price_cents,
        JSON.stringify(line.modifiers),
        line.notes,
        line.is_allergy ? 1 : 0,
        line.line_total_cents
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const orderRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const itemRows = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(orderId);
  return hydrateOrder(orderRow, itemRows);
}

function validateAndNormalizeItem(db, body) {
  const name = String(body.name || '').trim();
  const categoryId = String(body.category_id || '').trim();
  const priceCents = Math.round(Number(body.price_cents));

  if (!name) throw httpError(400, 'Nome do item é obrigatório.');
  if (!categoryId) throw httpError(400, 'Categoria é obrigatória.');
  const catExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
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

function getTableTab(db, tableCode) {
  const tableInfo = db.prepare('SELECT code, label FROM tables_nfc WHERE code = ?').get(tableCode) || {
    code: tableCode,
    label: tableCode === 'BALCAO' ? 'Balcão / Retirada' : `Mesa ${tableCode}`
  };

  const orderRows = db
    .prepare(
      `SELECT * FROM orders
       WHERE table_code = ? AND bill_status != 'paid' AND status != 'cancelled'
       ORDER BY created_at ASC`
    )
    .all(tableCode);

  const getItems = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC');
  const orders = orderRows.map((r) => hydrateOrder(r, getItems.all(r.id)));

  const subtotalCents = orders.reduce((s, o) => s + o.subtotal_cents, 0);
  const serviceFeeCents = orders.reduce((s, o) => s + o.service_fee_cents, 0);
  const totalCents = orders.reduce((s, o) => s + o.total_cents, 0);
  const billStatus = orders.some((o) => o.bill_status === 'requested')
    ? 'requested'
    : orders.length > 0
      ? 'open'
      : 'empty';

  const pendingCalls = db
    .prepare("SELECT * FROM service_calls WHERE table_code = ? AND status = 'pending' ORDER BY created_at DESC")
    .all(tableCode);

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

function buildTablesOverview(db) {
  const tables = db.prepare('SELECT code, label, created_at FROM tables_nfc ORDER BY code ASC').all();
  return tables.map((t) => {
    const tab = getTableTab(db, t.code);
    return {
      ...t,
      open_orders_count: tab.orders.length,
      bill_status: tab.bill_status,
      total_cents: tab.total_cents,
      pending_calls: tab.pending_calls
    };
  });
}

function createServiceCall(db, body) {
  const tableCode = normalizeTableCode(body.table_code) || 'BALCAO';
  const callType = ['waiter', 'bill', 'water', 'cutlery'].includes(body.call_type)
    ? body.call_type
    : 'waiter';
  const reason = String(body.reason || '').trim().slice(0, 200);
  const paymentMethod = String(body.payment_method || '').trim().slice(0, 40);
  const splitWays = Math.max(1, Math.min(20, Math.round(Number(body.split_ways || 1))));

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO service_calls (
        id, table_code, call_type, reason, payment_method, split_ways, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(id, tableCode, callType, reason, paymentMethod, splitWays, now);

    if (callType === 'bill') {
      db.prepare(`
        UPDATE orders
        SET bill_status = 'requested', payment_method = ?, split_ways = ?, updated_at = ?
        WHERE table_code = ? AND bill_status = 'open' AND status != 'cancelled'
      `).run(paymentMethod, splitWays, now, tableCode);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return db.prepare('SELECT * FROM service_calls WHERE id = ?').get(id);
}

function closeTableTab(db, tableCode, paymentMethod = '') {
  const now = new Date().toISOString();
  const method = String(paymentMethod || '').trim().slice(0, 40);

  db.exec('BEGIN IMMEDIATE');
  try {
    const openRows = db
      .prepare(
        `SELECT COUNT(*) AS c, COALESCE(SUM(total_cents), 0) AS total
         FROM orders WHERE table_code = ? AND bill_status != 'paid' AND status != 'cancelled'`
      )
      .get(tableCode);

    db.prepare(`
      UPDATE orders
      SET bill_status = 'paid',
          payment_method = CASE WHEN ? != '' THEN ? ELSE payment_method END,
          status = CASE WHEN status IN ('received', 'preparing', 'ready') THEN 'delivered' ELSE status END,
          closed_at = ?,
          updated_at = ?
      WHERE table_code = ? AND bill_status != 'paid' AND status != 'cancelled'
    `).run(method, method, now, now, tableCode);

    db.prepare(`
      UPDATE service_calls
      SET status = 'resolved', resolved_at = ?
      WHERE table_code = ? AND status = 'pending'
    `).run(now, tableCode);

    db.exec('COMMIT');
    return {
      ok: true,
      closed_orders: Number(openRows.c || 0),
      closed_total_cents: Number(openRows.total || 0),
      closed_at: now
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function getOperationalMetrics(db) {
  const orderStats = db
    .prepare(`
      SELECT
        COUNT(*) AS total_orders,
        COALESCE(SUM(CASE WHEN bill_status = 'paid' THEN total_cents ELSE 0 END), 0) AS paid_cents,
        COALESCE(SUM(CASE WHEN bill_status != 'paid' THEN total_cents ELSE 0 END), 0) AS open_cents
      FROM orders
      WHERE status != 'cancelled'
    `)
    .get();

  const feedbackStats = db
    .prepare(`
      SELECT COUNT(*) AS count, COALESCE(AVG(rating), 0) AS avg_rating
      FROM feedback
    `)
    .get();

  const recentFeedback = db
    .prepare('SELECT * FROM feedback ORDER BY created_at DESC LIMIT 20')
    .all();

  const totalOrders = Number(orderStats.total_orders || 0);
  const totalRevenue = Number(orderStats.paid_cents || 0) + Number(orderStats.open_cents || 0);

  return {
    total_orders: totalOrders,
    revenue_paid_cents: Number(orderStats.paid_cents || 0),
    revenue_open_cents: Number(orderStats.open_cents || 0),
    avg_ticket_cents: totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0,
    feedback_count: Number(feedbackStats.count || 0),
    avg_rating: Number(Number(feedbackStats.avg_rating || 0).toFixed(1)),
    recent_feedback: recentFeedback
  };
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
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

function sendJson(res, statusCode, payload) {
  const data = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(data);
}
