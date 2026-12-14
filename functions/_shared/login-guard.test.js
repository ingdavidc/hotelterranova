import test from 'node:test';
import assert from 'node:assert/strict';
import { clientNetwork, handleTeamRequest } from './team-gateway.js';

const ORIGIN = 'https://terranova-test.pages.dev';
const ENV = {
  SUPABASE_URL: 'https://project-example.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  SUPABASE_SECRET_KEY: 'sb_secret_fixture',
};
const AUTH_ID = '00000000-0000-4000-8000-000000000001';

const login = () => new Request(ORIGIN + '/api/login', {
  method: 'POST',
  headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7' },
  body: JSON.stringify({ username: 'Admin', password: 'dato-ficticio' }),
});

function server({ guard, valid = true }) {
  const calls = [];
  const send = async (address, options) => {
    const path = new URL(address).pathname;
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ path, body });
    if (path.endsWith('/terranova_login_guard')) return guard(body);
    if (path === '/auth/v1/token') return valid ? Response.json({ user: { id: AUTH_ID } }) : Response.json({}, { status: 400 });
    if (body.p_op === 'login_lookup') return Response.json({ authEmail: 'demo@example.com', authId: AUTH_ID });
    return Response.json({ user: { name: 'Ficticia' } });
  };
  return { calls, send };
}

test('el bloqueo por intentos responde antes de consultar la contraseña', async () => {
  const fake = server({ guard: () => Response.json({ code: 'PT429', message: 'Demasiados intentos.' }, { status: 400 }) });
  const response = await handleTeamRequest(login(), ENV, fake.send);
  assert.equal(response.status, 429);
  assert.equal(fake.calls.length, 1);
  assert.doesNotMatch(JSON.stringify(fake.calls), /203\.0\.113\.7/);
});

test('se anota cada intento y solo el correcto lo olvida', async () => {
  const ops = async valid => {
    const fake = server({ valid, guard: () => Response.json({ ok: true }) });
    const response = await handleTeamRequest(login(), ENV, fake.send);
    assert.equal(response.status, valid ? 200 : 401);
    return fake.calls.filter(call => call.path.endsWith('guard')).map(call => call.body.p_op);
  };
  assert.deepEqual(await ops(true), ['attempt', 'success']);
  assert.deepEqual(await ops(false), ['attempt']);
});

test('sin la migración el ingreso sigue funcionando', async () => {
  const fake = server({ guard: () => Response.json({ code: 'PGRST202' }, { status: 404 }) });
  assert.equal((await handleTeamRequest(login(), ENV, fake.send)).status, 200);
});

test('en IPv6 cuenta la red y no cada dirección', () => {
  const of = ip => clientNetwork(new Request(ORIGIN, { headers: ip ? { 'CF-Connecting-IP': ip } : {} }));
  assert.equal(of('2001:db8:1:2:aaaa::1'), of('2001:0db8:0001:0002:ffff:1:2:3'));
  assert.equal(of('2001:db8::1'), '2001:db8:0:0::/64');
  assert.notEqual(of('2001:db8:1:2::1'), of('2001:db8:1:3::1'));
  assert.equal(of('203.0.113.7'), '203.0.113.7');
  assert.equal(of(''), 'sin-ip');
});
