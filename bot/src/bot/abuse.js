'use strict';
/** Antispam: mensajes repetidos, ráfagas y pausas de 1 hora que sobreviven a un reinicio. */
const { createHash } = require('node:crypto');

const MINUTE = 60_000;
const PAUSE_MS = 60 * MINUTE;
const COLLECTION = 'support_blocks';

function senderKey(jid, phone) {
  const identity = phone ? `phone:${phone}` : String(jid).replace(/:\d+@/, '@');
  return createHash('sha256').update(identity).digest('hex');
}

function createAbuseGuard({ store, maxPerMinute = 18, maxRepeats = 5 }) {
  const blocks = new Map();
  const sessions = new Map();
  let nextCleanup = 0;

  async function restore() {
    try {
      for (const b of await store.where(COLLECTION, 'blocked_until', '>', Date.now(), 500)) blocks.set(b.id, b.blocked_until);
    } catch (err) {
      console.warn('[Antispam] No se pudieron restaurar las pausas:', err.code || err.name);
    }
  }

  function isPaused(key, now = Date.now()) { return (blocks.get(key) || 0) > now; }

  async function pause(key, until) {
    blocks.set(key, until);
    await store.set(COLLECTION, key, { blocked_until: until }).catch((err) => console.warn('[Antispam] Pausa no sincronizada:', err.code || err.name));
  }

  async function unblock(key) { blocks.delete(key); await store.remove(COLLECTION, key); }

  async function accept(key, id, signature, now = Date.now()) {
    if (now >= nextCleanup) {
      nextCleanup = now + MINUTE;
      for (const [k, until] of blocks) if (until <= now) blocks.delete(k);
      for (const [k, s] of sessions) if (now - s.lastSeen >= 5 * MINUTE) sessions.delete(k);
    }
    if (isPaused(key, now)) return false;
    let state = sessions.get(key);
    if (!state) { state = { lastSeen: now, recent: new Map() }; sessions.set(key, state); }
    for (const [mid, e] of state.recent) if (now - e.time >= MINUTE) state.recent.delete(mid);
    if (state.recent.has(id)) return false;
    state.lastSeen = now;
    state.recent.set(id, { time: now, signature });
    const repeats = signature ? [...state.recent.values()].filter((e) => now - e.time < 30_000 && e.signature === signature).length : 0;
    if (state.recent.size >= maxPerMinute || repeats >= maxRepeats) {
      sessions.delete(key);
      await pause(key, now + PAUSE_MS);
      return false;
    }
    return true;
  }

  return { accept, isPaused, restore, unblock, list: () => [...blocks].map(([key, until]) => ({ key, blocked_until: until })) };
}

module.exports = { createAbuseGuard, senderKey };
