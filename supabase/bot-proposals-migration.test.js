import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const people = {
  admin: { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) },
  desk: { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' },
  cleaner: { auth: '00000000-0000-4000-8000-000000000003', token: 'c'.repeat(64), role: 'housekeeping' },
};
const { admin, desk, cleaner } = people;

// Con y sin public_no_counts: en producción puede no estar aplicada todavía.
for (const skip of [null, '20261211060000_public_no_counts.sql']) {
  test('reserva propuesta por el bot y autorizada por Recepción' + (skip ? ' (sin ' + skip + ')' : ''), async () => {
    const db = await PGlite.create();
    try {
      await db.exec([
        'create role anon', 'create role authenticated', 'create role service_role',
        'create schema auth', 'create table auth.users(id uuid primary key, email text)',
      ].join(';'));
      const files = (await readdir(new URL('./migrations/', import.meta.url))).filter(f => f.endsWith('.sql') && f !== skip).sort();
      for (const file of files) await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
      const rpc = async (name, op, token, data = {}) => (await db.query(
        'select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)])).rows[0].result;
      for (const [name, person] of Object.entries(people)) {
        await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
        if (!person.role) await rpc('terranova_team', 'bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
        else await rpc('terranova_team', 'staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
        await rpc('terranova_team', 'session_start', person.token, { authId: person.auth });
        if (person.role) await rpc('terranova_team', 'password_complete', person.token);
      }
      const propose = data => rpc('terranova_proposals', 'propose', null, data);
      const list = (person = desk) => rpc('terranova_proposals', 'list', person.token);
      const site = (op, data) => rpc('terranova_site', op, desk.token, { mode: 'real', requestId: randomUUID(), ...data });
      const outbox = async () => (await rpc('terranova_bot', 'sync', null, { status: 'connected' })).outbox;
      const count = async table => (await db.query('select count(*)::int as n from terranova.' + table)).rows[0].n;

      const chat = await rpc('terranova_bot', 'inbound', null, {
        chatKey: '573009998877@s.whatsapp.net', phone: '573009998877', name: 'Ana', text: 'Hola', externalId: 'wa-1' });
      const anonymous = await rpc('terranova_bot', 'inbound', null, {
        chatKey: '1234567890@lid', phone: '', name: 'Sin Teléfono', text: 'Hola', externalId: 'wa-2' });
      const base = { id: chat.id, requestId: randomUUID(), checkIn: '2099-12-20', checkOut: '2099-12-22', guests: 2,
        category: 'Ficticia doble', guestName: 'Ana Ficticia', amenities: ['fan', 'air_conditioning'],
        extras: ['breakfast'], expectedNightlyRate: 80000, expectedExtraPrices: { breakfast: 10000 }, expectedExtrasTotal: 40000 };

      // En modo de ejemplo no se crea nada.
      await assert.rejects(propose(base), { code: 'PT409' });
      await db.exec("update terranova.cash_config set mode = 'real' where mode = 'example'");
      for (const code of ['F-2', 'F-1']) {
        await rpc('terranova_reservations', 'room_create', admin.token, { mode: 'real', requestId: randomUUID(), code,
          category: 'Ficticia doble', capacity: 2, nightlyRate: 80000, amenities: ['fan', 'air_conditioning'] });
      }
      await rpc('terranova_prices', 'save', admin.token, { mode: 'real', prices: { breakfast: 10000 } });

      // Permisos.
      for (const role of ['anon', 'authenticated']) {
        await db.exec('set role ' + role);
        await assert.rejects(propose(base), { code: '42501' });
        await db.exec('reset role');
      }
      await db.exec('set role service_role');
      await assert.rejects(db.query('select * from terranova.bot_proposals'), { code: '42501' });
      await db.exec('reset role');
      await assert.rejects(rpc('terranova_proposals', 'propose', desk.token, base), { code: 'PT400' });
      await assert.rejects(list(cleaner), { code: 'PT403' });
      await assert.rejects(rpc('terranova_proposals', 'list', null), { code: 'PT401' });

      // Datos que no cuadran: no queda solicitud ni propuesta.
      await assert.rejects(propose({ ...base, expectedNightlyRate: 1000 }), { code: 'PT409' });
      await assert.rejects(propose({ ...base, id: anonymous.id }), { code: 'PT400' });
      await assert.rejects(propose({ ...base, id: 999 }), { code: 'PT404' });
      assert.equal(await count('stay_requests'), 0);

      // Propuesta idempotente que todavía no ocupa habitación.
      const first = await propose(base);
      assert.match(first.reference, /^SOL-/);
      assert.deepEqual(await propose(base), first);
      assert.equal(await count('bot_proposals'), 1);
      assert.equal(await count('reservations'), 0);
      const [item] = (await list()).proposals;
      assert.deepEqual([item.conversationId, item.guestName, item.contact, item.total, item.room.code],
        [chat.id, 'Ana Ficticia', '+573009998877', 200000, 'F-1']);
      assert.deepEqual(await outbox(), []);

      // Recepción autoriza: reserva creada y un solo aviso en cola, también si se repite.
      const decision = { id: item.id, roomId: item.room.id, expectedNightlyRate: item.nightlyRate, requestId: randomUUID() };
      const confirmed = await site('request_confirm', decision);
      assert.deepEqual(await site('request_confirm', decision), confirmed);
      assert.equal(await count('reservations'), 1);
      const queued = await outbox();
      assert.equal(queued.length, 1);
      assert.equal(queued[0].chatKey, '573009998877@s.whatsapp.net');
      assert.equal(queued[0].body, 'Listo, Ana, tu reserva quedó confirmada: Ficticia doble para 2 personas, '
        + 'del 20 de diciembre al 22 de diciembre. Son $200.000 en total. ¡Te esperamos!');
      assert.deepEqual((await list()).proposals, []);

      // Rechazo: avisa sin revelar el motivo interno.
      const second = await propose({ ...base, requestId: randomUUID(), extras: [], expectedExtraPrices: {}, expectedExtrasTotal: 0 });
      const [pending] = (await list()).proposals;
      assert.equal(pending.reference, second.reference);
      assert.equal(pending.room.code, 'F-2');
      await site('request_reject', { id: pending.id, reason: 'Motivo interno ficticio' });
      const last = (await outbox()).at(-1).body;
      assert.match(last, /no nos fue posible/);
      assert.doesNotMatch(last, /interno/);

      // Si la habitación se ocupa antes de autorizar, la propuesta sigue visible pero sin habitación sugerida.
      await propose({ ...base, requestId: randomUUID() });
      const free = (await list()).proposals[0].room;
      await rpc('terranova_reservations', 'confirm', desk.token, { mode: 'real', requestId: randomUUID(), roomId: free.id,
        checkIn: base.checkIn, checkOut: base.checkOut, guests: 1, guestName: 'Otra Ficticia', expectedNightlyRate: 80000 });
      assert.equal((await list()).proposals[0].room, null);

      // Las solicitudes de la web no generan mensajes.
      assert.equal(await count('bot_proposals'), 3);
    } finally { await db.close(); }
  });
}
