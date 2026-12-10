-- Hotel Terranova: catálogo de habitaciones, disponibilidad, cotización y reservas (primera fase).
-- Requiere 20261209123000_team.sql y 20261209235500_cash_folios.sql (usa jmoney y cash_time).
-- Acceso exclusivo mediante public.terranova_reservations (solo service_role). No siembra datos.
-- Las fechas son de calendario (Bogotá). La estadía ocupa [llegada, salida): la noche de salida queda libre.

-- ---------- Tablas ----------
create table terranova.rooms (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  code text not null check (char_length(code) between 1 and 20),
  category text not null check (char_length(category) between 2 and 60),
  capacity integer not null check (capacity between 1 and 20),
  nightly_rate bigint not null check (nightly_rate between 1 and 1000000000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, mode)
);
create unique index rooms_code on terranova.rooms (mode, lower(code));

-- Habitación, categoría y tarifa quedan copiadas: cambiar el catálogo no altera lo confirmado.
create table terranova.reservations (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  room_id integer not null references terranova.rooms (id) on delete restrict,
  room_code text not null,
  category text not null,
  guest_name text not null check (char_length(guest_name) between 2 and 80),
  guests integer not null check (guests between 1 and 20),
  check_in date not null,
  check_out date not null,
  nightly_rate bigint not null check (nightly_rate between 1 and 1000000000),
  total bigint not null,
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  created_by integer not null references terranova.staff (id) on delete restrict,
  created_name text not null,
  created_at timestamptz not null default now(),
  cancelled_by integer references terranova.staff (id) on delete restrict,
  cancelled_name text,
  cancelled_at timestamptz,
  cancel_reason text check (char_length(cancel_reason) between 5 and 200),
  check (check_out - check_in between 1 and 90),
  check (total = nightly_rate * (check_out - check_in)),
  check ((status = 'cancelled') = (cancelled_at is not null)),
  check ((status = 'cancelled') = (cancel_reason is not null)),
  unique (id, mode),
  foreign key (room_id, mode) references terranova.rooms (id, mode)
);
create index reservations_dates_idx on terranova.reservations (check_in, id);

-- Garantía contra la doble venta: una habitación admite una sola reserva activa por noche.
create table terranova.reservation_nights (
  room_id integer not null references terranova.rooms (id) on delete restrict,
  night date not null,
  reservation_id integer not null references terranova.reservations (id) on delete restrict,
  primary key (room_id, night)
);
create index reservation_nights_reservation_idx on terranova.reservation_nights (reservation_id);

create table terranova.reservation_requests (
  request_id uuid primary key,
  actor_id integer not null references terranova.staff (id) on delete restrict,
  mode text not null check (mode in ('example', 'real')),
  op text not null,
  payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
  result jsonb not null,
  created_at timestamptz not null default now()
);

alter table terranova.rooms enable row level security;
alter table terranova.reservations enable row level security;
alter table terranova.reservation_nights enable row level security;
alter table terranova.reservation_requests enable row level security;
revoke all on table terranova.rooms, terranova.reservations, terranova.reservation_nights,
  terranova.reservation_requests from public, anon, authenticated, service_role;
revoke all on sequence terranova.rooms_id_seq, terranova.reservations_id_seq from public, anon, authenticated, service_role;

-- ---------- Protecciones ----------
-- El historial no se borra y el único cambio admitido es cancelar una reserva confirmada.
create function terranova.reservation_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Las reservas no pueden eliminarse.' using errcode = 'PT409';
  end if;
  if old.status <> 'confirmed' or new.status <> 'cancelled'
     or (to_jsonb(new) - array['status', 'cancelled_by', 'cancelled_name', 'cancelled_at', 'cancel_reason'])
        <> (to_jsonb(old) - array['status', 'cancelled_by', 'cancelled_name', 'cancelled_at', 'cancel_reason']) then
    raise exception 'Una reserva solo admite la cancelación.' using errcode = 'PT409';
  end if;
  return new;
end $$;
create trigger reservation_history before update or delete on terranova.reservations
  for each row execute function terranova.reservation_guard();

