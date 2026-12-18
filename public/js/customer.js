import { api } from './api.js';
import { renderFoodVisual } from './food-art.js';
import {
  ORDER_STATUS_META,
  PAYMENT_METHOD_LABELS,
  buildWhatsappMessage,
  escapeHtml,
  formatCurrency,
  formatTime
} from './format.js';

const STORAGE_CART_KEY = 'cardapio_nfc_cart_v1';
const STORAGE_ORDERS_KEY = 'cardapio_nfc_orders_v1';
const STORAGE_TABLE_KEY = 'cardapio_nfc_table_v1';
const STORAGE_NAME_KEY = 'cardapio_nfc_customer_name_v1';

const state = {
  settings: {
    restaurant_name: 'Bistrô da Praça',
    tagline: '',
    whatsapp_number: '',
    service_fee_percent: 10,
    order_mode: 'both',
    is_open: true
  },
  categories: [],
  items: [],
  tables: [],
  activeCategory: 'all',
  activeFilter: 'all',
  searchQuery: '',
  tableCode: '',
  detectedViaNfcUrl: false,
  cart: loadJson(STORAGE_CART_KEY, []),
  generalNotes: '',
  customerName: localStorage.getItem(STORAGE_NAME_KEY) || '',
  includeServiceFee: true,
  trackedOrderIds: loadJson(STORAGE_ORDERS_KEY, []),
  tableTab: {
    table: null,
    bill_status: 'empty',
    subtotal_cents: 0,
    service_fee_cents: 0,
    total_cents: 0,
    orders: [],
    pending_calls: []
  },
  splitWays: 1,
  selectedPayment: 'credit',
  feedbackRating: 5,
  feedbackComment: '',
  feedbackSent: false,
  justClosedMessage: false,
  detailDraft: null,
  waiterDraft: { type: 'waiter', reason: '' },
  pollTimer: null,
  pollInFlight: false,
  pollSnapshot: null,
  menuSignature: ''
};

const CUSTOMER_POLL_INTERVAL_MS = 5000;

const els = {
  restaurantName: document.getElementById('restaurantName'),
  restaurantTagline: document.getElementById('restaurantTagline'),
  openStatusBanner: document.getElementById('openStatusBanner'),
  tableBadgeBtn: document.getElementById('tableBadgeBtn'),
  tableBadgeLabel: document.getElementById('tableBadgeLabel'),
  myOrdersBtn: document.getElementById('myOrdersBtn'),
  myOrdersCount: document.getElementById('myOrdersCount'),
  callWaiterBtn: document.getElementById('callWaiterBtn'),
  openTabBtn: document.getElementById('openTabBtn'),
  openTabLabel: document.getElementById('openTabLabel'),
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  categoryTabs: document.getElementById('categoryTabs'),
  filterChips: document.getElementById('filterChips'),
  menuContainer: document.getElementById('menuContainer'),
  cartBarWrap: document.getElementById('cartBarWrap'),
  openCartBtn: document.getElementById('openCartBtn'),
  cartBarCount: document.getElementById('cartBarCount'),
  cartBarTotal: document.getElementById('cartBarTotal'),
  itemModal: document.getElementById('itemModal'),
  itemModalTitle: document.getElementById('itemModalTitle'),
  itemModalBody: document.getElementById('itemModalBody'),
  itemModalFooter: document.getElementById('itemModalFooter'),
  cartModal: document.getElementById('cartModal'),
  cartModalBody: document.getElementById('cartModalBody'),
  cartModalFooter: document.getElementById('cartModalFooter'),
  ordersModal: document.getElementById('ordersModal'),
  ordersModalBody: document.getElementById('ordersModalBody'),
  tableModal: document.getElementById('tableModal'),
  tableModalBody: document.getElementById('tableModalBody'),
  serviceCallModal: document.getElementById('serviceCallModal'),
  serviceCallBody: document.getElementById('serviceCallBody'),
  toast: document.getElementById('toast')
};

let toastTimer = null;

async function init() {
  detectTableFromUrl();
  bindEvents();
  await loadMenu();
  await refreshTableTab();
  startPolling();
  renderAll();
}

function detectTableFromUrl() {
  const url = new URL(window.location.href);
  const pathMatch = url.pathname.match(/^\/mesa\/([^/]+)\/?$/i);
  const queryCode = url.searchParams.get('mesa') || url.searchParams.get('table') || url.searchParams.get('m');
  const raw = pathMatch?.[1] || queryCode || '';
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (cleaned) {
    state.tableCode = cleaned;
    state.detectedViaNfcUrl = true;
    localStorage.setItem(STORAGE_TABLE_KEY, cleaned);
  } else {
    state.tableCode = localStorage.getItem(STORAGE_TABLE_KEY) || '';
  }
}

function menuDataSignature(data) {
  return JSON.stringify({
    settings: data.settings,
    categories: data.categories,
    items: data.items,
    tables: data.tables || []
  });
}

function applyMenuData(data) {
  state.settings = data.settings;
  state.categories = data.categories;
  state.items = data.items;
  state.tables = data.tables || [];
  state.menuSignature = menuDataSignature(data);
  if (!state.tableCode && state.tables.length > 0) {
    state.tableCode = state.tables[0].code;
  }
}

