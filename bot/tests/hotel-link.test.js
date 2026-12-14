'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { createHotelLink, linkStatus } = require('../src/hotel-link');
const { createPipeline } = require('../src/bot/pipeline');
const { createMemoryStore } = require('../src/store');

const TOKEN = 'clave-ficticia-'.padEnd(40, 'x');

/** Panel simulado: guarda cada llamada y responde con lo que diga `answer(op, data)`. */
function fakePanel(answer = () => ({})) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, method: options.method, auth: options.headers.authorization, ...body });
    const out = await answer(body.op, body);
    if (out instanceof Error) return { ok: false, status: out.status || 503, json: async () => ({ error: out.message }) };
    return { ok: true, status: 200, json: async () => out };
  };
  return { calls, fetchImpl };
}

function fakeBot(overrides = {}) {
  const log = [];
  return {
    log,
    status: () => ({ status: 'connected', botPhone: '573001112233', qr: null, lastError: null }),
    isConnected: () => true,
    send: async (to, text) => { log.push(['send', to, text]); },
    restart: async () => { log.push(['restart']); },
    logout: async () => { log.push(['logout']); },
    ...overrides,
  };
}
const quiet = { log() {}, warn() {} };

test('sin token o sin sitio el enlace queda apagado', () => {
  assert.equal(createHotelLink({ baseUrl: 'https://h.example', token: '' }), null);
  assert.equal(createHotelLink({ baseUrl: '', token: TOKEN }), null);
});

test('estado y QR se traducen al panel', () => {
  assert.deepEqual(linkStatus({ status: 'qr_ready', qr: '2@abc' }), { status: 'qr', qr: '2@abc' });
  assert.deepEqual(linkStatus({ status: 'connected' }), { status: 'connected' });
  assert.deepEqual(linkStatus({ status: 'connecting' }), { status: 'starting' });
  assert.equal(linkStatus({ status: 'disconnected', lastError: 'otra conexión (440)' }).status, 'stopped');
  assert.deepEqual(linkStatus({ status: 'disconnected' }), { status: 'disconnected' });
});

test('el latido usa la clave, envía las respuestas de Recepción una sola vez y las confirma', async () => {
  let outbox = [{ messageId: 7, chatKey: '573009998877@s.whatsapp.net', body: 'Hola, le habla Recepción.' }];
  const panel = fakePanel((op, data) => {
    if (op !== 'sync') return {};
    for (const ack of data.acks) if (ack.ok) outbox = outbox.filter((m) => m.messageId !== ack.messageId);
    return { command: null, outbox };
  });
  const bot = fakeBot();
  const link = createHotelLink({ baseUrl: 'https://h.example/', token: TOKEN, fetchImpl: panel.fetchImpl, log: quiet });
  link.start(bot);
  link.stop();
  await link.syncOnce();
  await link.syncOnce();
  await link.syncOnce();
  assert.equal(panel.calls[0].url, 'https://h.example/api/bot');
  assert.equal(panel.calls[0].auth, 'Bearer ' + TOKEN);
  assert.deepEqual([panel.calls[0].status, panel.calls[0].phone], ['connected', '573001112233']);
  assert.deepEqual(bot.log, [['send', '573009998877@s.whatsapp.net', 'Hola, le habla Recepción.']]);
  assert.deepEqual(panel.calls[1].acks, [{ messageId: 7, ok: true }]);
  assert.deepEqual(panel.calls[2].acks, []);
});

test('si el número no tiene WhatsApp, no envía y lo marca como fallido', async () => {
  const panel = fakePanel(() => ({ command: null, outbox: [{ messageId: 5, chatKey: '573009998877@s.whatsapp.net', body: 'Bienvenida' }] }));
  const bot = fakeBot({ hasWhatsApp: async () => false });
  const link = createHotelLink({ baseUrl: 'https://h.example', token: TOKEN, fetchImpl: panel.fetchImpl, log: quiet });
  link.start(bot);
  link.stop();
  await link.syncOnce();
  await link.syncOnce();
  assert.deepEqual(bot.log, []);
  assert.deepEqual(panel.calls[1].acks, [{ messageId: 5, ok: false }]);
});

test('si se pierde la confirmación, no reenvía el mismo mensaje', async () => {
  const outbox = [{ messageId: 9, chatKey: '573009998877@s.whatsapp.net', body: 'Hola' }];
  let fail = true;
  const panel = fakePanel((op) => {
    if (fail && panel.calls.length === 2) { fail = false; return Object.assign(new Error('caído'), { status: 503 }); }
    return { command: null, outbox };
  });
  const bot = fakeBot();
  const link = createHotelLink({ baseUrl: 'https://h.example', token: TOKEN, fetchImpl: panel.fetchImpl, log: quiet });
  link.start(bot);
  link.stop();
  await link.syncOnce();
  await assert.rejects(link.syncOnce());
  await link.syncOnce();
  assert.equal(bot.log.filter(([kind]) => kind === 'send').length, 1);
  assert.deepEqual(panel.calls.at(-1).acks, [{ messageId: 9, ok: true }]);
});

