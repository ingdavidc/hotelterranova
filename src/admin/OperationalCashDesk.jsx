import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDownToLine, ArrowUpFromLine, Banknote, Clock, History, ReceiptText, Wallet } from 'lucide-react';
import AdminDialog from './AdminDialog';
import { EmptyState, SectionHeading } from './ui.jsx';
import { AccountSearch, Receivables, RefundForm, Refunds, TodayCollections } from './CashPanels.jsx';
import { ENTRY_TYPES, METHODS, STATUSES, createCashSender, money, shiftReportCsv } from './cashLedger.js';
import { signOutStep } from './cashSession.js';
import { staffRequest } from './staffApi.js';
import { useStaffResource } from './staffResource.js';

const sendCash = createCashSender(body => staffRequest('/cash', { method: 'POST', body }));
const dateTime = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' });
const when = value => dateTime.format(new Date(value));
const amountProps = { type: 'number', step: 1, max: 1000000000, inputMode: 'numeric', required: true };

// La función base publicada aún dice «folio»; aquí se muestra el nombre actual.
const SERVER_MESSAGES = {
  'Folio no encontrado.': 'Cuenta de estadía no encontrada.',
  'Ya existe un folio con esa referencia.': 'Ya existe una cuenta de estadía con esa referencia.',
  'El folio ya está liquidado.': 'La cuenta de estadía ya está cerrada.',
  'El folio solo puede liquidarse con saldo cero.': 'La cuenta solo puede cerrarse con saldo cero.',
  'Administración debe decidir las salidas pendientes antes del cierre.': 'Administración debe decidir las salidas y devoluciones pendientes antes del cierre.',
};

function balanceText(balance) {
  if (balance === 0) return 'Saldo $ 0';
  return balance > 0 ? 'Saldo por cobrar ' + money(balance) : 'Saldo a favor ' + money(-balance);
}

