// Adaptador entre la pantalla de Recepción (Reception.jsx) y la operación persistente.
import { amenityText, offeredExtras } from './amenities.js';
import { METHODS, money } from './cashLedger.js';

const WALLETS = ['Nequi', 'Daviplata', 'Bancolombia', 'PSE'];

/** Traduce los medios de la pantalla a los de Caja; billeteras y bancos conservan su nombre en la referencia. */
export function cashMethod(name, reference = '') {
  if (name === 'Efectivo') return { method: 'cash', reference: '' };
  const code = String(reference).trim();
  if (code.length < 3) throw new Error('Ingrese la referencia o código de aprobación del pago (mínimo 3 caracteres).');
  if (name.startsWith('Tarjeta')) return { method: 'card', reference: code };
  return { method: 'transfer', reference: WALLETS.includes(name) ? name + ' · ' + code : code };
}

/** La reserva admite el ingreso hasta la 1 p. m. de su día de salida; esa hora la lleva el servidor. */
export const canArrive = (item, board) => item.checkIn <= board.today && item.checkOut > (board.night ?? board.today);

const nextDay = date => new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10);

/**
 * @param board respuesta de /operations
 * @param catalog respuesta de /rooms (llegadas) o null
 * @param records respuesta de /reception (estadías) o null
 * @param refresh vuelve a consultar sin escribir
 * @param send (body) => Promise que escribe en el servidor y recarga la pantalla
 */
