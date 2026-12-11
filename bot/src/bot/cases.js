'use strict';
/** Solicitudes de reserva y quejas. El número (radicado) es determinista: reintentar no crea duplicados. */
const { createHash } = require('node:crypto');
const { AlreadyExistsError } = require('../store');

const COLLECTION = 'cases';
const STATUS = new Set(['pending', 'in_progress', 'resolved']);
const LABELS = { pending: 'recibida y pendiente de revisión', in_progress: 'en gestión por recepción', resolved: 'atendida' };
const RADICADO = /\bTNV-[\dA-F]{4,20}\b/i;

async function saveCase(store, { id, key, jid, phone, name = 'Huésped' }, message, category) {
  const radicado = 'TNV-' + createHash('sha256').update(`${key}:${id}`).digest('hex').slice(0, 12).toUpperCase();
  try {
    await store.create(COLLECTION, radicado, {
      radicado,
      category,
      phone: phone || '',
      jid,
      client_name: String(name || 'Huésped').slice(0, 80),
      message,
      status: 'pending',
      admin_notes: '',
      created_at: new Date().toISOString(),
    });
  } catch (err) {
    if (!(err instanceof AlreadyExistsError)) throw err;
  }
  return radicado;
}

/** Solo el mismo remitente puede consultar su solicitud. */
async function caseStatus(store, radicado, { jid, phone }) {
  const record = await store.get(COLLECTION, radicado);
  if (!record || !(record.jid === jid || (phone && record.phone === phone))) return null;
  return LABELS[record.status] || null;
}

module.exports = { saveCase, caseStatus, COLLECTION, STATUS, RADICADO };
