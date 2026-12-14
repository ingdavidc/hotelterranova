import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Hotel } from 'lucide-react';
import { sessionEvent, staffRequest } from './staffApi.js';
import { signOutStep, usesCashSession } from './cashSession.js';
import { MODULES } from './roles.js';
import { PASSWORD_MAX, PASSWORD_MIN } from '../../server/validation.js';
import PoweredBy from '../PoweredBy.jsx';
import { HumanCheck } from '../HumanCheck.jsx';
import { useHumanCheck } from '../humanCheck.js';
import './admin.css';

function RecoveryForm({ onBack }) {
  const [username, setUsername] = useState('');
  const [status, setStatus] = useState({ waiting: false, sent: false, error: '' });
  const check = useHumanCheck();

  async function submit(event) {
    event.preventDefault();
    if (check.missing) {
      setStatus({ waiting: false, sent: false, error: check.missing });
      return;
    }
    setStatus({ waiting: true, sent: false, error: '' });
    try {
      await staffRequest('/password-recovery', { method: 'POST', body: check.field({ username }) });
      setStatus({ waiting: false, sent: true, error: '' });
    } catch (error) {
      setStatus({ waiting: false, sent: false, error: error.message });
    } finally {
      check.reset();
    }
  }

  return (
    <form onSubmit={submit} aria-label="Recuperar acceso">
      {status.sent ? (
        <p className="mb-3" role="status">
          Si tu cuenta está activa, la solicitud quedó registrada. Comunícate con Administración para verificar tu identidad y recibir una nueva contraseña temporal.
        </p>
      ) : (
        <>
          <p className="text-gray mb-3">Escribe tu usuario para pedir una nueva contraseña temporal a Administración.</p>
          <div className="form-group">
            <label htmlFor="staff-recovery-user">Usuario</label>
            <input id="staff-recovery-user" className="admin-input" autoComplete="username" autoCapitalize="none"
              value={username} onChange={event => setUsername(event.target.value)} required />
          </div>
          <HumanCheck {...check.widget} />
          {status.error && <p className="text-red mb-3" role="alert">{status.error}</p>}
          <button className="admin-btn admin-btn-primary" disabled={status.waiting}>
            {status.waiting ? 'Enviando…' : 'Solicitar recuperación'}
          </button>
        </>
      )}
      <button className="admin-btn mt-2" type="button" onClick={onBack} disabled={status.waiting}>Volver al ingreso</button>
    </form>
  );
}

export function AccountForm({ changing, temporary = false, onComplete, onSignOut }) {
  const [recovering, setRecovering] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [status, setStatus] = useState({ waiting: false, error: '' });
  const check = useHumanCheck();

  async function submit(event) {
    event.preventDefault();
    if (changing && newPassword !== confirmation) {
      setStatus({ waiting: false, error: 'Las contraseñas nuevas deben coincidir.' });
      return;
    }
    if (!changing && check.missing) {
      setStatus({ waiting: false, error: check.missing });
      return;
    }
    setStatus({ waiting: true, error: '' });
    try {
      const { user } = changing
        ? await staffRequest('/password', { method: 'POST', body: { currentPassword: password, newPassword } })
        : await staffRequest('/login', { method: 'POST', body: check.field({ username, password }) });
      setPassword('');
      setNewPassword('');
      setConfirmation('');
      setStatus({ waiting: false, error: '' });
      onComplete(user);
    } catch (error) {
      setStatus({ waiting: false, error: error.message });
      if (!changing) check.reset();
    }
  }

  if (recovering) return <RecoveryForm onBack={() => setRecovering(false)} />;

  return (
    <form onSubmit={submit} aria-label={changing ? 'Cambiar contraseña' : 'Acceso del personal'}>
      {temporary && (
        <p className="text-gray mb-3">Crea tu contraseña personal para activar la cuenta.</p>
      )}
      {!changing && (
        <div className="form-group">
          <label htmlFor="staff-login-user">Usuario</label>
          <input id="staff-login-user" className="admin-input" autoComplete="username"
            value={username} onChange={event => setUsername(event.target.value)} required />
        </div>
      )}
      <div className="form-group">
        <label htmlFor="staff-login-password">{temporary ? 'Contraseña temporal' : changing ? 'Contraseña actual' : 'Contraseña'}</label>
        <input id="staff-login-password" className="admin-input" type="password" autoComplete="current-password"
          value={password} onChange={event => setPassword(event.target.value)} required />
      </div>
      {changing && (
        <>
          <div className="form-group">
            <label htmlFor="staff-new-password">Contraseña nueva</label>
            <input id="staff-new-password" className="admin-input" type="password" autoComplete="new-password"
              value={newPassword} onChange={event => setNewPassword(event.target.value)} minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} required />
          </div>
          <div className="form-group">
            <label htmlFor="staff-confirm-password">Confirma la contraseña nueva</label>
            <input id="staff-confirm-password" className="admin-input" type="password" autoComplete="new-password"
              value={confirmation} onChange={event => setConfirmation(event.target.value)} minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} required />
          </div>
        </>
      )}
      {!changing && <HumanCheck {...check.widget} />}
      {status.error && <p className="text-red mb-3" role="alert">{status.error}</p>}
      <button className="admin-btn admin-btn-primary" disabled={status.waiting}>
        {status.waiting ? 'Guardando…' : temporary ? 'Activar mi cuenta' : changing ? 'Cambiar contraseña' : 'Ingresar'}
      </button>
      {!changing && (
        <button className="admin-btn mt-2" type="button" disabled={status.waiting}
          onClick={() => { setPassword(''); setStatus({ waiting: false, error: '' }); setRecovering(true); }}>
          Olvidé mi contraseña
        </button>
      )}
      {onSignOut && <button className="admin-btn mt-2" type="button" onClick={onSignOut}>Cerrar sesión</button>}
    </form>
  );
}

