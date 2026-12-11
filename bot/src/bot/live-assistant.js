'use strict';
/**
 * Datos del asistente que Administración edita en el panel del hotel (Asistente WhatsApp):
 * contacto, horarios, servicios, medios de pago y políticas. Solo lectura, GET público, sin claves.
 * Devuelve null mientras el panel no tenga nada guardado: entonces rige data/hotel.json.
 */

const TIMEOUT_MS = 8000;
const TEXT_KEYS = ['receptionPhone', 'address', 'city', 'howToArrive', 'checkIn', 'checkOut'];
const LIST_KEYS = ['services', 'paymentMethods'];
const POLICY_KEYS = ['reservation', 'cancellation', 'children', 'pets', 'smoking'];

const str = (value) => (typeof value === 'string' ? value.trim().slice(0, 600) : '');

/** Solo los campos conocidos y con el tipo correcto; lo demás se ignora. */
function sanitize(settings) {
  const out = {};
  for (const key of TEXT_KEYS) out[key] = str(settings[key]);
  for (const key of LIST_KEYS) out[key] = Array.isArray(settings[key]) ? settings[key].map(str).filter(Boolean).slice(0, 20) : [];
  const policies = settings.policies && typeof settings.policies === 'object' ? settings.policies : {};
  out.policies = Object.fromEntries(POLICY_KEYS.map((key) => [key, str(policies[key])]));
  return out;
}

function createLiveAssistant({ baseUrl, fetchImpl = globalThis.fetch }) {
  if (!baseUrl) return null;
  const url = baseUrl.replace(/\/+$/, '') + '/api/public/assistant';
  return async function getLiveAssistant() {
    const res = await fetchImpl(url, { method: 'GET', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    // 404: el sitio aún no tiene la pantalla publicada. Se usa el archivo sin alarma.
    if (res.status === 404) return null;
    if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { code: 'HTTP_' + res.status });
    const data = await res.json();
    if (!data || !data.version || !data.settings || typeof data.settings !== 'object') return null;
    return sanitize(data.settings);
  };
}

module.exports = { createLiveAssistant, sanitize };