async function loadMenu() {
  try {
    const data = await api.getMenu();
    applyMenuData(data);
  } catch (err) {
    els.menuContainer.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function refreshMenuIfChanged() {
  try {
    const data = await api.getMenu();
    if (menuDataSignature(data) === state.menuSignature) return false;
    applyMenuData(data);
    renderAll();
    return true;
  } catch {
    return false;
  }
}

function captureTabSnapshot(tab) {
  const orders = tab?.orders || [];
  return {
    orderStatuses: new Map(orders.map((order) => [order.id, order.status])),
    pendingCallIds: new Set((tab?.pending_calls || []).map((call) => call.id)),
    hasOpenTab: orders.length > 0 || Boolean(tab?.bill_status && tab.bill_status !== 'empty')
  };
}

async function refreshTableTab() {
  const code = state.tableCode || 'BALCAO';
  try {
    const tab = await api.getTableTab(code);
    if (code !== (state.tableCode || 'BALCAO')) return;
    state.tableTab = tab;
    state.pollSnapshot = captureTabSnapshot(tab);
    renderOrdersHeaderBadge();
    if (!els.ordersModal.hidden) {
      renderOrdersModal();
    }
  } catch {
    // ignore transient fetch errors
  }
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function startPolling({ resetBaseline = false } = {}) {
  stopPolling();
  if (resetBaseline) state.pollSnapshot = null;
  state.pollTimer = setInterval(() => {
    if (!document.hidden) pollCustomerData();
  }, CUSTOMER_POLL_INTERVAL_MS);
}

async function pollCustomerData() {
  if (state.pollInFlight || document.hidden) return;
  state.pollInFlight = true;
  try {
    await refreshMenuIfChanged();

    const code = state.tableCode || 'BALCAO';
    const tab = await api.getTableTab(code);
    if (code !== (state.tableCode || 'BALCAO')) return;

    const previous = state.pollSnapshot;
    const next = captureTabSnapshot(tab);
    const closedNow = Boolean(
      previous?.hasOpenTab && tab.bill_status === 'empty' && (tab.orders || []).length === 0
    );

    if (closedNow) {
      state.justClosedMessage = true;
    }
    state.tableTab = tab;
    state.pollSnapshot = next;
    renderOrdersHeaderBadge();
    if (!els.ordersModal.hidden) {
      renderOrdersModal();
    }
    if (!previous) return;

    if (closedNow) {
      showToast('Conta encerrada! Obrigado pela visita.');
      return;
    }

    if ([...previous.pendingCallIds].some((id) => !next.pendingCallIds.has(id))) {
      showToast('Atendente a caminho da sua mesa!');
    }

    let statusToast = '';
    for (const order of tab.orders || []) {
      const previousStatus = previous.orderStatuses.get(order.id);
      if (previousStatus && previousStatus !== order.status) {
        const meta = ORDER_STATUS_META[order.status] || { label: order.status };
        statusToast = `Pedido #${order.order_number}: ${meta.label}`;
      }
    }
    if (statusToast) showToast(statusToast);
  } catch {
    // ignore transient fetch errors; o próximo ciclo tenta novamente
  } finally {
    state.pollInFlight = false;
  }
}

function bindEvents() {
  els.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim();
    els.clearSearchBtn.hidden = !state.searchQuery;
    renderMenu();
  });

  els.clearSearchBtn.addEventListener('click', () => {
    state.searchQuery = '';
    els.searchInput.value = '';
    els.clearSearchBtn.hidden = true;
    renderMenu();
  });

  els.tableBadgeBtn.addEventListener('click', openTableModal);
  els.myOrdersBtn.addEventListener('click', openOrdersModal);
  els.openTabBtn.addEventListener('click', openOrdersModal);
  els.callWaiterBtn.addEventListener('click', openServiceCallModal);
  els.openCartBtn.addEventListener('click', openCartModal);

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll('.sheet-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        backdrop.hidden = true;
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.sheet-backdrop').forEach((b) => {
        b.hidden = true;
      });
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollCustomerData();
  });
}

function renderAll() {
  renderHeader();
  renderCategories();
  renderFilterChips();
  renderMenu();
  renderCartBar();
  renderOrdersHeaderBadge();
}

function getTableDisplayLabel() {
  const matched = state.tables.find((t) => t.code === state.tableCode);
  if (matched) return matched.label;
  if (!state.tableCode) return 'Escolher Mesa';
  return state.tableCode === 'BALCAO' ? 'Balcão / Retirada' : `Mesa ${state.tableCode}`;
}

function renderHeader() {
  els.restaurantName.textContent = state.settings.restaurant_name || 'Cardápio Digital';
  els.restaurantTagline.textContent =
    state.settings.tagline || 'Pedido direto da mesa via NFC';
  document.title = `${els.restaurantName.textContent} • Cardápio NFC`;

  if (state.settings.is_open) {
    els.openStatusBanner.textContent = 'Aberto para pedidos na mesa';
    els.openStatusBanner.classList.remove('closed');
  } else {
    els.openStatusBanner.textContent = 'Pedidos temporariamente pausados';
    els.openStatusBanner.classList.add('closed');
  }

  const label = getTableDisplayLabel();
  els.tableBadgeLabel.textContent = state.detectedViaNfcUrl ? `${label} • NFC` : label;
}

function renderOrdersHeaderBadge() {
  const orders = state.tableTab.orders || [];
  const activeCount = orders.filter((o) => !['delivered', 'cancelled'].includes(o.status)).length;
  els.myOrdersCount.textContent = String(orders.length);
  els.myOrdersBtn.classList.toggle('secondary', activeCount === 0);

  if (orders.length > 0) {
    els.openTabLabel.textContent =
      state.tableTab.bill_status === 'requested'
        ? 'Conta solicitada'
        : `Comanda • ${formatCurrency(state.tableTab.total_cents)}`;
  } else {
    els.openTabLabel.textContent = 'Comanda & Conta';
  }
}

function renderCategories() {
  const buttons = [
    `<button type="button" class="cat-tab ${state.activeCategory === 'all' ? 'active' : ''}" data-cat="all">✨ Todos</button>`
  ];
  for (const cat of state.categories) {
    const active = state.activeCategory === cat.id ? 'active' : '';
    buttons.push(
      `<button type="button" class="cat-tab ${active}" data-cat="${escapeHtml(cat.id)}">${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}</button>`
    );
  }
  els.categoryTabs.innerHTML = buttons.join('');
  els.categoryTabs.querySelectorAll('.cat-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeCategory = btn.dataset.cat;
      renderCategories();
      renderMenu();
    });
  });
}

function renderFilterChips() {
  const tags = ['all', 'Mais Pedido', 'Vegetariano', 'Sem Glúten'];
  els.filterChips.innerHTML = tags
    .map((tag) => {
      const label = tag === 'all' ? 'Todos os itens' : tag;
      const active = state.activeFilter === tag ? 'active' : '';
      return `<button type="button" class="filter-chip ${active}" data-filter="${escapeHtml(tag)}">${escapeHtml(label)}</button>`;
    })
    .join('');

  els.filterChips.querySelectorAll('.filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeFilter = btn.dataset.filter;
      renderFilterChips();
      renderMenu();
    });
  });
}

