-- Extender la estadía y cambiar de habitación con el huésped alojado.
-- Requiere 20261214233000_dawn_arrival.sql.
--   Extender: suma noches con las mismas condiciones (hospedaje acordado, adicionales, desayuno y acompañantes).
--   Cambiar: mueve al huésped a una habitación libre y limpia; la anterior pasa a aseo. Recepción elige si cobra la
--   diferencia de tarifa por las noches que faltan. Siempre lleva motivo.
-- Orden de bloqueos: terranova.admins -> terranova.reservations -> terranova.cash.

create table terranova.stay_changes (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  stay_id integer not null,
  kind text not null check (kind in ('extend', 'move')),
  from_room text not null,
  to_room text not null,
  from_check_out date not null,
  to_check_out date not null,
  -- Valor del hospedaje por noche desde este cambio.
  lodging_rate bigint not null check (lodging_rate > 0),
  amount bigint not null check (amount >= 0),
  reason text,
  actor_id integer not null references terranova.staff (id) on delete restrict,
  actor_name text not null,
  created_at timestamptz not null default now(),
  foreign key (stay_id, mode) references terranova.stays (id, mode)
);
create index stay_changes_stay_idx on terranova.stay_changes (stay_id, id);
alter table terranova.stay_changes enable row level security;
revoke all on table terranova.stay_changes from public, anon, authenticated, service_role;
revoke all on sequence terranova.stay_changes_id_seq from public, anon, authenticated, service_role;

alter table terranova.audit drop constraint audit_action_check;
alter table terranova.audit add constraint audit_action_check check (action in (
  'auth.password_change', 'staff.bootstrap', 'staff.create', 'staff.update', 'staff.role',
  'staff.deactivate', 'staff.reactivate', 'staff.password_reset',
  'shift.create', 'shift.update', 'shift.cancel', 'shift.restore',
  'stay.late_waived', 'stay.extended', 'stay.moved'));

-- ---------- Protecciones ----------
-- La reserva sigue fija, salvo lo que cambia terranova_stay_changes durante su propia llamada (terranova.stay_change).
create or replace function terranova.reservation_guard() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_allowed text[] := array['status', 'cancelled_by', 'cancelled_name', 'cancelled_at', 'cancel_reason'];
begin
  if tg_op = 'DELETE' then
    raise exception 'Las reservas no pueden eliminarse.' using errcode = 'PT409';
  end if;
  if current_setting('terranova.stay_change', true) = 'on' and old.status = 'confirmed' and new.status = 'confirmed' then
    v_allowed := array['room_id', 'room_code', 'category', 'check_out', 'total', 'agreed_total'];
  elsif old.status <> 'confirmed' or new.status <> 'cancelled' then
    raise exception 'Una reserva solo admite la cancelación.' using errcode = 'PT409';
  end if;
  if (to_jsonb(new) - v_allowed) <> (to_jsonb(old) - v_allowed) then
    raise exception 'Una reserva solo admite la cancelación.' using errcode = 'PT409';
  end if;
  return new;
end $$;

-- Al extender o cambiar, terranova_stay_changes actualiza las noches por su cuenta.
create or replace function terranova.reservation_sync_nights() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status <> 'confirmed' then
    delete from terranova.reservation_nights where reservation_id = new.id;
  elsif tg_op = 'INSERT' then
    insert into terranova.reservation_nights (room_id, night, reservation_id)
    select new.room_id, new.check_in + n, new.id
    from generate_series(0, new.check_out - new.check_in - 1) as n;
  end if;
  return null;
end $$;

-- Esta protección es solo para cancelar.
drop trigger reservation_with_stay on terranova.reservations;
create trigger reservation_with_stay before update on terranova.reservations
  for each row when (new.status is distinct from old.status) execute function terranova.stay_guard_reservation();

