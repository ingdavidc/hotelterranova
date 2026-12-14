import { useEffect, useEffectEvent, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  BedDouble, CalendarCheck, CalendarPlus, CircleCheck, ClipboardList, ListChecks, LogIn, Package,
  PackageX, Plus, RefreshCw, ShoppingBag, SprayCan, Users, Wallet,
} from 'lucide-react';
import AdminDialog from './AdminDialog';
import { AMENITIES, EXTRAS, amenityText, companionsTotal, extraLinesText, extraUnit, offeredExtras, quoteExtras } from './amenities.js';
import { createCashSender, money } from './cashLedger.js';
import Reception from './Reception.jsx';
import { receptionHotel } from './receptionHotel.js';
import ServicePrices from './ServicePrices.jsx';
import { FloorList, RoomStateBadge, RoomSummary, RoomTile } from './RoomState.jsx';
import { staffRequest } from './staffApi.js';
import { useStaffResource } from './staffResource.js';
import StayRequests from './StayRequests.jsx';
import { DashboardHero, EmptyState, Metric, SectionHeading, TodoList } from './ui.jsx';

// `path` y `method` viajan en el cuerpo para que la clave de reintento distinga cada operación.
const send = createCashSender(({ path, method = 'POST', requestId, ...body }) =>
  staffRequest(path, { method, body: { ...body, requestId } }));

/** Con sesión usa la operación persistente; la demo queda sin sesión o con el servidor local (404). */
export default function Managed({ view, demo }) {
  const { user } = useOutletContext();
  return user ? <Operations key={view} view={view} user={user} demo={demo} /> : demo;
}

function Operations({ view, user, demo }) {
  const resource = useStaffResource('/operations');
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');
  const [version, setVersion] = useState(0);
  // Datos propios de Recepción: tarifas para llegadas; fichas y cargos para estadías.
  // Disponibilidad usa el catálogo para mostrar los servicios de cada habitación.
  const extra = useStaffResource(view === 'arrivals' || view === 'availability' ? '/rooms'
    : view === 'departures' ? '/reception' : null);

  if (resource.error === 'Recurso no encontrado.') return demo;
  const board = resource.data;
  if (!board || resource.error) {
    return (
      <section className="admin-panel">
        {resource.error
          ? <p className="text-red" role="alert">{resource.error} <button className="admin-btn" onClick={resource.refresh}>Reintentar</button></p>
          : <p role="status">Cargando operación del hotel…</p>}
      </section>
    );
  }

  const mode = board.example ? 'example' : 'real';
  const refresh = () => { resource.refresh(); extra.refresh(); setVersion(value => value + 1); };
  const run = async (body, message) => {
    await send({ path: '/operations', ...body, mode }, user.id);
    setDialog(null);
    setNotice(message);
    refresh();
  };
  const open = config => { setNotice(''); setDialog(config); };
  const refreshButton = (
    <button type="button" className="admin-btn staff-secondary staff-action" onClick={refresh} disabled={resource.loading}>
      <RefreshCw size={16} aria-hidden="true" /> Actualizar
    </button>
  );
  const refreshInView = view === 'arrivals' || view === 'availability';
  const props = { board, user, open, run, refresh, version, extra, refreshButton };
  const View = VIEWS[view];

  return (
    <>
      {board.example && <p className="mode-note" role="note"><strong>MODO EJEMPLO.</strong> Estos registros son de prueba y no se mezclan con los reales.</p>}
      <p className="ops-notice text-green" role="status">{notice}</p>
      {!refreshInView && <div className="ops-toolbar">{refreshButton}</div>}
      <View {...props} />
      {dialog && <FormDialog config={dialog} example={board.example} onCancel={() => setDialog(null)}
        run={(body, message) => run(body, message)} />}
    </>
  );
}

