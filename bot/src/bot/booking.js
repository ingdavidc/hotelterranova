'use strict';
/**
 * Reserva asistida: la IA solo extrae fechas, personas y preferencias. El cupo, el precio y las frases que los
 * afirman salen de aquí, con la consulta pública del hotel. Al aceptar, se propone la reserva y Recepción la autoriza.
 */
const { createHash } = require('node:crypto');
const { normalize } = require('./text');
const { hotelDate } = require('./live-rooms');
const { firstName } = require('./personal');

const SERVICES = { breakfast: 'desayuno', air_conditioning: 'aire acondicionado', jacuzzi: 'jacuzzi', fan: 'ventilador' };
const DAY_MS = 86_400_000;
const longDay = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const at = (iso) => Date.parse(iso + 'T12:00:00Z');
const day = (iso) => longDay.format(new Date(at(iso))).replace(',', '');
const money = (n) => '$' + Number(n).toLocaleString('es-CO');
const people = (n) => `${n} ${n === 1 ? 'persona' : 'personas'}`;
const join = (list) => (list.length > 1 ? list.slice(0, -1).join(', ') + ' y ' + list.at(-1) : list.join(''));
const nightsOf = (b) => Math.round((at(b.checkOut) - at(b.checkIn)) / DAY_MS);
const validDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(at(v)) && new Date(at(v)).toISOString().slice(0, 10) === v;
const roomName = (category) => (/^habitaci/i.test(category) ? category.charAt(0).toLowerCase() + category.slice(1) : 'habitación ' + category);

/** Une lo que dijo el huésped con lo ya sabido. Lo inválido se ignora y se vuelve a preguntar. */
function mergeBooking(previous, heard, today) {
  const next = { ...(previous || {}) };
  const h = heard && typeof heard === 'object' ? heard : {};
  if (validDate(h.checkIn) && h.checkIn >= today) {
    if (h.checkIn !== next.checkIn && !validDate(h.checkOut)) delete next.checkOut;
    next.checkIn = h.checkIn;
  }
  if (validDate(h.checkOut)) next.checkOut = h.checkOut;
  if (next.checkIn && next.checkOut && !(next.checkOut > next.checkIn && nightsOf(next) <= 90)) delete next.checkOut;
  if (Number.isInteger(h.guests) && h.guests >= 1 && h.guests <= 20) next.guests = h.guests;
  if (typeof h.category === 'string' && h.category.trim()) next.category = h.category.trim().slice(0, 60);
  if (Array.isArray(h.services) && h.services.length) next.services = [...new Set(h.services.filter((s) => SERVICES[s]))].sort();
  return next;
}

const isComplete = (b) => Boolean(b?.checkIn && b.checkOut && b.guests);

function missingQuestion(b) {
  if (b.checkIn && !b.checkOut) return b.guests ? '¿Cuántas noches te quedas?' : '¿Cuántas noches te quedas y cuántas personas serían?';
  if (b.checkIn && !b.guests) return '¿Para cuántas personas sería?';
  if (b.guests) return 'Claro que sí. ¿Para qué fechas la buscas?';
  return 'Claro que sí. ¿Para qué fechas la buscas y cuántas personas serían?';
}

/** Una opción por categoría: la más económica que cumple lo pedido, con su total ya calculado. */
function buildOffers(availability, booking) {
  const wanted = booking.services || [];
  const nights = nightsOf(booking);
  const best = new Map();
  for (const o of Array.isArray(availability?.rateOptions) ? availability.rateOptions : []) {
    const amenities = Array.isArray(o.amenities) ? o.amenities : [];
    const prices = o.extraPrices || {};
    const rate = Number(o.nightlyRate);
    if (!o.category || !Number.isInteger(rate) || rate <= 0) continue;
    if (!wanted.every((s) => (s === 'breakfast' ? prices.breakfast : amenities.includes(s)))) continue;
    const extras = wanted.filter((s) => prices[s]);
    // La tarifa cubre a una persona; cada acompañante se suma por noche si el hotel definió su valor.
    const companions = booking.guests > 1 && prices.companion ? prices.companion * (booking.guests - 1) * nights : 0;
    const extrasTotal = extras.reduce((sum, s) => sum + prices[s] * (s === 'breakfast' ? booking.guests : 1) * nights, companions);
    const offer = {
      category: o.category, amenities, rate, extras, extrasTotal,
      extraPrices: Object.fromEntries([...(companions ? ['companion'] : []), ...extras].map((s) => [s, prices[s]])),
      // Lo que la habitación incluye sin recargo, o con el recargo ya sumado.
      included: [...amenities.filter((s) => SERVICES[s] && (!prices[s] || extras.includes(s))), ...extras.filter((s) => s === 'breakfast')],
      total: rate * nights + extrasTotal,
    };
    const current = best.get(o.category);
    if (!current || offer.total < current.total || (offer.total === current.total && offer.included.length > current.included.length)) best.set(o.category, offer);
  }
  let offers = [...best.values()].sort((a, b) => a.total - b.total).slice(0, 3);
  if (booking.category) {
    const asked = normalize(booking.category).replace(/^habitacion(?:es)?\s+/, '');
    const matching = offers.filter((o) => normalize(o.category).includes(asked));
    if (matching.length) offers = matching;
  }
  return offers;
}

