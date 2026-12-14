import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
const cleaner = { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64) };

test('datos de huéspedes para TRA y SIRE', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(['create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)'].join(';'));
  const files = (await readdir(new URL('./migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort();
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
  const today = await day(0);
  for (const name of ['night_date', 'arrival_date']) {
    await db.exec(`create or replace function terranova.${name}() returns date language sql stable set search_path = '' as $f$ select (now() at time zone 'America/Bogota')::date $f$`);
  }
  for (const person of [admin, cleaner]) await db.query('insert into auth.users values ($1, $2)', [person.auth, person.auth + '@example.com']);
  await rpc('terranova_team', 'bootstrap_admin', { authId: admin.auth, name: 'Persona Ficticia', username: 'admin' }, null);
  await rpc('terranova_team', 'session_start', { authId: admin.auth });
  await db.query("insert into terranova.staff (auth_id, name, username, job_title, role, active, must_change) values ($1, 'Aseo Ficticio', 'aseo', 'Aseo', 'housekeeping', true, false)", [cleaner.auth]);
  await rpc('terranova_team', 'session_start', { authId: cleaner.auth }, cleaner.token);
  await rpc('terranova_prices', 'save', write({ prices: { companion: 20000, breakfast: 8000, air_conditioning: 10000, short_stay: 30000 } }));
  const shiftId = (await rpc('terranova_cash', 'shift_open', write({ openingAmount: 0 }))).id;
  const roomId = (await rpc('terranova_reservations', 'room_create', write({ code: '201', category: 'Doble', capacity: 4, nightlyRate: 80000, amenities: [] }))).id;
  const { id: stayId } = await rpc('terranova_reception', 'arrival', write({
    direct: { roomId, checkOut: await day(1), expectedNightlyRate: 80000, agreedTotal: 80000, expectedExtrasTotal: 20000, expectedExtraPrices: { companion: 20000 } },
    holder: { name: 'Ana María Pérez', idType: 'PA', idNumber: 'X123', origin: 'Arauca', travelReason: 'Turismo', phoneCode: '+57', phone: '3000000000' },
    companions: [{ name: 'Luis Pérez', idType: 'CC', idNumber: '222' }], inventory: { tv: false, ac: false, keys: 0, other: '' } }));
  const reports = (op, data, token) => rpc('terranova_guest_reports', op, data, token);
  const guests = async () => (await reports('list')).guests;
  const at = key => ({ mode: 'real', stayId, personKey: key });
  const complete = { firstNames: 'Ana María', lastNames: 'Pérez', idType: 'PA', idNumber: 'X123', nationality: 'VE', birthDate: '1990-05-12',
    residence: 'Caracas', origin: 'Arauca', destination: 'Bogotá' };

  await t.test('parte de la ficha y dice qué falta, sin inventar nombres ni nacionalidad', async () => {
    await rpc('terranova_reception', 'companion_add', write({ stayId, companion: { name: 'Eva Ruiz', idType: 'TI', idNumber: '333' }, expectedPrice: 20000 }));
    const list = await guests();
    assert.deepEqual(list.map(item => item.name), ['Ana María Pérez', 'Luis Pérez', 'Eva Ruiz']);
    assert.match(list[2].personKey, /^a\d+$/);
    assert.deepEqual([list[0].companions, list[0].checkIn, list[0].checkOut, list[0].travelReason, list[0].foreign], [2, today, null, 'Turismo', false]);
    assert.deepEqual(list[0].missing, { tra: ['firstNames', 'lastNames', 'nationality', 'residence'],
      sire: ['firstNames', 'lastNames', 'nationality', 'birthDate', 'destination'] });
  });

  await t.test('no se marca con datos incompletos y la salida exige que haya salido', async () => {
    await assert.rejects(reports('mark', { ...at('holder'), kind: 'tra' }), { code: 'PT409' });
    await reports('save', { ...at('holder'), ...complete });
    await reports('mark', { ...at('holder'), kind: 'tra' });
    await reports('mark', { ...at('holder'), kind: 'sire_in' });
    await reports('mark', { ...at('holder'), kind: 'sire_in' });
    await assert.rejects(reports('mark', { ...at('holder'), kind: 'sire_out' }), { code: 'PT409', message: /no ha salido/ });
    const [guest] = await guests();
    assert.equal(guest.foreign, true);
    assert.deepEqual(Object.keys(guest.marks).sort(), ['sire_in', 'tra']);
    assert.equal(guest.marks.tra.by, 'Persona Ficticia');
  });

  await t.test('avisa si los datos cambian después de reportar; guardar igual no avisa', async () => {
    await reports('save', { ...at('holder'), ...complete });
    assert.equal((await guests())[0].marks.sire_in.changed, false);
    await reports('save', { ...at('holder'), ...complete, destination: 'Yopal' });
    assert.equal((await guests())[0].marks.sire_in.changed, true);
    await reports('unmark', { ...at('holder'), kind: 'sire_in' });
    assert.equal((await guests())[0].marks.sire_in, undefined);
    await reports('mark', { ...at('holder'), kind: 'sire_in' });
    assert.equal((await guests())[0].marks.sire_in.changed, false);
    assert.equal((await db.query("select count(*)::int as n from terranova.guest_report_marks where kind = 'sire_in'")).rows[0].n, 2);
  });

  await t.test('un colombiano no va al SIRE', async () => {
    await reports('save', { ...at('c1'), ...complete, idType: 'CC', nationality: 'CO' });
    await assert.rejects(reports('mark', { ...at('c1'), kind: 'sire_in' }), { code: 'PT409', message: /extranjeros/ });
    await reports('mark', { ...at('c1'), kind: 'tra' });
  });

  await t.test('tras la salida se reporta la salida y la ficha sigue igual', async () => {
    const { account } = (await rpc('terranova_operations', 'board')).stays.find(item => item.id === stayId);
    await rpc('terranova_reception', 'departure', write({ stayId, returned: {}, payment: { shiftId, lines: [{ method: 'cash', reference: '', amount: account.balance }] } }));
    await reports('mark', { ...at('holder'), kind: 'sire_out' });
    const [guest] = await guests();
    assert.equal(guest.checkOut, today);
    assert.ok(guest.marks.sire_out);
    const { rows: [record] } = await db.query('select holder from terranova.stay_records where stay_id = $1', [stayId]);
    assert.deepEqual([record.holder.name, record.holder.nationality], ['Ana María Pérez', undefined]);
    assert.deepEqual((await reports('list', { from: await day(-20), to: await day(-10) })).guests, []);
  });

  await t.test('valida datos, modo, persona, rango y perfil', async () => {
    for (const bad of [{ birthDate: '2999-01-01' }, { birthDate: '12/05/1990' }, { nationality: 'Venezuela' }, { idType: 'XX' },
      { firstNames: 'x'.repeat(81) }, { residence: 5 }]) {
      await assert.rejects(reports('save', { ...at('holder'), ...complete, ...bad }), { code: 'PT400' }, JSON.stringify(bad));
    }
    await assert.rejects(reports('save', { ...at('c9'), ...complete }), { code: 'PT404' });
    await assert.rejects(reports('save', { ...at('holder'), ...complete, stayId: 999 }), { code: 'PT404' });
    await assert.rejects(reports('save', { ...at('holder'), ...complete, mode: 'example' }), { code: 'PT409' });
    await assert.rejects(reports('mark', { ...at('holder'), kind: 'otro' }), { code: 'PT400' });
    await assert.rejects(reports('list', { from: await day(-60), to: today }), { code: 'PT400' });
    await assert.rejects(reports('list', {}, cleaner.token), { code: 'PT403' });
    await assert.rejects(reports('list', {}, 'c'.repeat(64)), { code: 'PT401' });
  });

  await t.test('el navegador no alcanza tablas ni funciones', async () => {
    for (const role of ['anon', 'authenticated']) {
      const { rows: [row] } = await db.query("select has_function_privilege($1, 'public.terranova_guest_reports(text, text, jsonb)', 'execute') as f, has_table_privilege($1, 'terranova.guest_reports', 'select') as t", [role]);
      assert.deepEqual(row, { f: false, t: false });
    }
    const { rows: [row] } = await db.query("select has_table_privilege('service_role', 'terranova.guest_reports', 'select') as a, has_table_privilege('service_role', 'terranova.guest_report_marks', 'select') as b");
    assert.deepEqual(row, { a: false, b: false });
  });
});