function getFilteredItems() {
  const q = state.searchQuery.toLowerCase();
  return state.items.filter((item) => {
    if (state.activeCategory !== 'all' && item.category_id !== state.activeCategory) {
      return false;
    }
    if (state.activeFilter !== 'all' && !(item.tags || []).includes(state.activeFilter)) {
      return false;
    }
    if (q) {
      const haystack = `${item.name} ${item.description} ${item.ingredients}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

function renderMenu() {
  const filtered = getFilteredItems();
  if (filtered.length === 0) {
    els.menuContainer.innerHTML = `
      <div class="empty-state">
        <p><strong>Nenhum prato encontrado.</strong></p>
        <p>Tente outro termo ou limpe os filtros acima.</p>
      </div>
    `;
    return;
  }

  const parts = [];
  const showFeatured =
    state.activeCategory === 'all' && state.activeFilter === 'all' && !state.searchQuery;
  const featuredItems = filtered.filter((i) => i.featured && i.available);

  if (showFeatured && featuredItems.length > 0) {
    parts.push(`
      <section aria-label="Destaques da Casa">
        <div class="section-heading">
          <h2>🔥 Destaques da Casa</h2>
          <span class="section-count">${featuredItems.length} sugestões</span>
        </div>
        <div class="featured-rail">
          ${featuredItems
            .map(
              (item) => `
              <button type="button" class="featured-card" data-open-item="${escapeHtml(item.id)}">
                ${renderFoodVisual(item, 'featured-art')}
                <div class="featured-info">
                  <h3>${escapeHtml(item.name)}</h3>
                  <span class="prep-time">⏱ ~${item.prep_time_min} min${item.serves_label ? ` • ${escapeHtml(item.serves_label)}` : ''}</span>
                  <div class="featured-price-row">
                    <span>${formatCurrency(item.price_cents)}</span>
                    <span>+</span>
                  </div>
                </div>
              </button>
            `
            )
            .join('')}
        </div>
      </section>
    `);
  }

  const visibleCategories =
    state.activeCategory === 'all'
      ? state.categories
      : state.categories.filter((c) => c.id === state.activeCategory);

  for (const cat of visibleCategories) {
    const catItems = filtered.filter((i) => i.category_id === cat.id);
    if (catItems.length === 0) continue;

    parts.push(`
      <section aria-label="${escapeHtml(cat.name)}">
        <div class="section-heading">
          <h2>${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}</h2>
          <span class="section-count">${catItems.length} ${catItems.length === 1 ? 'item' : 'itens'}</span>
        </div>
        <div class="items-list">
          ${catItems.map(renderMenuCard).join('')}
        </div>
      </section>
    `);
  }

  els.menuContainer.innerHTML = parts.join('');

  els.menuContainer.querySelectorAll('[data-open-item]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-quick-add]')) return;
      openItemModal(card.dataset.openItem);
    });
  });

  els.menuContainer.querySelectorAll('[data-quick-add]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = state.items.find((i) => i.id === btn.dataset.quickAdd);
      if (!item || !item.available) return;
      const hasRequired = (item.modifiers || []).some((m) => m.required);
      if (hasRequired) {
        openItemModal(item.id);
        return;
      }
      addToCart({
        item,
        selectedModifiers: [],
        quantity: 1,
        notes: '',
        isAllergy: false
      });
      showToast(`${item.name} adicionado ao pedido`);
    });
  });
}

function renderMenuCard(item) {
  const tagsHtml = (item.tags || [])
    .map((t) => {
      const cls = t === 'Mais Pedido' ? 'popular' : t === 'Vegetariano' ? 'veg' : '';
      return `<span class="mini-tag ${cls}">${escapeHtml(t)}</span>`;
    })
    .join('');

  return `
    <article class="menu-card ${item.available ? '' : 'unavailable'}" data-open-item="${escapeHtml(item.id)}">
      <div class="menu-card-body">
        ${tagsHtml ? `<div class="tag-row">${tagsHtml}</div>` : ''}
        <h3 class="menu-card-title">${escapeHtml(item.name)}</h3>
        <p class="menu-card-desc">${escapeHtml(item.description)}</p>
        <div class="menu-card-footer">
          <span class="price-tag">${formatCurrency(item.price_cents)}</span>
          ${
            item.available
              ? `<span class="prep-time">⏱ ${item.prep_time_min} min${item.serves_label ? ` • ${escapeHtml(item.serves_label)}` : ''}</span>`
              : `<span class="sold-out-pill">Esgotado</span>`
          }
        </div>
      </div>
      <div class="menu-card-media">
        ${renderFoodVisual(item, 'food-art')}
        ${
          item.available
            ? `<button type="button" class="quick-add-btn" data-quick-add="${escapeHtml(item.id)}" aria-label="Adicionar ${escapeHtml(item.name)}">+</button>`
            : ''
        }
      </div>
    </article>
  `;
}

function openItemModal(itemId) {
  const item = state.items.find((i) => i.id === itemId);
  if (!item) return;

  const selectedByGroup = {};
  for (const group of item.modifiers || []) {
    if (group.required && !group.multi && group.options.length > 0) {
      selectedByGroup[group.id] = [group.options[0].id];
    } else {
      selectedByGroup[group.id] = [];
    }
  }

  state.detailDraft = {
    item,
    selectedByGroup,
    quantity: 1,
    notes: '',
    isAllergy: false
  };

  els.itemModalTitle.textContent = item.name;
  renderItemModalContent();
  els.itemModal.hidden = false;
}

function renderItemModalContent() {
  const draft = state.detailDraft;
  if (!draft) return;
  const { item } = draft;

  const tagsHtml = (item.tags || [])
    .map((t) => `<span class="mini-tag ${t === 'Mais Pedido' ? 'popular' : ''}">${escapeHtml(t)}</span>`)
    .join('');

  const modifiersHtml = (item.modifiers || [])
    .map((group) => {
      const selected = draft.selectedByGroup[group.id] || [];
      const inputType = group.multi ? 'checkbox' : 'radio';
      return `
        <div class="modifier-group">
          <div class="modifier-group-head">
            <span>${escapeHtml(group.name)}</span>
            <span class="req-badge ${group.required ? '' : 'optional'}">
              ${group.required ? 'Obrigatório' : group.multi ? 'Opcional • Vários' : 'Opcional'}
            </span>
          </div>
          ${group.options
            .map((opt) => {
              const checked = selected.includes(opt.id) ? 'checked' : '';
              return `
                <label class="modifier-option">
                  <span class="modifier-option-left">
                    <input
                      type="${inputType}"
                      name="mod_${escapeHtml(group.id)}"
                      value="${escapeHtml(opt.id)}"
                      data-group-id="${escapeHtml(group.id)}"
                      data-multi="${group.multi ? '1' : '0'}"
                      ${checked}
                    />
                    <span>${escapeHtml(opt.label)}</span>
                  </span>
                  <span class="modifier-delta">${
                    opt.price_cents > 0 ? `+ ${formatCurrency(opt.price_cents)}` : 'Incluso'
                  }</span>
                </label>
              `;
            })
            .join('')}
        </div>
      `;
    })
    .join('');

  const quickNotes = item.quick_notes || [];
  const quickNotesHtml = quickNotes.length
    ? `
      <div class="quick-notes-row">
        ${quickNotes
          .map((note) => {
            const active = draft.notes.toLowerCase().includes(note.toLowerCase()) ? 'active' : '';
            return `<button type="button" class="quick-note-chip ${active}" data-quick-note="${escapeHtml(note)}">${escapeHtml(note)}</button>`;
          })
          .join('')}
      </div>
    `
    : '';

  els.itemModalBody.innerHTML = `
    ${renderFoodVisual(item, 'detail-hero')}
    ${tagsHtml ? `<div class="tag-row">${tagsHtml}</div>` : ''}
    <h3 class="detail-title">${escapeHtml(item.name)}</h3>
    <div class="detail-price-meta">
      <span class="detail-price">${formatCurrency(item.price_cents)}</span>
      <span class="prep-time">⏱ Preparo estimado: ${item.prep_time_min} min${item.serves_label ? ` • ${escapeHtml(item.serves_label)}` : ''}</span>
    </div>
    <p class="detail-desc">${escapeHtml(item.description)}</p>
    <div class="detail-info-box">
      ${item.ingredients ? `<div><strong>Ingredientes:</strong> ${escapeHtml(item.ingredients)}</div>` : ''}
      ${item.allergens ? `<div><strong>Alergênicos:</strong> ${escapeHtml(item.allergens)}</div>` : ''}
    </div>

    ${modifiersHtml}

    <div class="obs-section">
      <div class="obs-label">
        <label for="itemNotesInput">📝 Observações para este prato</label>
        <span class="prep-time">Opcional</span>
      </div>
      ${quickNotesHtml}
      <textarea
        id="itemNotesInput"
        class="obs-textarea"
        maxlength="300"
        placeholder="Ex: sem cebola, molho à parte, bem passado, cortar ao meio..."
      >${escapeHtml(draft.notes)}</textarea>

      <label id="allergyToggleWrap" class="allergy-toggle ${draft.isAllergy ? 'active' : ''}">
        <input type="checkbox" id="itemAllergyCheck" ${draft.isAllergy ? 'checked' : ''} />
        <span>⚠️ Sinalizar alergia ou restrição alimentar para a cozinha</span>
      </label>
    </div>
  `;

  els.itemModalBody.querySelectorAll('input[data-group-id]').forEach((input) => {
    input.addEventListener('change', () => {
      const groupId = input.dataset.groupId;
      const isMulti = input.dataset.multi === '1';
      if (isMulti) {
        const current = new Set(draft.selectedByGroup[groupId] || []);
        if (input.checked) current.add(input.value);
        else current.delete(input.value);
        draft.selectedByGroup[groupId] = Array.from(current);
      } else {
        draft.selectedByGroup[groupId] = [input.value];
      }
      renderItemModalFooter();
    });
  });

  const notesInput = document.getElementById('itemNotesInput');
  notesInput.addEventListener('input', () => {
    draft.notes = notesInput.value;
    syncQuickNoteButtons();
  });

  const allergyCheck = document.getElementById('itemAllergyCheck');
  const allergyWrap = document.getElementById('allergyToggleWrap');
  allergyCheck.addEventListener('change', () => {
    draft.isAllergy = allergyCheck.checked;
    allergyWrap.classList.toggle('active', draft.isAllergy);
  });

  els.itemModalBody.querySelectorAll('[data-quick-note]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const phrase = chip.dataset.quickNote;
      const parts = draft.notes
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const existsIdx = parts.findIndex((p) => p.toLowerCase() === phrase.toLowerCase());
      if (existsIdx >= 0) {
        parts.splice(existsIdx, 1);
      } else {
        parts.push(phrase);
      }
      draft.notes = parts.join(', ');
      notesInput.value = draft.notes;
      syncQuickNoteButtons();
    });
  });

  renderItemModalFooter();
}

function syncQuickNoteButtons() {
  const draft = state.detailDraft;
  if (!draft) return;
  els.itemModalBody.querySelectorAll('[data-quick-note]').forEach((chip) => {
    const phrase = chip.dataset.quickNote.toLowerCase();
    chip.classList.toggle('active', draft.notes.toLowerCase().includes(phrase));
  });
}

function calculateDraftUnitPrice(draft) {
  let unit = draft.item.price_cents;
  for (const group of draft.item.modifiers || []) {
    const chosen = draft.selectedByGroup[group.id] || [];
    for (const opt of group.options || []) {
      if (chosen.includes(opt.id)) {
        unit += Number(opt.price_cents) || 0;
      }
    }
  }
  return unit;
}

function renderItemModalFooter() {
  const draft = state.detailDraft;
  if (!draft) return;

  const missingRequired = (draft.item.modifiers || []).some(
    (g) => g.required && (draft.selectedByGroup[g.id] || []).length === 0
  );
  const unitPrice = calculateDraftUnitPrice(draft);
  const lineTotal = unitPrice * draft.quantity;

  els.itemModalFooter.innerHTML = `
    <div class="detail-action-row">
      <div class="qty-stepper">
        <button type="button" id="draftQtyMinus" aria-label="Diminuir quantidade">−</button>
        <span>${draft.quantity}</span>
        <button type="button" id="draftQtyPlus" aria-label="Aumentar quantidade">+</button>
      </div>
      <button
        type="button"
        id="confirmAddItemBtn"
        class="primary-cta"
        ${!draft.item.available || missingRequired ? 'disabled' : ''}
      >
        ${
          !draft.item.available
            ? 'Item Esgotado'
            : missingRequired
              ? 'Escolha as opções obrigatórias'
              : `Adicionar • ${formatCurrency(lineTotal)}`
        }
      </button>
    </div>
  `;

  document.getElementById('draftQtyMinus').addEventListener('click', () => {
    if (draft.quantity > 1) {
      draft.quantity -= 1;
      renderItemModalFooter();
    }
  });

  document.getElementById('draftQtyPlus').addEventListener('click', () => {
    if (draft.quantity < 20) {
      draft.quantity += 1;
      renderItemModalFooter();
    }
  });

  document.getElementById('confirmAddItemBtn').addEventListener('click', () => {
    const selectedModifiers = [];
    for (const group of draft.item.modifiers || []) {
      const chosen = draft.selectedByGroup[group.id] || [];
      for (const opt of group.options || []) {
        if (chosen.includes(opt.id)) {
          selectedModifiers.push({
            group_id: group.id,
            group_name: group.name,
            option_id: opt.id,
            label: opt.label,
            price_cents: Number(opt.price_cents) || 0
          });
        }
      }
    }

    addToCart({
      item: draft.item,
      selectedModifiers,
      quantity: draft.quantity,
      notes: draft.notes.trim(),
      isAllergy: draft.isAllergy
    });
    closeModal('itemModal');
    showToast(`${draft.quantity}x ${draft.item.name} adicionado!`);
  });
}

function addToCart({ item, selectedModifiers, quantity, notes, isAllergy = false }) {
  const modKey = selectedModifiers
    .map((m) => m.option_id)
    .sort()
    .join('|');
  const existing = state.cart.find(
    (line) =>
      line.item_id === item.id &&
      line.mod_key === modKey &&
      Boolean(line.is_allergy) === Boolean(isAllergy) &&
      (line.notes || '').trim() === (notes || '').trim()
  );

  const unitPriceCents =
    item.price_cents + selectedModifiers.reduce((acc, m) => acc + (m.price_cents || 0), 0);

  if (existing) {
    existing.quantity += quantity;
  } else {
    state.cart.push({
      cart_id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      item_id: item.id,
      category_id: item.category_id,
      prep_time_min: item.prep_time_min || 15,
      item_name: item.name,
      unit_price_cents: unitPriceCents,
      modifiers: selectedModifiers,
      mod_key: modKey,
      quantity,
      notes: notes || '',
      is_allergy: Boolean(isAllergy)
    });
  }

  persistCart();
  renderCartBar();
}

function persistCart() {
  localStorage.setItem(STORAGE_CART_KEY, JSON.stringify(state.cart));
}

function getCartTotals() {
  const count = state.cart.reduce((sum, l) => sum + l.quantity, 0);
  const subtotalCents = state.cart.reduce((sum, l) => sum + l.unit_price_cents * l.quantity, 0);
  const feePct = state.includeServiceFee ? Number(state.settings.service_fee_percent || 0) : 0;
  const serviceFeeCents = Math.round((subtotalCents * feePct) / 100);
  const maxPrep = state.cart.reduce((m, l) => Math.max(m, Number(l.prep_time_min || 10)), 0);
  return {
    count,
    subtotalCents,
    serviceFeeCents,
    totalCents: subtotalCents + serviceFeeCents,
    maxPrep
  };
}

function getCartUpsellSuggestions() {
  const cartItemIds = new Set(state.cart.map((l) => l.item_id));
  const cartCats = new Set(state.cart.map((l) => l.category_id));
  const candidates = [];

  if (!cartCats.has('bebidas')) {
    candidates.push(
      ...state.items.filter(
        (i) => i.category_id === 'bebidas' && i.available && !cartItemIds.has(i.id) && !(i.modifiers || []).some((m) => m.required)
      )
    );
  }
  if (!cartCats.has('sobremesas')) {
    candidates.push(
      ...state.items.filter(
        (i) => i.category_id === 'sobremesas' && i.available && !cartItemIds.has(i.id) && !(i.modifiers || []).some((m) => m.required)
      )
    );
  }
  return candidates.slice(0, 2);
}

function renderCartBar() {
  const totals = getCartTotals();
  els.cartBarWrap.hidden = totals.count === 0;
  els.cartBarCount.textContent = `${totals.count} ${totals.count === 1 ? 'item' : 'itens'}`;
  els.cartBarTotal.textContent = formatCurrency(totals.totalCents);
}

function openCartModal() {
  renderCartModal();
  els.cartModal.hidden = false;
}

function renderCartModal() {
  if (state.cart.length === 0) {
    els.cartModalBody.innerHTML = `
      <div class="empty-state">
        <p><strong>Seu pedido ainda está vazio.</strong></p>
        <p>Explore o cardápio e toque em qualquer item para ver detalhes e fazer observações.</p>
      </div>
    `;
    els.cartModalFooter.innerHTML = `
      <button type="button" class="primary-cta" id="backToMenuBtn">Voltar ao cardápio</button>
    `;
    document.getElementById('backToMenuBtn').addEventListener('click', () => closeModal('cartModal'));
    return;
  }

  const totals = getCartTotals();
  const upsells = getCartUpsellSuggestions();
  const tableOptions = state.tables.some((t) => t.code === state.tableCode)
    ? state.tables
    : state.tableCode
      ? [{ code: state.tableCode, label: `Mesa ${state.tableCode}` }, ...state.tables]
      : state.tables;

  els.cartModalBody.innerHTML = `
    <div>
      ${state.cart
        .map(
          (line) => `
          <div class="cart-line" data-cart-id="${escapeHtml(line.cart_id)}">
            <div class="cart-line-top">
              <span>${line.quantity}x ${escapeHtml(line.item_name)}</span>
              <span>${formatCurrency(line.unit_price_cents * line.quantity)}</span>
            </div>
            ${
              line.modifiers.length > 0
                ? `<div class="cart-line-mods">${line.modifiers.map((m) => escapeHtml(m.label)).join(' • ')}</div>`
                : ''
            }
            ${
              line.is_allergy
                ? `<div class="allergy-badge">⚠️ Alergia / Restrição sinalizada</div>`
                : ''
            }
            <div class="cart-line-obs">
              <input
                type="text"
                data-line-notes="${escapeHtml(line.cart_id)}"
                value="${escapeHtml(line.notes)}"
                maxlength="300"
                placeholder="Adicionar observação deste item (ex: sem cebola)..."
              />
            </div>
            <div class="cart-line-actions">
              <div class="qty-stepper">
                <button type="button" data-line-minus="${escapeHtml(line.cart_id)}" aria-label="Diminuir">−</button>
                <span>${line.quantity}</span>
                <button type="button" data-line-plus="${escapeHtml(line.cart_id)}" aria-label="Aumentar">+</button>
              </div>
              <button type="button" class="text-danger-btn" data-line-remove="${escapeHtml(line.cart_id)}">Remover</button>
            </div>
          </div>
        `
        )
        .join('')}
    </div>

    ${
      upsells.length > 0
        ? `
      <div class="upsell-box">
        <h3>✨ Que tal acompanhar?</h3>
        <div class="upsell-list">
          ${upsells
            .map(
              (u) => `
            <div class="upsell-row">
              <div>
                <div style="font-weight:700; font-size:0.86rem;">${escapeHtml(u.name)}</div>
                <div class="prep-time">${formatCurrency(u.price_cents)}</div>
              </div>
              <button type="button" class="upsell-add-btn" data-upsell-id="${escapeHtml(u.id)}">+ Adicionar</button>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `
        : ''
    }

    <div class="field-grid">
      <div class="field-group">
        <label for="cartTableSelect">Mesa / Local de entrega (NFC)</label>
        <select id="cartTableSelect">
          ${tableOptions
            .map(
              (t) =>
                `<option value="${escapeHtml(t.code)}" ${t.code === state.tableCode ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
            )
            .join('')}
        </select>
      </div>

      <div class="field-group">
        <label for="cartCustomerName">Seu nome (opcional)</label>
        <input
          type="text"
          id="cartCustomerName"
          maxlength="80"
          value="${escapeHtml(state.customerName)}"
          placeholder="Ex: Ana, João..."
        />
      </div>

      <div class="field-group">
        <label for="cartGeneralNotes">📋 Observação geral do pedido (opcional)</label>
        <textarea
          id="cartGeneralNotes"
          class="obs-textarea"
          maxlength="500"
          placeholder="Ex: trazer entradas antes, talheres extras, dividir conta..."
        >${escapeHtml(state.generalNotes)}</textarea>
      </div>
    </div>

    <div class="summary-box">
      <div class="summary-row" style="color:var(--text-secondary); font-size:0.82rem;">
        <span>Previsão de preparo</span>
        <span>⏱ ~${totals.maxPrep} min</span>
      </div>
      <div class="summary-row">
        <span>Subtotal</span>
        <span>${formatCurrency(totals.subtotalCents)}</span>
      </div>
      ${
        state.settings.service_fee_percent > 0
          ? `
        <div class="summary-row">
          <label class="fee-toggle">
            <input type="checkbox" id="serviceFeeToggle" ${state.includeServiceFee ? 'checked' : ''} />
            <span>Taxa de serviço opcional (${state.settings.service_fee_percent}%)</span>
          </label>
          <span>${formatCurrency(totals.serviceFeeCents)}</span>
        </div>
      `
          : ''
      }
      <div class="summary-row total">
        <span>Total do pedido</span>
        <span>${formatCurrency(totals.totalCents)}</span>
      </div>
    </div>
  `;

  els.cartModalBody.querySelectorAll('[data-upsell-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.items.find((i) => i.id === btn.dataset.upsellId);
      if (item) {
        addToCart({ item, selectedModifiers: [], quantity: 1, notes: '', isAllergy: false });
        renderCartModal();
        showToast(`${item.name} adicionado!`);
      }
    });
  });

  els.cartModalBody.querySelectorAll('[data-line-notes]').forEach((input) => {
    input.addEventListener('input', () => {
      const target = state.cart.find((l) => l.cart_id === input.dataset.lineNotes);
      if (target) {
        target.notes = input.value;
        persistCart();
      }
    });
  });

  els.cartModalBody.querySelectorAll('[data-line-minus]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = state.cart.findIndex((l) => l.cart_id === btn.dataset.lineMinus);
      if (idx >= 0) {
        if (state.cart[idx].quantity > 1) state.cart[idx].quantity -= 1;
        else state.cart.splice(idx, 1);
        persistCart();
        renderCartBar();
        renderCartModal();
      }
    });
  });

  els.cartModalBody.querySelectorAll('[data-line-plus]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = state.cart.find((l) => l.cart_id === btn.dataset.linePlus);
      if (target && target.quantity < 20) {
        target.quantity += 1;
        persistCart();
        renderCartBar();
        renderCartModal();
      }
    });
  });

  els.cartModalBody.querySelectorAll('[data-line-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cart = state.cart.filter((l) => l.cart_id !== btn.dataset.lineRemove);
      persistCart();
      renderCartBar();
      renderCartModal();
    });
  });

  document.getElementById('cartTableSelect').addEventListener('change', async (e) => {
    state.tableCode = e.target.value;
    state.detectedViaNfcUrl = false;
    localStorage.setItem(STORAGE_TABLE_KEY, state.tableCode);
    renderHeader();
    startPolling({ resetBaseline: true });
    await refreshTableTab();
  });

  document.getElementById('cartCustomerName').addEventListener('input', (e) => {
    state.customerName = e.target.value;
    localStorage.setItem(STORAGE_NAME_KEY, state.customerName);
  });

  document.getElementById('cartGeneralNotes').addEventListener('input', (e) => {
    state.generalNotes = e.target.value;
  });

  const feeToggle = document.getElementById('serviceFeeToggle');
  if (feeToggle) {
    feeToggle.addEventListener('change', (e) => {
      state.includeServiceFee = e.target.checked;
      renderCartBar();
      renderCartModal();
    });
  }

  const showKitchenBtn = state.settings.order_mode !== 'whatsapp';
  const hasWhatsapp = Boolean((state.settings.whatsapp_number || '').replace(/\D/g, ''));
  const showWhatsappBtn =
    hasWhatsapp && (state.settings.order_mode === 'whatsapp' || state.settings.order_mode === 'both');

  els.cartModalFooter.innerHTML = `
    ${
      showKitchenBtn
        ? `<button type="button" id="submitOrderBtn" class="primary-cta" ${!state.settings.is_open ? 'disabled' : ''}>
            ${state.settings.is_open ? `Enviar Pedido • ${formatCurrency(totals.totalCents)}` : 'Estabelecimento Pausado'}
          </button>`
        : ''
    }
    ${
      showWhatsappBtn
        ? `<button type="button" id="submitWhatsappBtn" class="secondary-cta" ${!state.settings.is_open ? 'disabled' : ''}>
            Enviar pedido pelo WhatsApp
          </button>`
        : ''
    }
  `;

  const kitchenBtn = document.getElementById('submitOrderBtn');
  if (kitchenBtn) {
    kitchenBtn.addEventListener('click', () => submitOrder('kitchen'));
  }

  const waBtn = document.getElementById('submitWhatsappBtn');
  if (waBtn) {
    waBtn.addEventListener('click', () => submitOrder('whatsapp'));
  }
}

async function submitOrder(channel) {
  const payload = {
    table_code: state.tableCode || 'BALCAO',
    customer_name: state.customerName.trim(),
    general_notes: state.generalNotes.trim(),
    include_service_fee: state.includeServiceFee,
    channel,
    items: state.cart.map((line) => ({
      item_id: line.item_id,
      quantity: line.quantity,
      modifier_option_ids: line.modifiers.map((m) => m.option_id),
      notes: line.notes.trim(),
      is_allergy: Boolean(line.is_allergy)
    }))
  };

  try {
    const { order } = await api.createOrder(payload);
    state.cart = [];
    state.generalNotes = '';
    state.justClosedMessage = false;
    persistCart();
    state.trackedOrderIds = [order.id, ...state.trackedOrderIds.filter((id) => id !== order.id)].slice(0, 15);
    localStorage.setItem(STORAGE_ORDERS_KEY, JSON.stringify(state.trackedOrderIds));

    await refreshTableTab();
    renderCartBar();
    closeModal('cartModal');

    if (channel === 'whatsapp') {
      const digits = (state.settings.whatsapp_number || '').replace(/\D/g, '');
      const text = encodeURIComponent(buildWhatsappMessage(order, state.settings.restaurant_name));
      window.open(`https://wa.me/${digits}?text=${text}`, '_blank', 'noopener');
    }

    openOrdersModal();
    showToast(`Pedido #${order.order_number} enviado para a cozinha!`);
  } catch (err) {
    showToast(err.message);
  }
}

function openServiceCallModal() {
  const presets = [
    { type: 'waiter', icon: '🙋', label: 'Falar com garçom' },
    { type: 'water', icon: '🧊', label: 'Água / Gelo' },
    { type: 'cutlery', icon: '🍴', label: 'Talheres / Guardanapos' },
    { type: 'waiter', icon: '❓', label: 'Dúvida no cardápio' }
  ];

  let chosenLabel = presets[0].label;
  let chosenType = presets[0].type;

  const renderBody = () => {
    const pendingWaiter = (state.tableTab.pending_calls || []).filter((c) => c.call_type !== 'bill');
    els.serviceCallBody.innerHTML = `
      <p style="margin-top:0; color:var(--text-secondary); font-size:0.9rem;">
        Local identificado: <strong>${escapeHtml(getTableDisplayLabel())}</strong>
      </p>
      ${
        pendingWaiter.length > 0
          ? `<div class="note-callout" style="margin-bottom:12px;">🔔 Você já tem um chamado em aberto (${escapeHtml(pendingWaiter[0].reason || 'Garçom')}). Nossa equipe foi avisada!</div>`
          : ''
      }
      <div class="waiter-options-grid">
        ${presets
          .map(
            (p, idx) => `
          <button type="button" class="waiter-option-btn ${chosenLabel === p.label ? 'active' : ''}" data-waiter-idx="${idx}">
            <span style="font-size:1.25rem;">${p.icon}</span>
            <span>${escapeHtml(p.label)}</span>
          </button>
        `
          )
          .join('')}
      </div>
      <div class="field-group" style="margin-bottom:14px;">
        <label for="waiterCustomNote">Detalhe adicional (opcional)</label>
        <input type="text" id="waiterCustomNote" maxlength="160" placeholder="Ex: precisamos de cadeirinha infantil, ketchup..." />
      </div>
      <button type="button" id="sendWaiterCallBtn" class="primary-cta" style="width:100%;">
        🔔 Enviar Chamado para a Equipe
      </button>
    `;

    els.serviceCallBody.querySelectorAll('[data-waiter-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = presets[Number(btn.dataset.waiterIdx)];
        chosenLabel = picked.label;
        chosenType = picked.type;
        renderBody();
      });
    });

    document.getElementById('sendWaiterCallBtn').addEventListener('click', async () => {
      const extra = document.getElementById('waiterCustomNote').value.trim();
      const reason = extra ? `${chosenLabel} — ${extra}` : chosenLabel;
      try {
        await api.createServiceCall({
          table_code: state.tableCode || 'BALCAO',
          call_type: chosenType,
          reason
        });
        await refreshTableTab();
        closeModal('serviceCallModal');
        showToast('Chamado enviado! Um atendente irá até você.');
      } catch (err) {
        showToast(err.message);
      }
    });
  };

  renderBody();
  els.serviceCallModal.hidden = false;
}

