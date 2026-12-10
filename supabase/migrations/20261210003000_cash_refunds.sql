-- Hotel Terranova: devoluciones manuales, cobros del día y saldos pendientes.
-- Aditiva. Requiere 20261209235500_cash_folios.sql. No modifica registros existentes.
-- public.terranova_cash_v2 agrega las devoluciones y delega lo demás en public.terranova_cash.

-- Relaciones compuestas: una devolución solo puede apuntar a un cobro o cargo de su misma cuenta y modo.
alter table terranova.cash_payments add constraint cash_payments_account_key unique (id, folio_id, mode);
alter table terranova.cash_charges add constraint cash_charges_account_key unique (id, folio_id, mode);

-- 'credit': devuelve saldo a favor. 'adjustment': descuenta un cargo y devuelve ese mismo valor.
create table terranova.cash_refunds (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  folio_id integer not null,
  payment_id integer not null,
  charge_id integer,
  shift_id integer not null,
  kind text not null check (kind in ('credit', 'adjustment')),
  method text not null check (method in ('cash', 'card', 'transfer')),
  amount bigint not null check (amount between 1 and 1000000000),
  reason text not null check (char_length(reason) between 5 and 200),
  status text not null default 'pending' check (status in ('pending', 'done', 'rejected')),
  reference text not null default '' check (char_length(reference) <= 60),
  actor_id integer not null references terranova.staff (id) on delete restrict,
  actor_name text not null,
  created_at timestamptz not null default now(),
  decided_by integer references terranova.staff (id) on delete restrict,
  decided_name text,
  decided_at timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 200),
  check ((kind = 'adjustment') = (charge_id is not null)),
  check (status <> 'done' or method = 'cash' or char_length(reference) >= 3),
  foreign key (folio_id, mode) references terranova.cash_folios (id, mode),
  foreign key (payment_id, folio_id, mode) references terranova.cash_payments (id, folio_id, mode),
  foreign key (charge_id, folio_id, mode) references terranova.cash_charges (id, folio_id, mode),
  foreign key (shift_id, mode) references terranova.cash_shifts (id, mode)
);
create index cash_refunds_folio_idx on terranova.cash_refunds (folio_id);
create index cash_refunds_shift_idx on terranova.cash_refunds (shift_id);
create index cash_refunds_payment_idx on terranova.cash_refunds (payment_id);

alter table terranova.cash_refunds enable row level security;
revoke all on table terranova.cash_refunds from public, anon, authenticated, service_role;
revoke all on all sequences in schema terranova from public, anon, authenticated, service_role;

-- Cargo neto, abonado neto y saldo. Solo cuentan las devoluciones confirmadas.
create function terranova.cash_account_totals(p_folio integer) returns jsonb
language sql stable set search_path = '' as $$
  with c as (select coalesce(sum(amount), 0) as v from terranova.cash_charges where folio_id = p_folio),
  p as (select coalesce(sum(amount), 0) as v from terranova.cash_payments where folio_id = p_folio),
  r as (
    select coalesce(sum(amount), 0) as v,
           coalesce(sum(amount) filter (where kind = 'adjustment'), 0) as adjusted
    from terranova.cash_refunds where folio_id = p_folio and status = 'done'
  )
  select jsonb_build_object(
    'charged', c.v - r.adjusted, 'paid', p.v - r.v, 'adjusted', r.adjusted, 'refunded', r.v,
    'balance', (c.v - r.adjusted) - (p.v - r.v))
  from c, p, r;
$$;

create or replace function terranova.cash_balance(p_folio integer) returns bigint
language sql stable set search_path = '' as $$
  select (terranova.cash_account_totals(p_folio) ->> 'balance')::bigint;
$$;

