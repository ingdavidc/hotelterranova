import test from 'node:test';
import assert from 'node:assert/strict';
import { handleTeamRequest } from './team-gateway.js';
import { isSafeImageUrl } from '../../src/siteContentSchema.js';

const ORIGIN = 'https://terranova-test.pages.dev';
const ENV = {
  SUPABASE_URL: 'https://project-example.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  SUPABASE_SECRET_KEY: 'sb_secret_fixture',
};

function call(route, { method = 'GET', body, origin = ORIGIN, headers = {} } = {}) {
  const calls = [];
  const request = new Request(ORIGIN + route, {
    method,
    headers: { Origin: origin, ...(body && { 'Content-Type': 'application/json' }), ...headers },
    body: body && JSON.stringify(body),
  });
  const send = async (address, options) => {
    calls.push(JSON.parse(options.body));
    return Response.json({ ok: true });
  };
  return handleTeamRequest(request, ENV, send).then(response => ({ status: response.status, calls }));
}

test('la solicitud pública exige el mismo origen y no reenvía la IP ni campos extra', async () => {
  const options = { method: 'POST', body: { guestName: 'Ficticio', clientHash: 'falso', status: 'confirmed' } };
  const foreign = await call('/api/public/stay-requests', { ...options, origin: 'https://otro.example.com' });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.calls.length, 0);

  const sent = await call('/api/public/stay-requests', { ...options, headers: { 'CF-Connecting-IP': '203.0.113.7' } });
  assert.equal(sent.status, 201);
  assert.equal(sent.calls[0].p_token, null);
  assert.match(sent.calls[0].p_data.clientHash, /^[a-f0-9]{64}$/);
  assert.equal(sent.calls[0].p_data.status, undefined);
  assert.doesNotMatch(JSON.stringify(sent.calls), /203\.0\.113\.7/);
});

test('la solicitud pública reenvía los servicios elegidos solo cuando llegan', async () => {
  const send = body => call('/api/public/stay-requests', { method: 'POST', body: { guestName: 'Ficticio', ...body } });
  assert.equal('amenities' in (await send({})).calls[0].p_data, false);
  for (const amenities of [[], ['air_conditioning', 'jacuzzi']]) {
    assert.deepEqual((await send({ amenities })).calls[0].p_data.amenities, amenities);
  }
});

test('la solicitud pública reenvía los adicionales y los valores cotizados solo juntos', async () => {
  const send = body => call('/api/public/stay-requests', { method: 'POST', body: { guestName: 'Ficticio', ...body } });
  assert.equal('expectedNightlyRate' in (await send({ expectedNightlyRate: 1 })).calls[0].p_data, false);
  const quoted = { extras: ['breakfast'], expectedNightlyRate: 100000,
    expectedExtraPrices: { breakfast: 10000 }, expectedExtrasTotal: 60000 };
  const { p_data } = (await send({ ...quoted, quote: { total: 0 } })).calls[0];
  assert.deepEqual({ extras: p_data.extras, expectedNightlyRate: p_data.expectedNightlyRate,
    expectedExtraPrices: p_data.expectedExtraPrices, expectedExtrasTotal: p_data.expectedExtrasTotal }, quoted);
  assert.equal('quote' in p_data, false);
});

test('solicitudes y publicación del personal exigen sesión; el cuerpo público está acotado', async () => {
  assert.equal((await call('/api/stay-requests')).status, 401);
  const large = await call('/api/public/stay-requests', { method: 'POST', body: { guestName: 'x'.repeat(20000) } });
  assert.equal(large.status, 413);
  const invalid = await call('/api/site-content', { method: 'POST', body: { content: {} } });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.calls.length, 0);
});

test('las imágenes solo admiten rutas locales o https sin código', () => {
  for (const url of ['/hotel.jpg', 'https://images.example.com/a.jpg?w=800&q=80']) assert.ok(isSafeImageUrl(url), url);
  for (const url of ['//otro.example.com/a.jpg', 'http://example.com/a.jpg', 'javascript:alert(1)', '/a.jpg")', '/a b.jpg', '/\\otro']) {
    assert.equal(isSafeImageUrl(url), false, url);
  }
});

test('el catálogo público no reenvía la sesión y usa la disponibilidad solo si falta la migración', async () => {
  const ask = reply => {
    const calls = [];
    const request = new Request(ORIGIN + '/api/public/catalog', { headers: { Cookie: '__Host-terranova_session=' + 'a'.repeat(64) } });
    return handleTeamRequest(request, ENV, async (address, options) => {
      calls.push({ rpc: address.split('/').pop(), ...JSON.parse(options.body) });
      return reply(calls.length);
    }).then(async response => ({ status: response.status, body: await response.json(), calls }));
  };
  const direct = await ask(() => Response.json({ rooms: [] }));
  assert.deepEqual(direct.calls.map(item => [item.rpc, item.p_op, item.p_token]), [['terranova_catalog', 'public', null]]);

  const fallback = await ask(turn => (turn === 1
    ? Response.json({ code: 'PGRST202' }, { status: 404 })
    : Response.json({ example: false, currency: 'COP', rateOptions: [
      { category: 'Ficticia', nightlyRate: 80000, amenities: ['fan'], extraPrices: {}, available: 7 }] })));
  assert.equal(fallback.status, 200);
  assert.deepEqual(fallback.calls.map(item => item.rpc), ['terranova_catalog', 'terranova_site']);
  assert.equal(fallback.body.rooms[0].category, 'Ficticia');
  assert.doesNotMatch(JSON.stringify(fallback.body), /available/);

  const failed = await ask(() => Response.json({}, { status: 500 }));
  assert.equal(failed.status, 503);
  assert.equal(failed.calls.length, 1);
});
