import { BedDouble, CircleCheck, SprayCan, Wrench } from 'lucide-react';
import { groupByFloor } from './floors.js';

// Un mismo texto de estado alimenta las tarjetas y los indicadores.
const STATES = {
  Disponible: { tone: 'available', plural: 'Disponibles', Icon: CircleCheck },
  Ocupada: { tone: 'occupied', plural: 'Ocupadas', Icon: BedDouble },
  'Pendiente de aseo': { tone: 'dirty', plural: 'Pendientes de aseo', Icon: SprayCan },
  'Fuera de servicio': { tone: 'off', plural: 'Fuera de servicio', Icon: Wrench },
};

export function RoomStateBadge({ state }) {
  const { tone, Icon } = STATES[state];
  return (
    <span className={`room-state tone-${tone}`}>
      <Icon size={14} aria-hidden="true" /> {state}
    </span>
  );
}

/** Tarjeta de habitación: número visible, tipo y estado; el detalle va en `children`. */
export function RoomTile({ number, type, state, children }) {
  return (
    <li className={`room-tile tone-${STATES[state].tone}`}>
      <h3 className="room-number"><small>Hab.</small> {number}</h3>
      <p className="room-tile-type">{type}</p>
      <RoomStateBadge state={state} />
      {children}
    </li>
  );
}

/**
 * Habitaciones separadas por piso. `children` dibuja cada una y `stateOf`, si se pasa,
 * agrega al encabezado cuántas están disponibles.
 */
export function FloorList({ rooms, className = 'room-grid', as: List = 'ul', keepOrder, stateOf, children }) {
  const count = (amount, one, many) => amount + ' ' + (amount === 1 ? one : many);
  const free = list => count(list.filter(room => stateOf(room) === 'Disponible').length, 'disponible', 'disponibles');
  return groupByFloor(rooms, { keepOrder }).map(({ floor, name, rooms: list }) => (
    <section className="floor-group" key={name} aria-label={name}>
      <div className="floor-head">
        <span className="floor-number" aria-hidden="true">{floor ?? '·'}</span>
        <h3>{name}</h3>
        <p>{count(list.length, 'habitación', 'habitaciones')}{stateOf && ' · ' + free(list)}</p>
      </div>
      <List className={className}>{list.map(children)}</List>
    </section>
  ));
}

/** Opciones de un `<select>` de habitaciones, agrupadas por piso. */
export function FloorOptions({ rooms, children }) {
  return groupByFloor(rooms).map(({ name, rooms: list }) => (
    <optgroup key={name} label={name}>{list.map(children)}</optgroup>
  ));
}

/** Conteo por estado; `states` es la lista de estados de las habitaciones mostradas. */
export function RoomSummary({ states, children }) {
  return (
    <dl className="metric-grid" aria-label="Resumen de habitaciones">
      {Object.entries(STATES).map(([state, { tone, plural, Icon }]) => (
        <div className={`metric tone-${tone}`} key={state}>
          <dt><Icon size={16} aria-hidden="true" /> {plural}</dt>
          <dd>{states.filter(item => item === state).length}</dd>
        </div>
      ))}
      {children}
    </dl>
  );
}
