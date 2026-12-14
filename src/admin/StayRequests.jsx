import { useEffect, useEffectEvent, useState } from 'react';
import { Globe, Inbox } from 'lucide-react';
import { extraLinesText, optionServices } from './amenities.js';
import { money } from './cashLedger.js';
import { newStayRequests } from './reservationAlerts.js';
import { FloorList } from './RoomState.jsx';
import { useStaffResource } from './staffResource.js';
import { EmptyState, SectionHeading } from './ui.jsx';

/** Solicitudes llegadas desde la web. Solo la confirmación manual crea la reserva. */
export default function StayRequests({ open, version }) {
  const resource = useStaffResource('/stay-requests?v=' + version);
  // Si llega una solicitud con esta pantalla abierta, la lista se actualiza sola.
  const reload = useEffectEvent(() => resource.refresh());
  useEffect(() => {
    const listener = () => reload();
    window.addEventListener(newStayRequests, listener);
    return () => window.removeEventListener(newStayRequests, listener);
  }, []);
  return (
    <section className="admin-panel">
      <SectionHeading icon={Globe} title="Solicitudes desde la web"
        description="Aún no ocupan habitación. Contacta tú al huésped, salvo en las que propuso el bot: esas le avisan por WhatsApp al decidir." />
      {resource.loading && !resource.data && <p role="status">Cargando solicitudes…</p>}
      {resource.error && <p className="text-red" role="alert">{resource.error}</p>}
      {resource.data?.requests.length === 0 && <EmptyState icon={Inbox} title="No hay solicitudes pendientes." />}
      <ul className="staff-grid">
        {resource.data?.requests.map(item => <Request key={item.id} item={item} open={open} />)}
      </ul>
      {resource.data?.decided?.length > 0 && (
        <>
          <h3 className="mt-4">Últimas solicitudes decididas</h3>
          <ul className="decided-list">
            {resource.data.decided.map(item => (
              <li key={item.id}>
                <span>{item.reference} · {item.contact}</span>
                <span className={item.status === 'confirmed' ? 'tag is-ok' : 'tag is-bad'}>
                  {item.status === 'confirmed' ? 'Confirmada · Reserva #' + item.reservationId : 'Rechazada'}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Request({ item, open }) {
  const [checking, setChecking] = useState(false);
  const query = new URLSearchParams({ checkIn: item.checkIn, checkOut: item.checkOut, guests: item.guests });
  const resource = useStaffResource(checking ? '/availability?' + query : null);
  // Sin preferencia (null) vale cualquier habitación de la categoría; [] exige una sin servicios.
  const wanted = item.amenities;
  // Lo cotizado en la web se respeta: no se ofrecen habitaciones con una tarifa mayor.
  const quote = item.quote;
  const rooms = resource.data?.rooms.filter(room => room.category === item.category
    && (!wanted || String(room.amenities) === String(wanted))
    && (!quote || room.nightlyRate <= quote.nightlyRate));
  const extras = quote?.total ?? 0;
  return (
    <li className="staff-card is-alert">
      <div className="card-top">
        <h3>{item.reference} · {item.guestName}</h3>
        <span className="tag is-warn">Por decidir</span>
      </div>
      <p><strong>{item.category}</strong> · {item.guests} huésped(es)</p>
      <p>{item.checkIn} a {item.checkOut}</p>
      <p>Contacto: {item.contact}</p>
      {wanted && <p className="amenities">Servicios solicitados: {optionServices(wanted)}</p>}
      {quote && <p>Cotizado: {money(quote.nightlyRate)} por noche{extras > 0 && ' · adicionales ' + extraLinesText(quote.lines) + ' ' + money(extras)}</p>}
      <div className="staff-controls">
        <button type="button" className="admin-btn admin-btn-primary" onClick={() => setChecking(true)}>Revisar disponibilidad</button>
        <button type="button" className="admin-btn" onClick={() => open({
          title: 'Rechazar solicitud ' + item.reference, action: 'Rechazar solicitud', success: 'Solicitud rechazada.',
          fields: [{ name: 'reason', label: 'Motivo', required: true, minLength: 5, maxLength: 200 }],
          body: values => ({ path: '/stay-requests', action: 'reject', id: item.id, reason: values.reason }),
        })}>Rechazar</button>
      </div>
      {checking && resource.loading && <p role="status">Consultando…</p>}
      {checking && resource.error && <p className="text-red" role="alert">{resource.error}</p>}
      {checking && rooms?.length === 0 && <p role="alert">La disponibilidad cambió: no quedan habitaciones de esa categoría{wanted && ' con esos servicios'}{quote && ' a la tarifa cotizada'} en esas fechas.</p>}
      {checking && rooms && <FloorList as="div" className="staff-controls" rooms={rooms}>{room => (
        <button type="button" key={room.id} className="admin-btn" onClick={() => open({
          title: 'Confirmar ' + item.reference + ' · Hab. ' + room.code, action: 'Confirmar reserva',
          success: 'Reserva confirmada y vinculada a la solicitud ' + item.reference + '.',
          intro: 'Total ' + money(room.total + extras) + (extras ? ' (incluye adicionales ' + money(extras) + ')' : '')
            + '. No se cobra nada.',
          body: () => ({ path: '/stay-requests', action: 'confirm', id: item.id, roomId: room.id, expectedNightlyRate: room.nightlyRate }),
        })}>Confirmar en Hab. {room.code} · {money(room.total + extras)}</button>
      )}</FloorList>}
    </li>
  );
}
