import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useAdmin } from './AdminContext.js';
import { hotelDate, summarizeDay } from './cash.js';
import OperationalCashDesk from './OperationalCashDesk';
import { ReceiptText, Wallet } from 'lucide-react';
import { EmptyState, Metric, SectionHeading } from './ui.jsx';

const timeFormat = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit',
});

/** Con cuenta del personal usa la caja persistente; sin ella, la demostración local. */
export default function CashDesk() {
  const { user, cashSession } = useOutletContext();
  // Al salir se vuelve a montar: el arqueo parte de cifras recién consultadas.
  return user ? <OperationalCashDesk key={cashSession.cashTask === 'close' ? 'closing' : 'cash'} user={user} cashSession={cashSession} fallback={<DemoCashDesk />} /> : <DemoCashDesk />;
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
    <>
      <p className="mode-note" role="note"><strong>Demostración local:</strong> datos en memoria que se pierden al recargar.</p>
      <dl className="metric-grid" aria-label="Cifras de caja">
        <Metric className="is-feature" icon={Wallet} label="Total del día" value={`$ ${revenue.toLocaleString('es-CO')}`} note="COP" />
        <Metric className="tone-available" icon={ReceiptText} label="Movimientos de hoy" value={movements.length} />
      </dl>
      <section className="admin-panel">
        <SectionHeading icon={ReceiptText} title={`Caja del día · ${date}`} />
        {movements.length === 0 ? (
          <EmptyState icon={ReceiptText} title="No hay movimientos registrados hoy." />
        ) : (
          <div className="admin-table-scroll" role="region" aria-label="Movimientos de caja del día" tabIndex={0}>
            <table className="admin-table cash-table">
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
      </section>
    </>
  );
}
