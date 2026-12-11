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

/**
 * liveRooms (opcional): función que trae las habitaciones y tarifas del sistema del hotel. Si responde,
 * reemplaza las del archivo; si falla o no trae ninguna, se conserva la última lectura buena (nunca se inventan tarifas).
 *
 * Rendimiento: solo una lectura a la vez. Con datos vencidos se responde con ellos y se actualizan en segundo
 * plano, así un mensaje nunca espera la consulta al sitio del hotel (salvo la primera vez).
 */
function createFactsReader({ store, file, liveRooms = null, now = Date.now }) {
  let cache = null;
  let cachedAt = 0;
  let lastLive = null;
  let lastBase = {};
  let loading = null;

  function readBase() {
    if (!file || !fs.existsSync(file)) return {};
    try {
      lastBase = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      // Un error al editar el archivo no deja al bot sin respuestas: se usan los últimos datos válidos.
      console.warn('[Datos] El archivo de datos del hotel no es un JSON válido:', err.name);
    }
    return lastBase;
  }

  async function load() {
    const base = readBase();
    let remote = null;
    try { remote = store ? await store.get('hotel', 'facts') : null; } catch (err) {
      console.warn('[Datos] No se pudieron leer los datos remotos del hotel:', err.code || err.name);
    }
    if (liveRooms) {
      try {
        const live = await liveRooms();
        if (live.length || !lastLive) lastLive = live;
      } catch (err) {
        console.warn('[Datos] No se pudieron leer las tarifas del sistema del hotel:', err.code || err.name);
      }
    }
    const merged = { ...base, ...(remote || {}) };
    if (lastLive) merged.rooms = lastLive;
    const next = stripPending(merged) || {};
    if (!next.name) next.name = 'Hotel Terranova';
    cache = next;
    cachedAt = now();
    return cache;
  }

  function refresh() {
    if (!loading) loading = load().finally(() => { loading = null; });
    return loading;
  }

  return async function getFacts() {
    if (cache && now() - cachedAt < CACHE_MS) return cache;
    if (cache) {
      refresh().catch(() => {});
      return cache;
    }
    return refresh();
  };
}

module.exports = { createFactsReader, stripPending };
