import { useEffect, useState } from 'react';
import { staffRequest, stayRequestsChanged } from './staffApi.js';

// Cada 20 s: avisa pronto sin gastar el cupo gratuito de Cloudflare. Sigue con la pestaña en segundo plano.
const POLL_MS = 20_000;
// Fallos seguidos antes de advertir que los avisos no están llegando.
const FAILURES_TO_WARN = 3;

export const newStayRequests = 'terranova:new-stay-requests';

/** Separa lo que propuso el bot (se autoriza en la Bandeja) de lo que llegó por la web (se decide en Llegadas). */
export function splitRequests(requests, proposals) {
  const fromBot = new Set(proposals.map(item => item.id));
  const chat = requests.filter(item => fromBot.has(item.id)).length;
  return { chat, web: requests.length - chat };
}

/** Anota las solicitudes en `seen` y dice si alguna no se había avisado. */
export function registerNew(seen, requests) {
  const before = seen.size;
  requests.forEach(item => seen.add(item.id));
  return seen.size > before;
}

// Fuera del componente: un corte de red o recargar la sesión no repite avisos ya dados.
const seen = new Set();
let audio = null;
let owed = false;

function chime() {
  owed = false;
  [[784, 0], [1047, 0.18], [1319, 0.36]].forEach(([frequency, delay]) => {
    const start = audio.currentTime + delay;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(0.5, start + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.7);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.75);
  });
}

/** Vigila las reservas por decidir en todo el panel. Solo lee: decidir sigue en la Bandeja y en Llegadas. */
export function useReservationAlerts(enabled) {
  const [counts, setCounts] = useState({ chat: 0, web: 0 });
  const [failing, setFailing] = useState(false);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;
    let controller;
    let timer;
    let failures = 0;

    // El navegador no deja sonar una página hasta el primer clic o tecla: el aviso pendiente suena entonces.
    if (!audio && window.AudioContext) audio = new AudioContext();
    const soundReady = () => {
      if (audio?.state !== 'running') return;
      setMuted(false);
      if (owed) chime();
    };
    const unlock = () => {
      if (audio && audio.state !== 'running') audio.resume().catch(() => {});
    };
    audio?.addEventListener('statechange', soundReady);
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);

    async function load() {
      clearTimeout(timer);
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const [{ requests }, { proposals }] = await Promise.all([
          staffRequest('/stay-requests', { signal }),
          staffRequest('/bot-proposals', { signal }),
        ]);
        if (signal.aborted) return;
        failures = 0;
        setFailing(false);
        setCounts(splitRequests(requests, proposals));
        setMuted(audio?.state !== 'running');
        if (registerNew(seen, requests)) {
          window.dispatchEvent(new Event(newStayRequests));
          owed = true;
          soundReady();
        }
      } catch (error) {
        if (signal.aborted) return;
        // 404: el servidor local no tiene solicitudes. No hay nada que vigilar.
        if (error.status === 404) return;
        failures += 1;
        if (failures >= FAILURES_TO_WARN) setFailing(true);
      }
      timer = setTimeout(load, POLL_MS);
    }
    load();
    window.addEventListener(stayRequestsChanged, load);

    return () => {
      controller?.abort();
      clearTimeout(timer);
      audio?.removeEventListener('statechange', soundReady);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener(stayRequestsChanged, load);
    };
  }, [enabled]);

  const total = enabled ? counts.chat + counts.web : 0;
  useEffect(() => {
    if (!total) return undefined;
    const title = document.title;
    document.title = '(' + total + ') ' + title;
    return () => { document.title = title; };
  }, [total]);

  return enabled ? { ...counts, failing, muted } : { chat: 0, web: 0, failing: false, muted: false };
}
