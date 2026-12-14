import test from 'node:test';
import assert from 'node:assert/strict';
import { handleTeamRequest } from './team-gateway.js';

const ORIGIN = 'https://terranova-test.pages.dev';
const ENV = {
  SUPABASE_URL: 'https://project-example.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  SUPABASE_SECRET_KEY: 'sb_secret_fixture',
};

const SESSION = 'fe'.repeat(32);
const AUTH_ID = '00000000-0000-4000-8000-000000000001';

function prepareRequest(route, { method = 'GET', body, session, origin = ORIGIN } = {}) {
  const headers = new Headers({ Origin: origin });
  if (session) headers.set('Cookie', '__Host-terranova_session=' + session);
  if (body) headers.set('Content-Type', 'application/json');
  return new Request(ORIGIN + route, { method, headers, body: body && JSON.stringify(body) });
}

function transport(responder) {
  const calls = [];
  return {
    calls,
    send: async (address, options) => {
      const url = new URL(address);
      const body = options.body ? JSON.parse(options.body) : null;
      const step = { path: url.pathname, query: url.searchParams, method: options.method, headers: options.headers, body };
      calls.push(step);
      return responder(step);
    },
  };
}

const rpcResult = data => Response.json(data);
const isGuard = step => step.path === '/rest/v1/rpc/terranova_login_guard';

test('sin configuración la API devuelve un error y el panel no cae en modo demostración', async () => {
  const request = prepareRequest('/api/session');
  const response = await handleTeamRequest(request, {});
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.match((await response.json()).error, /requiere configuración/);
});

test('login valida la identidad en Auth y emite una cookie opaca del mismo sitio', async () => {
  const fake = transport(step => {
    if (isGuard(step)) return rpcResult({ ok: true });
    if (step.body?.p_op === 'login_lookup') return rpcResult({ authEmail: 'demo@example.com', authId: AUTH_ID });
    if (step.path === '/auth/v1/token') return rpcResult({ user: { id: AUTH_ID }, access_token: 'fixture-private-token' });
    if (step.body?.p_op === 'session_start') return rpcResult({ user: { name: 'Ejemplo Aseo', role: 'housekeeping' } });
    assert.fail('Solicitud inesperada: ' + step.path);
  });
  const response = await handleTeamRequest(prepareRequest('/api/login', {
    method: 'POST', body: { username: 'Aseo.Demo', password: 'solo-dato-ficticio' },
  }), ENV, fake.send);
  assert.equal(response.status, 200);
  const cookie = response.headers.get('Set-Cookie');
  assert.match(cookie, /^__Host-terranova_session=[a-f0-9]{64}; Secure; HttpOnly; SameSite=Strict; Path=\//);
  assert.doesNotMatch(JSON.stringify(await response.json()), /fixture-private-token/);
  const raw = cookie.split('=')[1].split(';')[0];
  const steps = fake.calls.filter(step => !isGuard(step));
  const hash = steps[2].body.p_token;
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.notEqual(raw, hash);
  assert.equal(steps[0].body.p_data.username, 'aseo.demo');
  assert.equal(steps[0].headers.apikey, ENV.SUPABASE_SECRET_KEY);
  assert.equal(steps[1].headers.apikey, ENV.SUPABASE_PUBLISHABLE_KEY);
  assert.equal(steps[2].headers.Authorization, undefined);
});

test('el cambio de contraseña exige el token de Auth del titular y conserva el contrato de sesión', async () => {
  const fake = transport(step => {
    if (isGuard(step)) return rpcResult({ ok: true });
    if (step.body?.p_op === 'password_context') return rpcResult({ authEmail: 'demo@example.com', authId: AUTH_ID });
    if (step.path === '/auth/v1/token') return rpcResult({ user: { id: AUTH_ID }, access_token: 'fixture-user-token' });
    if (step.path === '/auth/v1/user') {
      assert.equal(step.headers.Authorization, 'Bearer fixture-user-token');
      assert.equal(step.body.password, 'Clave6');
      return rpcResult({ id: AUTH_ID });
    }
    if (step.body?.p_op === 'password_complete') return rpcResult({ user: { mustChangePassword: false } });
    assert.fail('Solicitud inesperada: ' + step.path);
  });
  const response = await handleTeamRequest(prepareRequest('/api/password', {
    method: 'POST', session: SESSION, body: { currentPassword: 'temporal-ficticia', newPassword: 'Clave6' },
  }), ENV, fake.send);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { user: { mustChangePassword: false } });
  const ops = fake.calls.filter(step => step.path === '/rest/v1/rpc/terranova_team');
  assert.deepEqual(ops.map(step => step.body.p_op), ['password_context', 'password_complete']);
  assert.equal(ops[0].body.p_token, ops[1].body.p_token);
});

