import { useState } from 'react';
import { CheckCircle, ClipboardList, ExternalLink, IdCard } from 'lucide-react';
import AdminDialog from './AdminDialog';
import { money } from './cashLedger.js';
import { COUNTRIES, FIELD_LABELS, ID_TYPES, REPORTS, canMark, countryName, reportStatus } from './reportStatus.js';
import { staffRequest } from './staffApi.js';
import { useStaffResource } from './staffResource.js';
import { EmptyState, SectionHeading } from './ui.jsx';

const stamp = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
const guestId = guest => guest.stayId + ':' + guest.personKey;

function Field({ name, label, help, ...input }) {
  return (
    <div className="form-group">
      <label htmlFor={'report-' + name}>{label}</label>
      <input id={'report-' + name} className="admin-input" maxLength={80} aria-describedby={help ? 'report-help-' + name : undefined} {...input} />
      {help && <p id={'report-help-' + name} className="text-sm text-gray">{help}</p>}
    </div>
  );
}

function GuestEditor({ guest, holder, mode, today, onCancel, onSaved }) {
  const [form, setForm] = useState(guest.data);
  const [status, setStatus] = useState({ busy: false, error: '' });
  const bind = name => ({ value: form[name], onChange: event => setForm(current => ({ ...current, [name]: event.target.value })) });
  const foreign = form.nationality && form.nationality !== 'CO';

  async function save(event) {
    event.preventDefault();
    setStatus({ busy: true, error: '' });
    try {
      await staffRequest('/guest-reports', { method: 'POST', body: { action: 'save', mode, stayId: guest.stayId, personKey: guest.personKey, ...form } });
      onSaved('Datos guardados.');
    } catch (failure) {
      setStatus({ busy: false, error: failure.message });
    }
  }

  return (
    <AdminDialog title={`Datos para el reporte · Hab. ${guest.roomCode}`} onCancel={() => !status.busy && onCancel()}>
      <form className="mt-3" onSubmit={save}>
        <p className="mb-3">En la ficha: <strong>{guest.name}</strong>. Escribe los datos como aparecen en el documento.</p>
        {holder && (
          <button type="button" className="admin-btn mb-3" onClick={() => setForm(current => ({ ...current,
            nationality: holder.nationality, residence: holder.residence, origin: holder.origin, destination: holder.destination }))}>
            Usar nacionalidad y ciudades del titular
          </button>
        )}
        <div className="field-grid">
          <Field name="first" label="Nombres" {...bind('firstNames')} />
          <Field name="last" label="Apellidos" {...bind('lastNames')} />
          <div className="form-group">
            <label htmlFor="report-type">Tipo de documento</label>
            <select id="report-type" className="admin-select" {...bind('idType')}>
              <option value="">Seleccione</option>
              {Object.entries(ID_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <Field name="number" label="Número de documento" {...bind('idNumber')} maxLength={30} />
          <div className="form-group">
            <label htmlFor="report-country">Nacionalidad</label>
            <select id="report-country" className="admin-select" {...bind('nationality')}>
              <option value="">Seleccione</option>
              {COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </div>
          <Field name="birth" label={'Fecha de nacimiento' + (foreign ? '' : ' (solo extranjeros)')} type="date" min="1900-01-01" max={today} {...bind('birthDate')} />
          <Field name="residence" label="Ciudad de residencia" {...bind('residence')} />
          <Field name="origin" label="Viene de" {...bind('origin')} />
          <Field name="destination" label={'Va hacia' + (foreign ? '' : ' (solo extranjeros)')} {...bind('destination')} />
        </div>
        <p className="text-sm text-gray mb-3">Puedes guardar aunque falten datos y completarlos después.</p>
        {status.error && <p className="text-red mb-2" role="alert">{status.error}</p>}
        <div className="admin-dialog-actions">
          <button type="submit" className="admin-btn admin-btn-primary" disabled={status.busy}>{status.busy ? 'Guardando…' : 'Guardar datos'}</button>
          <button type="button" className="admin-btn" disabled={status.busy} onClick={onCancel}>Cancelar</button>
        </div>
      </form>
    </AdminDialog>
  );
}

function GuestCard({ guest, busy, onEdit, onMark }) {
  const status = reportStatus(guest);
  const { data } = guest;
  return (
    <li className="stay-card">
      <div className="stay-head">
        <span className="stay-room">{guest.roomCode}</span>
        <div>
          <h3>{guest.name}</h3>
          <p>{guest.personKey === 'holder' ? 'Titular' : 'Acompañante'} · Entró el {guest.checkIn}{guest.checkOut ? ` · Salió el ${guest.checkOut}` : ` · Sale el ${guest.plannedCheckOut}`}</p>
          {status.done
            ? <span className="tag is-ok">Todo reportado</span>
            : <span className="tag is-warn">{status.missing.length ? 'Faltan datos' : 'Pendiente de reportar'}</span>}
          {' '}
          {guest.foreign && <span className="tag is-info">{countryName(data.nationality)}</span>}
        </div>
      </div>
      {status.missing.length > 0 && <p className="text-sm">Falta: {status.missing.map(key => FIELD_LABELS[key]).join(', ')}.</p>}
      {status.changed.length > 0 && (
        <p className="text-sm text-red">Los datos cambiaron después de reportar en {status.changed.map(kind => REPORTS[kind]).join(' y ')}. Corrígelos en el portal, quita la marca y vuelve a marcar.</p>
      )}
      <details className="text-sm">
        <summary>Datos para copiar en el portal</summary>
        <p>Nombres: {data.firstNames || '—'} · Apellidos: {data.lastNames || '—'}</p>
        <p>{ID_TYPES[data.idType] || 'Documento'}: {data.idNumber || '—'}</p>
        <p>Nacionalidad: {countryName(data.nationality) || '—'} · Nacimiento: {data.birthDate || '—'}</p>
        <p>Residencia: {data.residence || '—'} · Viene de: {data.origin || '—'} · Va hacia: {data.destination || '—'}</p>
        {guest.personKey === 'holder' && (
          <p>Motivo: {guest.travelReason || '—'} · Acompañantes: {guest.companions} · {guest.category} · Hospedaje: {money(guest.lodgingTotal)}</p>
        )}
      </details>
      {status.required.filter(kind => guest.marks[kind]).map(kind => (
        <div key={kind} className="report-mark">
          <span><strong className="text-green"><CheckCircle size={14} aria-hidden="true" /> {REPORTS[kind]}</strong><br />{guest.marks[kind].by}, {stamp.format(new Date(guest.marks[kind].at))}</span>
          <button type="button" className="admin-btn" disabled={busy} aria-label={`Quitar la marca de ${REPORTS[kind]} de ${guest.name}`} onClick={() => onMark('unmark', kind)}>Quitar marca</button>
        </div>
      ))}
      <div className="stay-actions">
        <button type="button" className="admin-btn" disabled={busy} onClick={onEdit}>{status.missing.length ? 'Completar datos' : 'Editar datos'}</button>
        {status.pending.map(kind => (
          <button key={kind} type="button" className="admin-btn admin-btn-primary" disabled={busy || !canMark(guest, kind)} onClick={() => onMark('mark', kind)}>
            Ya reporté {REPORTS[kind]}
          </button>
        ))}
      </div>
    </li>
  );
}

/** Datos de cada huésped para la TRA y el SIRE, y control de lo reportado. No envía nada a las entidades. */
export default function GuestReports() {
  const [range, setRange] = useState({ from: '', to: '' });
  const query = range.from && range.to ? `?from=${range.from}&to=${range.to}` : '';
  const { data, error, loading, refresh } = useStaffResource('/guest-reports' + query);
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState({ text: '', bad: false });
  const guests = data?.guests ?? [];
  const pending = guests.filter(guest => !reportStatus(guest).done);
  const shown = all ? guests : pending;
  const current = { from: range.from || data?.from || '', to: range.to || data?.to || '' };

  async function mark(action, guest, kind) {
    setBusy(true);
    try {
      await staffRequest('/guest-reports', { method: 'POST', body: { action, kind, mode: data.mode, stayId: guest.stayId, personKey: guest.personKey } });
      setNotice({ text: action === 'mark' ? `${REPORTS[kind]} de ${guest.name}: marcado como reportado.` : 'Marca retirada.', bad: false });
    } catch (failure) {
      setNotice({ text: failure.message, bad: true });
    }
    setBusy(false);
    refresh();
  }

  return (
    <section className="admin-panel">
      <SectionHeading icon={ClipboardList} title="Reporte de huéspedes"
        description="La TRA es para todos los huéspedes. El SIRE, solo para extranjeros, a la entrada y a la salida.">
        <a className="admin-btn" href="https://tramincit.gov.co/" target="_blank" rel="noopener noreferrer">Abrir TRA <ExternalLink size={14} aria-hidden="true" /></a>
        <a className="admin-btn" href="https://apps.migracioncolombia.gov.co/sire/public/login.jsf" target="_blank" rel="noopener noreferrer">Abrir SIRE <ExternalLink size={14} aria-hidden="true" /></a>
      </SectionHeading>
      <p className="mode-note">Este panel no envía la información. Regístrala en cada portal y márcala aquí.</p>
      <div className="field-grid">
        <Field name="from" label="Huéspedes desde" type="date" max={current.to} value={current.from} onChange={event => setRange({ ...current, from: event.target.value })} />
        <Field name="to" label="Hasta" type="date" min={current.from} value={current.to} onChange={event => setRange({ ...current, to: event.target.value })} />
      </div>
      <label className="flex items-center gap-2 mb-3">
        <input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)} />
        <span>Mostrar también los que ya están reportados</span>
      </label>
      <div role="status" className={notice.bad ? 'text-red mb-2' : 'mb-2'}>{notice.text}</div>
      {error && <p className="text-red" role="alert">{error} <button type="button" className="admin-btn" onClick={refresh}>Reintentar</button></p>}
      {loading && !data && <p role="status">Cargando huéspedes…</p>}
      {data && <p className="mb-3"><strong>{pending.length}</strong> de {guests.length} huésped(es) con algo pendiente.</p>}
      {data && !shown.length && <EmptyState icon={IdCard} title={guests.length ? 'Todo está reportado en estas fechas' : 'No hay huéspedes en estas fechas'} />}
      <ul className="stay-list">
        {shown.map(guest => (
          <GuestCard key={guestId(guest)} guest={guest} busy={busy || loading} onEdit={() => setEditing(guest)} onMark={(action, kind) => mark(action, guest, kind)} />
        ))}
      </ul>
      {editing && (
        <GuestEditor key={guestId(editing)} guest={editing} mode={data.mode} today={data.today}
          holder={editing.personKey !== 'holder' ? guests.find(guest => guest.stayId === editing.stayId && guest.personKey === 'holder')?.data : null}
          onCancel={() => setEditing(null)}
          onSaved={text => { setEditing(null); setNotice({ text, bad: false }); refresh(); }} />
      )}
    </section>
  );
}
