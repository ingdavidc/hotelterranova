import { Link } from 'react-router-dom';
import { CalendarDays, ChevronRight, Inbox } from 'lucide-react';
import { formatDay } from './formatDay.js';

/** Encabezado de un bloque: icono, título, descripción corta y acciones. */
export function SectionHeading({ icon: Icon, title, description, children }) {
  return (
    <div className="panel-head">
      <div className="panel-title">
        {Icon && <span className="panel-icon"><Icon size={20} aria-hidden="true" /></span>}
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
      </div>
      {children && <div className="panel-actions">{children}</div>}
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, children }) {
  return (
    <div className="empty-state">
      <Icon size={24} aria-hidden="true" />
      <p className="empty-title">{title}</p>
      {children && <div className="empty-body">{children}</div>}
    </div>
  );
}

/** Indicador dentro de un `<dl className="metric-grid">`. */
export function Metric({ icon: Icon, label, value, note, className = '' }) {
  return (
    <div className={`metric ${className}`}>
      <dt>{Icon && <Icon size={16} aria-hidden="true" />} {label}</dt>
      <dd>{value}</dd>
      {note && <dd className="metric-note">{note}</dd>}
    </div>
  );
}

/** Bloque principal del tablero. `date` es una fecha de calendario AAAA-MM-DD. */
export function DashboardHero({ date, title, detail, actions }) {
  return (
    <section className="dash-hero" aria-label="Resumen del día">
      <div>
        <p className="dash-hero-date"><CalendarDays size={16} aria-hidden="true" /> <time dateTime={date}>{formatDay(date)}</time></p>
        <h2>{title}</h2>
        <p className="dash-hero-detail">{detail}</p>
      </div>
      <nav className="dash-hero-actions" aria-label="Accesos principales">
        {actions.map(({ to, label, icon: Icon }, index) => (
          <Link key={to} to={to} className={`dash-hero-btn ${index === 0 ? 'is-primary' : ''}`}>
            <Icon size={18} aria-hidden="true" /> {label}
          </Link>
        ))}
      </nav>
    </section>
  );
}

/** Pendientes con su conteo y el módulo donde se resuelven. */
export function TodoList({ items }) {
  return (
    <ul className="todo-list">
      {items.map(({ to, label, detail, count }) => (
        <li key={label}>
          <Link to={to} className={`todo-item ${count ? '' : 'is-clear'}`}>
            <span className="todo-count">{count}</span>
            <span className="todo-text"><strong>{label}</strong><span>{detail}</span></span>
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
