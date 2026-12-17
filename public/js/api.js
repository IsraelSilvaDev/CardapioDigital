async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Erro na requisição (${res.status})`);
  }
  return data;
}

export const api = {
  getMenu: () => request('/api/menu'),
  updateSettings: (patch) =>
    request('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  createItem: (payload) =>
    request('/api/items', { method: 'POST', body: JSON.stringify(payload) }),
  updateItem: (id, payload) =>
    request(`/api/items/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  toggleItemAvailability: (id, available) =>
    request(`/api/items/${encodeURIComponent(id)}/availability`, {
      method: 'PATCH',
      body: JSON.stringify({ available })
    }),
  deleteItem: (id) =>
    request(`/api/items/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createCategory: (payload) =>
    request('/api/categories', { method: 'POST', body: JSON.stringify(payload) }),
  getTables: () => request('/api/tables'),
  getTablesOverview: () => request('/api/tables/overview'),
  getTableTab: (code) => request(`/api/tables/${encodeURIComponent(code)}/tab`),
  closeTableTab: (code, paymentMethod = '') =>
    request(`/api/tables/${encodeURIComponent(code)}/close-tab`, {
      method: 'POST',
      body: JSON.stringify({ payment_method: paymentMethod })
    }),
  saveTable: (payload) =>
    request('/api/tables', { method: 'POST', body: JSON.stringify(payload) }),
  deleteTable: (code) =>
    request(`/api/tables/${encodeURIComponent(code)}`, { method: 'DELETE' }),
  getServiceCalls: (status = 'pending') =>
    request(`/api/service-calls?status=${encodeURIComponent(status)}`),
  createServiceCall: (payload) =>
    request('/api/service-calls', { method: 'POST', body: JSON.stringify(payload) }),
  resolveServiceCall: (id) =>
    request(`/api/service-calls/${encodeURIComponent(id)}/resolve`, { method: 'PATCH' }),
  submitFeedback: (payload) =>
    request('/api/feedback', { method: 'POST', body: JSON.stringify(payload) }),
  getMetrics: () => request('/api/metrics'),
  createOrder: (payload) =>
    request('/api/orders', { method: 'POST', body: JSON.stringify(payload) }),
  getOrders: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.table) qs.set('table', params.table);
    if (params.ids) qs.set('ids', params.ids);
    const query = qs.toString();
    return request(`/api/orders${query ? `?${query}` : ''}`);
  },
  updateOrderStatus: (id, status) =>
    request(`/api/orders/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    })
};
