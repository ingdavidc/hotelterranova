import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { insertStaff, openDb } from './db.js';
import { dummyHash, hashPassword, hashToken, newToken, verifyPassword } from './security.js';
import {
  HttpError,
  badRequest,
  checkPassword,
  checkRole,
  cleanText,
  isValidDate,
  isValidLocalDateTime,
  localMinutes,
  normalizeUsername,
} from './validation.js';

const COOKIE = 'terranova_session';
const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_BODY = 16 * 1024;
const LOGIN_MAX_FAILS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_SHIFT_MINUTES = 24 * 60;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

const ROUTES = new Set([
  'GET /session', 'POST /login', 'POST /logout', 'POST /password',
  'GET /staff', 'POST /staff', 'PATCH /staff/:id',
  'GET /shifts', 'POST /shifts', 'PATCH /shifts/:id',
  'GET /me/shifts', 'GET /audit',
  'GET /password-recovery', 'POST /password-recovery',
]);
const PATHS = new Set([...ROUTES].map((r) => r.split(' ')[1]));
const ALLOWED_WHILE_TEMP_PASSWORD = new Set(['GET /session', 'POST /logout', 'POST /password']);

const publicUser = (row) => ({
  id: row.id,
  name: row.name,
  username: row.username,
  jobTitle: row.job_title,
  role: row.role,
  active: Boolean(row.active),
  mustChangePassword: Boolean(row.must_change),
});

const shiftOut = (r) => ({
  id: r.id,
  employeeId: r.employee_id,
  employeeName: r.name,
  role: r.role,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  notes: r.notes,
  cancelled: Boolean(r.cancelled),
});

const SHIFT_SQL = `SELECT s.id, s.employee_id, s.starts_at, s.ends_at, s.notes, s.cancelled, e.name, e.role
  FROM shifts s JOIN staff e ON e.id = s.employee_id`;

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function parseId(text) {
  if (!/^\d{1,12}$/.test(text)) throw new HttpError(404, 'Recurso no encontrado.');
  return Number(text);
}

