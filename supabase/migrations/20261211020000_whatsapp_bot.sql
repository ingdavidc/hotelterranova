-- Hotel Terranova: enlace del bot de WhatsApp (Baileys, servicio externo) con la bandeja.
-- Requiere todas las migraciones anteriores, en especial conversations y reception (fichas de ingreso). No siembra datos.
-- public.terranova_bot: solo el gateway, después de comprobar TERRANOVA_BOT_TOKEN. Nunca modifica habitaciones,
--   tarifas, reservas, fichas ni caja: escribe solo conversaciones y el estado de la conexión. Para personalizar la
--   atención lee de la ficha del huésped con el mismo teléfono: nombre, visitas, estadía vigente y PIN Wi-Fi.
-- public.terranova_whatsapp: personal con sesión (estado, QR y órdenes de reinicio o cambio de número).

-- ---------- Conversaciones del canal ----------
alter table terranova.conversations
  add column chat_key text unique check (chat_key ~ '^[0-9A-Za-z@._:-]{5,100}$'),
  add column contact_phone text check (contact_phone ~ '^[0-9]{6,15}$'),
  add constraint conversations_channel_key check ((kind = 'channel') = (chat_key is not null));

-- Un huésped puede escribir más que el personal. 'sent' = entregado al bot para enviarlo; 'failed' = no se pudo.
alter table terranova.conversation_messages
  drop constraint conversation_messages_status_check,
  add constraint conversation_messages_status_check
    check (status in ('received', 'pending', 'simulated', 'discarded', 'sent', 'failed')),
  drop constraint conversation_messages_body_check,
  add constraint conversation_messages_body_check check (char_length(body) between 1 and 4096),
  add column external_id text check (char_length(external_id) between 1 and 128);
create unique index conversation_messages_external_idx
  on terranova.conversation_messages (conversation_id, external_id) where external_id is not null;
create index conversation_messages_outbox_idx
  on terranova.conversation_messages (id) where author_type = 'staff' and status = 'pending';

create or replace function terranova.conversation_json(c terranova.conversations) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'kind', c.kind, 'contactName', c.contact_name,
    'contactPhone', c.contact_phone,
    'status', c.status, 'assigneeId', c.assignee_id,
    'assigneeName', (select name from terranova.staff where id = c.assignee_id),
    'revision', c.revision, 'updatedAt', terranova.cash_time(c.updated_at));
$$;

-- ---------- Estado de la conexión ----------
create table terranova.bot_link (
  id boolean primary key default true check (id),
  status text not null check (status in ('starting', 'qr', 'connected', 'disconnected', 'stopped', 'logged_out')),
  qr text check (char_length(qr) between 1 and 1024),
  phone text check (phone ~ '^[0-9]{6,15}$'),
  detail text check (char_length(detail) <= 200),
  seen_at timestamptz not null default now(),
  command text check (command in ('restart', 'logout')),
  command_id uuid,
  command_by integer references terranova.staff (id) on delete restrict,
  command_at timestamptz,
  check ((command is null) = (command_id is null)),
  check (qr is null or status = 'qr')
);
alter table terranova.bot_link enable row level security;
revoke all on table terranova.bot_link from public, anon, authenticated, service_role;

-- ---------- Huésped conocido ----------
-- Busca por el teléfono completo (indicativo + número) del titular en las fichas del modo vigente.
-- Devuelve solo lo que el bot usa: nunca documentos, procedencia, acompañantes ni pagos.
create function terranova.bot_guest(p_phone text) returns jsonb
language sql stable set search_path = '' as $$
  with matches as (
    select r.holder ->> 'name' as name, s.checked_in_at, s.checked_out_at, res.check_in, res.check_out,
      res.room_code, res.category, r.wifi_pin
    from terranova.stay_records r
    join terranova.stays s on s.id = r.stay_id and s.mode = r.mode
    join terranova.reservations res on res.id = s.reservation_id
    where p_phone ~ '^[0-9]{8,15}$'
      and r.mode = (select mode from terranova.cash_config)
      and regexp_replace(coalesce(r.holder ->> 'phoneCode', '') || coalesce(r.holder ->> 'phone', ''), '[^0-9]', '', 'g') = p_phone
  ), current_stay as (
    select * from matches where checked_out_at is null order by checked_in_at desc limit 1
  )
  select case when not exists (select 1 from matches) then null else jsonb_build_object(
    'name', (select name from matches order by checked_in_at desc limit 1),
    'previousStays', (select count(*) from matches where checked_out_at is not null),
    'stay', (select jsonb_build_object('room', room_code, 'category', category,
        'checkIn', to_char(check_in, 'YYYY-MM-DD'), 'checkOut', to_char(check_out, 'YYYY-MM-DD'),
        'wifiNetwork', 'Terranova_Guest', 'wifiPin', wifi_pin) from current_stay)
  ) end;