function Field({ field, value, onChange }) {
  const id = 'cash-' + field.name;
  const { name, label, options, ...props } = field;
  return (
    <div className="form-group">
      <label htmlFor={id}>{label}</label>
      {options ? (
        <select id={id} className="admin-select" value={value} onChange={event => onChange(name, event.target.value)}>
          {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
      ) : (
        <input id={id} className="admin-input" {...props} value={value} onChange={event => onChange(name, event.target.value)} />
      )}
    </div>
  );
}

function useSubmit(onSaved, actorId) {
  const [status, setStatus] = useState({ busy: false, error: '' });
  async function submit(body, message) {
    setStatus({ busy: true, error: '' });
    try {
      await sendCash(body, actorId);
      onSaved(message);
    } catch (error) {
      setStatus({ busy: false, error: SERVER_MESSAGES[error.message] || error.message });
    }
  }
  return { ...status, submit };
}

function Actions({ busy, label, cancelLabel = 'Cerrar', onCancel }) {
  return (
    <div className="admin-dialog-actions">
      <button type="button" className="admin-btn staff-secondary" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
      <button type="submit" className="admin-btn admin-btn-primary" disabled={busy}>{busy ? 'Guardando…' : label}</button>
    </div>
  );
}

/** Diálogo de formulario: `config.body` convierte los valores escritos en la operación. */
function CashForm({ config, example, actorId, onCancel, onSaved }) {
  const [values, setValues] = useState(() => Object.fromEntries(
    (config.fields || []).map(field => [field.name, field.options ? Object.keys(field.options)[0] : '']),
  ));
  const { busy, error, submit } = useSubmit(onSaved, actorId);
  const difference = config.countedExpected === undefined || values.countedAmount === ''
    ? null : Number(values.countedAmount) - config.countedExpected;
  return (
    <AdminDialog title={config.title} onCancel={() => !busy && onCancel()}>
      <form className="mt-3" onSubmit={event => {
        event.preventDefault();
        submit({ ...config.body(values), mode: example ? 'example' : 'real' }, config.success);
      }}>
        {example && <p className="mb-2"><strong>Registro de EJEMPLO.</strong></p>}
        {config.intro && <p className="mb-2">{config.intro}</p>}
        {(config.fields || []).map(field => (
          <Field key={field.name} field={field} value={values[field.name]}
            onChange={(name, value) => setValues(current => ({ ...current, [name]: value }))} />
        ))}
        {difference !== null && (
          <p className="font-bold mb-2" role="status">
            {difference === 0 ? 'El conteo coincide.' : (difference < 0 ? 'Faltante ' : 'Sobrante ') + money(Math.abs(difference))}
          </p>
        )}
        {error && <p className="text-red mb-2" role="alert">{error}</p>}
        <Actions busy={busy} label={config.action} cancelLabel={config.cancelLabel} onCancel={onCancel} />
      </form>
    </AdminDialog>
  );
}

function PaymentForm({ folio, shiftId, example, actorId, onCancel, onSaved }) {
  const [kind, setKind] = useState(folio.balance > 0 ? 'payment' : 'advance');
  const [lines, setLines] = useState([{ key: 0, method: 'cash', amount: '', reference: '' }]);
  const { busy, error, submit } = useSubmit(onSaved, actorId);
  const total = lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
  const change = (key, name, value) => setLines(current => current.map(line => line.key === key ? { ...line, [name]: value } : line));

  function save(event) {
    event.preventDefault();
    submit({
      action: 'payment_add', mode: example ? 'example' : 'real', folioId: folio.id, shiftId, kind,
      lines: lines.map(({ method, amount, reference }) => ({ method, amount: Number(amount), reference })),
    }, kind === 'advance' ? 'Anticipo registrado.' : 'Pago registrado.');
  }

  return (
    <AdminDialog title={'Registrar cobro o abono · ' + folio.reference} onCancel={() => !busy && onCancel()}>
      <form className="mt-3" onSubmit={save}>
        {example && <p className="mb-2"><strong>Registro de EJEMPLO.</strong></p>}
        <p className="mb-2">{balanceText(folio.balance)}. Este formulario registra dinero ya recibido; no procesa cobros.</p>
        <Field field={{
          name: 'kind', label: 'Tipo',
          options: { ...(folio.balance > 0 && { payment: 'Pago del saldo' }), advance: 'Anticipo (abono a favor)' },
        }} value={kind} onChange={(name, value) => setKind(value)} />
        {lines.map((line, index) => (
          <fieldset key={line.key} className="mb-2">
            <legend>Medio {index + 1}</legend>
            <Field field={{ name: 'method-' + line.key, label: 'Medio de pago', options: METHODS }} value={line.method}
              onChange={(name, value) => change(line.key, 'method', value)} />
            <Field field={{ name: 'amount-' + line.key, label: 'Valor (COP)', min: 1, ...amountProps }} value={line.amount}
              onChange={(name, value) => change(line.key, 'amount', value)} />
            {line.method !== 'cash' && (
              <Field field={{ name: 'reference-' + line.key, label: 'Número de comprobante (nunca el de la tarjeta)', required: true, minLength: 3, maxLength: 60 }}
                value={line.reference} onChange={(name, value) => change(line.key, 'reference', value)} />
            )}
            {lines.length > 1 && (
              <button type="button" className="admin-btn staff-secondary" disabled={busy}
                onClick={() => setLines(current => current.filter(item => item.key !== line.key))}>Quitar medio {index + 1}</button>
            )}
          </fieldset>
        ))}
        {lines.length < 10 && (
          <button type="button" className="admin-btn staff-secondary mb-2" disabled={busy}
            onClick={() => setLines(current => [...current, { key: current.at(-1).key + 1, method: 'card', amount: '', reference: '' }])}>
            Agregar otro medio
          </button>
        )}
        <p className="font-bold mb-2">Total: {money(total)}</p>
        {error && <p className="text-red mb-2" role="alert">{error}</p>}
        <Actions busy={busy} label="Registrar" onCancel={onCancel} />
      </form>
    </AdminDialog>
  );
}

function EntryTable({ label, entries }) {
  if (!entries.length) return <p className="text-gray mt-2">Sin movimientos.</p>;
  return (
    <div className="admin-table-scroll mt-2" role="region" aria-label={label} tabIndex={0}>
      <table className="admin-table cash-table">
        <thead><tr><th>Fecha y hora</th><th>Tipo</th><th>Detalle</th><th>Medio</th><th>Valor</th><th>Registró</th></tr></thead>
        <tbody>
          {entries.map(entry => (
            <tr key={entry.type + entry.id}>
              <td>{when(entry.createdAt)}</td>
              <td>{ENTRY_TYPES[entry.type]}{entry.status && entry.status !== 'done' && ' · ' + STATUSES[entry.status]}</td>
              <td>{[entry.detail, entry.reference, entry.decisionNote].filter(Boolean).join(' · ') || '—'}</td>
              <td>{METHODS[entry.method] || '—'}</td>
              <td>{money(entry.amount)}</td>
              <td>{entry.actorName}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RefundDialog({ actorId, onSaved, ...props }) {
  const submitState = useSubmit(onSaved, actorId);
  return <RefundForm {...props} submitState={submitState} />;
}

// Referencia estable: desplaza la vista solo cuando se abre la cuenta.
const reveal = node => node?.scrollIntoView({ block: 'start' });

function FolioDetail({ id, version, shiftId, intent, onIntent, onForm, example, actorId, onSaved, onClose }) {
  const resource = useStaffResource('/cash?folioId=' + id + '&v=' + version);
  const { folio, entries, payments = [] } = resource.data || {};
  const refundable = payments.some(payment => payment.available > 0);
  return (
    <section className="admin-panel" aria-label="Detalle de la cuenta de estadía" ref={reveal}>
      <div className="staff-controls">
        <h2>{folio ? 'Cuenta de estadía ' + folio.reference + ' · ' + folio.label : 'Cuenta de estadía'}</h2>
        <button type="button" className="admin-btn staff-secondary" onClick={onClose}>Ocultar</button>
      </div>
      {resource.loading && <p role="status">Cargando cuenta…</p>}
      {resource.error && <p className="text-red" role="alert">{resource.error} <button className="admin-btn" onClick={resource.refresh}>Reintentar</button></p>}
      {folio && (
        <>
          <dl className="folio-figures mt-3">
            <div><dt>Cargo total:</dt><dd>{money(folio.charged)}</dd></div>
            <div><dt>Abonado:</dt><dd>{money(folio.paid)}</dd></div>
            <div><dt>Saldo:</dt><dd><strong>{balanceText(folio.balance)}</strong></dd></div>
          </dl>
          {folio.refunded > 0 && (
            <p className="text-sm text-gray">
              Ya se descontaron devoluciones confirmadas por {money(folio.refunded)} del abonado
              {folio.adjusted > 0 && ', y ajustes por ' + money(folio.adjusted) + ' del cargo total'}.
            </p>
          )}
          {folio.settledAt && <p className="font-bold mt-2">Cuenta cerrada por {folio.settledName}.</p>}
          <button type="button" className="admin-btn staff-secondary mt-2" disabled={!shiftId || !refundable}
            onClick={() => onIntent('refund')}>Solicitar devolución</button>
          {!folio.settledAt && (
            <div className="staff-controls mt-2">
              <button type="button" className="admin-btn staff-secondary" onClick={() => onForm({
                title: 'Agregar cargo · ' + folio.reference, action: 'Agregar cargo', success: 'Cargo agregado.',
                fields: [
                  { name: 'concept', label: 'Concepto', required: true, minLength: 3, maxLength: 120 },
                  { name: 'amount', label: 'Valor (COP)', min: 1, ...amountProps },
                ],
                body: values => ({ action: 'charge_add', folioId: folio.id, concept: values.concept, amount: Number(values.amount) }),
              })}>Agregar cargo</button>
              <button type="button" className="admin-btn staff-secondary" disabled={!shiftId} onClick={() => onIntent('pay')}>Registrar cobro o abono</button>
              <button type="button" className="admin-btn staff-secondary" disabled={folio.balance !== 0} onClick={() => onForm({
                title: 'Cerrar cuenta ' + folio.reference, action: 'Cerrar cuenta', success: 'Cuenta de estadía cerrada.',
                intro: 'Una cuenta cerrada ya no admite cargos ni cobros.',
                body: () => ({ action: 'folio_settle', folioId: folio.id }),
              })}>Cerrar cuenta</button>
            </div>
          )}
          {!shiftId && <p className="text-gray mt-2">Para registrar cobros o devoluciones necesitas un turno de caja a tu cargo. Ábrelo con «Abrir turno» en el panel de Caja; si otra persona tiene el turno, pídele que lo cierre.</p>}
          {shiftId && !refundable && <p className="text-gray mt-2">No hay cobros disponibles para devolver en esta cuenta.</p>}
          {!folio.settledAt && folio.balance !== 0 && (
            <p className="text-gray mt-2">
              Para cerrar la cuenta el saldo debe ser cero: {folio.balance > 0 ? 'registra el cobro pendiente.' : 'agrega los cargos que falten o solicita la devolución del saldo a favor.'}
            </p>
          )}
          <EntryTable label="Movimientos de la cuenta" entries={entries} />
        </>
      )}
      {folio && shiftId && intent === 'pay' && !folio.settledAt && (
        <PaymentForm folio={folio} shiftId={shiftId} example={example} actorId={actorId} onCancel={() => onIntent(null)} onSaved={onSaved} />
      )}
      {folio && shiftId && intent === 'pay' && folio.settledAt && <p className="text-red mt-2" role="alert">La cuenta está cerrada y no admite cobros.</p>}
      {folio && shiftId && intent === 'refund' && refundable && (
        <RefundDialog account={resource.data} shiftId={shiftId} example={example} actorId={actorId} onCancel={() => onIntent(null)} onSaved={onSaved} />
      )}
      {folio && intent === 'refund' && !refundable && <p className="text-red mt-2" role="alert">Esta cuenta no tiene cobros disponibles para devolver.</p>}
    </section>
  );
}

function download(report) {
  const url = URL.createObjectURL(new Blob(['﻿' + shiftReportCsv(report)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'caja-' + (report.example ? 'EJEMPLO-' : '') + 'turno-' + report.shift.id + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ShiftReport({ id, version, onClose }) {
  const resource = useStaffResource('/cash?shiftId=' + id + '&v=' + version);
  const report = resource.data;
  const summary = report?.shift.summary;
  return (
    <section className="admin-panel" aria-label="Reporte del turno">
      <div className="staff-controls">
        <h2>Reporte del turno {id}{report?.example && ' · EJEMPLO'}</h2>
        {report && <button type="button" className="admin-btn staff-secondary" onClick={() => download(report)}>Exportar CSV</button>}
        <button type="button" className="admin-btn staff-secondary" onClick={onClose}>Ocultar</button>
      </div>
      {resource.loading && <p role="status">Cargando reporte…</p>}
      {resource.error && <p className="text-red" role="alert">{resource.error} <button className="admin-btn" onClick={resource.refresh}>Reintentar</button></p>}
      {report && (
        <>
          <Summary summary={summary} />
          {report.shift.closingNote && <p>Justificación: {report.shift.closingNote}</p>}
          <EntryTable label="Movimientos del turno" entries={report.entries} />
        </>
      )}
    </section>
  );
}

function Summary({ summary }) {
  const groups = [
    ['Efectivo', [
      ['Fondo inicial', summary.opening], ['Pagos en efectivo', summary.cashPayments], ['Entradas de fondo', summary.fundIn],
      ['Pagos a proveedores', summary.expenses], ['Retiros a caja fuerte', summary.safeDrops],
      ['Devoluciones en efectivo', summary.cashRefunds ?? 0], ['Efectivo esperado', summary.expected],
      ...(summary.counted === undefined ? [] : [['Efectivo contado', summary.counted], ['Diferencia', summary.difference]]),
    ]],
    ['Medios electrónicos (fuera del efectivo)', [
      ['Tarjeta', summary.cardPayments], ['Transferencia o billetera', summary.transferPayments],
      ['Devoluciones con tarjeta', summary.cardRefunds ?? 0], ['Devoluciones por transferencia', summary.transferRefunds ?? 0],
    ]],
  ];
  return (
    <div className="cash-summary">
      {groups.map(([title, items]) => (
        <div className="cash-group" key={title}>
          <h4>{title}</h4>
          <dl className="cash-lines">
            {items.map(([label, value]) => (
              <div key={label} className={label === 'Efectivo esperado' ? 'is-key' : undefined}>
                <dt>{label}:</dt><dd>{money(value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

/** Salida sin arqueo posible: sin turno propio o con solicitudes que solo Administración puede decidir. */
function SignOutDialog({ pending, error, onStay, onLeave }) {
  const [busy, setBusy] = useState(false);
  async function leave() {
    setBusy(true);
    await onLeave();
    setBusy(false);
  }
  return (
    <AdminDialog title={pending ? 'Arqueo pendiente de Administración' : 'Cerrar sesión'} onCancel={() => !busy && onStay()}>
      {pending ? (
        <p className="mt-3 mb-2">
          Tu turno tiene {pending === 1 ? '1 solicitud' : pending + ' solicitudes'} sin decidir y todavía no admite el arqueo.
          Pide a Administración que confirme o rechace. Si sales ahora, el turno de caja sigue abierto a tu nombre y nadie más puede abrir otro.
        </p>
      ) : <p className="mt-3 mb-2">No tienes un turno de caja abierto a tu cargo.</p>}
      {error && <p className="text-red mb-2" role="alert">{error}</p>}
      <div className="admin-dialog-actions">
        <button type="button" className="admin-btn staff-secondary" disabled={busy} onClick={onStay}>Seguir en el panel</button>
        <button type="button" className={`admin-btn ${pending ? 'admin-btn-danger' : 'admin-btn-primary'}`} disabled={busy} onClick={leave}>
          {busy ? 'Saliendo…' : pending ? 'Salir sin arqueo' : 'Cerrar sesión'}
        </button>
      </div>
    </AdminDialog>
  );
}

export default function OperationalCashDesk({ user, cashSession, fallback }) {
  const { cashTask, endCashTask, leave, signOutError } = cashSession;
  const [version, setVersion] = useState(0);
  const resource = useStaffResource('/cash');
  const [dialog, setDialog] = useState(null);
  // Enlace directo desde una estadía: ?cuenta=<id>. El servidor valida permiso y modo.
  const [searchParams] = useSearchParams();
  const [account, setAccount] = useState(() => {
    const linked = searchParams.get('cuenta') || '';
    return { id: /^\d{1,9}$/.test(linked) ? Number(linked) : null, intent: null };
  });
  const [reportId, setReportId] = useState(null);
  const [notice, setNotice] = useState('');

  // El servidor local (SQLite) no tiene la API de caja y responde con este 404.
  if (resource.error === 'Recurso no encontrado.') return fallback;

  function refresh() {
    resource.refresh();
    setVersion(value => value + 1);
  }
  function saved(message) {
    setDialog(null);
    setAccount(value => ({ ...value, intent: null }));
    setNotice(message);
    refresh();
  }

  const data = resource.data;
  if (!data) {
    return (
      <section className="admin-panel">
        <h2>Caja</h2>
        {resource.error
          ? <p className="text-red" role="alert">{resource.error} <button className="admin-btn" onClick={resource.refresh}>Reintentar</button></p>
          : <p role="status">Cargando caja…</p>}
        {resource.error && cashTask === 'close' && (
          <p className="mt-2">No se pudo comprobar tu turno de caja. Reintenta para hacer el arqueo.{' '}
            <button type="button" className="admin-btn staff-secondary" onClick={leave}>Salir sin arqueo</button></p>
        )}
      </section>
    );
  }

  const isAdmin = user.role === 'admin';
  const { current, example } = data;
  const canOperate = Boolean(current && (isAdmin || current.mine));
  const form = config => { setNotice(''); setDialog({ config }); };

  const openShift = {
    title: 'Abrir turno de caja', action: 'Abrir turno', success: 'Turno de caja abierto.',
    fields: [{ name: 'openingAmount', label: 'Efectivo contado al abrir (COP)', min: 0, ...amountProps }],
    body: values => ({ action: 'shift_open', openingAmount: Number(values.openingAmount) }),
  };
  const closeShift = () => ({
    title: 'Cerrar turno de caja', action: 'Cerrar turno', success: 'Turno de caja cerrado.',
    intro: 'Efectivo esperado ' + money(current.summary.expected) + '. El arqueo queda registrado al cerrar.',
    countedExpected: current.summary.expected,
    fields: [
      { name: 'countedAmount', label: 'Efectivo contado (COP)', min: 0, ...amountProps },
      { name: 'note', label: 'Justificación (obligatoria si hay diferencia)', maxLength: 300 },
    ],
    body: values => ({ action: 'shift_close', shiftId: current.id, countedAmount: Number(values.countedAmount), note: values.note }),
  });
  const step = cashTask === 'close' ? signOutStep(data) : null;
  const closeSession = () => ({
    ...closeShift(), title: 'Arqueo de caja para cerrar sesión', action: 'Guardar arqueo y salir', cancelLabel: 'Seguir en el panel',
    intro: 'Cuenta el efectivo de la caja. Efectivo esperado ' + money(current.summary.expected)
      + '. Al guardar se cierran tu turno y tu sesión.',
  });
  const startShift = { ...openShift, cancelLabel: 'Ahora no', intro: 'Cuenta el efectivo de la caja para empezar tu turno.' };
  const reasonFields = [
    { name: 'amount', label: 'Valor (COP)', min: 1, ...amountProps },
    { name: 'reason', label: 'Motivo', required: true, minLength: 5, maxLength: 200 },
  ];
  const supplier = () => ({
    title: 'Pago a proveedor (solo efectivo)', action: 'Enviar solicitud', success: 'Pago a proveedor pendiente de Administración.',
    intro: 'Registra un pago en efectivo de esta caja; no hace transferencias. El efectivo se descuenta cuando Administración confirma la entrega.',
    fields: [
      { name: 'supplier', label: 'Empresa o proveedor', required: true, minLength: 2, maxLength: 50 },
      { name: 'voucher', label: 'Número de factura o comprobante', required: true, minLength: 1, maxLength: 30 },
      { name: 'amount', label: 'Valor en efectivo (COP)', min: 1, ...amountProps },
      { name: 'reason', label: 'Motivo', required: true, minLength: 5, maxLength: 80 },
    ],
    body: values => ({
      action: 'outflow_request', shiftId: current.id, kind: 'expense', amount: Number(values.amount),
      reason: 'Proveedor: ' + values.supplier + ' · Comprobante: ' + values.voucher + ' · Motivo: ' + values.reason,
    }),
  });
  const safeDrop = () => ({
    title: 'Retiro a caja fuerte', action: 'Enviar solicitud', success: 'Retiro pendiente de Administración.',
    fields: reasonFields,
    body: values => ({ action: 'outflow_request', shiftId: current.id, kind: 'safe_drop', amount: Number(values.amount), reason: values.reason }),
  });
  const fundIn = () => ({
    title: 'Registrar entrada de fondo', action: 'Registrar entrada', success: 'Entrada de fondo registrada.',
    fields: reasonFields,
    body: values => ({ action: 'fund_in', shiftId: current.id, amount: Number(values.amount), reason: values.reason }),
  });
  const newFolio = {
    title: 'Abrir cuenta de estadía', action: 'Abrir cuenta', success: 'Cuenta de estadía abierta.',
    intro: 'Reúne alojamiento, consumos y pagos de una reserva.',
    fields: [
      { name: 'reference', label: 'Referencia de reserva o estadía', required: true, minLength: 2, maxLength: 60 },
      { name: 'label', label: 'Huésped o habitación', required: true, minLength: 2, maxLength: 80 },
    ],
    body: values => ({ action: 'folio_open', reference: values.reference, label: values.label }),
  };
  const decide = (request, approve) => form({
    title: approve ? 'Confirmar entrega de efectivo' : 'Rechazar solicitud',
    action: approve ? 'Confirmar entrega' : 'Rechazar',
    success: approve ? 'Entrega confirmada.' : 'Solicitud rechazada.',
    intro: ENTRY_TYPES[request.kind] + ' de ' + money(request.amount) + ' · ' + request.reason + ' · pide ' + request.actorName,
    fields: approve ? [] : [{ name: 'decisionNote', label: 'Motivo del rechazo', minLength: 5, maxLength: 200, required: true }],
    body: values => ({ action: 'outflow_decide', id: request.id, approve, decisionNote: values.decisionNote }),
  });

  const decideRefund = (refund, approve) => form({
    title: approve ? 'Confirmar devolución' : 'Rechazar devolución',
    action: approve ? 'Confirmar devolución' : 'Rechazar',
    success: approve ? 'Devolución confirmada.' : 'Devolución rechazada.',
    intro: money(refund.amount) + ' por ' + METHODS[refund.method] + ' · ' + refund.account + ' · ' + refund.reason
      + (approve ? '. Confirma solo si el dinero ya se devolvió; este sistema no lo envía.' : ''),
    fields: !approve ? [{ name: 'decisionNote', label: 'Motivo del rechazo', minLength: 5, maxLength: 200, required: true }]
      : refund.method === 'cash' ? []
        : [{ name: 'reference', label: 'Comprobante de la devolución (nunca el número de tarjeta)', minLength: 3, maxLength: 60, required: true }],
    body: values => ({ action: 'refund_decide', id: refund.id, approve, reference: values.reference, decisionNote: values.decisionNote }),
  });
  const openAccount = (id, intent = null) => { setNotice(''); setAccount({ id, intent }); };
  // Cuentas elegibles: las recientes más todas las que deben, aunque sean antiguas.
  const choices = new Map([...data.receivables.accounts, ...data.folios].map(item => [item.id, item]));
  const pickAccount = intent => {
    setNotice('');
    setDialog({ pick: intent });
  };

  return (
    <>
      {example && (
        <p className="mode-note" role="note">
          <strong>MODO EJEMPLO.</strong> Los turnos, cuentas de estadía y movimientos de esta caja quedan identificados como datos de prueba.
        </p>
      )}
      <dl className="metric-grid cash-metrics" aria-label="Cifras de caja">
        <div className="metric is-feature">
          <dt><Wallet size={16} aria-hidden="true" /> Efectivo esperado</dt>
          <dd>{canOperate ? money(current.summary.expected) : '—'}</dd>
          <dd className="metric-note">{canOperate ? 'Del turno abierto.' : current ? 'El turno está a cargo de otra persona.' : 'Sin turno abierto.'}</dd>
        </div>
        <div className="metric tone-available">
          <dt><Banknote size={16} aria-hidden="true" /> Total cobrado hoy</dt>
          <dd>{money(data.today.total)}</dd>
          <dd className="metric-note">Todos los medios · {isAdmin ? 'todos los turnos' : 'mis turnos'}.</dd>
        </div>
        <div className="metric tone-dirty">
          <dt><Clock size={16} aria-hidden="true" /> Saldo pendiente</dt>
          <dd>{money(data.receivables.total)}</dd>
          <dd className="metric-note">Por cobrar en {data.receivables.count} {data.receivables.count === 1 ? 'cuenta' : 'cuentas'}.</dd>
        </div>
      </dl>
      <section className="admin-panel">
        <SectionHeading icon={Wallet} title={current ? 'Caja abierta' : 'Caja sin turno'}>
          <span className={current ? 'tag is-ok' : 'tag is-warn'}>{current ? 'Turno abierto' : 'Turno cerrado'}</span>
          <button type="button" className="admin-btn" onClick={refresh} disabled={resource.loading}>Actualizar</button>
        </SectionHeading>
        <p className="notice-line" role="status">{notice}</p>
        {current && <p>A cargo de {current.openedName} desde {when(current.openedAt)} · fecha operativa {current.businessDate}</p>}
        {current && !canOperate && <p className="text-gray mt-2">Podrás abrir tu turno cuando se cierre el actual.</p>}
        {!canOperate && <p className="text-gray mt-2">Puedes consultar y abrir cuentas sin turno. El turno solo se necesita para mover dinero: cobros, pagos a proveedor y devoluciones.{!current && ' Pulsa «Abrir turno» para activar esos botones.'}</p>}
        {!current && (
          <div className="cash-actions">
            <button type="button" className="admin-btn admin-btn-primary" onClick={() => form(openShift)}>Abrir turno</button>
          </div>
        )}
        <div className="cash-action-groups">
          <div className="cash-action-group is-income">
            <h3><ArrowDownToLine size={18} aria-hidden="true" /> Cobros y cuentas</h3>
            <button type="button" className={`admin-btn ${canOperate ? 'admin-btn-primary' : ''}`} disabled={!canOperate} onClick={() => pickAccount('pay')}>Registrar cobro o abono</button>
            <button type="button" className="admin-btn" onClick={() => form(newFolio)}>Abrir cuenta de estadía</button>
            {canOperate && isAdmin && <button type="button" className="admin-btn" onClick={() => form(fundIn())}>Entrada de fondo</button>}
          </div>
          <div className="cash-action-group is-outcome">
            <h3><ArrowUpFromLine size={18} aria-hidden="true" /> Egresos y devoluciones</h3>
            <button type="button" className="admin-btn" disabled={!canOperate} onClick={() => form(supplier())}>Pago a proveedor (efectivo)</button>
            <button type="button" className="admin-btn" disabled={!canOperate} onClick={() => pickAccount('refund')}>Solicitar devolución</button>
            {canOperate && <button type="button" className="admin-btn" onClick={() => form(safeDrop())}>Retiro a caja fuerte</button>}
          </div>
        </div>
        {canOperate && (
          <>
            <h3 className="mt-4">Efectivo del turno</h3>
            <p className="text-sm text-gray">El fondo inicial es el efectivo con el que abrió la caja; no es un cobro.</p>
            <Summary summary={current.summary} />
            <div className="cash-close">
              <p className="text-sm">Cierre del turno: cuenta el efectivo y registra el arqueo.</p>
              <button type="button" className="admin-btn admin-btn-danger" onClick={() => form(closeShift())}>Cerrar turno</button>
            </div>
            {current.summary.pending > 0 && <p className="text-gray mt-2">Hay {current.summary.pending} solicitudes pendientes. Administración debe decidirlas antes del cierre.</p>}
          </>
        )}
      </section>

      {account.id && <FolioDetail key={account.id} id={account.id} version={version} shiftId={canOperate ? current.id : null}
        intent={account.intent} onIntent={intent => openAccount(account.id, intent)} onForm={form} example={example}
        actorId={user.id} onSaved={saved} onClose={() => setAccount({ id: null, intent: null })} />}

      <TodayCollections today={data.today} isAdmin={isAdmin} onOpen={openAccount} />
      <Receivables receivables={data.receivables} onOpen={openAccount} />
      <Refunds refunds={data.refunds} isAdmin={isAdmin} onDecide={decideRefund} />

      <section className="admin-panel">
        <SectionHeading icon={ArrowUpFromLine} title="Pagos a proveedor y retiros en efectivo" />
        {data.requests.length === 0 && <EmptyState title="No hay solicitudes." />}
        <ul className="staff-grid">
          {data.requests.map(request => (
            <li className={`staff-card ${request.status === 'pending' ? 'is-alert' : ''}`} key={request.id}>
              <h3>{ENTRY_TYPES[request.kind]} · {money(request.amount)}</h3>
              <p>{request.reason}</p>
              <p className="text-sm text-gray">Turno {request.shiftId} · {request.actorName} · {when(request.createdAt)}</p>
              <p className="font-bold">{STATUSES[request.status]}{request.decidedName && ' por ' + request.decidedName}
                {request.decidedAt && ' · ' + when(request.decidedAt)}</p>
              {request.decisionNote && <p className="text-sm text-gray">{request.decisionNote}</p>}
              {isAdmin && request.status === 'pending' && (
                <div className="staff-controls mt-2">
                  <button type="button" className="admin-btn staff-secondary" onClick={() => decide(request, true)}>Confirmar entrega</button>
                  <button type="button" className="admin-btn staff-secondary" onClick={() => decide(request, false)}>Rechazar</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="admin-panel">
        <SectionHeading icon={ReceiptText} title="Cuentas de estadía"
          description="Reúne alojamiento, consumos y pagos de una reserva. Sin búsqueda se sugieren hasta 100, primero las abiertas." />
        <AccountSearch id="cash-account-search" version={version} suggestions={data.folios}>
          {folio => (
            <li className="staff-card" key={folio.id}>
              <h3>{folio.reference} · {folio.label}</h3>
              <p>Cargo total {money(folio.charged)} · Abonado {money(folio.paid)}</p>
              <p>{folio.settledAt ? 'Cerrada' : balanceText(folio.balance)}</p>
              <button type="button" className="admin-btn staff-secondary mt-2" aria-label={'Ver cuenta ' + folio.reference}
                onClick={() => openAccount(folio.id)}>Ver cuenta</button>
            </li>
          )}
        </AccountSearch>
      </section>

      <section className="admin-panel">
        <SectionHeading icon={History} title={isAdmin ? 'Historial de turnos' : 'Mis turnos de caja'} description="Últimos 30." />
        {data.shifts.length === 0 && <EmptyState icon={History} title="No hay turnos de caja." />}
        <ul className="staff-grid">
          {data.shifts.map(shift => (
            <li className="staff-card" key={shift.id}>
              <h3>Turno {shift.id} · {shift.businessDate}</h3>
              <p>{shift.openedName} · {shift.closedAt ? 'Cerrado ' + when(shift.closedAt) : 'Abierto'}</p>
              {shift.closedAt && <p>Diferencia: {money(shift.summary.difference)}</p>}
              <button type="button" className="admin-btn staff-secondary mt-2" aria-label={'Ver reporte del turno ' + shift.id}
                onClick={() => setReportId(shift.id)}>Ver reporte</button>
            </li>
          ))}
        </ul>
      </section>
      {reportId && <ShiftReport key={reportId} id={reportId} version={version} onClose={() => setReportId(null)} />}

      {cashTask === 'open' && !current && (
        <CashForm config={startShift} example={example} actorId={user.id} onCancel={endCashTask}
          onSaved={message => { endCashTask(); saved(message); }} />
      )}
      {step === 'count' && (
        <CashForm config={closeSession()} example={example} actorId={user.id} onCancel={endCashTask}
          onSaved={message => { saved(message); leave(); }} />
      )}
      {(step === 'blocked' || step === 'leave') && (
        <SignOutDialog pending={step === 'blocked' ? current.summary.pending : 0} error={signOutError} onStay={endCashTask} onLeave={leave} />
      )}

      {dialog?.config && <CashForm config={dialog.config} example={example} actorId={user.id} onCancel={() => setDialog(null)} onSaved={saved} />}
      {dialog?.pick && (
        <AdminDialog title={dialog.pick === 'pay' ? 'Registrar cobro o abono' : 'Solicitar devolución'} onCancel={() => setDialog(null)}>
          <p className="mt-3 mb-2">Elige la cuenta de estadía{dialog.pick === 'refund' && ' donde se recibió el dinero'}.</p>
          <AccountSearch id="cash-pick-search" version={version} suggestions={[...choices.values()]} openOnly={dialog.pick === 'pay'}>
            {item => (
              <li key={item.id}>
                <button type="button" className="admin-btn staff-secondary"
                  onClick={() => { setDialog(null); openAccount(item.id, dialog.pick); }}>
                  {item.reference} · {item.label} · {item.settledAt ? 'Cerrada' : balanceText(item.balance)}
                </button>
              </li>
            )}
          </AccountSearch>
          <div className="admin-dialog-actions">
            <button type="button" className="admin-btn staff-secondary" onClick={() => setDialog(null)}>Cerrar</button>
          </div>
        </AdminDialog>
      )}
    </>
  );
}
