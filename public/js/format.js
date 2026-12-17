export function formatCurrency(cents) {
  const value = (Number(cents) || 0) / 100;
  return value.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });
}

export function formatTime(isoString) {
  if (!isoString) return '';
  try {
    return new Date(isoString).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

export function formatElapsed(isoString) {
  if (!isoString) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(isoString).getTime()) / 60000));
  if (diffMin < 1) return 'agora';
  if (diffMin === 1) return 'há 1 min';
  if (diffMin < 60) return `há ${diffMin} min`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return `há ${h}h${m > 0 ? ` ${m}m` : ''}`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildWhatsappMessage(order, restaurantName) {
  const lines = [];
  lines.push(`*Novo Pedido #${order.order_number} — ${restaurantName}*`);
  lines.push(`📍 *Local:* ${order.table_code === 'BALCAO' ? 'Balcão / Retirada' : `Mesa ${order.table_code}`}`);
  if (order.customer_name) {
    lines.push(`👤 *Cliente:* ${order.customer_name}`);
  }
  lines.push('');
  lines.push('*Itens:*');
  for (const item of order.items || []) {
    lines.push(`• ${item.quantity}x ${item.item_name} (${formatCurrency(item.line_total_cents)})`);
    if (item.modifiers && item.modifiers.length > 0) {
      lines.push(`   _${item.modifiers.map((m) => m.label).join(', ')}_`);
    }
    if (item.notes) {
      lines.push(`   ${item.is_allergy ? '⚠️ *ALERGIA/RESTRIÇÃO:*' : '📝 *Obs:*'} ${item.notes}`);
    }
  }
  if (order.general_notes) {
    lines.push('');
    lines.push(`📋 *Observação geral:* ${order.general_notes}`);
  }
  lines.push('');
  lines.push(`Subtotal: ${formatCurrency(order.subtotal_cents)}`);
  if (order.service_fee_cents > 0) {
    lines.push(`Taxa de serviço: ${formatCurrency(order.service_fee_cents)}`);
  }
  lines.push(`*Total: ${formatCurrency(order.total_cents)}*`);
  return lines.join('\n');
}

export const ORDER_STATUS_META = {
  received: { label: 'Recebido', step: 1, tone: 'amber' },
  preparing: { label: 'Em preparo', step: 2, tone: 'accent' },
  ready: { label: 'Pronto', step: 3, tone: 'sage' },
  delivered: { label: 'Entregue', step: 4, tone: 'muted' },
  cancelled: { label: 'Cancelado', step: 0, tone: 'danger' }
};

export const PAYMENT_METHOD_LABELS = {
  credit: 'Cartão de Crédito (na mesa)',
  debit: 'Cartão de Débito (na mesa)',
  pix: 'PIX',
  cash: 'Dinheiro'
};

export const SERVICE_CALL_LABELS = {
  waiter: 'Chamar Garçom',
  water: 'Água / Gelo',
  cutlery: 'Talheres / Guardanapos',
  bill: 'Pedir a Conta'
};
