import test from 'node:test';
import assert from 'node:assert/strict';
import { handleTeamRequest } from './team-gateway.js';
import { validateAssistant } from '../../src/assistantSchema.js';

const ORIGIN = 'https://terranova-test.pages.dev';
const ENV = {
  SUPABASE_URL: 'https://project-example.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  SUPABASE_SECRET_KEY: 'sb_secret_fixture',
};
const COOKIE = '__Host-terranova_session=' + 'a'.repeat(64);

function call(route, { method = 'GET', body, origin = ORIGIN, cookie } = {}) {
  const calls = [];
  const request = new Request(ORIGIN + route, {
    method,
    headers: { Origin: origin, ...(body && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }) },
    body: body && JSON.stringify(body),
  });
  const send = async (address, options) => {
    calls.push({ address, ...JSON.parse(options.body) });
    return Response.json({ version: 1, settings: {} });
  };
  return handleTeamRequest(request, ENV, send).then(async response => ({ status: response.status, data: await response.json(), calls }));
}

test('la lectura pública del asistente no reenvía la sesión aunque llegue', async () => {
  const result = await call('/api/public/assistant', { cookie: COOKIE });
  assert.equal(result.status, 200);
  assert.match(result.calls[0].address, /\/rpc\/terranova_assistant$/);
  assert.equal(result.calls[0].p_op, 'public');
  assert.equal(result.calls[0].p_token, null);
});

test('la ficha y el guardado exigen sesión, mismo origen y datos válidos', async () => {
  assert.equal((await call('/api/assistant')).status, 401);
  const settings = { checkIn: '2:00 p. m.', policies: { pets: 'No se admiten.' } };
  const foreign = await call('/api/assistant', { method: 'POST', body: { version: 0, settings }, cookie: COOKIE, origin: 'https://otro.example.com' });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.calls.length, 0);

  const bad = await call('/api/assistant', { method: 'POST', body: { version: 0, settings: { secret: 'x' } }, cookie: COOKIE });
  assert.equal(bad.status, 400);
  assert.equal(bad.calls.length, 0);

  const saved = await call('/api/assistant', { method: 'POST', body: { version: 0, settings }, cookie: COOKIE });
  assert.equal(saved.status, 200);
  assert.equal(saved.calls[0].p_op, 'save');
  assert.match(saved.calls[0].p_token, /^[a-f0-9]{64}$/);
  assert.equal(saved.calls[0].p_data.settings.checkIn, '2:00 p. m.');
  assert.deepEqual(saved.calls[0].p_data.settings.services, []);
});

test('el esquema limpia espacios, quita vacíos y rechaza repetidos y textos largos', () => {
  const clean = validateAssistant({ address: '  Calle 1  ', services: ['Wi-Fi', ' ', 'Parqueadero'], policies: { pets: '' } });
  assert.equal(clean.address, 'Calle 1');
  assert.deepEqual(clean.services, ['Wi-Fi', 'Parqueadero']);
  assert.equal(clean.policies.pets, '');
  assert.throws(() => validateAssistant({ services: ['Wi-Fi', 'wi-fi'] }), /repetidos/);
  assert.throws(() => validateAssistant({ checkIn: 'x'.repeat(41) }), /máximo 40/);
  assert.throws(() => validateAssistant({ policies: { refunds: 'x' } }), /no se admite/);
  assert.throws(() => validateAssistant([]), /no son válidos/);
});
