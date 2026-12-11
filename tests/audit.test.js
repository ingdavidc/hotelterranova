'use strict';
/** Pruebas de la auditoría del 10 de diciembre de 2026. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const { createMemoryStore } = require('../src/store');
const { createPipeline } = require('../src/bot/pipeline');
const { createFactsReader } = require('../src/bot/facts');
const { createOutbox } = require('../src/outbox');
const { senderKey } = require('../src/bot/abuse');
const { createAdminRouter } = require('../src/routes/admin');
const { backupSession, restoreSession, isSafe } = require('../src/whatsapp/session-backup');

test('sesión: respalda los archivos de Baileys con "@", "+" y "=" y nunca rutas', async () => {
  const store = createMemoryStore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tnv-'));
  const names = ['creds.json', 'app-state-sync-key-AAAAAKx+Yw==.json', 'sender-key-120363@g.us--57300--0.json', 'lid-mapping-123_reverse.json'];
  for (const n of names) fs.writeFileSync(path.join(dir, n), JSON.stringify({ n }));
  await backupSession(store, dir);
  const out = path.join(dir, 'restaurada');
  assert.equal(await restoreSession(store, out), true);
  assert.deepEqual(fs.readdirSync(out).sort(), [...names].sort());
  for (const bad of ['../creds.json', 'a/b.json', 'a\\b.json', '..json', 'x.txt']) assert.equal(isSafe(bad), false, bad);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('cola: dos revisiones a la vez envían cada mensaje una sola vez', async () => {
  const store = createMemoryStore();
  const sent = [];
  const outbox = createOutbox({
    store, canSend: () => true,
    send: async (to, text) => { await new Promise((r) => setTimeout(r, 5)); sent.push(text); },
  });
  await outbox.enqueue({ target: '573001112233', message: 'Hola', id: 'a' });
  await Promise.all([outbox.processOnce(), outbox.processOnce(), outbox.processOnce()]);
  assert.deepEqual(sent, ['Hola']);
});

test('cola: respeta la pausa antispam por la clave del remitente aunque el destino sea un LID', async () => {
  const store = createMemoryStore();
  const sent = [];
  const key = senderKey('123@lid', '573001112233');
  const outbox = createOutbox({ store, canSend: () => true, isPaused: (target, pauseKey) => pauseKey === key, send: async (t) => sent.push(t) });
  await outbox.enqueue({ target: '123@lid', message: 'Hola', pauseKey: key, id: 'p' });
  await outbox.processOnce();
  assert.equal(sent.length, 0);
  assert.equal((await store.get('outbox', 'p')).sent, false);
});

test('datos: con caché vencida responde sin esperar y consulta el sitio una sola vez', async () => {
  let clock = 0;
  let calls = 0;
  let release;
  const liveRooms = async () => {
    calls++;
    if (calls > 1) await new Promise((r) => { release = r; });
    return [{ name: 'Doble', capacity: 2, pricePerNightCOP: 100000 + calls }];
  };
  const reader = createFactsReader({ file: '', liveRooms, now: () => clock });
  assert.equal((await reader()).rooms[0].pricePerNightCOP, 100001);
  clock += 6 * 60_000;
  const [a, b] = await Promise.all([reader(), reader()]);
  assert.equal(a.rooms[0].pricePerNightCOP, 100001, 'responde con lo último bueno');
  assert.equal(b.rooms[0].pricePerNightCOP, 100001);
  assert.equal(calls, 2, 'una sola consulta en segundo plano');
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal((await reader()).rooms[0].pricePerNightCOP, 100002);
});

test('datos: una lectura vacía o un hotel.json dañado no borran lo último bueno', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tnv-')), 'hotel.json');
  fs.writeFileSync(file, JSON.stringify({ name: 'Hotel Terranova', receptionPhone: '312 403 6909' }));
  let clock = 0;
  let rooms = [{ name: 'Doble', capacity: 2, pricePerNightCOP: 90000 }];
  const reader = createFactsReader({ file, liveRooms: async () => rooms, now: () => clock });
  await reader();
  rooms = [];
  fs.writeFileSync(file, '{ "name": "Hotel Terranova", ');
  clock += 6 * 60_000;
  await reader();
  await new Promise((r) => setImmediate(r));
  const facts = await reader();
  assert.equal(facts.rooms[0].pricePerNightCOP, 90000);
  assert.equal(facts.receptionPhone, '312 403 6909');
});

test('flujo: si los datos del hotel fallan, igual responde sin inventar', async () => {
  const getReply = createPipeline({ store: createMemoryStore(), interpret: async () => null, getFacts: async () => { throw new Error('x'); } });
  const reply = await getReply({ id: 'a', key: 'k', jid: '573001112233@s.whatsapp.net', phone: '573001112233', text: 'precio de las habitaciones' });
  assert.match(reply, /recepción/);
});

test('panel: sin clave no lee el cuerpo; JSON mal formado responde JSON corto; límite inválido usa 50', async () => {
  const store = createMemoryStore();
  for (let i = 0; i < 60; i++) await store.create('cases', `TNV-${String(i).padStart(4, '0')}`, { created_at: String(i) });
  const token = 'x'.repeat(32);
  const app = express();
  app.use('/api', createAdminRouter({ adminToken: token, bot: {}, outbox: {}, abuse: {}, store }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  try {
    const bad = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{malo' };
    let r = await fetch(base + '/whatsapp/send', bad);
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { error: 'No autorizado' });
    r = await fetch(base + '/whatsapp/send', { ...bad, headers: { ...bad.headers, authorization: 'Bearer ' + token } });
    assert.equal(r.status, 400);
    const body = await r.text();
    assert.equal(body, JSON.stringify({ error: 'Solicitud inválida' }));
    r = await fetch(base + '/cases?limit=-5', { headers: { authorization: 'Bearer ' + token } });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).length, 50);
  } finally {
    server.close();
  }
});