/** Formulario en diálogo. `config.fields` puede depender de los valores escritos. */
function FormDialog({ config, example, onCancel, run }) {
  const [values, setValues] = useState(config.initial || {});
  const [status, setStatus] = useState({ busy: false, error: '' });
  const fields = typeof config.fields === 'function' ? config.fields(values) : config.fields || [];
  const valueOf = field => values[field.name]
    ?? (field.choices ? [] : field.options ? Object.keys(field.options)[0] ?? '' : '');
  const toggle = (name, key, checked) => setValues(current => {
    const others = (current[name] ?? []).filter(item => item !== key);
    return { ...current, [name]: checked ? [...others, key] : others };
  });

  async function submit(event) {
    event.preventDefault();
    setStatus({ busy: true, error: '' });
    try {
      const filled = { ...values, ...Object.fromEntries(fields.map(field => [field.name, valueOf(field)])) };
      await run(config.body(filled), config.success);
    } catch (error) {
      setStatus({ busy: false, error: error.message });
    }
  }

  return (
    <AdminDialog title={config.title} onCancel={() => !status.busy && onCancel()}>
      <form className="mt-3" onSubmit={submit}>
        {example && <p className="mb-2"><strong>Registro de EJEMPLO.</strong></p>}
        {config.intro && <p className="mb-2" aria-live={typeof config.intro === 'function' ? 'polite' : undefined}>
          {typeof config.intro === 'function' ? config.intro(values) : config.intro}
        </p>}
        {fields.map(({ name, label, options, choices, ...input }) => (choices ? (
          <fieldset className="form-group admin-choices" key={name}>
            <legend>{label}</legend>
            {Object.entries(choices).map(([key, text]) => (
              <label key={key}>
                <input type="checkbox" checked={valueOf({ name, choices }).includes(key)}
                  onChange={event => toggle(name, key, event.target.checked)} />
                {text}
              </label>
            ))}
          </fieldset>
        ) : (
          <div className="form-group" key={name}>
            <label htmlFor={'op-' + name}>{label}</label>
            {options ? (
              <select id={'op-' + name} className="admin-select" value={valueOf({ name, options })}
                onChange={event => setValues(current => ({ ...current, [name]: event.target.value }))}>
                {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
              </select>
            ) : (
              <input id={'op-' + name} className="admin-input" {...input} value={valueOf({ name })}
                onChange={event => setValues(current => ({ ...current, [name]: event.target.value }))} />
            )}
          </div>
        )))}
        {status.error &&<p className="text-red mb-2" role="alert">{status.error}</p>}
        <div className="admin-dialog-actions">
          <button type="button" className="admin-btn staff-secondary" onClick={onCancel} disabled={status.busy}>Cerrar</button>
          <button type="submit" className="admin-btn admin-btn-primary" disabled={status.busy}>{status.busy ? 'Guardando…' : config.action}</button>
        </div>
      </form>
    </AdminDialog>
  );
}

const number = { type: 'number', step: 1, inputMode: 'numeric', required: true };
const accountLink = id => '/admin/cash?cuenta=' + id;

function ShiftNotice({ shift }) {
  if (shift?.canOperate) return null;
  return (
    <p className="mode-note">
      {shift ? 'El turno de caja pertenece a ' + shift.openedName + '. ' : 'No hay turno de caja abierto. '}
      Para cobrar, <Link className="admin-text-link" to="/admin/cash">abre tu turno en Caja</Link>.
    </p>
  );
}

function Arrivals(props) {
  const { board, open, version, refreshButton } = props;
  const [selected, setSelected] = useState({ id: '', turn: 0 });
  // Lleva la reserva elegida al formulario de ingreso.
  const checkIn = reservation => {
    setSelected(current => ({ id: String(reservation.id), turn: current.turn + 1 }));
    goTo('arrivals-form');
  };
  return (
    <>
      <ShiftNotice shift={board.shift} />
      <dl className="metric-grid" aria-label="Resumen de llegadas">
        <Metric className="is-feature" icon={LogIn} label="Por ingresar hoy"
          value={board.arrivals.filter(item => item.checkIn <= board.today && item.checkOut > board.today).length} />
        <Metric icon={CalendarCheck} label="Reservas pendientes" value={board.arrivals.length} />
        <Metric className="tone-available" icon={CircleCheck} label="Habitaciones listas"
          value={board.rooms.filter(room => roomState(room) === 'Disponible').length} />
        <Metric className="tone-dirty" icon={SprayCan} label="Pendientes de aseo"
          value={board.rooms.filter(room => roomState(room) === 'Pendiente de aseo').length} />
      </dl>
      <div className="arrivals-toolbar">
        <nav className="section-nav" aria-label="Secciones de Llegadas">
          {[
            ['arrivals-form', 'Ingreso'],
            ['arrivals-reservations', `Reservas (${board.arrivals.length})`],
            ['arrivals-requests', 'Solicitudes web'],
            ['arrivals-new', 'Nueva reserva'],
          ].map(([id, label]) => (
            <button type="button" key={id} className="admin-btn" onClick={() => goTo(id)}>{label}</button>
          ))}
        </nav>
        {refreshButton}
      </div>
      <div id="arrivals-form" tabIndex={-1}>
        <Desk key={selected.turn} {...props} view="arrivals" initialReservationId={selected.id} />
      </div>
      <div id="arrivals-requests" tabIndex={-1}>
        <StayRequests key={'requests-' + version} open={open} version={version} />
      </div>
      <section className="admin-panel" id="arrivals-reservations" tabIndex={-1}>
        <SectionHeading icon={CalendarCheck} title="Reservas pendientes de ingreso" />
        {board.arrivals.length === 0 && (
          <EmptyState icon={CalendarCheck} title="No hay reservas pendientes. Crea una en «Nueva reserva»." />
        )}
        <ul className="staff-grid">
          {board.arrivals.map(item => (
            <li className="staff-card" key={item.id}>
              <div className="card-top">
                <h3>Hab. {item.roomCode} · {item.guestName}</h3>
                <span className={item.checkIn > board.today ? 'tag' : 'tag is-warn'}>
                  {item.checkIn > board.today ? 'Próxima' : item.checkOut <= board.today ? 'Vencida' : 'Llega hoy o antes'}
                </span>
              </div>
              <p>{item.checkIn} a {item.checkOut}</p>
              <p className="card-figure">{money(item.total + (item.extrasTotal ?? 0))}</p>
              {item.extrasTotal > 0 && <p>Adicionales: {extraLinesText(item.extras)} · {money(item.extrasTotal)}</p>}
              {item.account && <p><Link to={accountLink(item.account.id)}>Cuenta {item.account.reference}</Link> · saldo {money(item.account.balance)}</p>}
              <div className="staff-controls mt-2">
                <button type="button" className="admin-btn admin-btn-primary"
                  disabled={item.checkIn > board.today || item.checkOut <= board.today}
                  onClick={() => checkIn(item)}>Registrar ingreso</button>
                {!item.account && (
                  <button type="button" className="admin-btn staff-secondary" onClick={() => open({
                    title: 'Abrir cuenta para anticipo', action: 'Abrir cuenta', success: 'Cuenta de la reserva abierta. Registra el anticipo en Caja desde su enlace.',
                    intro: 'Esta misma cuenta se usará durante la estadía.',
                    body: () => ({ action: 'account_open', reservationId: item.id }),
                  })}>Abrir cuenta para anticipo</button>
                )}
                <button type="button" className="admin-btn staff-secondary" onClick={() => open({
                  title: 'Cancelar reserva', action: 'Cancelar reserva', success: 'Reserva cancelada.',
                  fields: [{ name: 'reason', label: 'Motivo', required: true, minLength: 5, maxLength: 200 }],
                  body: values => ({ path: '/reservations/' + item.id + '/cancel', id: item.id, reason: values.reason }),
                })}>Cancelar</button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <div id="arrivals-new" tabIndex={-1}>
        <NewReservation key={version} board={board} open={open} />
      </div>
    </>
  );
}

/** Desplaza a una sección y le entrega el foco, sin cambiar la URL. */
function goTo(id) {
  const section = document.getElementById(id);
  section?.scrollIntoView({ block: 'start', behavior: 'instant' });
  section?.focus({ preventScroll: true });
}

function NewReservation({ board, open }) {
  const [form, setForm] = useState({ checkIn: board.today, checkOut: '', guests: '1' });
  const [query, setQuery] = useState('');
  const resource = useStaffResource(query || null);
  const change = name => event => { setForm(current => ({ ...current, [name]: event.target.value })); setQuery(''); };
  const reserve = room => {
    const { checkIn, checkOut, guests, nights } = resource.data;
    const prices = offeredExtras(room);
    const quote = values => quoteExtras(prices, values.extras ?? [], guests, nights);
    const choices = Object.fromEntries(Object.keys(EXTRAS).filter(key => prices[key])
      .map(key => [key, EXTRAS[key] + ' · ' + money(prices[key]) + ' ' + extraUnit(key)]));
    const companions = companionsTotal(prices, guests, nights);
    open({
      title: 'Reservar Hab. ' + room.code, action: 'Confirmar reserva', success: 'Reserva confirmada.',
      intro: values => 'Hospedaje ' + money(room.total) + ' · adicionales ' + money(quote(values).expectedExtrasTotal)
        + (companions ? ' (incluye acompañantes ' + money(companions) + ')' : '')
        + ' · total ' + money(room.total + quote(values).expectedExtrasTotal),
      fields: [
        { name: 'guestName', label: 'Nombre del huésped', required: true, minLength: 2, maxLength: 80 },
        ...(Object.keys(choices).length ? [{ name: 'extras', label: 'Adicionales opcionales', choices }] : []),
      ],
      body: values => ({
        path: '/reservations', roomId: room.id, checkIn, checkOut, guests, guestName: values.guestName,
        expectedNightlyRate: room.nightlyRate, ...quote(values),
      }),
    });
  };
  return (
    <section className="admin-panel">
      <SectionHeading icon={CalendarPlus} title="Nueva reserva" />
      <form className="search-form" onSubmit={event => {
        event.preventDefault();
        setQuery('/availability?' + new URLSearchParams(form));
      }}>
        <label>Llegada <input className="admin-input" type="date" required value={form.checkIn} onChange={change('checkIn')} /></label>
        <label>Salida <input className="admin-input" type="date" required value={form.checkOut} onChange={change('checkOut')} /></label>
        <label>Huéspedes <input className="admin-input" {...number} min={1} max={20} value={form.guests} onChange={change('guests')} /></label>
        <button type="submit" className="admin-btn admin-btn-primary">Consultar disponibilidad</button>
      </form>
      {query && resource.loading && <p role="status">Consultando…</p>}
      {query && resource.error && <p className="text-red" role="alert">{resource.error}</p>}
      {query && resource.data && (
        <>
          {resource.data.rooms.length === 0 && <p role="status">No hay habitaciones libres para esas fechas.</p>}
          <FloorList rooms={resource.data.rooms} className="staff-grid">{room => (
            <li className="staff-card" key={room.id}>
              <h3>Hab. {room.code} · {room.category}</h3>
              <p className="card-figure">{money(room.total)} <small>total</small></p>
              <p>{money(room.nightlyRate)} por noche</p>
              {companionsTotal(offeredExtras(room), resource.data.guests, resource.data.nights) > 0 && (
                <p>+ {money(companionsTotal(offeredExtras(room), resource.data.guests, resource.data.nights))} por acompañantes</p>
              )}
              <Amenities list={room.amenities} />
              <ExtraPrices prices={offeredExtras(room)} />
              <button type="button" className="admin-btn admin-btn-primary" onClick={() => reserve(room)}>Reservar</button>
            </li>
          )}</FloorList>
        </>
      )}
    </section>
  );
}

/** La pantalla de Recepción de siempre, conectada a los datos persistentes. */
function Desk({ view, board, extra, run, refresh, initialReservationId }) {
  // Al cumplirse las 3 horas de un rato se vuelve a consultar: el servidor decide si ya es estadía completa.
  const nextEnd = Math.min(...(extra.data?.stays ?? []).map(item => item.shortStay?.msLeft || Infinity));
  const reload = useEffectEvent(() => refresh());
  useEffect(() => {
    if (!Number.isFinite(nextEnd)) return undefined;
    const timer = setTimeout(() => reload(), nextEnd + 1000);
    return () => clearTimeout(timer);
  }, [nextEnd]);
  if (!extra.data) {
    return (
      <section className="admin-panel">
        {extra.error
          ? <p className="text-red" role="alert">{extra.error} <button className="admin-btn" onClick={extra.refresh}>Reintentar</button></p>
          : <p role="status">Cargando Recepción…</p>}
      </section>
    );
  }
  const hotel = receptionHotel({
    board,
    catalog: view === 'arrivals' ? extra.data : null,
    records: view === 'departures' ? extra.data : null,
    send: body => run({ path: '/reception', ...body }, ''),
    refresh,
  });
  return <Reception view={view} hotel={hotel} initialReservationId={initialReservationId} />;
}

function Stays(props) {
  return (
    <>
      <ShiftNotice shift={props.board.shift} />
      <Desk {...props} view="departures" />
    </>
  );
}

const roomState = room => !room.active ? 'Fuera de servicio'
  : room.occupied ? 'Ocupada'
    : room.cleanStatus === 'dirty' ? 'Pendiente de aseo' : 'Disponible';

function Amenities({ list }) {
  const text = amenityText(list);
  return text ? <p className="amenities">Servicios: {text}</p> : null;
}

function ExtraPrices({ prices }) {
  return Object.keys(EXTRAS).filter(key => prices?.[key]).map(key => (
    <p className="text-gray" key={key}>{EXTRAS[key]}: {money(prices[key])} {extraUnit(key)}</p>
  ));
}

/** Añade a las habitaciones del tablero los servicios que informa el catálogo. */
const withAmenities = (rooms, catalog) => rooms.map(room => ({
  ...room, amenities: catalog?.rooms.find(entry => entry.id === room.id)?.amenities,
}));

function RoomList({ title, icon = BedDouble, rooms, action, headerAction, empty, showFree = true }) {
  return (
    <section className="admin-panel">
      <SectionHeading icon={icon} title={title}>{headerAction}</SectionHeading>
      {rooms.length === 0 && (empty ?? <EmptyState icon={BedDouble} title="No hay habitaciones en esta lista." />)}
      <FloorList rooms={rooms} stateOf={showFree ? roomState : undefined}>
        {room => (
          <RoomTile key={room.id} number={room.code} type={room.category} state={roomState(room)}>
            <p>Aseo: <strong>{room.cleanStatus === 'dirty' ? 'Sucia' : 'Limpia'}</strong></p>
            <Amenities list={room.amenities} />
            {action?.(room)}
          </RoomTile>
        )}
      </FloorList>
    </section>
  );
}

function Cleaning({ board, open, pending }) {
  const mark = room => {
    const status = room.cleanStatus === 'dirty' ? 'clean' : 'dirty';
    const label = status === 'clean' ? 'Marcar limpia' : 'Marcar sucia';
    return (
      <button type="button" className={`admin-btn ${status === 'clean' ? 'admin-btn-primary' : ''}`} onClick={() => open({
        title: label + ' · Hab. ' + room.code, action: label, success: 'Estado de aseo actualizado.',
        body: () => ({ action: 'room_clean', roomId: room.id, status }),
      })}>{label}</button>
    );
  };
  const dirty = board.rooms.filter(room => room.cleanStatus === 'dirty');
  return (
    <>
      <dl className="metric-grid" aria-label="Resumen de aseo">
        <Metric className="tone-dirty" icon={SprayCan} label="Por limpiar" value={dirty.length} />
        <Metric className="tone-available" icon={CircleCheck} label="Limpias" value={board.rooms.length - dirty.length} />
      </dl>
      <RoomList title={pending ? 'Aseo pendiente' : 'Estado de habitaciones'} icon={pending ? SprayCan : ClipboardList}
        action={mark} rooms={pending ? dirty : board.rooms} showFree={!pending}
        empty={pending ? <EmptyState icon={CircleCheck} title="Todo al día">No hay habitaciones pendientes de aseo.</EmptyState> : undefined} />
    </>
  );
}

/** Publica u oculta la habitación en la web y en el bot. Se guarda al marcar. */
function WebSwitch({ room, visible, mode, onSaved }) {
  const [status, setStatus] = useState({ busy: false, error: '' });
  const save = async event => {
    const next = event.target.checked;
    setStatus({ busy: true, error: '' });
    try {
      await staffRequest('/rooms/' + room.id + '/web', { method: 'PATCH', body: { mode, visible: next } });
      onSaved(room.id, next);
      setStatus({ busy: false, error: '' });
    } catch (error) {
      setStatus({ busy: false, error: error.message });
    }
  };
  return (
    <>
      <label className="check-line">
        <input type="checkbox" checked={visible} disabled={status.busy} onChange={save}
          aria-label={'Publicar la Hab. ' + room.code + ' en la web'} />
        <span>Publicar en la web{!visible && <span className="tag is-bad">Oculta</span>}</span>
      </label>
      {visible && !room.active && <p className="text-gray">No aparece mientras esté fuera de servicio.</p>}
      {status.error && <p className="text-red" role="alert">{status.error}</p>}
    </>
  );
}

function Rooms({ board, user, open, version }) {
  const resource = useStaffResource('/rooms?v=' + version);
  // Lo recién marcado se ve sin volver a cargar la lista.
  const [published, setPublished] = useState({});
  const isVisible = room => published[room.id] ?? room.webVisible;
  const rooms = resource.data?.rooms ?? [];
  // Sin la migración la base no informa el dato y la casilla no se ofrece.
  const hasWeb = user.role === 'admin' && rooms.some(room => typeof room.webVisible === 'boolean');
  // Sin la migración de servicios la base los ignoraría: no se ofrecen hasta que los admita.
  const hasAmenities = Boolean(resource.data?.amenityOptions);
  const fields = [
    { name: 'category', label: 'Categoría', required: true, minLength: 2, maxLength: 60 },
    { name: 'capacity', label: 'Capacidad', min: 1, max: 20, ...number },
    { name: 'nightlyRate', label: 'Tarifa por noche (COP)', min: 1, ...number },
    ...(hasAmenities ? [{ name: 'amenities', label: 'Servicios de la habitación', choices: AMENITIES }] : []),
  ];
  const data = values => ({
    category: values.category, capacity: Number(values.capacity), nightlyRate: Number(values.nightlyRate),
    ...(hasAmenities && { amenities: values.amenities }),
  });
  const edit = room => open({
    title: 'Editar Hab. ' + room.code, action: 'Guardar', success: 'Habitación actualizada.',
    initial: {
      category: room.category, capacity: String(room.capacity), nightlyRate: String(room.nightlyRate), active: room.active ? 'yes' : 'no',
      amenities: room.amenities ?? [],
    },
    fields: [...fields, { name: 'active', label: 'En servicio', options: { yes: 'Sí', no: 'No' } }],
    body: values => ({ path: '/rooms/' + room.id, method: 'PATCH', id: room.id, ...data(values), active: values.active === 'yes' }),
  });
  const currentState = room => {
    if (!room.active) return 'Fuera de servicio';
    const today = board.rooms.find(entry => entry.id === room.id);
    return today ? roomState(today) : null;
  };
  return (
    <>
      <RoomSummary states={board.rooms.map(roomState)} />
      <section className="admin-panel">
        <SectionHeading icon={BedDouble} title="Habitaciones y tarifas">
          {user.role === 'admin' && (
            <button type="button" className="admin-btn admin-btn-primary" disabled={!resource.data && !resource.error} onClick={() => open({
              title: 'Nueva habitación', action: 'Crear habitación', success: 'Habitación creada.',
              fields: [{ name: 'code', label: 'Número o código', required: true, maxLength: 20 }, ...fields],
              body: values => ({ path: '/rooms', code: values.code, ...data(values) }),
            })}><Plus size={18} aria-hidden="true" /> Nueva habitación</button>
          )}
        </SectionHeading>
        {user.role === 'admin' && (
          <p className="mb-3">Desayuno, aire acondicionado, jacuzzi, acompañantes y rato de 3 horas valen lo mismo en todas las habitaciones: se cambian en <Link className="admin-text-link" to="/admin/prices">Precios</Link>.</p>
        )}
        {hasWeb && (
          <p className="mb-3" role="status"><strong>{rooms.filter(room => room.active && isVisible(room)).length} de {rooms.length} habitaciones publicadas en la web.</strong> Las
            ocultas tampoco las ofrece el bot de WhatsApp; Recepción puede seguir usándolas.</p>
        )}
        {resource.error && <p className="text-red" role="alert">{resource.error}</p>}
        {!resource.data && !resource.error && <p role="status">Cargando habitaciones…</p>}
        {resource.data?.rooms.length === 0 && (
          <EmptyState icon={BedDouble} title="Aún no hay habitaciones">Usa «Nueva habitación» para registrar la primera.</EmptyState>
        )}
        <FloorList rooms={rooms} className="staff-grid">
          {room => (
            <li className={`staff-card ${room.active ? '' : 'is-muted'}`} key={room.id}>
              <div className="card-top">
                <h3>Hab. {room.code} · {room.category}</h3>
                {currentState(room) && <RoomStateBadge state={currentState(room)} />}
              </div>
              <p className="card-figure">{money(room.nightlyRate)} <small>por noche</small></p>
              <p>Capacidad: {room.capacity} personas</p>
              <Amenities list={room.amenities} />
              <ExtraPrices prices={offeredExtras(room)} />
              {hasWeb && <WebSwitch room={room} visible={isVisible(room)} mode={board.example ? 'example' : 'real'}
                onSaved={(id, visible) => setPublished(current => ({ ...current, [id]: visible }))} />}
              {user.role === 'admin' && <button type="button" className="admin-btn" onClick={() => edit(room)}>Editar</button>}
            </li>
          )}
        </FloorList>
      </section>
      <RoomList title="Estado actual" icon={ClipboardList} rooms={withAmenities(board.rooms, resource.data)} />
    </>
  );
}

function Inventory({ board, open }) {
  const products = board.items.filter(item => item.kind === 'product');
  const soldOut = products.filter(item => item.active && item.stock <= 0);
  return (
    <>
      <dl className="metric-grid" aria-label="Resumen de inventario">
        <Metric className="tone-available" icon={Package} label="Productos" value={products.length} />
        <Metric className="tone-occupied" icon={ShoppingBag} label="Servicios" value={board.items.length - products.length} />
        <Metric className="tone-off" icon={PackageX} label="Productos agotados" value={soldOut.length} />
      </dl>
      <section className="admin-panel">
        <SectionHeading icon={ShoppingBag} title="Inventario y servicios">
          <button type="button" className="admin-btn admin-btn-primary" onClick={() => open({
            title: 'Nuevo producto o servicio', action: 'Crear', success: 'Registro creado.',
            fields: values => [
              { name: 'name', label: 'Nombre', required: true, minLength: 2, maxLength: 60 },
              { name: 'kind', label: 'Tipo', options: { product: 'Producto con existencias', service: 'Servicio' } },
              { name: 'price', label: 'Precio (COP)', min: 1, ...number },
              ...(values.kind === 'service' ? [] : [{ name: 'stock', label: 'Existencias', min: 0, ...number }]),
            ],
            body: values => ({
              action: 'item_create', name: values.name, kind: values.kind, price: Number(values.price),
              ...(values.kind === 'product' && { stock: Number(values.stock) }),
            }),
          })}><Plus size={18} aria-hidden="true" /> Nuevo producto o servicio</button>
        </SectionHeading>
        {board.items.length === 0 && (
          <EmptyState icon={Package} title="Aún no hay productos ni servicios">Usa «Nuevo producto o servicio» para registrar el primero.</EmptyState>
        )}
        <ul className="staff-grid">
          {board.items.map(item => {
            const empty = item.kind === 'product' && item.stock <= 0;
            return (
              <li className={`staff-card ${!item.active ? 'is-muted' : empty ? 'is-alert' : ''}`} key={item.id}>
                <div className="card-top">
                  <h3>{item.name}</h3>
                  <span className="tag is-info">{item.kind === 'product' ? 'Producto' : 'Servicio'}</span>
                </div>
                <p className="card-figure">{money(item.price)}</p>
                {item.kind === 'product' && <p>Existencias: <strong>{item.stock}</strong></p>}
                {empty && <span className="tag is-bad">Agotado</span>}
                {!item.active && <span className="tag">Inactivo</span>}
                <div className="staff-controls">
                  {item.kind === 'product' && (
                    <button type="button" className="admin-btn" onClick={() => open({
                      title: 'Agregar existencias · ' + item.name, action: 'Agregar', success: 'Existencias actualizadas.',
                      fields: [{ name: 'quantity', label: 'Unidades que ingresan', min: 1, ...number }],
                      body: values => ({ action: 'item_restock', id: item.id, quantity: Number(values.quantity) }),
                    })}>Agregar existencias</button>
                  )}
                  <button type="button" className="admin-btn" onClick={() => open({
                    title: 'Editar ' + item.name, action: 'Guardar', success: 'Registro actualizado.',
                    initial: { price: String(item.price), active: item.active ? 'yes' : 'no' },
                    fields: [{ name: 'price', label: 'Precio (COP)', min: 1, ...number }, { name: 'active', label: 'Disponible', options: { yes: 'Sí', no: 'No' } }],
                    body: values => ({ action: 'item_update', id: item.id, price: Number(values.price), active: values.active === 'yes' }),
                  })}>Editar</button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

function Overview({ board }) {
  const states = board.rooms.map(roomState);
  const ready = states.filter(state => state === 'Disponible').length;
  const owing = board.stays.filter(stay => stay.account.balance > 0);
  const balance = owing.reduce((sum, stay) => sum + stay.account.balance, 0);
  const arrivals = (board.arrivals ?? []).filter(item => item.checkIn <= board.today && item.checkOut > board.today).length;
  const dirty = board.rooms.filter(room => room.cleanStatus === 'dirty').length;
  const leaving = board.stays.filter(stay => stay.checkOut <= board.today);
  const late = leaving.filter(stay => stay.checkOut < board.today).length;
  return (
    <>
      <DashboardHero date={board.today} title="Tablero del hotel"
        detail={`${ready} de ${board.rooms.length} habitaciones listas para ingreso`}
        actions={[
          { to: '/admin/reception', label: 'Registrar llegada', icon: LogIn },
          { to: '/admin/departures', label: 'Ver estadías', icon: Users },
          { to: '/admin/cash', label: 'Ver ingresos del día en Caja', icon: Wallet },
        ]} />
      <RoomSummary states={states}>
        <Metric className="is-feature is-wide" icon={Wallet} label="Saldo pendiente" value={money(balance)}
          note="De huéspedes alojados." />
      </RoomSummary>
      <div className="dash-layout">
        <RoomList title="Habitaciones" rooms={board.rooms}
          headerAction={board.rooms.length > 0 && <Link className="admin-btn" to="/admin/rooms">Gestionar habitaciones</Link>}
          empty={(
            <EmptyState icon={BedDouble} title="Aún no hay habitaciones">
              <Link className="admin-btn admin-btn-primary" to="/admin/rooms">Gestionar habitaciones</Link>
            </EmptyState>
          )} />
        <section className="admin-panel">
          <SectionHeading icon={ListChecks} title="Pendientes" />
          <TodoList items={[
            { to: '/admin/reception', label: 'Llegadas por registrar', count: arrivals, detail: 'Reservas con ingreso para hoy o antes' },
            {
              to: '/admin/departures', label: 'Salidas por registrar', count: leaving.length,
              detail: late ? late + (late === 1 ? ' vencida' : ' vencidas') + ': el huésped sigue registrado' : 'Estadías que terminan hoy',
            },
            { to: '/admin/housekeeping', label: 'Aseo pendiente', count: dirty, detail: 'Habitaciones por limpiar' },
            {
              to: '/admin/cash', label: 'Cuentas por cobrar en Caja', count: owing.length,
              detail: owing.length ? money(balance) + ' de huéspedes alojados' : 'Huéspedes alojados al día',
            },
          ]} />
          {!board.shift && <p className="text-gray text-sm mt-3">No hay turno de caja abierto.</p>}
        </section>
      </div>
    </>
  );
}

const VIEWS = {
  dashboard: Overview,
  arrivals: Arrivals,
  departures: Stays,
  availability: ({ board, extra, refreshButton }) => (
    <>
      <RoomSummary states={board.rooms.map(roomState)} />
      <RoomList title="Habitaciones de hoy" icon={CalendarCheck} rooms={withAmenities(board.rooms, extra.data)} headerAction={refreshButton} />
    </>
  ),
  rooms: Rooms,
  prices: ServicePrices,
  inventory: Inventory,
  housekeeping: props => <Cleaning {...props} pending />,
  housekeepingRooms: Cleaning,
};
