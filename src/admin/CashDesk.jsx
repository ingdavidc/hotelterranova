import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useAdmin } from './AdminContext.js';
import { hotelDate, summarizeDay } from './cash.js';
import OperationalCashDesk from './OperationalCashDesk';

const timeFormat = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit',
});

/** Con cuenta del personal usa la caja persistente; sin ella, la demostración local. */
export default function CashDesk() {
  const { user } = useOutletContext();
  return user ? <OperationalCashDesk user={user} fallback={<DemoCashDesk />} /> : <DemoCashDesk />;
}

/** Caja del día: movimientos de la demo de hoy (hora de Bogotá). Solo lectura. */
function DemoCashDesk() {
  const { salesHistory } = useAdmin();
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const { date, revenue } = summarizeDay(salesHistory, clock);
  const movements = salesHistory.filter(sale => hotelDate(sale.date) === date);
  return (
    <div className="admin-panel">
      <div className="admin-panel-header"><h2>Caja del día · {date}</h2></div>
      <p className="text-gray" role="note"><strong>Demostración local:</strong> datos en memoria que se pierden al recargar.</p>
      <p className="font-bold mt-2">Total del día: $ {revenue.toLocaleString('es-CO')} COP</p>
      {movements.length === 0 ? (
        <p className="text-gray mt-2">No hay movimientos registrados hoy.</p>
      ) : (
        <div className="admin-table-scroll mt-2" role="region" aria-label="Movimientos de caja del día" tabIndex={0}>
          <table className="admin-table">
            <thead>
              <tr><th>Hora</th><th>Concepto</th><th>Forma de pago</th><th>Referencia</th><th>Valor</th></tr>
            </thead>
            <tbody>
              {movements.map((s) => (
                <tr key={s.id}>
                  <td>{timeFormat.format(new Date(s.date))}</td>
                  <td>{s.description}</td>
                  <td>{s.method || 'Sin registrar'}</td>
                  <td>{s.reference || '—'}</td>
                  <td>$ {Number(s.amount).toLocaleString('es-CO')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
