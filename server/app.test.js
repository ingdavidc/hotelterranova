import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { createApp } from './app.js';
import { createFirstAdmin, insertStaff, openDb } from './db.js';
import { hashPassword, verifyPassword } from './security.js';

const PW = 'Clave-Segura-123';
const tmpRoot = mkdtempSync(join(tmpdir(), 'terranova-test-'));
const distDir = join(tmpRoot, 'dist');
mkdirSync(distDir);
writeFileSync(join(distDir, 'index.html'), '<!doctype html><title>Terranova</title>');
writeFileSync(join(tmpRoot, 'secreto.txt'), 'no debe salir');
after(() => rmSync(tmpRoot, { recursive: true, force: true }));

async function boot(options = {}) {
  const app = createApp({ dbPath: ':memory:', distDir, ...options });
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    app.close();
  };
  return { app, base, close };
}

function client(base) {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.getSetCookie();
    if (setCookie.length) {
      const pair = setCookie[0].split(';')[0];
      cookie = pair.endsWith('=') ? '' : pair;
    }
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers, setCookie };
  };
}

function seed(app, { name, username, role, password = PW, mustChange = false }) {
  return insertStaff(app.db, {
    name, username, jobTitle: 'Cargo', role, passwordHash: hashPassword(password), mustChange,
  });
}

async function loginAs(base, username, password = PW) {
  const api = client(base);
  const res = await api('POST', '/api/login', { username, password });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return api;
}

describe('sesión y contraseñas', () => {
  test('anónimo, login genérico, cookie segura y logout', async () => {
    const { app, base, close } = await boot({ secureCookie: true });
    try {
      seed(app, { name: 'Ana Admin', username: 'ana', role: 'admin' });
      const api = client(base);
      assert.deepEqual((await api('GET', '/api/session')).body, { user: null });
      assert.equal((await api('GET', '/api/staff')).status, 401);

      const wrongUser = await api('POST', '/api/login', { username: 'nadie', password: PW });
      const wrongPass = await api('POST', '/api/login', { username: 'ana', password: 'otra-clave-123' });
      assert.equal(wrongUser.status, 401);
      assert.deepEqual(wrongUser.body, wrongPass.body);

      const ok = await api('POST', '/api/login', { username: ' ANA ', password: PW });
      assert.equal(ok.status, 200);
      assert.deepEqual(Object.keys(ok.body.user).sort(),
        ['active', 'id', 'jobTitle', 'mustChangePassword', 'name', 'role', 'username']);
      assert.match(ok.setCookie[0], /HttpOnly/);
      assert.match(ok.setCookie[0], /SameSite=Strict/);
      assert.match(ok.setCookie[0], /Secure/);
      assert.equal(ok.headers.get('cache-control'), 'no-store');
      assert.doesNotMatch(JSON.stringify(ok.body), /hash|scrypt/i);

      const token = ok.setCookie[0].split(';')[0].split('=')[1];
      const stored = app.db.prepare('SELECT token_hash FROM sessions').all();
      assert.equal(stored.length, 1);
      assert.notEqual(stored[0].token_hash, token);

      assert.equal((await api('GET', '/api/session')).body.user.username, 'ana');
      assert.deepEqual((await api('POST', '/api/logout', {})).body, { ok: true });
      assert.deepEqual((await api('GET', '/api/session')).body, { user: null });
    } finally { await close(); }
  });

  test('límite de intentos de login', async () => {
    const { app, base, close } = await boot();
    try {
      seed(app, { name: 'Ana Admin', username: 'ana', role: 'admin' });
      const api = client(base);
      for (let i = 0; i < 5; i += 1) {
        assert.equal((await api('POST', '/api/login', { username: 'ana', password: 'incorrecta-123' })).status, 401);
      }
      assert.equal((await api('POST', '/api/login', { username: 'ana', password: PW })).status, 429);
    } finally { await close(); }
  });

  test('contraseña temporal bloquea operaciones hasta cambiarla', async () => {
    const { app, base, close } = await boot();
    try {
      seed(app, { name: 'Rita Recepción', username: 'rita', role: 'reception', password: 'Temporal-12345', mustChange: true });
      const api = await loginAs(base, 'rita', 'Temporal-12345');
      assert.equal((await api('GET', '/api/session')).body.user.mustChangePassword, true);
      const blocked = await api('GET', '/api/me/shifts');
      assert.equal(blocked.status, 403);
      assert.equal(typeof blocked.body.error, 'string');

      assert.equal((await api('POST', '/api/password', { currentPassword: 'mala-clave-123', newPassword: 'Nueva-Clave-456' })).status, 400);
      assert.equal((await api('POST', '/api/password', { currentPassword: 'Temporal-12345', newPassword: 'corta' })).status, 400);
      const changed = await api('POST', '/api/password', { currentPassword: 'Temporal-12345', newPassword: 'Nueva-Clave-456' });
      assert.equal(changed.status, 200);
      assert.equal(changed.body.user.mustChangePassword, false);
      assert.equal((await api('GET', '/api/me/shifts')).status, 200);
      assert.equal((await client(base)('POST', '/api/login', { username: 'rita', password: 'Temporal-12345' })).status, 401);
    } finally { await close(); }
  });

  test('CSRF: origen ajeno rechazado y JSON limitado', async () => {
    const { app, base, close } = await boot();
    try {
      seed(app, { name: 'Ana Admin', username: 'ana', role: 'admin' });
      const api = client(base);
      const evil = await api('POST', '/api/login', { username: 'ana', password: PW }, { origin: 'http://evil.example' });
      assert.equal(evil.status, 403);
      const same = await api('POST', '/api/login', { username: 'ana', password: PW }, { origin: base });
      assert.equal(same.status, 200);
      const big = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'a'.repeat(40_000), password: 'x' }),
      });
      assert.equal(big.status, 413);
      const notJson = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
      assert.equal(notJson.status, 415);
    } finally { await close(); }
  });
});