$$;

-- ---------- RPC del bot ----------
-- p_token existe para el contrato común del gateway; el bot se autentica antes, en Pages, y aquí llega nulo.
create function public.terranova_bot(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_conversation terranova.conversations;
  v_message terranova.conversation_messages;
  v_assistant terranova.staff;
  v_link terranova.bot_link;
  v_status text;
  v_key text;
  v_phone text;
  v_name text;
  v_text text;
  v_external text;
  v_request uuid;
  v_ack jsonb;
  v_id integer;
  v_duplicate boolean;
begin
  if p_op is null or p_op not in ('sync', 'inbound', 'reply', 'escalate') or p_token is not null then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;
  v_assistant.name := 'Asistente';

  -- Latido: estado y QR, confirmaciones de envío y de órdenes. Devuelve la orden y la cola del personal.
  if p_op = 'sync' then
    v_status := terranova.jtext(v_data, 'status', 'El estado', 1, 20);
    if v_status not in ('starting', 'qr', 'connected', 'disconnected', 'stopped', 'logged_out') then
      raise exception 'El estado no es válido.' using errcode = 'PT400';
    end if;
    v_phone := nullif(terranova.jtext(v_data, 'phone', 'El número', 0, 15), '');
    if v_phone is not null and v_phone !~ '^[0-9]{6,15}$' then
      raise exception 'El número no es válido.' using errcode = 'PT400';
    end if;
    insert into terranova.bot_link (status, qr, phone, detail)
    values (v_status, case when v_status = 'qr' then nullif(terranova.jtext(v_data, 'qr', 'El código QR', 0, 1024), '') end,
      v_phone, nullif(terranova.jtext(v_data, 'detail', 'El detalle', 0, 200), ''))
    on conflict (id) do update set status = excluded.status, qr = excluded.qr,
      phone = coalesce(excluded.phone, case when excluded.status = 'logged_out' then null else terranova.bot_link.phone end),
      detail = excluded.detail, seen_at = now()
    returning * into v_link;
    if v_link.status = 'qr' and v_link.qr is null then
      raise exception 'Falta el código QR.' using errcode = 'PT400';
    end if;

    if v_data ? 'commandDone' then
      update terranova.bot_link set command = null, command_id = null, command_by = null, command_at = null
        where command_id = terranova.juuid(v_data, 'commandDone');
      select * into v_link from terranova.bot_link;
    end if;

    if jsonb_typeof(coalesce(v_data -> 'acks', '[]')) <> 'array' or jsonb_array_length(coalesce(v_data -> 'acks', '[]')) > 50 then
      raise exception 'Las confirmaciones no son válidas.' using errcode = 'PT400';
    end if;
    for v_ack in select * from jsonb_array_elements(coalesce(v_data -> 'acks', '[]')) loop
      update terranova.conversation_messages m
        set status = case when (v_ack ->> 'ok')::boolean then 'sent' else 'failed' end
        from terranova.conversations c
        where m.id = terranova.jint(v_ack, 'messageId', 'El mensaje') and m.status = 'pending'
          and m.author_type = 'staff' and c.id = m.conversation_id and c.kind = 'channel';
    end loop;

    return jsonb_build_object(
      'command', case when v_link.command is null then null
        else jsonb_build_object('id', v_link.command_id, 'action', v_link.command) end,
      'outbox', (select coalesce(jsonb_agg(jsonb_build_object('messageId', m.id, 'conversationId', c.id,
          'chatKey', c.chat_key, 'body', m.body) order by m.id), '[]'::jsonb)
        from (select * from terranova.conversation_messages
          where author_type = 'staff' and status = 'pending' order by id limit 20) m
        join terranova.conversations c on c.id = m.conversation_id and c.kind = 'channel'));
  end if;

  -- Mensaje de un huésped: crea o reutiliza su conversación y dice si el bot puede responder.
  if p_op = 'inbound' then
    v_key := terranova.jtext(v_data, 'chatKey', 'El chat', 5, 100);
    if v_key !~ '^[0-9A-Za-z@._:-]{5,100}$' then
      raise exception 'El chat no es válido.' using errcode = 'PT400';
    end if;
    v_phone := nullif(terranova.jtext(v_data, 'phone', 'El número', 0, 15), '');
    if v_phone is not null and v_phone !~ '^[0-9]{6,15}$' then v_phone := null; end if;
    v_name := terranova.jtext(v_data, 'name', 'El nombre', 0, 80);
    if char_length(v_name) < 2 then v_name := 'WhatsApp ' || coalesce(right(v_phone, 4), 'sin número'); end if;
    v_text := terranova.jtext(v_data, 'text', 'El mensaje', 1, 4096, true);
    v_external := terranova.jtext(v_data, 'externalId', 'El identificador del mensaje', 1, 128);

    insert into terranova.conversations (kind, contact_name, contact_phone, chat_key)
    values ('channel', v_name, v_phone, v_key)
    on conflict (chat_key) do update set contact_phone = coalesce(excluded.contact_phone, terranova.conversations.contact_phone)
    returning id into v_id;
    v_conversation := terranova.conversation_lock(v_id);

    select * into v_message from terranova.conversation_messages
      where conversation_id = v_id and external_id = v_external;
    v_duplicate := found;
    if not v_duplicate then
      insert into terranova.conversation_messages
        (conversation_id, author_type, author_name, body, status, revision, external_id)
      values (v_id, 'guest', v_conversation.contact_name, v_text, 'received', v_conversation.revision, v_external);
      update terranova.conversations set updated_at = now() where id = v_id;
    end if;
    return jsonb_build_object('id', v_id, 'status', v_conversation.status,
      'revision', v_conversation.revision, 'duplicate', v_duplicate,
      'guest', terranova.bot_guest(coalesce(v_conversation.contact_phone, v_phone)));
  end if;

  v_id := terranova.jint(v_data, 'id', 'La conversación');
  v_conversation := terranova.conversation_lock(v_id);
  if v_conversation.kind <> 'channel' then
    raise exception 'Solo conversaciones de WhatsApp.' using errcode = 'PT403';
  end if;

  -- El bot pide permiso antes de enviar: solo si sigue a cargo en la misma revisión que leyó.
  if p_op = 'reply' then
    v_request := terranova.juuid(v_data, 'requestId');
    v_text := terranova.jtext(v_data, 'body', 'La respuesta', 1, 4096, true);
    select * into v_message from terranova.conversation_messages where request_id = v_request;
    if found then
      if v_message.conversation_id <> v_id or v_message.author_type <> 'bot' or v_message.body <> v_text then
        raise exception 'La clave de la operación ya se usó con otros datos.' using errcode = 'PT409';
      end if;
      return jsonb_build_object('send', true, 'messageId', v_message.id);
    end if;
    if v_conversation.status <> 'bot' or v_conversation.revision <> terranova.jint(v_data, 'revision', 'La revisión') then
      return jsonb_build_object('send', false, 'status', v_conversation.status);
    end if;
    insert into terranova.conversation_messages
      (conversation_id, author_type, author_name, body, status, revision, request_id)
    values (v_id, 'bot', 'Asistente', v_text, 'sent', v_conversation.revision, v_request)
    returning id into v_id;
    update terranova.conversations set updated_at = now() where id = v_conversation.id;
    return jsonb_build_object('send', true, 'messageId', v_id);
  end if;

  -- El bot pide un humano (reserva, queja o el huésped lo solicita): queda en espera de Recepción.
  if v_conversation.status = 'bot' then
    perform terranova.conversation_move(v_id, 'waiting', null, 'escalate', v_assistant);
  end if;
  return jsonb_build_object('ok', true, 'status', (select status from terranova.conversations where id = v_id));
end $$;

-- ---------- RPC del personal ----------
create function public.terranova_whatsapp(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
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
    command_by = v_actor.id, command_at = now();
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.terranova_bot(text, text, jsonb), public.terranova_whatsapp(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.terranova_bot(text, text, jsonb), public.terranova_whatsapp(text, text, jsonb) to service_role;
revoke all on function terranova.bot_guest(text) from public, anon, authenticated, service_role;
