-- Hotel Terranova: adicionales pagados opcionales (desayuno, aire acondicionado, jacuzzi).
-- Requiere 20261210194000_public_room_amenities.sql. Aditiva y sin datos: ninguna habitación recibe precios
-- y las reservas anteriores quedan sin adicionales. El ventilador no se cobra.
-- El hospedaje (nightly_rate, total, agreed_total) conserva su significado; los adicionales van aparte
-- y pasan a la cuenta como cargos propios al registrar el ingreso.
-- Los RPC públicos conservan su firma y envuelven a los anteriores, que pasan a ser privados.

-- Precio por unidad: desayuno por huésped y noche; aire y jacuzzi por noche. Sin clave = no se ofrece.
alter table terranova.rooms add column extra_prices jsonb not null default '{}'
  check (jsonb_typeof(extra_prices) = 'object');

-- Cotización confirmada de cada reserva. No cambia aunque cambie el catálogo.
create table terranova.reservation_extras (
  reservation_id integer not null references terranova.reservations (id) on delete restrict,
  kind text not null check (kind in ('breakfast', 'air_conditioning', 'jacuzzi')),
  unit_price bigint not null check (unit_price between 1 and 1000000000),
  quantity integer not null check (quantity between 1 and 1800),
  amount bigint not null check (amount = unit_price * quantity),
  primary key (reservation_id, kind)
);
alter table terranova.reservation_extras enable row level security;
revoke all on table terranova.reservation_extras from public, anon, authenticated, service_role;

-- Foto de lo cotizado en la web. null: solicitud sin cotización (incluye las anteriores).
alter table terranova.stay_requests add column quote jsonb;

-- Precios enviados por Administración. Un valor null deja el adicional sin ofrecer.
create function terranova.jextra_prices(p_data jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v jsonb := p_data -> 'extraPrices';
  v_item record;
  v_result jsonb := '{}'::jsonb;
begin
  if jsonb_typeof(v) is distinct from 'object' then
    raise exception 'Los precios de los adicionales no son válidos.' using errcode = 'PT400';
  end if;
  for v_item in select key, value from jsonb_each(v) loop
    if v_item.key not in ('breakfast', 'air_conditioning', 'jacuzzi') then
      raise exception 'Los precios de los adicionales no son válidos.' using errcode = 'PT400';
    end if;
    continue when v_item.value = 'null'::jsonb;
    v_result := v_result || jsonb_build_object(v_item.key,
      terranova.jmoney(v, v_item.key, 'El valor del adicional'));
  end loop;
  return v_result;
end $$;

-- Adicionales que una habitación ofrece hoy: con precio y, salvo el desayuno, con la instalación.
create function terranova.offered_extras(r terranova.rooms) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from jsonb_each(r.extra_prices) e
  where e.key = 'breakfast' or e.key = any (r.amenities);
$$;

-- Cotizador único: el importe siempre sale del servidor.
create function terranova.quote_extras(p_room terranova.rooms, p_selected jsonb, p_guests integer, p_nights integer)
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
  foreach v_kind in array array['breakfast', 'air_conditioning', 'jacuzzi'] loop
    continue when not p_selected ? v_kind;
    if not v_offered ? v_kind then
      raise exception 'Un adicional elegido no está disponible en esa habitación.' using errcode = 'PT409';
    end if;
    v_quantity := case when v_kind = 'breakfast' then p_guests * p_nights else p_nights end;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('kind', v_kind,
      'unitPrice', (v_offered ->> v_kind)::bigint, 'quantity', v_quantity,
      'amount', (v_offered ->> v_kind)::bigint * v_quantity));
  end loop;
  return v_lines;
end $$;

create function terranova.extras_total(p_lines jsonb) returns bigint
language sql immutable set search_path = '' as $$
  select coalesce(sum((e ->> 'amount')::bigint), 0)::bigint from jsonb_array_elements(p_lines) e;
$$;

create function terranova.extra_unit_prices(p_lines jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(e ->> 'kind', e -> 'unitPrice'), '{}'::jsonb)
  from jsonb_array_elements(p_lines) e;
$$;

-- Guarda los adicionales junto con la reserva, sea cual sea la ruta que la crea. El contexto
-- terranova.extras solo lo escriben los RPC de abajo, durante su propia llamada:
--   personal: {selected, expected, prices}             -> se comprueba el desglose vigente.
--   web:      {"quote": {...}}                        -> se respeta lo cotizado al huésped.
create function terranova.reservation_add_extras() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_context jsonb := nullif(current_setting('terranova.extras', true), '')::jsonb;
  v_room terranova.rooms;
  v_lines jsonb;
