import { Fragment, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Users, BedDouble, LogOut, Hotel, Globe, ShoppingBag,
  LogIn, CalendarCheck, Wallet, SprayCan, ClipboardList, IdCard,
  UserRoundCog, CalendarDays, History, UserRound, Menu, X, Bot, Smartphone, MessagesSquare, Tags,
} from 'lucide-react';
import {
  MODULES, PROFILES, PROFILE_IDS, canAccess, homePath, loadProfile, moduleForPath, navigationFor, resolveProfile, saveProfile,
} from './roles.js';
import PoweredBy from '../PoweredBy.jsx';
import ReservationAlerts from './ReservationAlerts.jsx';
import { useReservationAlerts } from './reservationAlerts.js';
import './admin.css';
import './operations.css';

const GROUP_LABELS = { admin: 'Administración', operation: 'Operación', team: 'Equipo' };

const ICONS = {
  dashboard: LayoutDashboard, rooms: BedDouble, prices: Tags, inventory: ShoppingBag, website: Globe, assistant: Bot, whatsapp: Smartphone, inbox: MessagesSquare,
  arrivals: LogIn, departures: Users, guestReports: IdCard, availability: CalendarCheck, cash: Wallet,
  housekeeping: SprayCan, housekeepingRooms: ClipboardList,
  staff: UserRoundCog, shifts: CalendarDays, audit: History, myShifts: CalendarDays, account: UserRound,
};

function profileStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

export default function AdminLayout({ user, signOut, signOutError, cashSession }) {
  const { pathname } = useLocation();
  // Perfil de demostración: preferencia local por pestaña, no es inicio de sesión.
  const [demoProfile, setDemoProfile] = useState(() => loadProfile(profileStorage()));
  const managed = Boolean(user);
  const profile = user?.role ?? demoProfile;

  // Bandeja y Llegadas: los perfiles que pueden decidir una reserva reciben el aviso en cualquier pantalla.
  const alerts = useReservationAlerts(managed && canAccess(profile, MODULES.inbox.path, { managed }));
  const pending = { inbox: alerts.chat, arrivals: alerts.web };

  const changeProfile = (value) => {
    const next = resolveProfile(value);
    setDemoProfile(next);
    saveProfile(profileStorage(), next);
  };

  // Protección de URLs directas, recarga y atrás: fuera del perfil → inicio del perfil.
  const allowed = canAccess(profile, pathname, { managed });
  // Con una tarea de Caja pendiente el destino es Caja; si no, esta redirección competiría con la del ingreso.
  const home = cashSession.cashTask ? MODULES.cash.path : homePath(profile);
  const moduleId = moduleForPath(pathname);
  const module = MODULES[moduleId];
  const ModuleIcon = ICONS[moduleId] ?? Hotel;

  // Menú móvil: queda abierto solo en la ruta donde se abrió.
  const [menuPath, setMenuPath] = useState(null);
  const menuOpen = menuPath === pathname;
  const menuButton = useRef(null);
  const closeMenuOnEscape = (event) => {
    if (event.key !== 'Escape' || !menuOpen) return;
    setMenuPath(null);
    menuButton.current?.focus();
  };

  return (
    <div className="admin-container">
      <aside className={`admin-sidebar ${menuOpen ? 'is-open' : ''}`} onKeyDown={closeMenuOnEscape}>
        <div className="admin-brand">
          <Hotel size={24} className="admin-brand-icon" aria-hidden="true" />
          <div>
            <h2 className="admin-brand-title">Terranova</h2>
            <p className="admin-brand-sub">Panel del hotel</p>
          </div>
        </div>

        <button
          type="button"
          ref={menuButton}
          className="admin-menu-toggle"
          aria-expanded={menuOpen}
          aria-controls="admin-nav"
          onClick={() => setMenuPath(menuOpen ? null : pathname)}
        >
          {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          <span>Menú</span>
        </button>

        <nav id="admin-nav" className="admin-nav" aria-label="Gestión hotelera" onClick={(event) => {
          if (event.target.closest('a')) setMenuPath(null);
        }}>
          {navigationFor(profile, { managed }).map((section) => (
            <Fragment key={section.title ?? 'main'}>
              {section.title && <p className="admin-nav-title">{section.title}</p>}
              {section.items.map((item) => {
                const Icon = ICONS[item.id];
                return (
                  <NavLink key={item.id} to={item.path} end className={({ isActive }) => `admin-nav-link ${isActive ? 'active' : ''}`}>
                    <Icon size={20} aria-hidden="true" />
                    <span>{item.label}</span>
                    {pending[item.id] > 0 && (
                      <span className="admin-nav-count">{pending[item.id]}<span className="sr-only"> por decidir</span></span>
                    )}
                  </NavLink>
                );
              })}
            </Fragment>
          ))}
        </nav>

        <div className="admin-sidebar-footer">
          <Link className="admin-logout-btn" to="/">
            <LogOut size={20} aria-hidden="true" />
            <span>Sitio web</span>
          </Link>
        </div>
      </aside>

      <main className="admin-main">
        <header className="admin-header">
          <div className="admin-heading">
            <span className="admin-heading-icon"><ModuleIcon size={24} aria-hidden="true" /></span>
            <div>
              {module && <p className="admin-eyebrow">{GROUP_LABELS[module.group]}</p>}
              <h1 className="admin-page-title">{module?.label ?? 'Sistema de Gestión'}</h1>
            </div>
          </div>
          <div className="admin-user-info">
            {managed ? (
              <div className="staff-session-info">
                <span className="admin-user-avatar" aria-hidden="true">{user.name.trim().charAt(0).toUpperCase()}</span>
                <div><strong>{user.name}</strong><p className="text-sm text-gray">{PROFILES[profile].label}</p></div>
                <button type="button" className="admin-btn staff-secondary staff-action" onClick={signOut}>
                  <LogOut size={16} aria-hidden="true" /> Cerrar sesión
                </button>
              </div>
            ) : (
            <div className="role-selector">
              <label htmlFor="admin-role">Perfil de demostración</label>
              <select
                id="admin-role"
                value={profile}
                onChange={(e) => changeProfile(e.target.value)}
                className="admin-select"
                aria-describedby="admin-role-note"
              >
                {PROFILE_IDS.map((id) => <option key={id} value={id}>{PROFILES[id].label}</option>)}
              </select>
              <span id="admin-role-note" className="text-sm text-gray">
                Selección de perfil para la demostración local.
              </span>
            </div>
            )}
          </div>
        </header>
        <ReservationAlerts alerts={alerts} pathname={pathname} />
        <div className="admin-content">
          {signOutError && <p className="text-red mb-2" role="alert">{signOutError}</p>}
          {allowed ? <Outlet context={{ profile, user, cashSession: { ...cashSession, signOutError } }} /> : <Navigate to={home} replace />}
        </div>
        <footer className="admin-credit no-print"><PoweredBy /></footer>
      </main>
    </div>
  );
}
