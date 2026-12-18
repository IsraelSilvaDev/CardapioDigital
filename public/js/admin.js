import { api } from './api.js';
import { AVAILABLE_ART_KEYS, renderFoodVisual } from './food-art.js';
import {
  ORDER_STATUS_META,
  PAYMENT_METHOD_LABELS,
  escapeHtml,
  formatCurrency,
  formatElapsed,
  formatTime
} from './format.js';
import { renderQrSvg } from './qr-svg.js';

const state = {
  activeTab: 'orders',
  orderFilter: 'active',
  menuCategoryFilter: 'all',
  soundEnabled: true,
  settings: {},
  categories: [],
  items: [],
  tables: [],
  tablesOverview: [],
  orders: [],
  serviceCalls: [],
  metrics: null,
  draftModifiers: [],
  nfcBaseUrl: window.location.origin,
  pollTimer: null,
  pollInFlight: false,
  pollBaseline: null
};

const ADMIN_POLL_INTERVAL_MS = 3000;

const els = {
  adminRestaurantTitle: document.getElementById('adminRestaurantTitle'),
  liveDot: document.getElementById('liveDot'),
  liveLabel: document.getElementById('liveLabel'),
  soundToggleBtn: document.getElementById('soundToggleBtn'),
  serviceAlertsBar: document.getElementById('serviceAlertsBar'),
  tablesAlertCount: document.getElementById('tablesAlertCount'),
  orderStatusFilters: document.getElementById('orderStatusFilters'),
  ordersGrid: document.getElementById('ordersGrid'),
  refreshOrdersBtn: document.getElementById('refreshOrdersBtn'),
  tablesOverviewGrid: document.getElementById('tablesOverviewGrid'),
  refreshTablesBtn: document.getElementById('refreshTablesBtn'),
  menuCategoryFilters: document.getElementById('menuCategoryFilters'),
  menuAdminList: document.getElementById('menuAdminList'),
  newCategoryBtn: document.getElementById('newCategoryBtn'),
  newItemBtn: document.getElementById('newItemBtn'),
  nfcCompatBanner: document.getElementById('nfcCompatBanner'),
  nfcBaseUrlInput: document.getElementById('nfcBaseUrlInput'),
  newTableCodeInput: document.getElementById('newTableCodeInput'),
  newTableLabelInput: document.getElementById('newTableLabelInput'),
  addTableBtn: document.getElementById('addTableBtn'),
  printNfcTentsBtn: document.getElementById('printNfcTentsBtn'),
  nfcTablesGrid: document.getElementById('nfcTablesGrid'),
  metricsKpiGrid: document.getElementById('metricsKpiGrid'),
  recentFeedbackList: document.getElementById('recentFeedbackList'),
  settingsForm: document.getElementById('settingsForm'),
  itemFormModal: document.getElementById('itemFormModal'),
  itemFormTitle: document.getElementById('itemFormTitle'),
  itemForm: document.getElementById('itemForm'),
  addModifierGroupBtn: document.getElementById('addModifierGroupBtn'),
  modifierGroupsEditor: document.getElementById('modifierGroupsEditor'),
  adminToast: document.getElementById('adminToast')
};

let toastTimer = null;

async function init() {
  bindNavigation();
  bindActions();
  populateArtSelect();
  els.nfcBaseUrlInput.value = state.nfcBaseUrl;
  await refreshAllData();
  renderAll();
  startPolling();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollAdminData();
  });
  setInterval(() => {
    if (state.activeTab === 'orders') renderOrders();
  }, 30000);
}

async function fetchAdminData() {
  const [menuData, ordersData, callsData, tablesData, metricsData] = await Promise.all([
    api.getMenu(),
    api.getOrders(),
    api.getServiceCalls('pending'),
    api.getTablesOverview(),
    api.getMetrics()
  ]);
  return {
    settings: menuData.settings,
    categories: menuData.categories,
    items: menuData.items,
    tables: menuData.tables || [],
    orders: ordersData.orders || [],
    calls: callsData.calls || [],
    tablesOverview: tablesData.tables || [],
    metrics: metricsData
  };
}

function applyAdminData(data) {
  state.settings = data.settings;
  state.categories = data.categories;
  state.items = data.items;
  state.tables = data.tables;
  state.orders = data.orders;
  state.serviceCalls = data.calls;
  state.tablesOverview = data.tablesOverview;
  state.metrics = data.metrics;
}

function menuDataSignature(data) {
  return JSON.stringify({
    settings: data.settings,
    categories: data.categories,
    items: data.items,
    tables: data.tables || []
  });
}

function captureAdminBaseline(data = null) {
  const snapshot = data || {
    settings: state.settings,
    categories: state.categories,
    items: state.items,
    tables: state.tables,
    orders: state.orders,
    calls: state.serviceCalls,
    tablesOverview: state.tablesOverview,
    metrics: state.metrics
  };
  return {
    orderIds: new Set(snapshot.orders.map((order) => order.id)),
    callIds: new Set(snapshot.calls.map((call) => call.id)),
    menuSig: menuDataSignature(snapshot),
    ordersSig: JSON.stringify(snapshot.orders),
    callsSig: JSON.stringify(snapshot.calls),
    tablesSig: JSON.stringify(snapshot.tablesOverview),
    metricsSig: JSON.stringify(snapshot.metrics)
  };
}

async function refreshAllData() {
  const data = await fetchAdminData();
  applyAdminData(data);
  state.pollBaseline = captureAdminBaseline(data);
}

