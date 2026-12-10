-- Hotel Terranova: caja por turno y folios manuales (primera fase).
-- Requiere 20261209123000_team.sql. Acceso exclusivo mediante public.terranova_cash (solo service_role).
-- Cada registro queda marcado con el modo del servidor ('example' o 'real') y los modos no se mezclan.

-- ---------- Configuración del modo ----------
create table terranova.cash_config (
  id boolean primary key default true check (id),
  mode text not null default 'example' check (mode in ('example', 'real'))
);
insert into terranova.cash_config default values;

-- ---------- Tablas ----------
create table terranova.cash_shifts (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  opened_by integer not null references terranova.staff (id) on delete restrict,
  opened_name text not null,
  opened_at timestamptz not null default now(),
  business_date date not null default (now() at time zone 'America/Bogota')::date,
  opening_amount bigint not null check (opening_amount between 0 and 1000000000),
  closed_by integer references terranova.staff (id) on delete restrict,
  closed_name text,
  closed_at timestamptz,
  closing_note text,
  summary jsonb,
  unique (id, mode),
  check ((closed_at is null) = (summary is null))
);
-- Una caja física: como máximo un turno abierto.
create unique index cash_one_open_shift on terranova.cash_shifts ((true)) where closed_at is null;

create table terranova.cash_folios (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  reference text not null check (char_length(reference) between 2 and 60),
  label text not null check (char_length(label) between 2 and 80),
  created_by integer not null references terranova.staff (id) on delete restrict,
  created_name text not null,
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  settled_name text,
  unique (id, mode)
);
create unique index cash_folio_reference on terranova.cash_folios (mode, lower(reference));

create table terranova.cash_charges (
  id integer generated always as identity primary key,
  mode text not null,
  folio_id integer not null,
  concept text not null check (char_length(concept) between 3 and 120),
  amount bigint not null check (amount between 1 and 1000000000),
  actor_id integer not null references terranova.staff (id) on delete restrict,
  actor_name text not null,
  created_at timestamptz not null default now(),
  foreign key (folio_id, mode) references terranova.cash_folios (id, mode)
);
create index cash_charges_folio_idx on terranova.cash_charges (folio_id);

-- Una fila por medio de pago. No se guardan datos de tarjetas, solo la referencia del comprobante.
create table terranova.cash_payments (
  id integer generated always as identity primary key,
  mode text not null,
  folio_id integer not null,
  shift_id integer not null,
  kind text not null check (kind in ('payment', 'advance')),
  method text not null check (method in ('cash', 'card', 'transfer')),
  amount bigint not null check (amount between 1 and 1000000000),
  reference text not null default '' check (char_length(reference) <= 60),
  actor_id integer not null references terranova.staff (id) on delete restrict,
  actor_name text not null,
  created_at timestamptz not null default now(),
  check (method = 'cash' or char_length(reference) >= 3),
  foreign key (folio_id, mode) references terranova.cash_folios (id, mode),
  foreign key (shift_id, mode) references terranova.cash_shifts (id, mode)
);
create index cash_payments_folio_idx on terranova.cash_payments (folio_id);
create index cash_payments_shift_idx on terranova.cash_payments (shift_id);

-- Entradas de fondo y salidas de efectivo (egreso a un tercero o retiro a caja fuerte).
create table terranova.cash_movements (
  id integer generated always as identity primary key,
  mode text not null,
  shift_id integer not null,
  kind text not null check (kind in ('fund_in', 'expense', 'safe_drop')),
  amount bigint not null check (amount between 1 and 1000000000),
  reason text not null check (char_length(reason) between 5 and 200),
  status text not null check (status in ('pending', 'done', 'rejected')),
  actor_id integer not null references terranova.staff (id) on delete restrict,
  actor_name text not null,
  created_at timestamptz not null default now(),
  decided_by integer references terranova.staff (id) on delete restrict,
  decided_name text,
  decided_at timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 200),
  foreign key (shift_id, mode) references terranova.cash_shifts (id, mode)
);
create index cash_movements_shift_idx on terranova.cash_movements (shift_id);

