import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const people = {
  admin: { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) },
  desk: { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' },
  night: { auth: '00000000-0000-4000-8000-000000000003', token: 'c'.repeat(64), role: 'reception' },
  cleaner: { auth: '00000000-0000-4000-8000-000000000004', token: 'd'.repeat(64), role: 'housekeeping' },
  temporary: { auth: '00000000-0000-4000-8000-000000000005', token: 'e'.repeat(64), role: 'reception' },
};
const { admin, desk, night, cleaner, temporary } = people;

test('caja y folios: permisos, saldos, idempotencia y cierre', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  for (const file of ['20261209123000_team.sql', '20261209235500_cash_folios.sql']) {
    await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  }

  async function rpc(name, op, token, data = {}) {
    const { rows } = await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)]);
    return rows[0].result;
  }
  const team = (op, token, data) => rpc('terranova_team', op, token, data);
  const read = (person, op = 'overview', data) => rpc('terranova_cash', op, person.token, data);
  const write = (person, op, data, requestId = randomUUID()) =>
    rpc('terranova_cash', op, person.token, { mode: 'example', ...data, requestId });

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

  await t.test('solo service_role ejecuta el RPC y nadie accede a las tablas', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select id from terranova.cash_shifts'), { code: '42501' });
      if (role !== 'service_role') await assert.rejects(read(admin), { code: '42501' });
      else assert.equal((await read(admin)).example, true);
      await db.exec('reset role');
    }
    await assert.rejects(read({ token: null }), { code: 'PT401' });
    await assert.rejects(read(cleaner), { code: 'PT403' });
    await assert.rejects(read(temporary), { code: 'PT403' });
    await assert.rejects(write(cleaner, 'shift_open', { openingAmount: 0 }), { code: 'PT403' });
  });

  let shiftId;
  let folioId;
  const openRequest = randomUUID();
  await t.test('apertura única e idempotente', async () => {
    const opened = await write(desk, 'shift_open', { openingAmount: 100000 }, openRequest);
    shiftId = opened.id;
    assert.deepEqual(await write(desk, 'shift_open', { openingAmount: 100000 }, openRequest), opened);
    await assert.rejects(write(desk, 'shift_open', { openingAmount: 5 }, openRequest), { code: 'PT409' });
    await assert.rejects(write(admin, 'shift_open', { openingAmount: 100000 }, openRequest), { code: 'PT409' });
    const recorded = await db.query('select mode, payload_hash from terranova.cash_requests where request_id = $1', [openRequest]);
    assert.equal(recorded.rows[0].mode, 'example');
    assert.match(recorded.rows[0].payload_hash, /^[a-f0-9]{64}$/);
    await assert.rejects(write(night, 'shift_open', { openingAmount: 0 }), { code: 'PT409' });
    await assert.rejects(write(desk, 'folio_open', { mode: 'real', reference: 'R-0', label: 'Hab. 1' }), { code: 'PT409' });
    // Otra persona de recepción ve quién tiene la caja, sin sus valores.
    const other = await read(night);
    assert.equal(other.current.summary, null);
    assert.deepEqual(other.shifts, []);
    await assert.rejects(read(night, 'shift_report', { id: shiftId }), { code: 'PT404' });
  });

  await t.test('anticipo, cargo y pago mixto sin cobrar dos veces', async () => {
    folioId = (await write(night, 'folio_open', { reference: 'RES-1', label: 'Hab. 201' })).id;
    const pay = (kind, lines, person = desk) => write(person, 'payment_add', { folioId, shiftId, kind, lines });
    await assert.rejects(pay('advance', [{ method: 'cash', amount: 1000 }], night), { code: 'PT403' });
    await pay('advance', [{ method: 'cash', amount: 50000 }]);
    await write(desk, 'charge_add', { folioId, concept: 'Alojamiento', amount: 120000 });
    assert.equal((await read(desk, 'folio', { id: folioId })).folio.balance, 70000);
    await assert.rejects(pay('payment', [{ method: 'cash', amount: 70001 }]), { code: 'PT409' });
    await assert.rejects(pay('payment', [{ method: 'cash', amount: 100 }, { method: 'card', amount: 100 }]), { code: 'PT400' });
    await assert.rejects(pay('payment', [{ method: 'card', amount: 100, reference: '4111 1111 1111 1111' }]), { code: 'PT400' });
    await assert.rejects(pay('payment', [{ method: 'cash', amount: 10.5 }]), { code: 'PT400' });
    assert.equal((await read(desk, 'folio', { id: folioId })).folio.balance, 70000);
    await assert.rejects(write(desk, 'folio_settle', { folioId }), { code: 'PT409' });
    await pay('payment', [{ method: 'cash', amount: 30000 }, { method: 'card', amount: 40000, reference: 'AP-123' }]);
    await write(night, 'folio_settle', { folioId });
    const detail = await read(night, 'folio', { id: folioId });
    assert.equal(detail.folio.balance, 0);
    assert.equal(detail.entries.length, 4);
    await assert.rejects(write(desk, 'folio_open', { reference: 'res-1', label: 'Referencia repetida' }), { code: 'PT409' });
    await assert.rejects(write(desk, 'charge_add', { folioId, concept: 'Extra', amount: 1 }), { code: 'PT409' });
    const { summary } = (await read(desk)).current;
    assert.equal(summary.expected, 180000);
    assert.equal(summary.cardPayments, 40000);
  });

  await t.test('salidas con revisión, cierre con diferencia y turno inmutable', async () => {
    const request = amount => write(desk, 'outflow_request', { shiftId, kind: 'safe_drop', amount, reason: 'Entrega a caja fuerte' });
    await assert.rejects(request(180001), { code: 'PT409' });
    const first = (await request(80000)).id;
    const second = (await request(1000)).id;
    assert.equal((await read(desk)).current.summary.expected, 180000);
    await assert.rejects(write(desk, 'outflow_decide', { id: first, approve: true }), { code: 'PT403' });
    await assert.rejects(write(desk, 'fund_in', { shiftId, amount: 1000, reason: 'Cambio de monedas' }), { code: 'PT403' });
    await assert.rejects(write(desk, 'shift_close', { shiftId, countedAmount: 180000 }), { code: 'PT409' });
    await write(admin, 'outflow_decide', { id: first, approve: true });
    await assert.rejects(write(admin, 'outflow_decide', { id: first, approve: true }), { code: 'PT409' });
    await assert.rejects(write(admin, 'outflow_decide', { id: second, approve: false }), { code: 'PT400' });
    await write(admin, 'outflow_decide', { id: second, approve: false, decisionNote: 'Solicitud duplicada' });
    await write(admin, 'fund_in', { shiftId, amount: 5000, reason: 'Cambio de monedas' });
    await assert.rejects(write(desk, 'shift_close', { shiftId, countedAmount: 104000 }), { code: 'PT400' });
    const key = randomUUID();
    const close = { shiftId, countedAmount: 104000, note: 'Faltante en el conteo' };
    const closed = await write(desk, 'shift_close', close, key);
    assert.deepEqual(await write(desk, 'shift_close', close, key), closed);
    const report = await read(admin, 'shift_report', { id: shiftId });
    assert.equal(report.shift.summary.expected, 105000);
    assert.equal(report.shift.summary.difference, -1000);
    assert.equal(report.entries.length, 6);
    const rejected = report.entries.find(entry => entry.status === 'rejected');
    assert.equal(rejected.decisionNote, 'Solicitud duplicada');
    assert.ok(rejected.decidedAt);
    await assert.rejects(request(1), { code: 'PT409' });
    await assert.rejects(db.query('update terranova.cash_shifts set opening_amount = 0'), { code: 'PT409' });
  });

  await t.test('el modo real no muestra ni mezcla los registros de ejemplo', async () => {
    await db.query("update terranova.cash_config set mode = 'real'");
    const overview = await read(admin);
    assert.equal(overview.example, false);
    assert.deepEqual([overview.shifts, overview.folios, overview.requests], [[], [], []]);
    await assert.rejects(read(admin, 'folio', { id: folioId }), { code: 'PT404' });
    await assert.rejects(write(desk, 'shift_open', { openingAmount: 100000 }, openRequest), { code: 'PT409' });
    await write(admin, 'shift_open', { mode: 'real', openingAmount: 0 });
    await assert.rejects(db.query("update terranova.cash_config set mode = 'example'"), { code: 'PT409' });
  });
});
