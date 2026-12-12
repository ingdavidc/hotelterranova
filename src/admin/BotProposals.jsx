import { useRef, useState } from 'react';
import { CalendarCheck } from 'lucide-react';
import AdminDialog from './AdminDialog.jsx';
import { extraLinesText, optionServices } from './amenities.js';
import { money } from './cashLedger.js';
import { staffRequest } from './staffApi.js';
import { SectionHeading } from './ui.jsx';

const dayFormat = new Intl.DateTimeFormat('es-CO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const day = value => dayFormat.format(new Date(value + 'T12:00:00Z'));

/** Reservas que el bot dejó listas. Autorizar crea la reserva y le avisa al huésped por WhatsApp. */
export default function BotProposals({ data, refresh, openChat }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rejecting, setRejecting] = useState(null);
  // Reintentar la misma decisión conserva su requestId: nunca crea dos reservas.
  const attempts = useRef(new Map());
  const proposals = data?.proposals ?? [];

  async function decide(item, action, extra, message) {
    const key = action + ':' + item.id + ':' + (extra.roomId ?? '');
    if (!attempts.current.has(key)) attempts.current.set(key, crypto.randomUUID());
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await staffRequest('/stay-requests', { method: 'POST', body: {
        action, id: item.id, mode: data.mode, requestId: attempts.current.get(key), ...extra } });
      setRejecting(null);
      setNotice(message);
    } catch (failure) {
      if (failure.status >= 400 && failure.status < 500) attempts.current.delete(key);
      setRejecting(null);
      setError(failure.message);
    } finally {
      setBusy(false);
      refresh();
    }
  }

  return (
    <>
      <p className="text-green" role="status">{notice}</p>
      {error && <p className="text-red mb-2" role="alert">{error}</p>}
      {proposals.length > 0 && (
        <section className="admin-panel">
          <SectionHeading icon={CalendarCheck} title={'Reservas por autorizar (' + proposals.length + ')'}
            description="El asistente ya acordó fechas y precio con el huésped. Al autorizar se crea la reserva y le llega la confirmación por WhatsApp." />
          <ul className="staff-grid">
            {proposals.map(item => (
              <li key={item.id} className="staff-card is-alert">
                <div className="card-top">
                  <h3>{item.guestName}</h3>
                  <span className={item.room ? 'tag is-ok' : 'tag is-bad'}>{item.room ? 'Hab. ' + item.room.code : 'Sin cupo'}</span>
                </div>
                <p><strong>{day(item.checkIn)} a {day(item.checkOut)}</strong> · {item.guests} huésped(es)</p>
                <p>{item.category} · {optionServices(item.amenities)}</p>
                {item.lines?.length > 0 && <p>Adicionales: {extraLinesText(item.lines)}</p>}
                <p><strong>{money(item.total)}</strong> en total · {item.contact}</p>
                {!item.room && <p role="alert">Ya no queda una habitación como la ofrecida. Escríbele al huésped o no la autorices.</p>}
                <div className="staff-controls">
                  {item.room && (
                    <button type="button" className="admin-btn admin-btn-primary" disabled={busy}
                      onClick={() => decide(item, 'confirm', { roomId: item.room.id, expectedNightlyRate: item.nightlyRate },
                        'Reserva de ' + item.guestName + ' lista en la Hab. ' + item.room.code + '. El aviso al huésped quedó en cola.')}>
                      Autorizar reserva
                    </button>
                  )}
                  <button type="button" className="admin-btn" onClick={() => openChat(item.conversationId)}>Ver chat</button>
                  <button type="button" className="admin-btn" disabled={busy} onClick={() => setRejecting(item)}>No autorizar</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {rejecting && (
        <AdminDialog title={'No autorizar la reserva de ' + rejecting.guestName} onCancel={() => setRejecting(null)}>
          <form onSubmit={event => {
            event.preventDefault();
            decide(rejecting, 'reject', { reason: new FormData(event.currentTarget).get('reason').trim() },
              'Reserva no autorizada. El aviso al huésped quedó en cola.');
          }}>
            <p>El huésped recibirá un mensaje amable preguntando si le sirve otra fecha. El motivo es interno.</p>
            <label htmlFor="proposal-reason">Motivo</label>
            <input id="proposal-reason" name="reason" className="admin-input" required minLength={5} maxLength={200} />
            <div className="staff-controls">
              <button type="submit" className="admin-btn admin-btn-primary" disabled={busy}>No autorizar</button>
              <button type="button" className="admin-btn" onClick={() => setRejecting(null)}>Volver</button>
            </div>
          </form>
        </AdminDialog>
      )}
    </>
  );
}
