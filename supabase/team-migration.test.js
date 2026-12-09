import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const ownerAuth = '00000000-0000-4000-8000-000000000001';
const cleanerAuth = '00000000-0000-4000-8000-000000000002';
const frontDeskAuth = '00000000-0000-4000-8000-000000000003';
const ownerToken = 'a'.repeat(64);
const cleanerToken = 'b'.repeat(64);
const cleanerSecondToken = 'c'.repeat(64);
const frontDeskToken = 'd'.repeat(64);

test('PostgreSQL aplica la migración y respeta el ciclo de personal y turnos', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  const migration = new URL('./migrations/20261209123000_team.sql', import.meta.url);

  await db.exec([
    'create role anon',
    'create role authenticated',
    'create role service_role',
    'create schema auth',
    'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  await db.exec(await readFile(migration, 'utf8'));
  await db.exec(await readFile(new URL('./migrations/20261209223200_staff_password_recovery.sql', import.meta.url), 'utf8'));
  await db.query('insert into auth.users values ($1, $2), ($3, $4), ($5, $6)', [
    ownerAuth, 'admin@example.com', cleanerAuth, 'aseo@example.com', frontDeskAuth, 'recepcion@example.com',
  ]);

  async function call(operation, token = null, payload = {}, rpc = 'terranova_team') {
    const { rows } = await db.query('select public.' + rpc + '($1, $2, $3::jsonb) as result', [
      operation, token, JSON.stringify(payload),
    ]);
    return rows[0].result;
  }
  const recovery = (operation, token, payload) => call(operation, token, payload, 'terranova_password_recovery');

  await t.test('ningún rol del navegador puede acceder al RPC ni al esquema privado', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec('set role ' + role);
      await assert.rejects(call('session'), { code: '42501' });
      await assert.rejects(db.query('select id from terranova.staff'), { code: '42501' });
      await assert.rejects(recovery('request', null, { username: 'admin-demo' }), { code: '42501' });
      await assert.rejects(db.query('select staff_id from terranova.password_recovery'), { code: '42501' });
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    await assert.rejects(db.query('select id from terranova.staff'), { code: '42501' });
    await assert.rejects(db.query('select staff_id from terranova.password_recovery'), { code: '42501' });
    assert.deepEqual(await call('session'), { user: null });
  });

  await t.test('el propietario se registra una sola vez y el login usa la identidad correspondiente', async () => {
    const first = await call('bootstrap_admin', null, { authId: ownerAuth, name: 'Administración de prueba', username: 'admin-demo' });
    assert.equal(first.staffMember.role, 'admin');
    await assert.rejects(call('bootstrap_admin', null, { authId: cleanerAuth, name: 'Aseo', username: 'otro' }), { code: 'PT409' });
    assert.deepEqual(await call('login_lookup', null, { username: ' ADMIN-DEMO ' }), { authEmail: 'admin@example.com', authId: ownerAuth });
    assert.deepEqual(await call('login_lookup', null, { username: 'sin-cuenta' }), { authEmail: null, authId: null });
    assert.equal((await call('session_start', ownerToken, { authId: ownerAuth })).user.username, 'admin-demo');
  });

  let cleanerId;
  let frontDeskId;
  await t.test('cada empleado activa su cuenta antes de poder consultar datos', async () => {
    const created = await call('staff_create', ownerToken, {
      authId: cleanerAuth, name: 'Auxiliar de Aseo', username: 'aseo-demo', role: 'housekeeping', jobTitle: 'Pisos',
    });
    cleanerId = created.staffMember.id;
    assert.equal(created.staffMember.mustChangePassword, true);
    const reception = await call('staff_create', ownerToken, {
      authId: frontDeskAuth, name: 'Ejemplo Recepción', username: 'recepcion-demo', role: 'reception',
    });
    frontDeskId = reception.staffMember.id;
    await call('session_start', frontDeskToken, { authId: frontDeskAuth });
    await call('password_complete', frontDeskToken);
    await call('session_start', cleanerToken, { authId: cleanerAuth });
    await call('session_start', cleanerSecondToken, { authId: cleanerAuth });
    await assert.rejects(call('my_shifts_list', cleanerToken), { code: 'PT403' });
    assert.deepEqual(await call('password_context', cleanerToken), { authEmail: 'aseo@example.com', authId: cleanerAuth });
    assert.equal((await call('password_complete', cleanerToken)).user.mustChangePassword, false);
    assert.deepEqual(await call('session', cleanerSecondToken), { user: null });
    await assert.rejects(call('staff_list', cleanerToken), { code: 'PT403' });
    await assert.rejects(call('shifts_list', frontDeskToken), { code: 'PT403' });
  });

  await t.test('turnos nocturnos, solapamientos, límites y resultados por persona', async () => {
    const shift = {
      employeeId: cleanerId, startsAt: '2026-12-09T22:00', endsAt: '2026-12-10T06:00', notes: 'Turno nocturno',
    };
    const created = await call('shift_create', ownerToken, shift);
    assert.equal(created.shift.startsAt, shift.startsAt);
    await assert.rejects(call('shift_create', ownerToken, shift), { code: 'PT409' });
    await assert.rejects(call('shift_create', ownerToken, { ...shift, startsAt: '2026-02-30T22:00' }), { code: 'PT400' });
    const frontDesk = await call('shift_create', ownerToken, { ...shift, employeeId: frontDeskId });
    const nextDay = { from: '2026-12-10', to: '2026-12-10' };
    assert.equal((await call('shifts_list', ownerToken, nextDay)).shifts.length, 2);
    assert.deepEqual((await call('my_shifts_list', cleanerToken, nextDay)).shifts.map(s => s.id), [created.shift.id]);
    assert.deepEqual((await call('my_shifts_list', frontDeskToken, nextDay)).shifts.map(s => s.id), [frontDesk.shift.id]);
    const cancelled = await call('shift_update', ownerToken, { id: created.shift.id, cancelled: true });
    assert.equal(cancelled.shift.cancelled, true);
    const restored = await call('shift_update', ownerToken, { id: created.shift.id, cancelled: false });
    assert.equal(restored.shift.cancelled, false);
  });

  await t.test('bajas reversibles, revocación inmediata y auditoría', async () => {
    const ownerId = (await call('session', ownerToken)).user.id;
    await assert.rejects(call('staff_update', ownerToken, { id: ownerId, active: false }), { code: 'PT400' });
    await call('staff_update', ownerToken, { id: cleanerId, active: false });
    assert.deepEqual(await call('session', cleanerToken), { user: null });
    await assert.rejects(call('session_start', cleanerSecondToken, { authId: cleanerAuth }), { code: 'PT401' });
    const reactivated = await call('staff_update', ownerToken, { id: cleanerId, active: true });
    assert.equal(reactivated.staffMember.active, true);
    const events = (await call('audit_list', ownerToken)).events.map(event => event.action);
    assert.ok(events.includes('staff.deactivate'));
    assert.ok(events.includes('staff.reactivate'));
    assert.ok(events.includes('shift.restore'));
  });

  await t.test('recuperación: una pendiente por cuenta activa y consulta o cierre solo de Administración', async () => {
    for (const username of ['recepcion-demo', ' RECEPCION-DEMO ', 'sin-cuenta']) {
      assert.deepEqual(await recovery('request', null, { username }), { ok: true });
    }
    const { requests } = await recovery('list', ownerToken);
    assert.deepEqual(requests.map(request => request.staffId), [frontDeskId]);
    assert.deepEqual(Object.keys(requests[0]).sort(), ['requestedAt', 'staffId']);
    // La solicitud no altera la sesión ni exige cambiar la contraseña.
    assert.equal((await call('session', frontDeskToken)).user.mustChangePassword, false);
    await assert.rejects(recovery('list', null), { code: 'PT401' });
    await assert.rejects(recovery('list', frontDeskToken), { code: 'PT403' });
    await assert.rejects(recovery('resolve', frontDeskToken, { id: frontDeskId }), { code: 'PT403' });

    await call('staff_update', ownerToken, { id: frontDeskId, active: false });
    assert.deepEqual(await recovery('list', ownerToken), { requests: [] });
    await call('staff_update', ownerToken, { id: frontDeskId, active: true });

    await call('staff_reset_begin', ownerToken, { id: frontDeskId });
    assert.equal((await recovery('list', ownerToken)).requests.length, 1);
    const { requestId } = await recovery('snapshot', ownerToken, { id: frontDeskId });
    assert.match(requestId, /^[a-f0-9-]{36}$/);
    const original = { id: frontDeskId, requestId };
    assert.deepEqual(await recovery('resolve', ownerToken, original), { ok: true });
    assert.deepEqual(await recovery('list', ownerToken), { requests: [] });

    await recovery('request', null, { username: 'recepcion-demo' });
    assert.deepEqual(await recovery('resolve', ownerToken, original), { ok: true });
    assert.deepEqual((await recovery('list', ownerToken)).requests.map(request => request.staffId), [frontDeskId]);
  });
});
