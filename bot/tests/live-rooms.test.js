'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createLiveRooms, hotelDate } = require('../src/bot/live-rooms');
const { createFactsReader } = require('../src/bot/facts');
const { createPipeline } = require('../src/bot/pipeline');
const { createMemoryStore } = require('../src/store');

// Respuesta como la del sitio real: categoría con varias habitaciones, servicios en algunas.
function fakeSite({ example = false, status = 200, maxGuests = 2, calls = [] } = {}) {
  return async (url, options) => {
    calls.push({ url, method: options.method });
    if (status !== 200) return { ok: false, status, json: async () => ({}) };
    const guests = Number(new URL(url).searchParams.get('guests'));
    const fits = guests <= maxGuests;
    return {
      ok: true, status: 200,
      json: async () => ({
        example,
        categories: fits ? [{ category: 'Habitacion Sencilla', available: 3, nightlyRateFrom: 80000 }] : [],
        options: fits ? [
          { category: 'Habitacion Sencilla', amenities: [], available: 1, nightlyRateFrom: 80000 },
          { category: 'Habitacion Sencilla', amenities: ['fan', 'air_conditioning'], available: 2, nightlyRateFrom: 80000 },
        ] : [],
      }),
    };
  };
}

test('lee categoría, capacidad, tarifa y servicios solo con GET, sin exponer cupos', async () => {
  const calls = [];
  const live = createLiveRooms({ baseUrl: 'https://hotel.example/', fetchImpl: fakeSite({ calls }), now: () => Date.parse('2026-12-11T03:00:00Z') });
  const rooms = await live();
  assert.deepEqual(rooms, [{ name: 'Habitacion Sencilla', capacity: 2, pricePerNightCOP: 80000, priceFrom: true, options: 'según la habitación: Ventilador, Aire acondicionado' }]);
  assert.ok(calls.every((c) => c.method === 'GET'));
  // 10 dic. 22:00 en Bogotá: consulta la noche del 11 al 12; se detiene en 3 personas.
  assert.match(calls[0].url, /^https:\/\/hotel\.example\/api\/public\/availability\?checkIn=2026-12-11&checkOut=2026-12-12&guests=1$/);
  assert.equal(calls.length, 3);
});

test('nunca presenta datos de ejemplo como reales', async () => {
  const live = createLiveRooms({ baseUrl: 'https://hotel.example', fetchImpl: fakeSite({ example: true }) });
  await assert.rejects(live(), { code: 'EXAMPLE_MODE' });
});

test('si el sitio falla, el bot conserva la última tarifa buena y si nunca la tuvo no inventa', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tnv-')), 'hotel.json');
  fs.writeFileSync(file, JSON.stringify({ name: 'Hotel Terranova', receptionPhone: '312 403 6909', checkIn: '2:00 p. m.' }));
  let clock = 0;
  let healthy = true;
  const site = fakeSite();
  const liveRooms = createLiveRooms({ baseUrl: 'https://hotel.example', fetchImpl: (u, o) => (healthy ? site(u, o) : Promise.reject(new Error('caído'))) });

  const neverOk = createFactsReader({ file, liveRooms: async () => { throw new Error('caído'); }, now: () => clock });
  assert.equal((await neverOk()).rooms, undefined);
  const getReply = createPipeline({ store: createMemoryStore(), interpret: async () => null, getFacts: neverOk });
  const reply = await getReply({ id: 'a', key: 'k', jid: '573001112233@s.whatsapp.net', phone: '573001112233', name: 'Ana', text: 'precio de las habitaciones' });
  assert.match(reply, /312 403 6909/);
  assert.doesNotMatch(reply, /\$\d/);

  const reader = createFactsReader({ file, liveRooms, now: () => clock });
  assert.equal((await reader()).rooms[0].pricePerNightCOP, 80000);
  healthy = false;
  clock += 6 * 60_000;
  assert.equal((await reader()).rooms[0].pricePerNightCOP, 80000);
});

test('la respuesta fija dice "desde" con la tarifa del sistema', async () => {
  const facts = { name: 'Hotel Terranova', rooms: [{ name: 'Habitacion Sencilla', capacity: 2, pricePerNightCOP: 80000, priceFrom: true }] };
  const getReply = createPipeline({ store: createMemoryStore(), interpret: async () => null, getFacts: async () => facts });
  const reply = await getReply({ id: 'b', key: 'k', jid: '573001112233@s.whatsapp.net', phone: '573001112233', name: 'Ana', text: 'precio de las habitaciones' });
  assert.match(reply, /Habitacion Sencilla \(hasta 2 personas\): desde \$80\.000 por noche/);
});

test('fecha del hotel en Bogotá', () => {
  assert.equal(hotelDate('America/Bogota', Date.parse('2026-12-31T04:30:00Z'), 1), '2026-12-31');
  assert.equal(hotelDate('America/Bogota', Date.parse('2026-12-31T05:30:00Z'), 1), '2027-01-01');
});
