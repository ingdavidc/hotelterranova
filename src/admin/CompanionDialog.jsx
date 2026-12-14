import { useState } from 'react';
import AdminDialog from './AdminDialog';
import { money } from './cashLedger.js';

/** Registra a una persona que entra después del ingreso. Su valor queda en la cuenta y se cobra en la salida. */
export default function CompanionDialog({ room, price, busy, onSave, onCancel }) {
  const [person, setPerson] = useState({ name: '', idType: 'CC', idNumber: '' });
  const [error, setError] = useState('');
  const change = name => event => setPerson(current => ({ ...current, [name]: event.target.value }));
  const nights = room.companionNights;

  return (
    <AdminDialog title={`Agregar acompañante · Hab. ${room.id}`} onCancel={() => !busy && onCancel()}>
      <form className="mt-3" onSubmit={async event => { event.preventDefault(); setError(await onSave(person)); }}>
        {price ? (
          <p className="mb-3">
            Se suman <strong>{money(price * nights)}</strong> a la cuenta
            {room.shortStay ? ' por el rato' : ` (${money(price)} por ${nights} noche(s))`}. Se cobra en la salida.
          </p>
        ) : <p className="text-red mb-3" role="alert">Administración debe definir primero el valor del acompañante en Precios.</p>}
        <div className="form-group">
          <label htmlFor="companion-name">Nombres y apellidos</label>
          <input id="companion-name" className="admin-input" required minLength={2} maxLength={80} value={person.name} onChange={change('name')} />
        </div>
        <div className="form-group">
          <label htmlFor="companion-type">Tipo de documento</label>
          <select id="companion-type" className="admin-select" value={person.idType} onChange={change('idType')}>
            <option value="CC">Cédula de Ciudadanía</option>
            <option value="CE">Cédula de Extranjería</option>
            <option value="PA">Pasaporte</option>
            <option value="TI">Tarjeta de Identidad</option>
          </select>
        </div>
        <div className="form-group">
          <label htmlFor="companion-id">Número de documento</label>
          <input id="companion-id" className="admin-input" required minLength={3} maxLength={30} value={person.idNumber} onChange={change('idNumber')} />
        </div>
        {error && <p className="text-red mb-2" role="alert">{error}</p>}
        <div className="admin-dialog-actions">
          <button type="submit" className="admin-btn admin-btn-primary" disabled={busy || !price}>Agregar a la cuenta</button>
          <button type="button" className="admin-btn" disabled={busy} onClick={onCancel}>Cancelar</button>
        </div>
      </form>
    </AdminDialog>
  );
}
