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

test('servicios de habitación: permisos, modo, compatibilidad e idempotencia', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  const migrate = async file => db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  for (const file of ['20261209123000_team.sql', '20261209235500_cash_folios.sql', '20261210010000_reservations.sql']) {
    await migrate(file);
  }

  async function rpc(name, op, token, data = {}) {
    const { rows } = await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)]);
    return rows[0].result;
  }
  const team = (op, token, data) => rpc('terranova_team', op, token, data);
  const read = (person, op, data) => rpc('terranova_reservations', op, person.token, data);
  const write = (person, op, data, requestId = randomUUID()) =>
    rpc('terranova_reservations', op, person.token, { mode: 'example', ...data, requestId });

  for (const [name, person] of Object.entries(people)) {
    await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
    if (!person.role) {
      await team('bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
    } else {
      await team('staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
    }
    await team('session_start', person.token, { authId: person.auth });
    if (person.role) await team('password_complete', person.token);
  }

  const room = { code: 'F-101', category: 'Ficticia doble', capacity: 2, nightlyRate: 150000 };
  const oldKey = randomUUID();
  const { id } = await write(admin, 'room_create', room, oldKey);
  await migrate('20261210040000_room_amenities.sql');

  const edit = extra => ({ ...room, id, active: true, ...extra });
  const amenities = async (roomId = id) => (await read(desk, 'rooms')).rooms.find(item => item.id === roomId).amenities;

  await t.test('las habitaciones existentes quedan sin servicios y un reintento anterior sigue valiendo', async () => {
    assert.deepEqual(await amenities(), []);
    assert.deepEqual(await write(admin, 'room_create', room, oldKey), { ok: true, id });
    assert.deepEqual((await read(desk, 'rooms')).amenityOptions, ['fan', 'air_conditioning', 'jacuzzi']);
  });

  await t.test('Administración crea y actualiza; el catálogo y la consulta por fechas los muestran', async () => {
    const created = await write(admin, 'room_create', { ...room, code: 'F-102', amenities: ['jacuzzi'] });
    assert.deepEqual(await amenities(created.id), ['jacuzzi']);
    await write(admin, 'room_update', edit({ amenities: ['jacuzzi', 'fan', 'fan'] }));
    assert.deepEqual(await amenities(), ['fan', 'jacuzzi']);
    const offer = await read(desk, 'availability', { checkIn: '2099-03-10', checkOut: '2099-03-12', guests: 2 });
    assert.deepEqual(offer.rooms.map(item => [item.code, item.amenities, item.total]),
      [['F-101', ['fan', 'jacuzzi'], 300000], ['F-102', ['jacuzzi'], 300000]]);
  });

  await t.test('un formulario sin el campo conserva los servicios y una lista vacía los apaga', async () => {
    await write(admin, 'room_update', edit({ nightlyRate: 160000 }));
    assert.deepEqual(await amenities(), ['fan', 'jacuzzi']);
    await write(admin, 'room_update', edit({ amenities: [] }));
    assert.deepEqual(await amenities(), []);
  });

  await t.test('un reintento tardío no sobrescribe una edición posterior', async () => {
    const key = randomUUID();
    const first = await write(admin, 'room_update', edit({ amenities: ['fan'] }), key);
    await write(admin, 'room_update', edit({ amenities: ['air_conditioning', 'jacuzzi'] }));
    assert.deepEqual(await write(admin, 'room_update', edit({ amenities: ['fan'] }), key), first);
    assert.deepEqual(await amenities(), ['air_conditioning', 'jacuzzi']);
    await assert.rejects(write(admin, 'room_update', edit({ amenities: ['jacuzzi'] }), key), { code: 'PT409' });
  });

  await t.test('rechaza valores inválidos sin cambiar nada', async () => {
    for (const value of [['sauna'], 'fan', null, [1], [null], {}]) {
      await assert.rejects(write(admin, 'room_update', edit({ amenities: value })), { code: 'PT400' });
    }
    await assert.rejects(write(admin, 'room_create', { ...room, code: 'F-103', amenities: ['sauna'] }), { code: 'PT400' });
    assert.equal((await read(desk, 'rooms')).rooms.length, 2);
    assert.deepEqual(await amenities(), ['air_conditioning', 'jacuzzi']);
  });

  await t.test('Recepción solo lee; Aseo y anónimos quedan fuera; el RPC base es privado', async () => {
    await assert.rejects(write(desk, 'room_update', edit({ amenities: ['fan'] })), { code: 'PT403' });
    await assert.rejects(write(cleaner, 'room_update', edit({ amenities: ['fan'] })), { code: 'PT403' });
    await assert.rejects(write({ token: null }, 'room_update', edit({ amenities: ['fan'] })), { code: 'PT401' });
    await assert.rejects(read(cleaner, 'rooms'), { code: 'PT403' });
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query("select terranova.reservations_core('rooms', null, '{}')"), { code: '42501' });
      if (role !== 'service_role') await assert.rejects(read(admin, 'rooms'), { code: '42501' });
      await db.exec('reset role');
    }
  });

  await t.test('no mezcla modos', async () => {
    const { rows } = await db.query(`insert into terranova.rooms (mode, code, category, capacity, nightly_rate)
      values ('real', 'R-1', 'Ficticia doble', 2, 150000) returning id`);
    assert.equal((await read(desk, 'rooms')).rooms.some(item => item.id === rows[0].id), false);
    await assert.rejects(write(admin, 'room_update', edit({ id: rows[0].id, amenities: ['fan'] })), { code: 'PT404' });
    await assert.rejects(write(admin, 'room_update', edit({ mode: 'real', amenities: ['fan'] })), { code: 'PT409' });
  });
});
