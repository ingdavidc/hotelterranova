-- La estadía va hasta la 1 p. m. del día de salida, sin importar la hora de llegada.
--   1. Una reserva admite el ingreso hasta esa hora (por ejemplo, quien llega a las 2 a. m.).
--   2. Quien sale después paga un día más por cada 1 p. m. que pasó, o Recepción deja escrito por qué no se cobra.

-- Noche en curso: cambia a la 1 p. m. y no a medianoche. El minuto de la 1:00 aún cuenta como puntual.
create function terranova.night_at(p_now timestamptz) returns date
language sql immutable set search_path = '' as $$
  select (p_now at time zone 'America/Bogota' - interval '13 hours 1 minute')::date
$$;
create function terranova.night_date() returns date
language sql stable set search_path = '' as $$ select terranova.night_at(now()) $$;

-- Días de más y su valor: hospedaje y adicionales por noche al precio acordado. El desayuno no se repite.
create function terranova.late_stay(p_stay integer) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('nights', q.late, 'amount', q.late * (q.lodging + q.extras + q.added + q.arrived))
  from (
    select greatest(0, terranova.night_date() - r.check_out + 1) as late,
      coalesce((select h.full_rate from terranova.short_stays h where h.stay_id = s.id),
        round(r.total::numeric / (r.check_out - r.check_in))::bigint) as lodging,
      coalesce((select round(sum(x.amount) / (r.check_out - r.check_in))::bigint from terranova.reservation_extras x
        where x.reservation_id = r.id and x.kind <> 'breakfast'), 0) as extras,
      coalesce((select sum(c.unit_price)::bigint from terranova.stay_companions c where c.stay_id = s.id), 0) as added,
      -- Personas que llegaron por encima de lo reservado.
      coalesce((select greatest(0, jsonb_array_length(d.companions) - (r.guests - 1)) from terranova.stay_records d where d.stay_id = s.id), 0)
        * coalesce(terranova.service_price(s.mode, 'companion'), 0) as arrived
    from terranova.stays s join terranova.reservations r on r.id = s.reservation_id
    where s.id = p_stay) q
$$;
revoke all on function terranova.night_at(timestamptz), terranova.night_date(), terranova.late_stay(integer)
  from public, anon, authenticated, service_role;

-- ---------- Ingreso hasta la 1 p. m. ----------
-- Cambia solo tres renglones de la función vigente. Si alguno no está, se detiene sin aplicar nada.
do $patch$
declare
  v_def text := pg_get_functiondef('public.terranova_operations(text, text, jsonb)'::regprocedure);
  v_change text[];
begin
  foreach v_change slice 1 in array array[
    ['''today'', to_char(v_today, ''YYYY-MM-DD''),', '''today'', to_char(v_today, ''YYYY-MM-DD''), ''night'', to_char(terranova.night_date(), ''YYYY-MM-DD''),'],
    ['(r.check_out > v_today or exists', '(r.check_out > terranova.night_date() or exists'],
    ['v_today >= v_reservation.check_out', 'terranova.night_date() >= v_reservation.check_out'],
    ['la víspera de la salida.', 'la 1 p. m. del día de salida.']]
  loop
    if array_length(string_to_array(v_def, v_change[1]), 1) <> 2 then
      raise exception 'La función de operaciones no es la esperada: %', v_change[1];
    end if;
    v_def := replace(v_def, v_change[1], v_change[2]);
  end loop;
  execute v_def;
end $patch$;

-- ---------- Salida después de la 1 p. m. ----------
alter table terranova.audit drop constraint audit_action_check;
alter table terranova.audit add constraint audit_action_check check (action in (
  'auth.password_change', 'staff.bootstrap', 'staff.create', 'staff.update', 'staff.role',
  'staff.deactivate', 'staff.reactivate', 'staff.password_reset',
  'shift.create', 'shift.update', 'shift.cancel', 'shift.restore', 'stay.late_waived'));

alter function public.terranova_reception(text, text, jsonb) set schema terranova;
alter function terranova.terranova_reception(text, text, jsonb) rename to reception_rates;
revoke all on function terranova.reception_rates(text, text, jsonb) from public, anon, authenticated, service_role;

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
  v_stay terranova.stays;
  v_late jsonb;
  v_due bigint;
  v_part bigint;
  v_reason text;
  v_result jsonb;
begin
  if p_op = 'departure' and jsonb_typeof(v_data) = 'object' then
    perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
    v_actor := terranova.auth_session(p_token, false);
    if v_actor.role not in ('admin', 'reception') then
      raise exception 'No tienes permiso para esta operación.' using errcode = 'PT403';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
    perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
    select mode into v_mode from terranova.cash_config;
    select * into v_stay from terranova.stays
      where id = terranova.jint(v_data, 'stayId', 'La estadía') and mode = v_mode and checked_out_at is null;
    -- Un reintento ya registrado, otro modo o una estadía cerrada los resuelve la función siguiente.
    if found and v_data ->> 'mode' is not distinct from v_mode and not exists (
        select 1 from terranova.operation_requests where request_id = terranova.juuid(v_data, 'requestId')) then
      v_late := terranova.late_stay(v_stay.id);
      v_due := (v_late ->> 'amount')::bigint;
      if coalesce(v_data -> 'expectedLate', '0'::jsonb) <> to_jsonb(v_due) then
        raise exception 'Pasó la 1 p. m. del día de salida y se cobra un día más. Actualiza, revisa el nuevo saldo y confirma otra vez.' using errcode = 'PT409';
      end if;
      if v_due > 0 and v_data ? 'waiveLate' then
        v_reason := terranova.jtext(v_data, 'waiveLate', 'El motivo para no cobrar el día de más', 5, 120);
        insert into terranova.audit (actor_id, actor_name, action, target_name)
        select v_actor.id, v_actor.name, 'stay.late_waived',
          'Hab. ' || r.room_code || ' · ' || (v_late ->> 'nights') || ' día(s) · $' || v_due || ' · ' || v_reason
        from terranova.reservations r where r.id = v_stay.reservation_id;
      else
        -- Caja admite hasta 1.000.000.000 por cargo.
        while v_due > 0 loop
          v_part := least(v_due, 1000000000);
          perform public.terranova_cash('charge_add', p_token, jsonb_build_object(
            'mode', v_mode, 'requestId', gen_random_uuid(), 'folioId', v_stay.folio_id,
            'concept', 'Salida después de la 1 p. m. · ' || (v_late ->> 'nights') || ' día(s) más', 'amount', v_part));
          v_due := v_due - v_part;
        end loop;
      end if;
    end if;
  end if;

  v_result := terranova.reception_rates(p_op, p_token, p_data);
  if p_op = 'records' then
    v_result := jsonb_set(v_result, '{stays}', (
      select coalesce(jsonb_agg(e.item || jsonb_build_object('late', terranova.late_stay((e.item ->> 'stayId')::integer)) order by e.n), '[]'::jsonb)
      from jsonb_array_elements(v_result -> 'stays') with ordinality as e(item, n)));
  end if;
  return v_result;
end $$;
revoke all on function public.terranova_reception(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_reception(text, text, jsonb) to service_role;
