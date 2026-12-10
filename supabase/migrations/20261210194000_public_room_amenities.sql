-- Hotel Terranova: la consulta pública distingue las habitaciones por sus servicios.
-- Requiere 20261210021000_public_site.sql y 20261210040000_room_amenities.sql. Aditiva y sin datos.
-- public.terranova_site conserva su firma y envuelve al RPC anterior, que pasa a ser privado.

-- null: solicitud sin preferencia (incluye las anteriores). '{}': pidió la opción sin servicios indicados.
alter table terranova.stay_requests add column amenities text[]
  check (amenities <@ array['fan', 'air_conditioning', 'jacuzzi']::text[]);

-- Con preferencia, solo se confirma en una habitación que hoy coincida. El error revierte también la reserva.
-- La confirmación ya tiene el bloqueo de reservas, el mismo que usa la edición de habitaciones.
create function terranova.stay_request_amenities_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from terranova.reservations v
      join terranova.rooms r on r.id = v.room_id and r.mode = v.mode
      where v.id = new.reservation_id and v.mode = new.mode
        and r.category = new.category and r.amenities = new.amenities) then
    raise exception 'Elige una habitación con los servicios solicitados.' using errcode = 'PT409';
  end if;
  return new;
end $$;
create trigger stay_request_amenities before update on terranova.stay_requests
  for each row when (new.status = 'confirmed' and old.status <> 'confirmed' and new.amenities is not null)
  execute function terranova.stay_request_amenities_guard();

alter function public.terranova_site(text, text, jsonb) set schema terranova;
alter function terranova.terranova_site(text, text, jsonb) rename to site_core;

create function public.terranova_site(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_amenities text[];
  v_uuid uuid;
  v_replay boolean := false;
  v_request terranova.stay_requests;
  v_result jsonb;
  v_from date;
  v_to date;
begin
  if p_op = 'request' and jsonb_typeof(v_data) = 'object' and v_data ? 'amenities' then
    v_amenities := terranova.jamenities(v_data);
    v_uuid := terranova.juuid(v_data, 'requestId');
    -- El mismo bloqueo que toma el RPC base. Con él se sabe si es un reintento.
    perform pg_advisory_xact_lock(hashtextextended('terranova.stay_requests', 0));
    v_replay := exists (select 1 from terranova.stay_requests where request_id = v_uuid);
  end if;

  -- Autenticación, permisos, modo, fechas, límites e idempotencia siguen en el RPC base.
  -- El campo amenities forma parte de la huella del requestId.
  v_result := terranova.site_core(p_op, p_token, p_data);

  -- Solo la primera vez: un reintento no vuelve a exigir disponibilidad ni cambia lo guardado.
  if v_amenities is not null and not v_replay then
    select * into v_request from terranova.stay_requests where request_id = v_uuid;
    if not exists (select 1
        from terranova.free_rooms(v_request.mode, v_request.check_in, v_request.check_out, v_request.guests) r
        where r.category = v_request.category and r.amenities = v_amenities) then
      raise exception 'Esa opción ya no está disponible en esas fechas.' using errcode = 'PT409';
    end if;
    update terranova.stay_requests set amenities = v_amenities where id = v_request.id;
  end if;

  if p_op = 'availability' then
    v_from := (v_result ->> 'checkIn')::date;
    v_to := (v_result ->> 'checkOut')::date;
    -- Un grupo por categoría y combinación exacta de servicios. Sin habitaciones ni identificadores.
    v_result := v_result || jsonb_build_object('options', (
      select coalesce(jsonb_agg(jsonb_build_object(
            'category', g.category, 'amenities', to_jsonb(g.amenities), 'available', g.available,
            'nightlyRateFrom', g.rate, 'totalFrom', g.rate * (v_to - v_from))
          order by g.rate, g.category, g.amenities), '[]'::jsonb)
      from (select r.category, r.amenities, count(*) as available, min(r.nightly_rate) as rate
        from terranova.free_rooms(case when (v_result ->> 'example')::boolean then 'example' else 'real' end,
          v_from, v_to, (v_result ->> 'guests')::integer) r
        group by r.category, r.amenities) g));
  elsif p_op = 'requests' then
    v_result := jsonb_set(v_result, '{requests}', (
      select coalesce(jsonb_agg(e.item || jsonb_build_object('amenities', to_jsonb(s.amenities)) order by e.n), '[]'::jsonb)
      from jsonb_array_elements(v_result -> 'requests') with ordinality as e(item, n)
      join terranova.stay_requests s on s.id = (e.item ->> 'id')::integer));
  end if;
  return v_result;
end $$;

revoke all on function public.terranova_site(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_site(text, text, jsonb) to service_role;
revoke all on function terranova.site_core(text, text, jsonb), terranova.stay_request_amenities_guard()
  from public, anon, authenticated, service_role;
