'use strict';

const path = require('node:path');

try { process.loadEnvFile(); } catch { /* sin archivo .env: se usan las variables del sistema */ }

const env = (key, fallback = '') => String(process.env[key] ?? fallback).trim();
const ROOT = path.join(__dirname, '..');

const config = {
  port: Number(env('PORT', '3000')),
  adminToken: env('ADMIN_TOKEN'),
  whatsappEnabled: env('WHATSAPP_ENABLED', 'true') === 'true',
  countryCode: env('DEFAULT_COUNTRY_CODE', '57'),
  timeZone: env('TIME_ZONE', 'America/Bogota'),
  staffPhone: env('STAFF_WHATSAPP'),
  gemini: { apiKey: env('GEMINI_API_KEY'), model: env('GEMINI_MODEL', 'gemini-3.5-flash-lite') },
  firebaseServiceAccount: env('FIREBASE_SERVICE_ACCOUNT'),
  localDbFile: env('LOCAL_DB_FILE', path.join(ROOT, 'data', 'local-db.json')),
  authDir: env('WA_AUTH_DIR', path.join(ROOT, 'data', 'wa_auth')),
  factsFile: env('HOTEL_FACTS_FILE', path.join(ROOT, 'data', 'hotel.json')),
  // Sitio del hotel: el bot lee de ahí las habitaciones y tarifas (solo lectura). Vacío = no se leen.
  hotelSiteUrl: env('HOTEL_SITE_URL', 'https://hotelterranova.pages.dev'),
  // Clave compartida con el panel del hotel (TERRANOVA_BOT_TOKEN en Cloudflare). Vacía = bot sin bandeja ni QR en el panel.
  hotelBotToken: env('HOTEL_BOT_TOKEN'),
  // Proxys delante del servidor (Render pone uno). Sin esto el límite de peticiones ve a todos con la IP del proxy.
  trustProxy: Number(env('TRUST_PROXY', process.env.RENDER ? '1' : '0')),
};

// https sin ruta; http solo hacia este mismo equipo (localhost o 127.0.0.1), para la prueba local del panel.
function validSiteUrl(url) {
  return /^https:\/\/[^\s/]+\/?$/.test(url) || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?\/?$/.test(url);
}

function validateConfig() {
  const problems = [];
  if (config.adminToken.length < 24) problems.push('ADMIN_TOKEN debe tener al menos 24 caracteres');
  if (!Number.isInteger(config.port) || config.port <= 0) problems.push('PORT inválido');
  if (!/^\d{1,4}$/.test(config.countryCode)) problems.push('DEFAULT_COUNTRY_CODE inválido');
  if (!Number.isInteger(config.trustProxy) || config.trustProxy < 0 || config.trustProxy > 5) problems.push('TRUST_PROXY debe ser un número de 0 a 5');
  if (config.hotelBotToken && config.hotelBotToken.length < 32) problems.push('HOTEL_BOT_TOKEN debe tener al menos 32 caracteres');
  if (config.hotelBotToken && !config.hotelSiteUrl) problems.push('HOTEL_BOT_TOKEN requiere HOTEL_SITE_URL');
  if (config.hotelSiteUrl && !validSiteUrl(config.hotelSiteUrl)) problems.push('HOTEL_SITE_URL debe ser una dirección https sin ruta (ej. https://hotelterranova.pages.dev)');
  if (config.staffPhone && !/^\d{8,15}$/.test(config.staffPhone)) problems.push('STAFF_WHATSAPP debe tener solo dígitos, con indicativo (ej. 573001234567)');
  if (config.firebaseServiceAccount) {
    try { JSON.parse(config.firebaseServiceAccount); } catch { problems.push('FIREBASE_SERVICE_ACCOUNT no es un JSON válido'); }
  }
  if (problems.length) throw new Error('Configuración incompleta: ' + problems.join('; '));
  if (!config.gemini.apiKey) console.warn('[Config] Sin GEMINI_API_KEY: el bot responderá solo con respuestas fijas.');
  if (!config.firebaseServiceAccount) console.warn('[Config] Sin FIREBASE_SERVICE_ACCOUNT: datos en archivo local (se pierden si el hosting borra el disco).');
}

module.exports = { config, validateConfig, validSiteUrl };
