import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Plus, Search, UserRound } from 'lucide-react';
import AdminDialog from './AdminDialog';
import { PROFILE_IDS, PROFILES } from './roles.js';
import { staffRequest } from './staffApi.js';
import { useStaffResource } from './staffResource.js';
import { PASSWORD_MAX, PASSWORD_MIN } from '../../server/validation.js';

const emptyStaff = { name: '', username: '', jobTitle: '', role: 'reception', active: true, password: '' };

function StaffEditor({ employee, ownerId, onCancel, onSaved }) {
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
      await staffRequest(employee ? '/staff/' + employee.id : '/staff', {
        method: employee ? 'PATCH' : 'POST',
        body: {
          name, username, jobTitle,
          ...(!isSelf && { role }),
          ...(employee && !isSelf && { active }),
          ...(password && { password }),
        },
      });
      onSaved(employee ? 'Cambios guardados.' : 'Cuenta creada. Comparte la contraseña temporal con la persona por un canal privado.');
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
  const [query, setQuery] = useState('');
  const [profile, setProfile] = useState('');
  const [active, setActive] = useState('');
  const [editor, setEditor] = useState(null);
  const [notice, setNotice] = useState('');
  const team = data?.staff || [];
  const search = query.trim().toLocaleLowerCase('es-CO');
  const visibleTeam = team.filter(person =>
    (!profile || person.role === profile)
    && (!active || String(person.active) === active)
    && [person.name, person.username, person.jobTitle || ''].some(value => value.toLocaleLowerCase('es-CO').includes(search))
  );

  function saved(message) {
    setEditor(null);
    setNotice(message);
    refresh();
  }

  return (
    <section className="admin-panel">
      <div className="admin-panel-header staff-heading">
        <div>
          <h2>Personal</h2>
          {data && <p className="text-sm text-gray">{team.filter(person => person.active).length} cuentas activas · {team.length} personas</p>}
        </div>
        <button type="button" className="admin-btn admin-btn-primary staff-action" onClick={() => setEditor({})}>
          <Plus size={18} aria-hidden="true" /> Agregar persona
        </button>
      </div>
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
      <p className="text-green mb-2" role="status">{notice}</p>
      {loading && <p role="status">Cargando personal…</p>}
      {error && <p className="text-red" role="alert">{error} <button className="admin-btn" onClick={refresh}>Reintentar</button></p>}
      {!loading && !error && visibleTeam.length === 0 && <p className="text-gray">No hay personas que coincidan con estos filtros.</p>}
      <ul className="staff-grid">
        {visibleTeam.map(person => (
          <li className="staff-card" key={person.id}>
            <div className="staff-card-header">
              <UserRound aria-hidden="true" size={20} />
              <h3>{person.name}</h3>
              <span className={person.active ? 'staff-status is-active' : 'staff-status'}>{person.active ? 'Activa' : 'Inactiva'}</span>
            </div>
            <p>{person.jobTitle || PROFILES[person.role]?.label}</p>
            <p className="text-gray text-sm">{person.username} · {PROFILES[person.role]?.label}</p>
            <button type="button" className="admin-btn staff-secondary mt-2" aria-label={'Editar a ' + person.name}
              onClick={() => setEditor({ employee: person })}>Editar</button>
          </li>
        ))}
      </ul>
      {editor && <StaffEditor employee={editor.employee} ownerId={user.id} onCancel={() => setEditor(null)} onSaved={saved} />}
    </section>
  );
}
