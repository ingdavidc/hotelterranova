-- Hotel Terranova: operación integrada (llegada, estadía, consumos, salida, inventario y aseo).
-- Aditiva. Requiere team, cash_folios, cash_refunds y reservations. No siembra ni copia datos.
-- Todo el dinero pasa por public.terranova_cash: una sola caja y una sola cuenta por estadía.
-- Orden de bloqueos: terranova.admins -> terranova.reservations -> terranova.cash.

alter table terranova.rooms
  add column clean_status text not null default 'clean' check (clean_status in ('clean', 'dirty')),
  add column cleaned_name text,
  add column cleaned_at timestamptz;

create table terranova.items (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  name text not null check (char_length(name) between 2 and 60),
  kind text not null check (kind in ('product', 'service')),
  price bigint not null check (price between 1 and 1000000000),
  stock integer check (stock between 0 and 1000000),
  active boolean not null default true,
  unique (id, mode),
  check ((kind = 'product') = (stock is not null))
);
create unique index items_name on terranova.items (mode, lower(name));

-- Vínculo permanente reserva -> cuenta de Caja. La referencia visible nunca identifica la cuenta:
-- puede existir una cuenta manual con el mismo texto.
create table terranova.reservation_accounts (
  reservation_id integer primary key,
  mode text not null check (mode in ('example', 'real')),
  folio_id integer not null unique,
  created_at timestamptz not null default now(),
  unique (reservation_id, folio_id),
  foreign key (reservation_id, mode) references terranova.reservations (id, mode),
  foreign key (folio_id, mode) references terranova.cash_folios (id, mode)
);

create table terranova.stays (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  reservation_id integer not null unique,
  room_id integer not null,
  folio_id integer not null unique,
  checked_in_by integer not null references terranova.staff (id) on delete restrict,
  checked_in_name text not null,
  checked_in_at timestamptz not null default now(),
  checked_out_by integer references terranova.staff (id) on delete restrict,
  checked_out_name text,
  checked_out_at timestamptz,
  unique (id, mode),
  foreign key (reservation_id, mode) references terranova.reservations (id, mode),
  foreign key (room_id, mode) references terranova.rooms (id, mode),
  foreign key (folio_id, mode) references terranova.cash_folios (id, mode),
  foreign key (reservation_id, folio_id) references terranova.reservation_accounts (reservation_id, folio_id)
);
-- Una sola ocupación vigente por habitación.
create unique index stays_one_per_room on terranova.stays (room_id) where checked_out_at is null;

create table terranova.stay_consumptions (
  id integer generated always as identity primary key,
  mode text not null,
  stay_id integer not null,
  item_id integer not null,
  charge_id integer not null unique references terranova.cash_charges (id),
  quantity integer not null check (quantity between 1 and 1000),
  unit_price bigint not null,
  actor_id integer not null references terranova.staff (id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (stay_id, mode) references terranova.stays (id, mode),
  foreign key (item_id, mode) references terranova.items (id, mode)
);

create table terranova.operation_requests (
  request_id uuid primary key,
  actor_id integer not null references terranova.staff (id) on delete restrict,
  mode text not null check (mode in ('example', 'real')),
  op text not null,
  payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
  result jsonb not null,
  created_at timestamptz not null default now()
);

alter table terranova.items enable row level security;
alter table terranova.reservation_accounts enable row level security;
alter table terranova.stays enable row level security;
alter table terranova.stay_consumptions enable row level security;
alter table terranova.operation_requests enable row level security;
revoke all on table terranova.items, terranova.reservation_accounts, terranova.stays, terranova.stay_consumptions,
  terranova.operation_requests from public, anon, authenticated, service_role;
revoke all on all sequences in schema terranova from public, anon, authenticated, service_role;

create function terranova.reservation_account_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'El vínculo entre reserva y cuenta no puede modificarse.' using errcode = 'PT409';
end $$;
create trigger reservation_account_fixed before update or delete on terranova.reservation_accounts
  for each row execute function terranova.reservation_account_guard();

-- No se cancela una reserva con ingreso, ni con dinero o devoluciones sin resolver en su cuenta.
-- Cancelar y mover dinero comparten el bloqueo 'terranova.cash'.
create function terranova.stay_guard_reservation() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from terranova.stays where reservation_id = old.id) then
    raise exception 'La reserva ya registró el ingreso y no puede cancelarse.' using errcode = 'PT409';
  end if;
  if exists (select 1 from terranova.reservation_accounts a where a.reservation_id = old.id
      and (terranova.cash_balance(a.folio_id) <> 0 or exists (
        select 1 from terranova.cash_refunds f where f.folio_id = a.folio_id and f.status = 'pending'))) then
    raise exception 'La cuenta de la reserva tiene saldo o devoluciones pendientes. Resuélvelos en Caja antes de cancelar.' using errcode = 'PT409';
  end if;
  return new;