function describeOffers(offers, booking) {
  const nights = nightsOf(booking);
  const span = `del ${day(booking.checkIn)} al ${day(booking.checkOut)}`;
  const detail = (o) => `la ${roomName(o.category)}${o.included.length ? ' con ' + join(o.included.map((s) => SERVICES[s])) : ''}`;
  if (offers.length === 1) {
    const [o] = offers;
    const price = nights === 1 ? `en ${money(o.total)} la noche` : `en ${money(o.total)} por las ${nights} noches`;
    return `Sí, ${span} tengo ${detail(o)} para ${people(booking.guests)}, ${price}. ¿Te ayudo a apartarla?`;
  }
  return `Sí, ${span} para ${people(booking.guests)} tengo ${offers.map((o) => `${detail(o)} en ${money(o.total)}`).join(', o ')}`
    + `${nights === 1 ? '' : `, por las ${nights} noches`}. ¿Cuál te gusta más?`;
}

// Afirmación sola: «sí pero con jacuzzi» no es aceptar y la interpreta la IA.
const YES_ONLY = /^(?:si+|claro(?: que si)?|dale|ok|okay|okey|bueno|listo|de una|perfecto|hagale|apartala|apartamela|reservala|reservamela)(?:[ ,]+(?:si|claro|por favor|porfa|gracias|apartala|apartamela|reservala|reservamela|dale|listo|senora?|perfecto|esa|esta bien))*[.! ]*$/;
const acceptsAlone = (description) => YES_ONLY.test(description);

const NOT_NAME = /\b(?:no|si|que|cual|cuanto|cuando|donde|como|quiero|mejor|espera|gracias|otra?|fecha|habitacion|personas?|noches?|precio|hola|luego|despues|ahora|nada|cancel\w*|tal|vez)\b/;

