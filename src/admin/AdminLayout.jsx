import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Users, BedDouble, LogOut, Hotel, Globe, ShoppingBag } from 'lucide-react';
import './admin.css';

export default function AdminLayout() {
  const navigate = useNavigate();
  // Simulador de Roles
  const [role, setRole] = useState('Gerente'); // Roles: 'Recepción', 'Gerente'

  return (
    <div className="admin-container">
      {/* SIDEBAR */}
      <aside className="admin-sidebar">
        <div className="admin-brand">
          <Hotel size={24} className="admin-brand-icon" aria-hidden="true" />
          <div>
            <h2 className="admin-brand-title">Terranova</h2>
          </div>
        </div>

        <nav className="admin-nav" aria-label="Gestión hotelera">
          <NavLink to="/admin" end className={({isActive}) => `admin-nav-link ${isActive ? 'active' : ''}`}>
            <LayoutDashboard size={20} />
            <span>Tablero</span>
          </NavLink>
          <NavLink to="/admin/reception" className={({isActive}) => `admin-nav-link ${isActive ? 'active' : ''}`}>
            <Users size={20} />
            <span>Recepción</span>
          </NavLink>
          <NavLink to="/admin/rooms" className={({isActive}) => `admin-nav-link ${isActive ? 'active' : ''}`}>
            <BedDouble size={20} />
            <span>Habitaciones y aseo</span>
          </NavLink>
          <NavLink to="/admin/inventory" className={({isActive}) => `admin-nav-link ${isActive ? 'active' : ''}`}>
            <ShoppingBag size={20} />
            <span>Inventario</span>
          </NavLink>
          
          {/* Módulo Exclusivo para Gerente */}
          {role === 'Gerente' && (
            <NavLink to="/admin/website" className={({isActive}) => `admin-nav-link ${isActive ? 'active' : ''}`}>
              <Globe size={20} />
              <span>Gestor web</span>
            </NavLink>
          )}
        </nav>

        <div className="admin-sidebar-footer">
          <Link className="admin-logout-btn" to="/">
            <LogOut size={20} />
            <span>Sitio web</span>
          </Link>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <main className="admin-main">
        <header className="admin-header">
          <h1 className="admin-page-title">Sistema de Gestión</h1>
          <div className="admin-user-info">
            {/* Simulador de Cambio de Rol */}
            <div className="role-selector">
              <label htmlFor="admin-role">Rol de demostración</label>
              <select
                id="admin-role"
                value={role} 
                onChange={(e) => {
                  setRole(e.target.value);
                  if(e.target.value !== 'Gerente') navigate('/admin'); // Redirect si pierde permiso
                }}
                className="admin-select"
              >
                <option value="Recepción">Recepción</option>
                <option value="Gerente">Gerente</option>
              </select>
            </div>

          </div>
        </header>
        <div className="admin-content">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
