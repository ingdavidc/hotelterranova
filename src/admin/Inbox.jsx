import { useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { MessagesSquare } from 'lucide-react';
import { staffRequest } from './staffApi.js';
import BotProposals from './BotProposals.jsx';
import { SectionHeading } from './ui.jsx';
import './inbox.css';

// Casi en tiempo real: consulta cada 5 s con la pestaña visible y se pausa tras 5 minutos sin actividad.
const REFRESH_MS = 5_000;
const IDLE_MS = 5 * 60_000;
const formatDate = new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Bogota' });
const when = value => formatDate.format(new Date(value));
const messageStates = {
  received: 'Recibido',
  pending: 'En cola: el bot lo enviará en segundos',
  sent: 'Enviado',
  failed: 'No se pudo enviar. Revisa la conexión de WhatsApp',
  discarded: 'Descartado: la conversación cambió de responsable',
  simulated: 'Simulado, sin envío',
};
const eventLabels = {
  create: 'creó la conversación',
  claim: 'tomó la conversación',
  recover: 'recuperó la conversación',
  transfer: 'transfirió la conversación',
  return: 'devolvió la conversación al bot',
  escalate: 'pidió atención de Recepción',
};

function stateLabel(conversation, userId) {
  if (conversation.status === 'bot') return 'Atiende el bot';
  if (conversation.status === 'waiting') return 'Espera a Recepción';
  return conversation.assigneeId === userId ? 'La atiendes tú' : 'Atiende ' + conversation.assigneeName;
}

const Chip = ({ conversation, userId }) => (
  <span className={'inbox-chip is-' + conversation.status}>{stateLabel(conversation, userId)}</span>
);

// Consulta periódica en serie: lista, conversación abierta y estado del bot. Cambiar de conversación cancela la anterior.
function useInbox(selected) {
  const [state, setState] = useState({ list: null, detail: null, link: null, proposals: null, error: '', updatedAt: null });
  const [paused, setPaused] = useState(false);
  const [tick, setTick] = useState(0);
  const lastActivity = useRef(0);
  const idle = useRef(false);

  useEffect(() => {
    const active = () => {
      lastActivity.current = Date.now();
      if (idle.current && !document.hidden) {
        idle.current = false;
        setPaused(false);
        setTick(value => value + 1);
      }
    };
    active();
    const events = ['pointerdown', 'pointermove', 'keydown', 'visibilitychange'];
    events.forEach(name => document.addEventListener(name, active));
    return () => events.forEach(name => document.removeEventListener(name, active));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer;
    const schedule = () => {
      timer = setTimeout(() => {
        if (document.hidden || Date.now() - lastActivity.current > IDLE_MS) {
          idle.current = true;
          setPaused(true);
        } else load();
      }, REFRESH_MS);
    };
    async function load() {
      try {
        const [list, detail, link, proposals] = await Promise.all([
          staffRequest('/inbox', { signal }),
          selected ? staffRequest('/inbox?id=' + selected, { signal }) : null,
          staffRequest('/whatsapp-link', { signal }).catch(() => null),
          staffRequest('/bot-proposals', { signal }).catch(() => null),
        ]);
        if (signal.aborted) return;
        setState({ list, detail, link, proposals, error: '', updatedAt: new Date() });
      } catch (failure) {
        if (signal.aborted) return;
        setState(current => ({ ...current, error: failure.message }));
      }
      schedule();
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [selected, tick]);

  return {
    ...state,
    detail: state.detail?.conversation.id === selected ? state.detail : null,
    paused,
    refresh: () => setTick(value => value + 1),
  };
}

export default function Inbox() {
  const { user } = useOutletContext();
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState('');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const attempt = useRef(null);
  const { list, detail, link, proposals, error, updatedAt, paused, refresh } = useInbox(selected);
  const conversation = detail?.conversation;
  const mine = conversation?.status === 'human' && conversation.assigneeId === user.id;
  const waiting = list?.conversations.filter(item => item.status === 'waiting').length ?? 0;

  function select(id) {
    setSelected(id);
    setDraft('');
    setTarget('');
    setActionError('');
  }

  // Un reintento de la misma operación conserva su requestId para evitar duplicados.
  async function send(action, data = {}) {
    const key = JSON.stringify([action, data.id, data.body]);
    if (attempt.current?.key !== key) attempt.current = { key, requestId: crypto.randomUUID() };
    const { requestId } = attempt.current;
    setBusy(true);
    setActionError('');
    try {
      const result = await staffRequest('/inbox', { method: 'POST', body: { ...data, action, requestId } });
      attempt.current = null;
      return result;
    } catch (failure) {
      if (failure.status >= 400 && failure.status < 500) attempt.current = null;
      setActionError(failure.message);
      return null;
    } finally {
      setBusy(false);
      refresh();
    }
  }

  const act = (action, extra) => send(action, { id: conversation.id, expectedRevision: conversation.revision, ...extra });

  async function reply(event) {
    event.preventDefault();
    if (await act('reply', { body: draft.trim() })) setDraft('');
  }

  const offline = link && (!link.online || link.status !== 'connected');

  return (
    <>
    <BotProposals data={proposals} refresh={refresh} openChat={select} />
    <section className="admin-panel">
      <SectionHeading icon={MessagesSquare} title="Bandeja de WhatsApp"
        description="Mira en vivo lo que el asistente conversa. Toma un chat para que el bot se calle y responder tú; devuélvelo cuando termines.">
        <button type="button" className="admin-btn" onClick={refresh}>Actualizar</button>
      </SectionHeading>

      {offline && (
        <p className="inbox-note" role="status">
          {link.configured ? 'WhatsApp no está conectado: el bot no recibe ni envía mensajes.' : 'El bot aún no se ha conectado.'}
          {user.role === 'admin' && <> <Link to="/admin/whatsapp">Ir a Conexión WhatsApp</Link>.</>}
        </p>
      )}
      {waiting > 0 && <p className="inbox-note is-alert" role="status">{waiting === 1 ? '1 conversación espera' : waiting + ' conversaciones esperan'} a Recepción.</p>}
      <p className="text-sm text-gray mb-2">
        {paused ? 'Actualización en pausa por inactividad. Mueve el ratón para reanudar.' : 'Se actualiza cada 5 segundos.'}
        {updatedAt && ' Última consulta: ' + when(updatedAt) + '.'}
      </p>
      {error && <p className="text-red mb-2" role="alert">{error}</p>}
      {actionError && <p className="text-red mb-2" role="alert">{actionError}</p>}
      {!list && !error && <p role="status">Cargando conversaciones…</p>}

      {list && (
        <div className="inbox-layout">
          <nav aria-label="Conversaciones recientes">
            {list.conversations.length === 0 && <p className="text-gray">Todavía no hay conversaciones.</p>}
            <ul className="inbox-list">
              {list.conversations.map(item => (
                <li key={item.id}>
                  <button type="button" className="inbox-item" aria-current={item.id === selected ? 'true' : undefined}
                    onClick={() => select(item.id)} disabled={busy}>
                    <strong>{item.contactName}</strong>
                    <Chip conversation={item} userId={user.id} />
                    <span className="text-sm text-gray">{when(item.updatedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <div className="inbox-thread">
            {!selected && <p className="text-gray">Elige una conversación para leerla.</p>}
            {selected && !detail && !error && <p role="status">Cargando historial…</p>}
            {conversation && (
              <>
                <div className="inbox-thread-header">
                  <h3>{conversation.contactName}</h3>
                  {conversation.contactPhone && <a href={'tel:+' + conversation.contactPhone}>+{conversation.contactPhone}</a>}
                  <Chip conversation={conversation} userId={user.id} />
                </div>

                <ol className="inbox-messages" aria-label="Mensajes" tabIndex={0}>
                  {detail.messages.map(message => (
                    <li key={message.id} className={'inbox-message is-' + message.authorType}>
                      <p className="text-sm"><strong>{message.authorName}</strong> · {when(message.at)}</p>
                      <p className="inbox-body">{message.body}</p>
                      {message.authorType !== 'guest' && <p className="text-sm text-gray">{messageStates[message.status]}</p>}
                    </li>
                  ))}
                </ol>

                <div className="inbox-actions">
                  {(conversation.status !== 'human' || (user.role === 'admin' && !mine)) && (
                    <button type="button" className="admin-btn admin-btn-primary" onClick={() => act('claim')} disabled={busy}>
                      {conversation.status === 'human' ? 'Recuperar conversación' : 'Tomar conversación'}
                    </button>
                  )}
                  {mine && (
                    <button type="button" className="admin-btn" onClick={() => act('return')} disabled={busy}>
                      Devolver al bot
                    </button>
                  )}
                </div>

                {mine && (
                  <form onSubmit={reply} className="inbox-reply">
                    <label htmlFor="inbox-reply">Tu respuesta por WhatsApp</label>
                    <textarea id="inbox-reply" className="admin-input" rows={3} maxLength={1000} required
                      value={draft} onChange={e => setDraft(e.target.value)} />
                    <button type="submit" className="admin-btn admin-btn-primary" disabled={busy || !draft.trim()}>Enviar</button>
                  </form>
                )}

                {detail.colleagues.length > 0 && (
                  <form className="inbox-actions" onSubmit={e => {
                    e.preventDefault();
                    act('transfer', { staffId: Number(target) });
                    setTarget('');
                  }}>
                    <label htmlFor="inbox-target">Transferir a</label>
                    <select id="inbox-target" className="admin-select" value={target} required
                      onChange={e => setTarget(e.target.value)}>
                      <option value="">Elige un compañero</option>
                      {detail.colleagues.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
                    </select>
                    <button type="submit" className="admin-btn" disabled={busy || !target}>Transferir</button>
                  </form>
                )}

                <details>
                  <summary>Historial de atención</summary>
                  <ul>
                    {detail.events.map(entry => (
                      <li key={entry.id} className="text-sm">
                        {when(entry.at)}: {entry.actorName} {eventLabels[entry.action]}
                        {entry.targetName && '. Responsable: ' + entry.targetName}
                      </li>
                    ))}
                  </ul>
                </details>
              </>
            )}
          </div>
        </div>
      )}
    </section>
    </>
  );
}
