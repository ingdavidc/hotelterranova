// Servicios que puede tener una habitación. Las claves coinciden con las que admite la base.
export const AMENITIES = { fan: 'Ventilador', air_conditioning: 'Aire acondicionado', jacuzzi: 'Jacuzzi' };

/** Nombres de los servicios activos; vacío si la habitación no tiene o la base aún no los envía. */
export const amenityText = list => (list ?? []).map(key => AMENITIES[key]).filter(Boolean).join(', ');

/** Texto de una opción pública o solicitada, incluida la que no tiene servicios marcados. */
export const optionServices = list => amenityText(list) || 'Sin servicios indicados';

// Adicionales pagados y opcionales. El ventilador va incluido y no aparece aquí.
export const EXTRAS = { breakfast: 'Desayuno', air_conditioning: 'Aire acondicionado', jacuzzi: 'Jacuzzi' };

export const extraUnit = key => (key === 'breakfast' ? 'por huésped por noche' : 'por habitación por noche');

// La tarifa cubre a una persona. Con precio definido, cada acompañante se suma solo: no se elige.
const COMPANION = 'companion';

/** Precios que la habitación ofrece: con tarifa y, salvo el desayuno, con la instalación. */
export const offeredExtras = room => Object.fromEntries(Object.entries(room?.extraPrices ?? {})
  .filter(([key]) => key === COMPANION || key === 'breakfast' || (EXTRAS[key] && room.amenities?.includes(key))));

/** Valor de quienes acompañan al titular; cero si el hotel no definió ese precio. */
export const companionsTotal = (prices, guests, nights) =>
  (prices?.[COMPANION] ?? 0) * Math.max(0, (Number(guests) || 1) - 1) * (nights || 0);

/**
 * Selección válida para esos precios y su total. El servidor vuelve a calcularlo
 * y rechaza la operación si no coincide.
 */
export function quoteExtras(prices, selected, guests, nights) {
  const extras = Object.keys(EXTRAS).filter(key => prices?.[key] && selected.includes(key));
  const companions = companionsTotal(prices, guests, nights);
  const expectedExtrasTotal = extras.reduce(
    (sum, key) => sum + prices[key] * (key === 'breakfast' ? Number(guests) : 1) * nights, companions);
  const expectedExtraPrices = Object.fromEntries([...(companions ? [COMPANION] : []), ...extras].map(key => [key, prices[key]]));
  return { extras, expectedExtraPrices, expectedExtrasTotal };
}

/** Texto de los adicionales ya cotizados de una reserva o solicitud. */
export const extraLinesText = lines => (lines ?? []).map(line => (line.kind === COMPANION ? 'Acompañante' : EXTRAS[line.kind])).filter(Boolean).join(', ');
