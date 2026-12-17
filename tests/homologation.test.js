import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';

describe('Homologação — Assets, Segurança, Persistência e Concorrência', () => {
  let tmpDir;
  let dbPath;
  let app;
  let baseUrl;

  async function startServer() {
    app = createApp({ dbPath });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const addr = app.server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardapio-homolog-'));
    dbPath = path.join(tmpDir, 'homolog.db');
    await startServer();
  });

  afterEach(async () => {
    if (app) await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves all HTML routes and referenced static CSS/JS assets with valid MIME types', async () => {
    const htmlRoutes = ['/', '/mesa/05', '/painel', '/admin'];
    for (const route of htmlRoutes) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      assert.match(res.headers.get('content-type') || '', /text\/html/);
    }

    const staticAssets = [
      ['/styles/tokens.css', /text\/css/],
      ['/styles/customer.css', /text\/css/],
      ['/styles/admin.css', /text\/css/],
      ['/js/customer.js', /javascript/],
      ['/js/admin.js', /javascript/],
      ['/js/api.js', /javascript/],
      ['/js/format.js', /javascript/],
      ['/js/food-art.js', /javascript/],
      ['/js/qr-svg.js', /javascript/]
    ];

    for (const [asset, mimeRegex] of staticAssets) {
      const res = await fetch(`${baseUrl}${asset}`);
      assert.equal(res.status, 200, `Expected 200 for ${asset}`);
      assert.match(res.headers.get('content-type') || '', mimeRegex);
    }
  });

  it('blocks path traversal, malformed URIs, malformed JSON, and unsafe image URLs', async () => {
    const trav1 = await fetch(`${baseUrl}/../package.json`);
    assert.ok([403, 404].includes(trav1.status));

    const trav2 = await fetch(`${baseUrl}/%2e%2e/package.json`);
    assert.ok([403, 404].includes(trav2.status));

    const badUri = await fetch(`${baseUrl}/%E0%A4%A`);
    assert.equal(badUri.status, 400);

    const badJson = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json'
    });
    assert.equal(badJson.status, 400);

    const xssItem = await fetch(`${baseUrl}/api/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Prato Teste XSS',
        category_id: 'entradas',
        price_cents: 1500,
        image_url: 'javascript:alert(1)'
      })
    });
    assert.equal(xssItem.status, 201);
    const { item } = await xssItem.json();
    assert.equal(item.image_url, '');
  });

  it('persists orders, tables, calls, and feedback across server restarts with monotonic order numbers', async () => {
    const o1 = await (
      await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          table_code: '05',
          items: [{ item_id: 'soda-tangerina', quantity: 1, notes: 'Com limão' }]
        })
      })
    ).json();
    assert.equal(o1.order.order_number, 101);

    await fetch(`${baseUrl}/api/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'DECK1', label: 'Deck Externo 01' })
    });

    await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table_code: '05', rating: 5, comment: 'Rápido!' })
    });

    // Restart server against same SQLite DB
    await app.close();
    await startServer();

    const menuAfter = await (await fetch(`${baseUrl}/api/menu`)).json();
    assert.ok(menuAfter.tables.some((t) => t.code === 'DECK1'));

    const tabAfter = await (await fetch(`${baseUrl}/api/tables/05/tab`)).json();
    assert.equal(tabAfter.orders.length, 1);
    assert.equal(tabAfter.orders[0].items[0].notes, 'Com limão');

    const o2 = await (
      await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          table_code: 'DECK1',
          items: [{ item_id: 'pudim-fava', quantity: 1 }]
        })
      })
    ).json();
    assert.equal(o2.order.order_number, 102);

    const metrics = await (await fetch(`${baseUrl}/api/metrics`)).json();
    assert.equal(metrics.total_orders, 2);
    assert.equal(metrics.feedback_count, 1);
  });

  it('delivers menu:updated SSE events to table-scoped clients and handles concurrent orders', async () => {
    const controller = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events?table=05`, { signal: controller.signal });
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const c1 = await reader.read();
    buffer += decoder.decode(c1.value, { stream: true });
    assert.match(buffer, /event: connected/);

    await fetch(`${baseUrl}/api/items/pudim-fava/availability`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ available: false })
    });

    while (!buffer.includes('event: menu:updated')) {
      const next = await reader.read();
      if (next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
    }
    assert.match(buffer, /event: menu:updated/);
    controller.abort();

    // Concurrent orders from two tables
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          table_code: '01',
          items: [{ item_id: 'soda-tangerina', quantity: 2 }]
        })
      }),
      fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          table_code: '05',
          items: [{ item_id: 'bruschetta-pomodoro', quantity: 1 }]
        })
      })
    ]);

    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    const d1 = await r1.json();
    const d2 = await r2.json();
    assert.notEqual(d1.order.order_number, d2.order.order_number);
  });
});
