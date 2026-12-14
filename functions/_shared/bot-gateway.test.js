import test from 'node:test';
import assert from 'node:assert/strict';
import { handleTeamRequest } from './team-gateway.js';

const ORIGIN = 'https://terranova-test.pages.dev';
const BOT_TOKEN = 'clave-ficticia-del-bot-'.padEnd(48, 'x');
const ENV = {
  SUPABASE_URL: 'https://project-example.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  SUPABASE_SECRET_KEY: 'sb_secret_fixture',
  TERRANOVA_BOT_TOKEN: BOT_TOKEN,
};
const COOKIE = '__Host-terranova_session=' + 'a'.repeat(64);

function call(route, { method = 'POST', body, headers = {}, env = ENV } = {}) {
  const calls = [];
  const request = new Request(ORIGIN + route, {
    method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body),
  });
  const send = async (address, options) => {
    calls.push({ address, ...JSON.parse(options.body) });
    return Response.json({ ok: true });
  };
  return handleTeamRequest(request, env, send).then(response => ({ status: response.status, calls }));
}
const asBot = (token = BOT_TOKEN) => ({ Authorization: 'Bearer ' + token });

test('el bot entra con su clave, sin origen ni cookie, y solo con operaciones conocidas', async () => {
  const ok = await call('/api/bot', { body: { op: 'sync', status: 'connected' }, headers: asBot() });
  assert.equal(ok.status, 200);
  assert.match(ok.calls[0].address, /\/rpc\/terranova_bot$/);
  assert.equal(ok.calls[0].p_op, 'sync');
  assert.equal(ok.calls[0].p_token, null);
  assert.deepEqual(ok.calls[0].p_data, { status: 'connected' });

  for (const headers of [{}, asBot('otra-clave'.padEnd(48, 'y')), { Authorization: BOT_TOKEN }]) {
    const denied = await call('/api/bot', { body: { op: 'sync', status: 'connected' }, headers });
    assert.equal(denied.status, 401);
    assert.equal(denied.calls.length, 0);
  }
  assert.equal((await call('/api/bot', { body: { op: 'command' }, headers: asBot() })).status, 400);
  assert.equal((await call('/api/bot', { method: 'GET', headers: asBot() })).status, 405);
});

test('sin clave configurada (o demasiado corta) el enlace del bot queda apagado', async () => {
  for (const TERRANOVA_BOT_TOKEN of [undefined, 'corta']) {
    const result = await call('/api/bot', { body: { op: 'sync' }, headers: asBot('corta'), env: { ...ENV, TERRANOVA_BOT_TOKEN } });
    assert.equal(result.status, 503);
    assert.equal(result.calls.length, 0);
  }
});

test('la bandeja y la conexión exigen sesión y mismo origen, y no aceptan la clave del bot', async () => {
  assert.equal((await call('/api/inbox', { method: 'GET', headers: asBot() })).status, 401);
  assert.equal((await call('/api/whatsapp-link', { method: 'GET' })).status, 401);
  const foreign = await call('/api/whatsapp-link', { body: { action: 'logout' }, headers: { Cookie: COOKIE, Origin: 'https://otro.example.com' } });
  assert.equal(foreign.status, 403);

  const list = await call('/api/inbox', { method: 'GET', headers: { Cookie: COOKIE } });
  assert.equal(list.calls[0].p_op, 'list');
  const detail = await call('/api/inbox?id=7', { method: 'GET', headers: { Cookie: COOKIE } });
  assert.deepEqual([detail.calls[0].p_op, detail.calls[0].p_data], ['detail', { id: '7' }]);
  const reply = await call('/api/inbox', { body: { action: 'reply', id: 7, body: 'Hola' }, headers: { Cookie: COOKIE, Origin: ORIGIN } });
  assert.match(reply.calls[0].address, /terranova_conversations$/);
  assert.equal(reply.calls[0].p_op, 'reply');
  assert.equal((await call('/api/inbox', { body: { action: 'demo_create' }, headers: { Cookie: COOKIE, Origin: ORIGIN } })).status, 400);

  const command = await call('/api/whatsapp-link', { body: { action: 'restart' }, headers: { Cookie: COOKIE, Origin: ORIGIN } });
  assert.match(command.calls[0].address, /terranova_whatsapp$/);
  assert.equal(command.calls[0].p_op, 'command');
});

