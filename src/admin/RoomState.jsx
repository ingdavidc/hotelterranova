import { BedDouble, CircleCheck, SprayCan, Wrench } from 'lucide-react';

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

/** Conteo por estado; `states` es la lista de estados de las habitaciones mostradas. */
export function RoomSummary({ states }) {
  return (
    <dl className="metric-grid" aria-label="Resumen de habitaciones">
      {Object.entries(STATES).map(([state, { tone, plural, Icon }]) => (
        <div className={`metric tone-${tone}`} key={state}>
          <dt><Icon size={16} aria-hidden="true" /> {plural}</dt>
          <dd>{states.filter(item => item === state).length}</dd>
        </div>
      ))}
    </dl>
  );
}
