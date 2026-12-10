-- Hotel Terranova: servicios de cada habitación (ventilador, aire acondicionado, jacuzzi).
-- Requiere 20261210010000_reservations.sql. Aditiva: las habitaciones existentes quedan sin servicios.
-- public.terranova_reservations conserva su firma y envuelve al RPC anterior, que pasa a ser privado.

alter table terranova.rooms add column amenities text[] not null default '{}'
  check (amenities <@ array['fan', 'air_conditioning', 'jacuzzi']::text[]);

-- Validación única. Devuelve null si el campo no viene, para conservar lo guardado.
create function terranova.jamenities(p_data jsonb) returns text[]
language plpgsql immutable set search_path = '' as $$
declare
  v jsonb := p_data -> 'amenities';
  v_allowed constant text[] := array['fan', 'air_conditioning', 'jacuzzi'];
begin
  if v is null then
    return null;
  end if;
  if jsonb_typeof(v) <> 'array' then
    raise exception 'Los servicios de la habitación no son válidos.' using errcode = 'PT400';
  end if;
  if exists (select 1 from jsonb_array_elements(v) e
      where jsonb_typeof(e) <> 'string' or (e #>> '{}') <> all (v_allowed)) then
    raise exception 'Los servicios de la habitación no son válidos.' using errcode = 'PT400';
  end if;
  -- Orden canónico y sin repetidos.
  return array(select a from unnest(v_allowed) with ordinality as k(a, n) where v ? a order by n);
end $$;

alter function public.terranova_reservations(text, text, jsonb) set schema terranova;
alter function terranova.terranova_reservations(text, text, jsonb) rename to reservations_core;

create function public.terranova_reservations(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_amenities text[];
  v_replay boolean := false;
  v_result jsonb;
begin
  if p_op in ('room_create', 'room_update') and v_data ? 'amenities' then
    -- Mismo orden de bloqueos que el RPC base. Con ellos tomados se sabe si es un reintento.
    perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
    perform terranova.require_admin(terranova.auth_session(p_token, false));
    perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
    perform pg_advisory_xact_lock(hashtextextended('terranova.cash', 0));
    v_amenities := terranova.jamenities(v_data);
    v_replay := exists (select 1 from terranova.reservation_requests
      where request_id = terranova.juuid(v_data, 'requestId'));
  end if;

  -- Autenticación, permisos, modo, idempotencia y reglas siguen en el RPC base.
  -- El campo amenities forma parte de la huella del requestId.
  v_result := terranova.reservations_core(p_op, p_token, p_data);

  -- Un reintento devuelve el resultado anterior sin pisar ediciones posteriores.
  if v_amenities is not null and not v_replay then
    update terranova.rooms set amenities = v_amenities where id = (v_result ->> 'id')::integer;
  end if;

  if p_op in ('rooms', 'availability') then
    v_result := jsonb_set(v_result, '{rooms}', (
      select coalesce(jsonb_agg(e.room || jsonb_build_object('amenities', to_jsonb(r.amenities)) order by e.n), '[]'::jsonb)
      from jsonb_array_elements(v_result -> 'rooms') with ordinality as e(room, n)
      join terranova.rooms r on r.id = (e.room ->> 'id')::integer));
    -- Indica a la pantalla que la base ya admite guardar servicios.
    if p_op = 'rooms' then
      v_result := v_result || jsonb_build_object('amenityOptions', jsonb_build_array('fan', 'air_conditioning', 'jacuzzi'));
    end if;
  end if;
  return v_result;
end $$;

revoke all on function public.terranova_reservations(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_reservations(text, text, jsonb) to service_role;
revoke all on function terranova.reservations_core(text, text, jsonb), terranova.jamenities(jsonb)
  from public, anon, authenticated, service_role;
