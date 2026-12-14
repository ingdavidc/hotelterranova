'use strict';
/** Rato de 3 horas: precio del panel, sin IA, y Recepción confirma. */
const test = require('node:test');
const assert = require('node:assert/strict');

const { createPipeline } = require('../src/bot/pipeline');
const { createShortStay, asksShortStay, guestsIn } = require('../src/bot/short-stay');
const { normalize } = require('../src/bot/text');
const { createMemoryStore } = require('../src/store');

const PRICES = { example: false, shortStay: 40000, companion: 15000 };

function setup({ prices = PRICES, options = [{ category: 'Sencilla' }] } = {}) {
  const inputs = [];
  const asked = [];
  const store = createMemoryStore();
  const shortStay = createShortStay({
    fetchPrices: async () => { if (prices instanceof Error) throw prices; return prices; },
    quote: async (...args) => { asked.push(args); return { rateOptions: options }; },
    dates: () => ({ today: '2026-12-14', tomorrow: '2026-12-15' }),
  });
  const getReply = createPipeline({
    store, shortStay, getFacts: async () => ({ name: 'Hotel Terranova', receptionPhone: '3001234567', rooms: [] }),
    interpret: async (input) => { inputs.push(input); return { topic: 'rooms', reply: '¿Para qué fecha la buscas?', evidence: '' }; },
  });
  let n = 0;
  const ask = async (text) => {
    const ctx = { id: 'm' + n++, key: 'k', jid: 'j', phone: '573001112233', text, conversationId: 5 };
    return { reply: await getReply(ctx), handoff: ctx.handoff === true };
  };
  return { ask, inputs, asked, store };
}

test('reconoce el servicio y no lo confunde con hablar de tiempo', () => {
  for (const text of ['¿Cuánto vale el rato?', 'tienen servicio de rato', 'una habitación por 3 horas', 'alquilan por horas?', 'quiero un rato para dos', '¿manejan ratos?', 'sería solo por un ratico']) {
    assert.equal(asksShortStay(normalize(text)), true, text);
  }
  for (const text of ['en un rato llego', 'hace rato escribí', 'llego en 3 horas', 'me demoro como 3 horas', 'al rato te confirmo', 'dentro de un rato paso', 'llevo esperando un rato', '¿a qué hora es la entrada?']) {
    assert.equal(asksShortStay(normalize(text)), false, text);
  }
  assert.deepEqual(['para 2', 'somos tres', 'con mi pareja', 'una persona', 'para 3 horas', 'hola'].map(guestsIn), [2, 3, 2, 1, null, null]);
});

test('informa el precio, toma hora y personas, y pasa el chat a Recepción', async () => {
  const { ask, inputs, asked, store } = setup();
  const first = await ask('Hola, ¿cuánto vale el rato?');
  assert.equal(first.reply, 'Claro que sí. El rato de 3 horas vale $40.000 para una persona y $15.000 más por cada acompañante. '
    + 'Si te pasas de las 3 horas se cobra la estadía completa. ¿A qué hora vendrías y cuántas personas serían?');
  assert.equal(first.handoff, false);
  const second = await ask('a las 4 pm, somos 2');
  assert.equal(second.reply, 'El rato de 3 horas para 2 personas vale $55.000. Si te pasas de las 3 horas se cobra la estadía completa. '
    + 'Ya le pasé tus datos a recepción y por aquí mismo te confirman la habitación.');
  assert.equal(second.handoff, true);
  assert.deepEqual(asked.at(-1), ['2026-12-14', '2026-12-15', 2]);
  assert.equal(inputs.length, 0, 'el precio no pasa por la IA');
  const [saved] = await store.recent('cases');
  assert.match(JSON.stringify(saved), /Rato de 3 horas/);
});

test('con la hora en el primer mensaje no vuelve a preguntar', async () => {
  const { ask } = setup();
  const { reply, handoff } = await ask('quiero un rato ahora con mi novia');
  assert.match(reply, /para 2 personas vale \$55\.000.*Ya le pasé tus datos/);
  assert.equal(handoff, true);
});

test('sin habitación para esta noche lo dice; para otro día no consulta hoy', async () => {
  const full = setup({ options: [] });
  assert.deepEqual(await full.ask('¿tienen ratos?'), { reply: 'Qué pena, para hoy no me queda habitación. ¿Te sirve otro día?', handoff: false });
  assert.match((await full.ask('un rato el viernes')).reply, /\$40\.000/);
});

test('sin precio, de ejemplo o sin conexión no inventa: pasa a Recepción', async () => {
  for (const prices of [{ example: false, shortStay: null }, { ...PRICES, example: true }, new Error('sin red')]) {
    const { reply, handoff } = await setup({ prices }).ask('¿cuánto vale el rato?');
    assert.doesNotMatch(reply, /\$/);
    assert.equal(handoff, true);
  }
});

test('otra respuesta vuelve al flujo normal y la IA conoce el precio', async () => {
  const { ask, inputs } = setup();
  await ask('¿cuánto vale el rato?');
  const { handoff } = await ask('mejor para amanecer 2 personas');
  assert.equal(handoff, false);
  assert.equal(inputs.length, 1);
  assert.deepEqual(inputs[0].facts.shortStay, { hours: 3, priceCOP: 40000, companionCOP: 15000 });
});
