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
};
const { admin, desk, night, cleaner } = people;

test('caja: cobros del día, saldos pendientes y devoluciones', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  for (const file of ['20261209123000_team.sql', '20261209235500_cash_folios.sql', '20261210003000_cash_refunds.sql']) {
    await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  }
  async function rpc(name, op, token, data = {}) {
    const { rows } = await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)]);
    return rows[0].result;
  }
  const team = (op, token, data) => rpc('terranova_team', op, token, data);
  const read = (person, op = 'overview', data) => rpc('terranova_cash_v2', op, person.token, data);
  const write = (person, op, data, requestId = randomUUID()) =>
    rpc('terranova_cash_v2', op, person.token, { mode: 'example', ...data, requestId });

  for (const [name, person] of Object.entries(people)) {
    await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
    if (!person.role) await team('bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
    else await team('staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
    await team('session_start', person.token, { authId: person.auth });
    if (person.role) await team('password_complete', person.token);
  }

  const empty = await read(desk);
  assert.equal(empty.today.total, 0);
  assert.deepEqual(empty.today.entries, []);
  assert.deepEqual(empty.receivables, { count: 0, total: 0, accounts: [] });

  const shiftId = (await write(desk, 'shift_open', { openingAmount: 100000 })).id;
  const folioId = (await write(desk, 'folio_open', { reference: 'EJ-1', label: 'Hab. ejemplo' })).id;
  await write(desk, 'charge_add', { folioId, concept: 'Alojamiento', amount: 80000 });
  await write(desk, 'payment_add', {
    folioId, shiftId, kind: 'advance',
    lines: [{ method: 'cash', amount: 60000 }, { method: 'card', amount: 50000, reference: 'AP-1' }],
  });
  const owing = (await write(desk, 'folio_open', { reference: 'EJ-2', label: 'Hab. con saldo' })).id;
  await write(desk, 'charge_add', { folioId: owing, concept: 'Alojamiento', amount: 45000 });

  let overview = await read(desk);
  assert.deepEqual([overview.today.total, overview.today.cash, overview.today.card], [110000, 60000, 50000]);
  assert.equal((await read(admin)).today.total, 110000);
  assert.equal((await read(night)).today.total, 0);
  assert.deepEqual([overview.receivables.count, overview.receivables.total], [1, 45000]);

  let account = await read(desk, 'folio', { id: folioId });
  assert.equal(account.creditAvailable, 30000);
  const [cash, card] = account.payments;
  const chargeId = account.charges[0].id;
  const ask = (data, person = desk) =>
    write(person, 'refund_request', { shiftId, folioId, kind: 'credit', reason: 'Anticipo no consumido', ...data });

  await assert.rejects(ask({ paymentId: cash.id, amount: 30001 }), { code: 'PT409' });
  await assert.rejects(ask({ paymentId: cash.id, amount: 1000 }, night), { code: 'PT403' });
  await assert.rejects(ask({ paymentId: cash.id, amount: 1000 }, cleaner), { code: 'PT403' });
  await assert.rejects(ask({ paymentId: cash.id, amount: 1000, folioId: owing }), { code: 'PT404' });

  const credit = (await ask({ paymentId: cash.id, amount: 30000 })).id;
  await assert.rejects(ask({ paymentId: card.id, amount: 1 }), { code: 'PT409' });
  assert.equal((await read(desk)).current.summary.expected, 160000);
  assert.equal((await read(desk)).current.summary.pending, 1);
  await assert.rejects(write(desk, 'shift_close', { shiftId, countedAmount: 160000 }), { code: 'PT409' });
  await assert.rejects(write(desk, 'refund_decide', { id: credit, approve: true }), { code: 'PT403' });
  const key = randomUUID();
  const confirmed = await write(admin, 'refund_decide', { id: credit, approve: true }, key);
  assert.deepEqual(await write(admin, 'refund_decide', { id: credit, approve: true }, key), confirmed);
  await assert.rejects(write(admin, 'refund_decide', { id: credit, approve: true }), { code: 'PT409' });
  assert.equal((await read(desk)).current.summary.expected, 130000);
  assert.equal((await read(desk, 'folio', { id: folioId })).folio.balance, 0);

  // Cuenta cerrada: un ajuste de cargo devuelve dinero y el saldo sigue en cero.
  await write(desk, 'folio_settle', { folioId });
  const adjust = amount => ask({ kind: 'adjustment', chargeId, paymentId: card.id, amount, reason: 'Servicio cancelado' });
  await assert.rejects(adjust(50001), { code: 'PT409' });
  const adjustment = (await adjust(20000)).id;
  await assert.rejects(write(admin, 'refund_decide', { id: adjustment, approve: true }), { code: 'PT400' });
  await write(admin, 'refund_decide', { id: adjustment, approve: true, reference: 'DEV-9' });
  account = await read(desk, 'folio', { id: folioId });
  assert.deepEqual([account.folio.charged, account.folio.paid, account.folio.balance], [60000, 60000, 0]);

  overview = await read(desk);
  assert.equal(overview.current.summary.expected, 130000);
  assert.equal(overview.current.summary.cardRefunds, 20000);
  assert.equal(overview.today.refunded, 50000);
  assert.equal(overview.today.total, 110000);

  // La salida existente a proveedor sigue descontando solo al confirmarse.
  const outflow = (await write(desk, 'outflow_request', { shiftId, kind: 'expense', amount: 10000, reason: 'Proveedor de ejemplo' })).id;
  assert.equal((await read(desk)).current.summary.expected, 130000);
  await write(admin, 'outflow_decide', { id: outflow, approve: true });
  assert.equal((await read(desk)).current.summary.expected, 120000);

  await write(desk, 'shift_close', { shiftId, countedAmount: 120000, note: '' });
  const report = await read(admin, 'shift_report', { id: shiftId });
  assert.equal(report.entries.filter(entry => entry.type === 'refund').length, 2);

  // Una cuenta cerrada que ya salió de las 100 sugerencias sigue siendo localizable.
  await db.query(`insert into terranova.cash_folios (mode, reference, label, created_by, created_name)
    select 'example', 'BULK-' || n, 'Relleno', (select min(id) from terranova.staff), 'Prueba'
    from generate_series(1, 100) n`);
  await write(desk, 'folio_open', { reference: 'LIT-1', label: 'Ana 100%_ok' });
  assert.equal((await read(desk)).folios.some(item => item.id === folioId), false);
  const search = (q, person = desk) => read(person, 'folio_search', { q });
  const old = (await search('ej-1')).folios;
  assert.deepEqual(old.map(item => item.id), [folioId]);
  assert.ok(old[0].settledAt);
  assert.equal(old[0].paid, 60000);
  assert.deepEqual((await search('hab. EJEMPLO')).folios.map(item => item.id), [folioId]);
  for (const q of ['%', '_', '100%_']) {
    assert.deepEqual((await search(q)).folios.map(item => item.reference), ['LIT-1']);
  }
  const many = await search('bulk');
  assert.deepEqual([many.folios.length, many.more], [50, true]);
  assert.deepEqual(await search('no existe'), { example: true, more: false, folios: [] });
  await assert.rejects(search('   '), { code: 'PT400' });
  await assert.rejects(search('ej-1', cleaner), { code: 'PT403' });

  await db.exec('set role service_role');
  await assert.rejects(db.query('select id from terranova.cash_refunds'), { code: '42501' });
  await db.exec('reset role');
  await db.query("update terranova.cash_config set mode = 'real'");
  const real = await read(admin);
  assert.deepEqual([real.today.total, real.receivables.count, real.refunds.length], [0, 0, 0]);
  assert.deepEqual((await search('ej-1', admin)).folios, []);
});
