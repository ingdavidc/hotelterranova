'use strict';
/**
 * Almacenamiento con la misma interfaz para Firestore (producción) y un archivo JSON local (desarrollo y pruebas).
 * get · set (merge por defecto) · create (falla si existe) · remove · where · recent
 */
const fs = require('node:fs');
const path = require('node:path');

class AlreadyExistsError extends Error {
  constructor() { super('El documento ya existe'); this.code = 'ALREADY_EXISTS'; }
}

const OPS = { '==': (a, b) => a === b, '>': (a, b) => a > b, '<=': (a, b) => a <= b };

function createMemoryStore(file = '') {
  let data = {};
  if (file && fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const save = () => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(data));
    fs.renameSync(file + '.tmp', file);
  };
  const col = (name) => (data[name] ||= {});
  const copy = (value) => (value === undefined ? null : structuredClone(value));
  return {
    kind: 'local',
    async get(c, id) { return copy(col(c)[id]); },
    async set(c, id, value, { merge = true } = {}) { col(c)[id] = merge ? { ...(col(c)[id] || {}), ...value } : { ...value }; save(); },
    async create(c, id, value) { if (col(c)[id]) throw new AlreadyExistsError(); col(c)[id] = { ...value }; save(); },
    async remove(c, id) { delete col(c)[id]; save(); },
    async where(c, field, op, value, limit = 50) {
      return Object.entries(col(c)).filter(([, d]) => OPS[op](d[field], value)).slice(0, limit).map(([id, d]) => ({ id, ...copy(d) }));
    },
    async recent(c, limit = 50) {
      return Object.entries(col(c)).map(([id, d]) => ({ id, ...copy(d) }))
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))).slice(0, limit);
    },
  };
}

function createFirestoreStore(serviceAccountJson) {
  const admin = require('firebase-admin');
  const app = admin.initializeApp({ credential: admin.credential.cert(JSON.parse(serviceAccountJson)) });
  const db = app.firestore();
  const ref = (c, id) => db.collection(c).doc(id);
  return {
    kind: 'firestore',
    async get(c, id) { const s = await ref(c, id).get(); return s.exists ? s.data() : null; },
    async set(c, id, value, { merge = true } = {}) { await ref(c, id).set(value, { merge }); },
    async create(c, id, value) {
      try { await ref(c, id).create(value); } catch (err) { if (err.code === 6) throw new AlreadyExistsError(); throw err; }
    },
    async remove(c, id) { await ref(c, id).delete(); },
    async where(c, field, op, value, limit = 50) {
      const snap = await db.collection(c).where(field, op, value).limit(limit).get();
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async recent(c, limit = 50) {
      const snap = await db.collection(c).orderBy('created_at', 'desc').limit(limit).get();
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
  };
}

function createStore({ firebaseServiceAccount, localDbFile }) {
  return firebaseServiceAccount ? createFirestoreStore(firebaseServiceAccount) : createMemoryStore(localDbFile);
}

module.exports = { createStore, createMemoryStore, AlreadyExistsError };
