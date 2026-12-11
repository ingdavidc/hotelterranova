// Datos que el asistente de WhatsApp comparte con los huéspedes. Lo usan el Gestor del asistente,
// el gateway de Pages y sus pruebas. Un campo vacío significa "recepción lo confirma": nunca se inventa.

export const ASSISTANT_TEXT = {
  receptionPhone: { label: 'Teléfono o WhatsApp de recepción', max: 40 },
  address: { label: 'Dirección', max: 120 },
  city: { label: 'Ciudad', max: 80 },
  howToArrive: { label: 'Cómo llegar', max: 600, long: true },
  checkIn: { label: 'Hora de entrada (check-in)', max: 40 },
  checkOut: { label: 'Hora de salida (check-out)', max: 40 },
};

export const ASSISTANT_LISTS = {
  services: { label: 'Servicios del hotel', max: 80, items: 20 },
  paymentMethods: { label: 'Medios de pago', max: 40, items: 12 },
};

export const ASSISTANT_POLICIES = {
  reservation: 'Cómo se confirma una reserva (anticipo, plazo)',
  cancellation: 'Cancelación',
  children: 'Niños',
  pets: 'Mascotas',
  smoking: 'Fumar',
};
export const POLICY_MAX = 600;

export const emptyAssistant = () => ({
  ...Object.fromEntries(Object.keys(ASSISTANT_TEXT).map(key => [key, ''])),
  ...Object.fromEntries(Object.keys(ASSISTANT_LISTS).map(key => [key, []])),
  policies: Object.fromEntries(Object.keys(ASSISTANT_POLICIES).map(key => [key, ''])),
});

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function text(value, label, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error(label + ': debe ser texto.');
  const clean = value.replace(/\r\n?/g, '\n').trim();
  if (clean.length > max) throw new Error(label + ': máximo ' + max + ' caracteres.');
  return clean;
}

function onlyKeys(object, allowed, label) {
  const extra = Object.keys(object).find(key => !allowed.includes(key));
  if (extra) throw new Error(label + ': el campo «' + extra + '» no se admite.');
}

/** Devuelve una copia limpia y completa, o lanza Error con un mensaje para el usuario. */
export function validateAssistant(input) {
  if (!isObject(input)) throw new Error('Los datos del asistente no son válidos.');
  onlyKeys(input, [...Object.keys(ASSISTANT_TEXT), ...Object.keys(ASSISTANT_LISTS), 'policies'], 'Datos del asistente');
  const out = emptyAssistant();
  for (const [key, field] of Object.entries(ASSISTANT_TEXT)) out[key] = text(input[key], field.label, field.max);
  for (const [key, field] of Object.entries(ASSISTANT_LISTS)) {
    const list = input[key] ?? [];
    if (!Array.isArray(list)) throw new Error(field.label + ': debe ser una lista.');
    const items = list.map(item => text(item, field.label, field.max)).filter(Boolean);
    if (items.length > field.items) throw new Error(field.label + ': máximo ' + field.items + ' elementos.');
    if (new Set(items.map(item => item.toLowerCase())).size !== items.length) throw new Error(field.label + ': hay elementos repetidos.');
    out[key] = items;
  }
  const policies = input.policies ?? {};
  if (!isObject(policies)) throw new Error('Las políticas no son válidas.');
  onlyKeys(policies, Object.keys(ASSISTANT_POLICIES), 'Políticas');
  for (const [key, label] of Object.entries(ASSISTANT_POLICIES)) out.policies[key] = text(policies[key], 'Política de ' + label.toLowerCase(), POLICY_MAX);
  return out;
}