describe('personal', () => {
  test('alta, duplicados, roles, permisos y reset', async () => {
    const { app, base, close } = await boot();
    try {
      seed(app, { name: 'Ana Admin', username: 'ana', role: 'admin' });
      const admin = await loginAs(base, 'ana');

      const created = await admin('POST', '/api/staff', {
        name: 'Hugo Aseo', username: 'Hugo', jobTitle: 'Camarero', role: 'housekeeping', password: 'Temporal-12345',
      });
      assert.equal(created.status, 201);
      assert.equal(created.body.staffMember.username, 'hugo');
      assert.equal(created.body.staffMember.mustChangePassword, true);
      assert.equal(Object.hasOwn(created.body.staffMember, 'password'), false);
      assert.equal(Object.hasOwn(created.body.staffMember, 'passwordHash'), false);
      assert.equal(Object.hasOwn(created.body.staffMember, 'password_hash'), false);
      const hugoId = created.body.staffMember.id;

      const dup = await admin('POST', '/api/staff', {
        name: 'Otro', username: ' HUGO ', jobTitle: '', role: 'reception', password: 'Temporal-12345',
      });
      assert.equal(dup.status, 409);
      assert.equal((await admin('POST', '/api/staff', {
        name: 'Raro', username: 'raro', jobTitle: '', role: 'superuser', password: 'Temporal-12345',
      })).status, 400);
      assert.equal((await admin('POST', '/api/staff', {
        name: 'Corto', username: 'corto', jobTitle: '', role: 'reception', password: 'abc',
      })).status, 400);

      assert.equal((await admin('GET', '/api/staff')).body.staff.length, 2);

      // Mínimo compartido de 6 caracteres: 5 se rechaza y 6 se acepta en el alta.
      assert.equal((await admin('POST', '/api/staff', {
        name: 'Justo Cinco', username: 'cinco', jobTitle: '', role: 'reception', password: 'Cinco',
      })).status, 400);
      const sixChars = await admin('POST', '/api/staff', {
        name: 'Seis Seis', username: 'seis', jobTitle: '', role: 'reception', password: 'Seis66',
      });
      assert.equal(sixChars.status, 201);
      const seis = await loginAs(base, 'seis', 'Seis66');
      assert.equal((await seis('GET', '/api/me/shifts')).status, 403);
      // Transición: la temporal de 6 caracteres da paso a una contraseña personal.
      const personal = await seis('POST', '/api/password', { currentPassword: 'Seis66', newPassword: 'Clave6' });
      assert.equal(personal.status, 200);
      assert.equal(personal.body.user.mustChangePassword, false);
      assert.equal((await seis('GET', '/api/me/shifts')).status, 200);
      assert.equal((await client(base)('POST', '/api/login', { username: 'seis', password: 'Seis66' })).status, 401);

      // El empleado no es admin: 403 en rutas de administración.
      await admin('PATCH', `/api/staff/${hugoId}`, { password: 'Reini6' });
      const hugo = await loginAs(base, 'hugo', 'Reini6');
      await hugo('POST', '/api/password', { currentPassword: 'Reinicio-12345', newPassword: 'Definitiva-12345' });
      assert.equal((await hugo('GET', '/api/staff')).status, 403);
      assert.equal((await hugo('GET', '/api/audit')).status, 403);
      assert.equal((await hugo('POST', '/api/shifts', {})).status, 403);
      assert.equal((await hugo('GET', '/api/shifts')).status, 403);

      // El reinicio de contraseña revoca sesiones existentes.
      await admin('PATCH', `/api/staff/${hugoId}`, { password: 'Reinicio-99999' });
      assert.deepEqual((await hugo('GET', '/api/session')).body, { user: null });

      // Cambio de rol revoca sesiones.
      const again = await loginAs(base, 'hugo', 'Reinicio-99999');
      assert.equal((await admin('PATCH', `/api/staff/${hugoId}`, { role: 'reception' })).body.staffMember.role, 'reception');
      assert.deepEqual((await again('GET', '/api/session')).body, { user: null });

      assert.equal((await admin('PATCH', '/api/staff/999', { name: 'Nadie' })).status, 404);
      assert.equal((await admin('PATCH', `/api/staff/${hugoId}`, { admin: true })).status, 400);
      assert.equal((await admin('DELETE', `/api/staff/${hugoId}`)).status, 405);
    } finally { await close(); }
  });

  test('desactivación reversible y protección de administradores', async () => {
    const { app, base, close } = await boot();
    try {
      const anaId = seed(app, { name: 'Ana Admin', username: 'ana', role: 'admin' });
      const beaId = seed(app, { name: 'Bea Admin', username: 'bea', role: 'admin' });
      const ritaId = seed(app, { name: 'Rita', username: 'rita', role: 'reception' });
      const ana = await loginAs(base, 'ana');
      const rita = await loginAs(base, 'rita');

      assert.equal((await ana('PATCH', `/api/staff/${anaId}`, { active: false })).status, 400);
      assert.equal((await ana('PATCH', `/api/staff/${anaId}`, { role: 'reception' })).status, 400);
      assert.equal((await ana('PATCH', `/api/staff/${anaId}`, { password: 'Otra-Clave-12345' })).status, 400);

      const off = await ana('PATCH', `/api/staff/${ritaId}`, { active: false });
      assert.equal(off.body.staffMember.active, false);
      assert.deepEqual((await rita('GET', '/api/session')).body, { user: null });
      assert.equal((await client(base)('POST', '/api/login', { username: 'rita', password: PW })).status, 401);
      assert.equal((await ana('PATCH', `/api/staff/${ritaId}`, { active: true })).body.staffMember.active, true);
      await loginAs(base, 'rita');

      // Bea baja a Ana (hay otro admin): permitido. Luego Bea es la última.
      const bea = await loginAs(base, 'bea');
      assert.equal((await bea('PATCH', `/api/staff/${anaId}`, { active: false })).status, 200);
      assert.equal((await bea('PATCH', `/api/staff/${beaId}`, { role: 'admin' })).status, 200);
      const events = (await bea('GET', '/api/audit')).body.events;
      assert.ok(events.some((e) => e.action === 'staff.deactivate' && e.targetName === 'Ana Admin'));
      assert.ok(events.every((e) => !/clave|password/i.test(JSON.stringify(e).replace(/staff\.password_reset|auth\.password_change/g, ''))));
    } finally { await close(); }
  });

  test('no se puede dejar el sistema sin administrador activo', async () => {
    const { app, base, close } = await boot();
    try {
      const anaId = seed(app, { name: 'Ana Admin', username: 'ana', role: 'admin' });
      const beaId = seed(app, { name: 'Bea Admin', username: 'bea', role: 'admin' });
      const ana = await loginAs(base, 'ana');
      assert.equal((await ana('PATCH', `/api/staff/${beaId}`, { role: 'reception' })).status, 200);
      // Ana es ahora la única administradora: ni otra cuenta podría bajarla, y ella no puede bajarse.
      assert.equal((await ana('PATCH', `/api/staff/${anaId}`, { role: 'reception' })).status, 400);
    } finally { await close(); }
  });
});

