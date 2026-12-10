-- Hotel Terranova: ficha de ingreso de Recepción (titular, acompañantes, inventario entregado, PIN WiFi).
-- Requiere operations y las migraciones anteriores. No siembra ni modifica datos existentes.
-- Agrega reservations.agreed_total y amplía la restricción del total para admitir la tarifa acordada.
-- Las estadías previas quedan sin ficha y su salida sigue operando.
-- El dinero y las reglas de reserva siguen en terranova_cash, terranova_reservations y terranova_operations.
-- Orden de bloqueos: terranova.admins -> terranova.reservations -> terranova.cash.

create table terranova.stay_records (
  stay_id integer primary key,
  mode text not null check (mode in ('example', 'real')),
  holder jsonb not null check (jsonb_typeof(holder) = 'object'),
  companions jsonb not null check (jsonb_typeof(companions) = 'array' and jsonb_array_length(companions) <= 19),
  tv boolean not null,
  ac boolean not null,
  room_keys integer not null check (room_keys between 0 and 5),
  other_items text not null check (char_length(other_items) <= 200),
  wifi_pin text not null check (wifi_pin ~ '^[0-9]{6}$'),
  delivered_by integer not null references terranova.staff (id) on delete restrict,
  delivered_name text not null,
  delivered_at timestamptz not null default now(),
  returned_by integer references terranova.staff (id) on delete restrict,
  returned_name text,
  returned_at timestamptz,
  check ((returned_at is null) = (returned_by is null)),
  foreign key (stay_id, mode) references terranova.stays (id, mode)
);
alter table terranova.stay_records enable row level security;
revoke all on table terranova.stay_records from public, anon, authenticated, service_role;

-- La ficha no se sobrescribe ni se borra: el único cambio admitido es registrar la devolución una vez.
create function terranova.stay_record_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'La ficha de ingreso no puede eliminarse.' using errcode = 'PT409';
  end if;
  if old.returned_at is not null
     or (to_jsonb(new) - array['returned_by', 'returned_name', 'returned_at'])
        <> (to_jsonb(old) - array['returned_by', 'returned_name', 'returned_at']) then
    raise exception 'La ficha de ingreso no puede modificarse.' using errcode = 'PT409';
  end if;
  return new;
end $$;
create trigger stay_record_history before update or delete on terranova.stay_records
  for each row execute function terranova.stay_record_guard();

-- Guarda real de la salida: vale para cualquier ruta, incluida terranova_operations.
create function terranova.stay_guard_return() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.checked_out_at is null and new.checked_out_at is not null and exists (
      select 1 from terranova.stay_records r where r.stay_id = old.id and r.returned_at is null
        and (r.tv or r.ac or r.room_keys > 0 or r.other_items <> '')) then
    raise exception 'Confirma la devolución del inventario entregado desde Estadías y salidas.' using errcode = 'PT409';
  end if;
  return new;
end $$;
create trigger stay_inventory_returned before update on terranova.stays
  for each row execute function terranova.stay_guard_return();

