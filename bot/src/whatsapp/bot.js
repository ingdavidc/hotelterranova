'use strict';
/** Conexión a WhatsApp con Baileys: QR, reconexión, recepción de mensajes y envío. */
const fs = require('node:fs');
const path = require('node:path');
const pino = require('pino');
const QRCode = require('qrcode');
const qrcodeTerminal = require('qrcode-terminal');
const {
  default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestWaWebVersion, normalizeMessageContent, Browsers,
} = require('@whiskeysockets/baileys');

const { normalize } = require('../bot/text');
const { senderKey } = require('../bot/abuse');
const { restoreSession, clearSession, createBackupScheduler } = require('./session-backup');
const { withTyping } = require('./typing');
const { STABLE_CONNECTION_MS, resolveWaVersion, createRetryPolicy } = require('./connection');

function createWhatsAppBot({ config, store, abuse, getReply, link = null, onConnected = () => {} }) {
  const dir = config.authDir;
  const backup = createBackupScheduler(store, dir);
  const retry = createRetryPolicy();
  const queues = new Map();
  let sock = null;
  let starting = null;
  let halted = false;
  let reconnectTimer = null;
  let stableTimer = null;
  const state = { status: 'disconnected', qr: null, qrDataUrl: null, user: null, lastError: null };

  const publish = () => store.set('bot_telemetry', 'whatsapp', {
    status: state.status, bot_phone: phoneOf(state.user?.id), updated_at: new Date().toISOString(),
  }).catch(() => {});

  function phoneOf(jid = '') {
    if (typeof jid !== 'string' || !jid.endsWith('@s.whatsapp.net')) return '';
    let digits = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (digits.length === 10 && config.countryCode === '57' && digits.startsWith('3')) digits = '57' + digits;
    return digits;
  }

  async function resolvePhone(jid, alt = '') {
    const direct = phoneOf(alt) || phoneOf(jid);
    if (direct) return direct;
    if (jid?.endsWith('@lid') && sock?.signalRepository?.lidMapping?.getPNForLID) {
      try {
        const pn = await sock.signalRepository.lidMapping.getPNForLID(jid);
        return phoneOf(typeof pn === 'string' ? pn : pn?.pn || '');
      } catch { /* el LID sigue identificando la conversación */ }
    }
    return '';
  }

  function toJid(target) {
    const raw = String(target || '').trim();
    if (raw.endsWith('@lid') || raw.endsWith('@s.whatsapp.net')) return raw;
    let digits = raw.replace(/\D/g, '');
    if (digits.length === 10 && config.countryCode === '57' && digits.startsWith('3')) digits = '57' + digits;
    if (digits.length < 8) throw new Error('Destino inválido');
    return digits + '@s.whatsapp.net';
  }

  function halt(reason) {
    halted = true;
    state.status = 'disconnected';
    state.lastError = reason;
    console.error(`[WhatsApp] Detenido: ${reason}. La sesión guardada se conserva.`);
    publish();
  }

  function scheduleReconnect(minimum) {
    if (halted) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    const delay = retry.next();
    if (delay === null) return halt('se agotaron los intentos de reconexión');
    const wait = minimum ?? delay;
    state.status = 'connecting';
    console.log(`[WhatsApp] Reintento ${retry.attempts} en ${Math.round(wait / 1000)} s.`);
    reconnectTimer = setTimeout(() => { reconnectTimer = null; start(); }, wait);
  }

  function closeSocket() {
    if (!sock) return;
    try { sock.ev.removeAllListeners('connection.update'); sock.ev.removeAllListeners('creds.update'); sock.ev.removeAllListeners('messages.upsert'); sock.end(undefined); } catch { /* ya cerrado */ }
    sock = null;
  }

  function queueReply(key, task) {
    const next = (queues.get(key) || Promise.resolve()).then(task)
      .catch((err) => console.error('[WhatsApp] No se pudo responder:', err.code || err.name))
      .finally(() => { if (queues.get(key) === next) queues.delete(key); });
    queues.set(key, next);
  }

  async function open() {
    if (!config.whatsappEnabled) { state.status = 'disabled'; return; }
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    closeSocket();
    state.status = 'connecting';
    state.lastError = null;
    try {
      if (!fs.existsSync(path.join(dir, 'creds.json'))) {
        if (await restoreSession(store, dir)) console.log('[WhatsApp] Sesión restaurada desde la base de datos.');
      }
      fs.mkdirSync(dir, { recursive: true });
      const { state: auth, saveCreds } = await useMultiFileAuthState(dir);
      const { version, source } = await resolveWaVersion(fetchLatestWaWebVersion);
      console.log(`[WhatsApp] Protocolo ${version.join('.')} (${source}).`);
      const current = makeWASocket({
        version, logger: pino({ level: 'silent' }), auth, browser: Browsers.ubuntu('Chrome'),
        syncFullHistory: false, generateHighQualityLinkPreview: false,
        connectTimeoutMs: 60_000, defaultQueryTimeoutMs: 60_000, keepAliveIntervalMs: 25_000,
      });
      sock = current;

      current.ev.on('creds.update', async () => {
        try { await saveCreds(); backup.schedule(1500); } catch (err) { console.warn('[WhatsApp] Credenciales no guardadas:', err.message); }
      });

      current.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
        if (qr) {
          state.status = 'qr_ready';
          state.qr = qr;
          state.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 }).catch(() => null);
          console.log('\nEscanee el QR desde el panel (/admin) o aquí:\n');
          qrcodeTerminal.generate(qr, { small: true });
          publish();
        }
        if (connection === 'close') {
          if (stableTimer) { clearTimeout(stableTimer); stableTimer = null; }
          const code = lastDisconnect?.error?.output?.statusCode;
          state.qr = null;
          state.qrDataUrl = null;
          state.user = null;
          console.log(`[WhatsApp] Conexión cerrada (código ${code}).`);
          // Nunca se borra la sesión automáticamente: solo "Cerrar sesión" en el panel.
          if (code === DisconnectReason.loggedOut) halt('WhatsApp reportó la sesión como cerrada (401)');
          // Otra instancia abrió la misma sesión (p. ej. dos servidores durante un despliegue). Reconectar haría que
          // se expulsen una a otra sin fin: se detiene esta y se reinicia desde el panel si hace falta.
          else if (code === DisconnectReason.connectionReplaced) halt('otra conexión abrió esta misma sesión (440)');
          else scheduleReconnect(code === DisconnectReason.restartRequired ? 1000 : undefined);
        } else if (connection === 'open') {
          if (stableTimer) clearTimeout(stableTimer);
          stableTimer = setTimeout(() => { stableTimer = null; retry.reset(); }, STABLE_CONNECTION_MS);
          state.status = 'connected';
          state.qr = null;
          state.qrDataUrl = null;
          state.user = current.user;
          console.log('[WhatsApp] Conectado.');
          backup.schedule(1500);
          publish();
          onConnected();
        }
      });

      current.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const msg of messages) {
          const { id, remoteJid, remoteJidAlt, fromMe } = msg.key || {};
          if (fromMe || !id || !remoteJid || !/@(?:s\.whatsapp\.net|lid)$/.test(remoteJid)) continue;
          const content = normalizeMessageContent(msg.message);
          if (!content || content.protocolMessage || content.reactionMessage || content.senderKeyDistributionMessage) continue;
          try {
            const phone = await resolvePhone(remoteJid, remoteJidAlt);
            const text = content.conversation || content.extendedTextMessage?.text || '';
            const key = senderKey(remoteJid, phone);
            const signature = normalize(text).replace(/\s+/g, ' ').slice(0, 500);
            if (!await abuse.accept(key, id, signature)) continue;
            queueReply(key, async () => {
              if (abuse.isPaused(key) || sock !== current) return;
              const conversation = await recordInbound({ chatKey: remoteJid, phone, name: msg.pushName, text, externalId: id });
              // Recepción atiende este chat (o ya se procesó este mensaje): el bot no responde.
              if (conversation && (conversation.duplicate || conversation.status !== 'bot')) return;
              const ctx = {
                id, key, jid: remoteJid, phone, text, name: msg.pushName, conversationId: conversation?.id, guest: conversation?.guest || null,
              };
              const reply = await withTyping(current, remoteJid, () => getReply(ctx));
              try {
                // Se pide permiso después de la pausa: si Recepción tomó el chat mientras tanto, el bot calla.
                if (conversation && !await mayReply(conversation, reply)) return;
                if (!abuse.isPaused(key) && sock === current) await current.sendMessage(remoteJid, { text: reply });
              } finally {
                // Recepción recibe el chat aunque el envío falle.
                if (ctx.handoff) await handToStaff(conversation.id);
              }
            });
          } catch (err) {
            console.error('[WhatsApp] Mensaje no atendido:', err.code || err.name);
          }
        }
      });
    } catch (err) {
      console.error('[WhatsApp] Error al iniciar:', err.message);
      state.lastError = err.message;
      scheduleReconnect();
    }
  }

  // Enlace con el panel del hotel. Si el panel no responde, el bot sigue atendiendo.
  async function recordInbound(message) {
    if (!link) return null;
    try { return await link.inbound(message); } catch (err) {
      console.warn('[Panel] Mensaje no registrado en la bandeja:', err.code || err.name);
      return null;
    }
  }

  async function handToStaff(id) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try { await link.escalate(id); return; } catch (err) {
        console.warn('[Panel] No se pudo pasar el chat a Recepción:', err.code || err.name);
        if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
      }
    }
  }

  async function mayReply(conversation, reply) {
    try {
      return (await link.authorize({ id: conversation.id, revision: conversation.revision, body: reply })).send === true;
    } catch (err) {
      console.warn('[Panel] Respuesta no autorizada por el panel; se envía igual:', err.code || err.name);
      return !(err.code && /^HTTP_4/.test(err.code));
    }
  }

  // Un solo arranque a la vez.
  function start() {
    if (!starting) starting = open().finally(() => { starting = null; });
    return starting;
  }

  async function send(target, text, options = {}) {
    if (!sock || state.status !== 'connected') throw new Error('WhatsApp no está conectado');
    const body = String(text || '').trim();
    if (!body) throw new Error('El mensaje no puede estar vacío');
    await sock.sendMessage(toJid(target), { text: body }, options);
  }

  /** false solo si WhatsApp confirma que el número no existe. Ante la duda se intenta enviar. */
  async function hasWhatsApp(target) {
    const jid = toJid(target);
    if (!sock || !jid.endsWith('@s.whatsapp.net')) return true;
    try {
      const found = await sock.onWhatsApp(jid);
      return !Array.isArray(found) || found.some((item) => item.exists);
    } catch { return true; }
  }

  async function restart() { halted = false; retry.reset(); return start(); }

  async function logout() {
    halted = false;
    retry.reset();
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (sock) { try { await sock.logout(); } catch { /* ya cerrada */ } }
    closeSocket();
    state.status = 'disconnected';
    state.user = null;
    state.qr = null;
    state.qrDataUrl = null;
    await clearSession(store, dir);
    setTimeout(() => start(), 2000);
  }

  async function shutdown() {
    halted = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (stableTimer) clearTimeout(stableTimer);
    await backup.flush();
    closeSocket();
  }

  return {
    start, restart, logout, shutdown, send, hasWhatsApp,
    isConnected: () => state.status === 'connected',
    status: () => ({ status: state.status, qr: state.qr, qrDataUrl: state.qrDataUrl, botPhone: phoneOf(state.user?.id) || null, lastError: state.lastError }),
    keyForTarget: (target) => { try { const jid = toJid(target); return senderKey(jid, phoneOf(jid)); } catch { return ''; } },
  };
}

module.exports = { createWhatsAppBot };
