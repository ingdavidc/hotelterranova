-- Hotel Terranova: la web describe el hotel con lo que Administración registra en Habitaciones.
-- Requiere 20261210224500_room_extras.sql. Aditiva, de solo lectura y sin datos. No modifica terranova_site.
-- Resume por categoría las habitaciones «En servicio» del modo vigente. No depende de las fechas y
-- nunca devuelve números de habitación, cuántas hay, ocupación ni huéspedes.

create function public.terranova_catalog(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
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
      from terranova.rooms r where r.mode = v_mode and r.active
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

revoke all on function public.terranova_catalog(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_catalog(text, text, jsonb) to service_role;
