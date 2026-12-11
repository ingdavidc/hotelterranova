import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
const desk = { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' };

test('adicionales pagados: tarifas, cotización, solicitud web, reserva e ingreso', async t => {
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
    '20261210194000_public_room_amenities.sql',
  ]) {
    await migrate(file);
  }

  async function rpc(name, op, token, data = {}) {
    const { rows } = await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)]);
    return rows[0].result;
  }
  const write = data => ({ mode: 'example', requestId: randomUUID(), ...data });
  const reservations = (op, data, person = desk) => rpc('terranova_reservations', op, person.token, data);
  const site = (op, data, person) => rpc('terranova_site', op, person?.token ?? null, data);
  const reception = data => rpc('terranova_reception', 'arrival', desk.token, write(data));
  const operations = (op, data = {}) => rpc('terranova_operations', op, desk.token, data);
  const count = async table => (await db.query('select count(*)::int as total from terranova.' + table)).rows[0].total;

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
  const room = (code, nightlyRate, amenities, extra = {}) => ({
    code, category, capacity: 2, nightlyRate, amenities, ...extra,
  });
  const ids = {};
  for (const [code, rate] of [['F-1', 100000], ['F-2', 100000], ['F-3', 100000], ['F-4', 100000], ['F-5', 100000]]) {
    ids[code] = (await reservations('room_create', write(room(code, rate, ['fan', 'air_conditioning'])), admin)).id;
  }

  const today = (await db.query("select to_char((now() at time zone 'America/Bogota')::date, 'YYYY-MM-DD') as d")).rows[0].d;
  const plus = days => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
  const stay = { checkIn: today, checkOut: plus(3), guests: 2 };
  const book = (code, extra = {}) => write({
    roomId: ids[code], ...stay, guestName: 'Persona Ficticia', expectedNightlyRate: 100000, ...extra,
  });

  // Reserva creada antes de la migración.
  const old = await reservations('confirm', book('F-1'));
  await migrate('20261210224500_room_extras.sql');

  // 2 huéspedes x 3 noches: desayuno 6 x 10.000 y aire 3 x 20.000.
  const prices = { breakfast: 10000, air_conditioning: 20000, jacuzzi: 50000 };
  const chosen = { extras: ['breakfast', 'air_conditioning'],
    expectedExtraPrices: { breakfast: 10000, air_conditioning: 20000 }, expectedExtrasTotal: 120000 };
  const update = (code, extraPrices) => write({
    id: ids[code], ...room(code, 100000, ['fan', 'air_conditioning'], { extraPrices }), active: true,
  });

  await t.test('solo Administración fija precios y deben ser positivos', async () => {
    await assert.rejects(reservations('room_update', update('F-2', prices)), { code: 'PT403' });
    for (const bad of [{ breakfast: 0 }, { breakfast: 1.5 }, { fan: 1000 }, { jacuzzi: '5' }]) {
      await assert.rejects(reservations('room_update', update('F-2', bad), admin), { code: 'PT400' });
    }
    for (const code of Object.keys(ids)) await reservations('room_update', update(code, prices), admin);
    const listed = (await reservations('rooms', {})).rooms.find(item => item.id === ids['F-2']);
    assert.deepEqual(listed.extraPrices, prices);
  });

  await t.test('rechaza ventilador, instalación ausente y total distinto sin dejar reservas', async () => {
    const before = await count('reservations');
    await assert.rejects(reservations('confirm', book('F-2', { extras: ['fan'], expectedExtrasTotal: 0 })), { code: 'PT400' });
    await assert.rejects(reservations('confirm', book('F-2', { extras: ['jacuzzi'], expectedExtrasTotal: 150000 })), { code: 'PT409' });
    await assert.rejects(reservations('confirm', book('F-2', { ...chosen, expectedExtrasTotal: 1 })), { code: 'PT409' });
    await assert.rejects(reservations('confirm', book('F-2', {
      ...chosen, expectedExtraPrices: { breakfast: 5000, air_conditioning: 30000 },
    })), { code: 'PT409' });
    assert.equal(await count('reservations'), before);
    assert.equal(await count('reservation_extras'), 0);
  });

  let booked;
  await t.test('la reserva conserva su cotización y el reintento no duplica', async () => {
    const data = book('F-2', chosen);
    booked = await reservations('confirm', data);
    await reservations('room_update', update('F-2', { breakfast: 99000 }), admin);
    assert.equal((await reservations('confirm', data)).id, booked.id);
    assert.equal(await count('reservation_extras'), 2);
    const arrival = (await operations('board')).arrivals.find(item => item.id === booked.id);
    assert.equal(arrival.total, 300000);
    assert.equal(arrival.extrasTotal, 120000);
  });

  let shiftId;
  await t.test('el ingreso carga una vez cada adicional y el pago cubre todo', async () => {
    await rpc('terranova_cash', 'shift_open', desk.token, write({ openingAmount: 1000 }));
    shiftId = (await db.query('select id from terranova.cash_shifts where closed_at is null')).rows[0].id;
    const pay = amount => ({ shiftId, lines: [{ method: 'cash', reference: '', amount }] });
    const data = write({ reservationId: booked.id, payment: pay(420000) });
    await assert.rejects(operations('check_in', { ...data, requestId: randomUUID(), payment: pay(300000) }), { code: 'PT409' });
    const done = await operations('check_in', data);
    await operations('check_in', data);
    const { rows } = await db.query('select amount::int from terranova.cash_charges where folio_id = $1 order by amount', [done.folioId]);
    assert.deepEqual(rows.map(row => row.amount), [60000, 60000, 300000]);
  });

  await t.test('una reserva anterior no recibe adicionales', async () => {
    const done = await operations('check_in', write({ reservationId: old.id }));
    const { rows } = await db.query('select amount::int from terranova.cash_charges where folio_id = $1', [done.folioId]);
    assert.deepEqual(rows.map(row => row.amount), [300000]);
  });

  await t.test('llegada directa con y sin monto acordado', async () => {
    const holder = { name: 'Persona Ficticia', idType: 'CC', idNumber: '000000', origin: 'Ciudad Ficticia',
      travelReason: 'Turismo', phoneCode: '+57', phone: '0000000' };
    const direct = (code, extra) => ({
      direct: { roomId: ids[code], checkOut: stay.checkOut, expectedNightlyRate: 100000, ...extra },
      holder, companions: [{ name: 'Acompañante Ficticio', idType: 'CC', idNumber: '111111' }],
      inventory: { tv: false, ac: false, keys: 0, other: '' },
    });
    for (const [code, agreed, lodging] of [['F-3', { agreedTotal: 250000 }, 250000], ['F-4', {}, 300000]]) {
      const done = await reception({
        ...direct(code, { ...agreed, ...chosen }),
        payment: { shiftId, lines: [{ method: 'cash', reference: '', amount: lodging + 120000 }] },
      });
      const { rows } = await db.query('select amount::int from terranova.cash_charges where folio_id = $1 order by amount', [done.folioId]);
      assert.deepEqual(rows.map(row => row.amount), [60000, 60000, lodging]);
    }
  });

  await t.test('web: opción exacta, foto de precios y confirmación sin cobrar de más', async () => {
    const dates = { checkIn: '2099-03-10', checkOut: '2099-03-13', guests: 2 };
    const offer = await site('availability', dates);
    assert.doesNotMatch(JSON.stringify(offer), /F-\d|roomId|"id"|code/);
    // F-2 quedó solo con desayuno a 99.000; las demás conservan la matriz completa sin jacuzzi.
    assert.deepEqual(offer.rateOptions.map(item => [item.available, item.extraPrices]), [
      [4, { breakfast: 10000, air_conditioning: 20000 }],
      [1, { breakfast: 99000 }],
    ]);
    const ask = (extra = {}) => ({
      ...dates, mode: 'example', requestId: randomUUID(), category, amenities: ['fan', 'air_conditioning'],
      guestName: 'Persona Ficticia', contact: 'ficticia@example.com',
      clientHash: randomUUID().replaceAll('-', '').repeat(2), expectedNightlyRate: 100000, ...chosen, ...extra,
    });
    const before = await count('stay_requests');
    await assert.rejects(site('request', ask({ expectedExtrasTotal: 1 })), { code: 'PT409' });
    await assert.rejects(site('request', ask({ expectedNightlyRate: 1 })), { code: 'PT409' });
    await assert.rejects(site('request', ask({
      expectedExtraPrices: { breakfast: 5000, air_conditioning: 30000 },
    })), { code: 'PT409' });
    for (const extras of ['breakfast', null, ['fan'], ['breakfast', 'breakfast']]) {
      await assert.rejects(site('request', ask({ extras })), { code: 'PT400' });
    }
    assert.equal(await count('stay_requests'), before);

    const data = ask();
    const created = await site('request', data);
    for (const code of Object.keys(ids)) await reservations('room_update', update(code, { breakfast: 70000 }), admin);
    assert.deepEqual(await site('request', data), created);
    const pending = (await site('requests', {}, desk)).requests.find(item => item.reference === created.reference);
    assert.equal(pending.quote.total, 120000);

    const confirm = () => write({ id: pending.id, roomId: ids['F-5'], expectedNightlyRate: 100000 });
    await db.query('update terranova.rooms set nightly_rate = 110000 where id = $1', [ids['F-5']]);
    await assert.rejects(site('request_confirm', { ...confirm(), expectedNightlyRate: 110000 }, desk), { code: 'PT409', message: /más de lo cotizado/ });
    await db.query('update terranova.rooms set nightly_rate = 100000 where id = $1', [ids['F-5']]);
    const unrelated = confirm();
    await reservations('confirm', book('F-3', {
      requestId: unrelated.requestId, ...dates,
    }));
    await assert.rejects(site('request_confirm', { ...unrelated, roomId: ids['F-3'] }, desk), {
      code: 'PT409', message: /adicionales cotizados/,
    });
    assert.equal((await site('requests', {}, desk)).requests.find(item => item.reference === created.reference).id, pending.id);
    const decimalId = confirm();
    const { rows: [{ result: confirmed }] } = await db.query(
      "select public.terranova_site('request_confirm', $1, jsonb_set($2::jsonb, '{id}', to_jsonb($3::numeric))) as result",
      [desk.token, JSON.stringify(decimalId), String(decimalId.id) + '.0']);
    const { rows } = await db.query('select sum(amount)::int as total from terranova.reservation_extras where reservation_id = $1', [confirmed.id]);
    assert.equal(rows[0].total, 120000);
    // El contexto no se filtra a una reserva posterior.
    const plain = await reservations('confirm', book('F-5', { checkIn: plus(10), checkOut: plus(11) }));
    assert.equal((await db.query('select 1 from terranova.reservation_extras where reservation_id = $1', [plain.id])).rows.length, 0);
  });

  await t.test('las funciones internas son privadas', async () => {
    await db.exec('set role service_role');
    await assert.rejects(db.query("select terranova.reception_core('records', null, '{}')"), { code: '42501' });
    await db.exec('reset role');
  });
});
