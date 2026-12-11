'use strict';
/**
 * Respaldo de la sesión de WhatsApp en la base de datos, para que un reinicio del hosting no pida el QR otra vez.
 * Comprimida (gzip), en trozos de 650 000 caracteres y por generaciones: el índice ("meta") solo apunta a una
 * generación completa, así que un corte a mitad de la copia nunca deja una sesión corrupta.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');

const COLLECTION = 'wa_session';
const CHUNK_CHARS = 650_000;
const SAFE_NAME = /^[\w.-]{1,180}\.json$/;

const isSafe = (name) => SAFE_NAME.test(name) && !name.includes('..');

async function backupSession(store, dir) {
  if (!fs.existsSync(path.join(dir, 'creds.json'))) return false;
  const files = {};
  for (const name of fs.readdirSync(dir)) if (isSafe(name)) files[name] = fs.readFileSync(path.join(dir, name), 'utf8');
  const b64 = zlib.gzipSync(Buffer.from(JSON.stringify(files)), { level: 6 }).toString('base64');
  const generation = createHash('sha256').update(b64).digest('hex').slice(0, 16);
  const previous = await store.get(COLLECTION, 'meta');
  if (previous?.generation === generation) return true;
  const chunks = [];
  for (let i = 0; i < b64.length; i += CHUNK_CHARS) chunks.push(b64.slice(i, i + CHUNK_CHARS));
  for (let i = 0; i < chunks.length; i++) await store.set(COLLECTION, `${generation}_${i}`, { data: chunks[i] }, { merge: false });
  await store.set(COLLECTION, 'meta', { generation, chunk_count: chunks.length, compression: 'gzip-base64', updated_at: new Date().toISOString() }, { merge: false });
  if (previous?.generation) {
    for (let i = 0; i < Number(previous.chunk_count || 0); i++) await store.remove(COLLECTION, `${previous.generation}_${i}`).catch(() => {});
  }
  return true;
}

/** Restaura la sesión. Si la lectura falla, LANZA: nunca se arranca con una sesión vacía encima de una guardada. */
async function restoreSession(store, dir) {
  const meta = await store.get(COLLECTION, 'meta');
  if (!meta?.generation) return false;
  let b64 = '';
  for (let i = 0; i < Number(meta.chunk_count); i++) {
    const chunk = await store.get(COLLECTION, `${meta.generation}_${i}`);
    if (!chunk || typeof chunk.data !== 'string') throw new Error('Respaldo de sesión incompleto');
    b64 += chunk.data;
  }
  if (createHash('sha256').update(b64).digest('hex').slice(0, 16) !== meta.generation) throw new Error('Respaldo de sesión dañado');
  const files = JSON.parse(zlib.gunzipSync(Buffer.from(b64, 'base64')).toString('utf8'));
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) if (isSafe(name)) fs.writeFileSync(path.join(dir, name), content);
  return true;
}

async function clearSession(store, dir) {
  const meta = await store.get(COLLECTION, 'meta');
  await store.remove(COLLECTION, 'meta');
  if (meta?.generation) for (let i = 0; i < Number(meta.chunk_count || 0); i++) await store.remove(COLLECTION, `${meta.generation}_${i}`).catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
}

/** Copia con espera: 1,5 s tras cambiar las credenciales, 10 s para lo demás. Nunca dos copias a la vez. */
function createBackupScheduler(store, dir) {
  let timer = null;
  let running = Promise.resolve();
  const run = () => { running = running.then(() => backupSession(store, dir)).catch((err) => console.warn('[Sesión] Respaldo no guardado:', err.code || err.name)); return running; };
  return {
    schedule(ms = 10_000) { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; run(); }, ms); },
    flush() { if (timer) { clearTimeout(timer); timer = null; } return run(); },
  };
}

module.exports = { backupSession, restoreSession, clearSession, createBackupScheduler };