test('el alta y la contraseña personal validan el mínimo antes de enviar credenciales a Auth', async () => {
  const five = 'Cinco';
  const six = 'Tempo6';
  const fake = transport(step => {
    if (step.body?.p_op === 'session') return rpcResult({ user: { role: 'admin' } });
    if (step.body?.p_op === 'password_context') return rpcResult({ authEmail: 'demo@example.com', authId: AUTH_ID });
    if (step.path === '/auth/v1/admin/users' && step.method === 'POST') {
      assert.equal(step.body.password, six);
      return rpcResult({ id: AUTH_ID });
    }
    if (step.body?.p_op === 'staff_create') {
      assert.equal(step.body.p_data.password, undefined);
      return rpcResult({ staffMember: { mustChangePassword: true } });
    }
    assert.fail('Solicitud inesperada: ' + step.path);
  });
  const employee = { name: 'Ejemplo', username: 'ejemplo.demo', role: 'reception' };
  for (const [password, status] of [[five, 400], [six, 201]]) {
    const response = await handleTeamRequest(prepareRequest('/api/staff', {
      method: 'POST', session: SESSION, body: { ...employee, password },
    }), ENV, fake.send);
    assert.equal(response.status, status);
  }
  const response = await handleTeamRequest(prepareRequest('/api/password', {
    method: 'POST', session: SESSION, body: { currentPassword: six, newPassword: five },
  }), ENV, fake.send);
  assert.equal(response.status, 400);
});

test('un perfil de Aseo no puede crear una identidad de personal', async () => {
  const fake = transport(step => {
    assert.equal(step.body.p_op, 'session');
    return rpcResult({ user: { role: 'housekeeping' } });
  });
  const response = await handleTeamRequest(prepareRequest('/api/staff', {
    method: 'POST', session: SESSION, body: { name: 'Ejemplo' },
  }), ENV, fake.send);
  assert.equal(response.status, 403);
  assert.equal(fake.calls.length, 1);
});

test('el permiso de turnos individuales deriva del token y no de un empleado enviado por el navegador', async () => {
  const fake = transport(step => {
    assert.equal(step.body.p_op, 'my_shifts_list');
    assert.deepEqual(step.body.p_data, { from: '2026-12-09', to: '2026-12-15' });
    assert.notEqual(step.body.p_token, SESSION);
    return rpcResult({ shifts: [] });
  });
  const response = await handleTeamRequest(prepareRequest('/api/me/shifts?from=2026-12-09&to=2026-12-15&employeeId=81', {
    session: SESSION,
  }), ENV, fake.send);
  assert.equal(response.status, 200);
});

test('una redirección del proveedor se rechaza sin reenviar claves ni leer el cuerpo', async () => {
  const redirect = new Response(JSON.stringify({ id: AUTH_ID }), {
    status: 302, headers: { Location: 'https://otro.example/capturar' },
  });
  const seen = [];
  const send = async (address, options) => {
    seen.push({ address, options });
    return redirect;
  };
  const response = await handleTeamRequest(prepareRequest('/api/login', {
    method: 'POST', body: { username: 'aseo.demo', password: 'solo-dato-ficticio' },
  }), ENV, send);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'El servicio de personal no está disponible.' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].address, ENV.SUPABASE_URL + '/rest/v1/rpc/terranova_login_guard');
  assert.equal(seen[0].options.redirect, 'manual');
  assert.equal(seen[0].options.headers.apikey, ENV.SUPABASE_SECRET_KEY);
  assert.equal(redirect.bodyUsed, false);
});

