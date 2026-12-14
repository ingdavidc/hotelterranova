'use strict';
/**
 * Habitaciones y tarifas en vivo desde la consulta pública del sitio del hotel (solo lectura, GET).
 * Es la misma consulta que usa cualquier visitante de la web: no necesita claves.
 * Solo publica categoría, capacidad, tarifa "desde" y servicios; nunca cupos ni códigos de habitación.
 */

const AMENITIES = { fan: 'Ventilador', air_conditioning: 'Aire acondicionado', jacuzzi: 'Jacuzzi' };
const MAX_GUESTS = 6;
const TIMEOUT_MS = 8000;

/** Fecha AAAA-MM-DD en la zona del hotel, desplazada `days` días. */
function hotelDate(timeZone, nowMs, days) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
  const date = new Date(parts + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Consulta de cupo y tarifas para unas fechas: query(checkIn, checkOut, guests). */
function createStayQuote({ baseUrl, fetchImpl = globalThis.fetch }) {
  if (!baseUrl) return null;
  const base = baseUrl.replace(/\/+$/, '');
  return async function query(checkIn, checkOut, guests) {
    const url = `${base}/api/public/availability?checkIn=${checkIn}&checkOut=${checkOut}&guests=${guests}`;
    const res = await fetchImpl(url, { method: 'GET', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { code: 'HTTP_' + res.status });
    const data = await res.json();
    // Los datos de ejemplo nunca se muestran como reales.
    if (data.example !== false) throw Object.assign(new Error('Datos de ejemplo'), { code: 'EXAMPLE_MODE' });
    return data;
  };
}

function createLiveRooms({ baseUrl, timeZone = 'America/Bogota', fetchImpl = globalThis.fetch, now = Date.now }) {
  const query = createStayQuote({ baseUrl, fetchImpl });
  if (!query) return null;

  /** Devuelve la lista de habitaciones o lanza error (el lector decide qué hacer). */
  return async function getLiveRooms() {
    const checkIn = hotelDate(timeZone, now(), 1);
    const checkOut = hotelDate(timeZone, now(), 2);
    const byCategory = new Map();
    for (let guests = 1; guests <= MAX_GUESTS; guests++) {
      const data = await query(checkIn, checkOut, guests);
      const categories = Array.isArray(data.categories) ? data.categories : [];
      if (!categories.length) break;
      for (const c of categories) {
        const name = String(c.category || '').trim();
        const rate = Number(c.nightlyRateFrom);
        if (!name || !Number.isInteger(rate) || rate <= 0) continue;
        const room = byCategory.get(name) || { name, capacity: guests, pricePerNightCOP: rate, priceFrom: true, amenities: new Set() };
        room.capacity = Math.max(room.capacity, guests);
        room.pricePerNightCOP = Math.min(room.pricePerNightCOP, rate);
        byCategory.set(name, room);
      }
      for (const option of Array.isArray(data.rateOptions) ? data.rateOptions : []) {
        const room = byCategory.get(String(option.category || '').trim());
        const price = Number(option.extraPrices?.companion);
        if (room && Number.isInteger(price) && price > 0) room.companionPerNightCOP = price;
      }
      for (const option of Array.isArray(data.options) ? data.options : []) {
        const room = byCategory.get(String(option.category || '').trim());
        for (const key of Array.isArray(option.amenities) ? option.amenities : []) if (room && AMENITIES[key]) room.amenities.add(AMENITIES[key]);
      }
    }
    return [...byCategory.values()]
      .sort((a, b) => a.pricePerNightCOP - b.pricePerNightCOP || a.name.localeCompare(b.name))
      .map(({ amenities, ...room }) => (amenities.size ? { ...room, options: `según la habitación: ${[...amenities].join(', ')}` } : room));
  };
}

module.exports = { createLiveRooms, createStayQuote, hotelDate };
