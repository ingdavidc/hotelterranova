export const METHODS = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia o billetera' };

export const ENTRY_TYPES = {
  charge: 'Cargo', payment: 'Pago', advance: 'Anticipo',
  fund_in: 'Entrada de fondo', expense: 'Pago a proveedor (efectivo)', safe_drop: 'Retiro a caja fuerte',
  refund: 'Devolución',
};

export const REFUND_KINDS = { credit: 'Saldo a favor', adjustment: 'Ajuste de un cargo' };

export const STATUSES = { pending: 'Pendiente', done: 'Confirmado', rejected: 'Rechazado' };

export const money = value => '$ ' + Number(value).toLocaleString('es-CO');

/** Celda CSV entre comillas. El texto que una hoja de cálculo leería como fórmula se neutraliza. */
export function csvCell(value) {
  let text = String(value ?? '');
  if (typeof value !== 'number' && /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function shiftReportCsv({ example, shift, entries }) {
  const data = example ? 'EJEMPLO' : 'REAL';
  const { summary } = shift;
  const rows = [
    ['Datos', 'Turno', 'Fecha operativa', 'Fecha y hora (UTC)', 'Tipo', 'Detalle', 'Medio', 'Referencia', 'Valor COP', 'Estado', 'Registró', 'Decidió', 'Fecha decisión (UTC)', 'Motivo de rechazo'],
  ];
  const add = (when, type, detail, method, reference, value, status, actor, decidedBy, decidedAt = '', note = '') =>
    rows.push([data, shift.id, shift.businessDate, when, type, detail, method, reference, value, status, actor, decidedBy, decidedAt, note]);
  add(shift.openedAt, 'Fondo inicial', '', 'Efectivo', '', summary.opening, '', shift.openedName, '');
  for (const entry of entries) {
    add(entry.createdAt, ENTRY_TYPES[entry.type], entry.detail, METHODS[entry.method], entry.reference,
      entry.amount, STATUSES[entry.status], entry.actorName, entry.decidedName, entry.decidedAt, entry.decisionNote);
  }
  add(shift.closedAt, 'Efectivo esperado', '', 'Efectivo', '', summary.expected, '', shift.closedName, '');
  if (shift.closedAt) {
    add(shift.closedAt, 'Efectivo contado', '', 'Efectivo', '', summary.counted, '', shift.closedName, '');
    add(shift.closedAt, 'Diferencia', shift.closingNote, 'Efectivo', '', summary.difference, '', shift.closedName, '');
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n');
}

function browserSessionStorage() {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Conserva solo la huella del comando y su UUID ante respuestas inciertas. */
export function createCashSender(send, makeId = () => crypto.randomUUID(), storage = browserSessionStorage()) {
  const pending = new Map();
  return async (body, actorId) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(body)));
    const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    const key = 'terranova.cash.pending.' + actorId + '.' + fingerprint;
    let stored;
    try { stored = storage?.getItem(key); } catch { /* Sigue disponible en memoria. */ }
    const requestId = pending.get(key) || stored || makeId();
    pending.set(key, requestId);
    try { storage?.setItem(key, requestId); } catch { /* Sigue disponible en memoria. */ }
    function clear() {
      pending.delete(key);
      try { storage?.removeItem(key); } catch { /* El almacenamiento puede estar deshabilitado. */ }
    }
    try {
      const result = await send({ ...body, requestId });
      clear();
      return result;
    } catch (error) {
      if (error.status >= 400 && error.status < 500 && error.status !== 401 && error.status !== 403) clear();
      throw error;
    }
  };
}