test('la solicitud de recuperación es pública, uniforme y no consulta Auth', async () => {
  const fake = transport(step => {
    assert.equal(step.path, '/rest/v1/rpc/terranova_password_recovery');
    assert.equal(step.body.p_op, 'request');
    assert.equal(step.body.p_token, null);
    return rpcResult({ ok: true });
  });
  for (const username of [' Aseo.Demo ', 'sin-cuenta']) {
    const response = await handleTeamRequest(prepareRequest('/api/password-recovery', {
      method: 'POST', body: { username, note: 'texto libre' },
    }), ENV, fake.send);
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { ok: true });
  }
  assert.deepEqual(fake.calls[0].body.p_data, { username: 'aseo.demo' });
  assert.equal(fake.calls.length, 2);
  const foreign = await handleTeamRequest(prepareRequest('/api/password-recovery', {
    method: 'POST', origin: 'https://otro.example', body: { username: 'aseo.demo' },
  }), ENV, fake.send);
  assert.equal(foreign.status, 403);
  assert.equal(fake.calls.length, 2);
});

test('el reset cierra únicamente la solicitud observada tras un cambio confirmado', async () => {
  const requestId = '00000000-0000-4000-8000-000000000002';
  const cases = [
    { auth: 200, queue: 200, requestId, status: 200, closes: true },
    { auth: 500, queue: 200, requestId, status: 503, closes: false },
    { auth: 200, queue: 500, requestId, status: 200, closes: true, warning: true },
    { auth: 200, queue: 200, requestId: null, status: 200, closes: false },
  ];
  for (const scenario of cases) {
    const fake = transport(step => {
      if (step.body?.p_op === 'snapshot') return rpcResult({ requestId: scenario.requestId });
      if (step.body?.p_op === 'staff_reset_begin') return rpcResult({ authId: AUTH_ID, staffMember: { id: 7 } });
      if (step.path === '/auth/v1/admin/users/' + AUTH_ID) return Response.json({}, { status: scenario.auth });
      if (step.body?.p_op === 'resolve') return Response.json({ ok: true }, { status: scenario.queue });
      assert.fail('Solicitud inesperada: ' + step.path);
    });
    const response = await handleTeamRequest(prepareRequest('/api/staff/7', {
      method: 'PATCH', session: SESSION, body: { password: 'Tempo6' },
    }), ENV, fake.send);
    const body = await response.json();
    assert.equal(response.status, scenario.status);
    assert.equal(fake.calls.length, scenario.closes ? 4 : 3);
    assert.equal(fake.calls[0].body.p_op, 'snapshot');
    if (scenario.closes) assert.deepEqual(fake.calls[3].body.p_data, { id: 7, requestId });
    if (scenario.warning) assert.match(body.recoveryWarning, /sigue pendiente/);
    else assert.equal(body.recoveryWarning, undefined);
  }
});

test('caja enruta lecturas y acciones conocidas al RPC propio con la sesión', async () => {
  const fake = transport(step => {
    assert.equal(step.path, '/rest/v1/rpc/terranova_cash_v2');
    assert.match(step.body.p_token, /^[a-f0-9]{64}$/);
    return rpcResult({ ok: true });
  });
  for (const route of ['/api/cash', '/api/cash?folioId=3', '/api/cash?shiftId=4']) {
    assert.equal((await handleTeamRequest(prepareRequest(route, { session: SESSION }), ENV, fake.send)).status, 200);
  }
  const body = { action: 'shift_open', requestId: AUTH_ID, mode: 'example', openingAmount: 0 };
  assert.equal((await handleTeamRequest(prepareRequest('/api/cash', { method: 'POST', session: SESSION, body }), ENV, fake.send)).status, 200);
  assert.deepEqual(fake.calls.map(step => step.body.p_op), ['overview', 'folio', 'shift_report', 'shift_open']);
  assert.deepEqual(fake.calls[3].body.p_data, { requestId: AUTH_ID, mode: 'example', openingAmount: 0 });
});

test('caja envía la búsqueda literal y no consulta la base si está vacía', async () => {
  const fake = transport(() => rpcResult({ folios: [] }));
  const get = route => handleTeamRequest(prepareRequest(route, { session: SESSION }), ENV, fake.send);
  for (const route of ['/api/cash?q=', '/api/cash?q=%20%20']) assert.equal((await get(route)).status, 400);
  assert.equal(fake.calls.length, 0);
  assert.equal((await get('/api/cash?q=' + encodeURIComponent(' 100%_ & ok ') + '&v=1')).status, 200);
  assert.equal(fake.calls[0].body.p_op, 'folio_search');
  assert.deepEqual(fake.calls[0].body.p_data, { q: '100%_ & ok' });
});

