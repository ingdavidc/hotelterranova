export const ROLES = ['admin', 'reception', 'housekeeping'];

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const badRequest = (message) => new HttpError(400, message);

function hasControlCharacter(value) {
  return [...value].some(character => {
    const code = character.charCodeAt(0);
    return (code < 32 && !['\t', '\n', '\r'].includes(character)) || code === 127;
  });
}

export function cleanText(value, label, { min = 0, max = 80, multiline = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw badRequest(`${label} no es válido.`);
  let text = value.trim();
  if (!multiline) text = text.replace(/\s+/g, ' ');
  if (hasControlCharacter(text)) {
    throw badRequest(`${label} contiene caracteres no permitidos.`);
  }
  if (text.length < min) throw badRequest(`${label} es obligatorio.`);
  if (text.length > max) throw badRequest(`${label} no puede superar ${max} caracteres.`);
  return text;
}

export function normalizeUsername(value) {
  if (typeof value !== 'string') throw badRequest('El usuario no es válido.');
  const username = value.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    throw badRequest('El usuario debe tener de 3 a 32 caracteres: letras, números, punto, guion o guion bajo.');
  }
  return username;
}

// Valor compartido por servidor y formularios (alta, reset, primer cambio y Mi cuenta).
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 128;

export function checkPassword(value, label = 'La contraseña') {
  if (typeof value !== 'string') throw badRequest(`${label} no es válida.`);
  if (value.length < PASSWORD_MIN || value.length > PASSWORD_MAX) {
    throw badRequest(`${label} debe tener entre ${PASSWORD_MIN} y ${PASSWORD_MAX} caracteres.`);
  }
  if (value.trim().length === 0) throw badRequest(`${label} no es válida.`);
  return value;
}

export function checkRole(value) {
  if (!ROLES.includes(value)) throw badRequest('El perfil no es válido.');
  return value;
}

export function isValidDate(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

export function isValidLocalDateTime(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value);
  return Boolean(m) && isValidDate(m[1]) && Number(m[2]) < 24 && Number(m[3]) < 60;
}

// Minutos desde epoch tratando la hora local de Bogotá como reloj fijo (sin DST).
export function localMinutes(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000;
}
