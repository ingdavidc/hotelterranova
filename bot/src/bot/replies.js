'use strict';
/** Respuestas fijas (sin IA) y validación de las respuestas que redacta la IA. */
const { normalize } = require('./text');

const HYPOTHETICAL = /\b(?:que (?:hago|pasaria) si|en caso de que|supongamos que)\b/;

function money(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? `$${n.toLocaleString('es-CO')}` : '';
}

/** Dato que no está cargado. Solo promete avisar si el chat queda de verdad en manos de Recepción. */
function missingReply(facts, handedOff) {
  if (handedOff) return 'Dame un momento, confirmo ese dato bien aquí en recepción y te aviso.';
  return facts.receptionPhone
    ? `Ese dato te lo confirman en recepción, al ${facts.receptionPhone}.`
    : 'Ese dato te lo confirman en recepción.';
}

/** Textos sin negritas ni listas. Un tema en null significa que el hotel aún no cargó ese dato. */
function joinList(items) {
  return items.length > 1 ? items.slice(0, -1).join(', ') + ' y ' + items.at(-1) : items.join('');
}

function fixedReplies(facts) {
  const name = facts.name || 'Hotel Terranova';
  const p = facts.policies || {};
  const rooms = (facts.rooms || []).map((r) => {
    const price = money(r.pricePerNightCOP);
    return `${r.name}${r.capacity ? ` (hasta ${r.capacity} personas)` : ''}${price ? `: ${r.priceFrom ? 'desde ' : ''}${price} por noche${r.companionPerNightCOP ? ` para una persona, más ${money(r.companionPerNightCOP)} por cada acompañante` : ''}` : ''}`;
  });
  const place = [facts.address, facts.city].filter(Boolean).join(', ');
  const policyText = [p.reservation, p.cancellation, p.children, p.pets, p.smoking].filter(Boolean).join(' ');
  return {
    greeting: `¡Hola! Te escribes con ${name}, ¿en qué te ayudo?`,
    thanks: 'Con mucho gusto. Quedo pendiente por si necesitas algo más.',
    scope: `Por aquí te ayudo con lo que necesites de ${name}. ¿Buscas habitación o tienes alguna duda del hotel?`,
    empty: 'Por aquí solo puedo leer texto, ¿me lo escribes, por favor?',
    clarify: '¿Me cuentas un poquito más de lo que necesitas?',
    rooms: rooms.length ? `Claro que sí, tenemos ${joinList(rooms)}. ¿Para qué fecha la buscas y cuántas personas serían?` : null,
    checkin: facts.checkIn || facts.checkOut
      ? [facts.checkIn && `Puedes entrar desde las ${facts.checkIn}.`, facts.checkOut && `La salida es hasta las ${facts.checkOut}.`].filter(Boolean).join(' ')
      : null,
    services: facts.services?.length ? `Claro que sí, aquí tienes ${joinList(facts.services)}.` : null,
    location: place ? `Estamos en ${place}.${facts.howToArrive ? ` ${facts.howToArrive}` : ''}` : null,
    payment: facts.paymentMethods?.length ? `Puedes pagar con ${joinList(facts.paymentMethods)}.` : null,
    policies: policyText || null,
    askReservation: 'Claro que sí. ¿Para qué fechas la buscas y cuántas personas serían?',
    askReport: 'Qué pena contigo. ¿Me cuentas qué pasó para que lo atiendan?',
  };
}

