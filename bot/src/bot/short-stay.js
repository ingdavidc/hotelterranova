'use strict';
/**
 * Rato de 3 horas. El precio sale del panel del hotel y la respuesta se arma aquí, sin IA. El bot informa y toma
 * hora y personas; Recepción confirma, porque el rato solo se registra al llegar. Textos en minúsculas y sin tildes.
 */
const CACHE_MS = 60_000;
const money = (n) => '$' + Number(n).toLocaleString('es-CO');
const people = (n) => `${n} ${n === 1 ? 'persona' : 'personas'}`;

const ASKS = /\b(?:(?:el|los|un|unos|de|por|para|servicio) rat(?:o|os|ico|icos)|ratos|rato de|(?:3|tres) horas|por horas?|(?:unas|pocas|solo) horas)\b/;
// «En un rato llego», «hace rato», «me demoro 3 horas»: hablan de tiempo, no del servicio.
const JUST_TIME = /\b(?:en|hace|dentro de|desde hace|faltan?|tard\w+|demor\w+|esper\w+)(?: (?:como|unas?|un|mas|de|el))* (?:rat\w+|(?:3|tres|pocas)? ?horas?)\b/;
const TIME = /\b(?:a las? (?:\d{1,2}|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)|\d{1,2}(?::\d{2})? ?(?:am|pm|a\.? ?m|p\.? ?m)|ahora|ahorita|ya mismo|mediodia)\b/;
const OTHER_DAY = /\b(?:manana|pasado|lunes|martes|miercoles|jueves|viernes|sabado|domingo|semana|\d{1,2} de [a-z]+)\b/;
const FULL_STAY = /\b(?:noches?|amanecer|del? \d{1,2} al? \d{1,2}|estadia completa)\b/;
const NUMBERS = { una: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5 };

const asksShortStay = (t) => ASKS.test(t) && !JUST_TIME.test(t);

function guestsIn(t) {
  const found = /\b(\d{1,2}|una?|dos|tres|cuatro|cinco) (?:personas?|adultos?|huespedes)\b/.exec(t)
    || /\b(?:somos|seriamos|para) (\d{1,2}|dos|tres|cuatro|cinco)\b(?! (?:horas?|de\b|am\b|pm\b))/.exec(t);
  if (found) {
    const n = NUMBERS[found[1]] || Number(found[1]);
    return n >= 1 && n <= 20 ? n : null;
  }
  if (/\b(?:mi (?:pareja|novi[oa]|espos[oa])|en pareja|una pareja)\b/.test(t)) return 2;
  return /\b(?:yo solo|yo sola|solo yo|para mi sol[oa])\b/.test(t) ? 1 : null;
}

/** Respuesta a la pregunta «¿a qué hora y cuántas personas?». Otra cosa la atiende el flujo normal. */
const givesDetails = (t) => !FULL_STAY.test(t) && !/^no\b/.test(t) && (TIME.test(t) || guestsIn(t) !== null || /^\d{1,2}(?::\d{2})?\b/.test(t));

function priceText({ price, companion }, guests) {
  const rule = 'Si te pasas de las 3 horas se cobra la estadía completa.';
  if (guests > 1 && companion) return `El rato de 3 horas para ${people(guests)} vale ${money(price + companion * (guests - 1))}. ${rule}`;
  return `El rato de 3 horas vale ${money(price)}${companion && guests !== 1 ? ` para una persona y ${money(companion)} más por cada acompañante` : ''}. ${rule}`;
}

/** fetchPrices() lee los valores vigentes. Guarda el resultado un minuto, también si falla, para no frenar el chat. */
function createShortStay({ fetchPrices, quote = null, dates = null, now = Date.now }) {
  let cached = null;
  let until = 0;

  async function prices() {
    if (now() < until) return cached;
    try {
      const data = await fetchPrices();
      const price = Number(data?.shortStay);
      const companion = Number(data?.companion);
      // Los valores de ejemplo nunca se muestran como reales.
      cached = data?.example === false && Number.isInteger(price) && price > 0
        ? { price, companion: Number.isInteger(companion) && companion > 0 ? companion : null } : null;
    } catch (err) {
      console.warn('[Ratos] Precio no disponible:', err.code || err.name);
      cached = null;
    }
    until = now() + CACHE_MS;
    return cached;
  }

  /** El rato ocupa la noche de hoy: sin habitación libre esta noche no se puede dar. Ante la duda decide Recepción. */
  async function fullToday(guests) {
    if (!quote || !dates) return false;
    try {
      const { today, tomorrow } = dates();
      const data = await quote(today, tomorrow, guests || 1);
      return Array.isArray(data.rateOptions) && data.rateOptions.length === 0;
    } catch {
      return false;
    }
  }

  return {
    prices,
    /** null: no aplica. { reply } responde; { reply, details: true } además deja el chat a Recepción; { missing } no hay precio. */
    async answer(conversation, text) {
      const answering = conversation.awaiting === 'short_stay';
      if (answering) conversation.awaiting = null;
      const asks = asksShortStay(text);
      if (!asks && !(answering && givesDetails(text))) return null;
      const current = await prices();
      if (!current) return { missing: true };
      const guests = guestsIn(text);
      if (!OTHER_DAY.test(text) && await fullToday(guests)) {
        return { reply: `Qué pena, para hoy no me queda habitación${guests > 1 ? ` para ${people(guests)}` : ''}. ¿Te sirve otro día?` };
      }
      if (answering || TIME.test(text)) {
        const lead = asks || (guests > 1 && current.companion) ? priceText(current, guests) + ' ' : '';
        return { details: true, reply: `${lead}Ya le pasé tus datos a recepción y por aquí mismo te confirman la habitación.` };
      }
      conversation.awaiting = 'short_stay';
      return { reply: `Claro que sí. ${priceText(current, guests)} ${guests ? '¿A qué hora vendrías?' : '¿A qué hora vendrías y cuántas personas serían?'}` };
    },
  };
}

module.exports = { createShortStay, asksShortStay, guestsIn, givesDetails };
