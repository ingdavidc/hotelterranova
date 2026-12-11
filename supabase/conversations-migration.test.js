import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const people = {
  admin: { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) },
  desk: { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' },
  second: { auth: '00000000-0000-4000-8000-000000000003', token: 'c'.repeat(64), role: 'reception' },
  cleaner: { auth: '00000000-0000-4000-8000-000000000004', token: 'd'.repeat(64), role: 'housekeeping' },
  temporary: { auth: '00000000-0000-4000-8000-000000000005', token: 'e'.repeat(64), role: 'reception' },
};
const { admin, desk, second, cleaner, temporary } = people;

test('bandeja: permisos, toma, cola del bot, transferencia y reintentos', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  for (const file of ['20261209123000_team.sql', '20261209235500_cash_folios.sql', '20261210011000_conversations.sql']) {
    await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  }

  async function rpc(name, op, token, data = {}) {
    const { rows } = await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)]);
    return rows[0].result;
  }
  const team = (op, token, data) => rpc('terranova_team', op, token, data);
  const inbox = (person, op, data) => rpc('terranova_conversations', op, person.token, data);

  for (const [name, person] of Object.entries(people)) {
    await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
    if (!person.role) {
      await team('bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
    } else {
      await team('staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
    }
    const { user } = await team('session_start', person.token, { authId: person.auth });
    person.id = user.id;
    if (person.role && person !== temporary) await team('password_complete', person.token);
  }

  const detail = (id, person = admin) => inbox(person, 'detail', { id });
  const create = async () => (await inbox(desk, 'demo_create', { requestId: randomUUID() })).id;
  const act = async (person, op, id, extra = {}) => inbox(person, op, {
    id, expectedRevision: (await detail(id)).conversation.revision, ...extra,
  });
  const botMessages = async id => (await detail(id)).messages.filter(m => m.authorType === 'bot');

  await t.test('no siembra datos y solo service_role ejecuta el RPC', async () => {
    assert.deepEqual((await inbox(admin, 'list')).conversations, []);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select id from terranova.conversations'), { code: '42501' });
      if (role !== 'service_role') await assert.rejects(inbox(admin, 'list'), { code: '42501' });
      else await inbox(admin, 'list');
      await db.exec('reset role');
    }
  });

  await t.test('Aseo, contraseña temporal y anónimos quedan fuera', async () => {
    await assert.rejects(inbox(cleaner, 'list'), { code: 'PT403' });
    await assert.rejects(inbox(cleaner, 'demo_create', { requestId: randomUUID() }), { code: 'PT403' });
    await assert.rejects(inbox(temporary, 'list'), { code: 'PT403' });
    await assert.rejects(inbox({ token: null }, 'list'), { code: 'PT401' });
  });

  await t.test('crear el ejemplo dos veces con la misma clave no duplica', async () => {
    const requestId = randomUUID();
    const first = await inbox(desk, 'demo_create', { requestId });
    assert.deepEqual(await inbox(desk, 'demo_create', { requestId }), first);
    assert.equal((await detail(first.id)).messages.length, 1);
  });

  await t.test('dos tomas con la misma revisión dejan un solo responsable', async () => {
    const id = await create();
    const results = await Promise.allSettled([
      inbox(desk, 'claim', { id, expectedRevision: 1 }),
      inbox(second, 'claim', { id, expectedRevision: 1 }),
    ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.find(r => r.status === 'rejected').reason.code, 'PT409');
    assert.equal((await detail(id)).events.filter(e => e.action === 'claim').length, 1);
  });

  await t.test('una generación anterior a la toma no entra a la cola, ni al volver al bot', async () => {
    const id = await create();
    const generation = { id, expectedRevision: 1, requestId: randomUUID() };
    await act(desk, 'claim', id);
    await assert.rejects(inbox(desk, 'demo_prepare', generation), { code: 'PT409' });
    await act(desk, 'return', id);
    await assert.rejects(inbox(desk, 'demo_prepare', generation), { code: 'PT409' });
    assert.deepEqual(await botMessages(id), []);
  });

  await t.test('la toma descarta lo pendiente y devolver no lo reactiva', async () => {
    const id = await create();
    const generation = { id, expectedRevision: 1, requestId: randomUUID() };
    const { messageId } = await inbox(desk, 'demo_prepare', generation);
    assert.equal((await inbox(desk, 'demo_prepare', generation)).messageId, messageId);
    await act(desk, 'claim', id);
    assert.equal((await botMessages(id))[0].status, 'discarded');
    await act(desk, 'return', id);
    assert.equal((await inbox(desk, 'demo_release', { id, messageId })).status, 'discarded');
    assert.equal((await botMessages(id)).length, 1);
  });

  await t.test('la escalación a espera descarta y el bot libera solo en su revisión', async () => {
    const id = await create();
    const prepare = () => act(desk, 'demo_prepare', id, { requestId: randomUUID() });
    const sent = (await prepare()).messageId;
    assert.equal((await inbox(desk, 'demo_release', { id, messageId: sent })).status, 'simulated');
    const stale = (await prepare()).messageId;
    await act(desk, 'demo_escalate', id);
    assert.equal((await detail(id)).conversation.status, 'waiting');
    assert.equal((await inbox(desk, 'demo_release', { id, messageId: stale })).status, 'discarded');
    await assert.rejects(prepare(), { code: 'PT409' });
  });

  await t.test('responder es exclusivo del responsable e idempotente', async () => {
    const id = await create();
    await act(desk, 'claim', id);
    const reply = { id, expectedRevision: 2, body: 'Respuesta ficticia', requestId: randomUUID() };
    await assert.rejects(inbox(second, 'reply', reply), { code: 'PT403' });
    await assert.rejects(inbox(admin, 'reply', reply), { code: 'PT403' });
    await assert.rejects(act(admin, 'return', id), { code: 'PT403' });
    const first = await inbox(desk, 'reply', reply);
    assert.deepEqual(await inbox(desk, 'reply', reply), first);
    await assert.rejects(inbox(desk, 'reply', { ...reply, body: 'Otro texto' }), { code: 'PT409' });
    await assert.rejects(inbox(desk, 'reply', { ...reply, requestId: randomUUID(), expectedRevision: 1 }), { code: 'PT409' });
    assert.equal((await detail(id)).messages.filter(m => m.authorType === 'staff').length, 1);
  });

  await t.test('transfiere con historial y pausa, y Administración recupera', async () => {
    const id = await create();
    await act(desk, 'claim', id);
    await act(desk, 'reply', id, { body: 'Antes de transferir', requestId: randomUUID() });
    const targets = (await detail(id, desk)).colleagues.map(c => c.id);
    assert.deepEqual(targets.sort(), [admin.id, second.id].sort());
    assert.deepEqual((await detail(id, second)).colleagues, []);
    await assert.rejects(act(second, 'claim', id), { code: 'PT409' });
    await assert.rejects(act(second, 'transfer', id, { staffId: second.id }), { code: 'PT403' });
    for (const person of [cleaner, temporary, desk]) {
      await assert.rejects(act(desk, 'transfer', id, { staffId: person.id }), { code: 'PT400' });
    }
    await act(desk, 'transfer', id, { staffId: second.id });
    let state = await detail(id);
    assert.equal(state.conversation.status, 'human');
    assert.equal(state.conversation.assigneeId, second.id);
    assert.equal(state.messages.length, 2);
    await assert.rejects(act(desk, 'reply', id, { body: 'Tarde', requestId: randomUUID() }), { code: 'PT403' });
    await act(admin, 'claim', id);
    await act(admin, 'return', id);
    state = await detail(id);
    assert.equal(state.conversation.status, 'bot');
    assert.deepEqual(state.events.map(e => e.action), ['create', 'claim', 'transfer', 'recover', 'return']);
    assert.equal(state.events[2].targetName, 'Persona second');
  });

  await t.test('la simulación respeta otros canales y el historial no se borra', async () => {
    const { rows } = await db.query(
      "insert into terranova.conversations (kind, contact_name) values ('channel', 'Contacto Ficticio') returning id");
    const { id } = rows[0];
    for (const op of ['demo_prepare', 'demo_escalate', 'demo_release']) {
      await assert.rejects(inbox(admin, op, { id, expectedRevision: 1, messageId: 1, requestId: randomUUID() }), { code: 'PT403' });
    }
    await assert.rejects(db.query('delete from terranova.conversations where id = $1', [id]), { code: 'PT409' });
  });
});