-- Las noches ocupadas cambian en la misma transacción que la reserva.
create function terranova.reservation_sync_nights() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'confirmed' then
    insert into terranova.reservation_nights (room_id, night, reservation_id)
    select new.room_id, new.check_in + n, new.id
    from generate_series(0, new.check_out - new.check_in - 1) as n;
  else
    delete from terranova.reservation_nights where reservation_id = new.id;
  end if;
  return null;
end $$;
create trigger reservation_nights_sync after insert or update on terranova.reservations
  for each row execute function terranova.reservation_sync_nights();

-- ---------- Ayudantes privados ----------
create function terranova.room_json(r terranova.rooms) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'code', r.code, 'category', r.category,
    'capacity', r.capacity, 'nightlyRate', r.nightly_rate, 'active', r.active);
$$;

create function terranova.reservation_json(r terranova.reservations) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'roomId', r.room_id, 'roomCode', r.room_code, 'category', r.category,
    'guestName', r.guest_name, 'guests', r.guests,
    'checkIn', to_char(r.check_in, 'YYYY-MM-DD'), 'checkOut', to_char(r.check_out, 'YYYY-MM-DD'),
    'nights', r.check_out - r.check_in, 'nightlyRate', r.nightly_rate, 'total', r.total, 'currency', 'COP',
    'status', r.status, 'createdName', r.created_name, 'createdAt', terranova.cash_time(r.created_at),
    'cancelledName', r.cancelled_name, 'cancelledAt', terranova.cash_time(r.cancelled_at),
    'cancelReason', r.cancel_reason);
$$;

-- Regla única de fechas y disponibilidad: la usan Recepción y la web pública.
create function terranova.check_stay(p_from date, p_to date) returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_from is null or p_to is null or p_to - p_from not between 1 and 90 then
    raise exception 'Indica llegada y salida, entre 1 y 90 noches.' using errcode = 'PT400';
  end if;
  if p_to <= (now() at time zone 'America/Bogota')::date then
    raise exception 'La salida debe ser posterior a hoy.' using errcode = 'PT400';
  end if;
end $$;

create function terranova.free_rooms(p_mode text, p_from date, p_to date, p_guests integer)
returns setof terranova.rooms
language sql stable set search_path = '' as $$
  select r.* from terranova.rooms r
  where r.mode = p_mode and r.active and r.capacity >= p_guests
    and not exists (select 1 from terranova.reservation_nights n
      where n.room_id = r.id and n.night >= p_from and n.night < p_to);
$$;

