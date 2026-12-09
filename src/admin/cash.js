// Lógica pura de caja de recepción (prototipo, datos ficticios, sin pagos reales).
// Supuesto: el formulario de check-in recibe todo el hospedaje al ingreso.
// Ninguna función muta sus entradas; si rechazan devuelven { ok: false, error }.
import { parseCopAmount, createRecordId } from './extraCharges.js';

export const CASH_METHOD = 'Efectivo';
const PAYMENT_METHODS = [
  'Efectivo', 'Nequi', 'Daviplata', 'Bancolombia', 'PSE', 'Tarjeta',
  'Tarjeta de Crédito', 'Tarjeta de Débito', 'Transferencia',
];

const fail = (error) => ({ ok: false, error });

const bogotaFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Fecha hotelera (YYYY-MM-DD) en America/Bogota; null si la fecha es inválida. */
export function hotelDate(value) {
  if (value == null) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : bogotaFormat.format(d);
}

const toCopInt = value => parseCopAmount(value) ?? 0;

export const accommodationPaid = (room) => toCopInt(room?.amountPaid);

export const pendingExtras = (room) => (room?.extras || []).filter((e) => !e.isPaid);

export const pendingTotal = (room) => pendingExtras(room).reduce((sum, e) => sum + toCopInt(e.amount), 0);

/** Valida método y referencia (requerida si no es efectivo). */
function validatePayment(method, reference) {
  if (!PAYMENT_METHODS.includes(method)) return fail('Método de pago no válido.');
  const ref = String(reference ?? '').trim();
  if (method !== CASH_METHOD && !ref) return fail('Ingrese la referencia o código de aprobación del pago.');
  return { ok: true, method, reference: method === CASH_METHOD ? null : ref };
}

/**
 * Check-in: ocupa la habitación y registra el movimiento de hospedaje en la misma transición.
 * @param {object} state
 * @param {{roomId:number, guestName:string, checkoutDate:string, amount:(string|number),
 *   paymentMethod:string, transactionCode?:string, inventory?:object, guestDetails?:object}} input
 * @param {{now?:number, wifiPin?:string}} [opts]
 */
export function applyCheckIn(state, input, opts = {}) {
  const { rooms = [], salesHistory = [] } = state || {};
  const now = opts.now ?? Date.now();
  const room = rooms.find((r) => r.id === input?.roomId);
  if (!room) return fail('La habitación no existe.');
  if (room.status !== 'disponible' || room.cleanStatus !== 'limpia') {
    return fail(`La habitación ${room.id} no está disponible y limpia.`);
  }
  const guest = String(input.guestName ?? '').trim();
  if (!guest) return fail('Ingrese el nombre del huésped.');
  const checkoutDate = input.checkoutDate;
  const parsedCheckout = new Date(checkoutDate + 'T00:00:00Z');
  if (typeof checkoutDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(checkoutDate)
    || Number.isNaN(parsedCheckout.getTime()) || !parsedCheckout.toISOString().startsWith(checkoutDate)) {
    return fail('Ingrese una fecha de salida válida.');
  }
  if (checkoutDate < hotelDate(now)) return fail('La fecha de salida debe ser hoy o posterior.');
  const amount = parseCopAmount(input.amount);
  if (amount === null) return fail('Monto de hospedaje inválido: use un entero positivo en COP (ej. 150000 o 150.000).');
  const payment = validatePayment(input.paymentMethod, input.transactionCode);
  if (!payment.ok) return payment;

  const date = new Date(now).toISOString();
  const sale = {
    id: createRecordId(salesHistory, now)(),
    date,
    description: `Hospedaje Hab. ${room.id}`,
    amount,
    type: 'hospedaje',
    roomId: room.id,
    method: payment.method,
    reference: payment.reference,
  };
  return {
    ok: true,
    sale,
    state: {
      ...state,
      salesHistory: [...salesHistory, sale],
      rooms: rooms.map((r) => (r.id === room.id ? {
        ...r,
        status: 'ocupada',
        guest,
        checkout: input.checkoutDate,
        checkinDate: date,
        amountPaid: amount,
        paymentMethod: payment.method,
        transactionCode: payment.reference,
        wifiPin: opts.wifiPin ?? null,
        inventory: input.inventory || {},
        extras: [],
        guestDetails: input.guestDetails || {},
      } : r)),
    },
  };
}

/**
 * Check-out: cobra solo consumos pendientes, libera y deja sucia la habitación.
 * @param {{checkinDate:?string, pendingTotal:number, pendingCount:number}} expected
 *   instantánea de la estancia al abrir el modal; si cambió, se rechaza.
 * @param {{method?:string, reference?:string}} payment
 */
export function applyCheckOut(state, roomId, expected, payment = {}, opts = {}) {
  const { rooms = [], salesHistory = [] } = state || {};
  const now = opts.now ?? Date.now();
  const room = rooms.find((r) => r.id === roomId);
  if (!room) return fail('La habitación no existe.');
  if (room.status !== 'ocupada') return fail(`La habitación ${roomId} ya no está ocupada.`);
  const pending = pendingExtras(room);
  const total = pendingTotal(room);
  if (!Number.isSafeInteger(total) || pending.some(extra => parseCopAmount(extra.amount) === null)) {
    return fail('Hay un consumo con importe inválido. Revise la cuenta antes de cerrarla.');
  }
  if ((room.checkinDate ?? null) !== (expected?.checkinDate ?? null)
    || total !== expected?.pendingTotal
    || pending.length !== expected?.pendingCount) {
    return fail('La cuenta o la estancia cambió. Cierre y vuelva a abrir la liquidación.');
  }

  let paid = { method: null, reference: null };
  if (pending.length > 0) {
    const checked = validatePayment(payment.method, payment.reference);
    if (!checked.ok) return checked;
    paid = checked;
  }

  const date = new Date(now).toISOString();
  const nextId = createRecordId(salesHistory, now);
  const sales = pending.map((extra) => ({
    id: nextId(),
    date,
    description: `Cobro Salida: ${extra.description} (Hab. ${roomId})`,
    item: extra.description,
    amount: toCopInt(extra.amount),
    type: 'consumo',
    roomId,
    method: paid.method,
    reference: paid.reference,
  }));

  return {
    ok: true,
    sales,
    state: {
      ...state,
      salesHistory: [...salesHistory, ...sales],
      rooms: rooms.map((r) => (r.id === roomId ? {
        ...r,
        status: 'disponible',
        cleanStatus: 'sucia',
        guest: null,
        checkout: null,
        checkinDate: null,
        amountPaid: null,
        paymentMethod: null,
        transactionCode: null,
        wifiPin: null,
        inventory: null,
        extras: null,
        guestDetails: null,
      } : r)),
    },
  };
}

/** Ingresos, movimientos y top de consumos solo de la fecha hotelera de `now` (Bogotá). */
export function summarizeDay(salesHistory, now = Date.now()) {
  const today = hotelDate(now);
  const sales = (salesHistory || []).filter((s) => today !== null && hotelDate(s.date) === today);
  const counts = new Map();
  for (const s of sales) {
    if (s.type === 'consumo') {
      const name = s.item ?? s.description;
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return {
    date: today,
    revenue: sales.reduce((sum, s) => sum + toCopInt(s.amount), 0),
    count: sales.length,
    top: [...counts].sort(([, a], [, b]) => b - a).slice(0, 3),
  };
}
