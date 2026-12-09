// Lógica pura y atómica para registrar un lote de consumos en una habitación.
// No muta sus entradas: devuelve un nuevo estado o un error sin cambios.

const GROUPED_COP = /^\$?\s*(\d{1,3}(\.\d{3})+|\d{1,3}(,\d{3})+)$/;
const PLAIN_COP = /^\$?\s*\d+$/;

/**
 * Convierte un importe COP a entero positivo. Solo acepta enteros planos
 * ("3000") o con separador de miles uniforme ("3.000" / "3,000").
 * Devuelve null si es ambiguo, decimal, cero o negativo.
 */
export function parseCopAmount(value) {
  let n;
  if (typeof value === 'number') {
    n = value;
  } else if (typeof value === 'string') {
    const text = value.trim();
    if (!PLAIN_COP.test(text) && !GROUPED_COP.test(text)) return null;
    n = Number(text.replace(/[^\d]/g, ''));
  } else {
    return null;
  }
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const fail = (error) => ({ ok: false, error });

export function createRecordId(records, now = Date.now()) {
  let last = records.reduce((max, { id }) => Number.isSafeInteger(id) ? Math.max(max, id) : max, now - 1);
  return () => ++last;
}

/**
 * @param {{rooms:Array, inventoryItems:Array, salesHistory:Array}} state estado más reciente
 * @param {number} roomId
 * @param {Array<{itemId:?number, desc:string, amount:(string|number), isPaid:boolean}>} lines
 * @param {{now?:number}} [opts]
 * @returns {{ok:true, state:object}|{ok:false, error:string}}
 */
export function applyExtraCharges(state, roomId, lines, opts = {}) {
  const { rooms = [], inventoryItems = [], salesHistory = [] } = state || {};
  const now = opts.now ?? Date.now();

  const room = rooms.find((r) => r.id === roomId);
  if (!room) return fail('La habitación no existe.');
  if (room.status !== 'ocupada') return fail(`La habitación ${roomId} no está ocupada.`);
  if (!Array.isArray(lines) || lines.length === 0) return fail('El carrito de consumos está vacío.');

  const charges = [];
  const demand = new Map();
  const catalog = new Map(inventoryItems.map(item => [item.id, item]));

  for (const line of lines) {
    let description = String(line?.desc ?? '').trim();
    const label = description || 'sin descripción';
    const amount = parseCopAmount(line?.amount);
    if (amount === null) {
      return fail(`Importe inválido en "${label}": use un entero positivo en COP (ej. 3000 o 3.000).`);
    }

    if (line.itemId != null) {
      const item = catalog.get(line.itemId);
      if (!item) return fail(`"${label}" ya no está disponible en el catálogo.`);
      if (parseCopAmount(item.price) !== amount) {
        return fail(`El precio de "${item.name}" cambió a $${item.price}. Vuelva a agregarlo.`);
      }
      description = item.name;
      if (item.type === 'product') {
        demand.set(item.id, (demand.get(item.id) || 0) + 1);
      }
    } else if (!description) {
      return fail('Todas las líneas requieren una descripción.');
    }

    charges.push({ description, amount, isPaid: line.isPaid === true });
  }

  for (const [id, qty] of demand) {
    const item = catalog.get(id);
    if (!Number.isSafeInteger(item.stock) || item.stock < qty) {
      return fail(`Stock insuficiente de "${item.name}": solicitado ${qty}, disponible ${item.stock}.`);
    }
  }

  const nextExtraId = createRecordId(room.extras || [], now);
  const nextSaleId = createRecordId(salesHistory, now);
  const date = new Date(now).toISOString();

  const extras = charges.map((c) => ({ id: nextExtraId(), ...c }));
  const sales = charges
    .filter((c) => c.isPaid)
    .map((c) => ({
      id: nextSaleId(),
      date,
      description: c.description,
      amount: c.amount,
      type: 'consumo',
      roomId,
    }));

  return {
    ok: true,
    state: {
      ...state,
      rooms: rooms.map((r) => (r.id === roomId ? { ...r, extras: [...(r.extras || []), ...extras] } : r)),
      inventoryItems: inventoryItems.map((i) =>
        demand.has(i.id) ? { ...i, stock: i.stock - demand.get(i.id) } : i
      ),
      salesHistory: [...salesHistory, ...sales],
    },
  };
}