-- El arqueo descuenta las devoluciones en efectivo; las pendientes impiden el cierre.
create or replace function terranova.cash_summary(p_shift integer) returns jsonb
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
  ), r as (
    select coalesce(sum(amount) filter (where method = 'cash' and status = 'done'), 0) as cash,
           coalesce(sum(amount) filter (where method = 'card' and status = 'done'), 0) as card,
           coalesce(sum(amount) filter (where method = 'transfer' and status = 'done'), 0) as transfer,
           count(*) filter (where status = 'pending') as pending
    from terranova.cash_refunds where shift_id = p_shift
  )
  select jsonb_build_object(
    'opening', s.opening_amount, 'cashPayments', p.cash, 'cardPayments', p.card, 'transferPayments', p.transfer,
    'fundIn', m.fund_in, 'expenses', m.expenses, 'safeDrops', m.safe_drops, 'pending', m.pending + r.pending,
    'cashRefunds', r.cash, 'cardRefunds', r.card, 'transferRefunds', r.transfer,
    'expected', s.opening_amount + p.cash + m.fund_in - m.expenses - m.safe_drops - r.cash)
  from terranova.cash_shifts s, p, m, r where s.id = p_shift;
$$;

-- Cobros y devoluciones confirmadas de hoy (Bogotá). Recepción: solo sus turnos.
create function terranova.cash_today(p_mode text, p_actor terranova.staff) returns jsonb
language sql stable set search_path = '' as $$
  with d as (select (now() at time zone 'America/Bogota')::date as day),
  e as (
    select p.kind as type, p.id, p.folio_id, p.method, p.amount, p.reference, p.actor_name, p.created_at as at
    from terranova.cash_payments p join terranova.cash_shifts s on s.id = p.shift_id, d
    where p.mode = p_mode and (p_actor.role = 'admin' or s.opened_by = p_actor.id)
      and (p.created_at at time zone 'America/Bogota')::date = d.day
    union all
    select 'refund', r.id, r.folio_id, r.method, r.amount, r.reference, r.decided_name, r.decided_at
    from terranova.cash_refunds r join terranova.cash_shifts s on s.id = r.shift_id, d
    where r.mode = p_mode and r.status = 'done' and (p_actor.role = 'admin' or s.opened_by = p_actor.id)
      and (r.decided_at at time zone 'America/Bogota')::date = d.day
  ), t as (
    select coalesce(sum(amount) filter (where type <> 'refund'), 0) as total,
           coalesce(sum(amount) filter (where type <> 'refund' and method = 'cash'), 0) as cash,
           coalesce(sum(amount) filter (where type <> 'refund' and method = 'card'), 0) as card,
           coalesce(sum(amount) filter (where type <> 'refund' and method = 'transfer'), 0) as transfer,
           coalesce(sum(amount) filter (where type = 'refund'), 0) as refunded,
           count(*) as count
    from e
  )
  select jsonb_build_object(
    'date', to_char(d.day, 'YYYY-MM-DD'), 'total', t.total, 'cash', t.cash, 'card', t.card,
    'transfer', t.transfer, 'refunded', t.refunded, 'count', t.count,
    'entries', (select coalesce(jsonb_agg(jsonb_build_object(
          'type', q.type, 'id', q.id, 'folioId', q.folio_id, 'detail', f.reference || ' · ' || f.label,
          'method', q.method, 'amount', q.amount, 'reference', q.reference, 'actorName', q.actor_name,
          'createdAt', terranova.cash_time(q.at)) order by q.at desc, q.id desc), '[]'::jsonb)
      from (select * from e order by at desc, id desc limit 100) q
      join terranova.cash_folios f on f.id = q.folio_id))
  from d, t;
$$;

-- Saldos por cobrar de todas las cuentas abiertas; la lista muestra las 100 mayores.
create function terranova.cash_receivables(p_mode text) returns jsonb
language sql stable set search_path = '' as $$
  with a as (
    select f.id, f.reference, f.label, terranova.cash_balance(f.id) as balance
    from terranova.cash_folios f where f.mode = p_mode and f.settled_at is null
  ), o as (select * from a where balance > 0)
  select jsonb_build_object(
    'count', (select count(*) from o),
    'total', (select coalesce(sum(balance), 0) from o),
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', q.id, 'reference', q.reference, 'label', q.label, 'balance', q.balance)
          order by q.balance desc, q.id), '[]'::jsonb)
      from (select * from o order by balance desc, id limit 100) q));
$$;

