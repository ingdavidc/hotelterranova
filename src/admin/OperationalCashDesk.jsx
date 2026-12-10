import { useState } from 'react';
import AdminDialog from './AdminDialog';
import { ENTRY_TYPES, METHODS, STATUSES, createCashSender, money, shiftReportCsv } from './cashLedger.js';
import { staffRequest } from './staffApi.js';
import { useStaffResource } from './staffResource.js';

const sendCash = createCashSender(body => staffRequest('/cash', { method: 'POST', body }));
const dateTime = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' });
const when = value => dateTime.format(new Date(value));
const amountProps = { type: 'number', step: 1, max: 1000000000, inputMode: 'numeric', required: true };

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
      setStatus({ busy: false, error: error.message });
    }
  }
  return { ...status, submit };
}

function Actions({ busy, label, onCancel }) {
  return (
    <div className="admin-dialog-actions">
      <button type="button" className="admin-btn staff-secondary" onClick={onCancel} disabled={busy}>Cerrar</button>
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
        <Actions busy={busy} label={config.action} onCancel={onCancel} />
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
    <AdminDialog title={'Recibir dinero · ' + folio.reference} onCancel={() => !busy && onCancel()}>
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
      <table className="admin-table">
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

function FolioDetail({ id, version, shiftId, onForm, onPay, onClose }) {
  const resource = useStaffResource('/cash?folioId=' + id + '&v=' + version);
  const { folio, entries } = resource.data || {};
  return (
    <section className="admin-panel" aria-label="Detalle del folio">
      <div className="staff-controls">
        <h2>{folio ? 'Folio ' + folio.reference + ' · ' + folio.label : 'Folio'}</h2>
        <button type="button" className="admin-btn staff-secondary" onClick={onClose}>Ocultar</button>
      </div>
      {resource.loading && <p role="status">Cargando folio…</p>}
      {resource.error && <p className="text-red" role="alert">{resource.error} <button className="admin-btn" onClick={resource.refresh}>Reintentar</button></p>}
      {folio && (
        <>
          <p className="font-bold mt-2">{folio.settledAt ? 'Liquidado por ' + folio.settledName : balanceText(folio.balance)}</p>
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
              <button type="button" className="admin-btn staff-secondary" disabled={!shiftId} onClick={() => onPay(folio)}>Recibir pago o anticipo</button>
              <button type="button" className="admin-btn staff-secondary" disabled={folio.balance !== 0} onClick={() => onForm({
                title: 'Liquidar folio ' + folio.reference, action: 'Liquidar', success: 'Folio liquidado.',
                intro: 'Un folio liquidado ya no admite cargos ni pagos.',
                body: () => ({ action: 'folio_settle', folioId: folio.id }),
              })}>Liquidar folio</button>
            </div>
          )}
          {!folio.settledAt && !shiftId && <p className="text-gray mt-2">Para recibir dinero necesitas un turno de caja a tu cargo.</p>}
          <EntryTable label="Movimientos del folio" entries={entries} />
        </>
      )}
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
  const items = [
    ['Fondo inicial', summary.opening], ['Pagos en efectivo', summary.cashPayments], ['Entradas de fondo', summary.fundIn],
    ['Egresos', summary.expenses], ['Retiros a caja fuerte', summary.safeDrops], ['Efectivo esperado', summary.expected],
    ['Tarjeta (fuera del efectivo)', summary.cardPayments], ['Transferencia o billetera (fuera del efectivo)', summary.transferPayments],
    ...(summary.counted === undefined ? [] : [['Efectivo contado', summary.counted], ['Diferencia', summary.difference]]),
  ];
  return (
    <dl className="staff-card-times">
      {items.map(([label, value]) => <div key={label}><dt>{label}:</dt><dd>{money(value)}</dd></div>)}
    </dl>
  );
}

export default function OperationalCashDesk({ user, fallback }) {
  const [version, setVersion] = useState(0);
  const resource = useStaffResource('/cash');
  const [dialog, setDialog] = useState(null);
  const [folioId, setFolioId] = useState(null);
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
  const reasonFields = [
    { name: 'amount', label: 'Valor (COP)', min: 1, ...amountProps },
    { name: 'reason', label: 'Motivo', required: true, minLength: 5, maxLength: 200 },
  ];
  const outflow = () => ({
    title: 'Solicitar salida de efectivo', action: 'Enviar solicitud', success: 'Solicitud pendiente de Administración.',
    fields: [{ name: 'kind', label: 'Tipo', options: { expense: 'Egreso (pago a proveedor)', safe_drop: 'Retiro a caja fuerte' } }, ...reasonFields],
    body: values => ({ action: 'outflow_request', shiftId: current.id, kind: values.kind, amount: Number(values.amount), reason: values.reason }),
  });
  const fundIn = () => ({
    title: 'Registrar entrada de fondo', action: 'Registrar entrada', success: 'Entrada de fondo registrada.',
    fields: reasonFields,
    body: values => ({ action: 'fund_in', shiftId: current.id, amount: Number(values.amount), reason: values.reason }),
  });
  const newFolio = {
    title: 'Abrir folio', action: 'Abrir folio', success: 'Folio abierto.',
    intro: 'Ingresa la referencia de la reserva o estadía que vas a cobrar.',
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

  return (
    <>
      {example && (
        <p className="admin-panel" role="note">
          <strong>MODO EJEMPLO.</strong> Los turnos, folios y movimientos de esta caja quedan identificados como datos de prueba.
        </p>
      )}
      <section className="admin-panel">
        <div className="staff-controls">
          <h2>{current ? 'Caja abierta' : 'Caja sin turno'}</h2>
          <button type="button" className="admin-btn staff-secondary" onClick={refresh} disabled={resource.loading}>Actualizar</button>
        </div>
        <p className="text-green mt-2" role="status">{notice}</p>
        {current && <p>A cargo de {current.openedName} desde {when(current.openedAt)} · fecha operativa {current.businessDate}</p>}
        {current && !canOperate && <p className="text-gray mt-2">Podrás abrir tu turno cuando se cierre el actual.</p>}
        {canOperate && <Summary summary={current.summary} />}
        <div className="staff-controls mt-2">
          {!current && <button type="button" className="admin-btn admin-btn-primary staff-action" onClick={() => form(openShift)}>Abrir turno</button>}
          <button type="button" className="admin-btn staff-secondary" onClick={() => form(newFolio)}>Abrir folio</button>
          {canOperate && (
            <>
              <button type="button" className="admin-btn staff-secondary" onClick={() => form(outflow())}>Solicitar salida</button>
              {isAdmin && <button type="button" className="admin-btn staff-secondary" onClick={() => form(fundIn())}>Entrada de fondo</button>}
              <button type="button" className="admin-btn staff-secondary" onClick={() => form(closeShift())}>Cerrar turno</button>
            </>
          )}
        </div>
      </section>

      <section className="admin-panel">
        <h2>Salidas de efectivo</h2>
        {data.requests.length === 0 && <p className="text-gray mt-2">No hay solicitudes.</p>}
        <ul className="staff-grid">
          {data.requests.map(request => (
            <li className="staff-card" key={request.id}>
              <h3>{ENTRY_TYPES[request.kind]} · {money(request.amount)}</h3>
              <p>{request.reason}</p>
              <p className="text-sm text-gray">Turno {request.shiftId} · {request.actorName} · {when(request.createdAt)}</p>
              <p>{STATUSES[request.status]}{request.decidedName && ' por ' + request.decidedName}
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
        <h2>Folios</h2>
        <p className="text-sm text-gray">Primero los abiertos; se muestran hasta 100.</p>
        {data.folios.length === 0 && <p className="text-gray mt-2">No hay folios.</p>}
        <ul className="staff-grid">
          {data.folios.map(folio => (
            <li className="staff-card" key={folio.id}>
              <h3>{folio.reference} · {folio.label}</h3>
              <p>{folio.settledAt ? 'Liquidado' : balanceText(folio.balance)}</p>
              <button type="button" className="admin-btn staff-secondary mt-2" aria-label={'Ver folio ' + folio.reference}
                onClick={() => setFolioId(folio.id)}>Ver folio</button>
            </li>
          ))}
        </ul>
      </section>
      {folioId && <FolioDetail key={folioId} id={folioId} version={version} shiftId={canOperate ? current.id : null}
        onForm={form} onPay={folio => { setNotice(''); setDialog({ folio }); }} onClose={() => setFolioId(null)} />}

      <section className="admin-panel">
        <h2>{isAdmin ? 'Historial de turnos' : 'Mis turnos de caja'}</h2>
        <p className="text-sm text-gray">Últimos 30.</p>
        {data.shifts.length === 0 && <p className="text-gray mt-2">No hay turnos de caja.</p>}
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

      {dialog?.config && <CashForm config={dialog.config} example={example} actorId={user.id} onCancel={() => setDialog(null)} onSaved={saved} />}
      {dialog?.folio && <PaymentForm folio={dialog.folio} shiftId={current?.id} example={example} actorId={user.id} onCancel={() => setDialog(null)} onSaved={saved} />}
    </>
  );
}