-- ---------- RPC único de reservas ----------
create function public.terranova_reservations(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_room terranova.rooms;
  v_reservation terranova.reservations;
  v_request uuid;
  v_previous terranova.reservation_requests;
  v_payload_hash text;
  v_result jsonb;
  v_id integer;
  v_from date;
  v_to date;
  v_guests integer;
  v_capacity integer;
  v_rate bigint;
  v_code text;
  v_category text;
  v_text text;
  v_status text;
  v_mode text;
begin
  if p_op is null or p_op not in ('rooms', 'availability', 'reservations',
      'room_create', 'room_update', 'confirm', 'cancel') then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;

  -- Mismo orden de bloqueos en todas las operaciones: permisos del personal y luego reservas.
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  if v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para gestionar reservas.' using errcode = 'PT403';
  end if;
  if p_op in ('room_create', 'room_update') then
    perform terranova.require_admin(v_actor);
  end if;

  -- El modo operativo es el de Caja: cada consulta y cambio ve solo los registros de ese modo.
  select mode into v_mode from terranova.cash_config;

  -- ===== Consultas =====
  if p_op = 'rooms' then
    return jsonb_build_object('currency', 'COP', 'example', v_mode = 'example',
      'rooms', (select coalesce(jsonb_agg(terranova.room_json(r) order by lower(r.code)), '[]'::jsonb)
        from terranova.rooms r where r.mode = v_mode));

  elsif p_op = 'availability' then
    v_from := terranova.jdate(v_data, 'checkIn');
    v_to := terranova.jdate(v_data, 'checkOut');
    v_guests := terranova.jint(v_data, 'guests', 'El número de huéspedes');
    perform terranova.check_stay(v_from, v_to);
    return jsonb_build_object('checkIn', to_char(v_from, 'YYYY-MM-DD'), 'checkOut', to_char(v_to, 'YYYY-MM-DD'),
      'nights', v_to - v_from, 'guests', v_guests, 'currency', 'COP',
      'rooms', (select coalesce(jsonb_agg(
            jsonb_build_object('id', r.id, 'code', r.code, 'category', r.category,
              'capacity', r.capacity, 'nightlyRate', r.nightly_rate, 'active', r.active,
              'total', r.nightly_rate * (v_to - v_from))
            order by r.nightly_rate, lower(r.code)), '[]'::jsonb)
        from terranova.free_rooms(v_mode, v_from, v_to, v_guests) r));

  elsif p_op = 'reservations' then
    v_from := terranova.jdate(v_data, 'from');
    v_to := terranova.jdate(v_data, 'to');
    if v_from is null or v_to is null or v_to - v_from not between 0 and 366 then
      raise exception 'Indica un rango de fechas de máximo 366 días.' using errcode = 'PT400';
    end if;
    v_status := v_data ->> 'status';
    if v_status is not null and v_status not in ('confirmed', 'cancelled') then
      raise exception 'El estado no es válido.' using errcode = 'PT400';
    end if;
    -- Estadías con alguna noche entre from y to (ambos incluidos). Una fila extra delata el recorte.
    select coalesce(jsonb_agg(terranova.reservation_json(r) order by r.check_in, r.id), '[]'::jsonb)
      into v_result
    from terranova.reservations r where r.id in (
      select id from terranova.reservations
      where mode = v_mode and check_in <= v_to and check_out > v_from and (v_status is null or status = v_status)
      order by check_in, id limit 201);
    return jsonb_build_object(
      'reservations', case when jsonb_array_length(v_result) > 200 then v_result - 200 else v_result end,
      'truncated', jsonb_array_length(v_result) > 200);
  end if;

  -- ===== Mutaciones: serializadas e idempotentes =====
  perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
  perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
  select mode into v_mode from terranova.cash_config;
  if v_data ->> 'mode' is distinct from v_mode then
    raise exception 'El modo de operación cambió. Actualiza la página.' using errcode = 'PT409';
  end if;
  v_request := terranova.juuid(v_data, 'requestId');
  v_payload_hash := encode(sha256(convert_to((v_data - 'requestId')::text, 'UTF8')), 'hex');
  select * into v_previous from terranova.reservation_requests where request_id = v_request;
  if found then
    if v_previous.actor_id <> v_actor.id or v_previous.mode <> v_mode
       or v_previous.op <> p_op or v_previous.payload_hash <> v_payload_hash then
      raise exception 'La clave de la operación ya se usó con otros datos.' using errcode = 'PT409';
    end if;
    return v_previous.result;
  end if;

  if p_op in ('room_create', 'room_update') then
    v_category := terranova.jtext(v_data, 'category', 'La categoría', 2, 60);
    v_capacity := terranova.jint(v_data, 'capacity', 'La capacidad');
    if v_capacity > 20 then
      raise exception 'La capacidad máxima es 20.' using errcode = 'PT400';
    end if;
    v_rate := terranova.jmoney(v_data, 'nightlyRate', 'La tarifa por noche');

    if p_op = 'room_create' then
      v_code := terranova.jtext(v_data, 'code', 'El código de la habitación', 1, 20);
      if exists (select 1 from terranova.rooms where mode = v_mode and lower(code) = lower(v_code)) then
        raise exception 'Ya existe una habitación con ese código.' using errcode = 'PT409';
      end if;
      insert into terranova.rooms (mode, code, category, capacity, nightly_rate)
      values (v_mode, v_code, v_category, v_capacity, v_rate) returning id into v_id;
    else
      v_id := terranova.jint(v_data, 'id', 'La habitación');
      update terranova.rooms
        set category = v_category, capacity = v_capacity, nightly_rate = v_rate,
            active = terranova.jbool(v_data, 'active'), updated_at = now()
        where id = v_id and mode = v_mode;
      if not found then
        raise exception 'Habitación no encontrada.' using errcode = 'PT404';
      end if;
    end if;
    v_result := jsonb_build_object('ok', true, 'id', v_id);

  elsif p_op = 'confirm' then
    v_id := terranova.jint(v_data, 'roomId', 'La habitación');
    v_from := terranova.jdate(v_data, 'checkIn');
    v_to := terranova.jdate(v_data, 'checkOut');
    v_guests := terranova.jint(v_data, 'guests', 'El número de huéspedes');
    v_text := terranova.jtext(v_data, 'guestName', 'El nombre del huésped', 2, 80);
    v_rate := terranova.jmoney(v_data, 'expectedNightlyRate', 'La tarifa esperada');
    if v_from is null or v_to is null or v_to - v_from not between 1 and 90 then
      raise exception 'Indica llegada y salida, entre 1 y 90 noches.' using errcode = 'PT400';
    end if;
    if v_to <= (now() at time zone 'America/Bogota')::date then
      raise exception 'La salida debe ser posterior a hoy.' using errcode = 'PT400';
    end if;
    select * into v_room from terranova.rooms where id = v_id and mode = v_mode;
    if not found then
      raise exception 'Habitación no encontrada.' using errcode = 'PT404';
    end if;
    if not v_room.active then
      raise exception 'La habitación no está disponible.' using errcode = 'PT409';
    end if;
    if v_guests > v_room.capacity then
      raise exception 'Los huéspedes superan la capacidad de la habitación.' using errcode = 'PT409';
    end if;
    if v_rate <> v_room.nightly_rate then
      raise exception 'La tarifa cambió. Consulta de nuevo la cotización.' using errcode = 'PT409';
    end if;
    begin
      insert into terranova.reservations (mode, room_id, room_code, category, guest_name, guests,
        check_in, check_out, nightly_rate, total, created_by, created_name)
      values (v_mode, v_room.id, v_room.code, v_room.category, v_text, v_guests,
        v_from, v_to, v_room.nightly_rate, v_room.nightly_rate * (v_to - v_from), v_actor.id, v_actor.name)
      returning * into v_reservation;
    exception when unique_violation then
      raise exception 'La habitación ya está reservada en esas fechas.' using errcode = 'PT409';
    end;
    v_result := jsonb_build_object('ok', true, 'id', v_reservation.id,
      'nightlyRate', v_reservation.nightly_rate, 'total', v_reservation.total);

  else
    v_id := terranova.jint(v_data, 'id', 'La reserva');
    v_text := terranova.jtext(v_data, 'reason', 'El motivo de cancelación', 5, 200);
    select * into v_reservation from terranova.reservations where id = v_id and mode = v_mode for update;
    if not found then
      raise exception 'Reserva no encontrada.' using errcode = 'PT404';
    end if;
    if v_reservation.status <> 'confirmed' then
      raise exception 'La reserva ya está cancelada.' using errcode = 'PT409';
    end if;
    update terranova.reservations
      set status = 'cancelled', cancelled_by = v_actor.id, cancelled_name = v_actor.name,
          cancelled_at = now(), cancel_reason = v_text
      where id = v_id;
    v_result := jsonb_build_object('ok', true, 'id', v_id);
  end if;

  insert into terranova.reservation_requests (request_id, actor_id, mode, op, payload_hash, result)
  values (v_request, v_actor.id, v_mode, p_op, v_payload_hash, v_result);
  return v_result;
end $$;

revoke all on function public.terranova_reservations(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_reservations(text, text, jsonb) to service_role;
revoke all on function terranova.reservation_guard(), terranova.reservation_sync_nights(),
  terranova.room_json(terranova.rooms), terranova.reservation_json(terranova.reservations),
  terranova.check_stay(date, date), terranova.free_rooms(text, date, date, integer)
  from public, anon, authenticated, service_role;
