import { useState } from 'react';
import { useAdmin } from './AdminContext.js';
import { BedDouble, Plus, Trash2 } from 'lucide-react';
import { FloorList, RoomStateBadge, RoomSummary } from './RoomState.jsx';
import { EmptyState, SectionHeading } from './ui.jsx';

const roomState = room => room.status === 'mantenimiento' ? 'Fuera de servicio'
  : room.status === 'ocupada' ? 'Ocupada'
    : room.cleanStatus === 'sucia' ? 'Pendiente de aseo' : 'Disponible';

export default function RoomsManager() {
  const { rooms, updateRoomStatus, updateCleanStatus, toggleOnlineStatus, addPhysicalRoom, deletePhysicalRoom } = useAdmin();

  const [newRoomId, setNewRoomId] = useState('');
  const [newRoomType, setNewRoomType] = useState('Estándar');

  const handleAddRoom = (e) => {
    e.preventDefault();
    if (!newRoomId) return;
    const success = addPhysicalRoom({ id: newRoomId, type: newRoomType });
    if (success) {
      setNewRoomId('');
      setNewRoomType('Estándar');
    }
  };

  const handleDelete = (id) => {
    if (window.confirm(`¿Está seguro de eliminar la habitación ${id}?`)) {
      deletePhysicalRoom(id);
    }
  };

  return (
    <div className="admin-rooms-manager">
      <RoomSummary states={rooms.map(roomState)} />
      <section className="admin-panel create-panel">
        <SectionHeading icon={Plus} title="Registrar Nueva Habitación Física" />
        <form className="admin-form" onSubmit={handleAddRoom}>
          <div className="field-row">
            <div className="form-group">
              <label htmlFor="new-room-number">Número de Habitación</label>
              <input id="new-room-number" type="number" className="admin-input" required placeholder="Ej. 401" value={newRoomId} onChange={e=>setNewRoomId(e.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="new-room-type">Tipo de Habitación (Categoría CMS)</label>
              <select id="new-room-type" className="admin-select" value={newRoomType} onChange={e=>setNewRoomType(e.target.value)}>
                <option value="Estándar">Estándar</option>
                <option value="Doble Superior">Doble Superior</option>
                <option value="Suite Principal">Suite Principal</option>
                <option value="Familiar">Familiar</option>
              </select>
            </div>
          </div>
          <button type="submit" className="admin-btn admin-btn-primary">Crear Habitación</button>
        </form>
      </section>

      <section className="admin-panel">
        <SectionHeading icon={BedDouble} title="Estado de Habitaciones Físicas" />
        {rooms.length === 0 && (
          <EmptyState icon={BedDouble} title="Aún no hay habitaciones">Registra la primera con el formulario de arriba.</EmptyState>
        )}
        <FloorList rooms={rooms} className="staff-grid" stateOf={roomState}>
          {room => (
            <li key={room.id} className={`staff-card ${room.cleanStatus === 'sucia' ? 'is-alert' : ''}`}>
              <div className="card-top">
                <h3 className="room-number"><small>Hab.</small> {room.id}</h3>
                <RoomStateBadge state={roomState(room)} />
              </div>
              <p className="room-tile-type">{room.type}</p>

              <div className="card-controls">
                <div className="control-group">
                  <label htmlFor={`room-status-${room.id}`}>Ocupación</label>
                  <select 
                    id={`room-status-${room.id}`}
                    value={room.status}
                    onChange={(e) => updateRoomStatus(room.id, e.target.value)}
                    className="admin-select"
                  >
                    <option value="disponible">Disponible</option>
                    <option value="ocupada">Ocupada</option>
                    <option value="mantenimiento">Mantenimiento</option>
                  </select>
                </div>

                <div className="control-group">
                  <label htmlFor={`room-clean-${room.id}`}>Aseo</label>
                  <select 
                    id={`room-clean-${room.id}`}
                    value={room.cleanStatus}
                    onChange={(e) => updateCleanStatus(room.id, e.target.value)}
                    className="admin-select"
                  >
                    <option value="limpia">Limpia</option>
                    <option value="sucia">Sucia</option>
                  </select>
                </div>

                <div className="control-group">
                  <label htmlFor={`room-online-${room.id}`}>Reserva en línea</label>
                  <label className="switch">
                    <input 
                      id={`room-online-${room.id}`}
                      type="checkbox" 
                      checked={room.isOnline} 
                      onChange={() => toggleOnlineStatus(room.id)}
                    />
                    <span className="slider round"></span>
                  </label>
                  <span className={`status-text ${room.isOnline ? 'text-green' : 'text-red'}`}>
                    {room.isOnline ? 'Activa' : 'Bloqueada'}
                  </span>
                </div>
              </div>

              <button type="button" className="admin-btn admin-btn-remove" onClick={() => handleDelete(room.id)}>
                <Trash2 size={16} aria-hidden="true" /> Eliminar
              </button>
            </li>
          )}
        </FloorList>
      </section>
    </div>
  );
}
