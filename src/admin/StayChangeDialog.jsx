import { useEffect, useState } from 'react';
import AdminDialog from './AdminDialog';
import { amenityText, AMENITIES } from './amenities.js';
import { money } from './cashLedger.js';
import { FloorOptions } from './RoomState.jsx';

const nightsBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

function Extend({ options, checkOut, onChange }) {
  const { night } = options;
  const nights = checkOut ? nightsBetween(options.checkOut, checkOut) : 0;
  const blocked = options.maxCheckOut && options.maxCheckOut < options.minCheckOut;
  const parts = [['Hospedaje', night.lodging], ['Adicionales', night.extras], ['Desayuno', night.breakfast], ['Acompañantes', night.companions]]
    .filter(([, value]) => value > 0).map(([label, value]) => `${label} ${money(value)}`).join(' · ');
  return (
    <>
      <p className="mb-3">Salida actual: <strong>{options.checkOut}</strong>. Cada noche vale <strong>{money(options.nightTotal)}</strong> ({parts}).</p>
      {blocked
        ? <p className="text-red mb-3" role="alert">Otra reserva ocupa esta habitación desde el {options.maxCheckOut}. Para quedarse, el huésped debe cambiar de habitación o hacer una reserva nueva.</p>
        : (
          <div className="form-group">
            <label htmlFor="stay-checkout">Nueva fecha de salida</label>
            <input id="stay-checkout" type="date" className="admin-input" required min={options.minCheckOut} max={options.maxCheckOut ?? undefined}
              value={checkOut} onChange={event => onChange(event.target.value)} />
            {options.maxCheckOut && <p className="text-sm text-gray">Hasta el {options.maxCheckOut}: después hay otra reserva.</p>}
          </div>
        )}
      {nights > 0 && <p className="mb-3" role="status">Se suman <strong>{money(options.nightTotal * nights)}</strong> a la cuenta por {nights} noche(s). Se cobran en Caja o en la salida.</p>}
    </>
  );
}

function Move({ options, roomId, onRoom, charge, onCharge, reason, onReason }) {
  if (options.overdue) return <p className="text-red mb-3" role="alert">La estadía ya venció. Extiéndala antes de cambiar de habitación.</p>;
  if (!options.rooms.length) return <p className="text-red mb-3" role="alert">No hay otra habitación limpia, libre y con cupo hasta el {options.checkOut}.</p>;
  const room = options.rooms.find(item => String(item.id) === roomId);
  return (
    <>
      <div className="form-group">
        <label htmlFor="stay-room">Habitación nueva (limpias y libres hasta el {options.checkOut})</label>
        <select id="stay-room" className="admin-select" required value={roomId} onChange={event => onRoom(event.target.value)}>
          <option value="">Seleccione</option>
          <FloorOptions rooms={options.rooms}>{item => (
            <option key={item.id} value={item.id}>{item.code} · {item.category} · {money(item.nightlyRate)} por noche{amenityText(item.amenities) && ' · ' + amenityText(item.amenities)}</option>
          )}</FloorOptions>
        </select>
      </div>
      {room?.missing.length > 0 && (
        <p className="text-red mb-3" role="alert">El huésped ya paga {room.missing.map(key => AMENITIES[key]).join(' y ')} y esa habitación no lo tiene.</p>
      )}
      {room?.difference > 0 && (
        <label className="flex items-center gap-2 mb-3">
          <input type="checkbox" checked={charge} onChange={event => onCharge(event.target.checked)} />
          <span>Cobrar la diferencia de tarifa: <strong>{money(room.difference)}</strong> por {options.nightsLeft} noche(s)</span>
        </label>
      )}
      <div className="form-group">
        <label htmlFor="stay-reason">Motivo (lo verá Administración)</label>
        <input id="stay-reason" className="admin-input" required minLength={5} maxLength={120} placeholder="Ej. aire acondicionado dañado" value={reason} onChange={event => onReason(event.target.value)} />
      </div>
      <p className="text-sm text-gray mb-3">La habitación anterior pasa a aseo. Reciba su llave y entregue la nueva. El PIN de wifi sigue igual.</p>
    </>
  );
}

/** Extiende la estadía o cambia de habitación. Precios, fechas y habitaciones salen del servidor. */
export default function StayChangeDialog({ kind, room, loadOptions, busy, onExtend, onMove, onCancel }) {
  const [options, setOptions] = useState(null);
  const [checkOut, setCheckOut] = useState('');
  const [roomId, setRoomId] = useState('');
  const [charge, setCharge] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const extending = kind === 'extend';

  useEffect(() => {
    const controller = new AbortController();
    loadOptions(room.stayId, controller.signal)
      .then(setOptions)
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
    // Se consulta al abrir y después de un rechazo, para mostrar los valores vigentes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.stayId, attempt]);

  const target = options?.rooms.find(item => String(item.id) === roomId);
  const ready = options && (extending
    ? checkOut >= options.minCheckOut && (!options.maxCheckOut || checkOut <= options.maxCheckOut)
    : Boolean(target) && !options.overdue && reason.trim().length >= 5);

  const submit = async event => {
    event.preventDefault();
    if (!ready || busy) return;
    const failure = extending
      ? await onExtend({ checkOut, expectedAmount: options.nightTotal * nightsBetween(options.checkOut, checkOut) })
      : await onMove({ roomId: target.id, expectedDifference: target.difference, chargeDifference: charge && target.difference > 0, reason: reason.trim() }, target.code);
    setError(failure);
    if (failure) setAttempt(count => count + 1);
  };

  return (
    <AdminDialog title={`${extending ? 'Extender estadía' : 'Cambiar de habitación'} · Hab. ${room.id}`} onCancel={() => !busy && onCancel()}>
      <form className="mt-3" onSubmit={submit}>
        {!options && !error && <p role="status">Consultando disponibilidad…</p>}
        {options && (extending
          ? <Extend options={options} checkOut={checkOut} onChange={setCheckOut} />
          : <Move options={options} roomId={roomId} onRoom={value => { setRoomId(value); setCharge(false); }} charge={charge} onCharge={setCharge} reason={reason} onReason={setReason} />)}
        {error && <p className="text-red mb-2" role="alert">{error}</p>}
        <div className="admin-dialog-actions">
          <button type="submit" className="admin-btn admin-btn-primary" disabled={busy || !ready}>{extending ? 'Extender estadía' : 'Cambiar de habitación'}</button>
          <button type="button" className="admin-btn" disabled={busy} onClick={onCancel}>Cancelar</button>
        </div>
      </form>
    </AdminDialog>
  );
}
