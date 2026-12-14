import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROFILES, PROFILE_IDS, DEFAULT_PROFILE, PROFILE_STORAGE_KEY, resolveProfile, canAccess, homePath,
  canEditHousekeeping, navigationFor, loadProfile, saveProfile, housekeepingQueue, roomStatusList,
} from './roles.js';

test('existen exactamente tres perfiles', () => {
  assert.deepEqual(PROFILE_IDS, ['admin', 'reception', 'housekeeping']);
  assert.deepEqual(Object.values(PROFILES).map((p) => p.label), ['Administración', 'Recepción', 'Personal de aseo']);
});

test('cada perfil tiene su inicio', () => {
  assert.equal(homePath('admin'), '/admin');
  assert.equal(homePath('reception'), '/admin/reception');
  assert.equal(homePath('housekeeping'), '/admin/housekeeping');
});

test('administración accede a todos los módulos', () => {
  for (const p of ['/admin', '/admin/rooms', '/admin/inventory', '/admin/website', '/admin/reception',
    '/admin/departures', '/admin/availability', '/admin/cash', '/admin/housekeeping', '/admin/housekeeping/rooms']) {
    assert.equal(canAccess('admin', p), true, p);
  }
});

test('recepción solo accede a sus módulos', () => {
  for (const p of ['/admin/reception', '/admin/departures', '/admin/availability', '/admin/cash', '/admin/reception/']) {
    assert.equal(canAccess('reception', p), true, p);
  }
  for (const p of ['/admin', '/admin/rooms', '/admin/inventory', '/admin/website', '/admin/housekeeping', '/admin/nada']) {
    assert.equal(canAccess('reception', p), false, p);
  }
});

test('aseo solo accede a aseo y estado de habitaciones', () => {
  assert.equal(canAccess('housekeeping', '/admin/housekeeping'), true);
  assert.equal(canAccess('housekeeping', '/admin/housekeeping/rooms'), true);
  for (const p of ['/admin', '/admin/reception', '/admin/departures', '/admin/availability', '/admin/cash', '/admin/rooms']) {
    assert.equal(canAccess('housekeeping', p), false, p);
  }
});

test('perfil inválido se resuelve al predeterminado', () => {
  for (const v of [undefined, null, '', 'root', 'constructor', '__proto__', 42, {}]) {
    assert.equal(resolveProfile(v), DEFAULT_PROFILE);
    assert.equal(canAccess(v, '/admin'), false);
  }
  assert.equal(resolveProfile('reception'), 'reception');
});

test('permisos de edición de aseo', () => {
  assert.equal(canEditHousekeeping('housekeeping'), true);
  assert.equal(canEditHousekeeping('admin'), true);
  assert.equal(canEditHousekeeping('reception'), false);
  assert.equal(canEditHousekeeping('invalido'), false);
});

test('navegación: administración separa operación propia', () => {
  const [own, op] = navigationFor('admin');
  assert.deepEqual(own.items.map((m) => m.label), ['Tablero', 'Habitaciones', 'Inventario', 'Gestor web']);
  assert.equal(op.items.length, 6);
  assert.equal(navigationFor('reception')[0].items.length, 4);
});

test('personal, turnos globales y actividad solo están disponibles para Administración con sesión', () => {
  for (const path of ['/admin/staff', '/admin/shifts', '/admin/team-activity']) {
    assert.equal(canAccess('admin', path), false);
    assert.equal(canAccess('admin', path, { managed: true }), true);
    for (const role of ['reception', 'housekeeping']) assert.equal(canAccess(role, path, { managed: true }), false);
  }
  for (const role of PROFILE_IDS) {
    assert.equal(canAccess(role, '/admin/my-shifts', { managed: true }), true);
    assert.equal(canAccess(role, '/admin/account', { managed: true }), true);
  }
});

test('preferencia de perfil en almacenamiento tolera valores inválidos y fallos', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(loadProfile(storage), DEFAULT_PROFILE);
  saveProfile(storage, 'housekeeping');
  assert.equal(loadProfile(storage), 'housekeeping');
  store.set(PROFILE_STORAGE_KEY, 'hacker');
  assert.equal(loadProfile(storage), DEFAULT_PROFILE);
  const broken = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('bloqueado'); } };
  assert.equal(loadProfile(broken), DEFAULT_PROFILE);
  assert.doesNotThrow(() => saveProfile(broken, 'reception'));
  assert.equal(loadProfile(undefined), DEFAULT_PROFILE);
});

test('cola de aseo: solo sucias, libres primero y sin datos del huésped', () => {
  const rooms = [
    { id: 3, type: 'Doble', status: 'ocupada', cleanStatus: 'sucia', guest: 'Ana', guestDetails: { phone: '1' }, amountPaid: 5 },
    { id: 10, type: 'Sencilla', status: 'disponible', cleanStatus: 'sucia' },
    { id: 2, type: 'Sencilla', status: 'disponible', cleanStatus: 'limpia' },
    { id: 4, type: 'Doble', status: 'disponible', cleanStatus: 'sucia' },
    { id: 1, type: 'Doble', status: 'mantenimiento', cleanStatus: 'sucia' },
  ];
  const queue = housekeepingQueue(rooms);
  assert.deepEqual(queue.map((r) => r.id), [4, 10, 3, 1]);
  assert.deepEqual(Object.keys(queue[2]).sort(), ['cleanStatus', 'id', 'status', 'type']);
  assert.deepEqual(housekeepingQueue(undefined), []);
});

test('lista de estado de habitaciones es íntegra y ordenada', () => {
  const list = roomStatusList([{ id: 10, guest: 'x' }, { id: 2 }]);
  assert.deepEqual(list.map((r) => r.id), [2, 10]);
  assert.equal('guest' in list[1], false);
});

test('Asistente WhatsApp: solo Administración con sesión real', () => {
  assert.equal(canAccess('admin', '/admin/assistant', { managed: true }), true);
  assert.equal(canAccess('admin', '/admin/assistant'), false);
  for (const profile of ['reception', 'housekeeping']) assert.equal(canAccess(profile, '/admin/assistant', { managed: true }), false);
});

test('Reporte de huéspedes: Recepción y Administración, solo con sesión', () => {
  for (const role of ['admin', 'reception']) {
    assert.equal(canAccess(role, '/admin/guest-reports', { managed: true }), true);
    assert.equal(canAccess(role, '/admin/guest-reports'), false);
  }
  assert.equal(canAccess('housekeeping', '/admin/guest-reports', { managed: true }), false);
});

test('WhatsApp: la bandeja es de Recepción y Administración; la conexión y el QR solo de Administración', () => {
  for (const role of ['admin', 'reception']) {
    assert.equal(canAccess(role, '/admin/inbox', { managed: true }), true);
    assert.equal(canAccess(role, '/admin/inbox'), false);
  }
  assert.equal(canAccess('housekeeping', '/admin/inbox', { managed: true }), false);
  assert.equal(canAccess('admin', '/admin/whatsapp', { managed: true }), true);
  for (const role of ['reception', 'housekeeping']) assert.equal(canAccess(role, '/admin/whatsapp', { managed: true }), false);
});