create function public.terranova_cash_v2(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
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
  v_payment terranova.cash_payments;
  v_charge terranova.cash_charges;
  v_refund terranova.cash_refunds;
  v_request uuid;
  v_previous terranova.cash_requests;
  v_payload_hash text;
  v_result jsonb;
  v_id integer;
  v_amount bigint;
  v_used bigint;
  v_kind text;
  v_status text;
  v_text text;
  v_reference text := '';
begin
  -- Búsqueda en todo el historial, abiertas y cerradas. strpos compara texto literal: % y _ no son comodines.
  if p_op = 'folio_search' then
    v_actor := terranova.auth_session(p_token, false);
    if v_actor.role not in ('admin', 'reception') then
      raise exception 'No tienes permiso para usar la caja.' using errcode = 'PT403';
    end if;
    v_text := terranova.jtext(v_data, 'q', 'La búsqueda', 1, 80);
    select mode into v_mode from terranova.cash_config;
    -- Se lee una fila de más para saber si quedaron coincidencias fuera del límite de 50.
    with found_rows as (
      select f as folio, row_number() over (order by (f.settled_at is not null), f.id desc) as n
      from terranova.cash_folios f
      where f.mode = v_mode
        and (strpos(lower(f.reference), lower(v_text)) > 0 or strpos(lower(f.label), lower(v_text)) > 0)
      order by n limit 51
    )
    select jsonb_build_object('example', v_mode = 'example', 'more', count(*) > 50,
        'folios', coalesce(jsonb_agg(terranova.cash_folio_json(folio) || terranova.cash_account_totals((folio).id) order by n)
          filter (where n <= 50), '[]'::jsonb))
      into v_result from found_rows;
    return v_result;
  end if;

  if p_op is null or p_op not in ('refund_request', 'refund_decide') then
    -- La función base valida sesión, rol, ámbito y datos.
    v_result := public.terranova_cash(p_op, p_token, p_data);
    if p_op not in ('overview', 'folio', 'shift_report') then
      return v_result;
    end if;
    v_actor := terranova.auth_session(p_token, false);
    v_mode := case when (v_result ->> 'example')::boolean then 'example' else 'real' end;

    if p_op = 'overview' then
      return v_result || jsonb_build_object(
        'today', terranova.cash_today(v_mode, v_actor),
        'receivables', terranova.cash_receivables(v_mode),
        'folios', (select coalesce(jsonb_agg(e.item || terranova.cash_account_totals((e.item ->> 'id')::integer) order by e.n), '[]'::jsonb)
          from jsonb_array_elements(v_result -> 'folios') with ordinality as e(item, n)),
        'refunds', (select coalesce(jsonb_agg(jsonb_build_object(
              'id', q.id, 'shiftId', q.shift_id, 'folioId', q.folio_id, 'account', f.reference || ' · ' || f.label,
              'kind', q.kind, 'method', q.method, 'amount', q.amount, 'reason', q.reason, 'status', q.status,
              'reference', q.reference, 'actorName', q.actor_name, 'createdAt', terranova.cash_time(q.created_at),
              'decidedName', q.decided_name, 'decidedAt', terranova.cash_time(q.decided_at),
              'decisionNote', q.decision_note) order by (q.status <> 'pending'), q.id desc), '[]'::jsonb)
          from (
            select r.* from terranova.cash_refunds r join terranova.cash_shifts s on s.id = r.shift_id
            where r.mode = v_mode and (v_actor.role = 'admin' or s.opened_by = v_actor.id)
            order by (r.status <> 'pending'), r.id desc limit 50) q
          join terranova.cash_folios f on f.id = q.folio_id));
    end if;

    v_id := terranova.jint(v_data, 'id', 'El registro');
    if p_op = 'folio' then
      return v_result || jsonb_build_object(
        'folio', (v_result -> 'folio') || terranova.cash_account_totals(v_id),
        -- Disponible = original menos devoluciones pendientes y confirmadas.
        'payments', (select coalesce(jsonb_agg(jsonb_build_object(
              'id', p.id, 'kind', p.kind, 'method', p.method, 'amount', p.amount, 'reference', p.reference,
              'createdAt', terranova.cash_time(p.created_at),
              'available', p.amount - coalesce((select sum(amount) from terranova.cash_refunds
                where payment_id = p.id and status <> 'rejected'), 0)) order by p.id), '[]'::jsonb)
          from terranova.cash_payments p where p.folio_id = v_id),
        'charges', (select coalesce(jsonb_agg(jsonb_build_object(
              'id', c.id, 'concept', c.concept, 'amount', c.amount,
              'available', c.amount - coalesce((select sum(amount) from terranova.cash_refunds
                where charge_id = c.id and status <> 'rejected'), 0)) order by c.id), '[]'::jsonb)
          from terranova.cash_charges c where c.folio_id = v_id),
        'creditAvailable', greatest(0, -terranova.cash_balance(v_id) - coalesce((select sum(amount)
          from terranova.cash_refunds where folio_id = v_id and kind = 'credit' and status = 'pending'), 0)),
        'entries', (select coalesce(jsonb_agg(e.item order by e.item ->> 'createdAt'), '[]'::jsonb)
          from jsonb_array_elements((v_result -> 'entries') || (
            select coalesce(jsonb_agg(jsonb_build_object(
              'type', 'refund', 'id', r.id, 'detail', r.reason, 'method', r.method, 'amount', r.amount,
              'reference', r.reference, 'status', r.status, 'actorName', r.actor_name,
              'decidedName', r.decided_name, 'decisionNote', r.decision_note,
              'createdAt', terranova.cash_time(r.created_at))), '[]'::jsonb)
            from terranova.cash_refunds r where r.folio_id = v_id)) as e(item)));
    end if;

    return v_result || jsonb_build_object(
      'entries', (select coalesce(jsonb_agg(e.item order by e.item ->> 'createdAt'), '[]'::jsonb)
        from jsonb_array_elements((v_result -> 'entries') || (
          select coalesce(jsonb_agg(jsonb_build_object(
            'type', 'refund', 'id', r.id, 'detail', f.reference || ' · ' || f.label || ' · ' || r.reason,
            'method', r.method, 'amount', r.amount, 'reference', r.reference, 'status', r.status,
            'actorName', r.actor_name, 'decidedName', r.decided_name,
            'decidedAt', terranova.cash_time(r.decided_at), 'decisionNote', r.decision_note,
            'createdAt', terranova.cash_time(r.created_at))), '[]'::jsonb)
          from terranova.cash_refunds r join terranova.cash_folios f on f.id = r.folio_id
          where r.shift_id = v_id)) as e(item)));
  end if;

  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;
  -- Mismo orden de bloqueos que la función base.
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  if v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para usar la caja.' using errcode = 'PT403';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
  select mode into v_mode from terranova.cash_config;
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

  if p_op = 'refund_request' then
    select * into v_shift from terranova.cash_shifts
      where id = terranova.jint(v_data, 'shiftId', 'El turno') and mode = v_mode and closed_at is null;
    if not found then
      raise exception 'Ese turno de caja no está abierto.' using errcode = 'PT409';
    end if;
    if v_actor.role <> 'admin' and v_shift.opened_by <> v_actor.id then
      raise exception 'El turno abierto pertenece a otra persona.' using errcode = 'PT403';
    end if;
    select * into v_folio from terranova.cash_folios
      where id = terranova.jint(v_data, 'folioId', 'La cuenta') and mode = v_mode;
    if not found then
      raise exception 'Cuenta de estadía no encontrada.' using errcode = 'PT404';
    end if;
    select * into v_payment from terranova.cash_payments
      where id = terranova.jint(v_data, 'paymentId', 'El cobro original') and folio_id = v_folio.id and mode = v_mode;
    if not found then
      raise exception 'El cobro original no pertenece a esta cuenta.' using errcode = 'PT404';
    end if;
    v_kind := v_data ->> 'kind';
    if v_kind is null or v_kind not in ('credit', 'adjustment') then
      raise exception 'Indica el tipo de devolución.' using errcode = 'PT400';
    end if;
    v_amount := terranova.jmoney(v_data, 'amount', 'La devolución');
    v_text := terranova.jtext(v_data, 'reason', 'La causa', 5, 200);
    select coalesce(sum(amount), 0) into v_used from terranova.cash_refunds
      where payment_id = v_payment.id and status <> 'rejected';
    if v_amount > v_payment.amount - v_used then
      raise exception 'La devolución supera lo disponible del cobro original.' using errcode = 'PT409';
    end if;
    if v_kind = 'credit' then
      select coalesce(sum(amount), 0) into v_used from terranova.cash_refunds
        where folio_id = v_folio.id and kind = 'credit' and status = 'pending';
      if v_amount > -terranova.cash_balance(v_folio.id) - v_used then
        raise exception 'La devolución supera el saldo a favor disponible.' using errcode = 'PT409';
      end if;
    else
      select * into v_charge from terranova.cash_charges
        where id = terranova.jint(v_data, 'chargeId', 'El cargo') and folio_id = v_folio.id and mode = v_mode;
      if not found then
        raise exception 'El cargo no pertenece a esta cuenta.' using errcode = 'PT404';
      end if;
      select coalesce(sum(amount), 0) into v_used from terranova.cash_refunds
        where charge_id = v_charge.id and status <> 'rejected';
      if v_amount > v_charge.amount - v_used then
        raise exception 'El ajuste supera lo disponible del cargo.' using errcode = 'PT409';
      end if;
    end if;
    insert into terranova.cash_refunds (mode, folio_id, payment_id, charge_id, shift_id, kind, method, amount, reason, actor_id, actor_name)
    values (v_mode, v_folio.id, v_payment.id, v_charge.id, v_shift.id, v_kind, v_payment.method, v_amount, v_text,
      v_actor.id, v_actor.name)
    returning id into v_id;

  else
    perform terranova.require_admin(v_actor);
    v_id := terranova.jint(v_data, 'id', 'La devolución');
    select * into v_refund from terranova.cash_refunds where id = v_id and mode = v_mode;
    if not found then
      raise exception 'Devolución no encontrada.' using errcode = 'PT404';
    end if;
    if v_refund.status <> 'pending' then
      raise exception 'La devolución ya fue decidida.' using errcode = 'PT409';
    end if;
    if not exists (select 1 from terranova.cash_shifts where id = v_refund.shift_id and closed_at is null) then
      raise exception 'Ese turno de caja no está abierto.' using errcode = 'PT409';
    end if;
    if terranova.jbool(v_data, 'approve') then
      v_status := 'done';
      -- Un cargo posterior pudo consumir el saldo a favor.
      if v_refund.kind = 'credit' and v_refund.amount > -terranova.cash_balance(v_refund.folio_id) then
        raise exception 'El saldo a favor ya no alcanza. Rechaza la solicitud.' using errcode = 'PT409';
      end if;
      if v_refund.method = 'cash' then
        if v_refund.amount > (terranova.cash_summary(v_refund.shift_id) ->> 'expected')::bigint then
          raise exception 'No hay efectivo suficiente en caja.' using errcode = 'PT409';
        end if;
      else
        v_reference := terranova.jtext(v_data, 'reference', 'El comprobante de la devolución', 3, 60);
        if v_refund.method = 'card' and regexp_replace(v_reference, '[\s-]', '', 'g') ~ '[0-9]{13,19}' then
          raise exception 'Escribe el número del comprobante, nunca el de la tarjeta.' using errcode = 'PT400';
        end if;
      end if;
      v_text := '';
    else
      v_status := 'rejected';
      v_text := terranova.jtext(v_data, 'decisionNote', 'El motivo del rechazo', 5, 200);
    end if;
    update terranova.cash_refunds
      set status = v_status, reference = v_reference, decision_note = v_text,
          decided_by = v_actor.id, decided_name = v_actor.name, decided_at = now()
      where id = v_id;
  end if;

  v_result := jsonb_build_object('ok', true, 'id', v_id, 'example', v_mode = 'example');
  insert into terranova.cash_requests (request_id, actor_id, mode, op, payload_hash, result)
  values (v_request, v_actor.id, v_mode, p_op, v_payload_hash, v_result);
  return v_result;
end $$;

revoke all on function public.terranova_cash_v2(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_cash_v2(text, text, jsonb) to service_role;
revoke all on all functions in schema terranova from public, anon, authenticated, service_role;