describe('recuperación de acceso', () => {
  test('respuesta uniforme, una pendiente por cuenta, permisos y cierre con el restablecimiento', async () => {
    const { app, base, close } = await boot();
    try {
      seed(app, { name: 'Ana Admin', username: 'ana', role: 'admin' });
      const ritaId = seed(app, { name: 'Rita', username: 'rita', role: 'reception' });
      const offId = seed(app, { name: 'Omar', username: 'omar', role: 'reception' });
      app.db.prepare('UPDATE staff SET active = 0 WHERE id = ?').run(offId);
      seed(app, { name: 'Tomás Temporal', username: 'tomas', role: 'admin', mustChange: true });
      const rita = await loginAs(base, 'rita');
      const before = app.db.prepare('SELECT * FROM staff WHERE id = ?').get(ritaId);

      const anonymous = client(base);
      const answers = [];
      for (const username of ['rita', ' RITA ', 'nadie', 'omar']) {
        const res = await anonymous('POST', '/api/password-recovery', { username, note: 'texto libre' });
        answers.push([res.status, res.body]);
      }
      for (const answer of answers) assert.deepEqual(answer, [202, { ok: true }]);
      assert.equal((await anonymous('POST', '/api/password-recovery', { username: 'x' })).status, 400);
      assert.equal((await anonymous('POST', '/api/password-recovery', { username: 'rita' }, { origin: 'http://evil.example' })).status, 403);
      assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM password_recovery').get().n, 1);
      assert.deepEqual(app.db.prepare('SELECT * FROM staff WHERE id = ?').get(ritaId), before);
      assert.equal((await rita('GET', '/api/session')).body.user.username, 'rita');

      assert.equal((await anonymous('GET', '/api/password-recovery')).status, 401);
      assert.equal((await rita('GET', '/api/password-recovery')).status, 403);
      const temporaryAdmin = await loginAs(base, 'tomas');
      assert.equal((await temporaryAdmin('GET', '/api/password-recovery')).status, 403);

      const admin = await loginAs(base, 'ana');
      const { requests } = (await admin('GET', '/api/password-recovery')).body;
      assert.equal(requests.length, 1);
      assert.deepEqual(Object.keys(requests[0]).sort(), ['requestedAt', 'staffId']);
      assert.equal(requests[0].staffId, ritaId);

      // Ni otros cambios ni un restablecimiento rechazado cierran la solicitud.
      await admin('PATCH', `/api/staff/${ritaId}`, { jobTitle: 'Noche' });
      assert.equal((await admin('PATCH', `/api/staff/${ritaId}`, { password: 'Cinco' })).status, 400);
      assert.equal((await admin('GET', '/api/password-recovery')).body.requests.length, 1);

      assert.equal((await admin('PATCH', `/api/staff/${ritaId}`, { password: 'Tempo6' })).status, 200);
      assert.deepEqual((await admin('GET', '/api/password-recovery')).body, { requests: [] });
      const again = await loginAs(base, 'rita', 'Tempo6');
      assert.equal((await again('GET', '/api/session')).body.user.mustChangePassword, true);
    } finally { await close(); }
  });
});

