'use strict';
/** Reserva asistida: cotiza, pide el nombre y propone. Nunca confirma ni inventa cupo o precio. */
const test = require('node:test');
const assert = require('node:assert/strict');

const { createPipeline } = require('../src/bot/pipeline');
const { createBookingDesk, mergeBooking, buildOffers, parseName, acceptsAlone } = require('../src/bot/booking');
const { createMemoryStore } = require('../src/store');

const NOW = Date.parse('2026-12-12T15:00:00Z');
const FACTS = { name: 'Hotel Terranova', receptionPhone: '3001234567', rooms: [{ name: 'Sencilla', pricePerNightCOP: 80000 }] };
const OPTIONS = [
  { category: 'Habitacion Sencilla', amenities: [], nightlyRate: 80000, extraPrices: {} },
  { category: 'Habitacion Sencilla', amenities: ['fan', 'air_conditioning'], nightlyRate: 80000, extraPrices: {} },
  { category: 'Habitacion Sencilla', amenities: ['fan', 'air_conditioning', 'jacuzzi'], nightlyRate: 80000, extraPrices: { jacuzzi: 50000, breakfast: 12000, air_conditioning: 20000 } },
];
const heard = (extra = {}) => ({ checkIn: '', checkOut: '', guests: 0, category: '', services: [], accepts: false, ...extra });
const STAY = { checkIn: '2026-12-20', checkOut: '2026-12-22', guests: 2 };

function setup({ options = OPTIONS, propose = async () => ({ ok: true }), quote, ai = {} } = {}) {
  const proposed = [];
  const inputs = [];
  const store = createMemoryStore();
  const desk = createBookingDesk({
    now: () => NOW,
    quote: quote || (async () => ({ rateOptions: typeof options === 'function' ? options() : options })),
    propose: async (data) => { proposed.push(data); return propose(data); },
  });
  const getReply = createPipeline({
    store, getFacts: async () => FACTS, bookingDesk: desk,
    interpret: async (input) => { inputs.push(input); return ai[input.message] || null; },
  });
  let n = 0;
  const ask = async (text, extra = {}) => {
    const ctx = { id: 'm' + n++, key: 'k', jid: 'j', phone: '573001112233', text, conversationId: 5, ...extra };
    return { reply: await getReply(ctx), handoff: ctx.handoff === true };
  };
  return { ask, proposed, inputs, store };
}
const reservation = (booking, reply = '') => ({ topic: 'reservation', reply, evidence: '', booking: heard(booking) });

