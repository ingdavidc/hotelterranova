-- Huésped sin reserva que llega de madrugada: su primera noche es la que ya está en curso.
-- Si llega a las 3 a. m. por una noche, sale ese mismo día a la 1 p. m. Requiere 20261214230000_late_checkout.sql.

-- Hasta esta hora de Bogotá (sin incluirla) una llegada cuenta como de la noche anterior.
create function terranova.arrival_at(p_now timestamptz) returns date
language sql immutable set search_path = '' as $$
  select (p_now at time zone 'America/Bogota' - interval '6 hours')::date
$$;
create function terranova.arrival_date() returns date
language sql stable set search_path = '' as $$ select terranova.arrival_at(now()) $$;

-- Valida las fechas de la llegada directa y suelta la noche en curso si su huésped ya salió (por ejemplo, de un rato).
create function terranova.check_arrival(p_room integer, p_to date) returns void
language plpgsql set search_path = '' as $$
declare
  v_from date := terranova.arrival_date();
begin
  if p_to is distinct from v_from + 1 then
    perform terranova.check_stay(v_from, p_to);
  end if;
  if v_from < (now() at time zone 'America/Bogota')::date then
    delete from terranova.reservation_nights n
      where n.room_id = p_room and n.night = v_from
        and exists (select 1 from terranova.stays s where s.reservation_id = n.reservation_id and s.checked_out_at is not null);
  end if;
end $$;
revoke all on function terranova.arrival_at(timestamptz), terranova.arrival_date(), terranova.check_arrival(integer, date)
  from public, anon, authenticated, service_role;

-- Cambia renglones puntuales de las funciones vigentes. Si alguno no está, se detiene sin aplicar nada.
do $patch$
declare
  v_change text[];
  v_def text;
begin
  foreach v_change slice 1 in array array[
    ['public.terranova_operations(text, text, jsonb)', '''night'', to_char(terranova.night_date(), ''YYYY-MM-DD''),',
      '''night'', to_char(terranova.night_date(), ''YYYY-MM-DD''), ''arrivalDate'', to_char(terranova.arrival_date(), ''YYYY-MM-DD''),'],
    ['terranova.reception_core(text, text, jsonb)', '''checkIn'', to_char(v_today, ''YYYY-MM-DD'')', '''checkIn'', to_char(terranova.arrival_date(), ''YYYY-MM-DD'')'],
    ['terranova.reception_core(text, text, jsonb)', 'perform terranova.check_stay(v_today, v_to);',
      'perform terranova.check_arrival(terranova.jint(v_direct, ''roomId'', ''La habitación''), v_to);'],
    ['terranova.reception_core(text, text, jsonb)', 'v_today, v_to, v_room.nightly_rate', 'terranova.arrival_date(), v_to, v_room.nightly_rate'],
    -- Un rato de madrugada ocupa la noche en curso.
    ['terranova.reception_rates(text, text, jsonb)', 'to_char(v_today + 1, ''YYYY-MM-DD'')', 'to_char(terranova.arrival_date() + 1, ''YYYY-MM-DD'')'],
    -- Un acompañante que entra de madrugada también paga la noche en curso.
    ['terranova.reception_rates(text, text, jsonb)', 'v_reservation.check_out - v_today', 'v_reservation.check_out - greatest(v_reservation.check_in, terranova.arrival_date())'],
    ['terranova.stay_charge_extras()', 'check_out - (now() at time zone ''America/Bogota'')::date', 'check_out - greatest(check_in, terranova.arrival_date())']]
  loop
    v_def := pg_get_functiondef(v_change[1]::regprocedure);
    if array_length(string_to_array(v_def, v_change[2]), 1) <> 2 then
      raise exception 'La función % no es la esperada: %', v_change[1], v_change[2];
    end if;
    execute replace(v_def, v_change[2], v_change[3]);
  end loop;
end $patch$;
