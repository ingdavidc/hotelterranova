'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { createPipeline } = require('../src/bot/pipeline');
const { createMemoryStore } = require('../src/store');

const FACTS = { name: 'Hotel Terranova', receptionPhone: '312 403 6909', checkOut: '11:00 a. m.', services: ['Wi-Fi gratis'] };
const STAYING = {
  name: 'ana ficticia', previousStays: 1,
  stay: { room: 'F-7', category: 'Ficticia doble', checkIn: '2026-12-20', checkOut: '2026-12-22', wifiNetwork: 'Terranova_Guest', wifiPin: '482913' },
};

function setup() {
  const seen = [];
  const getReply = createPipeline({
    store: createMemoryStore(), getFacts: async () => FACTS,
    interpret: async (input) => { seen.push(JSON.stringify(input)); return null; },
  });
  let n = 0;
  const ask = (text, guest, key = 'k1') => getReply({ id: 'm' + n++, key, jid: '573005551234@s.whatsapp.net', phone: '573005551234', name: 'Ana', text, guest });
  return { ask, seen };
}

test('alojado: recibe la clave Wi-Fi y su estadía, sin pasar por la IA', async () => {
  const { ask, seen } = setup();
  assert.equal(await ask('¿cuál es la clave del wifi?', STAYING), 'Ana, la red Wi-Fi es *Terranova_Guest* y tu clave es *482913*.');
  assert.match(await ask('¿hasta cuándo es mi reserva?', STAYING), /habitación \*F-7\* \(Ficticia doble\)\. Tu salida está prevista para el martes, 22 de diciembre hasta las 11:00 a\. m\.$/);
  assert.equal(seen.length, 0, 'ningún dato personal llega a la IA');
});

test('saluda por el nombre en el primer mensaje y no envía el nombre a la IA', async () => {
  const { ask, seen } = setup();
  assert.match(await ask('hola', STAYING), /^¡Hola, Ana!/);
  const reply = await ask('¿tienen parqueadero?', STAYING);
  assert.doesNotMatch(reply, /Ana/, 'solo saluda por el nombre la primera vez');
  assert.ok(seen.every((input) => !/ana ficticia|482913|F-7/i.test(input)));
});

test('quien ya se hospedó y no está alojado: saludo de bienvenida de nuevo, sin Wi-Fi', async () => {
  const { ask } = setup();
  const returning = { name: 'Luis Ficticio', previousStays: 2, stay: null };
  assert.match(await ask('buenas tardes', returning), /^¡Hola, Luis! Qué gusto tenerte de nuevo\./);
  assert.doesNotMatch(await ask('¿cuál es la clave del wifi?', returning), /clave es/);
});

test('un número desconocido recibe la atención general', async () => {
  const { ask } = setup();
  assert.doesNotMatch(await ask('¿cuál es la clave del wifi?', null), /clave es|482913/);
  assert.match(await ask('hola', null, 'k2'), /^¡Hola! Bienvenido/);
});
