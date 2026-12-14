import {
  HttpError, badRequest, checkPassword, checkRole, cleanText, normalizeUsername,
} from '../../server/validation.js';
import { validateSiteContent } from '../../src/siteContentSchema.js';
import { catalogFromAvailability } from '../../src/siteCatalog.js';
import { validateAssistant } from '../../src/assistantSchema.js';

const SITE_BODY_LIMIT = 64 * 1024;
const COOKIE_NAME = '__Host-terranova_session';
const SESSION_AGE = 8 * 60 * 60;
const BODY_LIMIT = 16 * 1024;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const CASH_ACTIONS = [
  'shift_open', 'shift_close', 'folio_open', 'charge_add', 'payment_add', 'folio_settle',
  'fund_in', 'outflow_request', 'outflow_decide', 'refund_request', 'refund_decide',
];

const OPERATION_ACTIONS = [
  'account_open', 'check_in', 'consume', 'check_out', 'room_clean', 'item_create', 'item_update', 'item_restock',
];

const RECEPTION_ACTIONS = ['arrival', 'departure', 'consume_batch', 'companion_add'];
// Extender y cambiar de habitación tienen su propia función en la base.
const STAY_CHANGES = { stay_extend: 'extend', stay_move: 'move' };
const INBOX_ACTIONS = ['claim', 'reply', 'transfer', 'return'];
const BOT_OPS = ['sync', 'inbound', 'reply', 'escalate'];
const BOT_TOKEN_MIN = 32;

// Rutas públicas que un robot podría usar para adivinar claves o llenar el cupo de solicitudes.
const HUMAN_CHECK_ROUTES = new Set(['POST /api/login', 'POST /api/password-recovery', 'POST /api/public/stay-requests']);
const TURNSTILE_VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

// Turnstile se activa solo con las dos claves: sin la pública nadie podría obtener un token y el acceso quedaría cerrado.
const humanCheckEnabled = env => Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);

async function verifyHuman(env, request, body, transport) {
  if (!humanCheckEnabled(env)) return;
  const token = body.turnstileToken;
  if (typeof token !== 'string' || !token || token.length > 2048) {
    throw new HttpError(403, 'Completa la verificación de seguridad.');
  }
  const ip = request.headers.get('CF-Connecting-IP');
  let result = null;
  try {
    const response = await transport(TURNSTILE_VERIFY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token, ...(ip && { remoteip: ip }) }),
      redirect: 'manual',
    });
    if (response.ok) result = await response.json().catch(() => null);
  } catch {
    result = null;
  }
  if (!result) throw new HttpError(503, 'La verificación de seguridad no está disponible. Intenta de nuevo.');
  const hostname = new URL(request.url).hostname;
  if (result.success !== true || (result.hostname && result.hostname !== hostname)) {
    throw new HttpError(403, 'La verificación de seguridad venció o no es válida. Inténtalo de nuevo.');
  }
}

const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const hashToken = async token => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));

/** Compara la clave del bot sin revelar por tiempos cuánto coincide. Sin clave configurada, el enlace queda apagado. */
async function authorizeBot(request, env) {
  const expected = env.TERRANOVA_BOT_TOKEN || '';
  if (expected.length < BOT_TOKEN_MIN) throw new HttpError(503, 'El enlace del bot aún requiere configuración.');
  const header = request.headers.get('Authorization') || '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : '';
  const [a, b] = await Promise.all([hashToken('terranova.bot:' + given), hashToken('terranova.bot:' + expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  if (!given || diff !== 0) throw new HttpError(401, 'El bot no está autorizado.');
}

/** Origen de la solicitud para los límites. En IPv6 cuenta la red /64: una sola conexión dispone de todas sus direcciones. */
export function clientNetwork(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'sin-ip';
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const groups = tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end];
  return groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

function respond(status, data, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      ...headers,
    },
  });
}

function sessionCookie(token, age = SESSION_AGE) {
  return COOKIE_NAME + '=' + token + '; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + age;
}

