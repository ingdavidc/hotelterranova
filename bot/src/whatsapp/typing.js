'use strict';
/** Muestra "escribiendo…" mientras se prepara la respuesta y la entrega a un ritmo humano. */

const MIN_MS = 1500;
const MAX_MS = 6000;
const PER_CHAR_MS = 30;

const typingMs = (text) => Math.min(MAX_MS, MIN_MS + String(text).length * PER_CHAR_MS);

/** El tiempo que tarde la respuesta cuenta dentro de la pausa. Si falla el aviso, la respuesta sale igual. */
async function withTyping(sock, jid, produce, { now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const presence = async (type) => { try { await sock.sendPresenceUpdate(type, jid); } catch { /* solo es un aviso */ } };
  const startedAt = now();
  await presence('composing');
  try {
    const reply = await produce();
    const wait = typingMs(reply) - (now() - startedAt);
    if (wait > 0) await sleep(wait);
    return reply;
  } finally {
    await presence('paused');
  }
}

module.exports = { withTyping, typingMs };
