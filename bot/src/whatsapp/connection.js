'use strict';
/** Versión del protocolo WhatsApp Web y política de reconexión. */

// Última versión verificada en ROYOTA (5 dic 2026). Solo se usa si no se puede consultar la vigente.
const FALLBACK_WA_VERSION = [2, 3000, 1057583332];
const RETRY_DELAYS_MS = [5, 15, 30, 60, 120, 300, 600, 900].map((s) => s * 1000);
const STABLE_CONNECTION_MS = 60_000;

async function resolveWaVersion(fetchLive, timeoutMs = 10_000) {
  try {
    const result = await fetchLive({ signal: AbortSignal.timeout(timeoutMs) });
    if (result?.isLatest === true && Array.isArray(result.version)) return { version: result.version, source: 'web.whatsapp.com' };
  } catch { /* se usa la versión verificada */ }
  return { version: FALLBACK_WA_VERSION, source: 'respaldo' };
}

function createRetryPolicy(delays = RETRY_DELAYS_MS) {
  let attempts = 0;
  return {
    next: () => (attempts < delays.length ? delays[attempts++] : null),
    reset: () => { attempts = 0; },
    get attempts() { return attempts; },
  };
}

module.exports = { FALLBACK_WA_VERSION, RETRY_DELAYS_MS, STABLE_CONNECTION_MS, resolveWaVersion, createRetryPolicy };