test('caja rechaza sin sesión, origen ajeno y acciones desconocidas antes del RPC', async () => {
  const fake = transport(() => assert.fail('No se debería invocar el proveedor.'));
  const cases = [
    [{}, 401],
    [{ method: 'POST', body: { action: 'shift_open' } }, 401],
    [{ method: 'POST', session: SESSION, origin: 'https://otro.example', body: { action: 'shift_open' } }, 403],
    [{ method: 'POST', session: SESSION, body: { action: 'overview' } }, 400],
  ];
  for (const [options, status] of cases) {
    assert.equal((await handleTeamRequest(prepareRequest('/api/cash', options), ENV, fake.send)).status, status);
  }
});

test('caja conserva el rechazo de permisos y señala la migración pendiente sin responder 404', async () => {
  for (const [code, status] of [['PT403', 403], ['PGRST202', 503]]) {
    const fake = transport(() => Response.json({ code, message: 'Rechazado' }, { status: 400 }));
    const response = await handleTeamRequest(prepareRequest('/api/cash', { session: SESSION }), ENV, fake.send);
    assert.equal(response.status, status);
  }
});

test('reservas enruta cada recurso al RPC propio con la sesión y el id de la ruta', async () => {
  const fake = transport(step => {
    assert.equal(step.path, '/rest/v1/rpc/terranova_reservations');
    assert.match(step.body.p_token, /^[a-f0-9]{64}$/);
    assert.notEqual(step.body.p_token, SESSION);
    return rpcResult({ ok: true });
  });
  const cases = [
    ['/api/rooms', {}, 200, 'rooms', {}],
    ['/api/rooms', { method: 'POST', body: { code: 'F-1' } }, 201, 'room_create', { code: 'F-1' }],
    ['/api/rooms/7', { method: 'PATCH', body: { id: 99, active: false } }, 200, 'room_update', { id: 7, active: false }],
    ['/api/rooms/7', { method: 'PATCH', body: { amenities: ['fan', 'jacuzzi'] } }, 200, 'room_update',
      { id: 7, amenities: ['fan', 'jacuzzi'] }],
    ['/api/availability?checkIn=2099-03-10&checkOut=2099-03-12&guests=2', {}, 200, 'availability',
      { checkIn: '2099-03-10', checkOut: '2099-03-12', guests: '2' }],
    ['/api/reservations?from=2099-03-01&to=2099-03-31', {}, 200, 'reservations',
      { from: '2099-03-01', to: '2099-03-31', status: null }],
    ['/api/reservations', { method: 'POST', body: { roomId: 7 } }, 201, 'confirm',
      { extras: [], expectedExtrasTotal: 0, expectedExtraPrices: {}, roomId: 7 }],
    ['/api/reservations/5/cancel', { method: 'POST', body: { id: 99, reason: 'Motivo ficticio' } }, 200, 'cancel',
      { id: 5, reason: 'Motivo ficticio' }],
  ];
  for (const [route, options, status, op, data] of cases) {
    const response = await handleTeamRequest(prepareRequest(route, { ...options, session: SESSION }), ENV, fake.send);
    assert.equal(response.status, status);
    assert.equal(fake.calls.at(-1).body.p_op, op);
    assert.deepEqual(fake.calls.at(-1).body.p_data, data);
  }
});

test('operación del hotel enruta consulta y acciones, y rechaza sin sesión o con acción ajena', async () => {
  const seen = [];
  const fake = transport(step => {
    assert.equal(step.path, '/rest/v1/rpc/terranova_operations');
    seen.push([step.body.p_op, step.body.p_data]);
    return rpcResult({ ok: true });
  });
  const call = (options) => handleTeamRequest(prepareRequest('/api/operations', options), ENV, fake.send);
  assert.equal((await call({ session: SESSION })).status, 200);
  assert.equal((await call({ method: 'POST', session: SESSION, body: { action: 'check_in', reservationId: 3 } })).status, 200);
  assert.deepEqual(seen, [['board', {}], ['check_in', { reservationId: 3 }]]);
  assert.equal((await call({})).status, 401);
  assert.equal((await call({ method: 'POST', session: SESSION, body: { action: 'board' } })).status, 400);
  assert.equal(seen.length, 2);
});

