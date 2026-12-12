/** Recepción empieza y termina su sesión en Caja. Los demás perfiles no cambian. */
export const usesCashSession = user => user?.role === 'reception' && !user.mustChangePassword;

/**
 * Qué falta para cerrar la sesión según el resumen de Caja:
 * 'leave' = no hay turno propio abierto; 'count' = falta el arqueo;
 * 'blocked' = el servidor no admite el cierre hasta que Administración decida las solicitudes.
 */
export function signOutStep(overview) {
  const current = overview?.current;
  if (!current?.mine) return 'leave';
  return current.summary.pending > 0 ? 'blocked' : 'count';
}
