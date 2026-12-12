-- Hotel Terranova: corrige «Reiniciar conexión» y «Cambiar de número».
-- La API de Supabase rechaza los UPDATE sin WHERE (pg-safeupdate, código 21000). bot_link tiene una sola fila (id = true).
-- Requiere 20261211020000_whatsapp_bot.sql. No toca datos; conserva los permisos de la función.

create or replace function public.terranova_whatsapp(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_link terranova.bot_link;
  v_action text;
  v_online boolean;
begin
  if p_op is null or p_op not in ('link', 'command') then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;
  v_actor := terranova.auth_session(p_token, false);
  if v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para ver la conexión de WhatsApp.' using errcode = 'PT403';
  end if;

  if p_op = 'link' then
    select * into v_link from terranova.bot_link;
    -- Sin latido reciente, el estado guardado ya no es confiable y el QR habrá vencido.
    v_online := v_link.seen_at > now() - interval '1 minute';
    return jsonb_build_object('configured', v_link.status is not null, 'online', coalesce(v_online, false),
      'status', v_link.status, 'phone', v_link.phone, 'detail', v_link.detail,
      'seenAt', terranova.cash_time(v_link.seen_at),
      -- Vincular un teléfono es exclusivo de Administración.
      'qr', case when v_actor.role = 'admin' and v_online then v_link.qr end,
      'pendingCommand', v_link.command);
  end if;

  perform terranova.require_admin(v_actor);
  v_action := terranova.jtext(v_data, 'action', 'La orden', 1, 20);
  if v_action not in ('restart', 'logout') then
    raise exception 'La orden no es válida.' using errcode = 'PT400';
  end if;
  if v_action = 'logout' and v_data ->> 'confirm' is distinct from 'CAMBIAR NUMERO' then
    raise exception 'Escribe CAMBIAR NUMERO para confirmar.' using errcode = 'PT400';
  end if;
  select * into v_link from terranova.bot_link for update;
  if not found then
    raise exception 'El bot aún no se ha conectado nunca.' using errcode = 'PT409';
  end if;
  update terranova.bot_link set command = v_action, command_id = terranova.juuid(v_data, 'requestId'),
    command_by = v_actor.id, command_at = now()
    where id;
  return jsonb_build_object('ok', true);
end $$;