test('recepción enruta fichas y acciones, y rechaza sin sesión o con acción ajena', async () => {
  const seen = [];
  const fake = transport(step => {
    assert.equal(step.path, '/rest/v1/rpc/terranova_reception');
    seen.push([step.body.p_op, step.body.p_data]);
    return rpcResult({ ok: true });
  });
  const call = (options) => handleTeamRequest(prepareRequest('/api/reception', options), ENV, fake.send);
  assert.equal((await call({ session: SESSION })).status, 200);
  assert.equal((await call({ method: 'POST', session: SESSION, body: { action: 'departure', stayId: 3 } })).status, 200);
  assert.deepEqual(seen, [['records', {}], ['departure', { stayId: 3 }]]);
  assert.equal((await call({})).status, 401);
  assert.equal((await call({ method: 'POST', session: SESSION, body: { action: 'records' } })).status, 400);
  assert.equal(seen.length, 2);
});

test('reservas rechaza sin sesión y desde un origen ajeno antes del RPC', async () => {
  const fake = transport(() => assert.fail('No se debería invocar el proveedor.'));
  const cases = [
    ['/api/rooms', {}, 401],
    ['/api/availability', {}, 401],
    ['/api/reservations', {}, 401],
    ['/api/reservations', { method: 'POST', body: { roomId: 1 } }, 401],
    ['/api/reservations/1/cancel', { method: 'POST', body: { reason: 'Motivo ficticio' } }, 401],
    ['/api/rooms/1', { method: 'PATCH', body: { active: false } }, 401],
    ['/api/reservations', { method: 'POST', session: SESSION, origin: 'https://otro.example', body: { roomId: 1 } }, 403],
  ];
  for (const [route, options, status] of cases) {
    assert.equal((await handleTeamRequest(prepareRequest(route, options), ENV, fake.send)).status, status);
  }
});

test('una solicitud originada fuera del panel se rechaza antes de consultar al proveedor', async () => {
  const fake = transport(() => assert.fail('No se debería invocar el proveedor.'));
  const response = await handleTeamRequest(prepareRequest('/api/logout', { method: 'POST', origin: 'https://otro.example' }), ENV, fake.send);
  assert.equal(response.status, 403);
  assert.equal(fake.calls.length, 0);
});

test('el reporte de huéspedes exige sesión y solo admite sus operaciones', async () => {
  const seen = [];
  const fake = transport(step => {
    assert.equal(step.path, '/rest/v1/rpc/terranova_guest_reports');
    seen.push([step.body.p_op, step.body.p_data]);
    return rpcResult({ ok: true });
  });
  const call = (route, options) => handleTeamRequest(prepareRequest(route, options), ENV, fake.send);
  assert.equal((await call('/api/guest-reports?from=2026-12-01&to=2026-12-14', { session: SESSION })).status, 200);
  assert.equal((await call('/api/guest-reports', { method: 'POST', session: SESSION, body: { action: 'mark', stayId: 3, kind: 'tra' } })).status, 200);
  assert.deepEqual(seen, [['list', { from: '2026-12-01', to: '2026-12-14' }], ['mark', { stayId: 3, kind: 'tra' }]]);
  assert.equal((await call('/api/guest-reports', {})).status, 401);
  assert.equal((await call('/api/guest-reports', { method: 'POST', session: SESSION, body: { action: 'list' } })).status, 400);
  assert.equal((await call('/api/guest-reports', { method: 'POST', session: SESSION, origin: 'https://otro.example', body: { action: 'save' } })).status, 403);
  assert.equal(seen.length, 2);
});

test('extender y cambiar de habitación usan su propia función', async () => {
  const seen = [];
  const fake = transport(step => {
    assert.equal(step.path, '/rest/v1/rpc/terranova_stay_changes');
    seen.push([step.body.p_op, step.body.p_data]);
    return rpcResult({ ok: true });
  });
  const call = (route, options) => handleTeamRequest(prepareRequest(route, options), ENV, fake.send);
  assert.equal((await call('/api/reception?stayId=3', { session: SESSION })).status, 200);
  for (const action of ['stay_extend', 'stay_move']) {
    assert.equal((await call('/api/reception', { method: 'POST', session: SESSION, body: { action, stayId: 3 } })).status, 200);
  }
  assert.deepEqual(seen, [['options', { stayId: 3 }], ['extend', { stayId: 3 }], ['move', { stayId: 3 }]]);
  assert.equal((await call('/api/reception?stayId=x', { session: SESSION })).status, 400);
  assert.equal((await call('/api/reception?stayId=3', {})).status, 401);
  assert.equal((await call('/api/reception', { method: 'POST', session: SESSION, origin: 'https://otro.example', body: { action: 'stay_move' } })).status, 403);
  assert.equal(seen.length, 3);
});
