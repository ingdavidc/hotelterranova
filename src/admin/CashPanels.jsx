import { useEffect, useState } from 'react';
import { Banknote, CircleCheck, Clock, Undo2 } from 'lucide-react';
import AdminDialog from './AdminDialog';
import { EmptyState, SectionHeading } from './ui.jsx';
import { METHODS, REFUND_KINDS, STATUSES, money } from './cashLedger.js';
import { useStaffResource } from './staffResource.js';

const dateTime = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' });
const when = value => dateTime.format(new Date(value));

/**
 * Sin texto muestra las sugerencias recientes; con texto busca en todo el historial.
 * `children` dibuja cada cuenta. `openOnly` oculta las cerradas.
 */
export function AccountSearch({ id, version, suggestions, openOnly = false, children }) {
  const [text, setText] = useState('');
  const [settled, setSettled] = useState('');
  const term = text.trim();

  useEffect(() => {
    const timer = setTimeout(() => setSettled(term), 300);
    return () => clearTimeout(timer);
  }, [term]);

  // Mientras se escribe no hay ruta, así no aparecen resultados de un texto anterior.
  const resource = useStaffResource(term && settled === term ? '/cash?q=' + encodeURIComponent(term) + '&v=' + version : null);
  const found = term ? resource.data?.folios : suggestions;
  const accounts = found?.filter(item => !openOnly || !item.settledAt);

  return (
    <>
      <div className="form-group mt-2">
        <label htmlFor={id}>Buscar por referencia o huésped (incluye cuentas {openOnly ? 'antiguas abiertas' : 'cerradas y antiguas'})</label>
        <input id={id} className="admin-input" type="search" maxLength={80} autoComplete="off"
          value={text} onChange={event => setText(event.target.value)} />
      </div>
      {term && !found && !resource.error && <p role="status">Buscando…</p>}
      {term && resource.error && <p className="text-red" role="alert">{resource.error} <button type="button" className="admin-btn" onClick={resource.refresh}>Reintentar</button></p>}
      {accounts?.length === 0 && (
        <p className="text-gray mb-2" role="status">
          {!term ? 'No hay cuentas sugeridas. Abre una cuenta de estadía o usa la búsqueda.'
            : found.length ? 'Las cuentas encontradas están cerradas y no admiten cobros.'
              : 'No se encontraron cuentas con «' + term + '».'}
        </p>
      )}
      {accounts?.length > 0 && <ul className="staff-grid">{accounts.map(children)}</ul>}
      {term && resource.data?.more && <p className="text-sm text-gray mt-2">Hay más de 50 coincidencias. Escribe algo más preciso.</p>}
    </>
  );
}

