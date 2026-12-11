-- Hotel Terranova: bandeja de atención (conversaciones, mensajes y bitácora).
-- Requiere 20261209123000_team.sql y 20261209235500_cash_folios.sql (usa cash_time).
-- Acceso exclusivo mediante public.terranova_conversations (solo service_role). No siembra datos.
-- Todo cambio de una conversación bloquea primero su fila: toma, cola del bot y liberación se serializan.

-- ---------- Tablas ----------
create table terranova.conversations (
  id integer generated always as identity primary key,
  kind text not null check (kind in ('demo', 'channel')),
  contact_name text not null check (char_length(contact_name) between 2 and 80),
  status text not null default 'bot' check (status in ('bot', 'waiting', 'human')),
  assignee_id integer references terranova.staff (id) on delete restrict,
  revision integer not null default 1 check (revision > 0),
  request_id uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'human') = (assignee_id is not null))
);
create index conversations_recent_idx on terranova.conversations (updated_at desc, id desc);

-- La cola de salida son los mensajes en estado 'pending'.
create table terranova.conversation_messages (
  id integer generated always as identity primary key,
  conversation_id integer not null references terranova.conversations (id) on delete restrict,
  author_type text not null check (author_type in ('guest', 'bot', 'staff')),
  author_id integer references terranova.staff (id) on delete restrict,
  author_name text not null,
  body text not null check (char_length(body) between 1 and 1000),
  status text not null check (status in ('received', 'pending', 'simulated', 'discarded')),
  revision integer not null,
  request_id uuid unique,
  created_at timestamptz not null default now()
);
create index conversation_messages_idx on terranova.conversation_messages (conversation_id, id);

create table terranova.conversation_events (
  id integer generated always as identity primary key,
  conversation_id integer not null references terranova.conversations (id) on delete restrict,
  actor_id integer references terranova.staff (id) on delete restrict,
  actor_name text not null,
  action text not null check (action in ('create', 'claim', 'recover', 'transfer', 'return', 'escalate')),
  target_id integer references terranova.staff (id) on delete restrict,
  target_name text,
  revision integer not null,
  at timestamptz not null default now()
);
create index conversation_events_idx on terranova.conversation_events (conversation_id, id);

alter table terranova.conversations enable row level security;
alter table terranova.conversation_messages enable row level security;
alter table terranova.conversation_events enable row level security;
revoke all on table terranova.conversations, terranova.conversation_messages, terranova.conversation_events
  from public, anon, authenticated, service_role;
revoke all on sequence terranova.conversations_id_seq, terranova.conversation_messages_id_seq,
  terranova.conversation_events_id_seq from public, anon, authenticated, service_role;

-- ---------- Protecciones ----------
create function terranova.conversation_no_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'El historial de atención no puede eliminarse.' using errcode = 'PT409';
end $$;
create trigger conversations_keep before delete on terranova.conversations
  for each row execute function terranova.conversation_no_delete();
create trigger conversation_messages_keep before delete on terranova.conversation_messages
  for each row execute function terranova.conversation_no_delete();
create trigger conversation_events_keep before delete or update on terranova.conversation_events
  for each row execute function terranova.conversation_no_delete();

-- ---------- Ayudantes privados ----------
create function terranova.conversation_json(c terranova.conversations) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'kind', c.kind, 'contactName', c.contact_name,
    'status', c.status, 'assigneeId', c.assignee_id,
    'assigneeName', (select name from terranova.staff where id = c.assignee_id),
    'revision', c.revision, 'updatedAt', terranova.cash_time(c.updated_at));
$$;

create function terranova.conversation_lock(p_id integer) returns terranova.conversations
language plpgsql set search_path = '' as $$
declare v terranova.conversations;
begin
  select * into v from terranova.conversations where id = p_id for update;
  if not found then
    raise exception 'Conversación no encontrada.' using errcode = 'PT404';
  end if;
  return v;
end $$;

-- Cambia estado y responsable, avanza la revisión, descarta la cola del bot y deja constancia.
create function terranova.conversation_move(
  p_id integer, p_status text, p_assignee integer, p_action text, p_actor terranova.staff)
returns void language plpgsql set search_path = '' as $$
declare v_revision integer;
begin
  update terranova.conversations
    set status = p_status, assignee_id = p_assignee, revision = revision + 1, updated_at = now()
    where id = p_id returning revision into v_revision;
  update terranova.conversation_messages set status = 'discarded'
    where conversation_id = p_id and author_type = 'bot' and status = 'pending';
  insert into terranova.conversation_events
    (conversation_id, actor_id, actor_name, action, target_id, target_name, revision)
  values (p_id, p_actor.id, p_actor.name, p_action, p_assignee,
    (select name from terranova.staff where id = p_assignee), v_revision);
end $$;

-- Contrato del bot, paso 1: p_revision es la revisión leída ANTES de generar la respuesta.
create function terranova.bot_prepare(p_id integer, p_revision integer, p_body text, p_request uuid)
returns integer language plpgsql set search_path = '' as $$
declare
  v_conversation terranova.conversations;
  v_message terranova.conversation_messages;
  v_id integer;