function bindNavigation() {
  document.querySelectorAll('.admin-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.activeTab = tab.dataset.tab;
      document.querySelectorAll('.admin-tab').forEach((t) => t.classList.toggle('active', t === tab));
      ['orders', 'tables', 'menu', 'nfc', 'metrics', 'settings'].forEach((name) => {
        document.getElementById(`tab-${name}`).hidden = name !== state.activeTab;
      });
    });
  });
}

function bindActions() {
  els.soundToggleBtn.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    els.soundToggleBtn.textContent = state.soundEnabled ? '🔔 Som: Ligado' : '🔕 Som: Desligado';
  });

  els.refreshOrdersBtn.addEventListener('click', async () => {
    await refreshAllData();
    renderAll();
    showToast('Painel atualizado');
  });

  els.refreshTablesBtn.addEventListener('click', async () => {
    await refreshTablesAndCalls();
    showToast('Mesas atualizadas');
  });

  els.newItemBtn.addEventListener('click', () => openItemModal(null));
  document.getElementById('closeItemFormBtn').addEventListener('click', () => {
    els.itemFormModal.hidden = true;
  });
  document.getElementById('cancelItemFormBtn').addEventListener('click', () => {
    els.itemFormModal.hidden = true;
  });
  els.itemForm.addEventListener('submit', handleItemSave);

  els.addModifierGroupBtn.addEventListener('click', () => {
    state.draftModifiers.push({
      id: `mod-${Date.now()}`,
      name: '',
      required: false,
      multi: false,
      options: [{ id: `opt-${Date.now()}`, label: '', price_cents: 0 }]
    });
    renderModifierGroupsEditor();
  });

  els.newCategoryBtn.addEventListener('click', handleNewCategory);

  els.nfcBaseUrlInput.addEventListener('input', (e) => {
    state.nfcBaseUrl = e.target.value.trim().replace(/\/+$/, '') || window.location.origin;
    renderNfcTables();
  });

  els.addTableBtn.addEventListener('click', handleAddTable);
  els.printNfcTentsBtn.addEventListener('click', printNfcTents);
  els.settingsForm.addEventListener('submit', handleSettingsSave);
}

function populateArtSelect() {
  const select = document.getElementById('itemArtField');
  select.innerHTML = AVAILABLE_ART_KEYS.map(
    (a) => `<option value="${escapeHtml(a.key)}">${escapeHtml(a.label)}</option>`
  ).join('');
}

async function loadMenuData() {
  const data = await api.getMenu();
  state.settings = data.settings;
  state.categories = data.categories;
  state.items = data.items;
  state.tables = data.tables || [];
}

async function loadOrders() {
  const data = await api.getOrders();
  state.orders = data.orders || [];
}

async function refreshTablesAndCalls() {
  const [callsData, tablesData, metricsData] = await Promise.all([
    api.getServiceCalls('pending'),
    api.getTablesOverview(),
    api.getMetrics()
  ]);
  state.serviceCalls = callsData.calls || [];
  state.tablesOverview = tablesData.tables || [];
  state.metrics = metricsData;
  renderServiceAlerts();
  renderTablesOverview();
  renderMetrics();
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(() => {
    if (!document.hidden) pollAdminData();
  }, ADMIN_POLL_INTERVAL_MS);
}

async function pollAdminData() {
  if (state.pollInFlight || document.hidden) return;
  state.pollInFlight = true;
  try {
    const data = await fetchAdminData();
    const previous = state.pollBaseline || captureAdminBaseline();
    const next = captureAdminBaseline(data);

    const newOrders = data.orders.filter((order) => !previous.orderIds.has(order.id));
    const newCalls = data.calls.filter((call) => !previous.callIds.has(call.id));
    const menuChanged = next.menuSig !== previous.menuSig;
    const ordersChanged = next.ordersSig !== previous.ordersSig;
    const callsChanged = next.callsSig !== previous.callsSig;
    const tablesChanged = next.tablesSig !== previous.tablesSig;
    const metricsChanged = next.metricsSig !== previous.metricsSig;

    applyAdminData(data);
    state.pollBaseline = next;
    els.liveDot.classList.remove('offline');
    els.liveLabel.textContent = 'Conectado';

    if (menuChanged) {
      els.adminRestaurantTitle.textContent = `Painel • ${state.settings.restaurant_name || 'Cardápio NFC'}`;
      renderMenuAdmin();
      renderSettingsForm();
      renderNfcSection();
    }
    if (ordersChanged) {
      renderOrders();
    }
    if (callsChanged || tablesChanged) {
      renderServiceAlerts();
      renderTablesOverview();
    }
    if (metricsChanged) {
      renderMetrics();
    }

    if (newOrders.length > 0 || newCalls.length > 0) {
      if (state.soundEnabled) playNotificationChime();
      if (newOrders.length > 0) {
        const order = newOrders[0];
        showToast(`Novo pedido #${order.order_number} (${order.table_code})`);
      }
      if (newCalls.length > 0) {
        const call = newCalls[0];
        showToast(
          call.call_type === 'bill'
            ? `💳 Mesa ${call.table_code} pediu a conta!`
            : `🔔 Mesa ${call.table_code}: ${call.reason || 'Chamando garçom'}`
        );
      }
    }
  } catch {
    // ignore transient fetch errors; o próximo ciclo tenta novamente
    els.liveDot.classList.add('offline');
    els.liveLabel.textContent = 'Reconectando...';
  } finally {
    state.pollInFlight = false;
  }
}

function renderAll() {
  els.adminRestaurantTitle.textContent = `Painel • ${state.settings.restaurant_name || 'Cardápio NFC'}`;
  renderServiceAlerts();
  renderOrders();
  renderTablesOverview();
  renderMenuAdmin();
  renderNfcSection();
  renderMetrics();
  renderSettingsForm();
}

