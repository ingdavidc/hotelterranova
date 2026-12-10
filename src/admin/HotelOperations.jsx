import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import AdminDialog from './AdminDialog';
import { METHODS, createCashSender, money } from './cashLedger.js';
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
  const refresh = () => { resource.refresh(); setVersion(value => value + 1); };
  const run = async (body, message) => {
    await send({ path: '/operations', ...body, mode }, user.id);
    setDialog(null);
    setNotice(message);
    refresh();
  };
  const open = config => { setNotice(''); setDialog(config); };
  const props = { board, user, open, run, version };
  const View = VIEWS[view];

  return (
    <>
      {board.example && <p className="admin-panel" role="note"><strong>MODO EJEMPLO.</strong> Estos registros son de prueba y no se mezclan con los reales.</p>}
      <div className="staff-controls">
        <p className="text-green" role="status">{notice}</p>
        <button type="button" className="admin-btn staff-secondary" onClick={refresh} disabled={resource.loading}>Actualizar</button>
      </div>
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
  const valueOf = field => values[field.name] ?? (field.options ? Object.keys(field.options)[0] ?? '' : '');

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
        {fields.map(({ name, label, options, ...input }) => (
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
        ))}
        {status.error && <p className="text-red mb-2" role="alert">{status.error}</p>}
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

const methodFields = (values, methods = METHODS) => [
  { name: 'method', label: 'Medio de pago', options: methods },
  ...(values.method && values.method !== 'cash'
    ? [{ name: 'reference', label: 'Número de comprobante (nunca el de la tarjeta)', required: true, minLength: 3, maxLength: 60 }]
    : []),
];
const payment = (shift, values, amount) => ({
  shiftId: shift.id,
  lines: [{ method: values.method, amount, reference: values.method === 'cash' ? '' : values.reference }],
});

function ShiftNotice({ shift }) {
  if (shift?.canOperate) return null;
  return (
    <p className="text-gray mt-2">
      {shift ? 'El turno de caja pertenece a ' + shift.openedName + '. ' : 'No hay turno de caja abierto. '}
      Para cobrar, <Link to="/admin/cash">abre tu turno en Caja</Link>.
    </p>
  );
}

function Arrivals({ board, open, version }) {
  const checkIn = reservation => {
    // Lo que falta tras sumar el hospedaje a la cuenta (los anticipos dejan saldo negativo).
    const due = reservation.total + (reservation.account?.balance ?? 0);
    // Un solo pago admite hasta 1.000.000.000; valores mayores se abonan en Caja.
    const canPay = Boolean(board.shift?.canOperate) && due > 0 && due <= 1000000000;
    const paysNow = values => canPay && values.when === 'now';
    open({
      title: 'Registrar ingreso · Hab. ' + reservation.roomCode, action: 'Registrar ingreso',
      success: 'Ingreso registrado. El hospedaje quedó cargado en la cuenta de la reserva.',
      intro: 'Hospedaje ' + money(reservation.total) + '. Por cobrar después de anticipos: ' + money(Math.max(0, due)) + '.'
        + (due > 0 && !canPay ? ' El cobro se registra después en Caja, desde la cuenta de la estadía.' : ''),
      fields: values => canPay ? [
        { name: 'when', label: 'Cobro', options: { later: 'Queda pendiente en la cuenta', now: 'Se paga ahora' } },
        ...(paysNow(values) ? methodFields(values) : []),
      ] : [],
      body: values => ({
        action: 'check_in', reservationId: reservation.id,
        ...(paysNow(values) && { payment: payment(board.shift, { method: 'cash', ...values }, due) }),
      }),
    });
  };
  return (
    <>
      <StayRequests key={'requests-' + version} open={open} version={version} />
      <section className="admin-panel">
        <h2>Llegadas y reservas pendientes de ingreso</h2>
        <ShiftNotice shift={board.shift} />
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
      <NewReservation key={version} board={board} open={open} />
    </>
  );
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

function Stays({ board, open }) {
  const items = board.items.filter(item => item.active && (item.kind === 'service' || item.stock > 0));
  const canPay = Boolean(board.shift?.canOperate);
  const consume = stay => open({
    title: 'Agregar consumo · Hab. ' + stay.roomCode, action: 'Guardar consumo', success: 'Consumo guardado en la cuenta.',
    initial: { itemId: String(items[0].id), quantity: '1' },
    fields: values => [
      {
        name: 'itemId', label: 'Producto o servicio',
        options: Object.fromEntries(items.map(item => [item.id, item.name + ' · ' + money(item.price) + (item.kind === 'product' ? ' · quedan ' + item.stock : '')])),
      },
      { name: 'quantity', label: 'Cantidad', min: 1, max: 1000, ...number },
      { name: 'when', label: 'Cobro', options: { later: 'Queda pendiente en la cuenta', ...(canPay && { now: 'Se paga ahora' }) } },
      ...(values.when === 'now' ? methodFields(values) : []),
    ],
    intro: values => {
      const item = items.find(entry => String(entry.id) === values.itemId);
      return 'Valor del consumo: ' + money(item.price * (Number(values.quantity) || 0));
    },
    body: values => {
      const item = items.find(entry => String(entry.id) === values.itemId);
      const quantity = Number(values.quantity);
      return {
        action: 'consume', stayId: stay.id, itemId: item.id, quantity, expectedPrice: item.price,
        ...(values.when === 'now' && { payment: payment(board.shift, { method: 'cash', ...values }, item.price * quantity) }),
      };
    },
  });
  const checkOut = stay => {
    const { balance } = stay.account;
    open({
      title: 'Registrar salida · Hab. ' + stay.roomCode,
      action: balance > 0 ? 'Cobrar y registrar salida' : 'Registrar salida',
      success: 'Salida registrada. La habitación quedó pendiente de aseo.',
      intro: balance > 0 ? 'Saldo por cobrar: ' + money(balance) + '. Registra solo dinero ya recibido.' : 'La cuenta está al día.',
      fields: values => balance > 0 ? methodFields(values) : [],
      body: values => ({
        action: 'check_out', stayId: stay.id,
        ...(balance > 0 && { payment: payment(board.shift, { method: 'cash', ...values }, balance) }),
      }),
    });
  };
  return (
    <section className="admin-panel">
      <h2>Estadías y salidas</h2>
      <ShiftNotice shift={board.shift} />
      {board.stays.length === 0 && <p className="text-gray mt-2">No hay huéspedes alojados.</p>}
      <ul className="staff-grid">
        {board.stays.map(stay => (
          <li className="staff-card" key={stay.id}>
            <h3>Hab. {stay.roomCode} · {stay.guestName}</h3>
            <p>Salida prevista {stay.checkOut}</p>
            <p>Cargos {money(stay.account.charged)} · Pagado {money(stay.account.paid)}</p>
            <p><strong>Saldo {money(stay.account.balance)}</strong></p>
            <p><Link to={accountLink(stay.account.id)}>Ver cuenta {stay.account.reference} en Caja</Link></p>
            <div className="staff-controls mt-2">
              <button type="button" className="admin-btn staff-secondary" disabled={!items.length} onClick={() => consume(stay)}>Agregar consumo</button>
              <button type="button" className="admin-btn admin-btn-primary"
                disabled={stay.account.balance < 0 || (stay.account.balance > 0 && !canPay)}
                onClick={() => checkOut(stay)}>Registrar salida</button>
            </div>
            {stay.account.balance < 0 && <p className="text-gray mt-2">Hay saldo a favor: gestiona la devolución en Caja.</p>}
          </li>
        ))}
      </ul>
      {!items.length && <p className="text-gray mt-2">Para agregar consumos, Administración debe registrar productos en Inventario.</p>}
    </section>
  );
}

const roomState = room => !room.active ? 'Fuera de servicio'
  : room.occupied ? 'Ocupada'
    : room.cleanStatus === 'dirty' ? 'Pendiente de aseo' : 'Disponible';

function RoomList({ title, rooms, action }) {
  return (
    <section className="admin-panel">
      <h2>{title}</h2>
      {rooms.length === 0 && <p className="text-gray mt-2">No hay habitaciones en esta lista.</p>}
      <ul className="staff-grid">
        {rooms.map(room => (
          <li className="staff-card" key={room.id}>
            <h3>Hab. {room.code}</h3>
            <p>{room.category}</p>
            <p><strong>{roomState(room)}</strong> · Aseo: {room.cleanStatus === 'dirty' ? 'Sucia' : 'Limpia'}</p>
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
  const fields = [
    { name: 'category', label: 'Categoría', required: true, minLength: 2, maxLength: 60 },
    { name: 'capacity', label: 'Capacidad', min: 1, max: 20, ...number },
    { name: 'nightlyRate', label: 'Tarifa por noche (COP)', min: 1, ...number },
  ];
  const data = values => ({ category: values.category, capacity: Number(values.capacity), nightlyRate: Number(values.nightlyRate) });
  const edit = room => open({
    title: 'Editar Hab. ' + room.code, action: 'Guardar', success: 'Habitación actualizada.',
    initial: { category: room.category, capacity: String(room.capacity), nightlyRate: String(room.nightlyRate), active: room.active ? 'yes' : 'no' },
    fields: [...fields, { name: 'active', label: 'En servicio', options: { yes: 'Sí', no: 'No' } }],
    body: values => ({ path: '/rooms/' + room.id, method: 'PATCH', id: room.id, ...data(values), active: values.active === 'yes' }),
  });
  return (
    <>
      <section className="admin-panel">
        <h2>Habitaciones y tarifas</h2>
        {user.role === 'admin' && (
          <button type="button" className="admin-btn admin-btn-primary mt-2" onClick={() => open({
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
              {!room.active && <p>Fuera de servicio</p>}
              {user.role === 'admin' && <button type="button" className="admin-btn staff-secondary mt-2" onClick={() => edit(room)}>Editar</button>}
            </li>
          ))}
        </ul>
      </section>
      <RoomList title="Estado actual" rooms={board.rooms} />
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
  availability: ({ board }) => <RoomList title="Disponibilidad de hoy" rooms={board.rooms} />,
  rooms: Rooms,
  inventory: Inventory,
  housekeeping: props => <Cleaning {...props} pending />,
  housekeepingRooms: Cleaning,
};
