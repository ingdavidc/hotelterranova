import { BellRing, VolumeX } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MODULES } from './roles.js';

const SOURCES = [
  { id: 'chat', path: MODULES.inbox.path, text: count => (count === 1 ? '1 reserva de WhatsApp por autorizar' : count + ' reservas de WhatsApp por autorizar') },
  { id: 'web', path: MODULES.arrivals.path, text: count => (count === 1 ? '1 solicitud de la web por decidir' : count + ' solicitudes de la web por decidir') },
];

/** Aviso fijo en todas las pantallas mientras haya reservas esperando decisión. */
export default function ReservationAlerts({ alerts, pathname }) {
  const waiting = SOURCES.filter(source => alerts[source.id] > 0);
  return (
    <div className="reservation-alerts no-print" role="status">
      {waiting.map(({ id, path, text }) => (
        <p key={id} className="reservation-alert">
          <BellRing size={18} aria-hidden="true" />
          <strong>{text(alerts[id])}</strong>
          {pathname !== path && <Link to={path}>Ver ahora</Link>}
        </p>
      ))}
      {alerts.muted && (
        <p className="reservation-alert is-quiet">
          <VolumeX size={18} aria-hidden="true" /> Haz clic en cualquier parte para activar el sonido de reservas nuevas.
        </p>
      )}
      {alerts.failing && <p className="reservation-alert is-quiet">No se pueden consultar las reservas nuevas. Revisa la conexión a internet.</p>}
    </div>
  );
}