function requestToken(request) {
  const cookie = request.headers.get('Cookie')?.split(';').find(item => item.trim().startsWith(COOKIE_NAME + '='));
  const value = cookie?.trim().slice(COOKIE_NAME.length + 1);
  return TOKEN_PATTERN.test(value || '') ? value : null;
}

async function readBody(request, limit = BODY_LIMIT) {
  if (Number(request.headers.get('Content-Length') || 0) > limit) {
    throw new HttpError(413, 'La solicitud es demasiado grande.');
  }
  if (!request.body) return {};
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) {
    throw new HttpError(415, 'El contenido debe ser JSON.');
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new HttpError(413, 'La solicitud es demasiado grande.');
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    throw badRequest('El JSON enviado no es válido.');
  }
  throw badRequest('El cuerpo debe ser un objeto JSON.');
}

export function createProvider(env, transport = fetch) {
  const url = env.SUPABASE_URL;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url || '')
    || !env.SUPABASE_PUBLISHABLE_KEY || !env.SUPABASE_SECRET_KEY) {
    throw new HttpError(503, 'El entorno de personal aún requiere configuración.');
  }
  const root = url.replace(/\/$/, '');

  async function send(path, key, method, body, accessToken) {
    const headers = { apikey: key, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (accessToken) headers.Authorization = 'Bearer ' + accessToken;
    else if (!key.startsWith('sb_')) headers.Authorization = 'Bearer ' + key;
    // redirect:'error' lanza antes de enviar en workerd; 'manual' permite rechazar la redirección
    // sin seguirla, así las claves nunca llegan al destino Location.
    const response = await transport(root + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      throw new HttpError(503, 'El servicio de personal no está disponible.');
    }
    const data = await response.json().catch(() => null);
    return { response, data };
  }

  return {
    async call(op, token, args = {}, rpc = 'terranova_team') {
      const { response, data } = await send('/rest/v1/rpc/' + rpc, env.SUPABASE_SECRET_KEY, 'POST', {
        p_op: op, p_token: token, p_data: args,
      });
      if (response.ok && data) return data;
      const allowedCode = /^PT(400|401|403|404|409|429)$/.exec(data?.code || '');
      if (allowedCode) throw new HttpError(Number(allowedCode[1]), data.message);
      if (data?.code === '23505') throw new HttpError(409, 'Ya existe un registro con esos datos.');
      if (data?.code === 'PGRST202') {
        throw Object.assign(new HttpError(503, 'La base del equipo aún requiere aplicar la migración.'), { missingRpc: true });
      }
      // Sin datos del huésped ni del personal: solo la operación y el código, para el registro de Cloudflare.
      console.error('[API] Fallo de la base:', rpc, op, data?.code || 'HTTP ' + response.status);
      throw new HttpError(503, 'No se pudo consultar la base de personal.');
    },

    async signIn(email, password) {
      const { response, data } = await send('/auth/v1/token?grant_type=password', env.SUPABASE_PUBLISHABLE_KEY, 'POST', { email, password });
      if (response.status === 429) throw new HttpError(429, 'Espera unos minutos antes de volver a intentarlo.');
      if (response.status >= 500) throw new HttpError(503, 'El acceso del personal no está disponible en este momento.');
      return response.ok ? data : null;
    },

    async createIdentity(password) {
      const email = 'staff-' + crypto.randomUUID() + '@terranova.example.com';
      const { response, data } = await send('/auth/v1/admin/users', env.SUPABASE_SECRET_KEY, 'POST', {
        email, password, email_confirm: true,
      });
      const id = data?.id ?? data?.user?.id;
      if (response.ok && id) return id;
      if (response.status === 400 || response.status === 422) throw badRequest('El proveedor no aceptó la contraseña temporal.');
      throw new HttpError(503, 'No se pudo crear la cuenta de acceso.');
    },

    async discardIdentity(id) {
      return send('/auth/v1/admin/users/' + encodeURIComponent(id), env.SUPABASE_SECRET_KEY, 'DELETE');
    },

    async resetIdentity(id, password) {
      const { response } = await send('/auth/v1/admin/users/' + encodeURIComponent(id), env.SUPABASE_SECRET_KEY, 'PUT', { password });
      if (!response.ok) throw new HttpError(503, 'El acceso quedó protegido. Reintenta el restablecimiento de contraseña.');
    },

    async changeIdentity(accessToken, password) {
      const { response } = await send('/auth/v1/user', env.SUPABASE_PUBLISHABLE_KEY, 'PUT', { password }, accessToken);
      if (!response.ok) {
        throw response.status === 400 || response.status === 422
          ? badRequest('El proveedor no aceptó la contraseña nueva.')
          : new HttpError(503, 'No se pudo cambiar la contraseña.');
      }
    },
  };
}

