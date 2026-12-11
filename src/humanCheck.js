import { useCallback, useEffect, useState } from 'react';

// Verificación anti-robots (Cloudflare Turnstile) para el ingreso, la recuperación y las solicitudes públicas.
// Solo se activa si el servidor publica una clave de sitio; en la demo y en el servidor local no aparece.
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const HUMAN_CHECK_LOAD_ERROR = 'No se pudo cargar la verificación de seguridad. Revisa tu conexión y recarga la página.';

let siteKeyPromise = null;
let scriptPromise = null;

function loadSiteKey() {
  siteKeyPromise ??= fetch('/api/public/turnstile', { cache: 'no-store', credentials: 'same-origin' })
    .then(response => {
      const isJson = (response.headers.get('Content-Type') || '').includes('application/json');
      return response.ok && isJson ? response.json() : {};
    })
    .then(data => (typeof data?.siteKey === 'string' && data.siteKey ? data.siteKey : null))
    .catch(() => {
      // Un fallo de red no se recuerda: el próximo formulario vuelve a preguntar.
      siteKeyPromise = null;
      return null;
    });
  return siteKeyPromise;
}

export function loadHumanCheckScript() {
  if (window.turnstile) return Promise.resolve();
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      script.remove();
      reject(new Error(HUMAN_CHECK_LOAD_ERROR));
    };
    document.head.append(script);
  });
  return scriptPromise;
}

/**
 * Estado de la verificación del formulario. `widget` se pasa a <HumanCheck {...check.widget} />, `field(body)` agrega
 * el token al cuerpo y `reset()` pide uno nuevo después de cada envío (un token sirve una sola vez).
 */
export function useHumanCheck() {
  const [siteKey, setSiteKey] = useState(null);
  const [token, setToken] = useState('');
  const [round, setRound] = useState(0);

  useEffect(() => {
    let live = true;
    loadSiteKey().then(key => { if (live) setSiteKey(key); });
    return () => { live = false; };
  }, []);

  const reset = useCallback(() => {
    setToken('');
    setRound(value => value + 1);
  }, []);

  return {
    missing: siteKey && !token ? 'Completa la verificación de seguridad.' : '',
    field: body => (token ? { ...body, turnstileToken: token } : body),
    reset,
    widget: { siteKey, round, onToken: setToken },
  };
}
