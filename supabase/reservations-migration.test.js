import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const people = {
  admin: { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) },
  desk: { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' },
  cleaner: { auth: '00000000-0000-4000-8000-000000000003', token: 'c'.repeat(64), role: 'housekeeping' },
  temporary: { auth: '00000000-0000-4000-8000-000000000004', token: 'd'.repeat(64), role: 'reception' },
};
const { admin, desk, cleaner, temporary } = people;

test('reservas: permisos, disponibilidad, doble venta, idempotencia y cancelación', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  for (const file of ['20261209123000_team.sql', '20261209235500_cash_folios.sql', '20261210010000_reservations.sql']) {
    await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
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
    if (person.role && person !== temporary) await team('password_complete', person.token);
  }

  const room = { code: 'F-101', category: 'Ficticia doble', capacity: 2, nightlyRate: 150000 };
  const quote = (checkIn, checkOut, guests = 2) => read(desk, 'availability', { checkIn, checkOut, guests });
  const stay = (checkIn, checkOut, extra = {}) => ({
    roomId, checkIn, checkOut, guests: 2, guestName: 'Huésped Ficticio', expectedNightlyRate: 150000, ...extra,
  });
  let roomId;

  await t.test('la migración no siembra datos y solo service_role ejecuta el RPC', async () => {
    assert.deepEqual((await read(admin, 'rooms')).rooms, []);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select id from terranova.reservations'), { code: '42501' });
      if (role !== 'service_role') await assert.rejects(read(admin, 'rooms'), { code: '42501' });
      else assert.deepEqual((await read(admin, 'rooms')).rooms, []);
      await db.exec('reset role');
    }
  });

  await t.test('solo Administración configura; Aseo, sesión temporal y anónimos quedan fuera', async () => {
    await assert.rejects(write(desk, 'room_create', room), { code: 'PT403' });
    await assert.rejects(read({ token: null }, 'rooms'), { code: 'PT401' });
    await assert.rejects(read(cleaner, 'rooms'), { code: 'PT403' });
    await assert.rejects(read(temporary, 'rooms'), { code: 'PT403' });
    roomId = (await write(admin, 'room_create', room)).id;
    await assert.rejects(write(admin, 'room_create', { ...room, code: 'f-101' }), { code: 'PT409' });
    await assert.rejects(write(desk, 'room_update', { ...room, id: roomId, active: true }), { code: 'PT403' });
    await assert.rejects(write(cleaner, 'confirm', stay('2099-03-10', '2099-03-12')), { code: 'PT403' });
    assert.equal((await read(desk, 'rooms')).rooms.length, 1);
  });

  let reservationId;
  const key = randomUUID();
  await t.test('cotiza, confirma y un reintento no duplica', async () => {
    const offer = await quote('2099-03-10', '2099-03-13');
    assert.equal(offer.nights, 3);
    assert.equal(offer.rooms[0].total, 450000);
    assert.deepEqual((await quote('2099-03-10', '2099-03-13', 3)).rooms, []);
    await assert.rejects(quote('2099-03-10', '2099-03-10'), { code: 'PT400' });
    await assert.rejects(quote('2000-01-01', '2000-01-02'), { code: 'PT400' });

    const data = stay('2099-03-10', '2099-03-13');
    const confirmed = await write(desk, 'confirm', data, key);
    reservationId = confirmed.id;
    assert.equal(confirmed.total, 450000);
    assert.deepEqual(await write(desk, 'confirm', data, key), confirmed);
    await assert.rejects(write(desk, 'confirm', { ...data, guestName: 'Otra Persona' }, key), { code: 'PT409' });
    await assert.rejects(write(admin, 'confirm', data, key), { code: 'PT409' });
    const { rows } = await db.query('select count(*)::int as total from terranova.reservations');
    assert.equal(rows[0].total, 1);
  });

  await t.test('rechaza solapes y admite estadías contiguas', async () => {
    for (const [checkIn, checkOut] of [['2099-03-10', '2099-03-13'], ['2099-03-09', '2099-03-11'], ['2099-03-12', '2099-03-14']]) {
      assert.deepEqual((await quote(checkIn, checkOut)).rooms, []);
      await assert.rejects(write(desk, 'confirm', stay(checkIn, checkOut)), { code: 'PT409' });
    }
    assert.equal((await quote('2099-03-13', '2099-03-14')).rooms.length, 1);
    await write(desk, 'confirm', stay('2099-03-13', '2099-03-14'));
    await write(desk, 'confirm', stay('2099-03-09', '2099-03-10'));
  });

  await t.test('dos intentos consecutivos por la última habitación dejan una sola reserva', async () => {
    const results = await Promise.allSettled([
      write(desk, 'confirm', stay('2099-04-01', '2099-04-03')),
      write(admin, 'confirm', stay('2099-04-02', '2099-04-04')),
    ]);
    assert.deepEqual(results.map(item => item.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(results.find(item => item.status === 'rejected').reason.code, 'PT409');
  });

  await t.test('la base impide la doble venta aun sin pasar por el RPC', async () => {
    await assert.rejects(db.query(
      `insert into terranova.reservations (mode, room_id, room_code, category, guest_name, guests,
         check_in, check_out, nightly_rate, total, created_by, created_name)
       select mode, room_id,room_code, category, guest_name, guests,
         check_in, check_out, nightly_rate, total, created_by, created_name
       from terranova.reservations where id = $1`, [reservationId]), { code: '23505' });
  });

  await t.test('un cambio de tarifa exige confirmarla y conserva el precio ya pactado', async () => {
    await write(admin, 'room_update', { ...room, id: roomId, nightlyRate: 180000, active: true });
    await assert.rejects(write(desk, 'confirm', stay('2099-05-01', '2099-05-02')), { code: 'PT409' });
    await write(desk, 'confirm', stay('2099-05-01', '2099-05-02', { expectedNightlyRate: 180000 }));
    const { reservations } = await read(desk, 'reservations', { from: '2099-03-10', to: '2099-03-10' });
    assert.equal(reservations.length, 1);
    assert.equal(reservations[0].total, 450000);
  });

  await t.test('cancelar libera las noches y conserva el historial', async () => {
    await assert.rejects(write(desk, 'cancel', { id: reservationId }), { code: 'PT400' });
    const cancelKey = randomUUID();
    const data = { id: reservationId, reason: 'Cambio de planes ficticio' };
    const cancelled = await write(desk, 'cancel', data, cancelKey);
    assert.deepEqual(await write(desk, 'cancel', data, cancelKey), cancelled);
    await assert.rejects(write(desk, 'cancel', data), { code: 'PT409' });
    assert.equal((await quote('2099-03-10', '2099-03-13')).rooms.length, 1);
    await write(desk, 'confirm', stay('2099-03-10', '2099-03-13', { expectedNightlyRate: 180000 }));
    const list = await read(admin, 'reservations', { from: '2099-03-10', to: '2099-03-12', status: 'cancelled' });
    assert.equal(list.truncated, false);
    assert.equal(list.reservations[0].cancelReason, data.reason);
    assert.equal(list.reservations[0].total, 450000);
    await assert.rejects(db.query('delete from terranova.reservations'), { code: 'PT409' });
    await assert.rejects(db.query('update terranova.reservations set total = total'), { code: 'PT409' });
  });

  await t.test('el listado exige un rango acotado y una habitación inactiva no se ofrece', async () => {
    await assert.rejects(read(desk, 'reservations', {}), { code: 'PT400' });
    await assert.rejects(read(desk, 'reservations', { from: '2099-01-01', to: '2101-01-01' }), { code: 'PT400' });
    await write(admin, 'room_update', { ...room, id: roomId, active: false });
    assert.deepEqual((await quote('2099-06-01', '2099-06-02')).rooms, []);
    await assert.rejects(write(desk, 'confirm', stay('2099-06-01', '2099-06-02')), { code: 'PT409' });
  });
});
