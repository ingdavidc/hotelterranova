'use strict';
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');

const { config, validateConfig } = require('./config');
const { createStore } = require('./store');
const { createFactsReader } = require('./bot/facts');
const { createLiveRooms, createStayQuote, hotelDate } = require('./bot/live-rooms');
const { createLiveAssistant } = require('./bot/live-assistant');
const { createInterpreter } = require('./bot/ai');
const { createBookingDesk } = require('./bot/booking');
const { createShortStay } = require('./bot/short-stay');
const { createAbuseGuard } = require('./bot/abuse');
const { createPipeline } = require('./bot/pipeline');
const { createOutbox } = require('./outbox');
const { createWhatsAppBot } = require('./whatsapp/bot');
const { createHotelLink } = require('./hotel-link');
const { createAdminRouter } = require('./routes/admin');

validateConfig();

const store = createStore(config);
const abuse = createAbuseGuard({ store });
const liveRooms = createLiveRooms({ baseUrl: config.hotelSiteUrl, timeZone: config.timeZone });
const liveAssistant = createLiveAssistant({ baseUrl: config.hotelSiteUrl });
const getFacts = createFactsReader({ store, file: config.factsFile, liveRooms, liveAssistant });
const interpret = createInterpreter({ apiKey: config.gemini.apiKey, model: config.gemini.model });

let outbox = null;
const notifyStaff = config.staffPhone ? (text) => outbox.enqueue({ target: config.staffPhone, message: text }) : null;
const link = createHotelLink({ baseUrl: config.hotelSiteUrl, token: config.hotelBotToken });
if (!link) console.warn('[Config] Sin HOTEL_BOT_TOKEN: las conversaciones no llegan a la Bandeja del panel del hotel.');
const quote = createStayQuote({ baseUrl: config.hotelSiteUrl });
const bookingDesk = link && quote ? createBookingDesk({ quote, propose: link.propose, timeZone: config.timeZone }) : null;
const shortStay = link ? createShortStay({
  fetchPrices: link.prices, quote,
  dates: () => ({ today: hotelDate(config.timeZone, Date.now(), 0), tomorrow: hotelDate(config.timeZone, Date.now(), 1) }),
}) : null;
const getReply = createPipeline({ store, interpret, getFacts, notifyStaff, bookingDesk, shortStay });

const bot = createWhatsAppBot({ config, store, abuse, getReply, link, onConnected: () => outbox.start() });
outbox = createOutbox({
  store, send: bot.send, canSend: bot.isConnected,
  isPaused: (target, pauseKey) => abuse.isPaused(pauseKey || bot.keyForTarget(target)),
});

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.use(helmet({ contentSecurityPolicy: { directives: { 'img-src': ["'self'", 'data:'] } } }));
app.get('/health', (req, res) => res.json({ ok: true, whatsapp: bot.status().status }));
app.use('/admin', express.static(path.join(__dirname, '..', 'public')));
app.use('/api', createAdminRouter({ adminToken: config.adminToken, bot, outbox, abuse, store }));

const server = app.listen(config.port, async () => {
  console.log(`[Servidor] Escuchando en el puerto ${config.port}. Panel: /admin`);
  await abuse.restore();
  bot.start();
  if (link) link.start(bot);
});

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`[Servidor] ${signal}: guardando la sesión de WhatsApp y cerrando.`);
  outbox.stop();
  if (link) link.stop();
  await bot.shutdown().catch(() => {});
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