export function createApp({ dbPath = ':memory:', distDir, origin, secureCookie = false } = {}) {
  const db = openDb(dbPath);
  const root = resolve(distDir || join(dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
  const configuredOrigin = origin ? new URL(origin).origin : null;
  const failures = new Map();

  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* sin transacción */ }
      throw error;
    }
  };

  const audit = (actor, action, targetName) =>
    db
      .prepare('INSERT INTO audit (at, actor_id, actor_name, action, target_name) VALUES (?, ?, ?, ?, ?)')
      .run(new Date().toISOString(), actor.id, actor.name, action, targetName ?? null);

  const revokeSessions = (userId, exceptHash = null) => {
    if (exceptHash) db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, exceptHash);
    else db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  };

  // ---------- Respuestas ----------
  function send(res, status, body, extraHeaders = {}) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...extraHeaders,
    });
    res.end(payload);
  }

  function cookieHeader(token, maxAgeSeconds) {
    return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}${secureCookie ? '; Secure' : ''}`;
  }

  // ---------- Seguridad de solicitud ----------
  function checkOrigin(req) {
    const header = req.headers.origin;
    if (header !== undefined) {
      const allowed = configuredOrigin
        ? [configuredOrigin]
        : [`http://${req.headers.host}`, `https://${req.headers.host}`];
      if (!allowed.includes(header)) throw new HttpError(403, 'Origen no permitido.');
      return;
    }
    const site = req.headers['sec-fetch-site'];
    if (site && !['same-origin', 'none'].includes(site)) throw new HttpError(403, 'Origen no permitido.');
  }

  async function readJson(req) {
    const length = Number(req.headers['content-length'] || 0);
    if (length > MAX_BODY) throw new HttpError(413, 'La solicitud es demasiado grande.');
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw new HttpError(413, 'La solicitud es demasiado grande.');
      chunks.push(chunk);
    }
    if (size === 0) return {};
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
      throw new HttpError(415, 'El contenido debe ser JSON.');
    }
    let parsed;
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw badRequest('El JSON enviado no es válido.');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw badRequest('El cuerpo debe ser un objeto JSON.');
    }
    return parsed;
  }

  function throttleKeys(req, username) {
    const ip = req.socket.remoteAddress || 'local';
    return [`u|${ip}|${username}`, `i|${ip}`];
  }

  function throttleLimit(key) {
    return key.startsWith('i|') ? LOGIN_MAX_FAILS * 6 : LOGIN_MAX_FAILS;
  }

  function throttleCheck(keys) {
    const now = Date.now();
    for (const key of keys) {
      const entry = failures.get(key);
      if (!entry) continue;
      if (now - entry.first > LOGIN_WINDOW_MS) failures.delete(key);
      else if (entry.count >= throttleLimit(key)) {
        throw new HttpError(429, 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.');
      }
    }
  }

  function throttleFail(keys) {
    const now = Date.now();
    if (failures.size > 5000) failures.clear();
    for (const key of keys) {
      const entry = failures.get(key);
      if (!entry || now - entry.first > LOGIN_WINDOW_MS) failures.set(key, { count: 1, first: now });
      else entry.count += 1;
    }
  }

  // ---------- Sesiones ----------
  function authenticate(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (!token || token.length > 200) return null;
    const tokenHash = hashToken(token);
    const row = db
      .prepare(
        `SELECT e.* FROM sessions s JOIN staff e ON e.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND e.active = 1`,
      )
      .get(tokenHash, Date.now());
    return row ? { user: row, tokenHash } : null;
  }

  function startSession(userId) {
    const token = newToken();
    const now = Date.now();
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(token), userId, now, now + SESSION_MS);
    return cookieHeader(token, SESSION_MS / 1000);
  }

  const requireRole = (user, ...roles) => {
    if (!roles.includes(user.role)) throw new HttpError(403, 'No tienes permiso para esta operación.');
  };

  // ---------- Handlers: sesión ----------
  function login(req, res, body) {
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase().slice(0, 64) : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const keys = throttleKeys(req, username);
    throttleCheck(keys);
    const row = username ? db.prepare('SELECT * FROM staff WHERE username = ?').get(username) : null;
    const tooLong = password.length === 0 || password.length > 256;
    const match = !tooLong && verifyPassword(password, row ? row.password_hash : dummyHash());
    if (!row || !row.active || !match) {
      throttleFail(keys);
      throw new HttpError(401, 'Usuario o contraseña incorrectos.');
    }
    failures.delete(keys[0]);
    const cookie = startSession(row.id);
    send(res, 200, { user: publicUser(row) }, { 'Set-Cookie': cookie });
  }

  function changePassword(res, body, auth) {
    const { user, tokenHash } = auth;
    const keys = [`p|${user.id}`];
    throttleCheck(keys);
    if (typeof body.currentPassword !== 'string' || body.currentPassword.length > 256
      || !verifyPassword(body.currentPassword, user.password_hash)) {
      throttleFail(keys);
      throw badRequest('La contraseña actual no es correcta.');
    }
    checkPassword(body.newPassword, 'La nueva contraseña');
    if (body.newPassword === body.currentPassword) throw badRequest('La nueva contraseña debe ser distinta de la actual.');
    const passwordHash = hashPassword(body.newPassword);
    tx(() => {
      db.prepare('UPDATE staff SET password_hash = ?, must_change = 0, updated_at = ? WHERE id = ?')
        .run(passwordHash, new Date().toISOString(), user.id);
      revokeSessions(user.id, tokenHash);
      audit(user, 'auth.password_change', user.name);
    });
    failures.delete(keys[0]);
    send(res, 200, { user: publicUser(db.prepare('SELECT * FROM staff WHERE id = ?').get(user.id)) });
  }

  // Pública: responde igual exista o no la cuenta y no toca credenciales ni sesiones.
  function requestRecovery(res, body) {
    const username = normalizeUsername(body.username);
    db.prepare(
      `INSERT OR IGNORE INTO password_recovery (staff_id, requested_at)
       SELECT id, ? FROM staff WHERE username = ? AND active = 1`,
    ).run(new Date().toISOString(), username);
    send(res, 202, { ok: true });
  }

  // ---------- Handlers: personal ----------
  const STAFF_KEYS = ['name', 'username', 'jobTitle', 'role', 'active', 'password'];

  function createStaff(res, body, actor) {
    const name = cleanText(body.name, 'El nombre', { min: 2, max: 80 });
    const username = normalizeUsername(body.username);
    const jobTitle = cleanText(body.jobTitle, 'El cargo', { max: 80 });
    const role = checkRole(body.role);
    checkPassword(body.password, 'La contraseña temporal');
    const passwordHash = hashPassword(body.password);
    const id = tx(() => {
      const newId = insertStaff(db, { name, username, jobTitle, role, passwordHash, mustChange: true });
      audit(actor, 'staff.create', name);
      return newId;
    });
    send(res, 201, { staffMember: publicUser(db.prepare('SELECT * FROM staff WHERE id = ?').get(id)) });
  }

  function updateStaff(res, id, body, actor) {
    const target = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
    if (!target) throw new HttpError(404, 'Persona no encontrada.');
    const keys = Object.keys(body);
    if (keys.length === 0 || keys.some((k) => !STAFF_KEYS.includes(k))) {
      throw badRequest('Los campos enviados no son válidos.');
    }
    const isSelf = target.id === actor.id;
    const next = {
      name: target.name,
      username: target.username,
      job_title: target.job_title,
      role: target.role,
      active: target.active,
    };
    if ('name' in body) next.name = cleanText(body.name, 'El nombre', { min: 2, max: 80 });
    if ('username' in body) next.username = normalizeUsername(body.username);
    if ('jobTitle' in body) next.job_title = cleanText(body.jobTitle, 'El cargo', { max: 80 });
    if ('role' in body) next.role = checkRole(body.role);
    if ('active' in body) {
      if (typeof body.active !== 'boolean') throw badRequest('El estado no es válido.');
      next.active = body.active ? 1 : 0;
    }
    const roleChanged = next.role !== target.role;
    const deactivated = target.active === 1 && next.active === 0;
    const reactivated = target.active === 0 && next.active === 1;
    if (isSelf && roleChanged) throw badRequest('No puedes cambiar tu propio perfil.');
    if (isSelf && deactivated) throw badRequest('No puedes desactivar tu propia cuenta.');
    let passwordHash = null;
    if ('password' in body) {
      if (isSelf) throw badRequest('Cambia tu propia contraseña desde tu cuenta.');
      checkPassword(body.password, 'La contraseña temporal');
      passwordHash = hashPassword(body.password);
    }
    if (target.role === 'admin' && target.active === 1 && ((roleChanged && next.role !== 'admin') || deactivated)) {
      const { total } = db.prepare("SELECT COUNT(*) AS total FROM staff WHERE role = 'admin' AND active = 1").get();
      if (total <= 1) throw new HttpError(409, 'Debe quedar al menos un administrador activo.');
    }
    const profileChanged = next.name !== target.name || next.username !== target.username
      || next.job_title !== target.job_title;
    tx(() => {
      try {
        db.prepare(
          `UPDATE staff SET name = ?, username = ?, job_title = ?, role = ?, active = ?,
             password_hash = COALESCE(?, password_hash), must_change = CASE WHEN ? IS NULL THEN must_change ELSE 1 END,
             updated_at = ? WHERE id = ?`,
        ).run(next.name, next.username, next.job_title, next.role, next.active,
          passwordHash, passwordHash, new Date().toISOString(), id);
      } catch (error) {
        if (/UNIQUE/i.test(String(error?.message))) throw new HttpError(409, 'Ese usuario ya existe.');
        throw error;
      }
      if (roleChanged || deactivated || passwordHash) revokeSessions(id);
      if (passwordHash) db.prepare('DELETE FROM password_recovery WHERE staff_id = ?').run(id);
      if (profileChanged) audit(actor, 'staff.update', next.name);
      if (roleChanged) audit(actor, 'staff.role', next.name);
      if (deactivated) audit(actor, 'staff.deactivate', next.name);
      if (reactivated) audit(actor, 'staff.reactivate', next.name);
      if (passwordHash) audit(actor, 'staff.password_reset', next.name);
    });
    send(res, 200, { staffMember: publicUser(db.prepare('SELECT * FROM staff WHERE id = ?').get(id)) });
  }

  // ---------- Handlers: turnos ----------
  function parseRange(url) {
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if ((from !== null && !isValidDate(from)) || (to !== null && !isValidDate(to))) {
      throw badRequest('Las fechas deben tener el formato AAAA-MM-DD.');
    }
    if (from && to && from > to) throw badRequest('La fecha inicial no puede ser posterior a la final.');
    return { from, to };
  }

  function listShifts(url, employeeId = null) {
    const { from, to } = parseRange(url);
    const where = [];
    const params = [];
    if (employeeId !== null) { where.push('s.employee_id = ?'); params.push(employeeId); }
    // Solapamiento con [from 00:00, to 23:59]: incluye turnos nocturnos que cruzan el límite.
    if (from) { where.push('s.ends_at > ?'); params.push(`${from}T00:00`); }
    if (to) { where.push('s.starts_at <= ?'); params.push(`${to}T23:59`); }
    const sql = `${SHIFT_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.starts_at, s.id LIMIT 1000`;
    return db.prepare(sql).all(...params).map(shiftOut);
  }

  function parseEmployeeId(value) {
    const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (!Number.isInteger(n) || n <= 0) throw badRequest('El empleado no es válido.');
    return n;
  }

  function assertShiftValid(shift) {
    if (!isValidLocalDateTime(shift.startsAt) || !isValidLocalDateTime(shift.endsAt)) {
      throw badRequest('Las fechas deben tener el formato AAAA-MM-DDTHH:mm (hora de Bogotá).');
    }
    if (shift.endsAt <= shift.startsAt) throw badRequest('El fin del turno debe ser posterior al inicio.');
    if (localMinutes(shift.endsAt) - localMinutes(shift.startsAt) > MAX_SHIFT_MINUTES) {
      throw badRequest('El turno no puede superar 24 horas.');
    }
  }

  function assertShiftAvailable(shift, ignoreId) {
    const employee = db.prepare('SELECT id, active FROM staff WHERE id = ?').get(shift.employeeId);
    if (!employee || !employee.active) throw badRequest('El empleado no existe o está inactivo.');
    const clash = db
      .prepare(
        `SELECT id FROM shifts WHERE employee_id = ? AND cancelled = 0 AND starts_at < ? AND ends_at > ? AND id != ?`,
      )
      .get(shift.employeeId, shift.endsAt, shift.startsAt, ignoreId ?? 0);
    if (clash) throw new HttpError(409, 'El turno se solapa con otro turno de la misma persona.');
  }

  const getShift = (id) => db.prepare(`${SHIFT_SQL} WHERE s.id = ?`).get(id);

  function createShift(res, body, actor) {
    const shift = {
      employeeId: parseEmployeeId(body.employeeId),
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      notes: cleanText(body.notes, 'Las notas', { max: 500, multiline: true }),
    };
    assertShiftValid(shift);
    const id = tx(() => {
      assertShiftAvailable(shift);
      const now = new Date().toISOString();
      const result = db
        .prepare('INSERT INTO shifts (employee_id, starts_at, ends_at, notes, cancelled, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
        .run(shift.employeeId, shift.startsAt, shift.endsAt, shift.notes, now, now);
      const employee = db.prepare('SELECT name FROM staff WHERE id = ?').get(shift.employeeId);
      audit(actor, 'shift.create', employee.name);
      return Number(result.lastInsertRowid);
    });
    send(res, 201, { shift: shiftOut(getShift(id)) });
  }

  const SHIFT_KEYS = ['employeeId', 'startsAt', 'endsAt', 'notes', 'cancelled'];

  function updateShift(res, id, body, actor) {
    const keys = Object.keys(body);
    if (keys.length === 0 || keys.some((k) => !SHIFT_KEYS.includes(k))) {
      throw badRequest('Los campos enviados no son válidos.');
    }
    if ('cancelled' in body && typeof body.cancelled !== 'boolean') throw badRequest('El estado no es válido.');
    tx(() => {
      const current = db.prepare('SELECT * FROM shifts WHERE id = ?').get(id);
      if (!current) throw new HttpError(404, 'Turno no encontrado.');
      const cancelled = 'cancelled' in body ? body.cancelled : Boolean(current.cancelled);
      const editing = keys.some((k) => k !== 'cancelled');
      if (current.cancelled && cancelled && editing) {
        throw new HttpError(409, 'Un turno cancelado no puede modificarse.');
      }
      const next = {
        employeeId: 'employeeId' in body ? parseEmployeeId(body.employeeId) : current.employee_id,
        startsAt: 'startsAt' in body ? body.startsAt : current.starts_at,
        endsAt: 'endsAt' in body ? body.endsAt : current.ends_at,
        notes: 'notes' in body ? cleanText(body.notes, 'Las notas', { max: 500, multiline: true }) : current.notes,
      };
      assertShiftValid(next);
      if (!cancelled) assertShiftAvailable(next, id);
      db.prepare('UPDATE shifts SET employee_id = ?, starts_at = ?, ends_at = ?, notes = ?, cancelled = ?, updated_at = ? WHERE id = ?')
        .run(next.employeeId, next.startsAt, next.endsAt, next.notes, cancelled ? 1 : 0, new Date().toISOString(), id);
      const employee = db.prepare('SELECT name FROM staff WHERE id = ?').get(next.employeeId);
      let action = 'shift.update';
      if (!current.cancelled && cancelled) action = 'shift.cancel';
      else if (current.cancelled && !cancelled) action = 'shift.restore';
      audit(actor, action, employee?.name);
    });
    send(res, 200, { shift: shiftOut(getShift(id)) });
  }

  // ---------- Enrutador API ----------
  async function api(req, res, url) {
    const method = req.method;
    const segments = url.pathname.split('/').filter(Boolean).slice(1);
    const path = `/${segments.map((s, i) => (i === 1 && /^(staff|shifts)$/.test(segments[0]) ? ':id' : s)).join('/')}`;
    const key = `${method} ${path}`;
    if (!ROUTES.has(key)) {
      if (PATHS.has(path)) throw new HttpError(405, 'Método no permitido.');
      throw new HttpError(404, 'Recurso no encontrado.');
    }
    const mutation = method !== 'GET';
    if (mutation) checkOrigin(req);
    const body = mutation ? await readJson(req) : {};

    if (key === 'POST /login') return login(req, res, body);
    if (key === 'POST /password-recovery') return requestRecovery(res, body);

    const auth = authenticate(req);
    if (key === 'GET /session') return send(res, 200, { user: auth ? publicUser(auth.user) : null });
    if (key === 'POST /logout') {
      if (auth) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(auth.tokenHash);
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', 0) });
    }
    if (!auth) throw new HttpError(401, 'Inicia sesión para continuar.');
    const { user } = auth;
    if (user.must_change && !ALLOWED_WHILE_TEMP_PASSWORD.has(key)) {
      throw new HttpError(403, 'Debes cambiar tu contraseña temporal antes de continuar.', {
        code: 'password_change_required',
      });
    }

    switch (key) {
      case 'POST /password':
        return changePassword(res, body, auth);
      case 'GET /password-recovery': {
        requireRole(user, 'admin');
        const requests = db
          .prepare(
            `SELECT r.staff_id, r.requested_at FROM password_recovery r JOIN staff e ON e.id = r.staff_id
             WHERE e.active = 1 ORDER BY r.requested_at, r.staff_id`,
          )
          .all()
          .map((r) => ({ staffId: r.staff_id, requestedAt: r.requested_at }));
        return send(res, 200, { requests });
      }
      case 'GET /staff':
        requireRole(user, 'admin');
        return send(res, 200, { staff: db.prepare('SELECT * FROM staff ORDER BY active DESC, name COLLATE NOCASE, id').all().map(publicUser) });
      case 'POST /staff':
        requireRole(user, 'admin');
        return createStaff(res, body, user);
      case 'PATCH /staff/:id':
        requireRole(user, 'admin');
        return updateStaff(res, parseId(segments[1]), body, user);
      case 'GET /shifts':
        requireRole(user, 'admin');
        return send(res, 200, { shifts: listShifts(url) });
      case 'POST /shifts':
        requireRole(user, 'admin');
        return createShift(res, body, user);
      case 'PATCH /shifts/:id':
        requireRole(user, 'admin');
        return updateShift(res, parseId(segments[1]), body, user);
      case 'GET /me/shifts':
        return send(res, 200, { shifts: listShifts(url, user.id) });
      case 'GET /audit': {
        requireRole(user, 'admin');
        const events = db
          .prepare('SELECT id, at, actor_name, action, target_name FROM audit ORDER BY id DESC LIMIT 100')
          .all()
          .map((e) => ({ id: e.id, at: e.at, actorName: e.actor_name, action: e.action, targetName: e.target_name }));
        return send(res, 200, { events });
      }
      default:
        throw new HttpError(404, 'Recurso no encontrado.');
    }
  }

  // ---------- Estáticos ----------
  async function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Método no permitido.');
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { throw new HttpError(400, 'Ruta no válida.'); }
    if (rel.includes('\0') || rel.split(/[\\/]/).some((s) => s.startsWith('.') && s !== '' )) {
      throw new HttpError(404, 'No encontrado.');
    }
    let file = resolve(root, `.${rel.startsWith('/') ? rel : `/${rel}`}`);
    if (file !== root && !file.startsWith(root + sep)) throw new HttpError(404, 'No encontrado.');
    let info = await stat(file).catch(() => null);
    if (info?.isDirectory()) { file = join(file, 'index.html'); info = await stat(file).catch(() => null); }
    if (!info?.isFile()) {
      if (extname(rel)) throw new HttpError(404, 'No encontrado.');
      file = join(root, 'index.html');
      info = await stat(file).catch(() => null);
      if (!info?.isFile()) throw new HttpError(404, 'No encontrado.');
    }
    const ext = extname(file).toLowerCase();
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      ...SECURITY_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) await api(req, res, url);
      else await serveStatic(req, res, url.pathname);
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      if (error instanceof HttpError) {
        const headers = error.status === 413 ? { Connection: 'close' } : {};
        send(res, error.status, { error: error.message, ...error.extra }, headers);
      } else {
        console.error('Error interno:', error?.name);
        send(res, 500, { error: 'Ocurrió un error interno.' });
      }
    }
  }

  return { handler, db, close: () => db.close() };
}
