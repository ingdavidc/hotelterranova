-- Hotel Terranova: la consulta pública ya no revela cuántas habitaciones quedan libres.
-- Requiere 20261210224500_room_extras.sql. Aditiva, sin datos y sin cambiar la firma de public.terranova_site.
-- Solo se publican habitaciones marcadas «En servicio» (rooms.active, filtro de terranova.free_rooms) con noches libres;
-- el visitante y el bot ven categoría, servicios y tarifa, nunca el número de cupos.

alter function public.terranova_site(text, text, jsonb) set schema terranova;
alter function terranova.terranova_site(text, text, jsonb) rename to site_rates;

create function terranova.without_counts(p_items jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_items) = 'array' then
    (select coalesce(jsonb_agg(e.item - 'available' order by e.n), '[]'::jsonb)
      from jsonb_array_elements(p_items) with ordinality as e(item, n))
  else p_items end;
$$;

create function public.terranova_site(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb := terranova.site_rates(p_op, p_token, p_data);
  v_key text;
begin
  if p_op = 'availability' then
    foreach v_key in array array['categories', 'options', 'rateOptions'] loop
      if v_result ? v_key then
        v_result := jsonb_set(v_result, array[v_key], terranova.without_counts(v_result -> v_key));
      end if;
    end loop;
  end if;
  return v_result;
end $$;

revoke all on function public.terranova_site(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_site(text, text, jsonb) to service_role;
revoke all on function terranova.site_rates(text, text, jsonb), terranova.without_counts(jsonb)
  from public, anon, authenticated, service_role;