function renderServiceAlerts() {
  const pendingCount = state.serviceCalls.length;
  els.tablesAlertCount.textContent = String(pendingCount);
  els.tablesAlertCount.hidden = pendingCount === 0;

  if (pendingCount === 0) {
    els.serviceAlertsBar.hidden = true;
    els.serviceAlertsBar.innerHTML = '';
    return;
  }

  els.serviceAlertsBar.hidden = false;
  els.serviceAlertsBar.innerHTML = state.serviceCalls
    .map((call) => {
      const isBill = call.call_type === 'bill';
      const payLabel = call.payment_method
        ? PAYMENT_METHOD_LABELS[call.payment_method] || call.payment_method
        : '';
      return `
        <div class="alert-banner ${isBill ? 'bill' : ''}">
          <div>
            <strong>${isBill ? '💳 Pedido de Conta' : '🔔 Chamado de Garçom'} — ${
              call.table_code === 'BALCAO' ? 'Balcão' : `Mesa ${escapeHtml(call.table_code)}`
            }</strong>
            <div style="font-size:0.84rem;">
              ${escapeHtml(call.reason || 'Solicitação de atendimento')}
              ${payLabel ? ` • <strong>${escapeHtml(payLabel)}</strong>` : ''}
              ${call.split_ways > 1 ? ` • Dividir em ${call.split_ways}x` : ''}
              • ${formatElapsed(call.created_at)}
            </div>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            ${
              isBill
                ? `<button type="button" class="accent-btn" data-close-table-alert="${escapeHtml(call.table_code)}:${escapeHtml(call.payment_method || '')}">Fechar Conta / Pago</button>`
                : ''
            }
            <button type="button" class="outline-btn" data-resolve-call="${escapeHtml(call.id)}">✓ Atendido</button>
          </div>
        </div>
      `;
    })
    .join('');

  els.serviceAlertsBar.querySelectorAll('[data-resolve-call]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api.resolveServiceCall(btn.dataset.resolveCall);
      await refreshTablesAndCalls();
      showToast('Chamado marcado como atendido');
    });
  });

  els.serviceAlertsBar.querySelectorAll('[data-close-table-alert]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [code, method] = btn.dataset.closeTableAlert.split(':');
      await handleCloseTableTab(code, method);
    });
  });
}

function getSlaBadge(order) {
  if (['delivered', 'cancelled'].includes(order.status)) return '';
  const elapsedMin = Math.max(0, Math.floor((Date.now() - new Date(order.created_at).getTime()) / 60000));
  if (elapsedMin >= 20) return `<span class="sla-pill late">⚠ ${elapsedMin} min (Atraso)</span>`;
  if (elapsedMin >= 10) return `<span class="sla-pill warn">⏱ ${elapsedMin} min</span>`;
  return `<span class="sla-pill">✓ ${elapsedMin} min</span>`;
}

function renderOrders() {
  const counts = {
    active: state.orders.filter((o) => ['received', 'preparing', 'ready'].includes(o.status)).length,
    received: state.orders.filter((o) => o.status === 'received').length,
    preparing: state.orders.filter((o) => o.status === 'preparing').length,
    ready: state.orders.filter((o) => o.status === 'ready').length,
    delivered: state.orders.filter((o) => o.status === 'delivered').length,
    all: state.orders.length
  };

  const filterLabels = [
    ['active', `Em andamento (${counts.active})`],
    ['received', `Recebidos (${counts.received})`],
    ['preparing', `Em preparo (${counts.preparing})`],
    ['ready', `Prontos (${counts.ready})`],
    ['delivered', `Entregues (${counts.delivered})`],
    ['all', `Todos (${counts.all})`]
  ];

  els.orderStatusFilters.innerHTML = filterLabels
    .map(
      ([key, label]) =>
        `<button type="button" class="pill-btn ${state.orderFilter === key ? 'active' : ''}" data-order-filter="${key}">${label}</button>`
    )
    .join('');

  els.orderStatusFilters.querySelectorAll('[data-order-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.orderFilter = btn.dataset.orderFilter;
      renderOrders();
    });
  });

  const visible = state.orders.filter((o) => {
    if (state.orderFilter === 'all') return true;
    if (state.orderFilter === 'active') return ['received', 'preparing', 'ready'].includes(o.status);
    return o.status === state.orderFilter;
  });

  if (visible.length === 0) {
    els.ordersGrid.innerHTML = `
      <div class="card-panel" style="grid-column: 1 / -1; text-align:center; color: var(--text-muted);">
        Nenhum pedido nesta visualização no momento.
      </div>
    `;
    return;
  }

  els.ordersGrid.innerHTML = visible
    .map((order) => {
      const meta = ORDER_STATUS_META[order.status] || { label: order.status, tone: 'muted' };
      const tableTitle = order.table_code === 'BALCAO' ? 'Balcão' : `Mesa ${order.table_code}`;

      return `
        <article class="kds-card status-${escapeHtml(order.status)}">
          <div class="kds-head">
            <div>
              <div class="kds-order-num">Pedido #${order.order_number}</div>
              <span class="kds-table-badge">${escapeHtml(tableTitle)}</span>
              ${
                order.customer_name
                  ? `<div style="font-size:0.84rem; margin-top:4px; color:var(--text-secondary);">👤 ${escapeHtml(order.customer_name)}</div>`
                  : ''
              }
            </div>
            <div class="kds-time">
              <div><strong>${escapeHtml(meta.label)}</strong></div>
              <div>${formatTime(order.created_at)} (${formatElapsed(order.created_at)})</div>
              ${getSlaBadge(order)}
            </div>
          </div>

          <div class="kds-items">
            ${order.items
              .map(
                (line) => `
              <div>
                <div class="kds-item-title">${line.quantity}x ${escapeHtml(line.item_name)}</div>
                ${
                  line.modifiers?.length
                    ? `<div class="kds-item-mods">${line.modifiers.map((m) => escapeHtml(m.label)).join(' • ')}</div>`
                    : ''
                }
                ${line.is_allergy ? `<div class="allergy-kds-box">⚠️ ALERGIA / RESTRIÇÃO ALIMENTAR</div>` : ''}
                ${line.notes ? `<div class="obs-box">📝 Obs: ${escapeHtml(line.notes)}</div>` : ''}
              </div>
            `
              )
              .join('')}
          </div>

          ${
            order.general_notes
              ? `<div class="obs-box">📋 Obs. geral: ${escapeHtml(order.general_notes)}</div>`
              : ''
          }

          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; font-weight:800; font-size:0.95rem;">
            <span>Total</span>
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <button type="button" class="outline-btn" style="padding:4px 9px; font-size:0.76rem;" data-print-order="${escapeHtml(order.id)}">🖨️ Imprimir</button>
              <span>${formatCurrency(order.total_cents)}</span>
            </div>
          </div>

          <div class="kds-actions">
            ${
              order.status === 'received'
                ? `<button type="button" class="btn-prepare" data-set-status="preparing" data-order-id="${escapeHtml(order.id)}">Iniciar Preparo</button>`
                : ''
            }
            ${
              order.status === 'preparing'
                ? `<button type="button" class="btn-ready" data-set-status="ready" data-order-id="${escapeHtml(order.id)}">Marcar Pronto</button>`
                : ''
            }
            ${
              order.status === 'ready'
                ? `<button type="button" class="btn-ready" data-set-status="delivered" data-order-id="${escapeHtml(order.id)}">Confirmar Entrega</button>`
                : ''
            }
            ${
              ['received', 'preparing'].includes(order.status)
                ? `<button type="button" class="btn-cancel" data-set-status="cancelled" data-order-id="${escapeHtml(order.id)}">Cancelar</button>`
                : ''
            }
          </div>
        </article>
      `;
    })
    .join('');

  els.ordersGrid.querySelectorAll('[data-set-status]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.updateOrderStatus(btn.dataset.orderId, btn.dataset.setStatus);
        await Promise.all([loadOrders(), refreshTablesAndCalls()]);
        renderOrders();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  els.ordersGrid.querySelectorAll('[data-print-order]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const order = state.orders.find((o) => o.id === btn.dataset.printOrder);
      if (order) printOrderTicket(order);
    });
  });
}

