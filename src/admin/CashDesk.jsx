import { useEffect, useState } from 'react';
import { useAdmin } from './AdminContext.js';
import { hotelDate, summarizeDay } from './cash.js';

const timeFormat = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit',
});

/** Caja del día: movimientos de la demo de hoy (hora de Bogotá). Solo lectura. */
export default function CashDesk() {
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