/** Nombre escrito por el huésped. Se lee aquí: no pasa por la IA. */
function parseName(text) {
  const clean = String(text || '').trim().replace(/[\s,]+(?:por favor|porfa|gracias|muchas gracias)[.! ]*$/i, '').replace(/[.!,]+$/, '')
    .replace(/^(?:(?:a|al) nombre de|a mi nombre,?|me llamo|mi nombre es|soy|es para|de)\s+/i, '').trim();
  if (!/^[\p{L}][\p{L}' .-]{1,79}$/u.test(clean) || clean.split(/\s+/).length > 6 || NOT_NAME.test(normalize(clean))) return null;
  return clean.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** Mismo chat y misma oferta = mismo UUID: repetir el «sí» no duplica la propuesta. */
function requestIdFor(conversationId, booking, offer, name) {
  const h = createHash('sha256').update(JSON.stringify([conversationId, booking.checkIn, booking.checkOut, booking.guests, offer, name])).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** quote(checkIn, checkOut, guests) consulta el cupo; propose(datos) deja la reserva lista para autorizar. */
function createBookingDesk({ quote, propose, timeZone = 'America/Bogota', now = Date.now }) {
  const today = () => hotelDate(timeZone, now(), 0);

  async function offer(conversation) {
    const { booking } = conversation;
    const availability = await quote(booking.checkIn, booking.checkOut, booking.guests);
    let offers = buildOffers(availability, booking);
    let lead = '';
    if (!offers.length && booking.services?.length) {
      const services = join(booking.services.map((s) => SERVICES[s]));
      conversation.booking = { ...booking, services: [] };
      offers = buildOffers(availability, conversation.booking);
      if (offers.length) lead = `Con ${services} no me queda para esas fechas. `;
    }
    if (!offers.length) {
      conversation.offers = null;
      conversation.booking = { guests: booking.guests };
      return `Qué pena, del ${day(booking.checkIn)} al ${day(booking.checkOut)} no me queda habitación para ${people(booking.guests)}. ¿Te sirve otra fecha?`;
    }
    conversation.offers = offers;
    const text = describeOffers(offers, conversation.booking);
    return lead ? lead + text.replace(/^Sí, /, 'Pero ') : text;
  }

  async function finish(ctx, conversation, name) {
    const [chosen] = conversation.offers;
    const { booking } = conversation;
    conversation.awaiting = null;
    try {
      await propose({
        id: ctx.conversationId, requestId: requestIdFor(ctx.conversationId, booking, chosen, name),
        checkIn: booking.checkIn, checkOut: booking.checkOut, guests: booking.guests, guestName: name,
        category: chosen.category, amenities: chosen.amenities, extras: chosen.extras, expectedNightlyRate: chosen.rate,
        expectedExtraPrices: chosen.extraPrices, expectedExtrasTotal: chosen.extrasTotal,
      });
    } catch (err) {
      if (err.code !== 'HTTP_409') throw err;
      // El cupo o el precio cambió mientras conversaban: se vuelve a ofrecer lo vigente.
      return 'Uy, eso acaba de cambiar. ' + await offer(conversation);
    }
    conversation.booking = null;
    conversation.offers = null;
    return `Listo, ${firstName(name)}, ya dejé tus datos para la ${roomName(chosen.category)}. Falta que recepción la autorice y por aquí mismo te llega la confirmación.`;
  }

  return {
    today,
    /** Respuestas que no necesitan a la IA: el nombre o un «sí» solo. Devuelve null si no aplica. */
    async shortcut(ctx, conversation, message, description) {
      if (!conversation.offers || conversation.offers.length !== 1) return null;
      if (conversation.awaiting === 'name') {
        conversation.awaiting = null;
        const name = parseName(message);
        return name ? finish(ctx, conversation, name) : null;
      }
      return acceptsAlone(description) ? this.accept(ctx, conversation) : null;
    },

    async accept(ctx, conversation) {
      const known = String(ctx.guest?.name || '').trim();
      if (known.length >= 2) return finish(ctx, conversation, known.slice(0, 80));
      conversation.awaiting = 'name';
      return '¡Perfecto! ¿A nombre de quién la dejo? Con nombre y apellido, por favor.';
    },

    /** Turno con la IA. Devuelve la respuesta o null si el tema no es una reserva. */
    async turn(ctx, conversation, decision, draft) {
      const before = JSON.stringify(conversation.booking || {});
      const merged = mergeBooking(conversation.booking, decision.booking, today());
      const changed = JSON.stringify(merged) !== before;
      const accepts = decision.booking?.accepts === true;
      const about = decision.topic === 'reservation' || (decision.topic === 'rooms' && changed && isComplete(merged));
      if (!about && !(accepts && conversation.offers)) return null;
      const offered = conversation.offers;
      conversation.booking = merged;

      if (offered && accepts) {
        // Elegir una de varias cambia la categoría; cambiar fechas o personas exige cotizar de nuevo.
        const same = (b) => JSON.stringify([b?.checkIn, b?.checkOut, b?.guests, b?.services || []]);
        if (same(merged) === same(JSON.parse(before))) {
          const asked = normalize(merged.category || '').replace(/^habitacion(?:es)?\s+/, '');
          const chosen = offered.length === 1 ? offered : offered.filter((o) => asked && normalize(o.category).includes(asked));
          if (chosen.length === 1) { conversation.offers = chosen; return this.accept(ctx, conversation); }
        }
      }
      if (!isComplete(merged)) { conversation.offers = null; return draft || missingQuestion(merged); }
      // Comentario o pregunta sobre lo ya ofrecido: no se repite la oferta completa.
      if (offered && !changed && draft) return draft;
      return offer(conversation);
    },
  };
}

module.exports = { createBookingDesk, mergeBooking, buildOffers, describeOffers, parseName, acceptsAlone, missingQuestion };