function shiftRange(url) {
  return { from: url.searchParams.get('from'), to: url.searchParams.get('to') };
}

function validateStaff(data, isNew = false) {
  const result = {};
  const expected = ['name', 'username', 'jobTitle', 'role', 'password', ...(!isNew ? ['active'] : [])];
  if (Object.keys(data).some(key => !expected.includes(key))) throw badRequest('Los campos enviados no son válidos.');
  if (isNew || 'name' in data) result.name = cleanText(data.name, 'El nombre', { min: 2, max: 80 });
  if (isNew || 'username' in data) result.username = normalizeUsername(data.username);
  if (isNew || 'jobTitle' in data) result.jobTitle = cleanText(data.jobTitle, 'El cargo', { max: 80 });
  if (isNew || 'role' in data) result.role = checkRole(data.role);
  if ('active' in data) {
    if (typeof data.active !== 'boolean') throw badRequest('El estado no es válido.');
    result.active = data.active;
  }
  if (isNew || 'password' in data) checkPassword(data.password, 'La contraseña temporal');
  return result;
}

export async function handleTeamRequest(request, env, transport = fetch) {
  try {
    const url = new URL(request.url);
    const method = request.method;
    const route = url.pathname;
    const mutates = method === 'POST' || method === 'PATCH';
    // El bot de WhatsApp es un servidor, no un navegador: se identifica con su clave y no con cookie ni origen.
    if (route === '/api/bot') {
      if (method !== 'POST') throw new HttpError(405, 'Método no permitido.');
      await authorizeBot(request, env);
      const { op, ...data } = await readBody(request);
      // Solo propone: la reserva la crea Recepción al autorizarla.
      if (op === 'propose') return respond(200, await createProvider(env, transport).call(op, null, data, 'terranova_proposals'));
      // Precios que el bot puede decir. El rato no se publica en la web.
      if (op === 'prices') return respond(200, await createProvider(env, transport).call(op, null, {}, 'terranova_bot_prices'));
      if (!BOT_OPS.includes(op)) throw badRequest('La operación del bot no es válida.');
      return respond(200, await createProvider(env, transport).call(op, null, data, 'terranova_bot'));
    }
    // El MikroTik del hotel pregunta qué PIN de wifi están activos. Texto plano: RouterOS 6 no lee JSON.
    if (route === '/api/wifi/pins') {
      if (method !== 'GET') throw new HttpError(405, 'Método no permitido.');
      const key = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '')?.[1];
      if (!key) throw new HttpError(401, 'El router no está autorizado.');
      const { pins } = await createProvider(env, transport).call(
        'pins', null, { keyHash: await hashToken('terranova.wifi:' + key) }, 'terranova_wifi');
      // Marcas de inicio y fin: el router ignora una respuesta cortada.
      return new Response(['TNV1', ...pins, 'FIN'].join(';'), {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    if (mutates && request.headers.get('Origin') !== url.origin) {
      throw new HttpError(403, 'Origen no permitido.');
    }

    const provider = createProvider(env, transport);
    const body = mutates ? await readBody(request, route === '/api/site-content' ? SITE_BODY_LIMIT : BODY_LIMIT) : {};
    if (HUMAN_CHECK_ROUTES.has(method + ' ' + route)) await verifyHuman(env, request, body, transport);
    const token = requestToken(request);
    const hash = token ? await hashToken(token) : null;
    const call = (op, args) => provider.call(op, hash, args);
    const recovery = (op, args) => provider.call(op, hash, args, 'terranova_password_recovery');
    // El RPC autoriza cada operación por sesión y perfil; sin cookie ni siquiera se consulta.
    const reservations = (op, args) => {
      if (!hash) throw new HttpError(401, 'Inicia sesión para continuar.');
      return provider.call(op, hash, args, 'terranova_reservations');
    };

    const operations = (op, args) => {
      if (!hash) throw new HttpError(401, 'Inicia sesión para continuar.');
      return provider.call(op, hash, args, 'terranova_operations');
    };

    const reception = (op, args) => {
      if (!hash) throw new HttpError(401, 'Inicia sesión para continuar.');
      return provider.call(op, hash, args, 'terranova_reception');
    };

    // Las operaciones públicas nunca reenvían la sesión; las del personal la exigen.
    const publicSite = (op, args) => provider.call(op, null, args, 'terranova_site');
    const staffSite = (op, args) => {
      if (!hash) throw new HttpError(401, 'Inicia sesión para continuar.');
      return provider.call(op, hash, args, 'terranova_site');
    };
    const staffAssistant = (op, args) => {
      if (!hash) throw new HttpError(401, 'Inicia sesión para continuar.');
      return provider.call(op, hash, args, 'terranova_assistant');
    };
    // Frena la adivinación de claves. Una base sin la migración conserva el ingreso.
    const loginGuard = async (op, username) => {
      const client = await hashToken('terranova.login:' + env.SUPABASE_SECRET_KEY + ':' + clientNetwork(request));
      try {
        await provider.call(op, null, { client, username }, 'terranova_login_guard');
      } catch (error) {
        // Olvidar los intentos tras un ingreso correcto no debe impedirlo.
        if (!error.missingRpc && op === 'attempt') throw error;
      }
    };
    const staffCall = (rpc, op, args) => {
      if (!hash) throw new HttpError(401, 'Inicia sesión para continuar.');
      return provider.call(op, hash, args, rpc);
    };
    const stayQuery = () => ({
      checkIn: url.searchParams.get('checkIn'),
      checkOut: url.searchParams.get('checkOut'),
      guests: url.searchParams.get('guests'),
    });

    switch (method + ' ' + route) {
      case 'GET /api/public/availability':
        return respond(200, await publicSite('availability', stayQuery()));
      case 'POST /api/public/stay-requests': {
        const { requestId, mode, checkIn, checkOut, guests, category, guestName, contact, amenities,
          extras, expectedNightlyRate, expectedExtraPrices, expectedExtrasTotal } = body;
        // No se guarda la IP: solo una huella con espacio de nombres para limitar abusos.
        const clientHash = await hashToken('terranova.stay-request:' + env.SUPABASE_SECRET_KEY + ':'
          + clientNetwork(request));
        return respond(201, await publicSite('request', {
          requestId, mode, checkIn, checkOut, guests, category, guestName, contact, clientHash,
          // Solo si llega: las solicitudes sin preferencia conservan su huella.
          ...(amenities !== undefined && { amenities }),
          // Opción cotizada: la base recalcula y rechaza importes que no coincidan.
          ...(extras !== undefined && { extras, expectedNightlyRate, expectedExtraPrices, expectedExtrasTotal }),
        }));
      }
      case 'GET /api/public/turnstile':
        // La clave del sitio es pública por diseño; la secreta nunca sale del servidor.
        return respond(200, { siteKey: humanCheckEnabled(env) ? env.TURNSTILE_SITE_KEY : null });
      case 'GET /api/public/catalog':
        try {
          return respond(200, await provider.call('public', null, {}, 'terranova_catalog'));
        } catch (error) {
          if (!error.missingRpc) throw error;
          // Base sin la migración del catálogo: se deduce de una noche lejana, con menos ocupación que hoy.
          const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
          return respond(200, catalogFromAvailability(
            await publicSite('availability', { checkIn: day(60), checkOut: day(61), guests: 1 })));
        }
      case 'GET /api/public/content':
        return respond(200, await publicSite('content', {}));
      case 'POST /api/site-content': {
        let content;
        try { content = validateSiteContent(body.content); } catch (error) { throw badRequest(error.message); }
        return respond(200, await staffSite('content_save', { mode: body.mode, version: body.version, content }));
      }
      // Asistente de WhatsApp: el bot lee lo público; solo Administración consulta y guarda la ficha.
      case 'GET /api/public/assistant':
        return respond(200, await provider.call('public', null, {}, 'terranova_assistant'));
      case 'GET /api/assistant':
        return respond(200, await staffAssistant('get', {}));
      case 'POST /api/assistant': {
        let settings;
        try { settings = validateAssistant(body.settings); } catch (error) { throw badRequest(error.message); }
        return respond(200, await staffAssistant('save', { version: body.version, settings }));
      }
      case 'GET /api/stay-requests':
        return respond(200, await staffSite('requests', {}));
      case 'POST /api/stay-requests': {
        const { action, ...data } = body;
        if (!['confirm', 'reject'].includes(action)) throw badRequest('La operación no es válida.');
        return respond(200, await staffSite('request_' + action, data));
      }
      case 'GET /api/reception': {
        const stayId = url.searchParams.get('stayId');
        if (stayId === null) return respond(200, await reception('records', {}));
        if (!/^[1-9]\d{0,8}$/.test(stayId)) throw badRequest('La estadía no es válida.');
        return respond(200, await staffCall('terranova_stay_changes', 'options', { stayId: Number(stayId) }));
      }
      case 'POST /api/reception': {
        const { action, ...data } = body;
        if (Object.hasOwn(STAY_CHANGES, action)) return respond(200, await staffCall('terranova_stay_changes', STAY_CHANGES[action], data));
        if (!RECEPTION_ACTIONS.includes(action)) throw badRequest('La operación no es válida.');
        return respond(200, await reception(action, data));
      }
      case 'GET /api/operations':
        return respond(200, await operations('board', {}));
      // Bandeja de WhatsApp: Recepción y Administración. Las respuestas quedan en cola y las envía el bot.
      case 'GET /api/inbox': {
        const id = url.searchParams.get('id');
        return respond(200, await staffCall('terranova_conversations', id ? 'detail' : 'list', id ? { id } : {}));
      }
      case 'POST /api/inbox': {
        const { action, ...data } = body;
        if (!INBOX_ACTIONS.includes(action)) throw badRequest('La operación de la bandeja no es válida.');
        return respond(200, await staffCall('terranova_conversations', action, data));
      }
      case 'GET /api/bot-proposals':
        return respond(200, await staffCall('terranova_proposals', 'list', {}));
      case 'GET /api/whatsapp-link':
        return respond(200, await staffCall('terranova_whatsapp', 'link', {}));
      case 'POST /api/whatsapp-link':
        return respond(200, await staffCall('terranova_whatsapp', 'command', body));
      case 'POST /api/operations': {
        const { action, ...data } = body;
        if (!OPERATION_ACTIONS.includes(action)) throw badRequest('La operación no es válida.');
        return respond(200, await operations(action, data));
      }
      case 'POST /api/password-recovery':
        await provider.call('request', null, { username: normalizeUsername(body.username) }, 'terranova_password_recovery');
        return respond(202, { ok: true });
      case 'GET /api/password-recovery':
        return respond(200, await recovery('list'));
      case 'GET /api/session':
        return respond(200, await call('session'));
      case 'POST /api/login': {
        const invalidLogin = new HttpError(401, 'Usuario o contraseña incorrectos.');
        let username;
        try { username = normalizeUsername(body.username); } catch { throw invalidLogin; }
        if (typeof body.password !== 'string' || body.password.length === 0 || body.password.length > 128) {
          throw invalidLogin;
        }
        await loginGuard('attempt', username);
        const account = await call('login_lookup', { username });
        const identity = await provider.signIn(account.authEmail || 'sin-cuenta@terranova.example.com', body.password);
        if (!account.authId || identity?.user?.id !== account.authId) throw invalidLogin;
        await loginGuard('success', username);
        const newToken = hex(crypto.getRandomValues(new Uint8Array(32)));
        const session = await provider.call('session_start', await hashToken(newToken), { authId: account.authId });
        return respond(200, session, { 'Set-Cookie': sessionCookie(newToken) });
      }
      case 'POST /api/logout':
        return respond(200, await call('logout'), { 'Set-Cookie': sessionCookie('', 0) });
      case 'POST /api/password': {
        const account = await call('password_context');
        checkPassword(body.newPassword, 'La nueva contraseña');
        if (typeof body.currentPassword !== 'string' || body.currentPassword.length > 128) {
          throw badRequest('La contraseña actual no es correcta.');
        }
        if (body.currentPassword === body.newPassword) throw badRequest('La nueva contraseña debe ser distinta de la actual.');
        const guardKey = 'cuenta:' + account.authId;
        await loginGuard('attempt', guardKey);
        const identity = await provider.signIn(account.authEmail, body.currentPassword);
        if (identity?.user?.id !== account.authId || !identity.access_token) {
          throw badRequest('La contraseña actual no es correcta.');
        }
        await loginGuard('success', guardKey);
        await provider.changeIdentity(identity.access_token, body.newPassword);
        return respond(200, await call('password_complete'));
      }
      case 'GET /api/staff':
        return respond(200, await call('staff_list'));
      case 'POST /api/staff': {
        const { user } = await call('session');
        if (!user) throw new HttpError(401, 'Inicia sesión para continuar.');
        if (user.role !== 'admin' || user.mustChangePassword) throw new HttpError(403, 'No tienes permiso para esta operación.');
        const data = validateStaff(body, true);
        const authId = await provider.createIdentity(body.password);
        try {
          return respond(201, await call('staff_create', { ...data, authId }));
        } catch (error) {
          // Solo compensar un rechazo confirmado. Ante un fallo de red no se conoce el estado de la escritura.
          if ([400, 401, 403, 404, 409].includes(error.status)) {
            await provider.discardIdentity(authId).catch(() => {});
          }
          throw error;
        }
      }
      case 'GET /api/shifts':
        return respond(200, await call('shifts_list', shiftRange(url)));
      case 'GET /api/me/shifts':
        return respond(200, await call('my_shifts_list', shiftRange(url)));
      case 'POST /api/shifts':
        return respond(201, await call('shift_create', body));
      case 'GET /api/audit':
        return respond(200, await call('audit_list'));
      case 'GET /api/cash': {
        if (!hash) throw new HttpError(401, 'Inicia sesión para continuar.');
        const search = url.searchParams.get('q');
        if (search !== null) {
          const q = search.trim();
          if (!q) throw badRequest('Escribe una referencia o un huésped para buscar.');
          return respond(200, await provider.call('folio_search', hash, { q }, 'terranova_cash_v2'));
        }
        const folio = url.searchParams.get('folioId');
        const shift = url.searchParams.get('shiftId');
        const op = folio ? 'folio' : shift ? 'shift_report' : 'overview';
        const id = folio || shift;
        return respond(200, await provider.call(op, hash, id ? { id } : {}, 'terranova_cash_v2'));
      }
      case 'POST /api/cash': {
        if (!hash) throw new HttpError(401, 'Inicia sesión para continuar.');
        const { action, ...data } = body;
        if (!CASH_ACTIONS.includes(action)) throw badRequest('La operación de caja no es válida.');
        return respond(200, await provider.call(action, hash, data, 'terranova_cash_v2'));
      }
      case 'GET /api/rooms':
        return respond(200, await reservations('rooms', {}));
      case 'POST /api/rooms':
        return respond(201, await reservations('room_create', body));
      case 'GET /api/availability':
        return respond(200, await reservations('availability', {
          checkIn: url.searchParams.get('checkIn'),
          checkOut: url.searchParams.get('checkOut'),
          guests: url.searchParams.get('guests'),
        }));
      case 'GET /api/reservations':
        return respond(200, await reservations('reservations', {
          ...shiftRange(url), status: url.searchParams.get('status'),
        }));
      case 'POST /api/reservations':
        // Una pantalla anterior no envía el desglose: la base lo compara y rechaza si falta el acompañante.
        return respond(201, await reservations('confirm', { extras: [], expectedExtrasTotal: 0, expectedExtraPrices: {}, ...body }));
      // Datos para TRA y SIRE. Solo se guardan aquí: nada se envía a las entidades.
      case 'GET /api/guest-reports':
        return respond(200, await staffCall('terranova_guest_reports', 'list', shiftRange(url)));
      case 'POST /api/guest-reports': {
        const { action, ...data } = body;
        if (!['save', 'mark', 'unmark'].includes(action)) throw badRequest('La operación no es válida.');
        return respond(200, await staffCall('terranova_guest_reports', action, data));
      }
      case 'GET /api/service-prices':
        return respond(200, await staffCall('terranova_prices', 'list', {}));
      case 'POST /api/service-prices':
        return respond(200, await staffCall('terranova_prices', 'save', body));
      default: {
        const webRoomId = method === 'PATCH' && /^\/api\/rooms\/(\d{1,9})\/web$/.exec(route)?.[1];
        if (webRoomId) {
          return respond(200, await staffCall('terranova_room_web', 'save', { mode: body.mode, visible: body.visible, id: Number(webRoomId) }));
        }
        const roomId = method === 'PATCH' && /^\/api\/rooms\/(\d{1,9})$/.exec(route)?.[1];
        if (roomId) return respond(200, await reservations('room_update', { ...body, id: Number(roomId) }));
        const cancelId = method === 'POST' && /^\/api\/reservations\/(\d{1,9})\/cancel$/.exec(route)?.[1];
        if (cancelId) return respond(200, await reservations('cancel', { ...body, id: Number(cancelId) }));
        const staffId = method === 'PATCH' && /^\/api\/staff\/(\d{1,12})$/.exec(route)?.[1];
        if (staffId) {
          const data = validateStaff(body);
          const id = Number(staffId);
          const pending = body.password ? await recovery('snapshot', { id }) : null;
          let result;
          if (Object.keys(data).length) result = await call('staff_update', { ...data, id });
          if (body.password) {
            const account = await call('staff_reset_begin', { id });
            await provider.resetIdentity(account.authId, body.password);
            let recoveryWarning;
            if (pending.requestId) {
              try {
                await recovery('resolve', { id, requestId: pending.requestId });
              } catch {
                recoveryWarning = 'La contraseña temporal se guardó. La solicitud sigue pendiente. Puedes reintentar el restablecimiento.';
              }
            }
            return respond(200, { staffMember: account.staffMember, recoveryWarning });
          }
          if (!result) throw badRequest('Indica qué dato deseas actualizar.');
          return respond(200, result);
        }
        const shiftId = method === 'PATCH' && /^\/api\/shifts\/(\d{1,12})$/.exec(route)?.[1];
        if (shiftId) return respond(200, await call('shift_update', { ...body, id: Number(shiftId) }));
        throw new HttpError(404, 'Recurso no encontrado.');
      }
    }
  } catch (error) {
    const known = error instanceof HttpError;
    if (!known) console.error('[API] Error inesperado:', error?.name);
    return respond(known ? error.status : 503, {
      error: known ? error.message : 'El servicio de personal no está disponible.',
    });
  }
}
