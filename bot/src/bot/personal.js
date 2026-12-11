'use strict';
/**
 * Atención personalizada para huéspedes conocidos (el panel del hotel los reconoce por el teléfono de su ficha).
 * Las respuestas se arman aquí, sin IA: el nombre, la habitación y la clave Wi-Fi nunca se envían a Gemini.
 * Entrada en minúsculas y sin tildes (normalize).
 */

const WIFI = /\b(?:wi ?-?fi|internet|clave de (?:la )?red|contrasena de (?:la )?red|clave del wifi|pin)\b/;
const MY_STAY = /\b(?:mi (?:habitacion|cuarto|reserva|estadia|salida|check ?-?out)|hasta cuando (?:me quedo|estoy|tengo)|cuando (?:salgo|me voy|es mi salida)|que (?:dia|fecha) (?:salgo|me voy)|en que habitacion (?:estoy|quede))\b/;

const longDate = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function firstName(name) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  return first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : '';
}

function formatDay(isoDate) {
  const date = new Date(String(isoDate) + 'T12:00:00Z');
  return Number.isNaN(date.getTime()) ? '' : longDate.format(date);
}

/** Respuesta directa a preguntas sobre la propia estadía, o null si no aplica. */
function personalReply(description, guest, facts = {}) {
  const stay = guest?.stay;
  if (!stay) return null;
  const name = firstName(guest.name);
  const lead = name ? name + ', ' : '';
  if (WIFI.test(description) && stay.wifiPin) {
    return `${lead}la red Wi-Fi es *${stay.wifiNetwork || 'Terranova_Guest'}* y tu clave es *${stay.wifiPin}*.`;
  }
  if (MY_STAY.test(description)) {
    const day = formatDay(stay.checkOut);
    const until = facts.checkOut ? ` hasta las ${facts.checkOut}` : '';
    return `${lead}estás en la habitación *${stay.room}*${stay.category ? ` (${stay.category})` : ''}.`
      + (day ? ` Tu salida está prevista para el ${day}${until}`.replace(/\.?$/, '.') : '');
  }
  return null;
}

/** En el primer mensaje, saluda por el nombre y reconoce a quien vuelve. */
function greet(reply, guest) {
  const name = firstName(guest?.name);
  if (!name || reply.includes(name)) return reply;
  const back = guest.stay ? '' : guest.previousStays > 0 ? ' Qué gusto tenerte de nuevo.' : '';
  if (/^¡Hola!/.test(reply)) return reply.replace(/^¡Hola!/, `¡Hola, ${name}!${back}`);
  return `Hola, ${name}.${back} ${reply}`;
}

module.exports = { personalReply, greet, firstName };