test('sin conexión a WhatsApp no envía ni confirma: el mensaje sigue en cola', async () => {
  const panel = fakePanel(() => ({ command: null, outbox: [{ messageId: 3, chatKey: '573009998877@s.whatsapp.net', body: 'Hola' }] }));
  const bot = fakeBot({ isConnected: () => false, status: () => ({ status: 'qr_ready', qr: '2@qr' }) });
  const link = createHotelLink({ baseUrl: 'https://h.example', token: TOKEN, fetchImpl: panel.fetchImpl, log: quiet });
  link.start(bot);
  link.stop();
  await link.syncOnce();
  await link.syncOnce();
  assert.deepEqual(bot.log, []);
  assert.deepEqual(panel.calls[1].acks, []);
  assert.deepEqual([panel.calls[0].status, panel.calls[0].qr], ['qr', '2@qr']);
});

test('cambio de número: ejecuta la orden una vez, informa sesión cerrada y la confirma', async () => {
  let command = { id: 'orden-1', action: 'logout' };
  const panel = fakePanel((op, data) => {
    if (data.commandDone === command?.id) command = null;
    return { command, outbox: [] };
  });
  const bot = fakeBot();
  const link = createHotelLink({ baseUrl: 'https://h.example', token: TOKEN, fetchImpl: panel.fetchImpl, log: quiet });
  link.start(bot);
  link.stop();
  await link.syncOnce();
  await link.syncOnce();
  await link.syncOnce();
  assert.deepEqual(bot.log, [['logout']]);
  assert.deepEqual([panel.calls[1].status, panel.calls[1].commandDone], ['logged_out', 'orden-1']);
  assert.equal(panel.calls[2].status, 'connected');
  assert.equal(panel.calls[2].commandDone, undefined);
});

test('registra el mensaje del huésped acotado y autoriza la respuesta con la misma clave al reintentar', async () => {
  let failures = 1;
  const panel = fakePanel((op) => {
    if (op === 'inbound') return { id: 4, status: 'bot', revision: 2, duplicate: false };
    if (op === 'reply' && failures-- > 0) return Object.assign(new Error('caído'), { status: 503 });
    return { send: true, messageId: 11 };
  });
  const link = createHotelLink({ baseUrl: 'https://h.example', token: TOKEN, fetchImpl: panel.fetchImpl, log: quiet });
  const conv = await link.inbound({ chatKey: '573009998877@s.whatsapp.net', phone: 'no-es-numero', name: 'Ana', text: '', externalId: 'wa-1' });
  assert.equal(conv.status, 'bot');
  assert.equal(panel.calls[0].phone, '');
  assert.match(panel.calls[0].text, /sin texto/);
  assert.deepEqual(await link.authorize({ id: 4, revision: 2, body: 'Hola' }), { send: true, messageId: 11 });
  const replies = panel.calls.filter((c) => c.op === 'reply');
  assert.equal(replies.length, 2);
  assert.equal(replies[0].requestId, replies[1].requestId);
});

test('el bot pide a Recepción al registrar una reserva o si el huésped pide una persona', async () => {
  const facts = { name: 'Hotel Terranova', receptionPhone: '312 403 6909' };
  const getReply = createPipeline({
    store: createMemoryStore(), interpret: async () => null, getFacts: async () => facts,
  });
  const ctx = (text, extra = {}) => ({ id: 'm' + Math.random(), key: 'k1', jid: '573009998877@s.whatsapp.net', phone: '573009998877', name: 'Ana', text, conversationId: 5, ...extra });
  const ask = async (text) => { const c = ctx(text); const reply = await getReply(c); return { reply, handoff: c.handoff === true }; };
  const person = await ask('quiero hablar con un asesor');
  assert.match(person.reply, /le aviso a un compañero de recepción/);
  assert.equal(person.handoff, true);
  assert.doesNotMatch((await ask('necesito una habitación para una persona')).reply, /compañero/);
  assert.equal((await ask('quiero reservar del 20 al 22 de diciembre para 2 personas')).handoff, true);
  // Sin panel enlazado, remite al teléfono de recepción.
  const alone = createPipeline({ store: createMemoryStore(), interpret: async () => null, getFacts: async () => facts });
  assert.match(await alone(ctx('quiero hablar con un humano', { conversationId: undefined })), /312 403 6909/);
});
