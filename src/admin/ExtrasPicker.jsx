import { EXTRAS, extraUnit } from './amenities.js';
import { money } from './cashLedger.js';

/** Casillas de los adicionales que ofrece una habitación u opción. No muestra nada si no hay. */
export default function ExtrasPicker({ prices, selected, onChange, disabled }) {
  const offered = Object.keys(EXTRAS).filter(key => prices?.[key]);
  if (offered.length === 0) return null;
  return (
    <fieldset className="form-group admin-choices field-wide" disabled={disabled}>
      <legend>Adicionales opcionales</legend>
      {offered.map(key => (
        <label key={key}>
          <input type="checkbox" checked={selected.includes(key)}
            onChange={event => onChange(event.target.checked ? [...selected, key] : selected.filter(item => item !== key))} />
          {EXTRAS[key]} · {money(prices[key])} {extraUnit(key)}
        </label>
      ))}
    </fieldset>
  );
}
