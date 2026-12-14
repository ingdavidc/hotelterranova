import { History, RefreshCw } from 'lucide-react';
import { useStaffResource } from './staffResource.js';
import { EmptyState, SectionHeading } from './ui.jsx';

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
  'stay.late_waived': 'Día de más no cobrado',
  'stay.extended': 'Estadía extendida',
  'stay.moved': 'Cambio de habitación',
};
const actionTone = action => action === 'staff.deactivate' || action === 'shift.cancel' ? 'is-bad'
  : action.startsWith('shift.') || action === 'stay.extended' || action === 'stay.moved' ? 'is-info'
    : action.includes('password') || action === 'staff.role' || action === 'stay.late_waived' ? 'is-warn' : 'is-ok';

export default function StaffAudit() {
  const { data, loading, error, refresh } = useStaffResource('/audit');
  const entries = data?.events || [];

  return (
    <section className="admin-panel">
      <SectionHeading icon={History} title="Actividad del equipo" description="Cambios en personal y turnos, y en estadías · hora de Bogotá">
        <button type="button" className="admin-btn" onClick={refresh}>
          <RefreshCw size={16} aria-hidden="true" /> Actualizar
        </button>
      </SectionHeading>
      {loading && <p role="status">Cargando actividad…</p>}
      {error && <p className="text-red" role="alert">{error}</p>}
      {data && entries.length === 0 && <EmptyState icon={History} title="Todavía no hay cambios en personal o turnos." />}
      {entries.length > 0 && (
        <div className="admin-table-scroll" role="region" aria-label="Actividad de personal y turnos" tabIndex={0}>
          <table className="admin-table audit-table">
            <thead><tr><th>Fecha y hora</th><th>Realizado por</th><th>Acción</th><th>Ficha, turno o estadía</th></tr></thead>
            <tbody>
              {entries.map(entry => (
                <tr key={entry.id}>
                  <td>{formatDate.format(new Date(entry.at))}</td><td><strong>{entry.actorName}</strong></td>
                  <td><span className={`tag ${actionTone(entry.action)}`}>{actionLabels[entry.action] || entry.action}</span></td>
                  <td>{entry.targetName || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