begin
  v_conversation := terranova.conversation_lock(p_id);
  select * into v_message from terranova.conversation_messages where request_id = p_request;
  if found then
    if v_message.conversation_id <> p_id or v_message.author_type <> 'bot'
       or v_message.body <> p_body or v_message.revision <> p_revision then
      raise exception 'La clave de la operación ya se usó con otros datos.' using errcode = 'PT409';
    end if;
    return v_message.id;
  end if;
  if v_conversation.status <> 'bot' or v_conversation.revision <> p_revision then
    raise exception 'La conversación cambió. La respuesta del bot se descarta.' using errcode = 'PT409';
  end if;
  insert into terranova.conversation_messages
    (conversation_id, author_type, author_name, body, status, revision, request_id)
  values (p_id, 'bot', 'Bot', p_body, 'pending', p_revision, p_request)
  returning id into v_id;
  update terranova.conversations set updated_at = now() where id = p_id;
  return v_id;
end $$;

-- Contrato del bot, paso 2: solo libera si el bot conserva la conversación en la misma revisión.
-- Sin transporte real, liberar un mensaje lo marca como simulado.
create function terranova.bot_release(p_id integer, p_message integer)
returns text language plpgsql set search_path = '' as $$
declare
  v_conversation terranova.conversations;
  v_message terranova.conversation_messages;
  v_status text;
begin
  v_conversation := terranova.conversation_lock(p_id);
  select * into v_message from terranova.conversation_messages
    where id = p_message and conversation_id = p_id and author_type = 'bot';
  if not found then
    raise exception 'Mensaje no encontrado.' using errcode = 'PT404';
  end if;
  if v_message.status <> 'pending' then return v_message.status; end if;
  -- El transporte real de canales aún no existe: sus mensajes permanecen pendientes.
  if v_conversation.status = 'bot' and v_conversation.revision = v_message.revision then
    if v_conversation.kind <> 'demo' then return 'pending'; end if;
    v_status := 'simulated';
  else
    v_status := 'discarded';
  end if;
  update terranova.conversation_messages set status = v_status where id = p_message;
  return v_status;
end $$;