end $$;
create trigger reservation_with_stay before update on terranova.reservations
  for each row execute function terranova.stay_guard_reservation();

-- La cuenta de una reserva vigente (antes o durante la estadía) no se cierra a mano:
-- se cierra al registrar la salida, o después de cancelar la reserva.
create function terranova.stay_guard_folio() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.settled_at is null and new.settled_at is not null and exists (
      select 1 from terranova.reservation_accounts a
      join terranova.reservations r on r.id = a.reservation_id
      left join terranova.stays s on s.reservation_id = a.reservation_id
      where a.folio_id = old.id and r.status = 'confirmed' and s.checked_out_at is null) then
    raise exception 'Esta cuenta pertenece a una reserva vigente. Se cierra al registrar la salida o después de cancelar la reserva.' using errcode = 'PT409';
  end if;
  return new;
end $$;
create trigger folio_with_stay before update on terranova.cash_folios
  for each row execute function terranova.stay_guard_folio();

create function public.terranova_operations(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_mode text;
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_room terranova.rooms;
  v_reservation terranova.reservations;
  v_stay terranova.stays;
  v_item terranova.items;
  v_request uuid;
  v_previous terranova.operation_requests;
  v_payload_hash text;
  v_result jsonb;
  v_id integer;
  v_folio_id integer;
  v_quantity integer;
  v_amount bigint;
  v_paid bigint;
  v_text text;
  v_kind text;
begin
  if p_op is null or p_op not in ('board', 'account_open', 'check_in', 'consume', 'check_out', 'room_clean',
      'item_create', 'item_update', 'item_restock') then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  if v_actor.role not in ('admin', 'reception', 'housekeeping') then
    raise exception 'No tienes permiso para esta operación.' using errcode = 'PT403';
  end if;

  if p_op = 'board' then
    select mode into v_mode from terranova.cash_config;
    -- Solo campos operativos de habitación: es lo único que recibe Aseo.
    v_result := jsonb_build_object('example', v_mode = 'example', 'today', to_char(v_today, 'YYYY-MM-DD'),
      'rooms', (select coalesce(jsonb_agg(jsonb_build_object(
            'id', r.id, 'code', r.code, 'category', r.category, 'active', r.active, 'cleanStatus', r.clean_status,
            'occupied', exists (select 1 from terranova.stays s where s.room_id = r.id and s.checked_out_at is null))
          order by lower(r.code)), '[]'::jsonb)
        from terranova.rooms r where r.mode = v_mode));
    if v_actor.role = 'housekeeping' then
      return v_result;
    end if;
    return v_result || jsonb_build_object(
      -- Reservas confirmadas sin ingreso: vigentes, o vencidas que aún tienen una cuenta por resolver.
      'arrivals', (select coalesce(jsonb_agg(q.item order by q.check_in, q.id), '[]'::jsonb) from (
        select r.id, r.check_in, terranova.reservation_json(r) || jsonb_build_object('account',
            (select terranova.cash_folio_json(f) from terranova.reservation_accounts a
             join terranova.cash_folios f on f.id = a.folio_id where a.reservation_id = r.id)) as item
        from terranova.reservations r
        where r.mode = v_mode and r.status = 'confirmed'
          and (r.check_out > v_today or exists (select 1 from terranova.reservation_accounts a where a.reservation_id = r.id))
          and not exists (select 1 from terranova.stays s where s.reservation_id = r.id)
        order by r.check_in, r.id limit 200) q),
      'stays', (select coalesce(jsonb_agg(jsonb_build_object(
            'id', s.id, 'roomId', s.room_id, 'roomCode', r.room_code, 'guestName', r.guest_name,
            'checkIn', to_char(r.check_in, 'YYYY-MM-DD'), 'checkOut', to_char(r.check_out, 'YYYY-MM-DD'),
            'checkedInAt', terranova.cash_time(s.checked_in_at),
            'account', terranova.cash_folio_json(f) || terranova.cash_account_totals(f.id))
          order by r.check_out, s.id), '[]'::jsonb)
        from terranova.stays s
        join terranova.reservations r on r.id = s.reservation_id
        join terranova.cash_folios f on f.id = s.folio_id
        where s.mode = v_mode and s.checked_out_at is null),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'kind', i.kind,
            'price', i.price, 'stock', i.stock, 'active', i.active) order by lower(i.name)), '[]'::jsonb)
        from terranova.items i where i.mode = v_mode),
      'shift', (select jsonb_build_object('id', c.id, 'openedName', c.opened_name,
            'canOperate', v_actor.role = 'admin' or c.opened_by = v_actor.id)
        from terranova.cash_shifts c where c.closed_at is null and c.mode = v_mode));
  end if;

  -- Permisos por operación.
  if p_op = 'room_clean' then
    if v_actor.role not in ('admin', 'housekeeping') then
      raise exception 'El aseo lo confirma el personal de aseo o Administración.' using errcode = 'PT403';
    end if;
  elsif p_op like 'item\_%' then
    perform terranova.require_admin(v_actor);
  elsif v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para esta operación.' using errcode = 'PT403';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
  perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
  select mode into v_mode from terranova.cash_config;
  if v_data ->> 'mode' is distinct from v_mode then
    raise exception 'El modo de operación cambió. Actualiza la página.' using errcode = 'PT409';
  end if;
  v_request := terranova.juuid(v_data, 'requestId');
  v_payload_hash := encode(sha256(convert_to((v_data - 'requestId')::text, 'UTF8')), 'hex');
  select * into v_previous from terranova.operation_requests where request_id = v_request;
  if found then
    if v_previous.actor_id <> v_actor.id or v_previous.mode <> v_mode
       or v_previous.op <> p_op or v_previous.payload_hash <> v_payload_hash then
      raise exception 'La clave de la operación ya se usó con otros datos.' using errcode = 'PT409';
    end if;
    return v_previous.result;
  end if;

  if p_op in ('account_open', 'check_in') then
    select * into v_reservation from terranova.reservations
      where id = terranova.jint(v_data, 'reservationId', 'La reserva') and mode = v_mode;
    if not found then
      raise exception 'Reserva no encontrada.' using errcode = 'PT404';
    end if;
    if v_reservation.status <> 'confirmed' then
      raise exception 'La reserva está cancelada.' using errcode = 'PT409';
    end if;
    if exists (select 1 from terranova.stays where reservation_id = v_reservation.id) then
      raise exception 'Esta reserva ya registró el ingreso.' using errcode = 'PT409';
    end if;
    if p_op = 'check_in' then
      if v_today < v_reservation.check_in or v_today >= v_reservation.check_out then
        raise exception 'El ingreso solo se registra entre la fecha de llegada y la víspera de la salida.' using errcode = 'PT409';
      end if;
      select * into v_room from terranova.rooms where id = v_reservation.room_id;
      if not v_room.active then
        raise exception 'La habitación está fuera de servicio.' using errcode = 'PT409';
      end if;
      if exists (select 1 from terranova.stays where room_id = v_room.id and checked_out_at is null) then
        raise exception 'La habitación sigue ocupada.' using errcode = 'PT409';
      end if;
      if v_room.clean_status <> 'clean' then
        raise exception 'La habitación está pendiente de aseo.' using errcode = 'PT409';
      end if;
    end if;
    -- La cuenta de la reserva sale solo del vínculo guardado (por ejemplo, abierta para un anticipo).
    select folio_id into v_folio_id from terranova.reservation_accounts where reservation_id = v_reservation.id;
    if not found then
      -- R-<número> si está libre; si otra cuenta ya usa ese texto, se agrega un sufijo.
      v_text := 'R-' || v_reservation.id;
      v_quantity := 1;
      while exists (select 1 from terranova.cash_folios where mode = v_mode and lower(reference) = lower(v_text)) loop
        v_quantity := v_quantity + 1;
        v_text := 'R-' || v_reservation.id || '-' || v_quantity;
      end loop;
      v_folio_id := (public.terranova_cash('folio_open', p_token, jsonb_build_object(
        'mode', v_mode, 'requestId', gen_random_uuid(), 'reference', v_text,
        'label', left('Hab. ' || v_reservation.room_code || ' · ' || v_reservation.guest_name, 80))) ->> 'id')::integer;
      insert into terranova.reservation_accounts (reservation_id, mode, folio_id)
      values (v_reservation.id, v_mode, v_folio_id);
    end if;
    if p_op = 'check_in' then
      insert into terranova.stays (mode, reservation_id, room_id, folio_id, checked_in_by, checked_in_name)
      values (v_mode, v_reservation.id, v_reservation.room_id, v_folio_id, v_actor.id, v_actor.name)
      returning id into v_id;
      -- Caja admite hasta 1.000.000.000 por cargo: un hospedaje mayor se divide en varias líneas.
      v_amount := v_reservation.total;
      v_quantity := 0;
      while v_amount > 0 loop
        v_quantity := v_quantity + 1;
        perform public.terranova_cash('charge_add', p_token, jsonb_build_object(
          'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_folio_id,
          'concept', 'Hospedaje Hab. ' || v_reservation.room_code || ' · ' || (v_reservation.check_out - v_reservation.check_in) || ' noche(s)'
            || case when v_reservation.total > 1000000000 then ' · parte ' || v_quantity else '' end,
          'amount', least(v_amount, 1000000000)));
        v_amount := v_amount - least(v_amount, 1000000000);
      end loop;
      -- Pago opcional al ingresar: cubre exactamente lo que falta después de los anticipos.
      if jsonb_typeof(v_data -> 'payment') = 'object' then
        perform public.terranova_cash('payment_add', p_token, jsonb_build_object(
          'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_folio_id, 'kind', 'payment',
          'shiftId', v_data -> 'payment' -> 'shiftId', 'lines', v_data -> 'payment' -> 'lines'));
        if terranova.cash_balance(v_folio_id) <> 0 then
          raise exception 'El pago al ingresar debe cubrir todo el saldo. Actualiza la página.' using errcode = 'PT409';
        end if;
      end if;
    else
      v_id := v_reservation.id;
    end if;
    v_result := jsonb_build_object('ok', true, 'id', v_id, 'folioId', v_folio_id);

  elsif p_op in ('consume', 'check_out') then
    select * into v_stay from terranova.stays
      where id = terranova.jint(v_data, 'stayId', 'La estadía') and mode = v_mode;
    if not found then
      raise exception 'Estadía no encontrada.' using errcode = 'PT404';
    end if;
    if v_stay.checked_out_at is not null then
      raise exception 'La salida de esta estadía ya se registró.' using errcode = 'PT409';
    end if;

    if p_op = 'consume' then
      select * into v_item from terranova.items
        where id = terranova.jint(v_data, 'itemId', 'El producto o servicio') and mode = v_mode and active;
      if not found then
        raise exception 'Producto o servicio no disponible.' using errcode = 'PT404';
      end if;
      v_quantity := terranova.jint(v_data, 'quantity', 'La cantidad');
      if v_quantity > 1000 then
        raise exception 'La cantidad máxima es 1000.' using errcode = 'PT400';
      end if;
      if terranova.jmoney(v_data, 'expectedPrice', 'El precio esperado') <> v_item.price then
        raise exception 'El precio cambió. Actualiza la página.' using errcode = 'PT409';
      end if;
      if v_item.kind = 'product' then
        if v_item.stock < v_quantity then
          raise exception 'No hay existencias suficientes.' using errcode = 'PT409';
        end if;
        update terranova.items set stock = stock - v_quantity where id = v_item.id;
      end if;
      v_amount := v_item.price * v_quantity;
      if v_amount > 1000000000 then
        raise exception 'El consumo supera el valor máximo.' using errcode = 'PT400';
      end if;
      perform public.terranova_cash('charge_add', p_token, jsonb_build_object(
        'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_stay.folio_id,
        'concept', v_quantity || ' x ' || v_item.name, 'amount', v_amount));
      -- El cargo recién creado es el último de la cuenta (la caja está bloqueada en esta transacción).
      insert into terranova.stay_consumptions (mode, stay_id, item_id, charge_id, quantity, unit_price, actor_id)
      select v_mode, v_stay.id, v_item.id, max(id), v_quantity, v_item.price, v_actor.id
      from terranova.cash_charges where folio_id = v_stay.folio_id;
    end if;

    -- Cobro opcional en el consumo; obligatorio en la salida cuando queda saldo.
    if jsonb_typeof(v_data -> 'payment') = 'object' then
      perform public.terranova_cash('payment_add', p_token, jsonb_build_object(
        'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_stay.folio_id, 'kind', 'payment',
        'shiftId', v_data -> 'payment' -> 'shiftId', 'lines', v_data -> 'payment' -> 'lines'));
      if p_op = 'consume' then
        select sum((e.line ->> 'amount')::numeric) into v_paid
          from jsonb_array_elements(v_data -> 'payment' -> 'lines') as e(line);
        if v_paid <> v_amount then
          raise exception 'El pago inmediato debe ser igual al valor del consumo.' using errcode = 'PT409';
        end if;
      end if;
    end if;

    if p_op = 'check_out' then
      v_amount := terranova.cash_balance(v_stay.folio_id);
      if v_amount > 0 then
        raise exception 'Falta cobrar el saldo completo de la cuenta antes de la salida.' using errcode = 'PT409';
      elsif v_amount < 0 then
        raise exception 'La cuenta tiene saldo a favor. Gestiona la devolución en Caja antes de la salida.' using errcode = 'PT409';
      end if;
      update terranova.stays set checked_out_at = now(), checked_out_by = v_actor.id, checked_out_name = v_actor.name
        where id = v_stay.id;
      perform public.terranova_cash('folio_settle', p_token, jsonb_build_object(
        'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_stay.folio_id));
      update terranova.rooms set clean_status = 'dirty', cleaned_name = null, cleaned_at = null where id = v_stay.room_id;
      -- Una salida anticipada libera las noches que ya no se usarán.
      delete from terranova.reservation_nights where reservation_id = v_stay.reservation_id and night >= v_today;
    end if;
    v_result := jsonb_build_object('ok', true, 'id', v_stay.id, 'folioId', v_stay.folio_id);

  elsif p_op = 'room_clean' then
    v_id := terranova.jint(v_data, 'roomId', 'La habitación');
    v_text := v_data ->> 'status';
    if v_text is null or v_text not in ('clean', 'dirty') then
      raise exception 'El estado de aseo no es válido.' using errcode = 'PT400';
    end if;
    update terranova.rooms set clean_status = v_text, cleaned_name = v_actor.name, cleaned_at = now()
      where id = v_id and mode = v_mode;
    if not found then
      raise exception 'Habitación no encontrada.' using errcode = 'PT404';
    end if;
    v_result := jsonb_build_object('ok', true, 'id', v_id);

  elsif p_op = 'item_create' then
    v_text := terranova.jtext(v_data, 'name', 'El nombre', 2, 60);
    v_kind := v_data ->> 'kind';
    if v_kind is null or v_kind not in ('product', 'service') then
      raise exception 'Indica si es producto o servicio.' using errcode = 'PT400';
    end if;
    v_amount := terranova.jmoney(v_data, 'price', 'El precio');
    if v_kind = 'product' then
      v_quantity := terranova.jmoney(v_data, 'stock', 'Las existencias', 0);
    end if;
    if exists (select 1 from terranova.items where mode = v_mode and lower(name) = lower(v_text)) then
      raise exception 'Ya existe un producto o servicio con ese nombre.' using errcode = 'PT409';
    end if;
    insert into terranova.items (mode, name, kind, price, stock)
    values (v_mode, v_text, v_kind, v_amount, v_quantity) returning id into v_id;
    v_result := jsonb_build_object('ok', true, 'id', v_id);

  else
    select * into v_item from terranova.items
      where id = terranova.jint(v_data, 'id', 'El producto o servicio') and mode = v_mode;
    if not found then
      raise exception 'Producto o servicio no encontrado.' using errcode = 'PT404';
    end if;
    if p_op = 'item_update' then
      update terranova.items set price = terranova.jmoney(v_data, 'price', 'El precio'),
        active = terranova.jbool(v_data, 'active') where id = v_item.id;
    else
      if v_item.kind <> 'product' then
        raise exception 'Los servicios no manejan existencias.' using errcode = 'PT409';
      end if;
      v_quantity := terranova.jint(v_data, 'quantity', 'La cantidad');
      if v_quantity > 1000000 - v_item.stock then
        raise exception 'Las existencias superan el máximo.' using errcode = 'PT400';
      end if;
      update terranova.items set stock = stock + v_quantity where id = v_item.id;
    end if;
    v_result := jsonb_build_object('ok', true, 'id', v_item.id);
  end if;

  insert into terranova.operation_requests (request_id, actor_id, mode, op, payload_hash, result)
  values (v_request, v_actor.id, v_mode, p_op, v_payload_hash, v_result);
  return v_result;
end $$;

revoke all on function public.terranova_operations(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_operations(text, text, jsonb) to service_role;
revoke all on all functions in schema terranova from public, anon, authenticated, service_role;