-- ---------- Valor de una noche ----------
create function terranova.stay_night(p_stay integer) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'lodging', coalesce(
      (select c.lodging_rate from terranova.stay_changes c where c.stay_id = s.id order by c.id desc limit 1),
      (select h.full_rate from terranova.short_stays h where h.stay_id = s.id),
      round(r.total::numeric / (r.check_out - r.check_in))::bigint),
    'extras', coalesce((select round(sum(x.amount) / (r.check_out - r.check_in))::bigint from terranova.reservation_extras x
      where x.reservation_id = r.id and x.kind in ('air_conditioning', 'jacuzzi')), 0),
    'breakfast', coalesce((select round(x.amount::numeric / (r.check_out - r.check_in))::bigint from terranova.reservation_extras x
      where x.reservation_id = r.id and x.kind = 'breakfast'), 0),
    'companions', coalesce((select round(x.amount::numeric / (r.check_out - r.check_in))::bigint from terranova.reservation_extras x
        where x.reservation_id = r.id and x.kind = 'companion'), 0)
      + coalesce((select sum(c.unit_price)::bigint from terranova.stay_companions c where c.stay_id = s.id), 0)
      -- Personas que llegaron por encima de lo reservado.
      + coalesce((select greatest(0, jsonb_array_length(d.companions) - (r.guests - 1)) from terranova.stay_records d where d.stay_id = s.id), 0)
        * coalesce(terranova.service_price(s.mode, 'companion'), 0))
  from terranova.stays s join terranova.reservations r on r.id = s.reservation_id
  where s.id = p_stay
$$;

-- Mismo resultado que antes: el día de más no repite el desayuno.
create or replace function terranova.late_stay(p_stay integer) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('nights', q.late, 'amount',
    q.late * ((q.n ->> 'lodging')::bigint + (q.n ->> 'extras')::bigint + (q.n ->> 'companions')::bigint))
  from (
    select greatest(0, terranova.night_date() - r.check_out + 1) as late, terranova.stay_night(s.id) as n
    from terranova.stays s join terranova.reservations r on r.id = s.reservation_id
    where s.id = p_stay) q
$$;

-- Noches que faltan por dormir en la habitación nueva. La noche en curso de madrugada también cuenta.
create function terranova.stay_nights_left(p_check_out date) returns integer
language sql stable set search_path = '' as $$ select greatest(0, p_check_out - terranova.arrival_date()) $$;

-- Habitaciones a las que puede pasar un huésped: en servicio, limpias, libres y con cupo hasta su salida.
create function terranova.stay_rooms(p_stay integer) returns setof terranova.rooms
language sql stable set search_path = '' as $$
  select m.*
  from terranova.stays s
  join terranova.reservations r on r.id = s.reservation_id
  join terranova.rooms m on m.mode = s.mode and m.id <> s.room_id
  where s.id = p_stay and m.active and m.clean_status = 'clean'
    and m.capacity >= coalesce((select 1 + jsonb_array_length(d.companions) from terranova.stay_records d where d.stay_id = s.id), r.guests)
      + (select count(*) from terranova.stay_companions c where c.stay_id = s.id)
    and not exists (select 1 from terranova.stays o where o.room_id = m.id and o.checked_out_at is null)
    and not exists (select 1 from terranova.reservation_nights n
      where n.room_id = m.id and n.night >= terranova.arrival_date() and n.night < r.check_out
        and not exists (select 1 from terranova.stays o where o.reservation_id = n.reservation_id and o.checked_out_at is not null))
$$;

