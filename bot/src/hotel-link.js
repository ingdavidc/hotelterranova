'use strict';
/**
 * Enlace con el panel del hotel (POST /api/bot con HOTEL_BOT_TOKEN).
 * - Cada mensaje de un huésped queda en la Bandeja WhatsApp del panel.
 * - Si Recepción tomó el chat, el bot no responde; antes de enviar, el panel autoriza la respuesta.
 * - Latido cada pocos segundos: estado y QR de la conexión, órdenes de reinicio o cambio de número,
 *   y cola de respuestas escritas por Recepción.
 * Solo toca conversaciones, el estado de la conexión y propuestas de reserva que una persona debe autorizar:
 * nunca habitaciones, tarifas ni reservas.
 * Si el panel no responde, el bot sigue atendiendo (mejor responder que dejar al huésped sin respuesta).
 */
const { randomUUID } = require('node:crypto');

const TIMEOUT_MS = 8000;
const SYNC_MS = 4000;
const MAX_TEXT = 4096;

/** Sin caracteres de control ni emojis partidos: la base rechazaría el mensaje y no llegaría a la Bandeja. */
const clean = (value, max) => String(value || '').slice(0, max).toWellFormed()
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

/** Traduce el estado interno de Baileys al del panel. */
function linkStatus(status) {
  if (status.status === 'connected') return { status: 'connected' };
  if (status.status === 'qr_ready' && status.qr) return { status: 'qr', qr: status.qr };
  if (status.status === 'connecting') return { status: 'starting' };
  if (status.status === 'disabled') return { status: 'stopped', detail: 'WhatsApp desactivado en la configuración del bot.' };
  if (status.lastError) return { status: 'stopped', detail: String(status.lastError).slice(0, 200) };
  return { status: 'disconnected' };
}

function createHotelLink({ baseUrl, token, fetchImpl = globalThis.fetch, syncMs = SYNC_MS, log = console }) {
  if (!baseUrl || !token) return null;
  const url = baseUrl.replace(/\/+$/, '') + '/api/bot';
  let bot = null;
  let timer = null;
  let running = false;
  let lastCommand = null;      // orden ya ejecutada, pendiente de confirmar
  let reportLoggedOut = false;
  const acks = new Map();      // messageId -> ok, pendientes de confirmar
  const sent = new Set();      // mensajes de Recepción ya enviados (evita duplicar si se pierde la confirmación)

  async function call(op, data) {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ op, ...data }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(body?.error || 'HTTP ' + res.status), { code: 'HTTP_' + res.status });
    return body;
  }

  async function syncOnce() {
    const state = bot.status();
    const current = reportLoggedOut ? { status: 'logged_out' } : linkStatus(state);
    const ackList = [...acks].slice(0, 50).map(([messageId, ok]) => ({ messageId, ok }));
    const result = await call('sync', {
      ...current, phone: state.botPhone || '', ...(lastCommand && { commandDone: lastCommand }), acks: ackList,
    });
    for (const { messageId } of ackList) acks.delete(messageId);
    if (lastCommand && result.command?.id !== lastCommand) { lastCommand = null; reportLoggedOut = false; }

    const command = result.command;
    if (command && command.id !== lastCommand) {
      lastCommand = command.id;
      log.log(`[Panel] Orden recibida: ${command.action === 'logout' ? 'cambiar de número' : 'reiniciar conexión'}.`);
      if (command.action === 'logout') { reportLoggedOut = true; await bot.logout(); } else await bot.restart();
      return;
    }

    for (const item of result.outbox || []) {
      if (sent.has(item.messageId)) { acks.set(item.messageId, true); continue; }
      if (!bot.isConnected()) break;
      try {
        // La bienvenida va al celular de la ficha: puede no tener WhatsApp.
        if (await bot.hasWhatsApp?.(item.chatKey) === false) throw Object.assign(new Error('Sin WhatsApp'), { code: 'SIN_WHATSAPP' });
        await bot.send(item.chatKey, item.body);
        sent.add(item.messageId);
        acks.set(item.messageId, true);
      } catch (err) {
        log.warn('[Panel] Respuesta de Recepción no enviada:', err.code || err.name);
        acks.set(item.messageId, false);
      }
    }
    if (sent.size > 500) sent.clear();
  }

  function loop() {
    timer = setTimeout(async () => {
      try { await syncOnce(); } catch (err) { log.warn('[Panel] Sin conexión con el panel del hotel:', err.code || err.name); }
      if (running) loop();
    }, syncMs);
  }

  return {
    /** Arranca el latido. `whatsapp` es el bot: status, isConnected, send, restart, logout. */
    start(whatsapp) {
      bot = whatsapp;
      if (running) return;
      running = true;
      loop();
    },
    stop() { running = false; if (timer) clearTimeout(timer); },
    syncOnce: () => syncOnce(),

    /** Registra el mensaje del huésped. Devuelve { id, status, revision, duplicate }. */
    inbound({ chatKey, phone, name, text, externalId }) {
      const body = clean(text, MAX_TEXT).trim() || '(Mensaje sin texto: imagen, audio, ubicación u otro)';
      return call('inbound', {
        chatKey, phone: /^\d{6,15}$/.test(phone || '') ? phone : '', name: clean(name, 80),
        text: body, externalId: String(externalId).slice(0, 128),
      });
    },

    /** ¿Puede el bot enviar esta respuesta? Solo si conserva el chat en la misma revisión. */
    async authorize({ id, revision, body }) {
      const requestId = randomUUID();
      const data = { id, revision, body: clean(body, MAX_TEXT), requestId };
      try {
        return await call('reply', data);
      } catch (err) {
        // Un solo reintento con la misma clave: si el primero llegó, el panel lo reconoce y no duplica.
        if (err.code && /^HTTP_4/.test(err.code)) throw err;
        return call('reply', data);
      }
    },

    /** Deja una reserva lista para que Recepción la autorice. La misma requestId no la duplica. */
    propose(data) { return call('propose', data); },

    /** Valores vigentes del rato y del acompañante. */
    prices() { return call('prices', {}); },

    /** Pide que Recepción atienda el chat (reserva, queja o el huésped pidió una persona). */
    escalate(id) { return call('escalate', { id }); },
  };
}

module.exports = { createHotelLink, linkStatus };