-- ---------- RPC único de atención ----------
create function public.terranova_conversations(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_target terranova.staff;
  v_conversation terranova.conversations;
  v_message terranova.conversation_messages;
  v_id integer;
  v_revision integer;
  v_request uuid;
  v_text text;
  v_result jsonb;
begin
  if p_op is null or p_op not in ('list', 'detail', 'claim', 'reply', 'transfer', 'return',
      'demo_create', 'demo_prepare', 'demo_release', 'demo_escalate') then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;

  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  if v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para atender conversaciones.' using errcode = 'PT403';
  end if;

  if p_op = 'list' then
    select coalesce(jsonb_agg(terranova.conversation_json(c) order by c.updated_at desc, c.id desc), '[]'::jsonb)
      into v_result
    from terranova.conversations c where c.id in (
      select id from terranova.conversations order by updated_at desc, id desc limit 50);
    return jsonb_build_object('conversations', v_result);
  end if;

  if p_op = 'demo_create' then
    v_request := terranova.juuid(v_data, 'requestId');
    insert into terranova.conversations (kind, contact_name, request_id)
    values ('demo', 'Huésped Ficticio', v_request)
    on conflict (request_id) do nothing
    returning id into v_id;
    if v_id is null then
      select id into v_id from terranova.conversations where request_id = v_request;
    else
      insert into terranova.conversation_messages
        (conversation_id, author_type, author_name, body, status, revision)
      values (v_id, 'guest', 'Huésped Ficticio',
        'Hola, este es un mensaje de ejemplo. ¿A qué hora es la llegada?', 'received', 1);
      insert into terranova.conversation_events (conversation_id, actor_id, actor_name, action, revision)
      values (v_id, v_actor.id, v_actor.name, 'create', 1);
    end if;
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;

  v_id := terranova.jint(v_data, 'id', 'La conversación');

  if p_op = 'detail' then
    select * into v_conversation from terranova.conversations where id = v_id;
    if not found then
      raise exception 'Conversación no encontrada.' using errcode = 'PT404';
    end if;
    return jsonb_build_object(
      'conversation', terranova.conversation_json(v_conversation),
      'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'authorType', m.author_type,
          'authorName', m.author_name, 'body', m.body, 'status', m.status,
          'at', terranova.cash_time(m.created_at)) order by m.id), '[]'::jsonb)
        from (select * from terranova.conversation_messages
          where conversation_id = v_id order by id desc limit 100) m),
      'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'actorName', e.actor_name,
          'action', e.action, 'targetName', e.target_name,
          'at', terranova.cash_time(e.at)) order by e.id), '[]'::jsonb)
        from (select * from terranova.conversation_events
          where conversation_id = v_id order by id desc limit 50) e),
      -- Nombres de destino solo para quien puede transferir esta conversación.
      'colleagues', case
        when v_conversation.status = 'human'
          and (v_conversation.assignee_id = v_actor.id or v_actor.role = 'admin') then
          (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name)
              order by lower(s.name), s.id), '[]'::jsonb)
            from terranova.staff s
            where s.active and not s.must_change and s.role in ('admin', 'reception')
              and s.id <> v_conversation.assignee_id)
        else '[]'::jsonb end);
  end if;

  v_conversation := terranova.conversation_lock(v_id);
  if p_op like 'demo\_%' and v_conversation.kind <> 'demo' then
    raise exception 'La simulación solo admite conversaciones de ejemplo.' using errcode = 'PT403';
  end if;

  if p_op = 'demo_release' then
    return jsonb_build_object('ok', true, 'status',
      terranova.bot_release(v_id, terranova.jint(v_data, 'messageId', 'El mensaje')));
  end if;

  -- Un reintento de respuesta se reconoce antes de comparar la revisión.
  if p_op = 'reply' then
    v_request := terranova.juuid(v_data, 'requestId');
    v_text := terranova.jtext(v_data, 'body', 'El mensaje', 1, 1000, true);
    select * into v_message from terranova.conversation_messages where request_id = v_request;
    if found then
      if v_message.conversation_id <> v_id or v_message.author_id is distinct from v_actor.id
         or v_message.body <> v_text then
        raise exception 'La clave de la operación ya se usó con otros datos.' using errcode = 'PT409';
      end if;
      return jsonb_build_object('ok', true, 'messageId', v_message.id);
    end if;
  end if;

  v_revision := terranova.jint(v_data, 'expectedRevision', 'La revisión');

  if p_op = 'demo_prepare' then
    return jsonb_build_object('ok', true, 'messageId', terranova.bot_prepare(v_id, v_revision,
      'Respuesta de ejemplo del bot: Recepción confirma el horario de llegada.',
      terranova.juuid(v_data, 'requestId')));
  end if;

  if v_conversation.revision <> v_revision then
    raise exception 'La conversación cambió. Revisa su estado actual.' using errcode = 'PT409';
  end if;

  if p_op = 'demo_escalate' then
    if v_conversation.status <> 'bot' then
      raise exception 'La conversación ya salió del bot.' using errcode = 'PT409';
    end if;
    perform terranova.conversation_move(v_id, 'waiting', null, 'escalate', v_actor);

  elsif p_op = 'claim' then
    if v_conversation.status <> 'human' then
      perform terranova.conversation_move(v_id, 'human', v_actor.id, 'claim', v_actor);
    elsif v_actor.role = 'admin' and v_conversation.assignee_id <> v_actor.id then
      perform terranova.conversation_move(v_id, 'human', v_actor.id, 'recover', v_actor);
    else
      raise exception 'La conversación ya tiene responsable.' using errcode = 'PT409';
    end if;

  elsif v_conversation.status <> 'human' then
    raise exception 'Primero toma la conversación.' using errcode = 'PT409';

  elsif p_op = 'transfer' then
    if v_conversation.assignee_id <> v_actor.id and v_actor.role <> 'admin' then
      raise exception 'Solo el responsable o Administración pueden transferir.' using errcode = 'PT403';
    end if;
    select * into v_target from terranova.staff
      where id = terranova.jint(v_data, 'staffId', 'El compañero');
    if not found or not v_target.active or v_target.must_change
       or v_target.role not in ('admin', 'reception') or v_target.id = v_conversation.assignee_id then
      raise exception 'Elige otro compañero activo de Recepción o Administración.' using errcode = 'PT400';
    end if;
    perform terranova.conversation_move(v_id, 'human', v_target.id, 'transfer', v_actor);

  else
    if v_conversation.assignee_id <> v_actor.id then
      raise exception 'Solo el responsable puede realizar esta acción.' using errcode = 'PT403';
    end if;
    if p_op = 'return' then
      perform terranova.conversation_move(v_id, 'bot', null, 'return', v_actor);
    else
      insert into terranova.conversation_messages
        (conversation_id, author_type, author_id, author_name, body, status, revision, request_id)
      values (v_id, 'staff', v_actor.id, v_actor.name, v_text,
        case when v_conversation.kind = 'demo' then 'simulated' else 'pending' end,
        v_conversation.revision, v_request)
      returning id into v_id;
      update terranova.conversations set updated_at = now() where id = v_conversation.id;
      return jsonb_build_object('ok', true, 'messageId', v_id);
    end if;
  end if;

  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

revoke all on function public.terranova_conversations(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_conversations(text, text, jsonb) to service_role;
revoke all on function terranova.conversation_no_delete(),
  terranova.conversation_json(terranova.conversations), terranova.conversation_lock(integer),
  terranova.conversation_move(integer, text, integer, text, terranova.staff),
  terranova.bot_prepare(integer, integer, text, uuid), terranova.bot_release(integer, integer)
  from public, anon, authenticated, service_role;