function renderTablesOverview() {
  if (!state.tablesOverview.length) {
    els.tablesOverviewGrid.innerHTML = `<div class="card-panel">Nenhuma mesa cadastrada.</div>`;
    return;
  }

  els.tablesOverviewGrid.innerHTML = state.tablesOverview
    .map((t) => {
      const isRequested = t.bill_status === 'requested';
      const isOccupied = t.open_orders_count > 0;
      const statusText = isRequested
        ? '💳 Conta Solicitada'
        : isOccupied
          ? `🟢 Ocupada (${t.open_orders_count} ${t.open_orders_count === 1 ? 'pedido' : 'pedidos'})`
          : '⚪ Livre';

      return `
        <article class="kds-card ${isRequested ? 'status-ready' : isOccupied ? 'status-received' : ''}">
          <div class="kds-head">
            <div>
              <div class="kds-order-num">${escapeHtml(t.label)}</div>
              <span class="kds-table-badge">${escapeHtml(t.code)}</span>
            </div>
            <div style="font-size:0.82rem; font-weight:800;">${statusText}</div>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; padding:8px 0; border-top:1px solid var(--border);">
            <span style="color:var(--text-secondary); font-size:0.86rem;">Consumo em aberto</span>
            <strong style="font-size:1.15rem;">${formatCurrency(t.total_cents)}</strong>
          </div>

          ${
            t.pending_calls?.length
              ? `<div class="obs-box">🔔 ${escapeHtml(t.pending_calls[0].reason || 'Chamado pendente')}</div>`
              : ''
          }

          <div class="kds-actions">
            <a href="/mesa/${encodeURIComponent(t.code)}" target="_blank" rel="noopener" class="outline-btn" style="justify-content:center;">Abrir Menu</a>
            ${
              isOccupied
                ? `<button type="button" class="btn-ready" data-close-table="${escapeHtml(t.code)}">Fechar Conta / Pago</button>`
                : ''
            }
          </div>
        </article>
      `;
    })
    .join('');

  els.tablesOverviewGrid.querySelectorAll('[data-close-table]').forEach((btn) => {
    btn.addEventListener('click', () => handleCloseTableTab(btn.dataset.closeTable));
  });
}

async function handleCloseTableTab(tableCode, paymentMethod = '') {
  try {
    const result = await api.closeTableTab(tableCode, paymentMethod);
    await Promise.all([loadOrders(), refreshTablesAndCalls()]);
    renderOrders();
    showToast(`Mesa ${tableCode} fechada (${formatCurrency(result.closed_total_cents)})!`);
  } catch (err) {
    showToast(err.message);
  }
}

