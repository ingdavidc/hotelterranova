import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { KeyRound, Plus, Search, UserRoundCog, Users } from 'lucide-react';
import AdminDialog from './AdminDialog';
import { EmptyState, SectionHeading } from './ui.jsx';
import { PROFILE_IDS, PROFILES } from './roles.js';
import { staffRequest } from './staffApi.js';
import { useStaffResource } from './staffResource.js';
import { PASSWORD_MAX, PASSWORD_MIN } from '../../server/validation.js';

const emptyStaff = { name: '', username: '', jobTitle: '', role: 'reception', active: true, password: '' };

function StaffEditor({ employee, ownerId, recoveryPending, onCancel, onSaved }) {
  const [form, setForm] = useState(() => ({ ...emptyStaff, ...employee, password: '' }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isSelf = employee?.id === ownerId;
  const update = event => {
    const { name, value } = event.target;
    setForm(current => ({ ...current, [name]: value }));
  };

  async function save(event) {
    event.preventDefault();
    const { name, username, jobTitle, role, active, password } = form;
    setBusy(true);
    setError('');
    try {
      const result = await staffRequest(employee ? '/staff/' + employee.id : '/staff', {
        method: employee ? 'PATCH' : 'POST',
        body: {
          name, username, jobTitle,
          ...(!isSelf && { role }),
          ...(employee && !isSelf && { active }),
          ...(password && { password }),
        },
      });
      const message = employee
        ? 'Cambios guardados.'
        : 'Cuenta creada. Comparte la contraseña temporal con la persona por un canal privado.';
      onSaved(result.recoveryWarning || message, Boolean(result.recoveryWarning));
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  }

  return (
    <AdminDialog title={employee ? 'Editar ficha de personal' : 'Agregar persona'} onCancel={() => !busy && onCancel()}>
      <form className="mt-3" onSubmit={save}>
        <div className="grid-2-cols gap-2">
          <div className="form-group">
            <label htmlFor="staff-name">Nombre completo</label>
            <input id="staff-name" name="name" className="admin-input" autoComplete="off" required
              maxLength={80} value={form.name} onChange={update} />
          </div>
          <div className="form-group">
            <label htmlFor="staff-username">Usuario</label>
            <input id="staff-username" name="username" className="admin-input" autoComplete="off" autoCapitalize="none"
              minLength={3} maxLength={32} pattern="[A-Za-z0-9._\-]+"
              title="Letras, números, punto, guion o guion bajo"
              required value={form.username} onChange={update} />
          </div>
          <div className="form-group">
            <label htmlFor="staff-title">Cargo (opcional)</label>
            <input id="staff-title" name="jobTitle" className="admin-input" maxLength={80}
              value={form.jobTitle || ''} onChange={update} />
          </div>
          <div className="form-group">
            <label htmlFor="staff-role">Perfil de acceso</label>
            <select id="staff-role" name="role" className="admin-select" value={form.role} onChange={update} disabled={isSelf}>
              {PROFILE_IDS.map(id => <option key={id} value={id}>{PROFILES[id].label}</option>)}
            </select>
          </div>
        </div>
        {employee && (
          <div className="form-group">
            <label htmlFor="staff-active">Estado de la cuenta</label>
            <select id="staff-active" className="admin-select" disabled={isSelf} value={String(form.active)}
              onChange={event => setForm(current => ({ ...current, active: event.target.value === 'true' }))}>
              <option value="true">Activa</option>
              <option value="false">Inactiva</option>
            </select>
          </div>
        )}
        {!isSelf && recoveryPending && (
          <p className="text-red mb-2">
            Solicitó recuperar el acceso. Confirma su identidad antes de asignar una nueva contraseña temporal.
          </p>
        )}
        {!isSelf && (
          <div className="form-group">
            <label htmlFor="staff-password">{employee ? 'Nueva contraseña temporal (opcional)' : 'Contraseña temporal'}</label>
            <input id="staff-password" name="password" type="password" className="admin-input" autoComplete="new-password"
              minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} required={!employee} value={form.password} onChange={update}
              aria-describedby="staff-password-help" />
            <p id="staff-password-help" className="text-sm text-gray">Mínimo {PASSWORD_MIN} caracteres. La persona deberá cambiarla al ingresar.</p>
          </div>
        )}
        {error && <p className="text-red mb-2" role="alert">{error}</p>}
        <div className="admin-dialog-actions">
          <button type="button" className="admin-btn staff-secondary" onClick={onCancel} disabled={busy}>Cancelar</button>
          <button type="submit" className="admin-btn admin-btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </AdminDialog>
  );
}

export default function StaffDirectory() {
  const { user } = useOutletContext();
  const { data, loading, error, refresh } = useStaffResource('/staff');
  const recovery = useStaffResource('/password-recovery');
  const [query, setQuery] = useState('');
  const [profile, setProfile] = useState('');
  const [active, setActive] = useState('');
  const [editor, setEditor] = useState(null);
  const [notice, setNotice] = useState(null);
  const team = data?.staff || [];
  const pending = new Set(recovery.data?.requests.map(request => request.staffId));
  const pendingTeam = team.filter(person => pending.has(person.id));
  const search = query.trim().toLocaleLowerCase('es-CO');
  const visibleTeam = team.filter(person =>
    (!profile || person.role === profile)
    && (!active || String(person.active) === active)
    && [person.name, person.username, person.jobTitle || ''].some(value => value.toLocaleLowerCase('es-CO').includes(search))
  );

  function saved(message, warning) {
    setEditor(null);
    setNotice({ message, warning });
    refresh();
    recovery.refresh();
  }

  // Tras un error el restablecimiento pudo quedar a medias: se consulta de nuevo la cola.
  function closeEditor() {
    setEditor(null);
    refresh();
    recovery.refresh();
  }

  return (
    <>
      {notice && <p className={notice.warning ? 'mode-note' : 'notice-line'} role="status">{notice.message}</p>}
      <section className={`recovery-box ${pendingTeam.length > 0 ? 'is-pending' : ''}`} aria-label="Solicitudes de recuperación">
        <div className="recovery-head">
          <h3><KeyRound size={18} aria-hidden="true" /> Solicitudes de recuperación</h3>
          {!recovery.error && (
            <button type="button" className="admin-btn" onClick={recovery.refresh} disabled={recovery.loading}>
              {recovery.loading ? 'Consultando…' : 'Actualizar solicitudes'}
            </button>
          )}
        </div>
        {!recovery.loading && !recovery.error && pendingTeam.length === 0 && (
          <p className="text-gray text-sm">No hay solicitudes pendientes.</p>
        )}
        {recovery.error && (
          <p className="text-red mt-2" role="alert">
            No se pudieron consultar las solicitudes de recuperación. {recovery.error}{' '}
            <button type="button" className="admin-btn" onClick={recovery.refresh}>Reintentar</button>
          </p>
        )}
        {pendingTeam.length > 0 && (
          <div className="mt-2" role="status">
            <p className="text-red font-bold">
              Solicitudes de recuperación pendientes: {pendingTeam.map(person => person.name + ' (' + person.username + ')').join(', ')}.
            </p>
            <p className="text-sm text-gray">
              Confirma la identidad de cada persona, usa Editar para asignar una contraseña temporal y entrégala por un canal privado.
              {pending.has(user.id) && ' Tu propia solicitud debe atenderla otra cuenta de Administración.'}
            </p>
          </div>
        )}
      </section>

      <section className="admin-panel">
        <SectionHeading icon={UserRoundCog} title="Personal"
          description={data && `${team.filter(person => person.active).length} cuentas activas · ${team.length} personas`}>
          <button type="button" className="admin-btn admin-btn-primary" onClick={() => setEditor({})}>
            <Plus size={18} aria-hidden="true" /> Agregar persona
          </button>
        </SectionHeading>
        <div className="staff-filters">
          <div className="form-group">
            <label htmlFor="staff-search"><Search size={15} aria-hidden="true" /> Buscar personal</label>
            <input id="staff-search" className="admin-input" type="search" placeholder="Nombre, usuario o cargo"
              value={query} onChange={event => setQuery(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="staff-filter-role">Perfil</label>
            <select id="staff-filter-role" className="admin-select" value={profile} onChange={event => setProfile(event.target.value)}>
              <option value="">Todos</option>
              {PROFILE_IDS.map(id => <option key={id} value={id}>{PROFILES[id].label}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label htmlFor="staff-filter-status">Estado</label>
            <select id="staff-filter-status" className="admin-select" value={active} onChange={event => setActive(event.target.value)}>
              <option value="">Todos</option><option value="true">Activas</option><option value="false">Inactivas</option>
            </select>
          </div>
        </div>
        {loading && <p className="mt-3" role="status">Cargando personal…</p>}
        {error && <p className="text-red mt-3" role="alert">{error} <button className="admin-btn" onClick={refresh}>Reintentar</button></p>}
        {!loading && !error && visibleTeam.length === 0 && <EmptyState icon={Users} title="No hay personas que coincidan con estos filtros." />}
        <ul className="staff-grid">
          {visibleTeam.map(person => (
            <li className={`staff-card ${pending.has(person.id) ? 'is-alert' : person.active ? '' : 'is-muted'}`} key={person.id}>
              <div className="staff-card-header">
                <span className="avatar" aria-hidden="true">{person.name.trim().charAt(0).toUpperCase()}</span>
                <h3>{person.name}</h3>
                <span className={person.active ? 'tag is-ok' : 'tag'}>{person.active ? 'Activa' : 'Inactiva'}</span>
              </div>
              <p className="font-bold">{person.jobTitle || PROFILES[person.role]?.label}</p>
              <p className="text-gray text-sm">{person.username} · {PROFILES[person.role]?.label}</p>
              {pending.has(person.id) && <span className="tag is-warn">Solicita nueva contraseña</span>}
              <button type="button" className="admin-btn" aria-label={'Editar a ' + person.name}
                onClick={() => setEditor({ employee: person })}>Editar</button>
            </li>
          ))}
        </ul>
      </section>
      {editor && <StaffEditor employee={editor.employee} ownerId={user.id} recoveryPending={pending.has(editor.employee?.id)}
        onCancel={closeEditor} onSaved={saved} />}
    </>
  );
}