create table terranova.cash_requests (
  request_id uuid primary key,
  actor_id integer not null references terranova.staff (id) on delete restrict,
  mode text not null check (mode in ('example', 'real')),
  op text not null,
  payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
  result jsonb not null,
  created_at timestamptz not null default now()
);

alter table terranova.cash_config enable row level security;
alter table terranova.cash_shifts enable row level security;
alter table terranova.cash_folios enable row level security;
alter table terranova.cash_charges enable row level security;
alter table terranova.cash_payments enable row level security;
alter table terranova.cash_movements enable row level security;
alter table terranova.cash_requests enable row level security;
revoke all on table terranova.cash_config, terranova.cash_shifts, terranova.cash_folios, terranova.cash_charges,
  terranova.cash_payments, terranova.cash_movements, terranova.cash_requests
  from public, anon, authenticated, service_role;
revoke all on all sequences in schema terranova from public, anon, authenticated, service_role;

-- ---------- Protecciones ----------
create function terranova.cash_guard_closed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.closed_at is not null then
    raise exception 'Un turno de caja cerrado no puede modificarse.' using errcode = 'PT409';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger cash_shift_closed before update or delete on terranova.cash_shifts
  for each row execute function terranova.cash_guard_closed();

create function terranova.cash_guard_mode() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
  if new.mode <> old.mode and exists (select 1 from terranova.cash_shifts where closed_at is null) then
    raise exception 'Cierra el turno de caja antes de cambiar el modo.' using errcode = 'PT409';
  end if;
  return new;
end $$;
create trigger cash_mode_change before update on terranova.cash_config
  for each row execute function terranova.cash_guard_mode();

-- ---------- Ayudantes privados ----------
create function terranova.jmoney(p_data jsonb, p_key text, p_label text, p_min bigint default 1) returns bigint
language plpgsql immutable set search_path = '' as $$
declare v jsonb := p_data -> p_key; n numeric;
begin
  if v is null or jsonb_typeof(v) <> 'number' then
    raise exception '% no es válido.', p_label using errcode = 'PT400';
  end if;
  n := (v #>> '{}')::numeric;
  if n <> trunc(n) or n < p_min or n > 1000000000 then
    raise exception '% debe ser un valor entero en pesos entre % y 1.000.000.000.', p_label, p_min using errcode = 'PT400';
  end if;
  return n::bigint;
end $$;

create function terranova.cash_time(p_at timestamptz) returns text
language sql stable set search_path = '' as $$
  select to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;

create function terranova.cash_summary(p_shift integer) returns jsonb
language sql stable set search_path = '' as $$
  with p as (
    select coalesce(sum(amount) filter (where method = 'cash'), 0) as cash,
           coalesce(sum(amount) filter (where method = 'card'), 0) as card,
           coalesce(sum(amount) filter (where method = 'transfer'), 0) as transfer
    from terranova.cash_payments where shift_id = p_shift
  ), m as (
    select coalesce(sum(amount) filter (where kind = 'fund_in' and status = 'done'), 0) as fund_in,
           coalesce(sum(amount) filter (where kind = 'expense' and status = 'done'), 0) as expenses,
           coalesce(sum(amount) filter (where kind = 'safe_drop' and status = 'done'), 0) as safe_drops,
           count(*) filter (where status = 'pending') as pending
    from terranova.cash_movements where shift_id = p_shift
  )
  select jsonb_build_object(
    'opening', s.opening_amount, 'cashPayments', p.cash, 'cardPayments', p.card, 'transferPayments', p.transfer,
    'fundIn', m.fund_in, 'expenses', m.expenses, 'safeDrops', m.safe_drops, 'pending', m.pending,
    'expected', s.opening_amount + p.cash + m.fund_in - m.expenses - m.safe_drops)
  from terranova.cash_shifts s, p, m where s.id = p_shift;
$$;

create function terranova.cash_shift_json(s terranova.cash_shifts, p_actor terranova.staff) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'example', s.mode = 'example', 'openedName', s.opened_name,
    'openedAt', terranova.cash_time(s.opened_at), 'businessDate', to_char(s.business_date, 'YYYY-MM-DD'),
    'closedName', s.closed_name, 'closedAt', terranova.cash_time(s.closed_at), 'closingNote', s.closing_note,
    'mine', s.opened_by = p_actor.id,
    'summary', case when p_actor.role = 'admin' or s.opened_by = p_actor.id
      then coalesce(s.summary, terranova.cash_summary(s.id)) end);