function renderMenuAdmin() {
  const catButtons = [
    `<button type="button" class="pill-btn ${state.menuCategoryFilter === 'all' ? 'active' : ''}" data-cat-filter="all">Todas (${state.items.length})</button>`
  ];
  for (const cat of state.categories) {
    const count = state.items.filter((i) => i.category_id === cat.id).length;
    catButtons.push(
      `<button type="button" class="pill-btn ${state.menuCategoryFilter === cat.id ? 'active' : ''}" data-cat-filter="${escapeHtml(cat.id)}">${escapeHtml(cat.icon)} ${escapeHtml(cat.name)} (${count})</button>`
    );
  }
  els.menuCategoryFilters.innerHTML = catButtons.join('');
  els.menuCategoryFilters.querySelectorAll('[data-cat-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.menuCategoryFilter = btn.dataset.catFilter;
      renderMenuAdmin();
    });
  });

  const filtered =
    state.menuCategoryFilter === 'all'
      ? state.items
      : state.items.filter((i) => i.category_id === state.menuCategoryFilter);

  els.menuAdminList.innerHTML = filtered
    .map((item) => {
      const cat = state.categories.find((c) => c.id === item.category_id);
      return `
        <div class="menu-admin-row">
          <div class="menu-admin-info">
            ${renderFoodVisual(item, 'menu-admin-thumb')}
            <div>
              <strong>${escapeHtml(item.name)}</strong>
              <div style="font-size:0.82rem; color:var(--text-secondary);">
                ${escapeHtml(cat?.name || '')} • <strong>${formatCurrency(item.price_cents)}</strong> • ⏱ ${item.prep_time_min} min
                ${item.serves_label ? ` • ${escapeHtml(item.serves_label)}` : ''}
              </div>
            </div>
          </div>
          <div class="menu-admin-controls">
            <button
              type="button"
              class="toggle-avail ${item.available ? 'on' : 'off'}"
              data-toggle-item="${escapeHtml(item.id)}"
              data-next-avail="${item.available ? '0' : '1'}"
            >
              ${item.available ? '✓ Disponível' : '✕ Esgotado'}
            </button>
            <button type="button" class="outline-btn" data-edit-item="${escapeHtml(item.id)}">Editar</button>
            <button type="button" class="outline-btn" style="color:var(--danger);" data-del-item="${escapeHtml(item.id)}">Excluir</button>
          </div>
        </div>
      `;
    })
    .join('');

  els.menuAdminList.querySelectorAll('[data-toggle-item]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.dataset.nextAvail === '1';
      await api.toggleItemAvailability(btn.dataset.toggleItem, next);
      await loadMenuData();
      renderMenuAdmin();
      showToast(next ? 'Item marcado como disponível' : 'Item marcado como esgotado');
    });
  });

  els.menuAdminList.querySelectorAll('[data-edit-item]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.items.find((i) => i.id === btn.dataset.editItem);
      if (item) openItemModal(item);
    });
  });

  els.menuAdminList.querySelectorAll('[data-del-item]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Deseja excluir este item do cardápio?')) return;
      await api.deleteItem(btn.dataset.delItem);
      await loadMenuData();
      renderMenuAdmin();
      showToast('Item removido');
    });
  });
}

function openItemModal(item) {
  const catSelect = document.getElementById('itemCategoryField');
  catSelect.innerHTML = state.categories
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`)
    .join('');

  els.itemFormTitle.textContent = item ? `Editar: ${item.name}` : 'Novo Prato';
  document.getElementById('itemIdField').value = item?.id || '';
  document.getElementById('itemNameField').value = item?.name || '';
  catSelect.value = item?.category_id || state.categories[0]?.id || '';
  document.getElementById('itemPriceField').value = item ? (item.price_cents / 100).toFixed(2) : '';
  document.getElementById('itemPrepField').value = item?.prep_time_min || 15;
  document.getElementById('itemArtField').value = item?.image_key || 'burger';
  document.getElementById('itemImageUrlField').value = item?.image_url || '';
  document.getElementById('itemServesField').value = item?.serves_label || '';
  document.getElementById('itemDescField').value = item?.description || '';
  document.getElementById('itemIngredientsField').value = item?.ingredients || '';
  document.getElementById('itemAllergensField').value = item?.allergens || '';
  document.getElementById('itemTagsField').value = (item?.tags || []).join(', ');
  document.getElementById('itemQuickNotesField').value = (item?.quick_notes || []).join(', ');
  document.getElementById('itemFeaturedField').checked = Boolean(item?.featured);
  document.getElementById('itemAvailableField').checked = item ? Boolean(item.available) : true;

  state.draftModifiers = structuredClone(item?.modifiers || []);
  renderModifierGroupsEditor();
  els.itemFormModal.hidden = false;
}

function renderModifierGroupsEditor() {
  if (state.draftModifiers.length === 0) {
    els.modifierGroupsEditor.innerHTML = `<div style="font-size:0.8rem; color:var(--text-muted);">Nenhum grupo de opções (ex: Ponto da carne, Adicionais).</div>`;
    return;
  }

  els.modifierGroupsEditor.innerHTML = state.draftModifiers
    .map(
      (grp, gIdx) => `
      <div class="mod-group-editor">
        <div class="mod-group-row">
          <input type="text" class="mod-group-name" data-mod-name="${gIdx}" value="${escapeHtml(grp.name)}" placeholder="Nome do grupo (ex: Ponto da carne)" />
          <label class="mod-check">
            <input type="checkbox" data-mod-req="${gIdx}" ${grp.required ? 'checked' : ''} /> Obrigatório
          </label>
          <label class="mod-check">
            <input type="checkbox" data-mod-multi="${gIdx}" ${grp.multi ? 'checked' : ''} /> Múltipla escolha
          </label>
          <button type="button" class="outline-btn mod-del-btn" data-mod-del="${gIdx}">✕</button>
        </div>
        <div style="display:grid; gap:6px;">
          ${(grp.options || [])
            .map(
              (opt, oIdx) => `
            <div class="mod-option-row">
              <input type="text" class="mod-opt-label" data-opt-label="${gIdx}:${oIdx}" value="${escapeHtml(opt.label)}" placeholder="Opção (ex: Bacon extra)" />
              <input type="number" class="mod-opt-price" step="0.01" min="0" data-opt-price="${gIdx}:${oIdx}" value="${((opt.price_cents || 0) / 100).toFixed(2)}" placeholder="R$" />
              <button type="button" class="outline-btn mod-del-btn" data-opt-del="${gIdx}:${oIdx}">✕</button>
            </div>
          `
            )
            .join('')}
        </div>
        <button type="button" class="outline-btn mod-add-opt-btn" data-opt-add="${gIdx}">+ Opção</button>
      </div>
    `
    )
    .join('');

  els.modifierGroupsEditor.querySelectorAll('[data-mod-name]').forEach((inp) => {
    inp.addEventListener('input', () => {
      state.draftModifiers[Number(inp.dataset.modName)].name = inp.value;
    });
  });
  els.modifierGroupsEditor.querySelectorAll('[data-mod-req]').forEach((inp) => {
    inp.addEventListener('change', () => {
      state.draftModifiers[Number(inp.dataset.modReq)].required = inp.checked;
    });
  });
  els.modifierGroupsEditor.querySelectorAll('[data-mod-multi]').forEach((inp) => {
    inp.addEventListener('change', () => {
      state.draftModifiers[Number(inp.dataset.modMulti)].multi = inp.checked;
    });
  });
  els.modifierGroupsEditor.querySelectorAll('[data-mod-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.draftModifiers.splice(Number(btn.dataset.modDel), 1);
      renderModifierGroupsEditor();
    });
  });
  els.modifierGroupsEditor.querySelectorAll('[data-opt-label]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const [g, o] = inp.dataset.optLabel.split(':').map(Number);
      state.draftModifiers[g].options[o].label = inp.value;
    });
  });
  els.modifierGroupsEditor.querySelectorAll('[data-opt-price]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const [g, o] = inp.dataset.optPrice.split(':').map(Number);
      state.draftModifiers[g].options[o].price_cents = Math.round(Number(inp.value || 0) * 100);
    });
  });
  els.modifierGroupsEditor.querySelectorAll('[data-opt-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [g, o] = btn.dataset.optDel.split(':').map(Number);
      state.draftModifiers[g].options.splice(o, 1);
      renderModifierGroupsEditor();
    });
  });
  els.modifierGroupsEditor.querySelectorAll('[data-opt-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const g = Number(btn.dataset.optAdd);
      state.draftModifiers[g].options.push({
        id: `opt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        label: '',
        price_cents: 0
      });
      renderModifierGroupsEditor();
    });
  });
}

