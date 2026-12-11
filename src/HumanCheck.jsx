import { useEffect, useRef, useState } from 'react';
import { HUMAN_CHECK_LOAD_ERROR, loadHumanCheckScript } from './humanCheck.js';

// Casilla de Cloudflare Turnstile. Sin clave de sitio no se dibuja nada.
export function HumanCheck({ siteKey, round, onToken }) {
  const box = useRef(null);
  const widget = useRef(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!siteKey) return undefined;
    let live = true;
    loadHumanCheckScript().then(() => {
      if (!live || !box.current) return;
      widget.current = window.turnstile.render(box.current, {
        sitekey: siteKey,
        language: 'es',
        callback: value => { onToken(value); setError(''); },
        'expired-callback': () => onToken(''),
        'error-callback': () => { onToken(''); setError(HUMAN_CHECK_LOAD_ERROR); },
      });
    }).catch(failure => { if (live) setError(failure.message); });
    return () => {
      live = false;
      if (widget.current !== null) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey, onToken]);

  // Después de cada envío se pide un token nuevo.
  useEffect(() => {
    if (round > 0 && widget.current !== null) window.turnstile?.reset(widget.current);
  }, [round]);

  if (!siteKey) return null;
  return (
    <>
      <div ref={box} className="human-check" />
      {error && <p className="text-red mb-3" role="alert">{error}</p>}
    </>
  );
}
