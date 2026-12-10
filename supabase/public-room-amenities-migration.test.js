import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
const desk = { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' };

test('web pública por servicios: grupos, solicitud, confirmación y compatibilidad', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  const migrate = async file => db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  for (const file of [
    '20261209123000_team.sql', '20261209223200_staff_password_recovery.sql', '20261209235500_cash_folios.sql',
    '20261210003000_cash_refunds.sql', '20261210010000_reservations.sql', '20261210020000_operations.sql',
    '20261210021000_public_site.sql', '20261210030000_reception.sql', '20261210040000_room_amenities.sql',
  ]) {
    await migrate(file);
  }

  async function rpc(name, op, token, data = {}) {
    const { rows } = await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)]);
    return rows[0].result;
  }
  const site = (op, data, person) => rpc('terranova_site', op, person?.token ?? null, data);

  for (const [name, person] of Object.entries({ admin, desk })) {
    await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
    if (!person.role) {
      await rpc('terranova_team', 'bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
    } else {
      await rpc('terranova_team', 'staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
    }
    await rpc('terranova_team', 'session_start', person.token, { authId: person.auth });
    if (person.role) await rpc('terranova_team', 'password_complete', person.token);
  }

  const category = 'Ficticia doble';
  const rooms = {};
  for (const [code, nightlyRate, amenities] of [
    ['F-101', 100000, ['fan']], ['F-102', 90000, ['fan']],
    ['F-201', 200000, ['jacuzzi', 'air_conditioning']], ['F-301', 80000, []],
  ]) {
    const { id } = await rpc('terranova_reservations', 'room_create', admin.token, {
      mode: 'example', requestId: randomUUID(), code, category, capacity: 2, nightlyRate, amenities,
    });
    rooms[code] = { id, nightlyRate };
  }

  const dates = { checkIn: '2099-03-10', checkOut: '2099-03-12', guests: 2 };
  const ask = (extra = {}) => ({
    ...dates, mode: 'example', requestId: randomUUID(), category,
    guestName: 'Persona Ficticia', contact: 'ficticia@example.com',
    clientHash: randomUUID().replaceAll('-', '').repeat(2), ...extra,
  });
  const count = async table => (await db.query('select count(*)::int as total from terranova.' + table)).rows[0].total;
  const find = async reference => (await site('requests', {}, desk)).requests.find(item => item.reference === reference);
  const confirm = (id, code) => site('request_confirm', {
    id, roomId: rooms[code].id, expectedNightlyRate: rooms[code].nightlyRate, mode: 'example', requestId: randomUUID(),
  }, desk);

  // Solicitud creada antes de la migración.
  const oldData = ask();
  const old = await site('request', oldData);
  await migrate('20261210194000_public_room_amenities.sql');

  await t.test('agrupa por categoría y combinación exacta, sin revelar habitaciones', async () => {
    const offer = await site('availability', dates);
    assert.deepEqual(offer.options, [
      { category, amenities: [], available: 1, nightlyRateFrom: 80000, totalFrom: 160000 },
      { category, amenities: ['fan'], available: 2, nightlyRateFrom: 90000, totalFrom: 180000 },
      { category, amenities: ['air_conditioning', 'jacuzzi'], available: 1, nightlyRateFrom: 200000, totalFrom: 400000 },
    ]);
    assert.deepEqual(offer.categories, [{ category, available: 4, nightlyRateFrom: 80000, totalFrom: 160000 }]);
    assert.doesNotMatch(JSON.stringify(offer), /F-\d|roomId|"id"|code|guestName|contact/);
  });

  await t.test('una opción inexistente o inválida no deja solicitudes', async () => {
    const before = await count('stay_requests');
    await assert.rejects(site('request', ask({ amenities: ['jacuzzi'] })), { code: 'PT409', message: /opción ya no está/ });
    for (const amenities of [['sauna'], 'fan', null]) {
      await assert.rejects(site('request', ask({ amenities })), { code: 'PT400' });
    }
    assert.equal(await count('stay_requests'), before);
  });

  let fan;
  let plain;
  await t.test('guarda la preferencia y distingue sin preferencia de sin servicios', async () => {
    fan = await find((await site('request', ask({ amenities: ['fan'] }))).reference);
    plain = await find((await site('request', ask({ amenities: [] }))).reference);
    assert.deepEqual(fan.amenities, ['fan']);
    assert.deepEqual(plain.amenities, []);
    assert.equal((await find(old.reference)).amenities, null);
    assert.deepEqual(await site('request', oldData), old);
  });

  await t.test('un reintento no revalida ni cambia la selección', async () => {
    const data = ask({ amenities: ['air_conditioning', 'jacuzzi'] });
    const created = await site('request', data);
    await db.query("update terranova.rooms set amenities = '{}' where id = $1", [rooms['F-201'].id]);
    assert.deepEqual(await site('request', data), created);
    assert.deepEqual((await find(created.reference)).amenities, ['air_conditioning', 'jacuzzi']);
    await assert.rejects(site('request', { ...data, amenities: [] }), { code: 'PT409' });
    await db.query("update terranova.rooms set amenities = '{air_conditioning,jacuzzi}' where id = $1", [rooms['F-201'].id]);
  });

  await t.test('confirmar en otra combinación no crea la reserva, tampoco por el núcleo', async () => {
    await assert.rejects(confirm(fan.id, 'F-201'), { code: 'PT409', message: /servicios solicitados/ });
    await assert.rejects(confirm(plain.id, 'F-102'), { code: 'PT409', message: /servicios solicitados/ });
    await assert.rejects(db.query("select terranova.site_core('request_confirm', $1, $2::jsonb)", [desk.token, JSON.stringify({
      id: fan.id, roomId: rooms['F-201'].id, expectedNightlyRate: 200000, mode: 'example', requestId: randomUUID(),
    })]), { code: 'PT409' });
    assert.equal(await count('reservations'), 0);
    assert.equal(await count('reservation_nights'), 0);
    assert.deepEqual((await find(fan.reference)).amenities, ['fan']);
  });

  await t.test('confirma la combinación correcta y el reintento sobrevive a cambios', async () => {
    const confirmed = await confirm(fan.id, 'F-102');
    await db.query("update terranova.rooms set amenities = '{}' where id = $1", [rooms['F-102'].id]);
    assert.equal((await confirm(fan.id, 'F-102')).id, confirmed.id);
    await confirm(plain.id, 'F-301');
    assert.equal(await count('reservations'), 2);
  });

  await t.test('una solicitud anterior se confirma en cualquier habitación de la categoría', async () => {
    await confirm((await find(old.reference)).id, 'F-201');
    assert.equal(await count('reservations'), 3);
  });

  await t.test('el núcleo es privado y los modos no se mezclan', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query("select terranova.site_core('content', null, '{}')"), { code: '42501' });
      if (role !== 'service_role') await assert.rejects(site('availability', dates), { code: '42501' });
      await db.exec('reset role');
    }
    await db.exec(`insert into terranova.rooms (mode, code, category, capacity, nightly_rate, amenities)
      values ('real', 'R-1', 'Ficticia real', 2, 70000, '{jacuzzi}')`);
    assert.doesNotMatch(JSON.stringify(await site('availability', dates)), /Ficticia real/);
    await db.exec("update terranova.cash_config set mode = 'real'");
    assert.deepEqual((await site('availability', dates)).options,
      [{ category: 'Ficticia real', amenities: ['jacuzzi'], available: 1, nightlyRateFrom: 70000, totalFrom: 140000 }]);
    await assert.rejects(site('request', ask({ amenities: ['fan'] })), { code: 'PT409' });
  });
});