export function TodayCollections({ today, isAdmin, onOpen }) {
  return (
    <section className="admin-panel" aria-label="Cobros del día">
      <SectionHeading icon={Banknote} title={`Cobros del día · ${isAdmin ? 'todos los turnos' : 'mis turnos'}`}
        description={`${today.date}, hora de Bogotá. No incluye el fondo inicial de la caja.`} />
      <dl className="cash-breakdown">
        <div><dt>Total cobrado:</dt><dd><strong>{money(today.total)}</strong></dd></div>
        {Object.entries(METHODS).map(([key, label]) => <div key={key}><dt>{label}:</dt><dd>{money(today[key])}</dd></div>)}
        <div><dt>Devoluciones confirmadas hoy:</dt><dd>{money(today.refunded)}</dd></div>
      </dl>
      {today.entries.length === 0 ? <p className="text-gray mt-2">Hoy no hay cobros ni devoluciones.</p> : (
        <div className="admin-table-scroll mt-2" role="region" aria-label="Movimientos de hoy" tabIndex={0}>
          <table className="admin-table cash-table">
            <thead><tr><th>Fecha y hora</th><th>Tipo</th><th>Cuenta de estadía</th><th>Medio</th><th>Valor</th><th>Registró</th></tr></thead>
            <tbody>
              {today.entries.map(entry => (
                <tr key={entry.type + entry.id}>
                  <td>{when(entry.createdAt)}</td>
                  <td>{{ payment: 'Cobro', advance: 'Abono anticipado', refund: 'Devolución' }[entry.type]}</td>
                  <td><button type="button" className="admin-btn staff-secondary" onClick={() => onOpen(entry.folioId)}>{entry.detail}</button></td>
                  <td>{METHODS[entry.method]}</td>
                  <td>{(entry.type === 'refund' ? '− ' : '') + money(entry.amount)}</td>
                  <td>{entry.actorName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {today.count > today.entries.length && (
        <p className="text-sm text-gray mt-2">Se muestran los {today.entries.length} más recientes de {today.count}. Los totales incluyen todos.</p>
      )}
    </section>
  );
}

export function Receivables({ receivables, onOpen }) {
  const { count, total, accounts } = receivables;
  return (
    <section className="admin-panel" aria-label="Saldos pendientes del hotel">
      <SectionHeading icon={Clock} title="Saldos pendientes del hotel"
        description="Todas las cuentas de estadía abiertas con saldo, sin importar el turno." />
      <p className="cash-total">{money(total)} por cobrar en {count} {count === 1 ? 'cuenta' : 'cuentas'}</p>
      {count === 0 && <EmptyState icon={CircleCheck} title="No hay saldos pendientes." />}
      <ul className="staff-grid">
        {accounts.map(account => (
          <li className="staff-card is-alert" key={account.id}>
            <h3>{account.reference} · {account.label}</h3>
            <p className="card-figure">Debe {money(account.balance)}</p>
            <button type="button" className="admin-btn staff-secondary mt-2" aria-label={'Cobrar cuenta ' + account.reference}
              onClick={() => onOpen(account.id)}>Ver y cobrar</button>
          </li>
        ))}
      </ul>
      {count > accounts.length && (
        <p className="text-sm text-gray mt-2">Se muestran las {accounts.length} cuentas con mayor saldo de {count}. El total incluye todas.</p>
      )}
    </section>
  );
}

export function Refunds({ refunds, isAdmin, onDecide }) {
  return (
    <section className="admin-panel" aria-label="Devoluciones">
      <SectionHeading icon={Undo2} title="Devoluciones"
        description="Una solicitud pendiente no mueve dinero. Administración la confirma después de entregar o devolver el valor." />
      {refunds.length === 0 && <EmptyState icon={Undo2} title="No hay devoluciones." />}
      <ul className="staff-grid">
        {refunds.map(refund => (
          <li className={`staff-card ${refund.status === 'pending' ? 'is-alert' : ''}`} key={refund.id}>
            <h3>{money(refund.amount)} · {METHODS[refund.method]}</h3>
            <p>{refund.account}</p>
            <p>{REFUND_KINDS[refund.kind]}: {refund.reason}</p>
            <p className="text-sm text-gray">Solicitó {refund.actorName} · {when(refund.createdAt)} · turno {refund.shiftId}</p>
            <p>{STATUSES[refund.status]}{refund.decidedName && ' por ' + refund.decidedName}{refund.decidedAt && ' · ' + when(refund.decidedAt)}</p>
            {(refund.reference || refund.decisionNote) && <p className="text-sm text-gray">{refund.reference || refund.decisionNote}</p>}
            {isAdmin && refund.status === 'pending' && (
              <div className="staff-controls mt-2">
                <button type="button" className="admin-btn staff-secondary" onClick={() => onDecide(refund, true)}>Confirmar devolución</button>
                <button type="button" className="admin-btn staff-secondary" onClick={() => onDecide(refund, false)}>Rechazar</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Solicitud desde la cuenta original: cobro, tipo, importe y causa. */
export function RefundForm({ account, shiftId, example, submitState, onCancel }) {
  const { folio, payments, charges, creditAvailable } = account;
  const openPayments = payments.filter(item => item.available > 0);
  const openCharges = charges.filter(item => item.available > 0);
  const [kind, setKind] = useState(creditAvailable > 0 ? 'credit' : 'adjustment');
  const [paymentId, setPaymentId] = useState(String(openPayments[0]?.id ?? ''));
  const [chargeId, setChargeId] = useState(String(openCharges[0]?.id ?? ''));
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const { busy, error, submit } = submitState;
  const payment = openPayments.find(item => String(item.id) === paymentId);
  const charge = openCharges.find(item => String(item.id) === chargeId);
  const limit = Math.max(0, Math.min(payment?.available ?? 0, kind === 'credit' ? creditAvailable : charge?.available ?? 0));

  return (
    <AdminDialog title={'Solicitar devolución · ' + folio.reference} onCancel={() => !busy && onCancel()}>
      <form className="mt-3" onSubmit={event => {
        event.preventDefault();
        submit({
          action: 'refund_request', mode: example ? 'example' : 'real', shiftId, folioId: folio.id, kind,
          paymentId: Number(paymentId), amount: Number(amount), reason, ...(kind === 'adjustment' && { chargeId: Number(chargeId) }),
        }, 'Devolución solicitada. Queda pendiente de Administración.');
      }}>
        {example && <p className="mb-2"><strong>Registro de EJEMPLO.</strong></p>}
        <div className="form-group">
          <label htmlFor="refund-kind">Qué se devuelve</label>
          <select id="refund-kind" className="admin-select" value={kind} onChange={event => setKind(event.target.value)}>
            {Object.entries(REFUND_KINDS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
        </div>
        <p className="mb-2 text-sm">
          {kind === 'credit'
            ? 'Dinero que sobra en la cuenta, por ejemplo un anticipo no consumido. Saldo a favor disponible: ' + money(creditAvailable) + '.'
            : 'Por un cobro erróneo o un servicio cancelado: se descuenta el cargo y se devuelve el mismo valor. El saldo de la cuenta no cambia.'}
        </p>
        <div className="form-group">
          <label htmlFor="refund-payment">Cobro o abono original</label>
          <select id="refund-payment" className="admin-select" required value={paymentId} onChange={event => setPaymentId(event.target.value)}>
            {openPayments.map(item => (
              <option key={item.id} value={item.id}>{METHODS[item.method]} {money(item.amount)} · {when(item.createdAt)} · disponible {money(item.available)}</option>
            ))}
          </select>
        </div>
        {kind === 'adjustment' && (
          <div className="form-group">
            <label htmlFor="refund-charge">Cargo que se ajusta</label>
            <select id="refund-charge" className="admin-select" required value={chargeId} onChange={event => setChargeId(event.target.value)}>
              {openCharges.map(item => <option key={item.id} value={item.id}>{item.concept} · disponible {money(item.available)}</option>)}
            </select>
          </div>
        )}
        <div className="form-group">
          <label htmlFor="refund-amount">Valor (COP), máximo {money(limit)}</label>
          <input id="refund-amount" className="admin-input" type="number" inputMode="numeric" step={1} min={1} max={limit} required
            value={amount} onChange={event => setAmount(event.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="refund-reason">Causa</label>
          <input id="refund-reason" className="admin-input" required minLength={5} maxLength={200}
            value={reason} onChange={event => setReason(event.target.value)} />
        </div>
        {payment && <p className="mb-2">Se devolverá por el medio original: {METHODS[payment.method]}.</p>}
        {limit === 0 && <p className="mb-2" role="status">No hay valor disponible para este tipo de devolución.</p>}
        {error && <p className="text-red mb-2" role="alert">{error}</p>}
        <div className="admin-dialog-actions">
          <button type="button" className="admin-btn staff-secondary" onClick={onCancel} disabled={busy}>Cerrar</button>
          <button type="submit" className="admin-btn admin-btn-primary" disabled={busy || limit === 0}>{busy ? 'Guardando…' : 'Enviar solicitud'}</button>
        </div>
      </form>
    </AdminDialog>
  );
}
