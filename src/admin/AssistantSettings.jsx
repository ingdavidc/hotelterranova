import { useState } from 'react';
import { Bot, Clock, MapPin, Save, ScrollText } from 'lucide-react';
import { staffRequest } from './staffApi.js';
import { useStaffResource } from './staffResource.js';
import { SectionHeading } from './ui.jsx';
import {
  ASSISTANT_LISTS, ASSISTANT_POLICIES, ASSISTANT_TEXT, POLICY_MAX, emptyAssistant, validateAssistant,
} from '../assistantSchema.js';

const formatDate = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' });

// Las listas se editan como texto, un elemento por línea.
const toForm = settings => {
  const data = { ...emptyAssistant(), ...(settings ?? {}) };
  return {
    ...data,
    ...Object.fromEntries(Object.keys(ASSISTANT_LISTS).map(key => [key, (data[key] ?? []).join('\n')])),
    policies: { ...emptyAssistant().policies, ...(data.policies ?? {}) },
  };
};
const fromForm = form => ({
  ...form,
  ...Object.fromEntries(Object.keys(ASSISTANT_LISTS).map(key => [key, form[key].split('\n')])),
});

const SECTIONS = [
  { title: 'Contacto y ubicación', icon: MapPin, fields: ['receptionPhone', 'address', 'city', 'howToArrive'] },
  { title: 'Horarios, servicios y pagos', icon: Clock, fields: ['checkIn', 'checkOut', 'services', 'paymentMethods'] },
];

export default function AssistantSettings() {
  const { data, loading, error, refresh } = useStaffResource('/assistant');
  // Borrador ligado a la versión cargada: al recargar otra versión se descarta.
  const [draft, setDraft] = useState(null);
  const [status, setStatus] = useState({ busy: false, notice: '', error: '' });

  const version = data?.version ?? 0;
  const form = draft?.version === version && data ? draft.form : toForm(data?.settings);
  const dirty = Boolean(draft && draft.version === version && data);
  const change = (key, value) => setDraft({ version, form: { ...form, [key]: value } });
  const changePolicy = (key, value) => change('policies', { ...form.policies, [key]: value });

  const save = async event => {
    event.preventDefault();
    let settings;
    try {
      settings = validateAssistant(fromForm(form));
    } catch (problem) {
      setStatus({ busy: false, notice: '', error: problem.message });
      return;
    }
    setStatus({ busy: true, notice: '', error: '' });
    try {
      await staffRequest('/assistant', { method: 'POST', body: { version, settings } });
      setDraft(null);
      setStatus({ busy: false, notice: 'Guardado. El asistente usará estos datos en unos minutos.', error: '' });
      refresh();
    } catch (problem) {
      // Se conserva el borrador para que nada escrito se pierda.
      setStatus({ busy: false, notice: '', error: problem.message });
    }
  };

  const field = key => {
    const text = ASSISTANT_TEXT[key];
    const list = ASSISTANT_LISTS[key];
    const id = 'assistant-' + key;
    return (
      <div className="form-group" key={key}>
        <label htmlFor={id}>{(text ?? list).label}</label>
        {list || text.long ? (
          <textarea id={id} rows={list ? 4 : 3} value={form[key]} maxLength={list ? undefined : text.max}
            onChange={event => change(key, event.target.value)} />
        ) : (
          <input id={id} value={form[key]} maxLength={text.max} onChange={event => change(key, event.target.value)} />
        )}
        {list && <small className="text-gray">Uno por línea. Máximo {list.items}.</small>}
      </div>
    );
  };

  return (
    <form className="assistant-settings" onSubmit={save}>
      <section className="admin-panel">
        <SectionHeading icon={Bot} title="Asistente de WhatsApp"
          description="Lo que el asistente responde a los huéspedes. Las habitaciones y tarifas las toma de Habitaciones. Lo que dejes vacío, el asistente lo remite a recepción: nunca lo inventa.">
          <button type="submit" className="admin-btn admin-btn-primary" disabled={status.busy || loading || !data || !dirty}>
            <Save size={16} aria-hidden="true" /> {status.busy ? 'Guardando…' : 'Guardar'}
          </button>
          <button type="button" className="admin-btn" disabled={status.busy || loading} onClick={() => {
            setDraft(null);
            setStatus({ busy: false, notice: '', error: '' });
            refresh();
          }}>{dirty ? 'Descartar cambios' : 'Recargar'}</button>
        </SectionHeading>
        {loading && <p role="status">Cargando datos del asistente…</p>}
        {error && <p className="text-red" role="alert">No se pudieron cargar los datos: {error}</p>}
        {data && !loading && (
          <p className="text-gray">
            {data.version ? 'Última actualización: ' + formatDate.format(new Date(data.updatedAt)) + (data.updatedBy ? ' por ' + data.updatedBy : '') + '.'
              : 'Aún no se han guardado datos. Mientras tanto el asistente usa los de su archivo de respaldo.'}
            {dirty && ' Tienes cambios sin guardar.'}
          </p>
        )}
        {status.notice && <p className="text-green" role="status">{status.notice}</p>}
        {status.error && <p className="text-red" role="alert">{status.error}</p>}
      </section>

      {data && SECTIONS.map(({ title, icon, fields }) => (
        <section className="admin-panel" key={title}>
          <SectionHeading icon={icon} title={title} />
          <div className="grid-2-cols gap-2">{fields.map(field)}</div>
        </section>
      ))}

      {data && (
        <section className="admin-panel">
          <SectionHeading icon={ScrollText} title="Políticas" description="Escríbelas como se las dirías a un huésped." />
          <div className="grid-2-cols gap-2">
            {Object.entries(ASSISTANT_POLICIES).map(([key, label]) => (
              <div className="form-group" key={key}>
                <label htmlFor={'assistant-policy-' + key}>{label}</label>
                <textarea id={'assistant-policy-' + key} rows={3} maxLength={POLICY_MAX} value={form.policies[key]}
                  onChange={event => changePolicy(key, event.target.value)} />
              </div>
            ))}
          </div>
        </section>
      )}
    </form>
  );
}
