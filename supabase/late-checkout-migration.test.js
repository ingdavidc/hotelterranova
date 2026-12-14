import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
const optional = ['20261211060000_public_no_counts.sql', '20261212150000_public_catalog.sql'];

for (const skipped of [[], optional]) {
  test('salida a la 1 p. m.' + (skipped.length ? ' (sin migraciones opcionales)' : ''), async t => {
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
    const day = async n => (await db.query("select to_char((now() at time zone 'America/Bogota')::date + $1::int, 'YYYY-MM-DD') as d", [n])).rows[0].d;
    // La prueba fija la noche en curso: 'hoy + n' equivale a estar antes o después de la 1 p. m.
    const night = async n => db.exec(`create or replace function terranova.night_date() returns date language sql stable set search_path = '' as $f$ select (now() at time zone 'America/Bogota')::date + ${n} $f$`);
    // Igual con la llegada: 0 de día, -1 de madrugada. Así la prueba no depende de la hora en que corre.
    const arrival = async n => db.exec(`create or replace function terranova.arrival_date() returns date language sql stable set search_path = '' as $f$ select (now() at time zone 'America/Bogota')::date + ${n} $f$`);
    await arrival(0);
    await db.query('insert into auth.users values ($1, $2)', [admin.auth, 'admin@example.com']);
    await rpc('terranova_team', 'bootstrap_admin', { authId: admin.auth, name: 'Persona Ficticia', username: 'admin' }, null);
    await rpc('terranova_team', 'session_start', { authId: admin.auth });
    const shift = (await rpc('terranova_cash', 'shift_open', write({ openingAmount: 0 }))).id;
    const holder = { name: 'Huésped Ficticio', idType: 'CC', idNumber: '00000', origin: 'Ficticia', travelReason: 'Otro', phoneCode: '+57', phone: '3000000000' };
    const inventory = { tv: false, ac: false, keys: 0, other: '' };
    let number = 200;
    const room = async () => (await rpc('terranova_reservations', 'room_create', write({ code: String(++number), category: 'Doble', capacity: 3, nightlyRate: 80000, amenities: [] }))).id;
    const arrive = async (nights, agreedTotal) => (await rpc('terranova_reception', 'arrival', write({
      direct: { roomId: await room(), checkOut: await day(nights), expectedNightlyRate: 80000, agreedTotal }, holder, companions: [], inventory }))).id;
    const record = async id => (await rpc('terranova_reception', 'records')).stays.find(item => item.stayId === id);
    const pay = amount => ({ payment: { shiftId: shift, lines: [{ method: 'cash', reference: '', amount }] } });

    await t.test('el día cambia a la 1 p. m. de Bogotá', async () => {
      for (const [at, expected] of [['2026-12-14 00:30', '2026-12-13'], ['2026-12-14 12:59', '2026-12-13'], ['2026-12-14 13:00:59', '2026-12-13'],
        ['2026-12-14 13:01', '2026-12-14'], ['2026-12-14 23:59', '2026-12-14']]) {
        const { rows } = await db.query("select to_char(terranova.night_at(($1 || '-05')::timestamptz), 'YYYY-MM-DD') as d", [at]);
        assert.equal(rows[0].d, expected, at);
      }
    });

    await t.test('una reserva de anoche entra hasta la 1 p. m. y después ya no', async () => {
      await night(-1);
      const reserve = async () => (await rpc('terranova_reservations', 'confirm', write({ roomId: await room(), checkIn: await day(0), checkOut: await day(1),
        guests: 1, guestName: 'Reserva Ficticia', expectedNightlyRate: 80000 }))).id;
      const ids = [await reserve(), await reserve()];
      await db.exec('alter table terranova.reservations disable trigger user');
      await db.query('update terranova.reservations set check_in = check_in - 1, check_out = check_out - 1 where id = any($1)', [ids]);
      await db.exec('alter table terranova.reservations enable trigger user');
      const board = await rpc('terranova_operations', 'board');
      assert.equal(board.night, await day(-1));
      assert.ok(ids.every(id => board.arrivals.some(item => item.id === id)));
      const enter = id => rpc('terranova_reception', 'arrival', write({ reservationId: id, holder, companions: [], inventory }));
      const { id } = await enter(ids[0]);
      assert.deepEqual((await record(id)).late, { nights: 0, amount: 0 });
      await night(0);
      await assert.rejects(enter(ids[1]), { code: 'PT409', message: /1 p\. m\./ });
      assert.equal((await rpc('terranova_operations', 'board')).arrivals.some(item => item.id === ids[1]), false);
      assert.deepEqual((await record(id)).late, { nights: 1, amount: 80000 });
    });

    await t.test('pasarse cobra un día más al precio acordado, una sola vez', async () => {
      await night(0);
      const id = await arrive(2, 140000);
      assert.deepEqual((await record(id)).late, { nights: 0, amount: 0 });
      await night(3);
      assert.deepEqual((await record(id)).late, { nights: 2, amount: 140000 });
      const leave = data => rpc('terranova_reception', 'departure', data);
      await assert.rejects(leave(write({ stayId: id, returned: {}, ...pay(140000) })), { code: 'PT409', message: /1 p\. m\./ });
      const command = write({ stayId: id, returned: {}, expectedLate: 140000, ...pay(280000) });
      const done = await leave(command);
      assert.deepEqual(await leave(command), done);
      const { rows } = await db.query('select concept, amount::int from terranova.cash_charges where folio_id = $1 order by id', [done.folioId]);
      assert.equal(rows.length, 2);
      assert.deepEqual(rows[1], { concept: 'Salida después de la 1 p. m. · 2 día(s) más', amount: 140000 });
    });

    await t.test('incluye adicionales por noche y personas, sin repetir desayuno', async () => {
      await night(0);
      const id = await arrive(1, 80000);
      const { rows: [{ r }] } = await db.query('select reservation_id as r from terranova.stays where id = $1', [id]);
      await db.query("insert into terranova.reservation_extras (reservation_id, kind, unit_price, quantity, amount) values ($1, 'air_conditioning', 10000, 1, 10000), ($1, 'breakfast', 8000, 1, 8000)", [r]);
      await night(1);
      assert.deepEqual((await record(id)).late, { nights: 1, amount: 90000 });
    });

    await t.test('no cobrar exige motivo y queda en la actividad del equipo', async () => {
      await night(0);
      const id = await arrive(1, 80000);
      await night(1);
      const leave = waiveLate => rpc('terranova_reception', 'departure', write({ stayId: id, returned: {}, expectedLate: 80000, waiveLate, ...pay(80000) }));
      await assert.rejects(leave('no'), { code: 'PT400' });
      const { folioId } = await leave('Salió a tiempo, registro tardío');
      const { rows } = await db.query('select count(*)::int as n from terranova.cash_charges where folio_id = $1', [folioId]);
      assert.equal(rows[0].n, 1);
      const { events } = await rpc('terranova_team', 'audit_list');
      const entry = events.find(item => item.action === 'stay.late_waived');
      assert.match(entry.targetName, /^Hab\. \d+ · 1 día\(s\) · \$80000 · Salió a tiempo, registro tardío$/);
    });

    await t.test('de madrugada y sin reserva, una noche termina ese mismo día', async () => {
      for (const [at, expected] of [['2026-12-14 00:30', '2026-12-13'], ['2026-12-14 03:00', '2026-12-13'], ['2026-12-14 05:59', '2026-12-13'], ['2026-12-14 06:00', '2026-12-14'], ['2026-12-14 22:00', '2026-12-14']]) {
        const { rows } = await db.query("select to_char(terranova.arrival_at(($1 || '-05')::timestamptz), 'YYYY-MM-DD') as d", [at]);
        assert.equal(rows[0].d, expected, at);
      }
      await night(-1);
      await arrival(0);
      await rpc('terranova_prices', 'save', write({ prices: { short_stay: 30000, companion: 20000 } }));
      await assert.rejects(arrive(0, 80000), { code: 'PT400' });
      await arrival(-1);
      assert.equal((await rpc('terranova_operations', 'board')).arrivalDate, await day(-1));
      await assert.rejects(arrive(-1, 80000), { code: 'PT400' });
      const id = await arrive(0, 80000);
      const stay = (await rpc('terranova_operations', 'board')).stays.find(item => item.id === id);
      assert.deepEqual([stay.checkIn, stay.checkOut], [await day(-1), await day(0)]);
      assert.deepEqual((await record(id)).late, { nights: 0, amount: 0 });
      const { rows } = await db.query('select concept from terranova.cash_charges where folio_id = $1', [stay.account.id]);
      assert.match(rows[0].concept, /1 noche\(s\)$/);
      // Otro huésped toma la misma habitación esa madrugada, cuando el primero ya salió.
      await rpc('terranova_reception', 'departure', write({ stayId: id, returned: {}, ...pay(80000) }));
      await rpc('terranova_operations', 'room_clean', write({ roomId: stay.roomId, status: 'clean' }));
      const again = await rpc('terranova_reception', 'arrival', write({ direct: { roomId: stay.roomId, checkOut: await day(1), expectedNightlyRate: 80000, agreedTotal: 160000 }, holder, companions: [], inventory }));
      await night(0);
      assert.deepEqual((await record(again.id)).late, { nights: 0, amount: 0 });
      await night(1);
      assert.deepEqual((await record(again.id)).late, { nights: 1, amount: 80000 });
    });

    await t.test('un rato y un acompañante de madrugada cuentan la noche en curso', async () => {
      await night(-1);
      const enter = async (checkOut, extra) => rpc('terranova_reception', 'arrival', write({ direct: { roomId: await room(), checkOut, expectedNightlyRate: 80000, ...extra }, holder, companions: [], inventory }));
      await assert.rejects(enter(await day(1), { agreedTotal: 30000, shortStay: true }), { code: 'PT409' });
      const short = await enter(await day(0), { agreedTotal: 30000, shortStay: true });
      assert.equal((await record(short.id)).shortStay.price, 30000);
      await night(0);
      assert.deepEqual((await record(short.id)).late, { nights: 1, amount: 80000 });
      const { id } = await enter(await day(1), { agreedTotal: 160000 });
      const { folioId } = await rpc('terranova_reception', 'companion_add', write({ stayId: id, expectedPrice: 20000, companion: { name: 'Persona Dos', idType: 'CC', idNumber: '00001' } }));
      const { rows } = await db.query('select amount::int from terranova.cash_charges where folio_id = $1 order by id desc limit 1', [folioId]);
      assert.equal(rows[0].amount, 40000);
    });

    await t.test('las funciones internas no se exponen', async () => {
      for (const role of ['anon', 'authenticated']) {
        const { rows } = await db.query("select has_function_privilege($1, 'public.terranova_reception(text, text, jsonb)', 'execute') as a, has_function_privilege($1, 'public.terranova_operations(text, text, jsonb)', 'execute') as b, has_function_privilege($1, 'terranova.late_stay(integer)', 'execute') as c", [role]);
        assert.deepEqual(rows[0], { a: false, b: false, c: false });
      }
    });
  });
}