async function openOrdersModal() {
  els.ordersModal.hidden = false;
  await refreshTableTab();
  renderOrdersModal();
}

function renderOrdersModal() {
  const orders = state.tableTab.orders || [];
  const tableLabel = getTableDisplayLabel();

  if (orders.length === 0) {
    els.ordersModalBody.innerHTML = `
      ${
        state.justClosedMessage
          ? `
          <div class="tab-section-card" style="background:var(--sage-soft); border-color:var(--sage);">
            <strong>✅ Conta fechada! Obrigado pela visita.</strong>
            <p style="margin:6px 0 0; font-size:0.86rem;">Esperamos que tenha aproveitado sua experiência no ${escapeHtml(state.settings.restaurant_name)}.</p>
          </div>
          ${renderFeedbackSection()}
        `
          : `
          <div class="empty-state">
            <p><strong>Nenhum pedido aberto em ${escapeHtml(tableLabel)}.</strong></p>
            <p>Adicione pratos ao pedido para acompanhar o preparo e fechar sua comanda direto pelo celular.</p>
          </div>
        `
      }
    `;
    bindFeedbackEvents();
    return;
  }

  const perPerson = Math.ceil((state.tableTab.total_cents || 0) / Math.max(1, state.splitWays));
  const billRequested = state.tableTab.bill_status === 'requested';

  els.ordersModalBody.innerHTML = `
    <div class="tab-section-card">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
        <div>
          <strong>Comanda • ${escapeHtml(tableLabel)}</strong>
          <div class="prep-time">${orders.length} ${orders.length === 1 ? 'pedido enviado' : 'pedidos enviados'}</div>
        </div>
        <span class="order-status-badge ${billRequested ? 'amber' : 'sage'}">
          ${billRequested ? '💳 Conta Solicitada' : '🟢 Comanda Aberta'}
        </span>
      </div>

      <div class="summary-box">
        <div class="summary-row"><span>Subtotal acumulado</span><span>${formatCurrency(state.tableTab.subtotal_cents)}</span></div>
        <div class="summary-row"><span>Taxa de serviço</span><span>${formatCurrency(state.tableTab.service_fee_cents)}</span></div>
        <div class="summary-row total"><span>Total da mesa</span><span>${formatCurrency(state.tableTab.total_cents)}</span></div>
      </div>

      <div class="split-box">
        <div>
          <div style="font-size:0.82rem; font-weight:700;">Dividir conta por:</div>
          <div class="prep-time"><strong>${formatCurrency(perPerson)}</strong> por pessoa</div>
        </div>
        <div class="qty-stepper">
          <button type="button" id="splitMinusBtn" aria-label="Menos pessoas">−</button>
          <span>${state.splitWays}</span>
          <button type="button" id="splitPlusBtn" aria-label="Mais pessoas">+</button>
        </div>
      </div>

      ${
        billRequested
          ? `<div class="note-callout" style="margin-top:12px;">💳 <strong>Conta solicitada!</strong> Nossa equipe está levando o fechamento até a sua mesa.</div>`
          : `
          <div style="margin-top:12px;">
            <div style="font-size:0.82rem; font-weight:700; color:var(--text-secondary);">Como prefere pagar?</div>
            <div class="payment-pills">
              ${Object.entries(PAYMENT_METHOD_LABELS)
                .map(
                  ([key, label]) => `
                <button type="button" class="payment-pill ${state.selectedPayment === key ? 'active' : ''}" data-pay-method="${key}">
                  ${escapeHtml(label)}
                </button>
              `
                )
                .join('')}
            </div>
            <button type="button" id="requestBillBtn" class="primary-cta" style="width:100%;">
              💳 Pedir a Conta • ${formatCurrency(state.tableTab.total_cents)}
            </button>
          </div>
        `
      }
    </div>

    ${orders
      .map((order) => {
        const meta = ORDER_STATUS_META[order.status] || { label: order.status, step: 1, tone: 'muted' };
        const steps = ['Recebido', 'Preparando', 'Pronto', 'Entregue'];
        const progressHtml = `
          <div class="progress-steps">
            ${steps
              .map((label, idx) => {
                const done = meta.step >= idx + 1 ? 'done' : '';
                return `<div class="progress-step ${done}"><div class="progress-bar"></div>${label}</div>`;
              })
              .join('')}
          </div>
        `;

        return `
          <article class="order-card">
            <div class="order-card-head">
              <div>
                <strong>Pedido #${order.order_number}</strong>
                <div class="prep-time">${formatTime(order.created_at)}${order.customer_name ? ` • ${escapeHtml(order.customer_name)}` : ''}</div>
              </div>
              <span class="order-status-badge ${meta.tone}">${escapeHtml(meta.label)}</span>
            </div>

            ${progressHtml}

            <div>
              ${order.items
                .map(
                  (it) => `
                <div style="margin-bottom: 6px; font-size: 0.9rem;">
                  <div><strong>${it.quantity}x ${escapeHtml(it.item_name)}</strong> • ${formatCurrency(it.line_total_cents)}</div>
                  ${
                    it.modifiers?.length
                      ? `<div class="prep-time">${it.modifiers.map((m) => escapeHtml(m.label)).join(', ')}</div>`
                      : ''
                  }
                  ${it.is_allergy ? `<div class="allergy-badge">⚠️ Alergia / Restrição</div>` : ''}
                  ${it.notes ? `<div class="note-callout">📝 ${escapeHtml(it.notes)}</div>` : ''}
                </div>
              `
                )
                .join('')}
            </div>

            ${
              order.general_notes
                ? `<div class="note-callout">📋 <strong>Obs. geral:</strong> ${escapeHtml(order.general_notes)}</div>`
                : ''
            }
          </article>
        `;
      })
      .join('')}

    ${renderFeedbackSection()}
  `;

  const splitMinus = document.getElementById('splitMinusBtn');
  const splitPlus = document.getElementById('splitPlusBtn');
  if (splitMinus && splitPlus) {
    splitMinus.addEventListener('click', () => {
      if (state.splitWays > 1) {
        state.splitWays -= 1;
        renderOrdersModal();
      }
    });
    splitPlus.addEventListener('click', () => {
      if (state.splitWays < 12) {
        state.splitWays += 1;
        renderOrdersModal();
      }
    });
  }

  els.ordersModalBody.querySelectorAll('[data-pay-method]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedPayment = btn.dataset.payMethod;
      renderOrdersModal();
    });
  });

  const reqBillBtn = document.getElementById('requestBillBtn');
  if (reqBillBtn) {
    reqBillBtn.addEventListener('click', async () => {
      try {
        await api.createServiceCall({
          table_code: state.tableCode || 'BALCAO',
          call_type: 'bill',
          reason: `Fechar conta (${PAYMENT_METHOD_LABELS[state.selectedPayment] || state.selectedPayment})`,
          payment_method: state.selectedPayment,
          split_ways: state.splitWays
        });
        await refreshTableTab();
        renderOrdersModal();
        showToast('Pedido de conta enviado! Logo atenderemos sua mesa.');
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  bindFeedbackEvents();
}

function renderFeedbackSection() {
  if (state.feedbackSent) {
    return `
      <div class="tab-section-card" style="text-align:center;">
        <strong>💛 Obrigado pela sua avaliação!</strong>
        <div class="prep-time" style="margin-top:4px;">Seu feedback ajuda o ${escapeHtml(state.settings.restaurant_name)} a melhorar sempre.</div>
      </div>
    `;
  }

  return `
    <div class="tab-section-card">
      <strong>⭐ Como está sendo sua experiência?</strong>
      <div class="star-row">
        ${[1, 2, 3, 4, 5]
          .map(
            (n) =>
              `<button type="button" class="star-btn ${state.feedbackRating >= n ? 'active' : ''}" data-star="${n}" aria-label="${n} estrelas">★</button>`
          )
          .join('')}
      </div>
      <textarea
        id="feedbackCommentInput"
        class="obs-textarea"
        style="min-height:58px;"
        maxlength="400"
        placeholder="Deixe um elogio ou sugestão (opcional)..."
      >${escapeHtml(state.feedbackComment)}</textarea>
      <button type="button" id="sendFeedbackBtn" class="secondary-cta">Enviar Avaliação</button>
    </div>
  `;
}

function bindFeedbackEvents() {
  els.ordersModalBody.querySelectorAll('[data-star]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.feedbackRating = Number(btn.dataset.star);
      renderOrdersModal();
    });
  });

  const commentInput = document.getElementById('feedbackCommentInput');
  if (commentInput) {
    commentInput.addEventListener('input', () => {
      state.feedbackComment = commentInput.value;
    });
  }

  const sendBtn = document.getElementById('sendFeedbackBtn');
  if (sendBtn) {
    sendBtn.addEventListener('click', async () => {
      try {
        await api.submitFeedback({
          table_code: state.tableCode || 'BALCAO',
          rating: state.feedbackRating,
          comment: state.feedbackComment.trim()
        });
        state.feedbackSent = true;
        renderOrdersModal();
        showToast('Avaliação enviada! Muito obrigado.');
      } catch (err) {
        showToast(err.message);
      }
    });
  }
}

