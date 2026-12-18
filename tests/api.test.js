import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { restoreOriginalUrl } from '../api/index.js';
import { encodeQrMatrix, renderQrSvg } from '../public/js/qr-svg.js';
import { createApp } from '../src/app.js';

describe('Cardápio Digital NFC API & Routes', () => {
  let tmpDir;
  let app;
  let baseUrl;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardapio-test-'));
    const dbPath = path.join(tmpDir, 'test.db');
    app = createApp({ dbPath });
    await new Promise((resolve) => {
      app.server.listen(0, '127.0.0.1', resolve);
    });
    const addr = app.server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves customer NFC routes and admin panel HTML', async () => {
    for (const route of ['/', '/mesa/05', '/painel']) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.match(html, /<!doctype html>/i);
    }
  });

  it('returns seeded menu with categories, items, settings and NFC tables', async () => {
    const res = await fetch(`${baseUrl}/api/menu`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.settings.restaurant_name, 'Bistrô da Praça');
    assert.ok(data.categories.length >= 5);
    assert.ok(data.items.length >= 10);
    assert.ok(data.tables.some((t) => t.code === '05'));
  });

  it('calculates order totals server-side and preserves item & general observations', async () => {
    const res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table_code: '05',
        customer_name: 'Maria',
        general_notes: 'Trazer entradas primeiro',
        include_service_fee: true,
        items: [
          {
            item_id: 'smash-artesanal', // 4290 + bacon-artesanal (750) = 5040 * 2 = 10080
            quantity: 2,
            modifier_option_ids: ['ao-ponto', 'bacon-artesanal'],
            notes: 'Sem cebola, molho à parte'
          },
          {
            item_id: 'suco-maracuja', // 1490
            quantity: 1,
            modifier_option_ids: ['natural'],
            notes: 'Sem gelo'
          }
        ]
      })
    });

    assert.equal(res.status, 201);
    const { order } = await res.json();

    assert.equal(order.table_code, '05');
    assert.equal(order.customer_name, 'Maria');
    assert.equal(order.general_notes, 'Trazer entradas primeiro');
    assert.equal(order.subtotal_cents, 11570);
    assert.equal(order.service_fee_cents, 1157);
    assert.equal(order.total_cents, 12727);
    assert.equal(order.status, 'received');
    assert.equal(order.items.length, 2);
    assert.equal(order.items[0].notes, 'Sem cebola, molho à parte');
    assert.equal(order.items[1].notes, 'Sem gelo');
  });

  it('rejects orders missing required modifiers or containing unavailable items', async () => {
    const missingModRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table_code: '02',
        items: [{ item_id: 'smash-artesanal', quantity: 1, modifier_option_ids: [] }]
      })
    });
    assert.equal(missingModRes.status, 400);

    await fetch(`${baseUrl}/api/items/pudim-fava/availability`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ available: false })
    });

    const soldOutRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table_code: '02',
        items: [{ item_id: 'pudim-fava', quantity: 1 }]
      })
    });
    assert.equal(soldOutRes.status, 409);
  });

  it('blocks new orders when establishment is paused and restores when reopened', async () => {
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_open: false })
    });

    const blockedRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table_code: '01',
        items: [{ item_id: 'soda-tangerina', quantity: 1 }]
      })
    });
    assert.equal(blockedRes.status, 409);

    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_open: true })
    });

    const okRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table_code: '01',
        items: [{ item_id: 'soda-tangerina', quantity: 1 }]
      })
    });
    assert.equal(okRes.status, 201);
  });

  it('disables legacy SSE and reflects order status transitions via polling endpoints', async () => {
    const legacyRes = await fetch(`${baseUrl}/api/events?table=03`);
    assert.equal(legacyRes.status, 410);
    const legacyPayload = await legacyRes.json();
    assert.match(legacyPayload.error, /polling/i);

    // Create order on table 03
    const createRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table_code: '03',
        items: [{ item_id: 'soda-tangerina', quantity: 1, notes: 'Pouco gelo' }]
      })
    });
    assert.equal(createRes.status, 201);
    const { order } = await createRes.json();

    const tabBefore = await (await fetch(`${baseUrl}/api/tables/03/tab`)).json();
    assert.equal(tabBefore.orders.find((o) => o.id === order.id)?.status, 'received');

    // Update order status (admin)
    const patchRes = await fetch(`${baseUrl}/api/orders/${order.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'preparing' })
    });
    assert.equal(patchRes.status, 200);
    const patchPayload = await patchRes.json();
    assert.equal(patchPayload.order.status, 'preparing');

    // Customer/admin polling sees the updated status, notes and table overview.
    const tabAfter = await (await fetch(`${baseUrl}/api/tables/03/tab`)).json();
    const updated = tabAfter.orders.find((o) => o.id === order.id);
    assert.equal(updated.status, 'preparing');
    assert.equal(updated.items[0].notes, 'Pouco gelo');

    const orderById = await (await fetch(`${baseUrl}/api/orders/${order.id}`)).json();
    assert.equal(orderById.order.status, 'preparing');

    const overview = await (await fetch(`${baseUrl}/api/tables/overview`)).json();
    assert.equal(overview.tables.find((t) => t.code === '03')?.open_orders_count, 1);
  });

  it('restores the original path and query string from Vercel API rewrites', () => {
    const routeReq = {
      url: '/api?__path=orders/abc-123/status&status=all',
      headers: { host: 'cardapio.vercel.app' }
    };
    restoreOriginalUrl(routeReq);
    assert.equal(routeReq.url, '/api/orders/abc-123/status?status=all');

    const encodedReq = {
      url: '/api?__path=tables/05/tab&foo=bar',
      headers: { host: 'localhost' }
    };
    restoreOriginalUrl(encodedReq);
    assert.equal(encodedReq.url, '/api/tables/05/tab?foo=bar');

    const untouchedReq = { url: '/api/orders?table=05', headers: {} };
    restoreOriginalUrl(untouchedReq);
    assert.equal(untouchedReq.url, '/api/orders?table=05');

    const rootApiReq = { url: '/api?__path=&x=1', headers: {} };
    restoreOriginalUrl(rootApiReq);
    assert.equal(rootApiReq.url, '/api?x=1');
  });

  it('supports creating, updating, and deleting menu items and NFC tables', async () => {
    const createItemRes = await fetch(`${baseUrl}/api/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Café Espresso Duplo',
        category_id: 'bebidas',
        price_cents: 950,
        prep_time_min: 3,
        quick_notes: ['Sem açúcar', 'Com leite separado']
      })
    });
    assert.equal(createItemRes.status, 201);
    const { item } = await createItemRes.json();
    assert.equal(item.price_cents, 950);

    const delItemRes = await fetch(`${baseUrl}/api/items/${item.id}`, { method: 'DELETE' });
    assert.equal(delItemRes.status, 200);

    const createTableRes = await fetch(`${baseUrl}/api/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'VIP-1', label: 'Mesa VIP 01' })
    });
    assert.equal(createTableRes.status, 201);

    const delTableRes = await fetch(`${baseUrl}/api/tables/VIP-1`, { method: 'DELETE' });
    assert.equal(delTableRes.status, 200);
  });

  it('supports full hospitality lifecycle: allergy flags, waiter calls, consolidated tab, bill close & feedback', async () => {
    // 1. Place two rounds of orders on Mesa 04 (including allergy flag)
    const order1Res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table_code: '04',
        items: [
          {
            item_id: 'bruschetta-pomodoro',
            quantity: 1,
            notes: 'Sem nozes / contaminação cruzada',
            is_allergy: true
          }
        ]
      })
    });
    assert.equal(order1Res.status, 201);
    const { order: o1 } = await order1Res.json();
    assert.equal(o1.items[0].is_allergy, true);

    const order2Res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table_code: '04',
        items: [{ item_id: 'soda-tangerina', quantity: 2 }]
      })
    });
    assert.equal(order2Res.status, 201);

    // 2. Check consolidated table tab
    const tabRes = await fetch(`${baseUrl}/api/tables/04/tab`);
    assert.equal(tabRes.status, 200);
    const tab = await tabRes.json();
    assert.equal(tab.orders.length, 2);
    assert.equal(tab.bill_status, 'open');
    assert.ok(tab.total_cents > 0);

    // 3. Call waiter and resolve
    const waiterRes = await fetch(`${baseUrl}/api/service-calls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table_code: '04', call_type: 'water', reason: 'Água com gelo' })
    });
    assert.equal(waiterRes.status, 201);
    const { call: waiterCall } = await waiterRes.json();

    const resolveRes = await fetch(`${baseUrl}/api/service-calls/${waiterCall.id}/resolve`, {
      method: 'PATCH'
    });
    assert.equal(resolveRes.status, 200);
    const { call: resolvedCall } = await resolveRes.json();
    assert.equal(resolvedCall.status, 'resolved');

    // 4. Request bill with payment method & split ways
    const billRes = await fetch(`${baseUrl}/api/service-calls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table_code: '04',
        call_type: 'bill',
        payment_method: 'pix',
        split_ways: 2
      })
    });
    assert.equal(billRes.status, 201);

    const tabAfterBill = await (await fetch(`${baseUrl}/api/tables/04/tab`)).json();
    assert.equal(tabAfterBill.bill_status, 'requested');

    // 5. Close table tab
    const closeRes = await fetch(`${baseUrl}/api/tables/04/close-tab`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payment_method: 'pix' })
    });
    assert.equal(closeRes.status, 200);
    const closed = await closeRes.json();
    assert.equal(closed.closed_orders, 2);

    const tabAfterClose = await (await fetch(`${baseUrl}/api/tables/04/tab`)).json();
    assert.equal(tabAfterClose.orders.length, 0);
    assert.equal(tabAfterClose.bill_status, 'empty');

    // 6. Submit feedback and check metrics
    const fbRes = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table_code: '04', rating: 5, comment: 'Excelente atendimento!' })
    });
    assert.equal(fbRes.status, 201);

    const metrics = await (await fetch(`${baseUrl}/api/metrics`)).json();
    assert.equal(metrics.total_orders, 2);
    assert.equal(metrics.feedback_count, 1);
    assert.equal(metrics.avg_rating, 5);
    assert.ok(metrics.revenue_paid_cents > 0);
  });

  it('generates valid QR Code SVG matrices for table URLs', () => {
    const shortUrl = 'http://localhost:3000/mesa/01';
    const longUrl = 'https://cardapio.bistrodapraca.com.br/mesa/BALCAO';

    const m1 = encodeQrMatrix(shortUrl);
    const m2 = encodeQrMatrix(longUrl);
    assert.equal(m1.length, m1[0].length);
    assert.ok(m1.length >= 25);
    assert.equal(m2.length, m2[0].length);
    assert.ok(m2.length >= 29);

    // Top-left finder pattern corner must be dark (1)
    assert.equal(m1[0][0], 1);
    assert.equal(m1[0][6], 1);
    assert.equal(m1[6][0], 1);

    const svg = renderQrSvg(longUrl, 128);
    assert.match(svg, /^<svg /);
    assert.match(svg, /<path d="/);
  });
});
