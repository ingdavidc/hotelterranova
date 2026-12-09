import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { SprayCan } from 'lucide-react';
import { useAdmin } from './AdminContext.js';
import { canEditHousekeeping, housekeepingQueue, roomStatusList } from './roles.js';

const STATUS_LABEL = { disponible: 'Libre', ocupada: 'Ocupada', mantenimiento: 'Mantenimiento' };

// Tarjeta operativa: solo número, tipo, ocupación y aseo (sin datos del huésped ni cobros).
function RoomCard({ room, canEdit, onSet, showReady = false }) {
  const dirty = room.cleanStatus === 'sucia';
  const next = dirty ? 'limpia' : 'sucia';
  return (
    <li className={`room-admin-card status-${room.status} ${dirty ? 'clean-sucia' : ''}`}>
      <div className="room-card-header">
        <h3>Hab. {room.id}</h3>
        <span className="room-type">{room.type}</span>
      </div>
      <p className="text-sm">
        Ocupación: <strong>{STATUS_LABEL[room.status] ?? room.status}</strong>
        {canEdit && dirty && room.status === 'ocupada' && ' · coordine el acceso con recepción'}
      </p>
      <p className="text-sm">Aseo: <strong>{dirty ? 'Sucia' : 'Limpia'}</strong></p>
      {showReady && room.status === 'disponible' && (
        <p className={`text-sm font-bold ${dirty ? 'text-red' : 'text-green'}`}>
          {dirty ? 'Pendiente de aseo' : 'Lista para ingreso'}
        </p>
      )}
      {canEdit && (
        <button
          type="button"
          className={`admin-btn ${dirty ? 'admin-btn-primary' : ''} mt-2`}
          onClick={() => onSet(room.id, next)}
          aria-label={`Marcar habitación ${room.id} como ${next}`}
        >
          {dirty ? 'Marcar limpia' : 'Marcar sucia'}
        </button>
      )}
    </li>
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

/** Aseo pendiente: solo sucias, libres primero; permite marcar limpias. */
export default function Housekeeping() {
  const { profile } = useOutletContext();
  const { rooms, notice, canEdit, setCleanStatus } = useCleaning(profile);
  const queue = housekeepingQueue(rooms);
  return (
    <div className="admin-panel">
      <div className="admin-panel-header">
        <h2><SprayCan size={20} aria-hidden="true" /> Aseo pendiente ({queue.length})</h2>
      </div>
      <p className="text-sm text-gray">Las habitaciones libres van primero; las ocupadas requieren coordinar el acceso.</p>
      <div role="status" className="text-green">{notice}</div>
      {queue.length === 0 ? (
        <p className="text-gray">No hay habitaciones pendientes de aseo.</p>
      ) : (
        <ul className="rooms-grid room-worklist">
          {queue.map(room => <RoomCard key={room.id} room={room} canEdit={canEdit} onSet={setCleanStatus} />)}
        </ul>
      )}
    </div>
  );
}

/** Estado de habitaciones: lista íntegra con cambio de estado de aseo. */
export function RoomStatus() {
  const { profile } = useOutletContext();
  const { rooms, notice, canEdit, setCleanStatus } = useCleaning(profile);
  return (
    <div className="admin-panel">
      <div className="admin-panel-header"><h2>Estado de habitaciones</h2></div>
      <div role="status" className="text-green">{notice}</div>
      <ul className="rooms-grid room-worklist">
        {roomStatusList(rooms).map(room => <RoomCard key={room.id} room={room} canEdit={canEdit} onSet={setCleanStatus} />)}
      </ul>
    </div>
  );
}

/** Disponibilidad (Recepción): solo lectura; se actualiza al marcar limpias desde aseo. */
export function Availability() {
  const { rooms } = useAdmin();
  return (
    <div className="admin-panel">
      <div className="admin-panel-header"><h2>Disponibilidad</h2></div>
      <ul className="rooms-grid room-worklist">
        {roomStatusList(rooms).map(room => <RoomCard key={room.id} room={room} showReady />)}
      </ul>
    </div>
  );
}
