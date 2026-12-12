import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const people = {
  admin: { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) },
  desk: { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' },
  cleaner: { auth: '00000000-0000-4000-8000-000000000003', token: 'c'.repeat(64), role: 'housekeeping' },
};
const { admin, desk, cleaner } = people;
const CHAT = '573009998877@s.whatsapp.net';

test('enlace del bot: bandeja, toma de conversación, cola del personal, QR y órdenes', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  for (const file of ['20261209123000_team.sql', '20261209235500_cash_folios.sql', '20261210003000_cash_refunds.sql',
    '20261210010000_reservations.sql', '20261210020000_operations.sql', '20261210030000_reception.sql',
    '20261210011000_conversations.sql', '20261211020000_whatsapp_bot.sql', '20261211220000_whatsapp_command_where.sql']) {
    await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  }
  const rpc = async (name, op, token, data = {}) => (await db.query(
    'select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)])).rows[0].result;
  const bot = (op, data) => rpc('terranova_bot', op, null, data);
  const inbox = (person, op, data) => rpc('terranova_conversations', op, person.token, data);
  const link = (person, op, data) => rpc('terranova_whatsapp', op, person.token, data);

  for (const [name, person] of Object.entries(people)) {
    await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
    if (!person.role) await rpc('terranova_team', 'bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
    else await rpc('terranova_team', 'staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
    await rpc('terranova_team', 'session_start', person.token, { authId: person.auth });
    if (person.role) await rpc('terranova_team', 'password_complete', person.token);
  }
  const inbound = (text, externalId = randomUUID()) => bot('inbound', { chatKey: CHAT, phone: '573009998877', name: 'Huésped Ficticio', text, externalId });

  await t.test('solo service_role ejecuta los RPC y las tablas son privadas', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec('set role ' + role);
      await assert.rejects(bot('sync', { status: 'starting' }), { code: '42501' });
      await assert.rejects(link(admin, 'link', {}), { code: '42501' });
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    await assert.rejects(db.query('select qr from terranova.bot_link'), { code: '42501' });
    await db.exec('reset role');
    // El RPC del bot nunca acepta una sesión del personal.
    await assert.rejects(rpc('terranova_bot', 'sync', admin.token, { status: 'starting' }), { code: 'PT400' });
  });

  let conversation;
  await t.test('un mensaje crea la conversación una vez y el reintento no se duplica', async () => {
    conversation = await inbound('Hola, ¿tienen habitación?', 'wa-1');
    assert.deepEqual({ ...conversation, id: 0 }, { id: 0, status: 'bot', revision: 1, duplicate: false, guest: null });
    assert.equal((await inbound('Hola, ¿tienen habitación?', 'wa-1')).duplicate, true);
    await inbound('Somos dos personas', 'wa-2');
    const detail = await inbox(desk, 'detail', { id: conversation.id });
    assert.equal(detail.conversation.contactPhone, '573009998877');
    assert.equal(detail.messages.length, 2);
  });

  await t.test('el bot responde solo mientras conserva la conversación en la misma revisión', async () => {
    const answer = { id: conversation.id, revision: 1, body: 'Con gusto, ¿para qué fechas?', requestId: randomUUID() };
    assert.equal((await bot('reply', answer)).send, true);
    assert.equal((await bot('reply', answer)).send, true, 'el reintento idéntico se reconoce');
    await assert.rejects(bot('reply', { ...answer, body: 'otro texto' }), { code: 'PT409' });

    await inbox(desk, 'claim', { id: conversation.id, expectedRevision: 1 });
    const late = await bot('reply', { ...answer, requestId: randomUUID() });
    assert.deepEqual(late, { send: false, status: 'human' });
    assert.equal((await inbound('¿Siguen ahí?')).status, 'human');
  });

  await t.test('la respuesta de Recepción sale por la cola del bot y se confirma una vez', async () => {
    const { conversation: held } = await inbox(desk, 'detail', { id: conversation.id });
    const { messageId } = await inbox(desk, 'reply', { id: conversation.id, expectedRevision: held.revision, requestId: randomUUID(), body: 'Hola, le habla Recepción.' });
    let sync = await bot('sync', { status: 'connected', phone: '573001112233' });
    assert.deepEqual(sync.outbox, [{ messageId, conversationId: conversation.id, chatKey: CHAT, body: 'Hola, le habla Recepción.' }]);
    sync = await bot('sync', { status: 'connected', acks: [{ messageId, ok: true }] });
    assert.deepEqual(sync.outbox, []);
    const detail = await inbox(desk, 'detail', { id: conversation.id });
    assert.equal(detail.messages.find(m => m.id === messageId).status, 'sent');
    await bot('sync', { status: 'connected', acks: [{ messageId, ok: false }] });
    assert.equal((await inbox(desk, 'detail', { id: conversation.id })).messages.find(m => m.id === messageId).status, 'sent');
  });

  await t.test('al devolver al bot vuelve a responder; el bot puede pedir un humano', async () => {
    const { conversation: current } = await inbox(desk, 'detail', { id: conversation.id });
    await inbox(desk, 'return', { id: conversation.id, expectedRevision: current.revision });
    const again = await inbound('Gracias');
    assert.equal(again.status, 'bot');
    assert.equal((await bot('escalate', { id: conversation.id })).status, 'waiting');
    const detail = await inbox(desk, 'detail', { id: conversation.id });
    assert.equal(detail.events.at(-1).actorName, 'Asistente');
  });

  await t.test('el QR solo lo ve Administración y solo con latido reciente', async () => {
    await bot('sync', { status: 'qr', qr: '2@codigo-ficticio' });
    assert.equal((await link(admin, 'link', {})).qr, '2@codigo-ficticio');
    const forDesk = await link(desk, 'link', {});
    assert.equal(forDesk.qr, null);
    assert.equal(forDesk.online, true);
    await assert.rejects(link(cleaner, 'link', {}), { code: 'PT403' });
    await db.exec("update terranova.bot_link set seen_at = now() - interval '5 minutes'");
    const stale = await link(admin, 'link', {});
    assert.equal(stale.online, false);
    assert.equal(stale.qr, null);
    await bot('sync', { status: 'connected', phone: '573001112233' });
    assert.equal((await link(admin, 'link', {})).qr, null, 'conectado no conserva QR');
  });

  await t.test('reinicio y cambio de número: solo Administración, con confirmación, y el bot los confirma', async () => {
    await assert.rejects(link(desk, 'command', { action: 'restart', requestId: randomUUID() }), { code: 'PT403' });
    await assert.rejects(link(admin, 'command', { action: 'logout', requestId: randomUUID() }), { code: 'PT400' });
    const requestId = randomUUID();
    await link(admin, 'command', { action: 'logout', confirm: 'CAMBIAR NUMERO', requestId });
    assert.deepEqual((await bot('sync', { status: 'connected' })).command, { id: requestId, action: 'logout' });
    const done = await bot('sync', { status: 'logged_out', commandDone: requestId });
    assert.equal(done.command, null);
    const state = await link(admin, 'link', {});
    assert.equal(state.phone, null, 'al cerrar sesión se olvida el número anterior');
    assert.equal(state.pendingCommand, null);
  });

  await t.test('rechaza datos inválidos del bot', async () => {
    await assert.rejects(bot('sync', { status: 'hackeado' }), { code: 'PT400' });
    await assert.rejects(bot('sync', { status: 'qr' }), { code: 'PT400' });
    await assert.rejects(bot('inbound', { chatKey: 'x', text: 'hola', externalId: '1' }), { code: 'PT400' });
    await assert.rejects(bot('inbound', { chatKey: CHAT, text: 'x'.repeat(4097), externalId: 'largo' }), { code: 'PT400' });
    await assert.rejects(bot('borrar', {}), { code: 'PT400' });
  });
});
