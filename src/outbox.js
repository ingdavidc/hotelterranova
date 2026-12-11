'use strict';
/**
 * Cola de mensajes salientes (respuestas de recepción, avisos al personal). Reintentos con espera creciente,
 * vencimiento y un ID de mensaje derivado del documento para no enviar dos veces el mismo.
 */
const { createHash, randomUUID } = require('node:crypto');
const { STATUS } = require('./bot/cases');

const COLLECTION = 'outbox';

function createOutbox({ store, send, canSend, isPaused = () => false, pollMs = 120_000, maxAttempts = 6, now = Date.now }) {
  const accepted = new Map();
  let interval = null;
  let running = null;
  let again = false;

  /** pauseKey: clave antispam del destinatario (la misma con la que llegan sus mensajes), si se conoce. */
  async function enqueue({ target, message, caseId = '', status = '', pauseKey = '', ttlMs = 24 * 3600_000, id = randomUUID() }) {
    if (!target || !String(message || '').trim()) throw Object.assign(new Error('Destino y mensaje son obligatorios'), { status: 400 });
    if (status && !STATUS.has(status)) throw Object.assign(new Error('Estado inválido'), { status: 400 });
    await store.create(COLLECTION, id, {
      target: String(target), message: String(message).trim().slice(0, 4000), case_id: caseId, status, pause_key: String(pauseKey || ''),
      sent: false, attempts: 0, created_at: new Date(now()).toISOString(), expires_at: new Date(now() + ttlMs).toISOString(),
    });
    kick();
    return id;
  }

  async function finishCase(doc) {
    if (!doc.case_id) return;
    const record = await store.get('cases', doc.case_id);
    if (!record) return;
    const at = new Date(now()).toISOString();
    const patch = { admin_notes: [record.admin_notes, `[WhatsApp ${at}] ${doc.message}`].filter(Boolean).join('\n'), updated_at: at };
    if (doc.status) patch.status = doc.status;
    await store.set('cases', doc.case_id, patch);
  }

  async function runOnce() {
    if (!canSend()) return;
    for (const [id, at] of accepted) if (now() - at >= 30 * 60_000) accepted.delete(id);
    const rows = await store.where(COLLECTION, 'sent', '==', false, 15);
    for (const doc of rows) {
      if (Date.parse(doc.expires_at || '') < now()) {
        await store.set(COLLECTION, doc.id, { sent: true, failed: true, failed_reason: 'vencido' }).catch(() => {});
        continue;
      }
      if ((Date.parse(doc.next_attempt_at || '') || 0) > now()) continue;
      if (isPaused(doc.target, doc.pause_key)) continue;
      try {
        if (!accepted.has(doc.id)) {
          const messageId = '3EB0' + createHash('sha256').update(doc.id).digest('hex').slice(0, 18).toUpperCase();
          await send(doc.target, doc.message, { messageId });
          accepted.set(doc.id, now());
        }
        await store.set(COLLECTION, doc.id, { sent: true, sent_at: new Date(now()).toISOString() });
        accepted.delete(doc.id);
        await finishCase(doc).catch((err) => console.warn('[Cola] Solicitud no actualizada:', err.code || err.name));
      } catch (err) {
        console.warn('[Cola] Envío fallido:', err.message);
        const used = Number(doc.attempts || 0) + 1;
        const patch = used >= maxAttempts
          ? { attempts: used, sent: true, failed: true, failed_reason: 'intentos agotados' }
          : { attempts: used, next_attempt_at: new Date(now() + Math.min(60_000 * 2 ** used, 30 * 60_000)).toISOString() };
        await store.set(COLLECTION, doc.id, patch).catch(() => {});
      }
    }
  }

  /**
   * Una sola revisión a la vez. Si llega otra petición mientras corre (un enqueue y el intervalo), se repite
   * al terminar: así dos revisiones nunca leen el mismo pendiente y lo envían dos veces.
   */
  function processOnce() {
    if (running) { again = true; return running; }
    running = (async () => {
      try {
        do { again = false; await runOnce(); } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  function kick() { processOnce().catch((err) => console.warn('[Cola] Revisión fallida:', err.code || err.name)); }
  function start() { stop(); kick(); interval = setInterval(kick, pollMs); interval.unref?.(); }
  function stop() { if (interval) clearInterval(interval); interval = null; }

  return { enqueue, processOnce, kick, start, stop };
}

module.exports = { createOutbox };
