// Servicios que puede tener una habitación. Las claves coinciden con las que admite la base.
export const AMENITIES = { fan: 'Ventilador', air_conditioning: 'Aire acondicionado', jacuzzi: 'Jacuzzi' };

/** Nombres de los servicios activos; vacío si la habitación no tiene o la base aún no los envía. */
export const amenityText = list => (list ?? []).map(key => AMENITIES[key]).filter(Boolean).join(', ');

/** Texto de una opción pública o solicitada, incluida la que no tiene servicios marcados. */
export const optionServices = list => amenityText(list) || 'Sin servicios indicados';