test('conversación completa: cotiza, acepta, da el nombre y queda propuesta', async () => {
  const { ask, proposed, inputs, store } = setup({ ai: {
    'busco habitación para 2': reservation({ guests: 2 }, 'Con mucho gusto, ¿para qué fecha la buscas?'),
    'del 20 al 22': reservation({ checkIn: STAY.checkIn, checkOut: STAY.checkOut }),
  } });
  assert.equal((await ask('busco habitación para 2')).reply, 'Con mucho gusto, ¿para qué fecha la buscas?');
  const offer = await ask('del 20 al 22');
  assert.equal(offer.reply, 'Sí, del domingo 20 de diciembre al martes 22 de diciembre tengo la habitacion Sencilla con ventilador y '
    + 'aire acondicionado para 2 personas, en $160.000 por las 2 noches. ¿Te ayudo a apartarla?');
  assert.match((await ask('sí, por favor')).reply, /A nombre de quién/);
  const done = await ask('a nombre de ana ruiz');
  assert.match(done.reply, /^Listo, Ana, .*Falta que recepción la autorice/);
  assert.equal(done.handoff, false, 'el bot sigue atendiendo mientras Recepción autoriza');
  assert.equal(proposed.length, 1);
  const { requestId, ...data } = proposed[0];
  assert.match(requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(data, { id: 5, ...STAY, guestName: 'Ana Ruiz', category: 'Habitacion Sencilla', amenities: ['fan', 'air_conditioning'],
    extras: [], expectedNightlyRate: 80000, expectedExtraPrices: {}, expectedExtrasTotal: 0 });
  assert.equal(inputs.length, 2, 'el sí y el nombre no pasan por la IA');
  assert.equal(inputs[1].today, '2026-12-12');
  assert.deepEqual(inputs[1].booking, { guests: 2 });
  await ask('gracias');
  assert.ok(!JSON.stringify(inputs).includes('uiz') && !JSON.stringify(inputs).includes('Ana'), 'el nombre no llega a la IA');
  assert.equal((await store.recent('cases')).length, 0);
});

test('huésped conocido: no vuelve a pedir el nombre', async () => {
  const { ask, proposed } = setup({ ai: { 'del 20 al 22 para 2': reservation(STAY) } });
  const guest = { name: 'Luis Ficticio', previousStays: 1, stay: null };
  assert.match((await ask('del 20 al 22 para 2', { guest })).reply, /^¡Hola, Luis! Qué gusto tenerte de nuevo\. Sí, del domingo/);
  assert.match((await ask('dale', { guest })).reply, /^Listo, Luis/);
  assert.equal(proposed[0].guestName, 'Luis Ficticio');
});

test('los servicios pedidos filtran la habitación y suman su recargo', () => {
  const [offer] = buildOffers({ rateOptions: OPTIONS }, { ...STAY, services: ['breakfast', 'jacuzzi'] });
  assert.equal(offer.extrasTotal, 50000 * 2 + 12000 * 2 * 2);
  assert.equal(offer.total, 160000 + offer.extrasTotal);
  assert.deepEqual(offer.extraPrices, { breakfast: 12000, jacuzzi: 50000 });
  assert.deepEqual(buildOffers({ rateOptions: OPTIONS }, { ...STAY, services: ['air_conditioning'] })[0].extras, [], 'elige la que lo incluye sin recargo');
});

test('sin cupo, o sin el servicio pedido, lo dice sin inventar', async () => {
  const ai = { a: reservation({ ...STAY, services: ['jacuzzi'] }) };
  assert.match((await setup({ options: [], ai }).ask('a')).reply, /no me queda habitación para 2 personas\. ¿Te sirve otra fecha\?/);
  assert.match((await setup({ options: OPTIONS.slice(0, 2), ai }).ask('a')).reply, /^Con jacuzzi no me queda para esas fechas\. Pero del domingo/);
});

test('entre varias categorías se elige una; preguntar no es aceptar', async () => {
  const options = [...OPTIONS.slice(1, 2), { category: 'Doble', amenities: [], nightlyRate: 120000, extraPrices: {} }];
  const { ask, proposed } = setup({ options, ai: {
    a: reservation(STAY),
    'la doble': { topic: 'reservation', reply: '', evidence: '', booking: heard({ category: 'Doble', accepts: true }) },
    '¿y es silenciosa?': { topic: 'reservation', reply: 'Es tranquila, ¿cuál prefieres?', evidence: '', booking: heard() },
  } });
  assert.match((await ask('a')).reply, /\$160\.000, o la habitación Doble en \$240\.000, por las 2 noches\. ¿Cuál te gusta más\?$/);
  assert.equal((await ask('¿y es silenciosa?')).reply, 'Es tranquila, ¿cuál prefieres?');
  assert.match((await ask('la doble')).reply, /A nombre de quién/);
  await ask('Ana Ruiz');
  assert.equal(proposed[0].category, 'Doble');
});

test('si el precio cambió vuelve a ofrecer; si el panel falla pasa a Recepción sin perder los datos', async () => {
  let rate = 80000;
  const conflict = setup({
    options: () => [{ ...OPTIONS[0], nightlyRate: rate }], ai: { a: reservation(STAY) },
    propose: async () => { rate = 90000; throw Object.assign(new Error(), { code: 'HTTP_409' }); },
  });
  await conflict.ask('a');
  await conflict.ask('si');
  assert.match((await conflict.ask('Ana Ruiz')).reply, /^Uy, eso acaba de cambiar\. .*\$180\.000/);

  const down = setup({ ai: { a: reservation(STAY) }, propose: async () => { throw Object.assign(new Error(), { code: 'HTTP_503' }); } });
  await down.ask('a');
  await down.ask('si');
  const out = await down.ask('Ana Ruiz');
  assert.equal(out.handoff, true);
  assert.match(out.reply, /reviso la habitación.*TNV-/);
  assert.match((await down.store.recent('cases'))[0].message, /Ana Ruiz/);

  const blind = setup({ ai: { a: reservation(STAY) }, quote: async () => { throw Object.assign(new Error(), { code: 'EXAMPLE_MODE' }); } });
  assert.equal((await blind.ask('a')).handoff, true);
});

test('fechas, nombres y afirmaciones dudosas se descartan', () => {
  const today = '2026-12-12';
  assert.deepEqual(mergeBooking(null, heard({ checkIn: '2026-12-01', checkOut: '2026-02-31', guests: 99 }), today), {});
  assert.deepEqual(mergeBooking(STAY, heard({ checkIn: '2026-12-25' }), today), { checkIn: '2026-12-25', guests: 2 });
  assert.deepEqual(mergeBooking(STAY, heard({ guests: 3 }), today), { ...STAY, guests: 3 });
  assert.equal(parseName('a nombre de maría josé peña, gracias'), 'María José Peña');
  for (const text of ['mejor no', '¿cuánto vale?', '3001234567', 'no gracias', 'x']) assert.equal(parseName(text), null, text);
  for (const text of ['si', 'Sí, por favor'.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), 'dale', 'claro que si']) assert.ok(acceptsAlone(text), text);
  for (const text of ['si pero con jacuzzi', 'si tienen parqueadero', 'no']) assert.ok(!acceptsAlone(text), text);
});

test('sin panel enlazado o sin teléfono sigue el registro de siempre', async () => {
  const { ask, proposed, store } = setup();
  await ask('quiero reservar del 20 al 22 de diciembre para 2 personas', { phone: '' });
  assert.equal(proposed.length, 0);
  assert.equal((await store.recent('cases')).length, 1);
});

test('la tarifa cubre a una persona y el acompañante se suma por noche', () => {
  const options = [{ category: 'Sencilla', amenities: ['fan'], nightlyRate: 80000, extraPrices: { companion: 15000, breakfast: 12000 } }];
  const [two] = buildOffers({ rateOptions: options }, { ...STAY, guests: 2 });
  assert.equal(two.total, 160000 + 15000 * 2);
  assert.deepEqual([two.extras, two.extraPrices, two.extrasTotal], [[], { companion: 15000 }, 30000]);
  const [one] = buildOffers({ rateOptions: options }, { ...STAY, guests: 1 });
  assert.deepEqual([one.total, one.extraPrices], [160000, {}]);
});