describe('turnos', () => {
  async function setup() {
    const ctx = await boot();
    seed(ctx.app, { name: 'Ana Admin', username: 'ana', role: 'admin' });
    const hugoId = seed(ctx.app, { name: 'Hugo Aseo', username: 'hugo', role: 'housekeeping' });
    const lauraId = seed(ctx.app, { name: 'Laura Recepción', username: 'laura', role: 'reception' });
    const admin = await loginAs(ctx.base, 'ana');
    return { ...ctx, admin, hugoId, lauraId };
  }

  test('validación, medianoche, solapamiento y filtros', async () => {
    const { base, close, admin, hugoId, lauraId } = await setup();
    try {
      const night = await admin('POST', '/api/shifts', {
        employeeId: hugoId, startsAt: '2030-01-10T22:00', endsAt: '2030-01-11T06:00', notes: 'Noche',
      });
      assert.equal(night.status, 201);
      assert.deepEqual(Object.keys(night.body.shift).sort(),
        ['cancelled', 'employeeId', 'employeeName', 'endsAt', 'id', 'notes', 'role', 'startsAt']);
      assert.equal(night.body.shift.employeeName, 'Hugo Aseo');
      assert.equal(night.body.shift.role, 'housekeeping');

      const bad = (body) => admin('POST', '/api/shifts', { employeeId: hugoId, notes: '', ...body });
      assert.equal((await bad({ startsAt: '2030-01-10 22:00', endsAt: '2030-01-11T06:00' })).status, 400);
      assert.equal((await bad({ startsAt: '2030-02-30T10:00', endsAt: '2030-03-01T06:00' })).status, 400);
      assert.equal((await bad({ startsAt: '2030-01-12T10:00', endsAt: '2030-01-12T10:00' })).status, 400);
      assert.equal((await bad({ startsAt: '2030-01-12T10:00', endsAt: '2030-01-12T09:00' })).status, 400);
      assert.equal((await bad({ startsAt: '2030-01-12T10:00', endsAt: '2030-01-14T10:00' })).status, 400);
      assert.equal((await bad({ startsAt: '2030-01-11T05:00', endsAt: '2030-01-11T10:00' })).status, 409);
      // Contiguo (termina cuando empieza el otro) sí se permite.
      assert.equal((await bad({ startsAt: '2030-01-11T06:00', endsAt: '2030-01-11T14:00' })).status, 201);
      // Otra persona puede solaparse.
      assert.equal((await admin('POST', '/api/shifts', {
        employeeId: lauraId, startsAt: '2030-01-10T22:00', endsAt: '2030-01-11T06:00', notes: '',
      })).status, 201);

      // Filtro inclusivo por día: el turno nocturno aparece al consultar solo el 11.
      const day11 = await admin('GET', '/api/shifts?from=2030-01-11&to=2030-01-11');
      assert.equal(day11.body.shifts.filter((s) => s.employeeId === hugoId).length, 2);
      const day12 = await admin('GET', '/api/shifts?from=2030-01-12&to=2030-01-12');
      assert.equal(day12.body.shifts.length, 0);
      assert.equal((await admin('GET', '/api/shifts?from=2030-13-01')).status, 400);
      assert.equal((await admin('GET', '/api/shifts?from=2030-01-12&to=2030-01-11')).status, 400);

      const mine = await loginAs(base, 'hugo');
      assert.equal((await mine('GET', '/api/me/shifts')).body.shifts.every((s) => s.employeeId === hugoId), true);
      const reception = await loginAs(base, 'laura');
      assert.equal((await reception('GET', '/api/shifts')).status, 403);
      const personalShifts = (await reception('GET', '/api/me/shifts')).body.shifts;
      assert.equal(personalShifts.length, 1);
      assert.equal(personalShifts[0].employeeId, lauraId);
    } finally { await close(); }
  });

  test('edición, cancelación con historial y empleados inactivos', async () => {
    const { app, base, close, admin, hugoId } = await setup();
    try {
      const { shift } = (await admin('POST', '/api/shifts', {
        employeeId: hugoId, startsAt: '2030-02-01T08:00', endsAt: '2030-02-01T16:00', notes: '',
      })).body;
      const edited = await admin('PATCH', `/api/shifts/${shift.id}`, { endsAt: '2030-02-01T17:00', notes: 'Extra' });
      assert.equal(edited.body.shift.endsAt, '2030-02-01T17:00');

      const cancelled = await admin('PATCH', `/api/shifts/${shift.id}`, { cancelled: true });
      assert.equal(cancelled.body.shift.cancelled, true);
      assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM shifts').get().n, 1);
      assert.equal((await admin('PATCH', `/api/shifts/${shift.id}`, { notes: 'x' })).status, 409);
      // Cancelado no bloquea nuevos turnos en el mismo horario.
      assert.equal((await admin('POST', '/api/shifts', {
        employeeId: hugoId, startsAt: '2030-02-01T08:00', endsAt: '2030-02-01T12:00', notes: '',
      })).status, 201);
      // Restaurarlo ahora choca.
      assert.equal((await admin('PATCH', `/api/shifts/${shift.id}`, { cancelled: false })).status, 409);

      await admin('PATCH', `/api/staff/${hugoId}`, { active: false });
      assert.equal((await admin('POST', '/api/shifts', {
        employeeId: hugoId, startsAt: '2030-03-01T08:00', endsAt: '2030-03-01T12:00', notes: '',
      })).status, 400);
      assert.equal((await admin('PATCH', '/api/shifts/999', { cancelled: true })).status, 404);

      const actions = (await admin('GET', '/api/audit')).body.events.map((e) => e.action);
      for (const action of ['shift.create', 'shift.update', 'shift.cancel', 'staff.deactivate']) {
        assert.ok(actions.includes(action), action);
      }
      void base;
    } finally { await close(); }
  });
});