export function receptionHotel({ board, catalog, records, send, refresh }) {
  const attempt = async build => {
    try {
      await send(build());
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  };

  const prices = (catalog ?? records)?.servicePrices ?? {};
  // De madrugada la primera noche es la que ya está en curso; el servidor decide hasta qué hora.
  const arrivalDate = board.arrivalDate ?? board.today;
  const nightsLeft = (checkOut, checkIn = arrivalDate) => Math.max(1,
    Math.round((Date.parse(checkOut) - Math.max(Date.parse(checkIn), Date.parse(arrivalDate))) / 86400000));

  // Noches que el huésped lleva de más desde la salida prevista.
  const lateNights = checkOut => Math.max(0, Math.round((Date.parse(board.today) - Date.parse(checkOut)) / 86400000));

  const stays = board.stays.map(stay => {
    const detail = records?.stays.find(entry => entry.stayId === stay.id);
    const saved = detail?.record ?? null;
    // Quienes entraron después se muestran junto a la ficha original.
    const record = saved && { ...saved, companions: [...saved.companions, ...(detail.addedCompanions ?? [])] };
    const shortStay = detail?.shortStay ?? null;
    return {
      id: stay.roomCode,
      stayId: stay.id,
      status: 'ocupada',
      guest: record?.holder.name ?? stay.guestName,
      checkout: stay.checkOut,
      lateNights: detail?.late?.nights ?? lateNights(stay.checkOut),
      lateDue: detail?.late?.amount ?? 0,
      checkinDate: stay.checkedInAt,
      account: stay.account,
      amountPaid: money(stay.account.paid),
      paymentMethod: [...new Set((detail?.payments ?? []).map(item => METHODS[item.method]))].join(', ') || 'Sin pagos',
      transactionCode: (detail?.payments ?? []).map(item => item.reference).filter(Boolean).join(', '),
      extras: (detail?.charges ?? []).map(charge => ({ id: charge.id, description: charge.concept, amount: money(charge.amount), isPaid: charge.paidNow === true })),
      record,
      shortStay,
      // Lo que se cobrará al salir: el saldo, lo que falta si el rato venció y los días de más.
      due: Math.max(0, stay.account.balance + (shortStay?.overstayDue ?? 0) + (detail?.late?.amount ?? 0)),
      dueWithoutLate: Math.max(0, stay.account.balance + (shortStay?.overstayDue ?? 0)),
      companionNights: nightsLeft(stay.checkOut, stay.checkIn),
      canChange: detail?.canChange === true,
      wifiPin: record?.wifiPin ?? null,
      inventory: record?.inventory ?? null,
      guestDetails: record?.holder ?? null,
    };
  });

  const free = (catalog?.rooms ?? []).flatMap(room => {
    const state = board.rooms.find(entry => entry.id === room.id);
    if (!room.active || !state || state.occupied || state.cleanStatus !== 'clean') return [];
    const services = amenityText(room.amenities);
    return [{
      id: room.id, code: room.code, nightlyRate: room.nightlyRate, status: 'disponible', cleanStatus: 'limpia',
      extraPrices: offeredExtras(room),
      type: room.category + ' · ' + money(room.nightlyRate) + ' por noche · hasta ' + room.capacity
        + (services && ' · ' + services),
    }];
  });

  const stayByRoom = code => stays.find(stay => stay.id === code);

  return {
    today: board.today,
    arrivalDate,
    firstCheckOut: nextDay(arrivalDate),
    canPay: Boolean(board.shift?.canOperate),
    prices,
    nightsLeft,
    refresh,
    rooms: [...free, ...stays],
    reservations: board.arrivals
      .filter(item => canArrive(item, board))
      .map(item => ({ ...item, due: Math.max(0, item.total + (item.extrasTotal ?? 0) + (item.account?.balance ?? 0)) })),
    inventoryItems: board.items.filter(item => item.active)
      .map(item => ({ id: item.id, name: item.name, price: item.price, type: item.kind, stock: item.stock })),

    checkIn: input => attempt(() => {
      const { companions, ...contact } = input.guestDetails;
      // En la llegada directa `amount` es solo el hospedaje; con reserva ya es el saldo completo.
      const extras = input.reservationId ? null : input.extras;
      return {
        action: 'arrival',
        ...(input.reservationId
          ? { reservationId: input.reservationId }
          : { direct: { roomId: input.roomId, checkOut: input.checkoutDate, expectedNightlyRate: input.nightlyRate, agreedTotal: input.amount, ...extras, ...(input.shortStay && { shortStay: true }) } }),
        ...(input.reservationId && prices.companion && { expectedCompanionPrice: prices.companion }),
        holder: { name: input.guestName, ...contact },
        companions,
        inventory: { ...input.inventory, keys: Number(input.inventory.keys) },
        ...(input.paymentMethod !== 'Pendiente' && {
          payment: { shiftId: board.shift.id, lines: [{ ...cashMethod(input.paymentMethod, input.transactionCode), amount: input.amount + (extras?.expectedExtrasTotal ?? 0) }] },
        }),
      };
    }),

    checkOut: (code, _expected, payment, returned, waiveLate) => attempt(() => {
      const stay = stayByRoom(code);
      if (!stay) throw new Error('La estadía ya no está activa. Actualice la página.');
      const balance = waiveLate ? stay.dueWithoutLate : stay.due;
      if (balance > 0 && !board.shift?.canOperate) throw new Error('Para cobrar, abra su turno en Caja.');
      return {
        action: 'departure', stayId: stay.stayId, returned,
        ...(stay.shortStay && { expectedOverstay: stay.shortStay.overstayDue }),
        ...(stay.lateDue > 0 && { expectedLate: stay.lateDue, ...(waiveLate && { waiveLate }) }),
        ...(balance > 0 && {
          payment: { shiftId: board.shift.id, lines: [{ ...cashMethod(payment.method, payment.reference), amount: balance }] },
        }),
      };
    }),

    addCompanion: (code, companion) => attempt(() => {
      const stay = stayByRoom(code);
      if (!stay) throw new Error('La estadía ya no está activa. Actualice la página.');
      return { action: 'companion_add', stayId: stay.stayId, companion, expectedPrice: prices.companion };
    }),

    extendStay: (stayId, change) => attempt(() => ({ action: 'stay_extend', stayId, ...change })),
    moveStay: (stayId, change) => attempt(() => ({ action: 'stay_move', stayId, ...change })),

    addExtraCharges: (code, cart, payment) => attempt(() => {
      const stay = stayByRoom(code);
      if (!stay) throw new Error('La estadía ya no está activa. Actualice la página.');
      return {
        action: 'consume_batch', stayId: stay.stayId,
        lines: cart.map(line => (line.itemId
          ? { itemId: line.itemId, quantity: line.quantity, expectedPrice: line.unitPrice, paid: line.isPaid }
          : { description: line.desc, amount: line.amount, paid: line.isPaid })),
        ...(cart.some(line => line.isPaid) && {
          payment: { shiftId: board.shift?.id, ...cashMethod(payment.method, payment.reference) },
        }),
      };
    }),
  };
}
