import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import AdminDialog from './AdminDialog';
import { hotelDate } from './cash.js';
import { PROFILES } from './roles.js';
import { staffRequest } from './staffApi.js';
import { useStaffResource } from './staffResource.js';

const dateDisplay = new Intl.DateTimeFormat('es-CO', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function addDays(day, count) {
  const value = new Date(day + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}

function shiftDate(value) {
  return dateDisplay.format(new Date(value.slice(0, 10) + 'T12:00:00Z')) + ' · ' + value.slice(11, 16);
}

function ShiftEditor({ shift, employees, day, onCancel, onSaved }) {
  const [form, setForm] = useState(() => ({
    employeeId: String(shift?.employeeId ?? employees[0]?.id ?? ''),
    startsAt: shift?.startsAt ?? day + 'T08:00',
    endsAt: shift?.endsAt ?? day + 'T16:00',
    notes: shift?.notes || '',
  }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const change = event => {
    const { name, value } = event.target;
    setForm(current => ({ ...current, [name]: value }));
  };

  async function save(event) {
    event.preventDefault();
    if (form.endsAt <= form.startsAt) {
      setError('La fecha y hora de fin debe ser posterior al inicio.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const employee = employees.find(person => String(person.id) === form.employeeId);
      if (!employee) throw new Error('Selecciona una persona activa para asignar el turno.');
      await staffRequest(shift ? '/shifts/' + shift.id : '/shifts', {
        method: shift ? 'PATCH' : 'POST',
        body: { ...form, employeeId: employee.id },
      });
      onSaved(shift ? 'Turno actualizado.' : 'Turno programado.');
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  }

  return (
    <AdminDialog title={shift ? 'Editar turno' : 'Programar turno'} onCancel={() => !busy && onCancel()}>
      <form className="mt-3" onSubmit={save}>
        <div className="form-group">
          <label htmlFor="shift-person">Persona</label>
          <select id="shift-person" name="employeeId" className="admin-select" required value={form.employeeId} onChange={change}>
            <option value="">Selecciona a una persona</option>
            {employees.map(person => <option key={person.id} value={person.id}>{person.name} · {PROFILES[person.role].label}</option>)}
          </select>
        </div>
        <div className="grid-2-cols gap-2">
          <div className="form-group">
            <label htmlFor="shift-start">Fecha y hora de inicio</label>
            <input id="shift-start" name="startsAt" type="datetime-local" className="admin-input" required value={form.startsAt} onChange={change} />
          </div>
          <div className="form-group">
            <label htmlFor="shift-end">Fecha y hora de fin</label>
            <input id="shift-end" name="endsAt" type="datetime-local" className="admin-input" required value={form.endsAt} onChange={change} />
          </div>
        </div>
        <div className="form-group">
          <label htmlFor="shift-notes">Instrucciones (opcional)</label>
          <textarea id="shift-notes" name="notes" className="admin-input" maxLength={300} rows={3}
            value={form.notes} onChange={change} placeholder="Ej. Recibir el turno en recepción" />
        </div>
        {error && <p className="text-red mb-2" role="alert">{error}</p>}
        <div className="admin-dialog-actions">
          <button type="button" className="admin-btn staff-secondary" onClick={onCancel} disabled={busy}>Cerrar</button>
          <button type="submit" className="admin-btn admin-btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar turno'}</button>
        </div>
      </form>
    </AdminDialog>
  );
}

function ShiftStatusDialog({ shift, onCancel, onSaved }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const restore = shift.cancelled;
  const action = restore ? 'Restaurar turno' : 'Cancelar turno';

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      await staffRequest('/shifts/' + shift.id, { method: 'PATCH', body: { cancelled: !restore } });
      onSaved(restore ? 'Turno restaurado.' : 'Turno cancelado.');
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  }

  return (
    <AdminDialog title={action} onCancel={() => !busy && onCancel()}>
      <p className="mt-3">Turno de {shift.employeeName} · {shiftDate(shift.startsAt)}</p>
      {error && <p className="text-red mt-2" role="alert">{error}</p>}
      <div className="admin-dialog-actions">
        <button type="button" className="admin-btn staff-secondary" onClick={onCancel} disabled={busy}>Cerrar</button>
        <button type="button" className={`admin-btn ${restore ? 'admin-btn-primary' : 'admin-btn-danger'}`} onClick={confirm} disabled={busy}>
          {busy ? 'Guardando…' : action}
        </button>
      </div>
    </AdminDialog>
  );
}

export default function StaffShifts({ personal = false }) {
  const [from, setFrom] = useState(() => hotelDate(Date.now()));
  const [to, setTo] = useState(() => addDays(hotelDate(Date.now()), 6));
  const [filter, setFilter] = useState('');
  const [includeCancelled, setIncludeCancelled] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');
  const rangeValid = Boolean(from && to && from <= to);
  const endpoint = personal ? '/me/shifts' : '/shifts';
  const schedule = useStaffResource(rangeValid ? endpoint + '?' + new URLSearchParams({ from, to }) : null);
  const directory = useStaffResource(personal ? null : '/staff');
  const allEmployees = directory.data?.staff || [];
  const activeEmployees = allEmployees.filter(person => person.active);
  const shifts = (schedule.data?.shifts || []).filter(shift =>
    (!filter || String(shift.employeeId) === filter) && (includeCancelled || !shift.cancelled)
  );

  function moveRange(days) {
    setFrom(addDays(from, days));
    setTo(addDays(to, days));
  }

  function saved(message) {
    setDialog(null);
    setNotice(message);
    schedule.refresh();
  }

  return (
    <section className="admin-panel">
      <div className="admin-panel-header staff-heading">
        <div>
          <h2>{personal ? 'Mis turnos' : 'Turnos del equipo'}</h2>
          <p className="text-sm text-gray">Horario de Bogotá</p>
        </div>
        {!personal && (
          <button type="button" className="admin-btn admin-btn-primary staff-action"
            disabled={activeEmployees.length === 0 || !rangeValid} onClick={() => setDialog({ kind: 'edit' })}>
            <Plus size={18} aria-hidden="true" /> Programar turno
          </button>
        )}
      </div>
      <div className="staff-filters">
        <div className="form-group">
          <label htmlFor="shift-from">Desde</label>
          <input type="date" id="shift-from" className="admin-input" value={from} onChange={event => setFrom(event.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="shift-to">Hasta</label>
          <input type="date" id="shift-to" className="admin-input" value={to} onChange={event => setTo(event.target.value)} />
        </div>
        {!personal && (
          <div className="form-group">
            <label htmlFor="shift-filter">Persona</label>
            <select id="shift-filter" className="admin-select" value={filter} onChange={event => setFilter(event.target.value)}>
              <option value="">Todo el equipo</option>
              {allEmployees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </div>
        )}
      </div>
      <div className="staff-controls">
        <button type="button" className="admin-btn staff-secondary staff-action" disabled={!rangeValid} onClick={() => moveRange(-7)}>
          <ChevronLeft size={16} aria-hidden="true" /> 7 días antes
        </button>
        <button type="button" className="admin-btn staff-secondary staff-action" disabled={!rangeValid} onClick={() => moveRange(7)}>
          7 días después <ChevronRight size={16} aria-hidden="true" />
        </button>
        <label className="staff-action"><input type="checkbox" checked={includeCancelled} onChange={event => setIncludeCancelled(event.target.checked)} /> Mostrar cancelados</label>
      </div>
      <p className="text-green mt-2" role="status">{notice}</p>
      {!rangeValid && <p className="text-red" role="alert">Ingresa un rango de fechas válido.</p>}
      {directory.error && <p className="text-red" role="alert">{directory.error} <button className="admin-btn" onClick={directory.refresh}>Reintentar</button></p>}
      {schedule.error && <p className="text-red" role="alert">{schedule.error} <button className="admin-btn" onClick={schedule.refresh}>Reintentar</button></p>}
      {schedule.loading && <p role="status">Cargando turnos…</p>}
      {rangeValid && !schedule.loading && !schedule.error && shifts.length === 0 && <p className="text-gray mt-2">No hay turnos para este período.</p>}
      <ul className="staff-grid">
        {shifts.map(shift => (
          <li className="staff-card" key={shift.id}>
            <div className="staff-card-header">
              <CalendarDays size={20} aria-hidden="true" />
              <h3>{personal ? PROFILES[shift.role]?.label || 'Turno' : shift.employeeName}</h3>
              {shift.cancelled && <span className="staff-status">Cancelado</span>}
            </div>
            {!personal && <p className="text-sm text-gray">{PROFILES[shift.role]?.label}</p>}
            <dl className="staff-card-times">
              <div><dt>Inicio</dt><dd>{shiftDate(shift.startsAt)}</dd></div>
              <div><dt>Fin</dt><dd>{shiftDate(shift.endsAt)}</dd></div>
            </dl>
            {shift.notes && <p>{shift.notes}</p>}
            {!personal && !shift.cancelled && (
              <div className="staff-controls mt-2">
                <button type="button" className="admin-btn staff-secondary" onClick={() => setDialog({ kind: 'edit', shift })}
                  aria-label={'Editar turno de ' + shift.employeeName}>Editar</button>
                <button type="button" className="admin-btn staff-secondary" onClick={() => setDialog({ kind: 'status', shift })}
                  aria-label={'Cancelar turno de ' + shift.employeeName}>Cancelar turno</button>
              </div>
            )}
            {!personal && shift.cancelled && (
              <button type="button" className="admin-btn staff-secondary mt-2" onClick={() => setDialog({ kind: 'status', shift })}
                aria-label={'Restaurar turno de ' + shift.employeeName}>Restaurar turno</button>
            )}
          </li>
        ))}
      </ul>
      {dialog?.kind === 'edit' && <ShiftEditor shift={dialog.shift} employees={activeEmployees} day={from}
        onCancel={() => setDialog(null)} onSaved={saved} />}
      {dialog?.kind === 'status' && <ShiftStatusDialog shift={dialog.shift} onCancel={() => setDialog(null)} onSaved={saved} />}
    </section>
  );
}
