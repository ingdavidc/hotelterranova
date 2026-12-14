// Une lo que Administración registra en Habitaciones con lo que la web muestra.
// Nombre, capacidad, tarifa, servicios y adicionales salen siempre del catálogo;
// el Gestor web solo aporta descripción, fotos y destacado.
import { AMENITIES, EXTRAS, extraUnit } from './admin/amenities.js';
import { money as format } from './admin/cashLedger.js';

const KEYS = ['fan', 'air_conditioning', 'jacuzzi', 'breakfast'];
const ICONS = { fan: 'Fan', air_conditioning: 'Wind', jacuzzi: 'Bath', breakfast: 'Coffee' };
// Espacio duro: el signo y el valor no se separan al final de una línea.
const money = value => format(value).replace(' ', '\u00a0');
const nameOf = key => AMENITIES[key] ?? EXTRAS[key];

/** Compara nombres sin distinguir tildes, mayúsculas ni espacios repetidos. */
export const sameName = (a, b) => plain(a) === plain(b);
const plain = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Catálogo a partir de una consulta de disponibilidad. Respaldo mientras la base no tenga
 * terranova_catalog: no informa la capacidad y omite lo que esté ocupado esa noche.
 */
export function catalogFromAvailability(data) {
  const options = data.rateOptions ?? data.options ?? data.categories ?? [];
  const rooms = new Map();
  for (const option of options) {
    const rate = option.nightlyRate ?? option.nightlyRateFrom;
    const amenities = option.amenities ?? [];
    const prices = option.extraPrices ?? {};
    const room = rooms.get(option.category);
    const unpriced = option.extraPrices
      ? amenities.filter(key => EXTRAS[key] && !prices[key]) : [];
    if (!room) {
      rooms.set(option.category, { category: option.category, capacity: null, nightlyRateFrom: rate,
        amenities: [...amenities], sharedAmenities: [...amenities], extraPrices: { ...prices },
        sharedExtras: Object.keys(prices), unpriced });
      continue;
    }
    room.nightlyRateFrom = Math.min(room.nightlyRateFrom, rate);
    room.amenities = KEYS.filter(key => room.amenities.includes(key) || amenities.includes(key));
    room.sharedAmenities = room.sharedAmenities.filter(key => amenities.includes(key));
    room.sharedExtras = room.sharedExtras.filter(key => prices[key]);
    room.unpriced = KEYS.filter(key => room.unpriced.includes(key) || unpriced.includes(key));
    for (const [key, price] of Object.entries(prices)) {
      room.extraPrices[key] = Math.min(room.extraPrices[key] ?? price, price);
    }
  }
  return { example: data.example, currency: data.currency, rooms: [...rooms.values()] };
}

function describe(key, rooms) {
  const offering = rooms.filter(room => room.amenities.includes(key) || room.extraPrices[key]);
  if (!offering.length) return null;
  if (key === 'fan') {
    const every = rooms.every(room => room.sharedAmenities.includes(key));
    return every ? 'Incluido en todas las habitaciones.' : 'Incluido, según la habitación.';
  }
  const prices = offering.map(room => room.extraPrices[key]).filter(Boolean);
  if (!prices.length) return 'Según la habitación. Consulta el valor en Recepción.';
  const every = rooms.every(room => room.sharedExtras.includes(key));
  return 'Opcional, desde ' + money(Math.min(...prices)) + ' ' + extraUnit(key) + '.'
    + (every ? '' : ' Según la habitación.');
}

/** Servicios que dependen de las habitaciones, con su texto y precio vigentes. */
export const roomServices = rooms => KEYS.flatMap(key => {
  const description = describe(key, rooms);
  return description ? [{ id: 'room-' + key, key, title: nameOf(key), icon: ICONS[key], description }] : [];
});

/** Reconoce un servicio que ya sale de Habitaciones, para no anunciarlo dos veces ni con otro dato. */
export const isRoomService = title => KEYS.some(key => plain(title).includes(plain(nameOf(key))));

/** Una tarjeta por categoría en servicio. `content` es lo escrito en el Gestor web, si existe. */
export const roomCards = (rooms, publicRooms) => rooms.map(room => {
  const content = publicRooms.find(item => sameName(item.title, room.category));
  return {
    id: room.category, title: room.category, capacity: room.capacity,
    price: 'Desde ' + money(room.nightlyRateFrom) + ' por noche',
    services: roomServices([room]),
    description: content?.description ?? '', images: content?.images ?? [], isPopular: content?.isPopular ?? false,
    content, unpriced: (room.unpriced ?? []).map(nameOf),
  };
});

/** Textos guardados cuya categoría ya no existe en Habitaciones. La web no los muestra. */
export const orphanRooms = (rooms, publicRooms) =>
  publicRooms.filter(item => !rooms.some(room => sameName(item.title, room.category)));

/** Contacto público según la ficha del Asistente. Lo que falte se omite; nunca se inventa. */
export function siteContact(settings) {
  const clean = key => (typeof settings?.[key] === 'string' ? settings[key].trim() : '');
  const phone = clean('receptionPhone');
  const digits = phone.replace(/\D/g, '');
  const address = clean('address');
  const city = clean('city') || 'Saravena';
  const policy = key => (typeof settings?.policies?.[key] === 'string' ? settings.policies[key].trim() : '');
  return {
    address, city, phone, checkIn: clean('checkIn'), checkOut: clean('checkOut'),
    reservation: policy('reservation'), cancellation: policy('cancellation'),
    tel: digits.length === 10 ? '+57' + digits : digits ? '+' + digits : '',
    mapUrl: 'https://www.google.com/maps/search/?api=1&query='
      + encodeURIComponent(['Hotel Terranova', address, city].filter(Boolean).join(', ')),
  };
}