begin
  if v_context is null then
    return null;
  end if;
  if v_context ? 'quote' then
    if new.nightly_rate > (v_context -> 'quote' ->> 'nightlyRate')::bigint then
      raise exception 'Esta habitación cuesta más de lo cotizado al huésped. Elige otra o rechaza la solicitud.' using errcode = 'PT409';
    end if;
    v_lines := v_context -> 'quote' -> 'lines';
  else
    select * into v_room from terranova.rooms where id = new.room_id;
    v_lines := terranova.quote_extras(v_room, v_context -> 'selected', new.guests, new.check_out - new.check_in);
    if (v_context -> 'expected') is distinct from to_jsonb(terranova.extras_total(v_lines))
        or (v_context -> 'prices') is distinct from terranova.extra_unit_prices(v_lines) then
      raise exception 'El valor de los adicionales cambió. Consulta de nuevo la cotización.' using errcode = 'PT409';
    end if;
  end if;
  insert into terranova.reservation_extras (reservation_id, kind, unit_price, quantity, amount)
  select new.id, e ->> 'kind', (e ->> 'unitPrice')::bigint, (e ->> 'quantity')::integer, (e ->> 'amount')::bigint
  from jsonb_array_elements(v_lines) e;
  return null;
end $$;
create trigger reservation_extras_add after insert on terranova.reservations
  for each row execute function terranova.reservation_add_extras();

-- Al ingresar, cada adicional pasa una sola vez a la cuenta (una estadía por reserva), antes del cobro.
-- Caja admite hasta 1.000.000.000 por cargo: un valor mayor se divide.
create function terranova.stay_charge_extras() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_extra terranova.reservation_extras;
  v_pending bigint;
begin
  for v_extra in select * from terranova.reservation_extras where reservation_id = new.reservation_id order by kind loop
    v_pending := v_extra.amount;
    while v_pending > 0 loop
      insert into terranova.cash_charges (mode, folio_id, concept, amount, actor_id, actor_name)
      values (new.mode, new.folio_id,
        case v_extra.kind when 'breakfast' then 'Desayuno' when 'jacuzzi' then 'Jacuzzi' else 'Aire acondicionado' end
          || ' · ' || v_extra.quantity || case when v_extra.kind = 'breakfast' then ' desayuno(s)' else ' noche(s)' end,
        least(v_pending, 1000000000), new.checked_in_by, new.checked_in_name);
      v_pending := v_pending - least(v_pending, 1000000000);
    end loop;
  end loop;
  return null;
end $$;
create trigger stay_extras_charge after insert on terranova.stays
  for each row execute function terranova.stay_charge_extras();

-- Las reservas con adicionales los informan; las demás conservan su respuesta.
create or replace function terranova.reservation_json(r terranova.reservations) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'roomId', r.room_id, 'roomCode', r.room_code, 'category', r.category,
    'guestName', r.guest_name, 'guests', r.guests,
    'checkIn', to_char(r.check_in, 'YYYY-MM-DD'), 'checkOut', to_char(r.check_out, 'YYYY-MM-DD'),
    'nights', r.check_out - r.check_in, 'nightlyRate', r.nightly_rate, 'total', r.total, 'currency', 'COP',
    'status', r.status, 'createdName', r.created_name, 'createdAt', terranova.cash_time(r.created_at),
    'cancelledName', r.cancelled_name, 'cancelledAt', terranova.cash_time(r.cancelled_at),
    'cancelReason', r.cancel_reason)
  || coalesce((select jsonb_build_object(
        'extras', jsonb_agg(jsonb_build_object('kind', x.kind, 'unitPrice', x.unit_price,
          'quantity', x.quantity, 'amount', x.amount) order by x.kind),
        'extrasTotal', sum(x.amount))
      from terranova.reservation_extras x where x.reservation_id = r.id having count(*) > 0), '{}'::jsonb);
$$;

-- ---------- Reservas y habitaciones ----------
alter function public.terranova_reservations(text, text, jsonb) set schema terranova;
alter function terranova.terranova_reservations(text, text, jsonb) rename to reservations_amenities;

