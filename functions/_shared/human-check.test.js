import test from 'node:test';
import assert from 'node:assert/strict';
import { handleTeamRequest } from './team-gateway.js';

const ORIGIN = 'https://terranova-test.pages.dev';
const BASE = {
  SUPABASE_URL: 'https://project-example.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  SUPABASE_SECRET_KEY: 'sb_secret_fixture',
};
const ENV = { ...BASE, TURNSTILE_SITE_KEY: 'site-fixture', TURNSTILE_SECRET_KEY: 'turnstile-secret-fixture' };
const VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const post = (route, body) => new Request(ORIGIN + route, {
  method: 'POST',
  headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7' },
  body: JSON.stringify(body),
});

function fakeTransport(verdict) {
  const calls = [];
  const send = async (address, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ address, body });
    if (address === VERIFY) return typeof verdict === 'function' ? verdict(body) : Response.json(verdict);
    if (body?.p_op === 'login_lookup') return Response.json({ authEmail: 'demo@example.com', authId: 'x' });
    if (address.includes('/auth/v1/token')) return Response.json({}, { status: 400 });
    return Response.json({ ok: true });
  };
  return { calls, send };
}

const ROUTES = [
  ['/api/login', { username: 'recepcion', password: 'dato-ficticio' }],
  ['/api/password-recovery', { username: 'recepcion' }],
  ['/api/public/stay-requests', { requestId: '00000000-0000-4000-8000-000000000009', guestName: 'Ficticia' }],
];

test('sin las dos claves de Turnstile nada cambia y la clave pública no se anuncia', async () => {
  for (const env of [BASE, { ...BASE, TURNSTILE_SECRET_KEY: 'solo-secreta' }]) {
    const fake = fakeTransport({ success: false });
    const response = await handleTeamRequest(post('/api/password-recovery', { username: 'recepcion' }), env, fake.send);
    assert.equal(response.status, 202);
    assert.equal(fake.calls.some(call => call.address === VERIFY), false);
    const config = await handleTeamRequest(new Request(ORIGIN + '/api/public/turnstile'), env, fake.send);
    assert.deepEqual(await config.json(), { siteKey: null });
  }
});

test('con Turnstile, cada ruta pública exige token antes de consultar Supabase', async () => {
  const config = await handleTeamRequest(new Request(ORIGIN + '/api/public/turnstile'), ENV, fakeTransport({}).send);
  assert.deepEqual(await config.json(), { siteKey: 'site-fixture' });
  for (const [route, body] of ROUTES) {
    for (const token of [undefined, '', 5, 'x'.repeat(2049)]) {
      const fake = fakeTransport({ success: true });
      const response = await handleTeamRequest(post(route, { ...body, turnstileToken: token }), ENV, fake.send);
      assert.equal(response.status, 403, route);
      assert.equal(fake.calls.length, 0, route + ' no consulta a nadie');
    }
    const rejected = fakeTransport({ success: false });
    const response = await handleTeamRequest(post(route, { ...body, turnstileToken: 'token-ficticio' }), ENV, rejected.send);
    assert.equal(response.status, 403, route);
    assert.deepEqual(rejected.calls.map(call => call.address), [VERIFY], route + ' se detiene tras el rechazo');
  }
});

test('un token válido pasa una sola vez a Cloudflare con la IP y nunca llega a Supabase', async () => {
  const fake = fakeTransport({ success: true, hostname: 'terranova-test.pages.dev' });
  const response = await handleTeamRequest(post('/api/password-recovery', { username: 'recepcion', turnstileToken: 'token-ficticio' }), ENV, fake.send);
  assert.equal(response.status, 202);
  assert.deepEqual(fake.calls[0].body, { secret: 'turnstile-secret-fixture', response: 'token-ficticio', remoteip: '203.0.113.7' });
  assert.doesNotMatch(JSON.stringify(fake.calls.slice(1)), /token-ficticio|turnstile-secret/);
});

test('un token de otro dominio o un fallo de Cloudflare no dejan pasar', async () => {
  const other = fakeTransport({ success: true, hostname: 'sitio-ajeno.example' });
  assert.equal((await handleTeamRequest(post('/api/login', { ...ROUTES[0][1], turnstileToken: 't' }), ENV, other.send)).status, 403);
  const down = fakeTransport(() => { throw new Error('red'); });
  const response = await handleTeamRequest(post('/api/login', { ...ROUTES[0][1], turnstileToken: 't' }), ENV, down.send);
  assert.equal(response.status, 503);
  assert.equal(down.calls.length, 1);
});
