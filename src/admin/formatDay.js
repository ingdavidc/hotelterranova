// Una fecha de calendario se formatea en UTC para que ninguna zona horaria la corra de día.
const longDay = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});

/** «2026-12-10» → «Jueves, 10 de diciembre de 2026». Devuelve el texto original si no es una fecha. */
export function formatDay(day) {
  const value = new Date(String(day).slice(0, 10) + 'T12:00:00Z');
  if (Number.isNaN(value.getTime())) return String(day ?? '');
  const text = longDay.format(value);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
