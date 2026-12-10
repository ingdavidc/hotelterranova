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

test('recepción: ficha, PIN, consumos, devolución de inventario y estadías previas', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  const migrate = async file => db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  for (const file of ['20261209123000_team.sql', '20261209235500_cash_folios.sql', '20261210003000_cash_refunds.sql',
    '20261210010000_reservations.sql', '20261210020000_operations.sql']) {
    await migrate(file);
  }

  async function rpc(name, op, token, data = {}) {
    const { rows } = await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)]);
    return rows[0].result;
  }
  const write = name => (person, op, data, requestId = randomUUID()) =>
    rpc(name, op, person.token, { mode: 'example', ...data, requestId });
  const reception = write('terranova_reception');
  const operate = write('terranova_operations');
  const reserve = write('terranova_reservations');
  const cash = write('terranova_cash_v2');
  const records = async () => (await rpc('terranova_reception', 'records', desk.token)).stays;
  const one = async sql => (await db.query(sql)).rows[0];
  const counts = () => one(`select (select count(*) from terranova.reservations)::int as reservations,
    (select count(*) from terranova.stays)::int as stays, (select count(*) from terranova.cash_charges)::int as charges,
    (select count(*) from terranova.cash_payments)::int as payments`);

  for (const [name, person] of Object.entries(people)) {
    await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
    if (!person.role) {
      await rpc('terranova_team', 'bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
    } else {
      await rpc('terranova_team', 'staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
    }
    await rpc('terranova_team', 'session_start', person.token, { authId: person.auth });
    if (person.role) await rpc('terranova_team', 'password_complete', person.token);
  }

  const { today, tomorrow } = await one(`select to_char((now() at time zone 'America/Bogota')::date, 'YYYY-MM-DD') as today,
    to_char((now() at time zone 'America/Bogota')::date + 1, 'YYYY-MM-DD') as tomorrow`);
  const newRoom = async code => (await reserve(admin, 'room_create', { code, category: 'Ficticia', capacity: 2, nightlyRate: 100000 })).id;
  const book = async roomId => (await reserve(desk, 'confirm', {
    roomId, checkIn: today, checkOut: tomorrow, guests: 1, guestName: 'Huésped Ficticio', expectedNightlyRate: 100000,
  })).id;
  const shiftId = (await cash(desk, 'shift_open', { openingAmount: 0 })).id;
  const itemId = (await operate(admin, 'item_create', { name: 'Agua ficticia', kind: 'product', price: 3000, stock: 5 })).id;

  // Estadía creada antes de aplicar la migración nueva.
  const oldStay = (await operate(desk, 'check_in', { reservationId: await book(await newRoom('F-0')) })).id;
  await migrate('20261210030000_reception.sql');

  const guest = {
    holder: { name: 'Titular Ficticio', idType: 'CC', idNumber: '000111', origin: 'Ciudad Ficticia', travelReason: 'Turismo', phoneCode: '+57', phone: '3000000000' },
    companions: [{ name: 'Acompañante Ficticio', idType: 'TI', idNumber: '000222' }],
    inventory: { tv: true, ac: false, keys: 2, other: 'Secador' },
  };
  const roomId = await newRoom('F-1');
  const direct = { roomId, checkOut: tomorrow, expectedNightlyRate: 100000 };
  const pay = amount => ({ shiftId, lines: [{ method: 'cash', amount }] });
  let stayId;
  let folioId;

  await t.test('un ingreso rechazado no deja reserva, estadía ni dinero', async () => {
    const before = await counts();
    const third = { name: 'Tercera Persona', idType: 'CC', idNumber: '000333' };
    for (const data of [
      { ...guest, direct, companions: [...guest.companions, third] },
      { ...guest, direct, holder: { ...guest.holder, idNumber: '' } },
      { ...guest, direct, inventory: { ...guest.inventory, keys: 6 } },
      { ...guest, direct, payment: pay(1000) },
      { ...guest, direct: { ...direct, expectedNightlyRate: 1 } },
    ]) {
      await assert.rejects(reception(desk, 'arrival', data), error => /^PT4/.test(error.code));
    }
    assert.deepEqual(await counts(), before);
  });

  await t.test('llegada directa guarda la ficha y el reintento conserva PIN y pago', async () => {
    const key = randomUUID();
    const data = { ...guest, direct, payment: pay(100000) };
    const arrival = await reception(desk, 'arrival', data, key);
    ({ id: stayId, folioId } = arrival);
    assert.match(arrival.wifiPin, /^[0-9]{6}$/);
    const after = await counts();
    assert.deepEqual(await reception(desk, 'arrival', data, key), arrival);
    await assert.rejects(reception(desk, 'arrival', { ...data, holder: { ...guest.holder, name: 'Otro Nombre' } }, key), { code: 'PT409' });
    assert.deepEqual(await counts(), after);
    const { record } = (await records()).find(item => item.stayId === stayId);
    assert.deepEqual(record.holder, guest.holder);
    assert.deepEqual(record.companions, guest.companions);
    assert.deepEqual(record.inventory, guest.inventory);
    assert.equal(record.wifiPin, arrival.wifiPin);
  });

  await t.test('llegada desde una reserva existente', async () => {
    const reservationId = await book(await newRoom('F-2'));
    // Un total enviado junto a una reserva no cambia su tarifa pactada.
    const arrival = await reception(desk, 'arrival', { ...guest, reservationId, agreedTotal: 1 });
    assert.match(arrival.wifiPin, /^[0-9]{6}$/);
    assert.deepEqual(await one(`select total::int, agreed_total from terranova.reservations where id = ${reservationId}`),
      { total: 100000, agreed_total: null });
  });

  await t.test('Aseo y los roles públicos no acceden a fichas', async () => {
    await assert.rejects(rpc('terranova_reception', 'records', cleaner.token), { code: 'PT403' });
    await assert.rejects(reception(cleaner, 'departure', { stayId }), { code: 'PT403' });
    await assert.rejects(rpc('terranova_reception', 'records', null), { code: 'PT401' });
    const board = await rpc('terranova_operations', 'board', cleaner.token);
    assert.ok(!JSON.stringify(board).includes('Titular Ficticio'));
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select * from terranova.stay_records'), { code: '42501' });
      if (role !== 'service_role') await assert.rejects(rpc('terranova_reception', 'records', desk.token), { code: '42501' });
      await db.exec('reset role');
    }
  });

  await t.test('el carrito de consumos es atómico y no se duplica', async () => {
    const lines = [
      { itemId, quantity: 2, expectedPrice: 3000, paid: true },
      { description: 'Lavandería ficticia', amount: 8000, paid: false },
    ];
    const before = await counts();
    await assert.rejects(reception(desk, 'consume_batch', { stayId, lines }), { code: 'PT400' });
    assert.deepEqual(await counts(), before);
    assert.equal((await one('select stock from terranova.items')).stock, 5);
    const data = { stayId, lines, payment: { shiftId, method: 'cash', reference: '' } };
    const key = randomUUID();
    await reception(desk, 'consume_batch', data, key);
    await reception(desk, 'consume_batch', data, key);
    assert.equal((await one('select stock from terranova.items')).stock, 3);
    assert.equal((await rpc('terranova_cash_v2', 'folio', desk.token, { id: folioId })).folio.balance, 8000);
    const { charges } = (await records()).find(item => item.stayId === stayId);
    assert.deepEqual(charges.map(item => item.paidNow), [false, true, false]);
  });

  await t.test('llegada directa cobra exactamente el total acordado por 2 noches', async () => {
    const room = await newRoom('F-3');
    const { later } = await one(`select to_char((now() at time zone 'America/Bogota')::date + 2, 'YYYY-MM-DD') as later`);
    const agreedStay = { roomId: room, checkOut: later, expectedNightlyRate: 100000, agreedTotal: 123456 };
    const before = await counts();
    for (const bad of [0, -1, 1.5, '123456', null, 90000000001]) {
      await assert.rejects(reception(desk, 'arrival', { ...guest, direct: { ...agreedStay, agreedTotal: bad } }), { code: 'PT400' });
    }
    await assert.rejects(reception(desk, 'arrival', { ...guest, direct: { ...agreedStay, expectedNightlyRate: 1 } }), { code: 'PT409' });
    assert.deepEqual(await counts(), before);
    const data = { ...guest, direct: agreedStay, payment: pay(123456) };
    const key = randomUUID();
    const arrival = await reception(desk, 'arrival', data, key);
    assert.deepEqual(await reception(desk, 'arrival', data, key), arrival);
    const entry = (await records()).find(item => item.stayId === arrival.id);
    assert.deepEqual(entry.charges.map(item => item.amount), [123456]);
    assert.deepEqual(entry.payments.map(item => item.amount), [123456]);
    assert.equal((await rpc('terranova_cash_v2', 'folio', desk.token, { id: arrival.folioId })).folio.balance, 0);
    assert.deepEqual(await one(`select total::int, nightly_rate::int, agreed_total::int, check_out - check_in as nights
      from terranova.reservations where room_id = ${room}`), { total: 123456, nightly_rate: 100000, agreed_total: 123456, nights: 2 });
    // La misma habitación no se vende dos veces.
    await assert.rejects(reception(desk, 'arrival', { ...guest, direct: agreedStay }), { code: 'PT409' });
  });

  await t.test('la salida exige devolver todo, también por la ruta anterior', async () => {
    const all = { tv: true, keys: true, other: true };
    await assert.rejects(operate(desk, 'check_out', { stayId, payment: pay(8000) }), { code: 'PT409' });
    await assert.rejects(reception(desk, 'departure', { stayId, returned: { ...all, keys: false }, payment: pay(8000) }), { code: 'PT409' });
    // Un pago incompleto revierte también la devolución.
    await assert.rejects(reception(desk, 'departure', { stayId, returned: all, payment: pay(1) }), { code: 'PT409' });
    assert.equal((await one('select count(*)::int as n from terranova.stay_records where returned_at is not null')).n, 0);
    const data = { stayId, returned: all, payment: pay(8000) };
    const key = randomUUID();
    const departure = await reception(desk, 'departure', data, key);
    assert.deepEqual(await reception(desk, 'departure', data, key), departure);
    assert.equal((await one('select clean_status from terranova.rooms where id = ' + roomId)).clean_status, 'dirty');
    assert.equal((await one('select count(*)::int as n from terranova.stay_records where returned_at is not null')).n, 1);
  });

  await t.test('una estadía sin ficha se lista así y registra su salida', async () => {
    assert.equal((await records()).find(item => item.stayId === oldStay).record, null);
    await reception(desk, 'departure', { stayId: oldStay, payment: pay(100000) });
    assert.equal((await records()).some(item => item.stayId === oldStay), false);
  });
});
