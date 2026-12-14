-- Hotel Terranova: Administración decide qué habitaciones se publican y se reservan en la web y por el bot.
-- Requiere 20261212130000_bot_proposals.sql y 20261214090000_service_prices.sql. Todas quedan publicadas, como hasta ahora.
-- Recepción sigue viendo y reservando todas las habitaciones en servicio.

alter table terranova.rooms add column web_visible boolean not null default true;

-- Igual que antes; además, en una consulta de la web o del bot solo cuentan las publicadas.
create or replace function terranova.free_rooms(p_mode text, p_from date, p_to date, p_guests integer)
returns setof terranova.rooms
language sql stable set search_path = '' as $$
  select r.* from terranova.rooms r
  where r.mode = p_mode and r.active and r.capacity >= p_guests
    and (r.web_visible or current_setting('terranova.public_only', true) is distinct from 'on')
    and not exists (select 1 from terranova.reservation_nights n
      where n.room_id = r.id and n.night >= p_from and n.night < p_to);
$$;

create or replace function terranova.room_json(r terranova.rooms) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'code', r.code, 'category', r.category,
    'capacity', r.capacity, 'nightlyRate', r.nightly_rate, 'active', r.active, 'webVisible', r.web_visible);
$$;

-- ---------- Web: consulta y solicitud ----------
alter function public.terranova_site(text, text, jsonb) set schema terranova;
alter function terranova.terranova_site(text, text, jsonb) rename to site_all_rooms;

create function public.terranova_site(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_context text := coalesce(current_setting('terranova.public_only', true), '');
  v_result jsonb;
begin
  -- Al confirmar, Recepción elige: puede asignar cualquier habitación libre.
  if p_op in ('availability', 'request') then
    perform set_config('terranova.public_only', 'on', true);
  end if;
  v_result := terranova.site_all_rooms(p_op, p_token, p_data);
  perform set_config('terranova.public_only', v_context, true);
  return v_result;
end $$;

-- ---------- Bot: la habitación sugerida para autorizar también es una publicada ----------
alter function public.terranova_proposals(text, text, jsonb) set schema terranova;
alter function terranova.terranova_proposals(text, text, jsonb) rename to proposals_all_rooms;

create function public.terranova_proposals(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_context text := coalesce(current_setting('terranova.public_only', true), '');
  v_result jsonb;
begin
  perform set_config('terranova.public_only', 'on', true);
  v_result := terranova.proposals_all_rooms(p_op, p_token, p_data);
  perform set_config('terranova.public_only', v_context, true);
  return v_result;
end $$;

-- ---------- Administración: publicar u ocultar ----------
create function public.terranova_room_web(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode text;
  v_id integer;
begin
  if p_op is distinct from 'save' or jsonb_typeof(p_data) is distinct from 'object' then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  perform terranova.require_admin(terranova.auth_session(p_token, false));
  perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
  select mode into v_mode from terranova.cash_config;
  if p_data ->> 'mode' is distinct from v_mode then
    raise exception 'El modo de operación cambió. Actualiza la página.' using errcode = 'PT409';
  end if;
  if jsonb_typeof(p_data -> 'visible') is distinct from 'boolean' then
    raise exception 'Indica si la habitación se publica.' using errcode = 'PT400';
  end if;
  update terranova.rooms set web_visible = (p_data ->> 'visible')::boolean
    where id = terranova.jint(p_data, 'id', 'La habitación') and mode = v_mode returning id into v_id;
  if v_id is null then
    raise exception 'Habitación no encontrada.' using errcode = 'PT404';
  end if;
  return jsonb_build_object('id', v_id, 'webVisible', (p_data ->> 'visible')::boolean);
end $$;

-- ---------- Catálogo de la web: igual que antes, solo con las publicadas ----------
create or replace function public.terranova_catalog(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mode text;
begin
  if p_op is distinct from 'public' then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  select mode into v_mode from terranova.cash_config;

  return jsonb_build_object('example', v_mode = 'example', 'currency', 'COP', 'rooms', (
    with room as (
      select r.category, r.capacity, r.nightly_rate, r.amenities, terranova.offered_extras(r) as extras
      from terranova.rooms r where r.mode = v_mode and r.active and r.web_visible
    ), category as (
      select category, max(capacity) as capacity, min(nightly_rate) as rate from room group by category
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'category', c.category, 'capacity', c.capacity, 'nightlyRateFrom', c.rate) || d.detail
      order by c.rate, c.category), '[]'::jsonb)
    from category c
    cross join lateral (
      select jsonb_build_object(
        -- Presentes en alguna habitación y presentes en todas las de la categoría.
        'amenities', coalesce(jsonb_agg(k.key order by k.n) filter (where k.some_room), '[]'::jsonb),
        'sharedAmenities', coalesce(jsonb_agg(k.key order by k.n) filter (where k.every_room), '[]'::jsonb),
        -- Adicionales con precio: el menor, y cuáles se ofrecen en todas.
        'extraPrices', coalesce(jsonb_object_agg(k.key, k.price) filter (where k.price is not null), '{}'::jsonb),
        'sharedExtras', coalesce(jsonb_agg(k.key order by k.n) filter (where k.every_price), '[]'::jsonb),
        -- Instalado en alguna habitación que aún no tiene su precio.
        'unpriced', coalesce(jsonb_agg(k.key order by k.n) filter (where k.unpriced), '[]'::jsonb)
      ) as detail
      from (
        select u.key, u.n,
          bool_or(u.key = any (r.amenities)) as some_room,
          bool_and(u.key = any (r.amenities)) as every_room,
          min((r.extras ->> u.key)::bigint) as price,
          bool_and(r.extras ? u.key) as every_price,
          bool_or(u.key in ('air_conditioning', 'jacuzzi') and u.key = any (r.amenities) and not r.extras ? u.key) as unpriced
        from unnest(array['fan', 'air_conditioning', 'jacuzzi', 'breakfast']) with ordinality as u(key, n)
        join room r on r.category = c.category
        group by u.key, u.n
      ) k
    ) d
  ));
end $$;

revoke all on function public.terranova_site(text, text, jsonb), public.terranova_proposals(text, text, jsonb),
  public.terranova_room_web(text, text, jsonb), public.terranova_catalog(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_site(text, text, jsonb), public.terranova_proposals(text, text, jsonb),
  public.terranova_room_web(text, text, jsonb), public.terranova_catalog(text, text, jsonb) to service_role;
revoke all on function terranova.site_all_rooms(text, text, jsonb), terranova.proposals_all_rooms(text, text, jsonb)
  from public, anon, authenticated, service_role;