async function handleItemSave(e) {
  e.preventDefault();
  const id = document.getElementById('itemIdField').value.trim();
  const priceReais = Number(document.getElementById('itemPriceField').value);

  const normalizedModifiers = state.draftModifiers
    .map((g) => ({
      id: g.id || `mod-${Date.now()}`,
      name: String(g.name || '').trim(),
      required: Boolean(g.required),
      multi: Boolean(g.multi),
      options: (g.options || [])
        .filter((o) => String(o.label || '').trim())
        .map((o) => ({
          id: o.id || `opt-${Date.now()}`,
          label: String(o.label).trim(),
          price_cents: Math.max(0, Math.round(Number(o.price_cents || 0)))
        }))
    }))
    .filter((g) => g.name && g.options.length > 0);

  const payload = {
    name: document.getElementById('itemNameField').value.trim(),
    category_id: document.getElementById('itemCategoryField').value,
    price_cents: Math.round(priceReais * 100),
    prep_time_min: Number(document.getElementById('itemPrepField').value || 15),
    image_key: document.getElementById('itemArtField').value,
    image_url: document.getElementById('itemImageUrlField').value.trim(),
    serves_label: document.getElementById('itemServesField').value.trim(),
    description: document.getElementById('itemDescField').value.trim(),
    ingredients: document.getElementById('itemIngredientsField').value.trim(),
    allergens: document.getElementById('itemAllergensField').value.trim(),
    tags: splitCsv(document.getElementById('itemTagsField').value),
    quick_notes: splitCsv(document.getElementById('itemQuickNotesField').value),
    modifiers: normalizedModifiers,
    featured: document.getElementById('itemFeaturedField').checked,
    available: document.getElementById('itemAvailableField').checked
  };

  try {
    if (id) await api.updateItem(id, payload);
    else await api.createItem(payload);
    els.itemFormModal.hidden = true;
    await loadMenuData();
    renderMenuAdmin();
    showToast('Prato salvo no cardápio!');
  } catch (err) {
    showToast(err.message);
  }
}

async function handleNewCategory() {
  const name = prompt('Nome da nova categoria (ex: Porções, Vinhos):');
  if (!name || !name.trim()) return;
  const icon = prompt('Emoji para a categoria (opcional):', '🍽️') || '🍽️';
  try {
    await api.createCategory({ name: name.trim(), icon: icon.trim() });
    await loadMenuData();
    renderMenuAdmin();
    showToast('Categoria criada!');
  } catch (err) {
    showToast(err.message);
  }
}

function renderNfcSection() {
  const supportsWebNfc = 'NDEFReader' in window;
  if (supportsWebNfc) {
    els.nfcCompatBanner.className = 'nfc-compat-banner supported';
    els.nfcCompatBanner.innerHTML =
      '<strong>📶 Web NFC disponível neste dispositivo!</strong> Grave as tags NTAG213/215 diretamente clicando em <em>Gravar NFC</em> abaixo e encostando a tag na traseira do celular.';
  } else {
    els.nfcCompatBanner.className = 'nfc-compat-banner';
    els.nfcCompatBanner.innerHTML =
      '<strong>ℹ️ Gravação direta via navegador disponível no Chrome para Android (HTTPS).</strong> No computador ou iPhone, copie a URL para gravar no app <em>NFC Tools</em> ou imprima as plaquinhas com QR Code de backup abaixo.';
  }
  renderNfcTables();
}

