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

test('operación integrada: reserva, ingreso, consumo, salida, caja y aseo', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  for (const file of ['20261209123000_team.sql', '20261209235500_cash_folios.sql', '20261210003000_cash_refunds.sql',
    '20261210010000_reservations.sql', '20261210020000_operations.sql']) {
    await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  }

  async function rpc(name, op, token, data = {}) {
    const { rows } = await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)]);
    return rows[0].result;
  }
  const write = (name) => (person, op, data, requestId = randomUUID()) =>
    rpc(name, op, person.token, { mode: 'example', ...data, requestId });
  const operate = write('terranova_operations');
  const reserve = write('terranova_reservations');
  const cash = write('terranova_cash_v2');
  const board = person => rpc('terranova_operations', 'board', person.token);
  const one = async sql => (await db.query(sql)).rows[0];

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
  const roomId = (await reserve(admin, 'room_create', { code: 'F-1', category: 'Ficticia', capacity: 2, nightlyRate: 100000 })).id;
  const itemId = (await operate(admin, 'item_create', { name: 'Cena ficticia', kind: 'product', price: 150000, stock: 2 })).id;
  const reservationId = (await reserve(desk, 'confirm', {
    roomId, checkIn: today, checkOut: tomorrow, guests: 1, guestName: 'Huésped Ficticio', expectedNightlyRate: 100000,
  })).id;

  let stayId;
  let folioId;
  let shiftId;

  await t.test('el anticipo y el ingreso comparten una sola cuenta con el hospedaje', async () => {
    shiftId = (await cash(desk, 'shift_open', { openingAmount: 0 })).id;
    // Una cuenta manual ajena con la misma referencia y con dinero no se reaprovecha.
    const manualId = (await cash(desk, 'folio_open', { reference: 'R-' + reservationId, label: 'Cuenta manual ajena' })).id;
    await cash(desk, 'payment_add', { folioId: manualId, shiftId, kind: 'advance', lines: [{ method: 'cash', amount: 77000 }] });
    assert.equal((await board(desk)).arrivals[0].account, null);
    folioId = (await operate(desk, 'account_open', { reservationId })).folioId;
    assert.notEqual(folioId, manualId);
    assert.equal((await board(desk)).arrivals[0].account.reference, 'R-' + reservationId + '-2');
    await cash(desk, 'payment_add', { folioId, shiftId, kind: 'advance', lines: [{ method: 'cash', amount: 40000 }] });
    const key = randomUUID();
    const arrival = await operate(desk, 'check_in', { reservationId }, key);
    stayId = arrival.id;
    assert.equal(arrival.folioId, folioId);
    assert.deepEqual(await operate(desk, 'check_in', { reservationId }, key), arrival);
    await assert.rejects(operate(desk, 'check_in', { reservationId }), { code: 'PT409' });
    const [stay] = (await board(desk)).stays;
    assert.equal(stay.account.charged, 100000);
    assert.equal(stay.account.balance, 60000);
    assert.equal((await one('select count(*)::int as n from terranova.cash_folios')).n, 2);
    assert.equal((await rpc('terranova_cash_v2', 'folio', desk.token, { id: manualId })).folio.balance, -77000);
  });

  await t.test('la cuenta activa no se cierra en Caja ni se cancela la reserva', async () => {
    await cash(desk, 'payment_add', { folioId, shiftId, kind: 'payment', lines: [{ method: 'cash', amount: 60000 }] });
    await assert.rejects(cash(desk, 'folio_settle', { folioId }), { code: 'PT409' });
    await assert.rejects(reserve(desk, 'cancel', { id: reservationId, reason: 'Motivo ficticio' }), { code: 'PT409' });
  });

  const consumption = extra => ({ stayId, itemId, quantity: 1, expectedPrice: 150000, ...extra });

  await t.test('el consumo descuenta existencias una vez y valida precio, stock y pago', async () => {
    await assert.rejects(operate(desk, 'consume', consumption({ expectedPrice: 1 })), { code: 'PT409' });
    await assert.rejects(operate(desk, 'consume', consumption({ quantity: 3 })), { code: 'PT409' });
    // Un pago inmediato incompleto revierte cargo, cobro y existencias.
    await assert.rejects(operate(desk, 'consume', consumption({ payment: { shiftId, lines: [{ method: 'cash', amount: 1000 }] } })), { code: 'PT409' });
    assert.equal((await one('select stock from terranova.items')).stock, 2);
    const key = randomUUID();
    await operate(desk, 'consume', consumption(), key);
    await operate(desk, 'consume', consumption(), key);
    assert.equal((await one('select stock from terranova.items')).stock, 1);
    assert.equal((await board(desk)).stays[0].account.balance, 150000);
  });

  await t.test('la salida exige turno y saldo completo; un fallo no deja cambios', async () => {
    await assert.rejects(operate(desk, 'check_out', { stayId }), { code: 'PT409' });
    await assert.rejects(operate(desk, 'check_out', { stayId, payment: { shiftId: shiftId + 99, lines: [{ method: 'cash', amount: 150000 }] } }), { code: 'PT409' });
    await assert.rejects(operate(desk, 'check_out', { stayId, payment: { shiftId, lines: [{ method: 'cash', amount: 1000 }] } }), { code: 'PT409' });
    const state = await board(desk);
    assert.equal(state.rooms[0].occupied, true);
    assert.equal(state.stays[0].account.balance, 150000);
  });

  await t.test('el cobro de $150000 en la salida entra a Caja y libera la habitación', async () => {
    const data = { stayId, payment: { shiftId, lines: [{ method: 'cash', amount: 150000 }] } };
    const key = randomUUID();
    const departure = await operate(desk, 'check_out', data, key);
    assert.deepEqual(await operate(desk, 'check_out', data, key), departure);
    await assert.rejects(operate(desk, 'check_out', data), { code: 'PT409' });
    const overview = await rpc('terranova_cash_v2', 'overview', admin.token);
    // 250000 de la estadía más 77000 de la cuenta manual.
    assert.equal(overview.today.total, 327000);
    assert.equal(overview.current.summary.expected, 327000);
    const account = await rpc('terranova_cash_v2', 'folio', desk.token, { id: folioId });
    assert.ok(account.folio.settledAt);
    assert.equal(account.folio.balance, 0);
    const state = await board(desk);
    assert.deepEqual(state.stays, []);
    assert.equal(state.rooms[0].occupied, false);
    assert.equal(state.rooms[0].cleanStatus, 'dirty');
  });

  await t.test('Aseo solo ve campos de habitación y confirma la limpieza', async () => {
    const view = await board(cleaner);
    assert.deepEqual(Object.keys(view).sort(), ['example', 'rooms', 'today']);
    assert.deepEqual(Object.keys(view.rooms[0]).sort(), ['active', 'category', 'cleanStatus', 'code', 'id', 'occupied']);
    await assert.rejects(operate(cleaner, 'consume', consumption()), { code: 'PT403' });
    await assert.rejects(operate(desk, 'room_clean', { roomId, status: 'clean' }), { code: 'PT403' });
    await assert.rejects(operate(desk, 'item_restock', { id: itemId, quantity: 1 }), { code: 'PT403' });
    await operate(cleaner, 'room_clean', { roomId, status: 'clean' });
    assert.equal((await board(desk)).rooms[0].cleanStatus, 'clean');
  });

  const book = async (room, checkOut = tomorrow, rate = 100000) => (await reserve(desk, 'confirm', {
    roomId: room, checkIn: today, checkOut, guests: 1, guestName: 'Huésped Ficticio', expectedNightlyRate: rate,
  })).id;
  const newRoom = async (code, nightlyRate = 100000) =>
    (await reserve(admin, 'room_create', { code, category: 'Ficticia', capacity: 2, nightlyRate })).id;

  await t.test('una reserva con dinero se cancela solo después de la devolución', async () => {
    const id = await book(await newRoom('F-2'));
    const account = (await operate(desk, 'account_open', { reservationId: id })).folioId;
    await assert.rejects(cash(desk, 'folio_settle', { folioId: account }), { code: 'PT409' });
    await cash(desk, 'payment_add', { folioId: account, shiftId, kind: 'advance', lines: [{ method: 'cash', amount: 30000 }] });
    const cancel = () => reserve(desk, 'cancel', { id, reason: 'Motivo ficticio' });
    await assert.rejects(cancel(), { code: 'PT409' });
    const [paid] = (await rpc('terranova_cash_v2', 'folio', desk.token, { id: account })).payments;
    const refund = await cash(desk, 'refund_request', {
      folioId: account, shiftId, paymentId: paid.id, kind: 'credit', amount: 30000, reason: 'Devolución ficticia',
    });
    await assert.rejects(cancel(), { code: 'PT409' });
    await cash(admin, 'refund_decide', { id: refund.id, approve: true });
    await cancel();
    await cash(desk, 'folio_settle', { folioId: account });
  });

  await t.test('el ingreso exige habitación en servicio y admite pagar el hospedaje completo', async () => {
    const room = await newRoom('F-3');
    const id = await book(room);
    const service = active => reserve(admin, 'room_update', { id: room, category: 'Ficticia', capacity: 2, nightlyRate: 100000, active });
    await service(false);
    await assert.rejects(operate(desk, 'check_in', { reservationId: id }), { code: 'PT409' });
    await service(true);
    const pay = amount => ({ reservationId: id, payment: { shiftId, lines: [{ method: 'cash', amount }] } });
    await assert.rejects(operate(desk, 'check_in', pay(1000)), { code: 'PT409' });
    const arrival = await operate(desk, 'check_in', pay(100000));
    assert.equal((await rpc('terranova_cash_v2', 'folio', desk.token, { id: arrival.folioId })).folio.balance, 0);
  });

  await t.test('un hospedaje mayor al tope por cargo se divide en líneas', async () => {
    const { later } = await one(`select to_char((now() at time zone 'America/Bogota')::date + 2, 'YYYY-MM-DD') as later`);
    const id = await book(await newRoom('F-4', 1000000000), later, 1000000000);
    const { folioId: account } = await operate(desk, 'check_in', { reservationId: id });
    const detail = await rpc('terranova_cash_v2', 'folio', desk.token, { id: account });
    assert.equal(detail.charges.length, 2);
    assert.equal(detail.folio.balance, 2000000000);
  });

  await t.test('el modo real no ve ni modifica registros de ejemplo', async () => {
    const { current } = await rpc('terranova_cash_v2', 'overview', admin.token);
    await cash(desk, 'shift_close', { shiftId, countedAmount: current.summary.expected, note: '' });
    await db.exec("update terranova.cash_config set mode = 'real'");
    const state = await board(admin);
    assert.deepEqual([state.rooms, state.stays, state.items, state.arrivals], [[], [], [], []]);
    await assert.rejects(operate(admin, 'room_clean', { roomId, status: 'dirty' }), { code: 'PT409' });
    await assert.rejects(operate(admin, 'room_clean', { mode: 'real', roomId, status: 'dirty' }), { code: 'PT404' });
    await assert.rejects(operate(admin, 'item_restock', { mode: 'real', id: itemId, quantity: 1 }), { code: 'PT404' });
  });

  await t.test('las tablas y el RPC quedan cerrados al navegador', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select * from terranova.stays'), { code: '42501' });
      await assert.rejects(db.query('select * from terranova.reservation_accounts'), { code: '42501' });
      await assert.rejects(board(admin), { code: '42501' });
      await db.exec('reset role');
    }
  });
});
