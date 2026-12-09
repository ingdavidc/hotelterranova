import { Fragment, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Users, BedDouble, LogOut, Hotel, Globe, ShoppingBag,
  LogIn, CalendarCheck, Wallet, SprayCan, ClipboardList,
} from 'lucide-react';
import {
  PROFILES, PROFILE_IDS, canAccess, homePath, loadProfile, navigationFor, resolveProfile, saveProfile,
} from './roles.js';
import './admin.css';

const ICONS = {
  dashboard: LayoutDashboard, rooms: BedDouble, inventory: ShoppingBag, website: Globe,
  arrivals: LogIn, departures: Users, availability: CalendarCheck, cash: Wallet,
  housekeeping: SprayCan, housekeepingRooms: ClipboardList,
};

function profileStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

export default function AdminLayout() {
  const { pathname } = useLocation();
  // Perfil de demostración: preferencia local por pestaña, no es inicio de sesión.
  const [profile, setProfile] = useState(() => loadProfile(profileStorage()));

  const changeProfile = (value) => {
    const next = resolveProfile(value);
    setProfile(next);
    saveProfile(profileStorage(), next);
  };

  // Protección de URLs directas, recarga y atrás: fuera del perfil → inicio del perfil.
  const allowed = canAccess(profile, pathname);

  return (
    <div className="admin-container">
      <aside className="admin-sidebar">
        <div className="admin-brand">
          <Hotel size={24} className="admin-brand-icon" aria-hidden="true" />
          <div>
            <h2 className="admin-brand-title">Terranova</h2>
          </div>
        </div>

        <nav className="admin-nav" aria-label="Gestión hotelera">
          {navigationFor(profile).map((section) => (
            <Fragment key={section.title ?? 'main'}>
              {section.title && <p className="admin-nav-title">{section.title}</p>}
              {section.items.map((item) => {
                const Icon = ICONS[item.id];
                return (
                  <NavLink key={item.id} to={item.path} end className={({ isActive }) => `admin-nav-link ${isActive ? 'active' : ''}`}>
                    <Icon size={20} aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </Fragment>
          ))}
        </nav>

        <div className="admin-sidebar-footer">
          <Link className="admin-logout-btn" to="/">
            <LogOut size={20} />
            <span>Sitio web</span>
          </Link>
        </div>
      </aside>

      <main className="admin-main">
        <header className="admin-header">
          <h1 className="admin-page-title">Sistema de Gestión</h1>
          <div className="admin-user-info">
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
          </div>
        </header>
        <div className="admin-content">
          {allowed ? <Outlet context={{ profile }} /> : <Navigate to={homePath(profile)} replace />}
        </div>
      </main>
    </div>
  );
}
