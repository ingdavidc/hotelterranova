import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
const desk = { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' };

test('el bot reconoce al huésped por el teléfono de su ficha, sin datos sensibles', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  for (const file of ['20261209123000_team.sql', '20261209235500_cash_folios.sql', '20261210003000_cash_refunds.sql',
    '20261210010000_reservations.sql', '20261210020000_operations.sql', '20261210030000_reception.sql',
    '20261210011000_conversations.sql', '20261211020000_whatsapp_bot.sql']) {
    await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  }
  const rpc = async (name, op, token, data = {}) => (await db.query(
    'select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)])).rows[0].result;
  const write = name => (person, op, data) => rpc(name, op, person.token, { mode: 'example', ...data, requestId: randomUUID() });
  const reception = write('terranova_reception');
  const reserve = write('terranova_reservations');
  const cash = write('terranova_cash_v2');
  const bot = data => rpc('terranova_bot', 'inbound', null, { name: 'Contacto', text: 'Hola', externalId: randomUUID(), ...data });

  for (const [name, person] of Object.entries({ admin, desk })) {
    await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
    if (!person.role) await rpc('terranova_team', 'bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
    else await rpc('terranova_team', 'staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
    await rpc('terranova_team', 'session_start', person.token, { authId: person.auth });
    if (person.role) await rpc('terranova_team', 'password_complete', person.token);
  }
  const { tomorrow } = (await db.query(`select to_char((now() at time zone 'America/Bogota')::date + 1, 'YYYY-MM-DD') as tomorrow`)).rows[0];
  const roomId = (await reserve(admin, 'room_create', { code: 'F-7', category: 'Ficticia doble', capacity: 2, nightlyRate: 90000 })).id;
  const shiftId = (await cash(desk, 'shift_open', { openingAmount: 0 })).id;
  const holder = { name: 'Ana Ficticia', idType: 'CC', idNumber: '000999', origin: 'Ciudad Ficticia', travelReason: 'Turismo', phoneCode: '+57', phone: '300 555 1234' };
  const arrival = await reception(desk, 'arrival', {
    holder, companions: [], inventory: { tv: false, ac: false, keys: 1, other: '' },
    direct: { roomId, checkOut: tomorrow, expectedNightlyRate: 90000 }, payment: { shiftId, lines: [{ method: 'cash', amount: 90000 }] },
  });

  await t.test('alojada: nombre, habitación, fechas y Wi-Fi; nunca documento ni procedencia', async () => {
    const { guest } = await bot({ chatKey: '573005551234@s.whatsapp.net', phone: '573005551234' });
    assert.equal(guest.name, 'Ana Ficticia');
    assert.equal(guest.previousStays, 0);
    assert.deepEqual(guest.stay, {
      room: 'F-7', category: 'Ficticia doble', checkIn: guest.stay.checkIn, checkOut: tomorrow,
      wifiNetwork: 'Terranova_Guest', wifiPin: arrival.wifiPin,
    });
    assert.doesNotMatch(JSON.stringify(guest), /000999|Ciudad Ficticia|Turismo|CC/);
  });

  await t.test('un número desconocido o sin teléfono no recibe datos', async () => {
    assert.equal((await bot({ chatKey: '573001112222@s.whatsapp.net', phone: '573001112222' })).guest, null);
    assert.equal((await bot({ chatKey: '12345678901234@lid' })).guest, null);
  });

  await t.test('después de la salida: cliente que vuelve, sin estadía ni Wi-Fi', async () => {
    await reception(desk, 'departure', { stayId: arrival.id, returned: { tv: true, keys: true, other: true } });
    const { guest } = await bot({ chatKey: '573005551234@s.whatsapp.net', phone: '573005551234' });
    assert.equal(guest.previousStays, 1);
    assert.equal(guest.stay, null);
  });

});