test('los precios del rato solo se leen con la clave del bot', async () => {
  const read = await call('/api/bot', { body: { op: 'prices', price: 1 }, headers: asBot() });
  assert.match(read.calls[0].address, /\/rpc\/terranova_bot_prices$/);
  assert.deepEqual([read.calls[0].p_op, read.calls[0].p_token, read.calls[0].p_data], ['prices', null, {}]);
  assert.equal((await call('/api/bot', { body: { op: 'prices' } })).status, 401);
});

test('el router recibe los PIN activos en texto y solo con su clave', async () => {
  const key = 'c'.repeat(64);
  const calls = [];
  const ask = (headers, reply = () => Response.json({ pins: ['111111', '222222'] }), method = 'GET') => handleTeamRequest(
    new Request(ORIGIN + '/api/wifi/pins', { method, headers }), ENV,
    async (address, options) => { calls.push({ address, ...JSON.parse(options.body) }); return reply(); });
  const ok = await ask({ Authorization: 'Bearer ' + key });
  assert.equal(await ok.text(), 'TNV1;111111;222222;FIN');
  assert.match(calls[0].address, /\/rpc\/terranova_wifi$/);
  assert.match(calls[0].p_data.keyHash, /^[a-f0-9]{64}$/);
  assert.notEqual(calls[0].p_data.keyHash, key);
  assert.equal(await (await ask({ Authorization: 'Bearer ' + key }, () => Response.json({ pins: [] }))).text(), 'TNV1;FIN');
  const denied = await ask({ Authorization: 'Bearer ' + key }, () => Response.json({ code: 'PT401', message: 'No' }, { status: 401 }));
  assert.equal(denied.status, 401);
  const before = calls.length;
  for (const headers of [{}, asBot(), { Cookie: COOKIE }]) assert.equal((await ask(headers)).status, 401);
  assert.equal((await ask({ Authorization: 'Bearer ' + key }, undefined, 'POST')).status, 405);
  assert.equal(calls.length, before);
});

test('publicar una habitación en la web exige sesión y mismo origen', async () => {
  const body = { mode: 'real', visible: false, id: 99, otro: 1 };
  const saved = await call('/api/rooms/7/web', { method: 'PATCH', body, headers: { Cookie: COOKIE, Origin: ORIGIN } });
  assert.match(saved.calls[0].address, /\/rpc\/terranova_room_web$/);
  assert.deepEqual([saved.calls[0].p_op, saved.calls[0].p_data], ['save', { mode: 'real', visible: false, id: 7 }]);
  assert.equal((await call('/api/rooms/7/web', { method: 'PATCH', body, headers: { Origin: ORIGIN } })).status, 401);
  assert.equal((await call('/api/rooms/7/web', { method: 'PATCH', body, headers: { Cookie: COOKIE } })).status, 403);
});

test('proponer reserva usa la clave del bot; verlas exige sesión', async () => {
  const proposed = await call('/api/bot', { body: { op: 'propose', id: 4, guests: 2 }, headers: asBot() });
  assert.match(proposed.calls[0].address, /\/rpc\/terranova_proposals$/);
  assert.deepEqual([proposed.calls[0].p_op, proposed.calls[0].p_token, proposed.calls[0].p_data], ['propose', null, { id: 4, guests: 2 }]);
  assert.equal((await call('/api/bot', { body: { op: 'propose' } })).status, 401);
  assert.equal((await call('/api/bot', { body: { op: 'list' }, headers: asBot() })).status, 400);
  assert.equal((await call('/api/bot-proposals', { method: 'GET', headers: asBot() })).status, 401);
  const listed = await call('/api/bot-proposals', { method: 'GET', headers: { Cookie: COOKIE } });
  assert.equal(listed.calls[0].p_op, 'list');
  assert.match(listed.calls[0].p_token, /^[a-f0-9]{64}$/);
});
