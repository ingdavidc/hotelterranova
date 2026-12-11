'use strict';
/** Respuestas fijas (sin IA) y validación de las respuestas que redacta la IA. */
const { normalize } = require('./text');

const HYPOTHETICAL = /\b(?:que (?:hago|pasaria) si|en caso de que|supongamos que)\b/;

function money(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? `$${n.toLocaleString('es-CO')}` : '';
}

function askReception(facts) {
  return facts.receptionPhone
    ? `Ese dato te lo confirma recepción al ${facts.receptionPhone}.`
    : 'Ese dato te lo confirma recepción.';
}

function fixedReplies(facts) {
  const name = facts.name || 'Hotel Terranova';
  const p = facts.policies || {};
  const rooms = (facts.rooms || []).map((r) => {
    const price = money(r.pricePerNightCOP);
    return `${r.name}${r.capacity ? ` (hasta ${r.capacity} personas)` : ''}${price ? `: ${r.priceFrom ? 'desde ' : ''}${price} por noche` : ''}`;
  });
  const place = [facts.address, facts.city].filter(Boolean).join(', ');
  const policyText = [p.reservation, p.cancellation, p.children, p.pets, p.smoking].filter(Boolean).join(' ');
  return {
    greeting: `¡Hola! Bienvenido a ${name}. Soy su asistente virtual. ¿En qué te puedo ayudar?`,
    thanks: `Con mucho gusto. Aquí estoy si necesitas algo de ${name}.`,
    scope: `Con gusto te ayudo con ${name}: habitaciones, reservas, servicios, ubicación o una solicitud. ¿Qué necesitas?`,
    empty: 'Con gusto te ayudo. Escríbeme tu consulta en un mensaje de texto, por favor.',
    clarify: '¿Me cuentas un poco más sobre lo que necesitas del hotel?',
    rooms: rooms.length ? `Tenemos: ${rooms.join('; ')}. ¿Para qué fechas y cuántas personas?` : askReception(facts),
    checkin: facts.checkIn || facts.checkOut
      ? [facts.checkIn && `El check-in es desde ${facts.checkIn}.`, facts.checkOut && `El check-out es hasta ${facts.checkOut}.`].filter(Boolean).join(' ')
      : askReception(facts),
    services: facts.services?.length ? `En ${name} contamos con: ${facts.services.join(', ')}.` : askReception(facts),
    location: place ? `Estamos en ${place}.${facts.howToArrive ? ` ${facts.howToArrive}` : ''}` : askReception(facts),
    payment: facts.paymentMethods?.length ? `Puedes pagar con: ${facts.paymentMethods.join(', ')}.` : askReception(facts),
    policies: policyText || askReception(facts),
    askReservation: 'Con gusto te ayudo con la reserva. ¿Para qué fechas, cuántas personas y qué tipo de habitación?',
    askReport: 'Lamento el inconveniente. ¿Me cuentas qué pasó para registrarlo y que el equipo lo atienda?',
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

const CLAIMS = /\b(?:reserv[eé]|confirm[eé]|cobr[eé]|cancel[eé]|registr[eé]|reembols[eé]|aprob[eé]|verifiqu[eé]|bloque[eé])\s+(?:tu|el|la|su|tus|sus)\b/i;
const SENSITIVE_ASK = /\b(?:numero de (?:tu |la )?tarjeta|cvv|contrasena|clave)\b/;

function usableReply(reply, facts) {
  if (!reply || !reply.trim() || reply.length > 650) return false;
  const links = reply.match(/(?:https?:\/\/|\bwww\.)[^\s)]+/gi) || [];
  const allowed = facts.officialUrl ? facts.officialUrl.replace(/\/+$/, '') : null;
  if (links.some((url) => !allowed || url.replace(/[.,]+$/, '').replace(/\/+$/, '') !== allowed)) return false;
  return !CLAIMS.test(reply) && !SENSITIVE_ASK.test(normalize(reply));
}

module.exports = { fixedReplies, fallbackIntent, usableReply, HYPOTHETICAL };
