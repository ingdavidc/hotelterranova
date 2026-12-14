-- Hotel Terranova: precios únicos del hotel, rato de 3 horas y acompañantes.
-- Requiere 20261210224500_room_extras.sql. No depende de las migraciones públicas posteriores.
-- * Desayuno, aire, jacuzzi, acompañante y rato tienen un solo precio para todas las habitaciones.
--   rooms.extra_prices queda sin uso; se conserva para poder revertir.
-- * La tarifa de la habitación cubre a una persona. Con precio definido, cada acompañante se cobra por noche
--   en toda cotización nueva. Mientras no haya precio, nada cambia. Lo ya reservado conserva su valor.
-- * Rato: ocupa la noche de hoy y vence a las 3 horas. Pasado ese tiempo la salida cobra la diferencia
--   hasta la tarifa completa.
-- Orden de bloqueos: terranova.admins -> terranova.reservations -> terranova.cash.

create table terranova.service_prices (
  mode text not null check (mode in ('example', 'real')),
  kind text not null check (kind in ('breakfast', 'air_conditioning', 'jacuzzi', 'companion', 'short_stay')),
  price bigint not null check (price between 1 and 1000000000),
  updated_name text,
  updated_at timestamptz not null default now(),
  primary key (mode, kind)
);

-- Punto de partida: el valor que más se repite entre las habitaciones. Administración lo revisa en «Precios».
insert into terranova.service_prices (mode, kind, price)
select r.mode, e.key, mode() within group (order by (e.value #>> '{}')::bigint)
from terranova.rooms r cross join lateral jsonb_each(r.extra_prices) e
group by r.mode, e.key;

create table terranova.short_stays (
  stay_id integer primary key,
  mode text not null check (mode in ('example', 'real')),
  price bigint not null check (price > 0),
  full_rate bigint not null check (full_rate > 0),
  ends_at timestamptz not null,
  -- Salida tardía ya cobrada como estadía completa.
  completed_at timestamptz,
  foreign key (stay_id, mode) references terranova.stays (id, mode)
);

-- Personas que entraron después del ingreso. La ficha original no se modifica.
create table terranova.stay_companions (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  stay_id integer not null,
  person jsonb not null check (jsonb_typeof(person) = 'object'),
  unit_price bigint not null check (unit_price > 0),
  nights integer not null check (nights > 0),
  charge_id integer not null unique references terranova.cash_charges (id) on delete restrict,
  added_by integer not null references terranova.staff (id) on delete restrict,
  added_name text not null,
  added_at timestamptz not null default now(),
  foreign key (stay_id, mode) references terranova.stays (id, mode)
);
alter table terranova.service_prices enable row level security;
alter table terranova.short_stays enable row level security;
alter table terranova.stay_companions enable row level security;
revoke all on table terranova.service_prices, terranova.short_stays, terranova.stay_companions
  from public, anon, authenticated, service_role;
revoke all on sequence terranova.stay_companions_id_seq from public, anon, authenticated, service_role;

do $$
declare v_name text;
begin
  select conname into strict v_name from pg_catalog.pg_constraint
    where conrelid = 'terranova.reservation_extras'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%breakfast%';
  execute format('alter table terranova.reservation_extras drop constraint %I', v_name);
end $$;
alter table terranova.reservation_extras add constraint reservation_extras_kind_check
  check (kind in ('breakfast', 'air_conditioning', 'jacuzzi', 'companion'));

create function terranova.service_price(p_mode text, p_kind text) returns bigint
language sql stable set search_path = '' as $$
  select price from terranova.service_prices where mode = p_mode and kind = p_kind;
$$;

create function terranova.service_prices_json(p_mode text) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(kind, price), '{}'::jsonb) from terranova.service_prices where mode = p_mode;
$$;

-- Lo que una habitación ofrece hoy: precio del hotel y, en aire y jacuzzi, la instalación.
-- Incluye el valor por acompañante; el rato es solo de mostrador y no se publica.
create or replace function terranova.offered_extras(r terranova.rooms) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(p.kind, p.price), '{}'::jsonb)
  from terranova.service_prices p
  where p.mode = r.mode and (p.kind in ('breakfast', 'companion') or p.kind = any (r.amenities));
$$;