function openTableModal() {
  const tables = state.tables.length
    ? state.tables
    : [
        { code: '01', label: 'Mesa 01' },
        { code: 'BALCAO', label: 'Balcão / Retirada' }
      ];

  els.tableModalBody.innerHTML = `
    <p style="margin-top:0; color: var(--text-secondary); font-size: 0.9rem;">
      Ao encostar o celular na tag NFC da mesa, ela é identificada automaticamente. Caso precise mudar, selecione abaixo:
    </p>
    <div class="table-grid">
      ${tables
        .map(
          (t) => `
          <button
            type="button"
            class="table-option-btn ${t.code === state.tableCode ? 'active' : ''}"
            data-pick-table="${escapeHtml(t.code)}"
          >
            ${escapeHtml(t.label)}
          </button>
        `
        )
        .join('')}
    </div>
  `;

  els.tableModalBody.querySelectorAll('[data-pick-table]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.tableCode = btn.dataset.pickTable;
      state.detectedViaNfcUrl = false;
      state.justClosedMessage = false;
      localStorage.setItem(STORAGE_TABLE_KEY, state.tableCode);
      renderHeader();
      startPolling({ resetBaseline: true });
      await refreshTableTab();
      closeModal('tableModal');
      showToast(`Local definido: ${btn.textContent.trim()}`);
    });
  });

  els.tableModal.hidden = false;
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.hidden = true;
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 3000);
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

init();
