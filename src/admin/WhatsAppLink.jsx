import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { RefreshCw, Smartphone, Unplug } from 'lucide-react';
import AdminDialog from './AdminDialog.jsx';
import { staffRequest } from './staffApi.js';
import { SectionHeading } from './ui.jsx';

// El QR de WhatsApp cambia cada ~20 s: se consulta cada 3 s con la pestaña visible.
const REFRESH_MS = 3_000;
const CONFIRM = 'CAMBIAR NUMERO';
const formatDate = new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Bogota' });
const STATES = {
  connected: 'Conectado',
  qr: 'Esperando que escanees el código QR',
  starting: 'Conectando…',
  disconnected: 'Desconectado: el bot está reintentando',
  stopped: 'Detenido. Pulsa «Reiniciar conexión»',
  logged_out: 'Sin número vinculado. Pulsa «Reiniciar conexión» para generar un QR',
};
const COMMANDS = { restart: 'reinicio', logout: 'cambio de número' };

function useLink() {
  const [state, setState] = useState({ link: null, error: '' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function load() {
      if (!document.hidden) {
        try {
          const link = await staffRequest('/whatsapp-link', { signal: controller.signal });
          if (!controller.signal.aborted) setState({ link, error: '' });
        } catch (failure) {
          if (!controller.signal.aborted) setState(current => ({ ...current, error: failure.message }));
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(load, REFRESH_MS);
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [tick]);
  return { ...state, refresh: () => setTick(value => value + 1) };
}

function QrImage({ value }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let current = true;
    QRCode.toDataURL(value, { margin: 2, width: 280, errorCorrectionLevel: 'M' })
      .then(url => current && setSrc(url))
      .catch(() => current && setSrc(''));
    return () => { current = false; };
  }, [value]);
  return src
    ? <img className="whatsapp-qr" src={src} width={280} height={280} alt="Código QR para vincular WhatsApp" />
    : <p role="status">Generando el código…</p>;
}

export default function WhatsAppLink() {
  const { link, error, refresh } = useLink();
  const [dialog, setDialog] = useState(false);
  const [typed, setTyped] = useState('');
  const [status, setStatus] = useState({ busy: false, notice: '', error: '' });
  const attempt = useRef(null);

  async function command(action) {
    const key = action + ':' + (link?.seenAt ?? '');
    if (attempt.current?.key !== key) attempt.current = { key, requestId: crypto.randomUUID() };
    setStatus({ busy: true, notice: '', error: '' });
    try {
      await staffRequest('/whatsapp-link', {
        method: 'POST', body: { action, requestId: attempt.current.requestId, ...(action === 'logout' && { confirm: typed.trim() }) },
      });
      attempt.current = null;
      setDialog(false);
      setTyped('');
      setStatus({ busy: false, notice: 'Orden enviada. El bot la ejecuta en unos segundos.', error: '' });
      refresh();
    } catch (failure) {
      setStatus({ busy: false, notice: '', error: failure.message });
    }
  }

  const online = link?.online;
  const label = !link ? '' : !link.configured ? 'El bot aún no se ha conectado nunca.'
    : !online ? 'El bot no da señal. Revisa que el servicio en Render esté encendido.'
      : STATES[link.status] ?? link.status;

  return (
    <div className="whatsapp-link">
      <section className="admin-panel">
        <SectionHeading icon={Smartphone} title="Conexión WhatsApp"
          description="Estado del número que usa el asistente. Si se desconecta o cambias de número, escanea aquí el código QR.">
          <button type="button" className="admin-btn" disabled={status.busy || !link?.configured}
            onClick={() => command('restart')}>
            <RefreshCw size={16} aria-hidden="true" /> Reiniciar conexión
          </button>
          <button type="button" className="admin-btn admin-btn-remove" disabled={status.busy || !link?.configured}
            onClick={() => { setTyped(''); setStatus({ busy: false, notice: '', error: '' }); setDialog(true); }}>
            <Unplug size={16} aria-hidden="true" /> Cambiar de número
          </button>
        </SectionHeading>

        {!link && !error && <p role="status">Consultando el estado…</p>}
        {error && <p className="text-red" role="alert">No se pudo consultar el estado: {error}</p>}
        {link && (
          <dl className="whatsapp-state">
            <div><dt>Estado</dt><dd className={online && link.status === 'connected' ? 'text-green' : 'text-red'} role="status">{label}</dd></div>
            {link.phone && <div><dt>Número vinculado</dt><dd>+{link.phone}</dd></div>}
            {link.configured && <div><dt>Última señal del bot</dt><dd>{formatDate.format(new Date(link.seenAt))}</dd></div>}
            {link.pendingCommand && <div><dt>Orden pendiente</dt><dd>{COMMANDS[link.pendingCommand]}</dd></div>}
            {link.detail && <div><dt>Detalle</dt><dd>{link.detail}</dd></div>}
          </dl>
        )}
        {status.notice && <p className="text-green" role="status">{status.notice}</p>}
        {status.error && !dialog && <p className="text-red" role="alert">{status.error}</p>}
      </section>

      {link?.qr && (
        <section className="admin-panel">
          <SectionHeading icon={Smartphone} title="Escanea con el WhatsApp del hotel" />
          <QrImage value={link.qr} />
          <ol className="whatsapp-steps">
            <li>Abre WhatsApp en el teléfono del hotel.</li>
            <li>Toca <strong>Menú</strong> o <strong>Configuración</strong> y elige <strong>Dispositivos vinculados</strong>.</li>
            <li>Toca <strong>Vincular un dispositivo</strong> y apunta la cámara a este código.</li>
          </ol>
          <p className="text-gray text-sm">El código se renueva solo cada pocos segundos. No lo compartas: quien lo escanee vincula su WhatsApp al asistente.</p>
        </section>
      )}

      {dialog && (
        <AdminDialog title="Cambiar de número" onCancel={() => !status.busy && setDialog(false)}>
          <form onSubmit={event => { event.preventDefault(); command('logout'); }}>
            <p>El asistente se desvincula del número actual y dejará de responder hasta que escanees el código QR con el nuevo número. El historial de conversaciones se conserva.</p>
            <div className="form-group">
              <label htmlFor="whatsapp-confirm">Escribe {CONFIRM} para confirmar</label>
              <input id="whatsapp-confirm" value={typed} autoComplete="off" onChange={event => setTyped(event.target.value)} />
            </div>
            {status.error && <p className="text-red" role="alert">{status.error}</p>}
            <div className="inbox-actions">
              <button type="submit" className="admin-btn admin-btn-remove" disabled={status.busy || typed.trim() !== CONFIRM}>
                {status.busy ? 'Enviando…' : 'Desvincular número'}
              </button>
              <button type="button" className="admin-btn" disabled={status.busy} onClick={() => setDialog(false)}>Cancelar</button>
            </div>
          </form>
        </AdminDialog>
      )}
    </div>
  );
}
