-- Hotel Terranova: valores del rato y del acompañante para el bot de WhatsApp.
-- Requiere 20261214090000_service_prices.sql. Solo lectura, sin datos. El gateway la llama con la clave del bot.

create function public.terranova_bot_prices(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mode text;
begin
  -- El bot no trae sesión del personal.
  if p_op is distinct from 'prices' or p_token is not null then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  select mode into v_mode from terranova.cash_config;
  return jsonb_build_object('example', v_mode = 'example',
    'shortStay', terranova.service_price(v_mode, 'short_stay'),
    'companion', terranova.service_price(v_mode, 'companion'));
end $$;

revoke all on function public.terranova_bot_prices(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_bot_prices(text, text, jsonb) to service_role;