create function public.terranova_reservations(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_prices jsonb;
  v_replay boolean := false;
  v_context text := coalesce(current_setting('terranova.extras', true), '');
  v_result jsonb;
begin
  if p_op in ('room_create', 'room_update') and v_data ? 'extraPrices' then
    -- Solo Administración. Mismo orden de bloqueos que el RPC base.
    perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
    perform terranova.require_admin(terranova.auth_session(p_token, false));
    perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
    perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
    v_prices := terranova.jextra_prices(v_data);
    v_replay := exists (select 1 from terranova.reservation_requests
      where request_id = terranova.juuid(v_data, 'requestId'));
  end if;
  -- Sin `extras` no se toca el contexto: puede venir de la web o de Recepción.
  if p_op = 'confirm' and v_data ? 'extras' then
    perform set_config('terranova.extras', jsonb_build_object(
      'selected', v_data -> 'extras', 'expected', v_data -> 'expectedExtrasTotal',
      'prices', v_data -> 'expectedExtraPrices')::text, true);
  end if;

  v_result := terranova.reservations_amenities(p_op, p_token, p_data);
  perform set_config('terranova.extras', v_context, true);

  if v_prices is not null and not v_replay then
    update terranova.rooms set extra_prices = v_prices where id = (v_result ->> 'id')::integer;
  end if;
  if p_op in ('rooms', 'availability') then
    v_result := jsonb_set(v_result, '{rooms}', (
      select coalesce(jsonb_agg(e.room || jsonb_build_object('extraPrices', r.extra_prices) order by e.n), '[]'::jsonb)
      from jsonb_array_elements(v_result -> 'rooms') with ordinality as e(room, n)
      join terranova.rooms r on r.id = (e.room ->> 'id')::integer));
    -- Indica a la pantalla que la base ya admite guardar precios.
    if p_op = 'rooms' then
      v_result := v_result || jsonb_build_object('extraOptions', jsonb_build_array('breakfast', 'air_conditioning', 'jacuzzi'));
    end if;
  end if;
  return v_result;
end $$;

-- ---------- Recepción: llegada directa con adicionales ----------
alter function public.terranova_reception(text, text, jsonb) set schema terranova;
alter function terranova.terranova_reception(text, text, jsonb) rename to reception_core;

create function public.terranova_reception(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_direct jsonb := p_data -> 'direct';
  v_context text := coalesce(current_setting('terranova.extras', true), '');
  v_result jsonb;
begin
  if p_op = 'arrival' and jsonb_typeof(v_direct) = 'object' and v_direct ? 'extras' then
    perform set_config('terranova.extras', jsonb_build_object(
      'selected', v_direct -> 'extras', 'expected', v_direct -> 'expectedExtrasTotal',
      'prices', v_direct -> 'expectedExtraPrices')::text, true);
  end if;
  v_result := terranova.reception_core(p_op, p_token, p_data);
  perform set_config('terranova.extras', v_context, true);
  return v_result;
end $$;

-- ---------- Sitio público ----------
alter function public.terranova_site(text, text, jsonb) set schema terranova;
alter function terranova.terranova_site(text, text, jsonb) rename to site_amenities;

create function public.terranova_site(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_context text := coalesce(current_setting('terranova.extras', true), '');
  v_uuid uuid;
  v_replay boolean := false;
  v_request terranova.stay_requests;
  v_quote jsonb;
  v_booked_prices jsonb;
  v_id integer;
  v_result jsonb;
  v_from date;
  v_to date;
begin
  if p_op = 'request' and jsonb_typeof(v_data) = 'object' and v_data ? 'extras' then
    if not v_data ? 'amenities' or jsonb_typeof(v_data -> 'extras') <> 'array' then
      raise exception 'Elige de nuevo una opción disponible.' using errcode = 'PT400';
    end if;
    v_uuid := terranova.juuid(v_data, 'requestId');
    perform pg_advisory_xact_lock(hashtextextended('terranova.stay_requests', 0));
    v_replay := exists (select 1 from terranova.stay_requests where request_id = v_uuid);
  elsif p_op = 'request_confirm' then
    -- Usa el mismo ID numérico, modo y bloqueos que la confirmación original.
    perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
    if (terranova.auth_session(p_token, false)).role not in ('admin', 'reception') then
      raise exception 'No tienes permiso para esta operación.' using errcode = 'PT403';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
    v_id := terranova.jint(v_data, 'id', 'La solicitud');
    select quote into v_quote from terranova.stay_requests
      where id = v_id and mode = v_data ->> 'mode' for update;
    if v_quote is not null then
      perform set_config('terranova.extras', jsonb_build_object('quote', v_quote)::text, true);
    end if;
  end if;

  v_result := terranova.site_amenities(p_op, p_token, p_data);
  perform set_config('terranova.extras', v_context, true);

  if p_op = 'request_confirm' and v_quote is not null then
    -- Un UUID ya usado en otra reserva no puede vincularla si su cotización es distinta.
    select coalesce(jsonb_object_agg(kind, unit_price), '{}'::jsonb) into v_booked_prices
      from terranova.reservation_extras where reservation_id = (v_result ->> 'id')::integer;
    if v_booked_prices <> terranova.extra_unit_prices(v_quote -> 'lines') then
      raise exception 'La reserva vinculada no coincide con los adicionales cotizados.' using errcode = 'PT409';
    end if;
  end if;

  if v_uuid is not null and not v_replay then
    select * into v_request from terranova.stay_requests where request_id = v_uuid;
    -- Debe existir una habitación libre con exactamente esa tarifa, instalaciones y valor de adicionales.
    select jsonb_build_object('nightlyRate', r.nightly_rate, 'lines', q.lines, 'total', terranova.extras_total(q.lines))
      into v_quote
    from terranova.free_rooms(v_request.mode, v_request.check_in, v_request.check_out, v_request.guests) r
    -- Las habitaciones que no ofrecen todo lo elegido se descartan antes de cotizar.
    cross join lateral (select case
        when not exists (select 1 from jsonb_array_elements_text(v_data -> 'extras') k
            where k in ('breakfast', 'air_conditioning', 'jacuzzi') and not terranova.offered_extras(r) ? k)
        then terranova.quote_extras(r, v_data -> 'extras', v_request.guests, v_request.check_out - v_request.check_in)
      end as lines) q
    where r.category = v_request.category and r.amenities = v_request.amenities
      and to_jsonb(r.nightly_rate) = v_data -> 'expectedNightlyRate'
      and q.lines is not null
      and to_jsonb(terranova.extras_total(q.lines)) = v_data -> 'expectedExtrasTotal'
      and terranova.extra_unit_prices(q.lines) = v_data -> 'expectedExtraPrices'
    limit 1;
    -- El error revierte también la solicitud recién creada.
    if v_quote is null then
      raise exception 'El precio o la disponibilidad cambió. Consulta de nuevo.' using errcode = 'PT409';
    end if;
    update terranova.stay_requests set quote = v_quote where id = v_request.id;
  end if;

  if p_op = 'availability' then
    v_from := (v_result ->> 'checkIn')::date;
    v_to := (v_result ->> 'checkOut')::date;
    -- Combinaciones reales de categoría, instalaciones, tarifa y recargos. Sin habitaciones ni identificadores.
    v_result := v_result || jsonb_build_object('rateOptions', (
      select coalesce(jsonb_agg(jsonb_build_object('category', g.category, 'amenities', to_jsonb(g.amenities),
            'nightlyRate', g.nightly_rate, 'total', g.nightly_rate * (v_to - v_from),
            'extraPrices', g.prices, 'available', g.available)
          order by g.nightly_rate, g.category, g.amenities, g.prices::text), '[]'::jsonb)
      from (select r.category, r.amenities, r.nightly_rate, terranova.offered_extras(r) as prices, count(*) as available
        from terranova.free_rooms(case when (v_result ->> 'example')::boolean then 'example' else 'real' end,
          v_from, v_to, (v_result ->> 'guests')::integer) r
        group by 1, 2, 3, 4) g));
  elsif p_op = 'requests' then
    v_result := jsonb_set(v_result, '{requests}', (
      select coalesce(jsonb_agg(e.item || jsonb_build_object('quote', s.quote) order by e.n), '[]'::jsonb)
      from jsonb_array_elements(v_result -> 'requests') with ordinality as e(item, n)
      join terranova.stay_requests s on s.id = (e.item ->> 'id')::integer));
  end if;
  return v_result;
end $$;

revoke all on function public.terranova_reservations(text, text, jsonb), public.terranova_reception(text, text, jsonb),
  public.terranova_site(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_reservations(text, text, jsonb), public.terranova_reception(text, text, jsonb),
  public.terranova_site(text, text, jsonb) to service_role;
revoke all on function terranova.reservations_amenities(text, text, jsonb), terranova.reception_core(text, text, jsonb),
  terranova.site_amenities(text, text, jsonb), terranova.jextra_prices(jsonb), terranova.offered_extras(terranova.rooms),
  terranova.quote_extras(terranova.rooms, jsonb, integer, integer), terranova.extras_total(jsonb), terranova.extra_unit_prices(jsonb),
  terranova.reservation_add_extras(), terranova.stay_charge_extras()
  from public, anon, authenticated, service_role;