-- Tarifa total acordada en una llegada directa. Nula en las demás reservas, que siguen tarifa por noche × noches.
-- La tarifa por noche conserva el precio de catálogo del momento como referencia.
alter table terranova.reservations add column agreed_total bigint check (agreed_total between 1 and 90000000000);
do $$
declare v_name text;
begin
  select conname into strict v_name from pg_catalog.pg_constraint
    where conrelid = 'terranova.reservations'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%total = (nightly_rate * %';
  execute format('alter table terranova.reservations drop constraint %I', v_name);
end $$;
alter table terranova.reservations add constraint reservations_total_check
  check (total = coalesce(agreed_total, nightly_rate * (check_out - check_in)));

-- Consumos que se cobraron en el mismo momento de registrarlos. Los pagos posteriores al saldo no se asignan a cargos.
create table terranova.reception_paid_charges (
  charge_id integer primary key references terranova.cash_charges (id) on delete restrict
);
alter table terranova.reception_paid_charges enable row level security;
revoke all on table terranova.reception_paid_charges from public, anon, authenticated, service_role;

create function public.terranova_reception(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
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
  v_request uuid;
  v_previous terranova.operation_requests;
  v_payload_hash text;
  v_result jsonb;
  v_stay terranova.stays;
  v_record terranova.stay_records;
  v_holder jsonb;
  v_companions jsonb := '[]'::jsonb;
  v_inventory jsonb;
  v_line jsonb;
  v_direct jsonb;
  v_returned jsonb;
  v_reservation_id integer;
  v_capacity integer;
  v_keys numeric;
  v_other text;
  v_phone text;
  v_type text;
  v_reason text;
  v_code text;
  v_pin text;
  v_tv boolean;
  v_ac boolean;
  v_amount bigint;
  v_total bigint := 0;
  v_charge_id integer;
  v_room terranova.rooms;
  v_to date;
  v_agreed numeric;
begin
  if p_op is null or p_op not in ('records', 'arrival', 'departure', 'consume_batch') then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  -- Documentos, teléfonos, PIN y dinero: solo Administración y Recepción.
  if v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para esta operación.' using errcode = 'PT403';
  end if;

  if p_op = 'records' then
    select mode into v_mode from terranova.cash_config;
    return jsonb_build_object('example', v_mode = 'example',
      'stays', (select coalesce(jsonb_agg(jsonb_build_object(
            'stayId', s.id,
            'record', (select jsonb_build_object('holder', r.holder, 'companions', r.companions,
                'inventory', jsonb_build_object('tv', r.tv, 'ac', r.ac, 'keys', r.room_keys, 'other', r.other_items),
                'wifiPin', r.wifi_pin, 'deliveredName', r.delivered_name, 'deliveredAt', terranova.cash_time(r.delivered_at))
              from terranova.stay_records r where r.stay_id = s.id),
            'charges', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'concept', c.concept, 'amount', c.amount,
                'paidNow', exists (select 1 from terranova.reception_paid_charges x where x.charge_id = c.id)) order by c.id), '[]'::jsonb)
              from terranova.cash_charges c where c.folio_id = s.folio_id),
            'payments', (select coalesce(jsonb_agg(jsonb_build_object('method', p.method, 'reference', p.reference, 'amount', p.amount) order by p.id), '[]'::jsonb)
              from terranova.cash_payments p where p.folio_id = s.folio_id)
          ) order by s.id), '[]'::jsonb)
        from terranova.stays s where s.mode = v_mode and s.checked_out_at is null));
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
       or v_previous.op <> 'reception_' || p_op or v_previous.payload_hash <> v_payload_hash then
      raise exception 'La clave de la operación ya se usó con otros datos.' using errcode = 'PT409';
    end if;
    return v_previous.result;
  end if;

  if p_op = 'arrival' then
    -- Ficha del titular.
    v_line := v_data -> 'holder';
    if jsonb_typeof(v_line) is distinct from 'object' then
      raise exception 'Completa los datos del titular.' using errcode = 'PT400';
    end if;
    v_type := v_line ->> 'idType';
    v_reason := v_line ->> 'travelReason';
    v_code := terranova.jtext(v_line, 'phoneCode', 'El indicativo', 2, 5);
    v_phone := terranova.jtext(v_line, 'phone', 'El número de WhatsApp', 6, 20);
    if v_type is null or v_type not in ('CC', 'CE', 'PA', 'PEP') then
      raise exception 'El tipo de documento no es válido.' using errcode = 'PT400';
    end if;
    if v_reason is null or v_reason not in ('Turismo', 'Negocios', 'Salud', 'Eventos', 'Otro') then
      raise exception 'El motivo del viaje no es válido.' using errcode = 'PT400';
    end if;
    if v_code !~ '^\+[0-9]{1,4}$' or v_phone !~ '^[0-9 ()-]+$'
       or char_length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 6 then
      raise exception 'El indicativo o el número de WhatsApp no es válido.' using errcode = 'PT400';
    end if;
    v_holder := jsonb_build_object(
      'name', terranova.jtext(v_line, 'name', 'El nombre del titular', 2, 80),
      'idType', v_type,
      'idNumber', terranova.jtext(v_line, 'idNumber', 'El documento del titular', 3, 30),
      'origin', terranova.jtext(v_line, 'origin', 'La procedencia', 2, 80),
      'travelReason', v_reason, 'phoneCode', v_code, 'phone', v_phone);

    -- Acompañantes.
    if jsonb_typeof(v_data -> 'companions') is distinct from 'array' then
      raise exception 'La lista de acompañantes no es válida.' using errcode = 'PT400';
    end if;
    if jsonb_array_length(v_data -> 'companions') > 19 then
      raise exception 'Hay demasiados acompañantes.' using errcode = 'PT400';
    end if;
    for v_line in select value from jsonb_array_elements(v_data -> 'companions') loop
      v_type := v_line ->> 'idType';
      if jsonb_typeof(v_line) <> 'object' or v_type is null or v_type not in ('CC', 'CE', 'PA', 'TI') then
        raise exception 'Los datos de un acompañante no son válidos.' using errcode = 'PT400';
      end if;
      v_companions := v_companions || jsonb_build_array(jsonb_build_object(
        'name', terranova.jtext(v_line, 'name', 'El nombre del acompañante', 2, 80),
        'idType', v_type,
        'idNumber', terranova.jtext(v_line, 'idNumber', 'El documento del acompañante', 3, 30)));
    end loop;

    -- Inventario entregado.
    v_inventory := v_data -> 'inventory';
    if jsonb_typeof(v_inventory) is distinct from 'object' or jsonb_typeof(v_inventory -> 'keys') is distinct from 'number' then
      raise exception 'El inventario entregado no es válido.' using errcode = 'PT400';
    end if;
    v_tv := terranova.jbool(v_inventory, 'tv');
    v_ac := terranova.jbool(v_inventory, 'ac');
    v_keys := (v_inventory ->> 'keys')::numeric;
    if v_keys <> trunc(v_keys) or v_keys < 0 or v_keys > 5 then
      raise exception 'Las llaves entregadas deben ser entre 0 y 5.' using errcode = 'PT400';
    end if;
    v_other := terranova.jtext(v_inventory, 'other', 'Otros elementos', 0, 200);

    -- Reserva existente (conserva su tarifa), o llegada directa: la reserva se crea aquí
    -- con la tarifa vigente del catálogo o con el total acordado.
    v_direct := v_data -> 'direct';
    if jsonb_typeof(v_direct) = 'object' then
      if v_data ? 'reservationId' then
        raise exception 'Elige una reserva o una llegada directa, no ambas.' using errcode = 'PT400';
      end if;
      if not v_direct ? 'agreedTotal' then
        v_reservation_id := (public.terranova_reservations('confirm', p_token, jsonb_build_object(
          'mode', v_mode, 'requestId', gen_random_uuid(), 'roomId', v_direct -> 'roomId',
          'checkIn', to_char(v_today, 'YYYY-MM-DD'), 'checkOut', v_direct -> 'checkOut',
          'guests', 1 + jsonb_array_length(v_companions), 'guestName', v_holder ->> 'name',
          'expectedNightlyRate', v_direct -> 'expectedNightlyRate')) ->> 'id')::integer;
      else
        if jsonb_typeof(v_direct -> 'agreedTotal') is distinct from 'number' then
          raise exception 'El monto del hospedaje debe ser un entero positivo en COP.' using errcode = 'PT400';
        end if;
        v_agreed := (v_direct ->> 'agreedTotal')::numeric;
        if v_agreed <> trunc(v_agreed) or v_agreed not between 1 and 90000000000 then
          raise exception 'El monto del hospedaje debe ser un entero positivo en COP.' using errcode = 'PT400';
        end if;
        -- Mismas reglas que la confirmación de reservas, bajo los mismos bloqueos.
        v_to := terranova.jdate(v_direct, 'checkOut');
        perform terranova.check_stay(v_today, v_to);
        select * into v_room from terranova.rooms
          where id = terranova.jint(v_direct, 'roomId', 'La habitación') and mode = v_mode;
        if not found then
          raise exception 'Habitación no encontrada.' using errcode = 'PT404';
        end if;
        if not v_room.active then
          raise exception 'La habitación no está disponible.' using errcode = 'PT409';
        end if;
        if 1 + jsonb_array_length(v_companions) > v_room.capacity then
          raise exception 'Los huéspedes superan la capacidad de la habitación.' using errcode = 'PT409';
        end if;
        if terranova.jmoney(v_direct, 'expectedNightlyRate', 'La tarifa esperada') <> v_room.nightly_rate then
          raise exception 'La tarifa cambió. Consulta de nuevo la cotización.' using errcode = 'PT409';
        end if;
        begin
          insert into terranova.reservations (mode, room_id, room_code, category, guest_name, guests,
            check_in, check_out, nightly_rate, total, agreed_total, created_by, created_name)
          values (v_mode, v_room.id, v_room.code, v_room.category, v_holder ->> 'name',
            1 + jsonb_array_length(v_companions), v_today, v_to, v_room.nightly_rate,
            v_agreed::bigint, v_agreed::bigint, v_actor.id, v_actor.name)
          returning id into v_reservation_id;
        exception when unique_violation then
          raise exception 'La habitación ya está reservada en esas fechas.' using errcode = 'PT409';
        end;
      end if;
    else
      v_reservation_id := terranova.jint(v_data, 'reservationId', 'La reserva');
    end if;
    v_result := public.terranova_operations('check_in', p_token, jsonb_build_object(
      'mode', v_mode, 'requestId', gen_random_uuid(), 'reservationId', v_reservation_id,
      'payment', v_data -> 'payment'));
    select * into v_stay from terranova.stays where id = (v_result ->> 'id')::integer;
    select capacity into v_capacity from terranova.rooms where id = v_stay.room_id;
    if 1 + jsonb_array_length(v_companions) > v_capacity then
      raise exception 'Los huéspedes superan la capacidad de la habitación.' using errcode = 'PT409';
    end if;
    -- PIN de 6 dígitos generado una sola vez en el servidor; un reintento devuelve el mismo.
    v_pin := (100000 + (('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint & 2147483647) % 900000)::text;
    insert into terranova.stay_records (stay_id, mode, holder, companions, tv, ac, room_keys, other_items, wifi_pin,
      delivered_by, delivered_name)
    values (v_stay.id, v_mode, v_holder, v_companions, v_tv, v_ac, v_keys::integer, v_other, v_pin, v_actor.id, v_actor.name);
    v_result := v_result || jsonb_build_object('wifiPin', v_pin);

  else
    select * into v_stay from terranova.stays
      where id = terranova.jint(v_data, 'stayId', 'La estadía') and mode = v_mode;
    if not found then
      raise exception 'Estadía no encontrada.' using errcode = 'PT404';
    end if;
    if v_stay.checked_out_at is not null then
      raise exception 'La salida de esta estadía ya se registró.' using errcode = 'PT409';
    end if;

    if p_op = 'departure' then
      select * into v_record from terranova.stay_records where stay_id = v_stay.id;
      if found then
        v_returned := coalesce(v_data -> 'returned', '{}'::jsonb);
        if (v_record.tv and (v_returned -> 'tv') is distinct from 'true'::jsonb)
           or (v_record.ac and (v_returned -> 'ac') is distinct from 'true'::jsonb)
           or (v_record.room_keys > 0 and (v_returned -> 'keys') is distinct from 'true'::jsonb)
           or (v_record.other_items <> '' and (v_returned -> 'other') is distinct from 'true'::jsonb) then
          raise exception 'Confirma la devolución de todo el inventario entregado.' using errcode = 'PT409';
        end if;
        update terranova.stay_records set returned_by = v_actor.id, returned_name = v_actor.name, returned_at = now()
          where stay_id = v_stay.id;
      end if;
      v_result := public.terranova_operations('check_out', p_token, jsonb_build_object(
        'mode', v_mode, 'requestId', gen_random_uuid(), 'stayId', v_stay.id, 'payment', v_data -> 'payment'));

    else
      if jsonb_typeof(v_data -> 'lines') is distinct from 'array' then
        raise exception 'Agrega entre 1 y 30 consumos.' using errcode = 'PT400';
      end if;
      if jsonb_array_length(v_data -> 'lines') not between 1 and 30 then
        raise exception 'Agrega entre 1 y 30 consumos.' using errcode = 'PT400';
      end if;
      for v_line in select value from jsonb_array_elements(v_data -> 'lines') loop
        if jsonb_typeof(v_line) <> 'object' then
          raise exception 'Un consumo no es válido.' using errcode = 'PT400';
        end if;
        if v_line ? 'itemId' then
          -- Catálogo: precio y existencias los valida la operación publicada.
          perform public.terranova_operations('consume', p_token, jsonb_build_object(
            'mode', v_mode, 'requestId', gen_random_uuid(), 'stayId', v_stay.id, 'itemId', v_line -> 'itemId',
            'quantity', v_line -> 'quantity', 'expectedPrice', v_line -> 'expectedPrice'));
        else
          perform public.terranova_cash('charge_add', p_token, jsonb_build_object(
            'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_stay.folio_id,
            'concept', v_line -> 'description', 'amount', v_line -> 'amount'));
        end if;
        if (v_line -> 'paid') = 'true'::jsonb then
          select id, amount into v_charge_id, v_amount from terranova.cash_charges
            where folio_id = v_stay.folio_id order by id desc limit 1;
          insert into terranova.reception_paid_charges (charge_id) values (v_charge_id);
          v_total := v_total + v_amount;
        end if;
      end loop;
      -- El valor cobrado lo calcula el servidor: la suma de las líneas marcadas como pago inmediato.
      if v_total > 0 then
        if jsonb_typeof(v_data -> 'payment') is distinct from 'object' then
          raise exception 'Indica el medio del pago inmediato.' using errcode = 'PT400';
        end if;
        perform public.terranova_cash('payment_add', p_token, jsonb_build_object(
          'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_stay.folio_id, 'kind', 'payment',
          'shiftId', v_data -> 'payment' -> 'shiftId',
          'lines', jsonb_build_array(jsonb_build_object('method', v_data -> 'payment' -> 'method',
            'reference', v_data -> 'payment' -> 'reference', 'amount', v_total))));
      end if;
      v_result := jsonb_build_object('ok', true, 'id', v_stay.id, 'folioId', v_stay.folio_id);
    end if;
  end if;

  insert into terranova.operation_requests (request_id, actor_id, mode, op, payload_hash, result)
  values (v_request, v_actor.id, v_mode, 'reception_' || p_op, v_payload_hash, v_result);
  return v_result;
end $$;

revoke all on function public.terranova_reception(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_reception(text, text, jsonb) to service_role;
revoke all on function terranova.stay_record_guard(), terranova.stay_guard_return()
  from public, anon, authenticated, service_role;
