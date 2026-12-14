/** El piso sale del número de la habitación: 201 es segundo piso, 305 tercero, 1002 décimo. */
const NAMES = ['Primer', 'Segundo', 'Tercer', 'Cuarto', 'Quinto', 'Sexto', 'Séptimo', 'Octavo', 'Noveno', 'Décimo'];

const codeOf = room => String(room.code ?? room.id);

/** Número de piso, o null si el código no empieza por un número de piso (por ejemplo «Suite»). */
export function floorOf(code) {
  const digits = /^\D*(\d+)/.exec(String(code))?.[1];
  if (!digits) return null;
  return Number(digits.length > 3 ? digits.slice(0, -2) : digits[0]) || null;
}

export const floorName = floor => floor === null ? 'Otras habitaciones'
  : NAMES[floor - 1] ? NAMES[floor - 1] + ' piso' : 'Piso ' + floor;

/**
 * Agrupa por piso, de abajo hacia arriba, y ordena por número dentro de cada uno.
 * Con `keepOrder` respeta el orden recibido (por ejemplo, la prioridad de aseo).
 */
export function groupByFloor(rooms, { keepOrder = false } = {}) {
  const floors = new Map();
  for (const room of rooms) {
    const floor = floorOf(codeOf(room));
    floors.set(floor, [...(floors.get(floor) ?? []), room]);
  }
  return [...floors]
    .sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))
    .map(([floor, list]) => ({
      floor, name: floorName(floor),
      rooms: keepOrder ? list : list.sort((a, b) => codeOf(a).localeCompare(codeOf(b), 'es', { numeric: true })),
    }));
}