-- El acompañante no se elige: entra siempre que haya más de una persona y un precio definido.
create or replace function terranova.quote_extras(p_room terranova.rooms, p_selected jsonb, p_guests integer, p_nights integer)
returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_offered jsonb := terranova.offered_extras(p_room);
  v_kind text;
  v_quantity integer;
  v_lines jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_selected) is distinct from 'array' then
    raise exception 'Los adicionales elegidos no son válidos.' using errcode = 'PT400';
  end if;
  if exists (select 1 from jsonb_array_elements(p_selected) e
      where jsonb_typeof(e) <> 'string' or (e #>> '{}') not in ('breakfast', 'air_conditioning', 'jacuzzi'))
      or jsonb_array_length(p_selected) <> (select count(distinct e) from jsonb_array_elements(p_selected) e) then
    raise exception 'Los adicionales elegidos no son válidos.' using errcode = 'PT400';
  end if;
  foreach v_kind in array array['companion', 'breakfast', 'air_conditioning', 'jacuzzi'] loop
    if v_kind = 'companion' then
      continue when p_guests < 2 or not v_offered ? v_kind;
    else
      continue when not p_selected ? v_kind;
      if not v_offered ? v_kind then
        raise exception 'Un adicional elegido no está disponible en esa habitación.' using errcode = 'PT409';
      end if;
    end if;
    v_quantity := p_nights * case v_kind when 'companion' then p_guests - 1 when 'breakfast' then p_guests else 1 end;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('kind', v_kind,
      'unitPrice', (v_offered ->> v_kind)::bigint, 'quantity', v_quantity,
      'amount', (v_offered ->> v_kind)::bigint * v_quantity));
  end loop;
  return v_lines;
end $$;

-- Cargos del ingreso, antes del cobro. Los acompañantes que superan lo reservado llegan por contexto:
--   terranova.companions: {count, price}, escrito solo por terranova_reception durante su llamada.
create or replace function terranova.stay_charge_extras() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_context jsonb := nullif(current_setting('terranova.companions', true), '')::jsonb;
  v_nights integer;
  v_line record;
  v_pending bigint;
begin
  select greatest(1, check_out - (now() at time zone 'America/Bogota')::date) into v_nights
    from terranova.reservations where id = new.reservation_id;
  for v_line in
    select kind, quantity, amount from terranova.reservation_extras where reservation_id = new.reservation_id
    union all
    select 'companion', (v_context ->> 'count')::integer * v_nights,
      (v_context ->> 'count')::bigint * v_nights * (v_context ->> 'price')::bigint
    where v_context is not null
    order by 1
  loop
    v_pending := v_line.amount;
    while v_pending > 0 loop
      insert into terranova.cash_charges (mode, folio_id, concept, amount, actor_id, actor_name)
      values (new.mode, new.folio_id,
        case v_line.kind when 'breakfast' then 'Desayuno' when 'jacuzzi' then 'Jacuzzi'
            when 'companion' then 'Acompañante' else 'Aire acondicionado' end
          || ' · ' || v_line.quantity || case when v_line.kind = 'breakfast' then ' desayuno(s)' else ' noche(s)' end,
        least(v_pending, 1000000000), new.checked_in_by, new.checked_in_name);
      v_pending := v_pending - least(v_pending, 1000000000);
    end loop;
  end loop;
  return null;
end $$;

-- En la cuenta de un rato los cargos del ingreso dicen «rato de 3 horas» en lugar de noches.
create function terranova.short_stay_concept() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_setting('terranova.short_stay', true) = 'on' then
    new.concept := regexp_replace(new.concept, '([0-9]+) noche\(s\)$',
      case when new.concept like 'Acompañante%' then '\1 persona(s), rato de 3 horas' else 'rato de 3 horas' end);
  end if;
  return new;
end $$;
create trigger cash_charge_short_stay before insert on terranova.cash_charges
  for each row execute function terranova.short_stay_concept();

-- ---------- Precios del hotel ----------
create function public.terranova_prices(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_mode text;
  v_kind text;
begin
  if p_op is null or p_op not in ('list', 'save') or jsonb_typeof(v_data) <> 'object' then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  perform terranova.require_admin(v_actor);
  if p_op = 'save' then
    perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
    perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
  end if;
  select mode into v_mode from terranova.cash_config;
  if p_op = 'save' then
    if v_data ->> 'mode' is distinct from v_mode then
      raise exception 'El modo de operación cambió. Actualiza la página.' using errcode = 'PT409';
    end if;
    if jsonb_typeof(v_data -> 'prices') is distinct from 'object' or exists (
        select 1 from jsonb_object_keys(v_data -> 'prices') k
        where k not in ('breakfast', 'air_conditioning', 'jacuzzi', 'companion', 'short_stay')) then
      raise exception 'Los precios enviados no son válidos.' using errcode = 'PT400';
    end if;
    -- null: el servicio deja de ofrecerse. Una clave ausente no cambia.
    for v_kind in select jsonb_object_keys(v_data -> 'prices') loop
      if v_data -> 'prices' -> v_kind = 'null'::jsonb then
        delete from terranova.service_prices where mode = v_mode and kind = v_kind;
      else
        insert into terranova.service_prices as s (mode, kind, price, updated_name)
        values (v_mode, v_kind, terranova.jmoney(v_data -> 'prices', v_kind, 'El precio'), v_actor.name)
        on conflict (mode, kind) do update set price = excluded.price, updated_name = excluded.updated_name, updated_at = now()
          where s.price <> excluded.price;
      end if;
    end loop;
  end if;
  return jsonb_build_object('example', v_mode = 'example', 'prices', terranova.service_prices_json(v_mode));
end $$;

-- ---------- Reservas y habitaciones ----------
-- Los precios ya no se guardan por habitación: `extraPrices` de una pantalla anterior se ignora.
create or replace function public.terranova_reservations(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_context text := coalesce(current_setting('terranova.extras', true), '');
  v_result jsonb;
begin
  -- Sin `extras` no se toca el contexto: puede venir de la web o de Recepción.
  if p_op = 'confirm' and v_data ? 'extras' then
    perform set_config('terranova.extras', jsonb_build_object(
      'selected', v_data -> 'extras', 'expected', v_data -> 'expectedExtrasTotal',
      'prices', v_data -> 'expectedExtraPrices')::text, true);
  end if;

  v_result := terranova.reservations_amenities(p_op, p_token, p_data);
  perform set_config('terranova.extras', v_context, true);

  if p_op in ('rooms', 'availability') then
    v_result := jsonb_set(v_result, '{rooms}', (
      select coalesce(jsonb_agg(e.room || jsonb_build_object('extraPrices', terranova.offered_extras(r)) order by e.n), '[]'::jsonb)
      from jsonb_array_elements(v_result -> 'rooms') with ordinality as e(room, n)
      join terranova.rooms r on r.id = (e.room ->> 'id')::integer));
    if p_op = 'rooms' then
      v_result := v_result || jsonb_build_object('servicePrices',
        (select terranova.service_prices_json(mode) from terranova.cash_config));
    end if;
  end if;
  return v_result;
end $$;

-- ---------- Recepción ----------
-- El núcleo recibe los datos sin cambios: su huella de reintento sigue siendo la misma.
create or replace function public.terranova_reception(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_direct jsonb := v_data -> 'direct';
  v_context text := coalesce(current_setting('terranova.extras', true), '');
  v_actor terranova.staff;
  v_mode text;
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_request uuid;
  v_hash text;
  v_previous terranova.operation_requests;
  v_short boolean := false;
  v_price bigint;
  v_count integer;
  v_nights integer;
  v_due bigint := 0;
  v_person jsonb;
  v_type text;
  v_stay terranova.stays;
  v_reservation terranova.reservations;
  v_short_stay terranova.short_stays;
  v_result jsonb;
begin
  if p_op is not null and p_op in ('arrival', 'departure', 'companion_add') then
    if jsonb_typeof(v_data) <> 'object' then
      raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
    end if;
    perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
    v_actor := terranova.auth_session(p_token, false);
    if v_actor.role not in ('admin', 'reception') then
      raise exception 'No tienes permiso para esta operación.' using errcode = 'PT403';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
    perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
    select mode into v_mode from terranova.cash_config;
    if v_data ->> 'mode' is distinct from v_mode then
      raise exception 'El modo de operación cambió. Actualiza la página.' using errcode = 'PT409';
    end if;
    v_request := terranova.juuid(v_data, 'requestId');
    select * into v_previous from terranova.operation_requests where request_id = v_request;
  end if;

  if p_op = 'companion_add' then
    v_hash := encode(sha256(convert_to((v_data - 'requestId')::text, 'UTF8')), 'hex');
    if v_previous.request_id is not null then
      if v_previous.actor_id <> v_actor.id or v_previous.mode <> v_mode
         or v_previous.op <> 'reception_companion_add' or v_previous.payload_hash <> v_hash then
        raise exception 'La clave de la operación ya se usó con otros datos.' using errcode = 'PT409';
      end if;
      return v_previous.result;
    end if;
    select * into v_stay from terranova.stays
      where id = terranova.jint(v_data, 'stayId', 'La estadía') and mode = v_mode;
    if not found then
      raise exception 'Estadía no encontrada.' using errcode = 'PT404';
    end if;
    if v_stay.checked_out_at is not null then
      raise exception 'La salida de esta estadía ya se registró.' using errcode = 'PT409';
    end if;
    v_person := v_data -> 'companion';
    v_type := v_person ->> 'idType';
    if jsonb_typeof(v_person) is distinct from 'object' or v_type is null or v_type not in ('CC', 'CE', 'PA', 'TI') then
      raise exception 'Los datos del acompañante no son válidos.' using errcode = 'PT400';
    end if;
    v_person := jsonb_build_object('name', terranova.jtext(v_person, 'name', 'El nombre del acompañante', 2, 80),
      'idType', v_type, 'idNumber', terranova.jtext(v_person, 'idNumber', 'El documento del acompañante', 3, 30));
    select * into v_reservation from terranova.reservations where id = v_stay.reservation_id;
    select 1 + coalesce((select jsonb_array_length(companions) from terranova.stay_records where stay_id = v_stay.id),
        v_reservation.guests - 1) + (select count(*) from terranova.stay_companions where stay_id = v_stay.id) into v_count;
    if v_count >= (select capacity from terranova.rooms where id = v_stay.room_id) then
      raise exception 'La habitación ya tiene el máximo de personas permitido.' using errcode = 'PT409';
    end if;
    v_price := terranova.service_price(v_mode, 'companion');
    if v_price is null then
      raise exception 'Administración debe definir primero el valor del acompañante en «Precios».' using errcode = 'PT409';
    end if;
    if (v_data -> 'expectedPrice') is distinct from to_jsonb(v_price) then
      raise exception 'El valor del acompañante cambió. Actualiza la página.' using errcode = 'PT409';
    end if;
    v_nights := greatest(1, v_reservation.check_out - v_today);
    perform public.terranova_cash('charge_add', p_token, jsonb_build_object(
      'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_stay.folio_id,
      'concept', 'Acompañante ' || left(v_person ->> 'name', 60) || ' · ' || case
        when exists (select 1 from terranova.short_stays where stay_id = v_stay.id) then 'rato de 3 horas'
        else v_nights || ' noche(s)' end,
      'amount', v_price * v_nights));
    -- El cargo recién creado es el último de la cuenta: la caja está bloqueada en esta transacción.
    insert into terranova.stay_companions (mode, stay_id, person, unit_price, nights, charge_id, added_by, added_name)
    select v_mode, v_stay.id, v_person, v_price, v_nights, max(id), v_actor.id, v_actor.name
    from terranova.cash_charges where folio_id = v_stay.folio_id;
    v_result := jsonb_build_object('ok', true, 'id', v_stay.id, 'folioId', v_stay.folio_id);
    insert into terranova.operation_requests (request_id, actor_id, mode, op, payload_hash, result)
    values (v_request, v_actor.id, v_mode, 'reception_companion_add', v_hash, v_result);
    return v_result;
  end if;

  -- Un reintento pasa directo al núcleo, que devuelve lo ya registrado.
  if p_op = 'arrival' and v_previous.request_id is null then
    if jsonb_typeof(v_direct) = 'object' then
      perform set_config('terranova.extras', jsonb_build_object(
        'selected', coalesce(v_direct -> 'extras', '[]'::jsonb), 'expected', coalesce(v_direct -> 'expectedExtrasTotal', '0'::jsonb),
        'prices', coalesce(v_direct -> 'expectedExtraPrices', '{}'::jsonb))::text, true);
      v_short := (v_direct -> 'shortStay') is not distinct from 'true'::jsonb;
      if v_short then
        v_price := terranova.service_price(v_mode, 'short_stay');
        if v_price is null then
          raise exception 'Administración debe definir primero el valor del rato de 3 horas en «Precios».' using errcode = 'PT409';
        end if;
        if (v_direct -> 'agreedTotal') is distinct from to_jsonb(v_price)
            or (v_direct ->> 'checkOut') is distinct from to_char(v_today + 1, 'YYYY-MM-DD') then
          raise exception 'El valor o la fecha del rato cambió. Actualiza la página.' using errcode = 'PT409';
        end if;
        perform set_config('terranova.short_stay', 'on', true);
      end if;
    elsif jsonb_typeof(v_data -> 'companions') = 'array' then
      -- Con reserva: solo se suman las personas que superan las ya cotizadas.
      select jsonb_array_length(v_data -> 'companions') - (guests - 1) into v_count from terranova.reservations
        where id = terranova.jint(v_data, 'reservationId', 'La reserva') and mode = v_mode;
      v_price := terranova.service_price(v_mode, 'companion');
      if v_count > 0 and v_price is not null then
        if (v_data -> 'expectedCompanionPrice') is distinct from to_jsonb(v_price) then
          raise exception 'El valor del acompañante cambió. Actualiza la página.' using errcode = 'PT409';
        end if;
        perform set_config('terranova.companions', jsonb_build_object('count', v_count, 'price', v_price)::text, true);
      end if;
    end if;
  elsif p_op = 'departure' and v_previous.request_id is null then
    select s.* into v_short_stay from terranova.short_stays s join terranova.stays t on t.id = s.stay_id
      where s.stay_id = terranova.jint(v_data, 'stayId', 'La estadía') and s.mode = v_mode
        and s.completed_at is null and t.checked_out_at is null;
    if found and now() > v_short_stay.ends_at then
      v_due := greatest(0, v_short_stay.full_rate - v_short_stay.price);
    end if;
    if coalesce(v_data -> 'expectedOverstay', '0'::jsonb) <> to_jsonb(v_due) then
      raise exception 'El rato superó las 3 horas y se cobra la estadía completa. Revisa el nuevo saldo y confirma otra vez.' using errcode = 'PT409';
    end if;
    if v_due > 0 then
      select * into v_stay from terranova.stays where id = v_short_stay.stay_id;
      perform public.terranova_cash('charge_add', p_token, jsonb_build_object(
        'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_stay.folio_id,
        'concept', 'Estadía completa · superó el rato de 3 horas', 'amount', v_due));
      update terranova.short_stays set completed_at = now() where stay_id = v_short_stay.stay_id;
    end if;
  end if;

  v_result := terranova.reception_core(p_op, p_token, p_data);
  perform set_config('terranova.extras', v_context, true);
  perform set_config('terranova.companions', '', true);
  perform set_config('terranova.short_stay', '', true);

  if v_short then
    insert into terranova.short_stays (stay_id, mode, price, full_rate, ends_at)
    select s.id, s.mode, v_price, r.nightly_rate, s.checked_in_at + interval '3 hours'
    from terranova.stays s join terranova.reservations r on r.id = s.reservation_id
    where s.id = (v_result ->> 'id')::integer;
  end if;

  if p_op = 'records' then
    v_result := jsonb_set(v_result, '{stays}', (
      select coalesce(jsonb_agg(e.item || jsonb_build_object(
          'addedCompanions', (select coalesce(jsonb_agg(c.person order by c.id), '[]'::jsonb)
            from terranova.stay_companions c where c.stay_id = t.id),
          'shortStay', (select jsonb_build_object('price', h.price, 'fullRate', h.full_rate,
              'endsAt', terranova.cash_time(h.ends_at),
              -- El reloj que cuenta es el del servidor, no el del equipo de Recepción.
              'msLeft', greatest(0, ceil(extract(epoch from h.ends_at - now()) * 1000))::bigint,
              'overstayDue', case when now() > h.ends_at then greatest(0, h.full_rate - h.price) else 0 end)
            from terranova.short_stays h where h.stay_id = t.id)) order by e.n), '[]'::jsonb)
      from jsonb_array_elements(v_result -> 'stays') with ordinality as e(item, n)
      join terranova.stays t on t.id = (e.item ->> 'stayId')::integer));
    v_result := v_result || jsonb_build_object('servicePrices',
      (select terranova.service_prices_json(mode) from terranova.cash_config));
  end if;
  return v_result;
end $$;

revoke all on function public.terranova_prices(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_prices(text, text, jsonb) to service_role;
revoke all on function terranova.service_price(text, text), terranova.service_prices_json(text), terranova.short_stay_concept()
  from public, anon, authenticated, service_role;