/** Clasificador de respaldo por si la IA no está disponible. Texto en minúsculas y sin tildes. */
function fallbackIntent(message, conversation) {
  const t = normalize(message);
  if (/^(?:hola|buenas|buenos dias|buenas tardes|buenas noches|menu)[!. ]*$/.test(t)) return { topic: 'greeting' };
  if (/^(?:muchas )?gracias[!. ]*$/.test(t)) return { topic: 'greeting', thanks: true };
  if (/\b(?:estado (?:de|del)|como (?:va|sigue)) .*\b(?:solicitud|reserva|queja|reclamo|caso)\b/.test(t)) return { topic: 'case_status' };
  const hypothetical = HYPOTHETICAL.test(t);
  const incident = /\b(?:no (?:funciona|sirve|hay|prende|llega|calienta|enfria)|sucia?o?s?|ruido|danad[oa]|mal servicio|me cobraron|grosero)\b/.test(t);
  if (incident && !hypothetical) return { topic: 'report', evidence: message };
  if (/\b(?:queja|reclamo|pqrs|sugerencia|peticion)\b/.test(t) || conversation.awaiting === 'report') return { topic: 'report', evidence: conversation.awaiting === 'report' && message.length >= 8 ? message : '' };
  const datesAndGuests = /\b(?:del? \d{1,2}|\d{1,2} (?:al|de) \w+)\b/.test(t) && /\b(?:personas?|adultos?|huespedes|ninos?|habitacion\w*)\b/.test(t);
  if (/\b(?:reserv\w*|disponibilidad|disponible|cupo|hospedar\w*|alojar\w*|quedarnos|noches?)\b/.test(t) || datesAndGuests || conversation.awaiting === 'reservation') {
    return { topic: 'reservation', evidence: /\d/.test(t) ? message : '' };
  }
  if (/\b(?:check ?-?in|check ?-?out|hora de (?:entrada|salida|llegada)|a que hora)\b/.test(t)) return { topic: 'checkin' };
  if (/\b(?:habitacion\w*|cuartos?|suites?|tarifas?|precios?|cuesta|valor|camas?)\b/.test(t)) return { topic: 'rooms' };
  if (/\b(?:ubicacion|direccion|donde (?:queda\w*|estan|se encuentra\w*)|como llego|llegar)\b/.test(t)) return { topic: 'location' };
  if (/\b(?:pagos?|pagar|tarjetas?|efectivo|transferencia|nequi|daviplata|anticipo|abono)\b/.test(t)) return { topic: 'payment' };
  if (/\b(?:mascotas?|perros?|gatos?|ninos?|cancel\w*|politicas?|fumar)\b/.test(t)) return { topic: 'policies' };
  if (/\b(?:wifi|desayuno|piscina|parqueadero|restaurante|servicios?|aire|lavanderia|gimnasio|toallas?)\b/.test(t)) return { topic: 'services' };
  return { topic: 'out_of_scope' };
}

const CLAIMS = /\b(?:reserv[eé]|apart[eé]|confirm[eé]|cobr[eé]|cancel[eé]|registr[eé]|reembols[eé]|aprob[eé]|verifiqu[eé]|bloque[eé])\s+(?:tu|el|la|su|tus|sus)\b/i;
// Sin consultar las fechas no se puede afirmar que hay cupo.
const AVAILABILITY_CLAIM = /(?:(?:^si|\bsí),? (?:hay|tenemos|nos quedan?)|\btenemos|\bnos quedan?)\s+(?:cupos?|disponib\w*|(?:una |\d+ )?habitaci\S+ (?:libre|disponible)s?)/i;
// El asistente puede no anunciarse, pero nunca niega lo que es.
const HUMAN_CLAIM = /\b(?:no soy (?:un |una )?(?:bot|robot|ia|maquina|asistente|inteligencia)|soy (?:un |una )?(?:persona|human[oa]|recepcionista)|soy real)\b/;
const SENSITIVE_ASK = /\b(?:numero de (?:tu |la )?tarjeta|cvv|contrasena|clave)\b/;

function usableReply(reply, facts) {
  if (!reply || !reply.trim() || reply.length > 650) return false;
  const links = reply.match(/(?:https?:\/\/|\bwww\.)[^\s)]+/gi) || [];
  const allowed = facts.officialUrl ? facts.officialUrl.replace(/\/+$/, '') : null;
  if (links.some((url) => !allowed || url.replace(/[.,]+$/, '').replace(/\/+$/, '') !== allowed)) return false;
  return !CLAIMS.test(reply) && !AVAILABILITY_CLAIM.test(reply)
    && !SENSITIVE_ASK.test(normalize(reply)) && !HUMAN_CLAIM.test(normalize(reply));
}

/** Quita el formato que delata a un bot: negritas, viñetas y encabezados. */
function plainText(reply) {
  return String(reply || '')
    .replace(/^[ \t]*(?:#{1,6}|[-*•]|\d{1,2}[.)])[ \t]+/gm, '')
    .replace(/\*+([^*\n]+)\*+/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = { fixedReplies, missingReply, fallbackIntent, usableReply, plainText, HYPOTHETICAL };
