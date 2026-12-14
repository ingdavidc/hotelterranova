export const DEFAULT_PROFILE = 'admin';
export const PROFILE_STORAGE_KEY = 'terranova-demo-profile';

// group: 'admin' = operación propia de Administración; 'operation' = módulos de recepción y aseo.
export const MODULES = {
  dashboard: { path: '/admin', label: 'Tablero', group: 'admin' },
  rooms: { path: '/admin/rooms', label: 'Habitaciones', group: 'admin' },
  prices: { path: '/admin/prices', label: 'Precios', group: 'admin', managed: true },
  inventory: { path: '/admin/inventory', label: 'Inventario', group: 'admin' },
  website: { path: '/admin/website', label: 'Gestor web', group: 'admin' },
  assistant: { path: '/admin/assistant', label: 'Asistente WhatsApp', group: 'admin', managed: true },
  whatsapp: { path: '/admin/whatsapp', label: 'Conexión WhatsApp', group: 'admin', managed: true },
  inbox: { path: '/admin/inbox', label: 'Bandeja WhatsApp', group: 'operation', managed: true },
  staff: { path: '/admin/staff', label: 'Personal', group: 'team', managed: true },
  shifts: { path: '/admin/shifts', label: 'Turnos del equipo', group: 'team', managed: true },
  audit: { path: '/admin/team-activity', label: 'Actividad del equipo', group: 'team', managed: true },
  myShifts: { path: '/admin/my-shifts', label: 'Mis turnos', group: 'team', managed: true },
  account: { path: '/admin/account', label: 'Mi cuenta', group: 'team', managed: true },
  arrivals: { path: '/admin/reception', label: 'Llegadas', group: 'operation' },
  departures: { path: '/admin/departures', label: 'Estadías y salidas', group: 'operation' },
  guestReports: { path: '/admin/guest-reports', label: 'Reporte de huéspedes', group: 'operation', managed: true },
  availability: { path: '/admin/availability', label: 'Disponibilidad', group: 'operation' },
  cash: { path: '/admin/cash', label: 'Caja del día', group: 'operation' },
  housekeeping: { path: '/admin/housekeeping', label: 'Aseo pendiente', group: 'operation' },
  housekeepingRooms: { path: '/admin/housekeeping/rooms', label: 'Estado de habitaciones', group: 'operation' },
};

export const PROFILES = {
  admin: {
    label: 'Administración',
    home: 'dashboard',
    modules: Object.keys(MODULES),
    editHousekeeping: true,
  },
  reception: {
    label: 'Recepción',
    home: 'arrivals',
    modules: ['arrivals', 'inbox', 'departures', 'guestReports', 'availability', 'cash', 'myShifts', 'account'],
    editHousekeeping: false,
  },
  housekeeping: {
    label: 'Personal de aseo',
    home: 'housekeeping',
    modules: ['housekeeping', 'housekeepingRooms', 'myShifts', 'account'],
    editHousekeeping: true,
  },
};

export const PROFILE_IDS = Object.keys(PROFILES);

const isProfile = value => typeof value === 'string' && Object.hasOwn(PROFILES, value);

/** Devuelve un perfil válido; cualquier valor desconocido cae en el predeterminado. */
export function resolveProfile(value) {
  return isProfile(value) ? value : DEFAULT_PROFILE;
}

export const homePath = (profile) => MODULES[PROFILES[resolveProfile(profile)].home].path;

const normalizePath = (pathname) => {
  const clean = String(pathname ?? '').split(/[?#]/)[0].toLowerCase().replace(/\/+$/, '');
  return clean || '/';
};

/** Módulo (id) que corresponde exactamente a la ruta, o null si no existe. */
export function moduleForPath(pathname) {
  const path = normalizePath(pathname);
  return Object.keys(MODULES).find((id) => MODULES[id].path === path) ?? null;
}

/** ¿Puede el perfil abrir esta ruta? Rutas desconocidas se rechazan. */
export function canAccess(profile, pathname, { managed = false } = {}) {
  const id = moduleForPath(pathname);
  return id !== null && isProfile(profile) && PROFILES[profile].modules.includes(id) && (!MODULES[id].managed || managed);
}

export const canEditHousekeeping = profile => isProfile(profile) && PROFILES[profile].editHousekeeping;

/** Secciones de navegación del perfil. Administración separa su operación propia del resto. */
export function navigationFor(profile, { managed = false } = {}) {
  const { modules } = PROFILES[resolveProfile(profile)];
  const items = modules.filter(id => !MODULES[id].managed || managed).map(id => ({ id, ...MODULES[id] }));
  if (resolveProfile(profile) !== 'admin') return [{ title: null, items }];
  return [
    { title: 'Administración', items: items.filter((m) => m.group === 'admin') },
    ...(managed ? [{ title: 'Equipo', items: items.filter(m => m.group === 'team') }] : []),
    { title: 'Operación', items: items.filter((m) => m.group === 'operation') },
  ];
}

// Preferencia no sensible, solo por pestaña (sessionStorage). Tolera almacenamiento ausente o bloqueado.
export function loadProfile(storage) {
  try {
    return resolveProfile(storage?.getItem(PROFILE_STORAGE_KEY));
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function saveProfile(storage, profile) {
  try {
    storage?.setItem(PROFILE_STORAGE_KEY, resolveProfile(profile));
  } catch {
    // Sin almacenamiento: el perfil vive solo en memoria.
  }
}

/**
 * Cola de aseo: solo habitaciones sucias, libres antes que ocupadas, luego por número.
 * Devuelve únicamente campos operativos (sin huésped, documentos, teléfonos ni cobros).
 */
export function housekeepingQueue(rooms) {
  const priority = ['disponible', 'ocupada', 'mantenimiento'];
  return (rooms || [])
    .filter((r) => r.cleanStatus === 'sucia')
    .map((r) => ({ id: r.id, type: r.type, status: r.status, cleanStatus: r.cleanStatus }))
    .sort((a, b) => priority.indexOf(a.status) - priority.indexOf(b.status)
      || String(a.id).localeCompare(String(b.id), 'es', { numeric: true }));
}

/** Lista íntegra de habitaciones con solo campos operativos, ordenada por número. */
export function roomStatusList(rooms) {
  return (rooms || [])
    .map((r) => ({ id: r.id, type: r.type, status: r.status, cleanStatus: r.cleanStatus }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id), 'es', { numeric: true }));
}
