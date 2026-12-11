'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createLiveAssistant } = require('../src/bot/live-assistant');
const { createFactsReader } = require('../src/bot/facts');

const reply = (status, data) => async () => ({ ok: status === 200, status, json: async () => data });

function fileWith(data) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tnv-')), 'hotel.json');
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

test('lee la pantalla del asistente solo con GET y descarta campos desconocidos', async () => {
  const calls = [];
  const live = createLiveAssistant({
    baseUrl: 'https://hotel.example/',
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method });
      return { ok: true, status: 200, json: async () => ({ version: 3, settings: { checkIn: ' 2:00 p. m. ', secret: 'x', services: ['Wi-Fi', 7], policies: { pets: 'No se admiten.', extra: 'x' } } }) };
    },
  });
  const data = await live();
  assert.deepEqual(calls, [{ url: 'https://hotel.example/api/public/assistant', method: 'GET' }]);
  assert.equal(data.checkIn, '2:00 p. m.');
  assert.equal(data.secret, undefined);
  assert.deepEqual(data.services, ['Wi-Fi']);
  assert.deepEqual(Object.keys(data.policies), ['reservation', 'cancellation', 'children', 'pets', 'smoking']);
});

test('sin datos guardados en el panel (versión 0 o 404) rige el archivo', async () => {
  assert.equal(await createLiveAssistant({ baseUrl: 'https://h.example', fetchImpl: reply(200, { version: 0, settings: null }) })(), null);
  assert.equal(await createLiveAssistant({ baseUrl: 'https://h.example', fetchImpl: reply(404, {}) })(), null);
  const file = fileWith({ checkIn: '2:00 p. m.', receptionPhone: '312 403 6909' });
  const facts = await createFactsReader({ file, liveAssistant: createLiveAssistant({ baseUrl: 'https://h.example', fetchImpl: reply(404, {}) }) })();
  assert.equal(facts.checkIn, '2:00 p. m.');
});

test('el panel manda sobre el archivo, y un campo vaciado en el panel no revive el del archivo', async () => {
  const file = fileWith({ checkIn: '2:00 p. m.', checkOut: '11:00 a. m.', receptionPhone: '312 403 6909' });
  const settings = { checkIn: '3:00 p. m.', checkOut: '', receptionPhone: '312 403 6909', policies: { pets: 'No se admiten mascotas.' } };
  const facts = await createFactsReader({ file, liveAssistant: createLiveAssistant({ baseUrl: 'https://h.example', fetchImpl: reply(200, { version: 1, settings }) }) })();
  assert.equal(facts.checkIn, '3:00 p. m.');
  assert.equal(facts.checkOut, undefined);
  assert.equal(facts.policies.pets, 'No se admiten mascotas.');
});

test('si el panel falla, se conserva la última lectura buena', async () => {
  const file = fileWith({ checkIn: '2:00 p. m.' });
  let clock = 0;
  let healthy = true;
  const live = createLiveAssistant({
    baseUrl: 'https://h.example',
    fetchImpl: async () => (healthy ? { ok: true, status: 200, json: async () => ({ version: 2, settings: { checkIn: '4:00 p. m.' } }) } : { ok: false, status: 503, json: async () => ({}) }),
  });
  const reader = createFactsReader({ file, liveAssistant: live, now: () => clock });
  assert.equal((await reader()).checkIn, '4:00 p. m.');
  healthy = false;
  clock += 6 * 60_000;
  await reader();
  await new Promise((resolve) => setImmediate(resolve));
  clock += 6 * 60_000;
  assert.equal((await reader()).checkIn, '4:00 p. m.');
});