function renderNfcTables() {
  const base = state.nfcBaseUrl || window.location.origin;
  const supportsWebNfc = 'NDEFReader' in window;

  els.nfcTablesGrid.innerHTML = state.tables
    .map((t) => {
      const targetUrl = `${base}/mesa/${encodeURIComponent(t.code)}`;
      const qrSvg = renderQrSvg(targetUrl, 128);
      return `
        <article class="nfc-table-card">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>${escapeHtml(t.label)}</strong>
            <span class="mini-tag" style="background:var(--bg-surface-alt); padding:2px 8px; border-radius:999px; font-size:0.75rem; font-weight:700;">${escapeHtml(t.code)}</span>
          </div>
          ${qrSvg ? `<div class="qr-preview-wrap">${qrSvg}</div>` : ''}
          <div class="nfc-url-box">${escapeHtml(targetUrl)}</div>
          <div class="nfc-card-actions">
            <button type="button" class="outline-btn" data-copy-url="${escapeHtml(targetUrl)}">Copiar URL</button>
            <a href="/mesa/${encodeURIComponent(t.code)}" target="_blank" rel="noopener" class="outline-btn">Abrir</a>
            ${
              supportsWebNfc
                ? `<button type="button" class="accent-btn" data-write-nfc="${escapeHtml(targetUrl)}">Gravar NFC</button>`
                : ''
            }
            <button type="button" class="outline-btn" style="color:var(--danger);" data-del-table="${escapeHtml(t.code)}">✕</button>
          </div>
        </article>
      `;
    })
    .join('');

  els.nfcTablesGrid.querySelectorAll('[data-copy-url]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copyUrl);
        showToast('Link da tag NFC copiado!');
      } catch {
        prompt('Copie a URL para gravar na tag NFC:', btn.dataset.copyUrl);
      }
    });
  });

  els.nfcTablesGrid.querySelectorAll('[data-write-nfc]').forEach((btn) => {
    btn.addEventListener('click', () => writeNfcTag(btn.dataset.writenfc || btn.dataset.writeNfc));
  });

  els.nfcTablesGrid.querySelectorAll('[data-del-table]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api.deleteTable(btn.dataset.delTable);
      await Promise.all([loadMenuData(), refreshTablesAndCalls()]);
      renderNfcTables();
      showToast('Mesa removida');
    });
  });
}

function printNfcTents() {
  const base = state.nfcBaseUrl || window.location.origin;
  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) {
    showToast('Permita pop-ups para imprimir as plaquinhas.');
    return;
  }
  const cards = state.tables
    .map((t) => {
      const targetUrl = `${base}/mesa/${encodeURIComponent(t.code)}`;
      const qr = renderQrSvg(targetUrl, 148);
      return `
        <div class="tent-card">
          <div class="tent-brand">${escapeHtml(state.settings.restaurant_name || 'Cardápio Digital')}</div>
          <h2>${escapeHtml(t.label)}</h2>
          <p>Encoste seu celular na tag <strong>NFC</strong> ou aponte a câmera para o QR Code abaixo:</p>
          <div class="qr-wrap">${qr}</div>
          <div class="tent-url">${escapeHtml(targetUrl)}</div>
        </div>
      `;
    })
    .join('');

  win.document.write(`<!doctype html>
    <html lang="pt-BR"><head><meta charset="utf-8"><title>Plaquinhas NFC + QR</title>
    <style>
      body { font-family: system-ui, sans-serif; margin: 20px; color: #1f1a17; }
      .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 18px; }
      .tent-card { border: 2px dashed #c84b31; border-radius: 16px; padding: 18px; text-align: center; break-inside: avoid; }
      .tent-brand { font-size: 13px; font-weight: 700; color: #c84b31; text-transform: uppercase; letter-spacing: 0.06em; }
      h2 { margin: 6px 0 8px; font-size: 22px; }
      p { margin: 0 0 12px; font-size: 13px; color: #5c534b; }
      .qr-wrap { display: inline-block; padding: 8px; border: 1px solid #e7dfd5; border-radius: 10px; }
      .tent-url { margin-top: 8px; font-size: 10px; color: #8a7f75; word-break: break-all; }
      @media print { .no-print { display: none; } }
    </style></head><body>
    <button class="no-print" onclick="window.print()" style="margin-bottom:16px; padding:8px 14px;">🖨️ Imprimir agora</button>
    <div class="grid">${cards}</div>
    </body></html>`);
  win.document.close();
}

