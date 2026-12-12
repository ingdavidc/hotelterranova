export class StaffApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export const sessionEvent = 'terranova:refresh-session';
export const stayRequestsChanged = 'terranova:stay-requests-changed';

export async function staffRequest(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch('/api' + path, {
    method,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const isJson = (response.headers.get('Content-Type') || '').includes('application/json');

  if (path === '/session' && !isJson && (response.ok || response.status === 404)) {
    return { mode: 'demo', user: null };
  }

  const data = isJson ? await response.json() : null;
  if (!response.ok || !isJson) {
    if (response.status === 401 && path !== '/login' && path !== '/session') {
      window.dispatchEvent(new Event(sessionEvent));
    }
    throw new StaffApiError(data?.error || 'El servicio de personal no está disponible.', response.status);
  }
  // Al decidir una solicitud, el aviso del panel se actualiza sin esperar su próxima consulta.
  if (path === '/stay-requests' && method === 'POST') window.dispatchEvent(new Event(stayRequestsChanged));
  return data;
}
