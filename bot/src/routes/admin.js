'use strict';
/** API del panel de recepción. Todas las rutas exigen "Authorization: Bearer <ADMIN_TOKEN>". */
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { timingSafeEqual, createHash } = require('node:crypto');
const { COLLECTION: CASES, STATUS } = require('../bot/cases');
const { senderKey } = require('../bot/abuse');

const digest = (v) => createHash('sha256').update(String(v)).digest();

function createAdminRouter({ adminToken, bot, outbox, abuse, store }) {
  const router = express.Router();
  router.use(rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }));
  // Primero la clave: un cuerpo sin autorizar ni siquiera se lee.
  router.use((req, res, next) => {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!adminToken || !token || !timingSafeEqual(digest(token), digest(adminToken))) return res.status(401).json({ error: 'No autorizado' });
    next();
  });
  router.use(express.json({ limit: '20kb' }));

  const wrap = (fn) => (req, res) => fn(req, res).catch((err) => res.status(err.status || 500).json({ error: err.status ? err.message : 'Error interno' }));

  router.get('/whatsapp/status', (req, res) => res.json(bot.status()));
  router.post('/whatsapp/restart', wrap(async (req, res) => { bot.restart(); res.json({ ok: true }); }));
  router.post('/whatsapp/logout', wrap(async (req, res) => {
    if (req.body?.confirm !== 'CERRAR SESION') return res.status(400).json({ error: 'Envíe confirm: "CERRAR SESION"' });
    await bot.logout();
    res.json({ ok: true, message: 'Sesión cerrada. Escanee el nuevo QR.' });
  }));
  router.post('/whatsapp/send', wrap(async (req, res) => {
    const id = await outbox.enqueue({ target: req.body?.to, message: req.body?.message });
    res.json({ ok: true, id });
  }));

  router.get('/cases', wrap(async (req, res) => {
    const limit = Math.trunc(Number(req.query.limit));
    res.json(await store.recent(CASES, Number.isFinite(limit) && limit > 0 ? Math.min(limit, 200) : 50));
  }));
  router.post('/cases/:id/reply', wrap(async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^TNV-[0-9A-F]{4,20}$/.test(id)) return res.status(400).json({ error: 'Número de solicitud inválido' });
    const record = await store.get(CASES, id);
    if (!record) return res.status(404).json({ error: 'Solicitud no encontrada' });
    const status = String(req.body?.status || '');
    if (status && !STATUS.has(status)) return res.status(400).json({ error: 'Estado inválido' });
    // Misma clave antispam con la que llegan sus mensajes: si el remitente está en pausa, la respuesta espera.
    const pauseKey = senderKey(record.jid, record.phone);
    const outId = await outbox.enqueue({ target: record.jid, message: req.body?.message, caseId: id, status, pauseKey });
    res.json({ ok: true, id: outId });
  }));

  router.get('/blocks', (req, res) => res.json(abuse.list()));
  router.post('/blocks/:key/unblock', wrap(async (req, res) => {
    if (!/^[a-f0-9]{64}$/.test(req.params.key)) return res.status(400).json({ error: 'Clave inválida' });
    await abuse.unblock(req.params.key);
    res.json({ ok: true });
  }));

  // Errores del lector JSON (cuerpo mal formado o muy grande): JSON breve, sin la traza de Express.
  // eslint-disable-next-line no-unused-vars
  router.use((err, req, res, next) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    res.status(status).json({ error: status === 413 ? 'Mensaje demasiado grande' : status < 500 ? 'Solicitud inválida' : 'Error interno' });
  });

  return router;
}

module.exports = { createAdminRouter };
