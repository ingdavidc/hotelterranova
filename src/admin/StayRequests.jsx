import { useState } from 'react';
import { optionServices } from './amenities.js';
import { money } from './cashLedger.js';
import { useStaffResource } from './staffResource.js';

/** Solicitudes llegadas desde la web. Solo la confirmación manual crea la reserva. */
export default function StayRequests({ open, version }) {
  const resource = useStaffResource('/stay-requests?v=' + version);
  return (
    <section className="admin-panel">
      <h2>Solicitudes desde la web</h2>
      <p className="text-gray mt-2">Aún no ocupan habitación. El sistema no avisa al huésped: contáctalo tú.</p>
      {resource.loading && !resource.data && <p role="status">Cargando solicitudes…</p>}
      {resource.error && <p className="text-red" role="alert">{resource.error}</p>}
      {resource.data?.requests.length === 0 && <p className="text-gray mt-2">No hay solicitudes pendientes.</p>}
      <ul className="staff-grid">
        {resource.data?.requests.map(item => <Request key={item.id} item={item} open={open} />)}
      </ul>
      {resource.data?.decided?.length > 0 && (
        <>
          <h3 className="mt-4">Últimas solicitudes decididas</h3>
          <ul>
            {resource.data.decided.map(item => (
              <li key={item.id}>
                {item.reference} · {item.contact} · {item.status === 'confirmed' ? 'Confirmada · Reserva #' + item.reservationId : 'Rechazada'}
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
  const rooms = resource.data?.rooms.filter(room => room.category === item.category
    && (!wanted || String(room.amenities) === String(wanted)));
  return (
    <li className="staff-card">
      <h3>{item.reference} · {item.guestName}</h3>
      <p>Contacto: {item.contact}</p>
      <p>{item.category} · {item.checkIn} a {item.checkOut} · {item.guests} huésped(es)</p>
      {wanted && <p>Servicios solicitados: {optionServices(wanted)}</p>}
      <div className="staff-controls mt-2">
        <button type="button" className="admin-btn admin-btn-primary" onClick={() => setChecking(true)}>Revisar disponibilidad</button>
        <button type="button" className="admin-btn staff-secondary" onClick={() => open({
          title: 'Rechazar solicitud ' + item.reference, action: 'Rechazar solicitud', success: 'Solicitud rechazada.',
          fields: [{ name: 'reason', label: 'Motivo', required: true, minLength: 5, maxLength: 200 }],
          body: values => ({ path: '/stay-requests', action: 'reject', id: item.id, reason: values.reason }),
        })}>Rechazar</button>
      </div>
      {checking && resource.loading && <p role="status">Consultando…</p>}
      {checking && resource.error && <p className="text-red" role="alert">{resource.error}</p>}
      {checking && rooms?.length === 0 && <p role="alert">La disponibilidad cambió: no quedan habitaciones de esa categoría{wanted && ' con esos servicios'} en esas fechas.</p>}
      {checking && rooms?.map(room => (
        <button type="button" key={room.id} className="admin-btn staff-secondary mt-2" onClick={() => open({
          title: 'Confirmar ' + item.reference + ' · Hab. ' + room.code, action: 'Confirmar reserva',
          success: 'Reserva confirmada y vinculada a la solicitud ' + item.reference + '.',
          intro: 'Total ' + money(room.total) + '. No se cobra ni se envía ningún mensaje.',
          body: () => ({ path: '/stay-requests', action: 'confirm', id: item.id, roomId: room.id, expectedNightlyRate: room.nightlyRate }),
        })}>Confirmar en Hab. {room.code} · {money(room.total)}</button>
      ))}
    </li>
  );
}
