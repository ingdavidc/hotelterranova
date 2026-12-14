import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { CalendarCheck, CircleCheck, ClipboardList, SprayCan } from 'lucide-react';
import { useAdmin } from './AdminContext.js';
import { canEditHousekeeping, housekeepingQueue, roomStatusList } from './roles.js';
import { FloorList, RoomSummary, RoomTile } from './RoomState.jsx';
import { EmptyState, Metric, SectionHeading } from './ui.jsx';

const STATUS_LABEL = { disponible: 'Libre', ocupada: 'Ocupada', mantenimiento: 'Mantenimiento' };

const roomState = room => room.status === 'mantenimiento' ? 'Fuera de servicio'
  : room.status === 'ocupada' ? 'Ocupada'
    : room.cleanStatus === 'sucia' ? 'Pendiente de aseo' : 'Disponible';

// Tarjeta operativa: solo número, tipo, ocupación y aseo (sin datos del huésped ni cobros).
function RoomCard({ room, canEdit, onSet }) {
  const dirty = room.cleanStatus === 'sucia';
  const next = dirty ? 'limpia' : 'sucia';
  return (
    <RoomTile number={room.id} type={room.type} state={roomState(room)}>
      <p>
        Ocupación: <strong>{STATUS_LABEL[room.status] ?? room.status}</strong>
        {canEdit && dirty && room.status === 'ocupada' && ' · coordine el acceso con recepción'}
      </p>
      <p>Aseo: <strong>{dirty ? 'Sucia' : 'Limpia'}</strong></p>
      {canEdit && (
        <button
          type="button"
          className={`admin-btn ${dirty ? 'admin-btn-primary' : ''}`}
          onClick={() => onSet(room.id, next)}
          aria-label={`Marcar habitación ${room.id} como ${next}`}
        >
          {dirty ? 'Marcar limpia' : 'Marcar sucia'}
        </button>
      )}
    </RoomTile>
  );
}

function useCleaning(profile) {
  const { rooms, updateCleanStatus } = useAdmin();
  const [notice, setNotice] = useState('');
  const canEdit = canEditHousekeeping(profile);
  const setCleanStatus = (id, status) => {
    if (!canEdit) return;
    updateCleanStatus(id, status);
    setNotice(`Habitación ${id} marcada como ${status}.`);
  };
  return { rooms, notice, canEdit, setCleanStatus };
}

function CleaningSummary({ rooms }) {
  const dirty = rooms.filter(room => room.cleanStatus === 'sucia').length;
  return (
    <dl className="metric-grid" aria-label="Resumen de aseo">
      <Metric className="tone-dirty" icon={SprayCan} label="Por limpiar" value={dirty} />
      <Metric className="tone-available" icon={CircleCheck} label="Limpias" value={rooms.length - dirty} />
    </dl>
  );
}

/** Aseo pendiente: solo sucias, libres primero; permite marcar limpias. */
export default function Housekeeping() {
  const { profile } = useOutletContext();
  const { rooms, notice, canEdit, setCleanStatus } = useCleaning(profile);
  const queue = housekeepingQueue(rooms);
  return (
    <>
      <CleaningSummary rooms={rooms} />
      <div role="status" className="notice-line">{notice}</div>
      <section className="admin-panel">
        <SectionHeading icon={SprayCan} title={`Aseo pendiente (${queue.length})`}
          description="En cada piso, las habitaciones libres van primero; las ocupadas requieren coordinar el acceso." />
        {queue.length === 0 ? (
          <EmptyState icon={CircleCheck} title="Todo al día">No hay habitaciones pendientes de aseo.</EmptyState>
        ) : (
          <FloorList rooms={queue} keepOrder>
            {room => <RoomCard key={room.id} room={room} canEdit={canEdit} onSet={setCleanStatus} />}
          </FloorList>
        )}
      </section>
    </>
  );
}

/** Estado de habitaciones: lista íntegra con cambio de estado de aseo. */
export function RoomStatus() {
  const { profile } = useOutletContext();
  const { rooms, notice, canEdit, setCleanStatus } = useCleaning(profile);
  return (
    <>
      <CleaningSummary rooms={rooms} />
      <div role="status" className="notice-line">{notice}</div>
      <section className="admin-panel">
        <SectionHeading icon={ClipboardList} title="Estado de habitaciones" />
        {rooms.length === 0 && <EmptyState title="No hay habitaciones en esta lista." />}
        <FloorList rooms={roomStatusList(rooms)} stateOf={roomState}>
          {room => <RoomCard key={room.id} room={room} canEdit={canEdit} onSet={setCleanStatus} />}
        </FloorList>
      </section>
    </>
  );
}

/** Disponibilidad (Recepción): solo lectura; se actualiza al marcar limpias desde aseo. */
export function Availability() {
  const { rooms } = useAdmin();
  return (
    <>
      <RoomSummary states={rooms.map(roomState)} />
      <section className="admin-panel">
        <SectionHeading icon={CalendarCheck} title="Habitaciones" />
        {rooms.length === 0 && <EmptyState title="No hay habitaciones en esta lista." />}
        <FloorList rooms={roomStatusList(rooms)} stateOf={roomState}>
          {room => <RoomCard key={room.id} room={room} />}
        </FloorList>
      </section>
    </>
  );
}
