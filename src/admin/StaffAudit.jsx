import { useStaffResource } from './staffResource.js';

const formatDate = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' });
const actionLabels = {
  'staff.bootstrap': 'Primera cuenta creada',
  'staff.create': 'Cuenta creada',
  'staff.update': 'Ficha actualizada',
  'staff.role': 'Perfil reasignado',
  'staff.deactivate': 'Cuenta desactivada',
  'staff.reactivate': 'Cuenta reactivada',
  'staff.password_reset': 'Contraseña temporal restablecida',
  'auth.password_change': 'Contraseña cambiada',
  'shift.create': 'Turno programado',
  'shift.update': 'Turno actualizado',
  'shift.cancel': 'Turno cancelado',
  'shift.restore': 'Turno restaurado',
};

export default function StaffAudit() {
  const { data, loading, error, refresh } = useStaffResource('/audit');
  const entries = data?.events || [];

  return (
    <section className="admin-panel">
      <div className="admin-panel-header">
        <h2>Actividad del equipo</h2>
        <button type="button" className="admin-btn staff-secondary" onClick={refresh}>Actualizar</button>
      </div>
      {loading && <p role="status">Cargando actividad…</p>}
      {error && <p className="text-red" role="alert">{error}</p>}
      {data && entries.length === 0 && <p className="text-gray">Todavía no hay cambios en personal o turnos.</p>}
      {entries.length > 0 && (
        <div className="admin-table-scroll" role="region" aria-label="Actividad de personal y turnos" tabIndex={0}>
          <table className="admin-table">
            <thead><tr><th>Fecha y hora</th><th>Realizado por</th><th>Acción</th><th>Ficha o turno</th></tr></thead>
            <tbody>
              {entries.map(entry => (
                <tr key={entry.id}>
                  <td>{formatDate.format(new Date(entry.at))}</td><td>{entry.actorName}</td>
                  <td>{actionLabels[entry.action] || entry.action}</td><td>{entry.targetName || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
