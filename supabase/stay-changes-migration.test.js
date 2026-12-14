import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
const cleaner = { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64) };
const optional = ['20261211060000_public_no_counts.sql', '20261212150000_public_catalog.sql'];

for (const skipped of [[], optional]) {
  test('extender y cambiar de habitación' + (skipped.length ? ' (sin migraciones opcionales)' : ''), async t => {
    const db = await PGlite.create();
    t.after(() => db.close());
    await db.exec(['create role anon', 'create role authenticated', 'create role service_role',
      'create schema auth', 'create table auth.users(id uuid primary key, email text)'].join(';'));
    const files = (await readdir(new URL('./migrations/', import.meta.url))).filter(f => f.endsWith('.sql') && !skipped.includes(f)).sort();
    for (const file of files) await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
    await db.exec("update terranova.cash_config set mode = 'real' where true");
    const rpc = async (name, op, data = {}, token = admin.token) => {
      await db.exec('set role service_role');
      try {
        return (await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)])).rows[0].result;
      } finally { await db.exec('reset role'); }
    };
    const write = data => ({ mode: 'real', requestId: randomUUID(), ...data });
    const days = {};
    for (let n = -2; n < 12; n++) days[n] = (await db.query("select to_char((now() at time zone 'America/Bogota')::date + $1::int, 'YYYY-MM-DD') as d", [n])).rows[0].d;
    const pin = (name, n) => db.exec(`create or replace function terranova.${name}() returns date language sql stable set search_path = '' as $f$ select (now() at time zone 'America/Bogota')::date + ${n} $f$`);
    await pin('night_date', 0);
    await pin('arrival_date', 0);
    for (const person of [admin, cleaner]) await db.query('insert into auth.users values ($1, $2)', [person.auth, person.auth + '@example.com']);
    await rpc('terranova_team', 'bootstrap_admin', { authId: admin.auth, name: 'Persona Ficticia', username: 'admin' }, null);
    await rpc('terranova_team', 'session_start', { authId: admin.auth });
    await db.query("insert into terranova.staff (auth_id, name, username, job_title, role, active, must_change) values ($1, 'Aseo Ficticio', 'aseo', 'Aseo', 'housekeeping', true, false)", [cleaner.auth]);
    await rpc('terranova_team', 'session_start', { authId: cleaner.auth }, cleaner.token);
    await rpc('terranova_prices', 'save', write({ prices: { companion: 20000, breakfast: 8000, air_conditioning: 10000, short_stay: 30000 } }));
    const shift = (await rpc('terranova_cash', 'shift_open', write({ openingAmount: 0 }))).id;
    const holder = { name: 'Huésped Ficticio', idType: 'CC', idNumber: '00000', origin: 'Ficticia', travelReason: 'Otro', phoneCode: '+57', phone: '3000000000' };
    const inventory = { tv: false, ac: false, keys: 0, other: '' };
    const person = { name: 'Persona Dos', idType: 'CC', idNumber: '00001' };
    const addRoom = async (code, nightlyRate = 80000, amenities = ['air_conditioning'], capacity = 3) =>
      (await rpc('terranova_reservations', 'room_create', write({ code, category: 'Cat ' + nightlyRate, capacity, nightlyRate, amenities }))).id;
    const arrive = async (roomId, nights, { agreedTotal = 80000 * nights, companions = [], ...direct } = {}) => (await rpc('terranova_reception', 'arrival', write({
      direct: { roomId, checkOut: days[nights], expectedNightlyRate: 80000, agreedTotal, ...direct }, holder, companions, inventory }))).id;
    const reserve = (roomId, from, to) => rpc('terranova_reservations', 'confirm', write({ roomId, checkIn: days[from], checkOut: days[to], guests: 1, guestName: 'Otra Reserva', expectedNightlyRate: 80000 }));
    const change = (op, data, token) => rpc('terranova_stay_changes', op, data, token);
    const options = stayId => change('options', { stayId });
    const board = async id => (await rpc('terranova_operations', 'board')).stays.find(item => item.id === id);
    const nights = async roomId => (await db.query("select to_char(night, 'YYYY-MM-DD') as d from terranova.reservation_nights where room_id = $1 order by night", [roomId])).rows.map(row => row.d);
    const leave = async id => {
      const { account } = await board(id);
      return rpc('terranova_reception', 'departure', write({ stayId: id, returned: {},
        ...(account.balance > 0 && { payment: { shiftId: shift, lines: [{ method: 'cash', reference: '', amount: account.balance }] } }) }));
    };
    await pin('night_date', -1);

    await t.test('extiende con las mismas condiciones y cobra cada noche una sola vez', async () => {
      const roomId = await addRoom('201');
      const id = await arrive(roomId, 2, { agreedTotal: 140000, companions: [person], extras: ['breakfast', 'air_conditioning'],
        expectedExtrasTotal: 2 * (20000 + 16000 + 10000), expectedExtraPrices: { companion: 20000, breakfast: 8000, air_conditioning: 10000 } });
      const before = (await board(id)).account.balance;
      const info = await options(id);
      assert.deepEqual(info.night, { lodging: 70000, extras: 10000, breakfast: 16000, companions: 20000 });
      assert.deepEqual([info.nightTotal, info.minCheckOut, info.maxCheckOut], [116000, days[3], null]);
      await assert.rejects(change('extend', write({ stayId: id, checkOut: days[2], expectedAmount: 0 })), { code: 'PT400' });
      await assert.rejects(change('extend', write({ stayId: id, checkOut: days[4], expectedAmount: 1 })), { code: 'PT409' });
      const command = write({ stayId: id, checkOut: days[4], expectedAmount: 232000 });
      const done = await change('extend', command);
      assert.deepEqual(await change('extend', command), done);
      const stay = await board(id);
      assert.deepEqual([stay.checkOut, stay.account.balance], [days[4], before + 232000]);
      assert.deepEqual(await nights(roomId), [days[0], days[1], days[2], days[3]]);
      // Una noche sigue valiendo lo mismo después de extender.
      assert.deepEqual((await options(id)).night, info.night);
      await leave(id);
      await assert.rejects(change('extend', write({ stayId: id, checkOut: days[6], expectedAmount: 232000 })), { code: 'PT409' });
    });

    await t.test('no pisa la reserva de otro huésped', async () => {
      const roomId = await addRoom('202');
      const id = await arrive(roomId, 1);
      await reserve(roomId, 3, 5);
      assert.equal((await options(id)).maxCheckOut, days[3]);
      await assert.rejects(change('extend', write({ stayId: id, checkOut: days[4], expectedAmount: 240000 })), { code: 'PT409', message: /Otra reserva/ });
      assert.deepEqual(await nights(roomId), [days[0], days[3], days[4]]);
      assert.equal((await board(id)).checkOut, days[1]);
      await change('extend', write({ stayId: id, checkOut: days[3], expectedAmount: 160000 }));
      assert.deepEqual(await nights(roomId), [days[0], days[1], days[2], days[3], days[4]]);
    });

    await t.test('una estadía vencida se pone al día al extenderla', async () => {
      const roomId = await addRoom('203');
      const id = await arrive(roomId, 1);
      await pin('night_date', 1);
      await pin('arrival_date', 1);
      const late = async () => (await rpc('terranova_reception', 'records')).stays.find(item => item.stayId === id);
      assert.deepEqual((await late()).late, { nights: 1, amount: 80000 });
      assert.equal((await late()).canChange, true);
      const info = await options(id);
      assert.deepEqual([info.overdue, info.minCheckOut], [true, days[2]]);
      await assert.rejects(change('move', write({ stayId: id, roomId: 1, expectedDifference: 0, chargeDifference: false, reason: 'Prueba ficticia' })), { code: 'PT409', message: /Extiéndela/ });
      await change('extend', write({ stayId: id, checkOut: days[2], expectedAmount: 80000 }));
      assert.deepEqual((await late()).late, { nights: 0, amount: 0 });
      await pin('night_date', -1);
      await pin('arrival_date', 0);
    });

    await t.test('cambia de habitación con o sin cobrar la diferencia', async () => {
      const [from, dear, small, busy, dirty] = [await addRoom('301'), await addRoom('302', 100000, []), await addRoom('303', 80000, [], 1), await addRoom('304'), await addRoom('305')];
      await reserve(busy, 1, 2);
      await rpc('terranova_operations', 'room_clean', write({ roomId: dirty, status: 'dirty' }));
      const id = await arrive(from, 3, { companions: [person], extras: ['air_conditioning'], expectedExtrasTotal: 90000, expectedExtraPrices: { companion: 20000, air_conditioning: 10000 } });
      const info = await options(id);
      const codes = info.rooms.map(item => item.code);
      assert.ok(codes.includes('302') && !['301', '303', '304', '305'].some(code => codes.includes(code)), codes.join());
      const target = info.rooms.find(item => item.code === '302');
      assert.deepEqual([target.difference, target.missing], [60000, ['air_conditioning']]);
      const base = { stayId: id, roomId: dear, expectedDifference: 60000, reason: 'Aire dañado en la 301' };
      await assert.rejects(change('move', write({ ...base, chargeDifference: false, reason: 'no' })), { code: 'PT400' });
      await assert.rejects(change('move', write({ ...base, chargeDifference: false, roomId: small })), { code: 'PT409' });
      await assert.rejects(change('move', write({ ...base, chargeDifference: false, expectedDifference: 0 })), { code: 'PT409' });
      const before = (await board(id)).account.balance;
      await change('move', write({ ...base, chargeDifference: true }));
      const stay = await board(id);
      assert.deepEqual([stay.roomId, stay.roomCode, stay.account.balance], [dear, '302', before + 60000]);
      assert.match(stay.account.label, /^Hab\. 302 · /);
      assert.deepEqual(await nights(from), []);
      assert.deepEqual(await nights(dear), [days[0], days[1], days[2]]);
      const rooms = (await rpc('terranova_operations', 'board')).rooms;
      assert.deepEqual([rooms.find(item => item.id === from).cleanStatus, rooms.find(item => item.id === from).occupied], ['dirty', false]);
      assert.equal((await options(id)).night.lodging, 100000);
      // Vuelve a una más barata: no hay cobro ni devolución automática, y conserva su valor por noche.
      await rpc('terranova_operations', 'room_clean', write({ roomId: from, status: 'clean' }));
      await change('move', write({ stayId: id, roomId: from, expectedDifference: 0, chargeDifference: false, reason: 'Pidió volver' }));
      assert.equal((await board(id)).account.balance, before + 60000);
      assert.equal((await options(id)).night.lodging, 100000);
      await leave(id);
      const { events } = await rpc('terranova_team', 'audit_list');
      assert.ok(events.some(item => item.action === 'stay.moved' && item.targetName === 'Hab. 301 → 302 · cobrado $60000 · Aire dañado en la 301'));
    });

    await t.test('un cambio de madrugada reutiliza la habitación que otro huésped dejó esa noche', async () => {
      await pin('arrival_date', -1);
      const [a, b] = [await addRoom('401'), await addRoom('402')];
      const first = await arrive(b, 0, { agreedTotal: 80000 });
      const id = await arrive(a, 0, { agreedTotal: 80000 });
      await leave(first);
      await rpc('terranova_operations', 'room_clean', write({ roomId: b, status: 'clean' }));
      await change('move', write({ stayId: id, roomId: b, expectedDifference: 0, chargeDifference: false, reason: 'Ruido en el pasillo' }));
      assert.deepEqual(await nights(b), [days[-1]]);
      assert.deepEqual(await nights(a), []);
      await pin('arrival_date', 0);
    });

    await t.test('un rato conserva su valor al cambiar de habitación', async () => {
      const [a, b] = [await addRoom('501'), await addRoom('502', 120000)];
      const id = await arrive(a, 1, { agreedTotal: 30000, shortStay: true });
      const info = await options(id);
      assert.equal(info.rooms.find(item => item.id === b).difference, 0);
      await change('move', write({ stayId: id, roomId: b, expectedDifference: 0, chargeDifference: true, reason: 'Cambio por daño' }));
      assert.equal((await board(id)).account.balance, 30000);
      assert.equal((await options(id)).night.lodging, 80000);
    });

    await t.test('la reserva sigue protegida fuera de esta función', async () => {
      await assert.rejects(db.exec('update terranova.reservations set check_out = check_out + 1 where id = 1'), /solo admite la cancelación/);
      const { rows } = await db.query('select reservation_id as r from terranova.stays where checked_out_at is null limit 1');
      await assert.rejects(rpc('terranova_reservations', 'cancel', write({ id: rows[0].r, reason: 'Prueba ficticia' })), { code: 'PT409' });
      await assert.rejects(change('options', { stayId: 1 }, cleaner.token), { code: 'PT403' });
      for (const role of ['anon', 'authenticated']) {
        const { rows: [row] } = await db.query("select has_function_privilege($1, 'public.terranova_stay_changes(text, text, jsonb)', 'execute') as a, has_table_privilege($1, 'terranova.stay_changes', 'select') as b, has_function_privilege($1, 'public.terranova_reception(text, text, jsonb)', 'execute') as c", [role]);
        assert.deepEqual(row, { a: false, b: false, c: false });
      }
    });
  });
}