export default function PanelSession({ children }) {
  const [session, setSession] = useState({ mode: 'loading' });
  const [retry, setRetry] = useState(0);
  const [signOutError, setSignOutError] = useState('');
  // Tarea de Caja pendiente por la sesión: 'open' al ingresar, 'close' al salir.
  const [cashTask, setCashTask] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    let controller;
    async function refresh() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const data = await staffRequest('/session', { signal });
        if (!signal.aborted) {
          setSession(current => {
            if (data.mode !== 'demo') return { mode: 'managed', user: data.user };
            if (current.mode === 'managed') return { mode: 'error', error: 'No se pudo verificar la sesión. Reintenta.' };
            return data;
          });
        }
      } catch (error) {
        if (!signal.aborted) setSession({ mode: 'error', error: error.message });
      }
    }
    refresh();
    window.addEventListener(sessionEvent, refresh);
    window.addEventListener('focus', refresh);
    return () => {
      controller?.abort();
      window.removeEventListener(sessionEvent, refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [retry]);

  function goToCash(task) {
    setCashTask(task);
    navigate(MODULES.cash.path, { replace: task === 'open' });
  }

  async function leave() {
    setSignOutError('');
    try {
      await staffRequest('/logout', { method: 'POST', body: {} });
      setCashTask(null);
      setSession({ mode: 'managed', user: null });
      window.dispatchEvent(new Event(sessionEvent));
    } catch (error) {
      setSignOutError(error.message);
    }
  }

  // Recepción con turno de caja propio hace el arqueo antes de salir.
  async function signOut() {
    if (usesCashSession(session.user)) {
      setSignOutError('');
      try {
        if (signOutStep(await staffRequest('/cash')) !== 'leave') return goToCash('close');
      } catch (error) {
        if (error.status === 401) return undefined;
        // 404: el servidor local no tiene caja persistente. Otro fallo se resuelve en la pantalla de Caja.
        if (error.status !== 404) return goToCash('close');
      }
    }
    return leave();
  }

  if (session.mode === 'demo' || session.user && !session.user.mustChangePassword) {
    return children({
      user: session.user, signOut, signOutError, leave, cashTask, endCashTask: () => setCashTask(null),
    });
  }

  return (
    <main className="admin-auth">
      <section className="admin-panel admin-auth-panel">
        <Link className="admin-auth-brand" to="/"><Hotel aria-hidden="true" size={24} /> Hotel Terranova</Link>
        <h1>{session.user ? 'Activa tu cuenta' : 'Acceso del personal'}</h1>
        {session.mode === 'loading' && <p role="status">Comprobando la sesión…</p>}
        {session.mode === 'error' && (
          <>
            <p className="text-red mb-3" role="alert">{session.error}</p>
            <button type="button" className="admin-btn admin-btn-primary" onClick={() => setRetry(value => value + 1)}>Reintentar</button>
          </>
        )}
        {session.mode === 'managed' && (
          <AccountForm
            key={session.user?.id ?? 'login'}
            changing={Boolean(session.user)}
            temporary={Boolean(session.user)}
            onSignOut={session.user ? signOut : undefined}
            onComplete={user => {
              setSession({ mode: 'managed', user });
              if (usesCashSession(user)) goToCash('open');
              else setCashTask(null);
              window.dispatchEvent(new Event(sessionEvent));
            }}
          />
        )}
        {signOutError && <p className="text-red mt-2" role="alert">{signOutError}</p>}
        <footer className="admin-credit"><PoweredBy /></footer>
      </section>
    </main>
  );
}
