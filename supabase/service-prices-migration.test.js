import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const people = {
  admin: { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) },
  desk: { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' },
};
const { admin, desk } = people;
const NEW = '20261214090000_service_prices.sql';

// En producción pueden faltar las migraciones públicas opcionales: se prueba con y sin ellas.
for (const skipped of [[], ['20261211060000_public_no_counts.sql', '20261212150000_public_catalog.sql']]) {
  test('precios únicos, rato de 3 horas y acompañantes' + (skipped.length ? ' (sin migraciones opcionales)' : ''), async t => {
    const db = await PGlite.create();
    t.after(() => db.close());
    await db.exec(['create role anon', 'create role authenticated', 'create role service_role',
      'create schema auth', 'create table auth.users(id uuid primary key, email text)'].join(';'));
    const migrate = async file => db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
    const files = (await readdir(new URL('./migrations/', import.meta.url))).filter(f => f.endsWith('.sql') && f < NEW && !skipped.includes(f)).sort();
    for (const file of files) await migrate(file);

    const rpc = async (name, op, token, data = {}) => (await db.query(
      'select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)])).rows[0].result;
    const write = name => (person, op, data, requestId = randomUUID()) =>
      rpc(name, op, person.token, { mode: 'example', ...data, requestId });
    const reception = write('terranova_reception');
    const reserve = write('terranova_reservations');
    const prices = write('terranova_prices');
    const cash = write('terranova_cash_v2');
    const one = async (sql, args) => (await db.query(sql, args)).rows[0];
    for (const [name, person] of Object.entries(people)) {
      await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
      if (!person.role) await rpc('terranova_team', 'bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
      else await rpc('terranova_team', 'staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
      await rpc('terranova_team', 'session_start', person.token, { authId: person.auth });
      if (person.role) await rpc('terranova_team', 'password_complete', person.token);
    }
    const { today, tomorrow, later } = await one(`select to_char(d, 'YYYY-MM-DD') as today, to_char(d + 1, 'YYYY-MM-DD') as tomorrow,
      to_char(d + 3, 'YYYY-MM-DD') as later from (select (now() at time zone 'America/Bogota')::date as d) x`);
    const category = 'Ficticia';
    const newRoom = async (code, extraPrices) => (await reserve(admin, 'room_create', {
      code, category, capacity: 3, nightlyRate: 80000, amenities: ['fan', 'air_conditioning'], ...(extraPrices && { extraPrices }) })).id;
    const rooms = [await newRoom('F-1', { breakfast: 12000, air_conditioning: 20000 }), await newRoom('F-2', { breakfast: 12000 }),
      await newRoom('F-3', { breakfast: 9000 }), await newRoom('F-4')];
    // Reservada antes de la migración para dos personas: conserva su precio.
    const before = await reserve(desk, 'confirm', { roomId: rooms[3], checkIn: today, checkOut: later, guests: 2,
      guestName: 'Reserva Previa', expectedNightlyRate: 80000 });
    await migrate(NEW);

    const shiftId = (await cash(desk, 'shift_open', { openingAmount: 0 })).id;
    const pay = amount => ({ shiftId, lines: [{ method: 'cash', amount }] });
    const list = async () => (await rpc('terranova_reservations', 'rooms', desk.token)).servicePrices;
    const record = async stayId => (await rpc('terranova_reception', 'records', desk.token)).stays.find(item => item.stayId === stayId);
    const charges = async stayId => (await record(stayId)).charges.map(item => [item.concept, item.amount]);
    const balance = async stayId => Number((await one('select terranova.cash_balance(folio_id) as b from terranova.stays where id = $1', [stayId])).b);
    const person = (name, idNumber = '000222') => ({ name, idType: 'CC', idNumber });
    const guest = { holder: { name: 'Titular Ficticio', idType: 'CC', idNumber: '000111', origin: 'Ciudad Ficticia',
      travelReason: 'Turismo', phoneCode: '+57', phone: '3000000000' }, companions: [], inventory: { tv: false, ac: false, keys: 0, other: '' } };
    const direct = (room, data) => ({ roomId: rooms[room], checkOut: tomorrow, expectedNightlyRate: 80000, agreedTotal: 80000, ...data });
    const makeClean = () => db.exec("update terranova.rooms set clean_status = 'clean' where clean_status = 'dirty'");

    await t.test('toma el precio más repetido y solo Administración lo cambia', async () => {
      assert.deepEqual(await list(), { breakfast: 12000, air_conditioning: 20000 });
      await assert.rejects(prices(desk, 'save', { prices: { companion: 1 } }), { code: 'PT403' });
      for (const bad of [{ companion: 0 }, { companion: 10.5 }, { companion: '15000' }, { otro: 1 }]) {
        await assert.rejects(prices(admin, 'save', { prices: bad }), { code: 'PT400' });
      }
      // Sin valor definido no hay rato ni ingreso posterior de acompañantes.
      await assert.rejects(reception(desk, 'arrival', { ...guest, direct: direct(0, { shortStay: true, agreedTotal: 40000 }) }), /Precios/);
      await prices(admin, 'save', { prices: { companion: 15000, short_stay: 40000, air_conditioning: 25000 } });
      assert.deepEqual(await list(), { breakfast: 12000, air_conditioning: 25000, companion: 15000, short_stay: 40000 });
      const offered = (await rpc('terranova_reservations', 'rooms', desk.token)).rooms.map(room => room.extraPrices);
      assert.ok(offered.every(item => item.breakfast === 12000 && item.air_conditioning === 25000 && !item.short_stay));
      await prices(admin, 'save', { prices: { breakfast: null } });
      assert.equal((await list()).breakfast, undefined);
    });

    await t.test('la web cotiza el acompañante y la reserva lo conserva', async () => {
      const offer = await rpc('terranova_site', 'availability', null, { checkIn: today, checkOut: later, guests: 2 });
      assert.equal(offer.rateOptions[0].extraPrices.companion, 15000);
      assert.equal(offer.rateOptions[0].extraPrices.short_stay, undefined);
      const ask = data => rpc('terranova_site', 'request', null, { mode: 'example', requestId: randomUUID(), checkIn: today, checkOut: later,
        guests: 2, category, guestName: 'Web Ficticia', contact: 'web@example.com', clientHash: 'e'.repeat(64), amenities: ['fan', 'air_conditioning'],
        extras: [], expectedNightlyRate: 80000, ...data });
      await assert.rejects(ask({ expectedExtrasTotal: 0, expectedExtraPrices: {} }), { code: 'PT409' });
      await ask({ expectedExtrasTotal: 45000, expectedExtraPrices: { companion: 15000 } });
      const [request] = (await rpc('terranova_site', 'requests', desk.token)).requests;
      const booked = await rpc('terranova_site', 'request_confirm', desk.token, { mode: 'example', requestId: randomUUID(),
        id: request.id, roomId: rooms[2], expectedNightlyRate: 80000 });
      const extras = await one('select kind, quantity, amount::int from terranova.reservation_extras where reservation_id = $1', [booked.id]);
      assert.deepEqual(extras, { kind: 'companion', quantity: 3, amount: 45000 });
    });

    await t.test('reserva previa: solo paga quien supera lo reservado', async () => {
      const data = { ...guest, reservationId: before.id, companions: [person('Uno'), person('Dos', '000333')] };
      await assert.rejects(reception(desk, 'arrival', data), { code: 'PT409' });
      const { id } = await reception(desk, 'arrival', { ...data, expectedCompanionPrice: 15000, payment: pay(240000 + 45000) });
      assert.deepEqual(await charges(id), [['Acompañante · 3 noche(s)', 45000], ['Hospedaje Hab. F-4 · 3 noche(s)', 240000]]);
      assert.equal(await balance(id), 0);
      await assert.rejects(reception(desk, 'companion_add', { stayId: id, companion: person('Tres'), expectedPrice: 15000 }), /máximo/);
    });

    await t.test('acompañante que entra después: una sola vez, por noches restantes, y se cobra al salir', async () => {
      const { id } = await reception(desk, 'arrival', { ...guest, direct: direct(0, { checkOut: later, agreedTotal: 240000 }), payment: pay(240000) });
      const key = randomUUID();
      const data = { stayId: id, companion: person('Acompañante Tardío'), expectedPrice: 15000 };
      await assert.rejects(reception(desk, 'companion_add', { ...data, expectedPrice: 1 }), { code: 'PT409' });
      await reception(desk, 'companion_add', data, key);
      await reception(desk, 'companion_add', data, key);
      await assert.rejects(reception(desk, 'companion_add', { ...data, companion: person('Otra') }, key), { code: 'PT409' });
      assert.deepEqual((await record(id)).addedCompanions, [data.companion]);
      assert.deepEqual((await charges(id)).at(-1), ['Acompañante Acompañante Tardío · 3 noche(s)', 45000]);
      await assert.rejects(reception(desk, 'departure', { stayId: id }), /saldo/);
      await reception(desk, 'departure', { stayId: id, payment: pay(45000) });
      await makeClean();
    });

    await t.test('rato a tiempo: cobra solo el rato y libera la noche', async () => {
      const key = randomUUID();
      const rato = direct(0, { shortStay: true, agreedTotal: 40000, extras: ['air_conditioning'],
        expectedExtrasTotal: 40000, expectedExtraPrices: { companion: 15000, air_conditioning: 25000 } });
      const data = { ...guest, companions: [person('Uno')], direct: rato, payment: pay(80000) };
      await assert.rejects(reception(desk, 'arrival', { ...data, direct: { ...rato, agreedTotal: 1000 } }), { code: 'PT409' });
      await assert.rejects(reception(desk, 'arrival', { ...data, direct: { ...rato, checkOut: later } }), { code: 'PT409' });
      const arrival = await reception(desk, 'arrival', data, key);
      assert.deepEqual(await reception(desk, 'arrival', data, key), arrival);
      assert.deepEqual(await charges(arrival.id), [['Aire acondicionado · rato de 3 horas', 25000],
        ['Acompañante · 1 persona(s), rato de 3 horas', 15000], ['Hospedaje Hab. F-1 · rato de 3 horas', 40000]]);
      const { shortStay } = await record(arrival.id);
      assert.equal(shortStay.overstayDue, 0);
      assert.ok(shortStay.msLeft > 10_700_000 && shortStay.msLeft <= 10_800_000);
      await reception(desk, 'departure', { stayId: arrival.id, expectedOverstay: 0 });
      await makeClean();
      await reserve(desk, 'confirm', { roomId: rooms[0], checkIn: today, checkOut: tomorrow, guests: 1, guestName: 'Otra Persona', expectedNightlyRate: 80000 });
    });

    await t.test('rato vencido: la salida cobra la diferencia hasta la estadía completa', async () => {
      const { id } = await reception(desk, 'arrival', { ...guest, direct: direct(1, { shortStay: true, agreedTotal: 40000 }) });
      await db.query("update terranova.short_stays set ends_at = now() - interval '1 minute' where stay_id = $1", [id]);
      assert.equal((await record(id)).shortStay.overstayDue, 40000);
      const key = randomUUID();
      await assert.rejects(reception(desk, 'departure', { stayId: id, payment: pay(40000) }), /estadía completa/);
      const data = { stayId: id, expectedOverstay: 40000, payment: pay(80000) };
      const left = await reception(desk, 'departure', data, key);
      assert.deepEqual(await reception(desk, 'departure', data, key), left);
      const { total } = await one(`select sum(c.amount)::int as total from terranova.cash_charges c
        join terranova.stays s on s.folio_id = c.folio_id where s.id = $1`, [id]);
      assert.equal(total, 80000);
    });

    await t.test('el bot lee el rato y el acompañante sin sesión, y nada más', async () => {
      await migrate('20261214120000_bot_prices.sql');
      await db.exec('set role service_role');
      assert.deepEqual(await rpc('terranova_bot_prices', 'prices', null), { example: true, shortStay: 40000, companion: 15000 });
      await assert.rejects(rpc('terranova_bot_prices', 'save', null), { code: 'PT400' });
      await assert.rejects(rpc('terranova_bot_prices', 'prices', admin.token), { code: 'PT400' });
      await db.exec('reset role');
      await prices(admin, 'save', { prices: { short_stay: null } });
      assert.equal((await rpc('terranova_bot_prices', 'prices', null)).shortStay, null);
      for (const role of ['anon', 'authenticated']) {
        await db.exec('set role ' + role);
        await assert.rejects(rpc('terranova_bot_prices', 'prices', null), { code: '42501' });
        await db.exec('reset role');
      }
    });

    await t.test('permisos', async () => {
      for (const role of ['anon', 'authenticated']) {
        await db.exec('set role ' + role);
        await assert.rejects(rpc('terranova_prices', 'list', admin.token), { code: '42501' });
        await db.exec('reset role');
      }
      await db.exec('set role service_role');
      for (const table of ['service_prices', 'short_stays', 'stay_companions']) {
        await assert.rejects(db.query('select * from terranova.' + table), { code: '42501' });
      }
      await rpc('terranova_prices', 'list', admin.token);
      await db.exec('reset role');
    });
  });
}
