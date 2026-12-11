'use strict';
/**
 * Datos del hotel: archivo data/hotel.json y, si existe, el documento hotel/facts de la base de datos
 * (editable sin desplegar). Caché de 5 minutos para gastar pocas lecturas.
 * Todo valor que aún diga "[COMPLETAR]" se elimina: el bot nunca lo muestra ni la IA lo ve.
 */
const fs = require('node:fs');

const PENDING = /\[COMPLETAR\]/i;
const CACHE_MS = 5 * 60_000;

function stripPending(value) {
  if (typeof value === 'string') return PENDING.test(value) || !value.trim() ? undefined : value.trim();
  if (Array.isArray(value)) {
    const items = value.map(stripPending).filter((v) => v !== undefined);
    return items.length ? items : undefined;
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const clean = stripPending(v);
      if (clean !== undefined) out[k] = clean;
    }
    // Una habitación sin nombre no sirve.
    if ('capacity' in value && !out.name) return undefined;
    return Object.keys(out).length ? out : undefined;
  }
  return value;
}

function createFactsReader({ store, file, now = Date.now }) {
  let cache = null;
  let cachedAt = 0;
  return async function getFacts() {
    if (cache && now() - cachedAt < CACHE_MS) return cache;
    const base = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    let remote = null;
    try { remote = store ? await store.get('hotel', 'facts') : null; } catch (err) {
      console.warn('[Datos] No se pudieron leer los datos remotos del hotel:', err.code || err.name);
    }
    cache = stripPending({ ...base, ...(remote || {}) }) || {};
    if (!cache.name) cache.name = 'Hotel Terranova';
    cachedAt = now();
    return cache;
  };
}

module.exports = { createFactsReader, stripPending };