create function public.terranova_stay_changes(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_mode text;
  v_request uuid;
  v_hash text;
  v_previous terranova.operation_requests;
  v_stay terranova.stays;
  v_reservation terranova.reservations;
  v_room terranova.rooms;
  v_night jsonb;
  v_lodging bigint;
  v_rest bigint;
  v_to date;
  v_count integer;
  v_due bigint := 0;
  v_short boolean;
  v_reason text;
  v_line record;
  v_part bigint;
  v_result jsonb;
begin
  if p_op is null or p_op not in ('options', 'extend', 'move') or jsonb_typeof(v_data) <> 'object' then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  if v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para esta operación.' using errcode = 'PT403';
  end if;
  if p_op <> 'options' then
    perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
    perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
  end if;
  select mode into v_mode from terranova.cash_config;

  if p_op <> 'options' then
    if v_data ->> 'mode' is distinct from v_mode then
      raise exception 'El modo de operación cambió. Actualiza la página.' using errcode = 'PT409';
    end if;
    v_request := terranova.juuid(v_data, 'requestId');
    v_hash := encode(sha256(convert_to((v_data - 'requestId')::text, 'UTF8')), 'hex');
    select * into v_previous from terranova.operation_requests where request_id = v_request;
    if found then
      if v_previous.actor_id <> v_actor.id or v_previous.mode <> v_mode
         or v_previous.op <> 'stay_' || p_op or v_previous.payload_hash <> v_hash then
        raise exception 'La clave de la operación ya se usó con otros datos.' using errcode = 'PT409';
      end if;
      return v_previous.result;
    end if;
  end if;

  select * into v_stay from terranova.stays
    where id = terranova.jint(v_data, 'stayId', 'La estadía') and mode = v_mode;
  if not found then
    raise exception 'Estadía no encontrada.' using errcode = 'PT404';
  end if;
  if v_stay.checked_out_at is not null then
    raise exception 'La salida de esta estadía ya se registró.' using errcode = 'PT409';
  end if;
  select * into v_reservation from terranova.reservations where id = v_stay.reservation_id;
  v_night := terranova.stay_night(v_stay.id);
  v_lodging := (v_night ->> 'lodging')::bigint;
  v_rest := (v_night ->> 'extras')::bigint + (v_night ->> 'breakfast')::bigint + (v_night ->> 'companions')::bigint;
  -- Durante el rato su valor es único en todo el hotel: cambiar de habitación no tiene diferencia.
  v_short := exists (select 1 from terranova.short_stays h where h.stay_id = v_stay.id)
    and v_reservation.check_out - v_reservation.check_in = 1;
  v_count := terranova.stay_nights_left(v_reservation.check_out);

  if p_op = 'options' then
    return jsonb_build_object('checkOut', to_char(v_reservation.check_out, 'YYYY-MM-DD'),
      'night', v_night, 'nightTotal', v_lodging + v_rest, 'nightsLeft', v_count,
      'overdue', terranova.night_date() >= v_reservation.check_out,
      'minCheckOut', to_char(greatest(v_reservation.check_out, terranova.night_date()) + 1, 'YYYY-MM-DD'),
      -- Primera noche reservada por otro huésped en esta habitación: hasta ahí se puede extender.
      'maxCheckOut', (select to_char(min(n.night), 'YYYY-MM-DD') from terranova.reservation_nights n
        where n.room_id = v_stay.room_id and n.reservation_id <> v_reservation.id
          and n.night >= greatest(v_reservation.check_out, terranova.arrival_date())),
      'rooms', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'code', m.code, 'category', m.category,
            'nightlyRate', m.nightly_rate, 'amenities', to_jsonb(m.amenities),
            'difference', case when v_short then 0 else greatest(0, m.nightly_rate - v_lodging) * v_count end,
            -- Lo que el huésped ya paga y esa habitación no tiene.
            'missing', (select coalesce(jsonb_agg(x.kind), '[]'::jsonb) from terranova.reservation_extras x
              where x.reservation_id = v_reservation.id and x.kind in ('air_conditioning', 'jacuzzi') and x.kind <> all (m.amenities)))
          order by lower(m.code)), '[]'::jsonb) from terranova.stay_rooms(v_stay.id) m));
  end if;

  if p_op = 'extend' then
    v_to := terranova.jdate(v_data, 'checkOut');
    if v_to is null or v_to <= v_reservation.check_out or v_to <= terranova.night_date() then
      raise exception 'La nueva salida debe ser posterior a la actual y a la noche en curso.' using errcode = 'PT400';
    end if;
    if v_to - v_reservation.check_in > 90 then
      raise exception 'Una estadía admite hasta 90 noches.' using errcode = 'PT400';
    end if;
    v_count := v_to - v_reservation.check_out;
    v_due := (v_lodging + v_rest) * v_count;
    if (v_data -> 'expectedAmount') is distinct from to_jsonb(v_due) then
      raise exception 'El valor de las noches cambió. Actualiza y confirma otra vez.' using errcode = 'PT409';
    end if;
    begin
      insert into terranova.reservation_nights (room_id, night, reservation_id)
      select v_stay.room_id, d::date, v_reservation.id
      from generate_series(greatest(v_reservation.check_out, terranova.arrival_date())::timestamp, (v_to - 1)::timestamp, interval '1 day') d;
    exception when unique_violation then
      raise exception 'Otra reserva ocupa esta habitación en esas fechas. Elige una salida anterior o cambia de habitación.' using errcode = 'PT409';
    end;
    update terranova.reservation_extras
      set quantity = quantity / (v_reservation.check_out - v_reservation.check_in) * (v_to - v_reservation.check_in),
        amount = unit_price * (quantity / (v_reservation.check_out - v_reservation.check_in) * (v_to - v_reservation.check_in))
      where reservation_id = v_reservation.id;
    perform set_config('terranova.stay_change', 'on', true);
    update terranova.reservations set check_out = v_to, total = total + v_lodging * v_count, agreed_total = total + v_lodging * v_count
      where id = v_reservation.id;
    perform set_config('terranova.stay_change', '', true);
  else
    v_reason := terranova.jtext(v_data, 'reason', 'El motivo del cambio', 5, 120);
    if terranova.night_date() >= v_reservation.check_out then
      raise exception 'La estadía ya venció. Extiéndela antes de cambiar de habitación.' using errcode = 'PT409';
    end if;
    select * into v_room from terranova.stay_rooms(v_stay.id)
      where id = terranova.jint(v_data, 'roomId', 'La habitación');
    if not found then
      raise exception 'Esa habitación ya no está disponible hasta la salida del huésped. Elige otra.' using errcode = 'PT409';
    end if;
    v_rest := case when v_short then 0 else greatest(0, v_room.nightly_rate - v_lodging) * v_count end;
    if (v_data -> 'expectedDifference') is distinct from to_jsonb(v_rest) then
      raise exception 'La tarifa cambió. Actualiza y confirma otra vez.' using errcode = 'PT409';
    end if;
    if terranova.jbool(v_data, 'chargeDifference') and not v_short then
      v_due := v_rest;
      v_lodging := greatest(v_lodging, v_room.nightly_rate);
    end if;
    v_to := v_reservation.check_out;
    delete from terranova.reservation_nights n where n.room_id = v_room.id and n.night >= terranova.arrival_date() and n.night < v_to
      and exists (select 1 from terranova.stays o where o.reservation_id = n.reservation_id and o.checked_out_at is not null);
    delete from terranova.reservation_nights where reservation_id = v_reservation.id and night >= terranova.arrival_date();
    insert into terranova.reservation_nights (room_id, night, reservation_id)
    select v_room.id, terranova.arrival_date() + n, v_reservation.id from generate_series(0, v_count - 1) n;
    perform set_config('terranova.stay_change', 'on', true);
    update terranova.reservations set room_id = v_room.id, room_code = v_room.code, category = v_room.category,
        total = total + v_due, agreed_total = case when v_due > 0 then total + v_due else agreed_total end
      where id = v_reservation.id;
    perform set_config('terranova.stay_change', '', true);
    update terranova.stays set room_id = v_room.id where id = v_stay.id;
    update terranova.rooms set clean_status = 'dirty', cleaned_name = null, cleaned_at = null where id = v_stay.room_id;
    update terranova.cash_folios set label = left('Hab. ' || v_room.code || ' · ' || v_reservation.guest_name, 80)
      where id = v_stay.folio_id and label = left('Hab. ' || v_reservation.room_code || ' · ' || v_reservation.guest_name, 80);
  end if;

  for v_line in
    select * from (values
      (1, case when p_op = 'extend' then 'Hospedaje Hab. ' || v_reservation.room_code || ' · ' || v_count || ' noche(s) más'
          else 'Cambio a Hab. ' || v_room.code || ' · diferencia por ' || v_count || ' noche(s)' end,
        case when p_op = 'extend' then (v_night ->> 'lodging')::bigint * v_count else v_due end),
      (2, 'Adicionales · ' || v_count || ' noche(s) más',
        case when p_op = 'extend' then ((v_night ->> 'extras')::bigint + (v_night ->> 'breakfast')::bigint) * v_count else 0 end),
      (3, 'Acompañantes · ' || v_count || ' noche(s) más',
        case when p_op = 'extend' then (v_night ->> 'companions')::bigint * v_count else 0 end)) as t(n, concept, amount)
    order by n
  loop
    -- Caja admite hasta 1.000.000.000 por cargo.
    while v_line.amount > 0 loop
      v_part := least(v_line.amount, 1000000000);
      perform public.terranova_cash('charge_add', p_token, jsonb_build_object(
        'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_stay.folio_id, 'concept', v_line.concept, 'amount', v_part));
      v_line.amount := v_line.amount - v_part;
    end loop;
  end loop;

  insert into terranova.stay_changes (mode, stay_id, kind, from_room, to_room, from_check_out, to_check_out, lodging_rate, amount, reason, actor_id, actor_name)
  values (v_mode, v_stay.id, p_op, v_reservation.room_code, coalesce(v_room.code, v_reservation.room_code),
    v_reservation.check_out, v_to, v_lodging, v_due, v_reason, v_actor.id, v_actor.name);
  insert into terranova.audit (actor_id, actor_name, action, target_name)
  values (v_actor.id, v_actor.name, case p_op when 'extend' then 'stay.extended' else 'stay.moved' end,
    'Hab. ' || v_reservation.room_code || case
      when p_op = 'extend' then ' · hasta ' || to_char(v_to, 'YYYY-MM-DD') || ' · $' || v_due
      else ' → ' || v_room.code || case when v_due > 0 then ' · cobrado $' || v_due when v_rest > 0 then ' · diferencia no cobrada $' || v_rest else '' end
        || ' · ' || v_reason end);
  -- Si la bienvenida aún no sale, lleva la habitación y la fecha correctas.
  update terranova.conversation_messages set body = terranova.stay_welcome_body(v_stay.id)
    where status = 'pending' and id = (select message_id from terranova.stay_welcomes where stay_id = v_stay.id);

  v_result := jsonb_build_object('ok', true, 'id', v_stay.id, 'folioId', v_stay.folio_id,
    'roomCode', coalesce(v_room.code, v_reservation.room_code), 'checkOut', to_char(v_to, 'YYYY-MM-DD'), 'amount', v_due);
  insert into terranova.operation_requests (request_id, actor_id, mode, op, payload_hash, result)
  values (v_request, v_actor.id, v_mode, 'stay_' || p_op, v_hash, v_result);
  return v_result;
end $$;

revoke all on function public.terranova_stay_changes(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_stay_changes(text, text, jsonb) to service_role;
revoke all on function terranova.stay_night(integer), terranova.stay_nights_left(date), terranova.stay_rooms(integer)
  from public, anon, authenticated, service_role;

-- El panel muestra los botones solo cuando esta migración está aplicada.
do $patch$
declare
  v_def text := pg_get_functiondef('public.terranova_reception(text, text, jsonb)'::regprocedure);
  v_old text := 'jsonb_build_object(''late'', terranova.late_stay((e.item ->> ''stayId'')::integer))';
begin
  if array_length(string_to_array(v_def, v_old), 1) <> 2 then
    raise exception 'La función de Recepción no es la esperada.';
  end if;
  execute replace(v_def, v_old, 'jsonb_build_object(''late'', terranova.late_stay((e.item ->> ''stayId'')::integer), ''canChange'', true)');
end $patch$;