function printOrderTicket(order) {
  const win = window.open('', '_blank', 'width=420,height=640');
  if (!win) {
    showToast('Permita pop-ups para imprimir a comanda.');
    return;
  }
  const itemsHtml = order.items
    .map(
      (it) => `
      <div style="margin-bottom:8px;">
        <div><strong>${it.quantity}x ${escapeHtml(it.item_name)}</strong></div>
        ${it.modifiers?.length ? `<div style="font-size:12px;">+ ${it.modifiers.map((m) => escapeHtml(m.label)).join(', ')}</div>` : ''}
        ${it.is_allergy ? `<div style="font-weight:bold; border:1px solid #000; padding:2px 4px; margin-top:2px;">*** ALERGIA / RESTRICAO ***</div>` : ''}
        ${it.notes ? `<div style="font-size:12px; margin-top:2px;">OBS: ${escapeHtml(it.notes)}</div>` : ''}
      </div>
    `
    )
    .join('');

  win.document.write(`<!doctype html>
    <html lang="pt-BR"><head><meta charset="utf-8"><title>Comanda #${order.order_number}</title>
    <style>
      body { font-family: monospace; width: 290px; margin: 12px auto; font-size: 13px; }
      hr { border: none; border-top: 1px dashed #000; margin: 8px 0; }
    </style></head><body>
    <div style="text-align:center;">
      <strong>${escapeHtml(state.settings.restaurant_name || 'Cozinha')}</strong><br/>
      PEDIDO #${order.order_number} — ${order.table_code === 'BALCAO' ? 'BALCÃO' : `MESA ${escapeHtml(order.table_code)}`}
    </div>
    <hr/>
    <div>Horário: ${formatTime(order.created_at)}</div>
    ${order.customer_name ? `<div>Cliente: ${escapeHtml(order.customer_name)}</div>` : ''}
    <hr/>
    ${itemsHtml}
    ${order.general_notes ? `<hr/><div><strong>OBS GERAL:</strong> ${escapeHtml(order.general_notes)}</div>` : ''}
    <hr/>
    <div><strong>TOTAL: ${formatCurrency(order.total_cents)}</strong></div>
    <script>window.onload = () => window.print();</script>
    </body></html>`);
  win.document.close();
}

function renderMetrics() {
  if (!state.metrics) return;
  const m = state.metrics;
  els.metricsKpiGrid.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Pedidos Recebidos</div>
      <div class="kpi-value">${m.total_orders}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Faturamento Fechado</div>
      <div class="kpi-value" style="color:var(--sage);">${formatCurrency(m.revenue_paid_cents)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Em Aberto nas Mesas</div>
      <div class="kpi-value" style="color:var(--accent);">${formatCurrency(m.revenue_open_cents)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Ticket Médio</div>
      <div class="kpi-value">${formatCurrency(m.avg_ticket_cents)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Avaliação Média (${m.feedback_count})</div>
      <div class="kpi-value">${m.feedback_count > 0 ? `⭐ ${m.avg_rating}` : '—'}</div>
    </div>
  `;

  if (!m.recent_feedback || m.recent_feedback.length === 0) {
    els.recentFeedbackList.innerHTML = `<div style="color:var(--text-muted); font-size:0.88rem;">Ainda não há avaliações enviadas pelos clientes.</div>`;
    return;
  }

  els.recentFeedbackList.innerHTML = m.recent_feedback
    .map(
      (f) => `
      <div class="feedback-row">
        <div>
          <strong>${'★'.repeat(f.rating)}${'☆'.repeat(5 - f.rating)}</strong>
          <span style="font-size:0.8rem; color:var(--text-muted); margin-left:6px;">Mesa ${escapeHtml(f.table_code)}</span>
          ${f.comment ? `<div style="font-size:0.88rem; margin-top:4px; overflow-wrap:anywhere;">"${escapeHtml(f.comment)}"</div>` : ''}
        </div>
        <span style="font-size:0.78rem; color:var(--text-muted);">${formatTime(f.created_at)}</span>
      </div>
    `
    )
    .join('');
}

async function writeNfcTag(url) {
  if (!('NDEFReader' in window)) {
    showToast('Web NFC não suportado neste navegador.');
    return;
  }
  try {
    const ndef = new window.NDEFReader();
    showToast('Aproxime a tag NFC do celular para gravar...');
    await ndef.write({ records: [{ recordType: 'url', data: url }] });
    showToast('Tag NFC gravada com sucesso!');
  } catch (err) {
    showToast(`Falha ao gravar NFC: ${err.message}`);
  }
}

async function handleAddTable() {
  const code = els.newTableCodeInput.value.trim();
  const label = els.newTableLabelInput.value.trim();
  if (!code) {
    showToast('Informe o código da mesa (ex: 06).');
    return;
  }
  try {
    await api.saveTable({ code, label: label || `Mesa ${code}` });
    els.newTableCodeInput.value = '';
    els.newTableLabelInput.value = '';
    await Promise.all([loadMenuData(), refreshTablesAndCalls()]);
    renderNfcTables();
    showToast('Mesa cadastrada!');
  } catch (err) {
    showToast(err.message);
  }
}

function renderSettingsForm() {
  document.getElementById('setRestaurantName').value = state.settings.restaurant_name || '';
  document.getElementById('setTagline').value = state.settings.tagline || '';
  document.getElementById('setWhatsapp').value = state.settings.whatsapp_number || '';
  document.getElementById('setServiceFee').value = state.settings.service_fee_percent ?? 10;
  document.getElementById('setOrderMode').value = state.settings.order_mode || 'both';
  document.getElementById('setIsOpen').value = String(Boolean(state.settings.is_open));
}

async function handleSettingsSave(e) {
  e.preventDefault();
  try {
    const data = await api.updateSettings({
      restaurant_name: document.getElementById('setRestaurantName').value,
      tagline: document.getElementById('setTagline').value,
      whatsapp_number: document.getElementById('setWhatsapp').value,
      service_fee_percent: Number(document.getElementById('setServiceFee').value || 0),
      order_mode: document.getElementById('setOrderMode').value,
      is_open: document.getElementById('setIsOpen').value === 'true'
    });
    state.settings = data.settings;
    els.adminRestaurantTitle.textContent = `Painel • ${state.settings.restaurant_name}`;
    showToast('Configurações salvas!');
  } catch (err) {
    showToast(err.message);
  }
}

function splitCsv(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function playNotificationChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // ignore audio restrictions before user gesture
  }
}

function showToast(message) {
  els.adminToast.textContent = message;
  els.adminToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.adminToast.hidden = true;
  }, 3200);
}

init();
