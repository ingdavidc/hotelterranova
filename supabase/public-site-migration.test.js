import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
const desk = { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' };
const cleaner = { auth: '00000000-0000-4000-8000-000000000003', token: 'c'.repeat(64), role: 'housekeeping' };

test('web pública: disponibilidad, solicitud a reserva, permisos, contenido y modos', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  for (const file of [
    '20261209123000_team.sql', '20261209223200_staff_password_recovery.sql', '20261209235500_cash_folios.sql',
    '20261210003000_cash_refunds.sql', '20261210010000_reservations.sql', '20261210020000_operations.sql',
    '20261210021000_public_site.sql',
  ]) {
    await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  }

  async function rpc(name, op, token, data = {}) {
    const { rows } = await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)]);
    return rows[0].result;
  }
  const site = (op, data, person) => rpc('terranova_site', op, person?.token ?? null, data);

  for (const [name, person] of Object.entries({ admin, desk, cleaner })) {
    await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
    if (!person.role) {
      await rpc('terranova_team', 'bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
    } else {
      await rpc('terranova_team', 'staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
    }
    await rpc('terranova_team', 'session_start', person.token, { authId: person.auth });
    if (person.role) await rpc('terranova_team', 'password_complete', person.token);
  }
  const { id: roomId } = await rpc('terranova_reservations', 'room_create', admin.token, {
    mode: 'example', requestId: randomUUID(), code: 'F-101', category: 'Ficticia doble', capacity: 2, nightlyRate: 150000,
  });

  const dates = { checkIn: '2099-03-10', checkOut: '2099-03-12', guests: 2 };
  const ask = (extra = {}) => ({
    ...dates, mode: 'example', requestId: randomUUID(), category: 'Ficticia doble',
    guestName: 'José Ficticio Peña', contact: 'jose@example.com', clientHash: 'f'.repeat(64), ...extra,
  });
  const pending = async () => (await site('requests', {}, desk)).requests;
  const confirm = (id, extra = {}) => site('request_confirm',
    { id, roomId, expectedNightlyRate: 150000, mode: 'example', requestId: randomUUID(), ...extra }, desk);

  await t.test('solo service_role ejecuta el RPC y las tablas son privadas', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select contact from terranova.stay_requests'), { code: '42501' });
      if (role !== 'service_role') await assert.rejects(site('availability', dates), { code: '42501' });
      await db.exec('reset role');
    }
  });

  await t.test('la disponibilidad pública solo agrupa por categoría', async () => {
    const offer = await site('availability', dates);
    assert.equal(offer.example, true);
    assert.deepEqual(offer.categories, [{ category: 'Ficticia doble', available: 1, nightlyRateFrom: 150000, totalFrom: 300000 }]);
    assert.doesNotMatch(JSON.stringify(offer), /F-101|roomId|code/);
    assert.deepEqual((await site('availability', { ...dates, guests: 3 })).categories, []);
    await assert.rejects(site('availability', { ...dates, checkOut: dates.checkIn }), { code: 'PT400' });
  });

  let first;
  let second;
  await t.test('una solicitud es idempotente y no ocupa la habitación', async () => {
    const data = ask();
    const created = await site('request', data);
    assert.deepEqual(await site('request', data), created);
    await assert.rejects(site('request', { ...data, guestName: 'Otra Persona' }), { code: 'PT409' });
    await assert.rejects(site('request', ask({ contact: 'sin contacto' })), { code: 'PT400' });
    await site('request', ask({ contact: '+57 000 000 0000' }));
    assert.equal((await site('availability', dates)).categories[0].available, 1);
    [first, second] = await pending();
    assert.equal(first.reference, created.reference);
  });

  await t.test('solo Recepción y Administración ven y deciden solicitudes', async () => {
    await assert.rejects(site('requests', {}), { code: 'PT401' });
    await assert.rejects(site('requests', {}, cleaner), { code: 'PT403' });
    assert.equal((await site('requests', {}, admin)).requests.length, 2);
  });

  await t.test('confirmar crea una sola reserva vinculada y avisa si ya no hay cupo', async () => {
    const confirmed = await confirm(first.id);
    assert.equal((await confirm(first.id)).id, confirmed.id);
    await assert.rejects(confirm(second.id), { code: 'PT409', message: /ya está reservada/ });
    const { rows } = await db.query('select count(*)::int as total from terranova.reservations');
    assert.equal(rows[0].total, 1);
    assert.deepEqual((await site('availability', dates)).categories, []);
    await site('request_reject', { id: second.id, mode: 'example', reason: 'Sin disponibilidad' }, desk);
    assert.deepEqual(await pending(), []);
    // El historial conserva el estado y la reserva vinculada, solo para Recepción y Administración.
    for (const person of [desk, admin]) {
      const { decided } = await site('requests', {}, person);
      const byId = Object.fromEntries(decided.map(item => [item.id, item]));
      assert.equal(decided.length, 2);
      assert.deepEqual(byId[first.id], {
        id: first.id, reference: first.reference, contact: first.contact, status: 'confirmed', reservationId: confirmed.id,
      });
      assert.equal(byId[second.id].status, 'rejected');
      assert.equal(byId[second.id].reservationId, null);
    }
    await assert.rejects(site('requests', {}, cleaner), { code: 'PT403' });
    await assert.rejects(site('requests', {}), { code: 'PT401' });
  });

  await t.test('limita las solicitudes por origen', async () => {
    const later = { checkIn: '2099-05-01', checkOut: '2099-05-02' };
    for (let count = 0; count < 3; count += 1) await site('request', ask(later));
    await assert.rejects(site('request', ask(later)), { code: 'PT429' });
  });

  const content = { heroContent: { title: 'Contenido de prueba' } };
  await t.test('solo Administración publica y la versión evita sobrescrituras', async () => {
    assert.deepEqual(await site('content', {}), { example: true, version: 0, content: null });
    const save = { mode: 'example', version: 0, content };
    await assert.rejects(site('content_save', save, desk), { code: 'PT403' });
    await assert.rejects(site('content_save', save), { code: 'PT401' });
    assert.equal((await site('content_save', save, admin)).version, 1);
    await assert.rejects(site('content_save', save, admin), { code: 'PT409' });
    assert.deepEqual((await site('content', {})).content, content);
  });

  await t.test('el modo real no muestra nada del modo ejemplo', async () => {
    await db.exec("update terranova.cash_config set mode = 'real'");
    assert.deepEqual(await site('content', {}), { example: false, version: 0, content: null });
    assert.deepEqual((await site('availability', { ...dates, checkIn: '2099-06-01', checkOut: '2099-06-02' })).categories, []);
    assert.deepEqual(await pending(), []);
    await assert.rejects(site('request', ask()), { code: 'PT409' });
  });
});
