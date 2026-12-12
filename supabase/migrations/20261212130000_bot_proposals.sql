-- Hotel Terranova: reservas propuestas por el bot de WhatsApp y autorizadas por Recepción.
-- Requiere 20261210224500_room_extras.sql y 20261211020000_whatsapp_bot.sql. Aditiva y sin datos.
-- El bot solo crea una solicitud pendiente: no ocupa habitación hasta que una persona la autoriza con el
-- procedimiento normal (terranova_site, request_confirm). Al decidir, el huésped recibe el aviso en su chat.

create table terranova.bot_proposals (
  stay_request_id integer primary key references terranova.stay_requests (id) on delete restrict,
  conversation_id integer not null references terranova.conversations (id) on delete restrict,
  created_at timestamptz not null default now()
);
create index bot_proposals_conversation_idx on terranova.bot_proposals (conversation_id);
alter table terranova.bot_proposals enable row level security;
revoke all on table terranova.bot_proposals from public, anon, authenticated, service_role;

create function terranova.spanish_day(p_date date) returns text
language sql immutable set search_path = '' as $$
  select extract(day from p_date)::integer || ' de ' || (array['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'])[extract(month from p_date)::integer];
$$;

-- La decisión y el aviso quedan en la misma transacción. El mensaje entra a la cola que el bot ya envía.
create function terranova.bot_proposal_notify() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_conversation terranova.conversations;
  v_total bigint;
  v_body text;
begin
  select c.* into v_conversation from terranova.bot_proposals p
    join terranova.conversations c on c.id = p.conversation_id where p.stay_request_id = new.id;
  if not found then return null; end if;
  if new.status = 'confirmed' then
    select r.total + coalesce((select sum(x.amount) from terranova.reservation_extras x where x.reservation_id = r.id), 0)
      into v_total from terranova.reservations r where r.id = new.reservation_id;
    v_body := 'Listo, ' || split_part(new.guest_name, ' ', 1) || ', tu reserva quedó confirmada: ' || new.category
      || ' para ' || new.guests || case when new.guests = 1 then ' persona' else ' personas' end
      || ', del ' || terranova.spanish_day(new.check_in) || ' al ' || terranova.spanish_day(new.check_out)
      || '. Son $' || replace(to_char(v_total, 'FM999,999,999,999'), ',', '.') || ' en total. ¡Te esperamos!';
  else
    -- El motivo es interno y no se envía.
    v_body := 'Te cuento que no nos fue posible apartarte la habitación del ' || terranova.spanish_day(new.check_in)
      || ' al ' || terranova.spanish_day(new.check_out) || '. ¿Te sirve otra fecha?';
  end if;
  insert into terranova.conversation_messages (conversation_id, author_type, author_id, author_name, body, status, revision)
  values (v_conversation.id, 'staff', new.decided_by, (select name from terranova.staff where id = new.decided_by),
    v_body, 'pending', v_conversation.revision);
  update terranova.conversations set updated_at = now() where id = v_conversation.id;
  return null;
end $$;
create trigger stay_request_bot_notify after update on terranova.stay_requests
  for each row when (old.status = 'pending' and new.status <> 'pending')
  execute function terranova.bot_proposal_notify();

create function public.terranova_proposals(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_mode text;
  v_actor terranova.staff;
  v_conversation terranova.conversations;
  v_result jsonb;
begin
  if p_op is null or p_op not in ('propose', 'list') or jsonb_typeof(v_data) <> 'object' then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;

  -- Bot: autenticado por el gateway con su clave. Nunca trae una sesión del personal.
  if p_op = 'propose' then
    if p_token is not null then
      raise exception 'Operación no válida.' using errcode = 'PT400';
    end if;
    select * into v_conversation from terranova.conversations
      where id = terranova.jint(v_data, 'id', 'La conversación') and kind = 'channel';
    if not found then
      raise exception 'Conversación no encontrada.' using errcode = 'PT404';
    end if;
    if v_conversation.contact_phone is null then
      raise exception 'Falta el teléfono del huésped.' using errcode = 'PT400';
    end if;
    -- La solicitud pública valida fechas, cupo, tarifa, límites por teléfono e idempotencia.
    -- Con mode = real, el modo de ejemplo se rechaza.
    v_result := public.terranova_site('request', null, jsonb_build_object(
      'mode', 'real', 'requestId', v_data -> 'requestId', 'checkIn', v_data -> 'checkIn', 'checkOut', v_data -> 'checkOut',
      'guests', v_data -> 'guests', 'category', v_data -> 'category', 'guestName', v_data -> 'guestName',
      'amenities', coalesce(v_data -> 'amenities', '[]'::jsonb), 'extras', coalesce(v_data -> 'extras', '[]'::jsonb),
      'expectedNightlyRate', v_data -> 'expectedNightlyRate',
      'expectedExtraPrices', coalesce(v_data -> 'expectedExtraPrices', '{}'::jsonb),
      'expectedExtrasTotal', coalesce(v_data -> 'expectedExtrasTotal', '0'::jsonb),
      'contact', '+' || v_conversation.contact_phone,
      'clientHash', encode(sha256(convert_to('terranova.whatsapp:' || v_conversation.contact_phone, 'UTF8')), 'hex')));
    insert into terranova.bot_proposals (stay_request_id, conversation_id)
      select s.id, v_conversation.id from terranova.stay_requests s where s.request_id = terranova.juuid(v_data, 'requestId')
      on conflict (stay_request_id) do nothing;
    return jsonb_build_object('ok', true, 'reference', v_result ->> 'reference');
  end if;

  v_actor := terranova.auth_session(p_token, false);
  if v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para esta operación.' using errcode = 'PT403';
  end if;
  select mode into v_mode from terranova.cash_config;
  -- Cada propuesta trae una habitación libre que cumple lo ofrecido. La confirmación vuelve a comprobarlo todo.
  return jsonb_build_object('mode', v_mode, 'proposals', (
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'reference', s.reference, 'conversationId', p.conversation_id,
        'guestName', s.guest_name, 'contact', s.contact, 'category', s.category, 'guests', s.guests,
        'checkIn', to_char(s.check_in, 'YYYY-MM-DD'), 'checkOut', to_char(s.check_out, 'YYYY-MM-DD'),
        'amenities', to_jsonb(s.amenities), 'lines', s.quote -> 'lines', 'nightlyRate', s.quote -> 'nightlyRate',
        'total', (s.quote ->> 'nightlyRate')::bigint * (s.check_out - s.check_in) + (s.quote ->> 'total')::bigint,
        'createdAt', terranova.cash_time(s.created_at),
        'room', (select jsonb_build_object('id', r.id, 'code', r.code)
          from terranova.free_rooms(s.mode, s.check_in, s.check_out, s.guests) r
          where r.category = s.category and r.amenities = s.amenities
            and to_jsonb(r.nightly_rate) = s.quote -> 'nightlyRate'
            and terranova.offered_extras(r) @> terranova.extra_unit_prices(s.quote -> 'lines')
          order by r.code limit 1)) order by s.id), '[]'::jsonb)
    from terranova.bot_proposals p join terranova.stay_requests s on s.id = p.stay_request_id
    where s.mode = v_mode and s.status = 'pending' and s.check_out > (now() at time zone 'America/Bogota')::date));
end $$;

revoke all on function public.terranova_proposals(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_proposals(text, text, jsonb) to service_role;
revoke all on function terranova.spanish_day(date), terranova.bot_proposal_notify()
  from public, anon, authenticated, service_role;
