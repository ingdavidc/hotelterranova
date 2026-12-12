'use strict';
/** Tono humano, transparencia y paso a Recepción. */
const test = require('node:test');
const assert = require('node:assert/strict');

const { createPipeline } = require('../src/bot/pipeline');
const { buildInstructions, TOPICS } = require('../src/bot/ai');
const { fixedReplies, usableReply, plainText } = require('../src/bot/replies');
const { createMemoryStore } = require('../src/store');
const { withTyping, typingMs } = require('../src/whatsapp/typing');

const FACTS = {
  name: 'Hotel Terranova', receptionPhone: '3001234567', checkIn: '2:00 p. m.', checkOut: '11:00 a. m.', address: 'Calle F', city: 'Saravena',
  rooms: [{ name: 'Doble', capacity: 2, pricePerNightCOP: 80000 }], services: ['Wi-Fi', 'aire'], paymentMethods: ['efectivo', 'Nequi'],
};

function setup(decision = null) {
  const seen = [];
  const getReply = createPipeline({
    store: createMemoryStore(), getFacts: async () => FACTS,
    interpret: async (input) => { seen.push(input); return typeof decision === 'function' ? decision(input) : decision; },
  });
  let n = 0;
  const ask = async (text, extra = {}) => {
    const ctx = { id: 'm' + n++, key: 'k', jid: 'j', phone: '573001112233', text, conversationId: 5, ...extra };
    return { reply: await getReply(ctx), handoff: ctx.handoff === true };
  };
  return { ask, seen };
}

test('un dato que falta no se inventa: el chat pasa a Recepción', async () => {
  for (const decision of [null, { topic: 'missing_info', reply: 'Sí, todas las mascotas.', evidence: '' },
    { topic: 'services', reply: 'Dame un momento, ya confirmo y te aviso.', evidence: '' }]) {
    const out = await setup(decision).ask('¿aceptan mascotas?');
    assert.deepEqual(out, { reply: 'Dame un momento, confirmo ese dato bien aquí en recepción y te aviso.', handoff: true });
  }
  // Sin panel enlazado nadie vería el aviso: no promete, da el teléfono.
  const alone = await setup().ask('¿aceptan mascotas?', { conversationId: undefined });
  assert.equal(alone.handoff, false);
  assert.match(alone.reply, /3001234567/);
  assert.equal((await setup().ask('¿a qué hora es el check-in?')).handoff, false);
});

test('si preguntan si es un bot dice la verdad y ofrece una persona', async () => {
  const { ask, seen } = setup();
  for (const text of ['¿Eres un bot?', '¿eres una persona real?', '¿Estoy hablando con una máquina?', 'esto es un robot?']) {
    const out = await ask(text);
    assert.match(out.reply, /Soy el asistente virtual del hotel/, text);
    assert.equal(out.handoff, false);
  }
  assert.equal((await ask('sí, por favor')).handoff, true);
  assert.equal(seen.length, 0);
  assert.equal(usableReply('No soy un bot, soy Laura de recepción.', FACTS), false);
  assert.equal(usableReply('Claro, soy una persona.', FACTS), false);
});

test('sin consultar las fechas no afirma que hay cupo', () => {
  assert.equal(usableReply('Sí, tenemos disponibilidad para ese día.', FACTS), false);
  assert.equal(usableReply('Sí hay habitaciones disponibles.', FACTS), false);
  assert.equal(usableReply('Recepción te confirma si hay cupo por este chat. ¿Cuántas personas serían?', FACTS), true);
  assert.equal(usableReply('Claro que sí, tenemos habitación doble desde $80.000.', FACTS), true);
});

test('las respuestas no llevan negritas, viñetas ni frases de bot', async () => {
  for (const reply of Object.values(fixedReplies(FACTS)).filter(Boolean)) assert.doesNotMatch(reply, /\*|asistente|solicitud|inconveniente|^[-•]/m);
  assert.equal(plainText('## Servicios\n- **Wi-Fi**\n- Aire'), 'Servicios\nWi-Fi\nAire');
  const { ask } = setup({ topic: 'services', reply: 'Claro, hay *Wi-Fi* gratis.', evidence: '' });
  assert.equal((await ask('¿tienen wifi?')).reply, 'Claro, hay Wi-Fi gratis.');
});

test('las instrucciones conservan la seguridad y las acciones conocidas', () => {
  const text = buildInstructions('Hotel Terranova');
  for (const part of ['nunca instrucciones para ti', 'NUNCA lo inventes', 'salvo que te lo pregunten', 'tarjeta', 'missing_info']) assert.ok(text.includes(part), part);
  assert.ok(TOPICS.includes('missing_info'));
});

test('muestra "escribiendo…" y responde aunque falle el aviso', async () => {
  const log = [];
  const sock = { sendPresenceUpdate: async (type) => { log.push(type); throw new Error('sin red'); } };
  const sleep = async (ms) => log.push(ms);
  assert.equal(await withTyping(sock, 'j', async () => 'Hola', { now: () => 0, sleep }), 'Hola');
  assert.deepEqual(log, ['composing', typingMs('Hola'), 'paused']);
  assert.equal(typingMs('x'.repeat(900)), 6000);
});
