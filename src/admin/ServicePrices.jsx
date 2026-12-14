import { useState } from 'react';
import { Tags } from 'lucide-react';
import { useStaffResource } from './staffResource.js';
import { SectionHeading } from './ui.jsx';

const FIELDS = [
  ['short_stay', 'Rato de 3 horas', 'Valor del rato, también el que informa el bot. Si se pasa de 3 horas se cobra la tarifa completa de la habitación.'],
  ['companion', 'Acompañante', 'Por persona y por noche. La tarifa de la habitación cubre solo al titular.'],
  ['air_conditioning', 'Aire acondicionado', 'Por habitación y por noche, en las que lo tienen.'],
  ['jacuzzi', 'Jacuzzi', 'Por habitación y por noche, en las que lo tienen.'],
  ['breakfast', 'Desayuno', 'Por huésped y por noche.'],
];

/** Un solo precio por servicio para todas las habitaciones del hotel. */
export default function ServicePrices({ run }) {
  const { data, error, refresh } = useStaffResource('/service-prices');
  return (
    <section className="admin-panel">
      <SectionHeading icon={Tags} title="Precios para todas las habitaciones"
        description="Aplican a ingresos, reservas, la página web y el asistente de WhatsApp. Lo que ya está reservado conserva su valor." />
      {error && <p className="text-red" role="alert">{error} <button type="button" className="admin-btn" onClick={refresh}>Reintentar</button></p>}
      {!data && !error && <p role="status">Cargando precios…</p>}
      {data && <PriceForm prices={data.prices} run={run} />}
    </section>
  );
}

function PriceForm({ prices, run }) {
  const [values, setValues] = useState(() => Object.fromEntries(FIELDS.map(([key]) => [key, String(prices[key] ?? '')])));
  const [status, setStatus] = useState({ busy: false, error: '' });

  async function save(event) {
    event.preventDefault();
    setStatus({ busy: true, error: '' });
    try {
      await run({
        path: '/service-prices',
        prices: Object.fromEntries(FIELDS.map(([key]) => [key, values[key] ? Number(values[key]) : null])),
      }, 'Precios guardados.');
      setStatus({ busy: false, error: '' });
    } catch (failure) {
      setStatus({ busy: false, error: failure.message });
    }
  }

  return (
    <form onSubmit={save}>
      <div className="field-grid">
        {FIELDS.map(([key, label, help]) => (
          <div className="form-group" key={key}>
            <label htmlFor={'price-' + key}>{label} (COP)</label>
            <input id={'price-' + key} className="admin-input" type="number" inputMode="numeric" step={1} min={1} max={1000000000}
              aria-describedby={'price-help-' + key} placeholder="No se ofrece" value={values[key]}
              onChange={event => setValues(current => ({ ...current, [key]: event.target.value }))} />
            <p id={'price-help-' + key} className="text-sm text-gray">{help}</p>
          </div>
        ))}
      </div>
      <p className="mb-3">Deja un valor vacío si el hotel no lo cobra o no lo ofrece.</p>
      {status.error && <p className="text-red mb-2" role="alert">{status.error}</p>}
      <button type="submit" className="admin-btn admin-btn-primary" disabled={status.busy}>{status.busy ? 'Guardando…' : 'Guardar precios'}</button>
    </form>
  );
}