describe('persistencia, bootstrap y estáticos', () => {
  test('los datos y las cuentas sobreviven a un reinicio', async () => {
    const dbPath = join(tmpRoot, 'persistente.sqlite');
    const first = await boot({ dbPath });
    seed(first.app, { name: 'Ana Admin', username: 'ana', role: 'admin' });
    const admin = await loginAs(first.base, 'ana');
    await admin('POST', '/api/staff', {
      name: 'Hugo Aseo', username: 'hugo', jobTitle: 'Camarero', role: 'housekeeping', password: 'Temporal-12345',
    });
    await first.close();

    const second = await boot({ dbPath });
    try {
      const again = await loginAs(second.base, 'ana');
      const staff = (await again('GET', '/api/staff')).body.staff;
      assert.deepEqual(staff.map((s) => s.username).sort(), ['ana', 'hugo']);
    } finally { await second.close(); }
  });

  test('createFirstAdmin solo funciona con base vacía y no guarda la clave en claro', () => {
    const db = openDb(':memory:');
    createFirstAdmin(db, { username: 'Jefe', name: 'Jefe General', password: PW });
    const row = db.prepare('SELECT * FROM staff').get();
    assert.equal(row.username, 'jefe');
    assert.equal(row.role, 'admin');
    assert.notEqual(row.password_hash, PW);
    assert.ok(verifyPassword(PW, row.password_hash));
    assert.ok(!verifyPassword('otra-clave-123', row.password_hash));
    assert.throws(() => createFirstAdmin(db, { username: 'otro', name: 'Otro Admin', password: PW }), /ya tiene usuarios/);
    assert.throws(() => createFirstAdmin(openDb(':memory:'), { username: 'x', name: 'Corto', password: PW }));
    db.close();
  });

  test('sirve dist, hace fallback SPA y no sale del directorio', async () => {
    const { base, close } = await boot();
    try {
      const home = await fetch(`${base}/`);
      assert.equal(home.status, 200);
      assert.match(await home.text(), /Terranova/);
      assert.equal((await fetch(`${base}/panel/equipo`)).status, 200);
      assert.equal((await fetch(`${base}/secreto.txt`)).status, 404);
      assert.equal((await fetch(`${base}/falta.js`)).status, 404);
      assert.equal((await fetch(`${base}/api/desconocida`)).status, 404);
    } finally { await close(); }
  });
});