$$;

create function terranova.cash_balance(p_folio integer) returns bigint
language sql stable set search_path = '' as $$
  select (coalesce((select sum(amount) from terranova.cash_charges where folio_id = p_folio), 0)
        - coalesce((select sum(amount) from terranova.cash_payments where folio_id = p_folio), 0))::bigint;
$$;

create function terranova.cash_folio_json(f terranova.cash_folios) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', f.id, 'example', f.mode = 'example', 'reference', f.reference, 'label', f.label,
    'createdName', f.created_name, 'createdAt', terranova.cash_time(f.created_at),
    'settledName', f.settled_name, 'settledAt', terranova.cash_time(f.settled_at),
    'balance', terranova.cash_balance(f.id));
$$;

-- ---------- RPC único de caja ----------
create function public.terranova_cash(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_mode text;
  v_shift terranova.cash_shifts;
  v_folio terranova.cash_folios;
  v_move terranova.cash_movements;
  v_request uuid;
  v_previous terranova.cash_requests;
  v_payload_hash text;
  v_result jsonb;
  v_line jsonb;
  v_id integer;
  v_amount bigint;
  v_total bigint := 0;
  v_text text;
  v_reference text;
  v_kind text;
  v_method text;
  v_summary jsonb;
begin
  if p_op is null or p_op not in ('overview', 'folio', 'shift_report', 'shift_open', 'shift_close', 'folio_open',
      'charge_add', 'payment_add', 'folio_settle', 'fund_in', 'outflow_request', 'outflow_decide') then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;

  -- Mismo orden de bloqueos en todas las operaciones: permisos del personal y luego caja.
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  if v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para usar la caja.' using errcode = 'PT403';
  end if;

  if p_op in ('overview', 'folio', 'shift_report') then
    select mode into v_mode from terranova.cash_config;

    if p_op = 'overview' then
      select * into v_shift from terranova.cash_shifts where closed_at is null and mode = v_mode;
      v_result := jsonb_build_object('example', v_mode = 'example',
        'current', case when v_shift.id is not null then terranova.cash_shift_json(v_shift, v_actor) end);
      return v_result || jsonb_build_object(
        'shifts', (select coalesce(jsonb_agg(terranova.cash_shift_json(s, v_actor) order by s.id desc), '[]'::jsonb)
          from terranova.cash_shifts s where s.id in (
            select id from terranova.cash_shifts
            where mode = v_mode and (v_actor.role = 'admin' or opened_by = v_actor.id)
            order by id desc limit 30)),
        'folios', (select coalesce(jsonb_agg(terranova.cash_folio_json(f) order by (f.settled_at is not null), f.id desc), '[]'::jsonb)
          from terranova.cash_folios f where f.id in (
            select id from terranova.cash_folios where mode = v_mode
            order by (settled_at is not null), id desc limit 100)),
        'requests', (select coalesce(jsonb_agg(jsonb_build_object(
              'id', q.id, 'shiftId', q.shift_id, 'kind', q.kind, 'amount', q.amount, 'reason', q.reason,
              'status', q.status, 'actorName', q.actor_name, 'createdAt', terranova.cash_time(q.created_at),
              'decidedName', q.decided_name, 'decidedAt', terranova.cash_time(q.decided_at),
              'decisionNote', q.decision_note) order by (q.status <> 'pending'), q.id desc), '[]'::jsonb)
          from (
            select m.* from terranova.cash_movements m join terranova.cash_shifts s on s.id = m.shift_id
            where m.mode = v_mode and m.kind <> 'fund_in' and (v_actor.role = 'admin' or s.opened_by = v_actor.id)
            order by (m.status <> 'pending'), m.id desc limit 30) q));
    end if;

    v_id := terranova.jint(v_data, 'id', 'El registro');
    if p_op = 'folio' then
      select * into v_folio from terranova.cash_folios where id = v_id and mode = v_mode;
      if not found then
        raise exception 'Folio no encontrado.' using errcode = 'PT404';
      end if;
      return jsonb_build_object('example', v_mode = 'example', 'folio', terranova.cash_folio_json(v_folio),
        'entries', (select coalesce(jsonb_agg(to_jsonb(q) - 'at' || jsonb_build_object('createdAt', terranova.cash_time(q.at))
              order by q.at, q.type, q.id), '[]'::jsonb)
          from (
            select * from (
              select 'charge' as type, id, concept as detail, null::text as method, amount, actor_name as "actorName", created_at as at
              from terranova.cash_charges where folio_id = v_id
              union all
              select kind, id, reference, method, amount, actor_name, created_at
              from terranova.cash_payments where folio_id = v_id
            ) e order by at desc limit 500) q));
    end if;

    select * into v_shift from terranova.cash_shifts where id = v_id and mode = v_mode;
    if not found or (v_actor.role <> 'admin' and v_shift.opened_by <> v_actor.id) then
      raise exception 'Turno de caja no encontrado.' using errcode = 'PT404';
    end if;
    return jsonb_build_object('example', v_mode = 'example', 'shift', terranova.cash_shift_json(v_shift, v_actor),
      'entries', (select coalesce(jsonb_agg(to_jsonb(q) - 'at' || jsonb_build_object('createdAt', terranova.cash_time(q.at))
            order by q.at, q.type, q.id), '[]'::jsonb)
        from (
          select p.kind as type, p.id, f.reference || ' · ' || f.label as detail, p.method, p.reference, p.amount,
                 'done' as status, p.actor_name as "actorName", null::text as "decidedName", null::text as "decidedAt",
                 null::text as "decisionNote", p.created_at as at
          from terranova.cash_payments p join terranova.cash_folios f on f.id = p.folio_id where p.shift_id = v_id
          union all
          select kind, id, reason, 'cash', '', amount, status, actor_name, decided_name,
                 terranova.cash_time(decided_at), decision_note, created_at
          from terranova.cash_movements where shift_id = v_id
        ) q));
  end if;

  -- ===== Mutaciones: serializadas e idempotentes =====
  perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
  select mode into v_mode from terranova.cash_config;
  -- Un cambio de modo invalida formularios y reintentos del modo anterior.
  if v_data ->> 'mode' is distinct from v_mode then
    raise exception 'El modo de caja cambió. Actualiza la página.' using errcode = 'PT409';
  end if;
  v_request := terranova.juuid(v_data, 'requestId');
  v_payload_hash := encode(sha256(convert_to((v_data - 'requestId')::text, 'UTF8')), 'hex');
  select * into v_previous from terranova.cash_requests where request_id = v_request;
  if found then
    if v_previous.actor_id <> v_actor.id or v_previous.mode <> v_mode
       or v_previous.op <> p_op or v_previous.payload_hash <> v_payload_hash then
      raise exception 'La clave de la operación ya se usó con otros datos.' using errcode = 'PT409';
    end if;
    return v_previous.result;
  end if;

  if p_op = 'shift_open' then
    v_amount := terranova.jmoney(v_data, 'openingAmount', 'El fondo contado', 0);
    if exists (select 1 from terranova.cash_shifts where closed_at is null) then
      raise exception 'Ya hay un turno de caja abierto.' using errcode = 'PT409';
    end if;
    insert into terranova.cash_shifts (mode, opened_by, opened_name, opening_amount)
    values (v_mode, v_actor.id, v_actor.name, v_amount) returning id into v_id;

  elsif p_op = 'folio_open' then
    v_reference := terranova.jtext(v_data, 'reference', 'La referencia de reserva o estadía', 2, 60);
    v_text := terranova.jtext(v_data, 'label', 'El huésped o habitación', 2, 80);
    if exists (select 1 from terranova.cash_folios
               where mode = v_mode and lower(reference) = lower(v_reference)) then
      raise exception 'Ya existe un folio con esa referencia.' using errcode = 'PT409';
    end if;
    insert into terranova.cash_folios (mode, reference, label, created_by, created_name)
    values (v_mode, v_reference, v_text, v_actor.id, v_actor.name) returning id into v_id;

  elsif p_op in ('charge_add', 'payment_add', 'folio_settle') then
    v_id := terranova.jint(v_data, 'folioId', 'El folio');
    select * into v_folio from terranova.cash_folios where id = v_id and mode = v_mode;
    if not found then
      raise exception 'Folio no encontrado.' using errcode = 'PT404';
    end if;
    if v_folio.settled_at is not null then
      raise exception 'El folio ya está liquidado.' using errcode = 'PT409';
    end if;

    if p_op = 'charge_add' then
      v_text := terranova.jtext(v_data, 'concept', 'El concepto', 3, 120);
      v_amount := terranova.jmoney(v_data, 'amount', 'El cargo');
      insert into terranova.cash_charges (mode, folio_id, concept, amount, actor_id, actor_name)
      values (v_mode, v_id, v_text, v_amount, v_actor.id, v_actor.name);

    elsif p_op = 'folio_settle' then
      if terranova.cash_balance(v_id) <> 0 then
        raise exception 'El folio solo puede liquidarse con saldo cero.' using errcode = 'PT409';
      end if;
      update terranova.cash_folios set settled_at = now(), settled_name = v_actor.name where id = v_id;

    else
      select * into v_shift from terranova.cash_shifts
        where id = terranova.jint(v_data, 'shiftId', 'El turno') and mode = v_mode and closed_at is null;
      if not found then
        raise exception 'Ese turno de caja no está abierto.' using errcode = 'PT409';
      end if;
      if v_actor.role <> 'admin' and v_shift.opened_by <> v_actor.id then
        raise exception 'El turno abierto pertenece a otra persona.' using errcode = 'PT403';
      end if;
      v_kind := v_data ->> 'kind';
      if v_kind is null or v_kind not in ('payment', 'advance') then
        raise exception 'Indica si es un pago o un anticipo.' using errcode = 'PT400';
      end if;
      if jsonb_typeof(v_data -> 'lines') is distinct from 'array' then
        raise exception 'Agrega entre 1 y 10 medios de pago.' using errcode = 'PT400';
      end if;
      if jsonb_array_length(v_data -> 'lines') not between 1 and 10 then
        raise exception 'Agrega entre 1 y 10 medios de pago.' using errcode = 'PT400';
      end if;
      -- El saldo se lee antes de insertar; un error en cualquier línea revierte toda la transacción.
      v_amount := terranova.cash_balance(v_id);
      for v_line in select value from jsonb_array_elements(v_data -> 'lines') loop
        v_method := v_line ->> 'method';
        if v_method is null or v_method not in ('cash', 'card', 'transfer') then
          raise exception 'El medio de pago no es válido.' using errcode = 'PT400';
        end if;
        v_reference := terranova.jtext(v_line, 'reference', 'La referencia del pago',
          case when v_method = 'cash' then 0 else 3 end, 60);
        -- Rechaza números completos de tarjeta escritos como referencia.
        if v_method = 'card' and regexp_replace(v_reference, '[\s-]', '', 'g') ~ '[0-9]{13,19}' then
          raise exception 'Escribe el número del comprobante, nunca el de la tarjeta.' using errcode = 'PT400';
        end if;
        insert into terranova.cash_payments (mode, folio_id, shift_id, kind, method, amount, reference, actor_id, actor_name)
        values (v_mode, v_id, v_shift.id, v_kind, v_method, terranova.jmoney(v_line, 'amount', 'El pago'),
          v_reference, v_actor.id, v_actor.name);
        v_total := v_total + terranova.jmoney(v_line, 'amount', 'El pago');
      end loop;
      if v_kind = 'payment' and v_total > v_amount then
        raise exception 'El pago supera el saldo pendiente. Registra el excedente como anticipo.' using errcode = 'PT409';
      end if;
    end if;

  elsif p_op = 'outflow_decide' then
    perform terranova.require_admin(v_actor);
    v_id := terranova.jint(v_data, 'id', 'La solicitud');
    select * into v_move from terranova.cash_movements where id = v_id and mode = v_mode and kind <> 'fund_in';
    if not found then
      raise exception 'Solicitud no encontrada.' using errcode = 'PT404';
    end if;
    if v_move.status <> 'pending' then
      raise exception 'La solicitud ya fue decidida.' using errcode = 'PT409';
    end if;
    if not exists (select 1 from terranova.cash_shifts where id = v_move.shift_id and closed_at is null) then
      raise exception 'Ese turno de caja no está abierto.' using errcode = 'PT409';
    end if;
    if terranova.jbool(v_data, 'approve') then
      if v_move.amount > (terranova.cash_summary(v_move.shift_id) ->> 'expected')::bigint then
        raise exception 'No hay efectivo suficiente en caja.' using errcode = 'PT409';
      end if;
      v_text := 'done';
    else
      v_text := 'rejected';
    end if;
    v_reference := terranova.jtext(v_data, 'decisionNote', 'El motivo del rechazo',
      case when v_text = 'rejected' then 5 else 0 end, 200);
    update terranova.cash_movements
      set status = v_text, decided_by = v_actor.id, decided_name = v_actor.name,
          decided_at = now(), decision_note = v_reference
      where id = v_id;

  else
    -- shift_close, fund_in y outflow_request actúan sobre el turno abierto indicado.
    select * into v_shift from terranova.cash_shifts
      where id = terranova.jint(v_data, 'shiftId', 'El turno') and mode = v_mode and closed_at is null;
    if not found then
      raise exception 'Ese turno de caja no está abierto.' using errcode = 'PT409';
    end if;
    if v_actor.role <> 'admin' and v_shift.opened_by <> v_actor.id then
      raise exception 'El turno abierto pertenece a otra persona.' using errcode = 'PT403';
    end if;
    v_id := v_shift.id;
    v_summary := terranova.cash_summary(v_shift.id);

    if p_op = 'shift_close' then
      v_amount := terranova.jmoney(v_data, 'countedAmount', 'El efectivo contado', 0);
      if (v_summary ->> 'pending')::integer > 0 then
        raise exception 'Administración debe decidir las salidas pendientes antes del cierre.' using errcode = 'PT409';
      end if;
      v_total := v_amount - (v_summary ->> 'expected')::bigint;
      v_text := terranova.jtext(v_data, 'note', 'La justificación', 0, 300);
      if v_total <> 0 and char_length(v_text) < 5 then
        raise exception 'Justifica la diferencia de caja (mínimo 5 caracteres).' using errcode = 'PT400';
      end if;
      update terranova.cash_shifts
        set closed_by = v_actor.id, closed_name = v_actor.name, closed_at = now(), closing_note = v_text,
            summary = v_summary || jsonb_build_object('counted', v_amount, 'difference', v_total)
        where id = v_shift.id;
    else
      v_amount := terranova.jmoney(v_data, 'amount', 'El valor');
      v_text := terranova.jtext(v_data, 'reason', 'El motivo', 5, 200);
      if p_op = 'fund_in' then
        perform terranova.require_admin(v_actor);
        v_kind := 'fund_in';
      else
        v_kind := v_data ->> 'kind';
        if v_kind is null or v_kind not in ('expense', 'safe_drop') then
          raise exception 'El tipo de salida no es válido.' using errcode = 'PT400';
        end if;
        if v_amount > (v_summary ->> 'expected')::bigint then
          raise exception 'No hay efectivo suficiente en caja.' using errcode = 'PT409';
        end if;
      end if;
      insert into terranova.cash_movements (mode, shift_id, kind, amount, reason, status, actor_id, actor_name)
      values (v_mode, v_shift.id, v_kind, v_amount, v_text,
        case when v_kind = 'fund_in' then 'done' else 'pending' end, v_actor.id, v_actor.name)
      returning id into v_id;
    end if;
  end if;

  v_result := jsonb_build_object('ok', true, 'id', v_id, 'example', v_mode = 'example');
  insert into terranova.cash_requests (request_id, actor_id, mode, op, payload_hash, result)
  values (v_request, v_actor.id, v_mode, p_op, v_payload_hash, v_result);
  return v_result;
end $$;

revoke all on function public.terranova_cash(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_cash(text, text, jsonb) to service_role;
revoke all on all functions in schema terranova from public, anon, authenticated, service_role;
