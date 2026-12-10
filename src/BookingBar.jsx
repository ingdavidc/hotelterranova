import { useRef, useState } from 'react';
import { Calendar, Users, X } from 'lucide-react';
import { optionServices } from './admin/amenities.js';
import { money } from './admin/cashLedger.js';
import { staffRequest } from './admin/staffApi.js';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
const failure = error => error.status === 404
  ? 'La consulta en línea no está disponible en esta demostración local.'
  : error.status ? error.message : 'No pudimos conectar. Revisa tu conexión e intenta de nuevo.';
// Sin `amenities` (base anterior) la opción es solo la categoría.
const optionKey = item => JSON.stringify([item.category, item.amenities]);
const optionName = item => item.amenities ? item.category + ' · ' + optionServices(item.amenities) : item.category;

/** Consulta disponibilidad real del hotel y envía solicitudes. Nunca confirma una reserva. */
export default function BookingBar() {
  const [form, setForm] = useState({ checkIn: '', checkOut: '', guests: '1' });
  const [result, setResult] = useState(null);
  const [status, setStatus] = useState({ busy: false, error: '' });
  const [selected, setSelected] = useState(null);
  const [person, setPerson] = useState({ guestName: '', contact: '' });
  const [reference, setReference] = useState('');
  const attempt = useRef({ key: '', id: '' });
  const latest = useRef(0);

  const change = name => event => {
    latest.current += 1;
    setForm(current => ({ ...current, [name]: event.target.value }));
    setResult(null);
    setStatus({ busy: false, error: '' });
  };

  async function search(event) {
    event.preventDefault();
    const turn = ++latest.current;
    setResult(null);
    setSelected(null);
    setReference('');
    setStatus({ busy: true, error: '' });
    try {
      const data = await staffRequest('/public/availability?' + new URLSearchParams(form));
      if (turn !== latest.current) return;
      setResult(data);
      setStatus({ busy: false, error: '' });
    } catch (error) {
      if (turn === latest.current) setStatus({ busy: false, error: failure(error) });
    }
  }

  async function send(event) {
    event.preventDefault();
    const body = {
      mode: result.example ? 'example' : 'real', checkIn: result.checkIn, checkOut: result.checkOut,
      guests: result.guests, category: selected.category,
      ...(selected.amenities && { amenities: selected.amenities }), ...person,
    };
    // El mismo envío conserva su clave: reintentar no crea otra solicitud.
    const key = JSON.stringify(body);
    if (attempt.current.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    setStatus({ busy: true, error: '' });
    try {
      const data = await staffRequest('/public/stay-requests', { method: 'POST', body: { ...body, requestId: attempt.current.id } });
      setReference(data.reference);
      setStatus({ busy: false, error: '' });
    } catch (error) {
      setStatus({ busy: false, error: failure(error) });
    }
  }

  const close = () => { latest.current += 1; setResult(null); setStatus({ busy: false, error: '' }); };
  const choices = result?.options ?? result?.categories;
  const sending = status.busy && result !== null;

  return (
    <div className="booking-bar-wrapper" id="reservar">
      <form className="booking-bar" onSubmit={search}>
        <div className="booking-field">
          <label htmlFor="booking-check-in">Llegada</label>
          <div className="input-wrapper">
            <Calendar className="input-icon" size={20} />
            <input id="booking-check-in" type="date" className="booking-input" required min={today()}
              value={form.checkIn} disabled={sending} onChange={change('checkIn')} />
          </div>
        </div>
        <div className="booking-field">
          <label htmlFor="booking-check-out">Salida</label>
          <div className="input-wrapper">
            <Calendar className="input-icon" size={20} />
            <input id="booking-check-out" type="date" className="booking-input" required min={form.checkIn || today()}
              value={form.checkOut} disabled={sending} onChange={change('checkOut')} />
          </div>
        </div>
        <div className="booking-field">
          <label htmlFor="booking-guests">Huéspedes</label>
          <div className="input-wrapper">
            <Users className="input-icon" size={20} />
            <select id="booking-guests" className="booking-input booking-select" value={form.guests} disabled={sending} onChange={change('guests')}>
              {[1, 2, 3, 4, 5, 6].map(count => <option key={count} value={count}>{count === 1 ? '1 huésped' : count + ' huéspedes'}</option>)}
            </select>
          </div>
        </div>
        <div className="booking-action">
          <button type="submit" className="btn btn--dark btn--full" disabled={status.busy}>
            {status.busy && !result ? 'Consultando…' : 'Ver Disponibilidad'}
          </button>
        </div>
      </form>

      {status.error && !result && <p className="booking-message" role="alert">{status.error}</p>}

      {result && (
        <section className="booking-results" aria-live="polite">
          <button type="button" className="booking-close" disabled={sending} onClick={close} aria-label="Cerrar resultados"><X size={20} /></button>
          <h2>{result.example ? 'Disponibilidad de ejemplo' : 'Disponibilidad'}</h2>
          {result.example && <p><strong>Datos de prueba:</strong> no corresponden a habitaciones ni tarifas reales.</p>}
          <p>{result.checkIn} a {result.checkOut} · {result.nights} noche(s)</p>
          {reference ? (
            <p role="status">
              <strong>Solicitud registrada: {reference}.</strong>{selected?.amenities && ' Elegiste ' + optionName(selected) + '.'} Todavía no es una reserva confirmada ni se ha hecho ningún cobro.
              Recepción debe revisarla. Guarda esta referencia; no se envían mensajes automáticos.
            </p>
          ) : (
            <>
              {choices.length === 0 && <p>No hay habitaciones disponibles para esa búsqueda.</p>}
              <ul>
                {choices.map(item => (
                  <li key={optionKey(item)}>
                    <span><strong>{item.category}</strong>{item.amenities && ' · ' + optionServices(item.amenities)} · {item.available} disponible(s) · desde {money(item.nightlyRateFrom)} por noche · total desde {money(item.totalFrom)}</span>
                    <button type="button" className="btn btn--outline" aria-label={item.amenities ? 'Solicitar ' + optionName(item) : undefined}
                      aria-pressed={selected !== null && optionKey(selected) === optionKey(item)} disabled={sending}
                      onClick={() => { setSelected(item); setStatus({ busy: false, error: '' }); }}>Solicitar</button>
                  </li>
                ))}
              </ul>
              {selected && (
                <form onSubmit={send}>
                  <h3>Solicitar estancia · {optionName(selected)}</h3>
                  {result.example && <p role="note"><strong>Usa datos ficticios.</strong> Este formulario está en modo ejemplo.</p>}
                  <label>Nombre
                    <input required minLength={2} maxLength={80} autoComplete="name" value={person.guestName} disabled={sending}
                      onChange={event => setPerson({ ...person, guestName: event.target.value })} />
                  </label>
                  <label>Un teléfono o un correo
                    <input required minLength={7} maxLength={100} value={person.contact} disabled={sending}
                      onChange={event => setPerson({ ...person, contact: event.target.value })} />
                  </label>
                  <p>Usaremos estos datos solo para responder tu solicitud. No se reserva ni se cobra al enviarla.</p>
                  {status.error && <p className="booking-error" role="alert">{status.error}</p>}
                  <button type="submit" className="btn btn--primary" disabled={status.busy}>
                    {status.busy ? 'Enviando…' : 'Enviar solicitud'}
                  </button>
                </form>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
