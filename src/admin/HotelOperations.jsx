import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import AdminDialog from './AdminDialog';
import { AMENITIES, amenityText } from './amenities.js';
import { createCashSender, money } from './cashLedger.js';
import Reception from './Reception.jsx';
import { receptionHotel } from './receptionHotel.js';
import { RoomStateBadge, RoomSummary } from './RoomState.jsx';
import { staffRequest } from './staffApi.js';
import { useStaffResource } from './staffResource.js';
import StayRequests from './StayRequests.jsx';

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
  const props = { board, user, open, run, version, extra, refreshButton };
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
        {config.intro && <p className="mb-2">{typeof config.intro === 'function' ? config.intro(values) : config.intro}</p>}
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
    <p className="text-gray mt-2">
      {shift ? 'El turno de caja pertenece a ' + shift.openedName + '. ' : 'No hay turno de caja abierto. '}
      Para cobrar, <Link to="/admin/cash">abre tu turno en Caja</Link>.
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
        <h2>Reservas pendientes de ingreso</h2>
        {board.arrivals.length === 0 && <p className="text-gray mt-2">No hay reservas pendientes. Crea una en «Nueva reserva».</p>}
        <ul className="staff-grid">
          {board.arrivals.map(item => (
            <li className="staff-card" key={item.id}>
              <h3>Hab. {item.roomCode} · {item.guestName}</h3>
              <p>{item.checkIn} a {item.checkOut} · {money(item.total)}</p>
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
  return (
    <section className="admin-panel">
      <h2>Nueva reserva</h2>
      <form className="staff-controls mt-2" onSubmit={event => {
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
        <ul className="staff-grid">
          {resource.data.rooms.length === 0 && <li>No hay habitaciones libres para esas fechas.</li>}
          {resource.data.rooms.map(room => (
            <li className="staff-card" key={room.id}>
              <h3>Hab. {room.code} · {room.category}</h3>
              <p>{money(room.nightlyRate)} por noche · total {money(room.total)}</p>
              <Amenities list={room.amenities} />
              <button type="button" className="admin-btn staff-secondary mt-2" onClick={() => open({
                title: 'Reservar Hab. ' + room.code, action: 'Confirmar reserva', success: 'Reserva confirmada.',
                fields: [{ name: 'guestName', label: 'Nombre del huésped', required: true, minLength: 2, maxLength: 80 }],
                body: values => ({
                  path: '/reservations', roomId: room.id, checkIn: resource.data.checkIn, checkOut: resource.data.checkOut,
                  guests: resource.data.guests, guestName: values.guestName, expectedNightlyRate: room.nightlyRate,
                }),
              })}>Reservar</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** La pantalla de Recepción de siempre, conectada a los datos persistentes. */
function Desk({ view, board, extra, run, initialReservationId }) {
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
  return text ? <p className="text-gray">Servicios: {text}</p> : null;
}

/** Añade a las habitaciones del tablero los servicios que informa el catálogo. */
const withAmenities = (rooms, catalog) => rooms.map(room => ({
  ...room, amenities: catalog?.rooms.find(entry => entry.id === room.id)?.amenities,
}));

function RoomList({ title, rooms, action, headerAction }) {
  return (
    <section className="admin-panel">
      <div className="room-list-heading">
        <h2>{title}</h2>
        {headerAction}
      </div>
      {rooms.length === 0 && <p className="text-gray mt-2">No hay habitaciones en esta lista.</p>}
      <ul className="room-grid">
        {rooms.map(room => (
          <li className="room-tile" key={room.id}>
            <h3>Hab. {room.code}</h3>
            <p>{room.category}</p>
            <RoomStateBadge state={roomState(room)} />
            <p>Aseo: <strong>{room.cleanStatus === 'dirty' ? 'Sucia' : 'Limpia'}</strong></p>
            <Amenities list={room.amenities} />
            {action?.(room)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Cleaning({ board, open, pending }) {
  const mark = room => {
    const status = room.cleanStatus === 'dirty' ? 'clean' : 'dirty';
    const label = status === 'clean' ? 'Marcar limpia' : 'Marcar sucia';
    return (
      <button type="button" className="admin-btn staff-secondary mt-2" onClick={() => open({
        title: label + ' · Hab. ' + room.code, action: label, success: 'Estado de aseo actualizado.',
        body: () => ({ action: 'room_clean', roomId: room.id, status }),
      })}>{label}</button>
    );
  };
  return <RoomList title={pending ? 'Aseo pendiente' : 'Estado de habitaciones'} action={mark}
    rooms={pending ? board.rooms.filter(room => room.cleanStatus === 'dirty') : board.rooms} />;
}

function Rooms({ board, user, open, version }) {
  const resource = useStaffResource('/rooms?v=' + version);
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
  return (
    <>
      <section className="admin-panel">
        <h2>Habitaciones y tarifas</h2>
        {user.role === 'admin' && (
          <button type="button" className="admin-btn admin-btn-primary mt-2" disabled={!resource.data && !resource.error} onClick={() => open({
            title: 'Nueva habitación', action: 'Crear habitación', success: 'Habitación creada.',
            fields: [{ name: 'code', label: 'Número o código', required: true, maxLength: 20 }, ...fields],
            body: values => ({ path: '/rooms', code: values.code, ...data(values) }),
          })}>Nueva habitación</button>
        )}
        {resource.error && <p className="text-red" role="alert">{resource.error}</p>}
        <ul className="staff-grid">
          {resource.data?.rooms.map(room => (
            <li className="staff-card" key={room.id}>
              <h3>Hab. {room.code} · {room.category}</h3>
              <p>{room.capacity} personas · {money(room.nightlyRate)} por noche</p>
              <Amenities list={room.amenities} />
              {!room.active && <p>Fuera de servicio</p>}
              {user.role === 'admin' && <button type="button" className="admin-btn staff-secondary mt-2" onClick={() => edit(room)}>Editar</button>}
            </li>
          ))}
        </ul>
      </section>
      <RoomList title="Estado actual" rooms={withAmenities(board.rooms, resource.data)} />
    </>
  );
}

function Inventory({ board, open }) {
  return (
    <section className="admin-panel">
      <h2>Inventario y servicios</h2>
      <button type="button" className="admin-btn admin-btn-primary mt-2" onClick={() => open({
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
      })}>Nuevo producto o servicio</button>
      <ul className="staff-grid">
        {board.items.map(item => (
          <li className="staff-card" key={item.id}>
            <h3>{item.name}</h3>
            <p>{money(item.price)} · {item.kind === 'product' ? 'Existencias: ' + item.stock : 'Servicio'}{!item.active && ' · Inactivo'}</p>
            <div className="staff-controls mt-2">
              {item.kind === 'product' && (
                <button type="button" className="admin-btn staff-secondary" onClick={() => open({
                  title: 'Agregar existencias · ' + item.name, action: 'Agregar', success: 'Existencias actualizadas.',
                  fields: [{ name: 'quantity', label: 'Unidades que ingresan', min: 1, ...number }],
                  body: values => ({ action: 'item_restock', id: item.id, quantity: Number(values.quantity) }),
                })}>Agregar existencias</button>
              )}
              <button type="button" className="admin-btn staff-secondary" onClick={() => open({
                title: 'Editar ' + item.name, action: 'Guardar', success: 'Registro actualizado.',
                initial: { price: String(item.price), active: item.active ? 'yes' : 'no' },
                fields: [{ name: 'price', label: 'Precio (COP)', min: 1, ...number }, { name: 'active', label: 'Disponible', options: { yes: 'Sí', no: 'No' } }],
                body: values => ({ action: 'item_update', id: item.id, price: Number(values.price), active: values.active === 'yes' }),
              })}>Editar</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Overview({ board }) {
  const count = state => board.rooms.filter(room => roomState(room) === state).length;
  return (
    <>
      <section className="admin-panel">
        <h2>Tablero del hotel · {board.today}</h2>
        <p className="mt-2">Disponibles {count('Disponible')} · Ocupadas {count('Ocupada')} · Pendientes de aseo {count('Pendiente de aseo')}</p>
        <p>Saldo pendiente de huéspedes alojados: {money(board.stays.reduce((sum, stay) => sum + Math.max(0, stay.account.balance), 0))}</p>
        <p className="mt-2"><Link to="/admin/cash">Ver ingresos del día en Caja</Link> · <Link to="/admin/departures">Ver estadías</Link></p>
      </section>
      <RoomList title="Habitaciones" rooms={board.rooms} />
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
      <RoomList title="Habitaciones de hoy" rooms={withAmenities(board.rooms, extra.data)} headerAction={refreshButton} />
    </>
  ),
  rooms: Rooms,
  inventory: Inventory,
  housekeeping: props => <Cleaning {...props} pending />,
  housekeepingRooms: Cleaning,
};
