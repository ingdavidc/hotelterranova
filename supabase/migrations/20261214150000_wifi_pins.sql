-- Hotel Terranova: PIN de wifi en el MikroTik y bienvenida automática por WhatsApp.
-- Requiere 20261211010000_assistant.sql, 20261211020000_whatsapp_bot.sql y 20261214090000_service_prices.sql.
-- El router pregunta cada pocos segundos qué PIN están activos: del ingreso a la salida. Solo lee esos números.
-- La clave del router se guarda como huella en terranova.wifi_router y se carga aparte, nunca en el repositorio.

create table terranova.wifi_router (
  id boolean primary key default true check (id),
  key_hash text not null check (key_hash ~ '^[a-f0-9]{64}$')
);
-- Una bienvenida por estadía.
create table terranova.stay_welcomes (
  stay_id integer primary key references terranova.stays (id) on delete restrict,
  message_id integer not null unique references terranova.conversation_messages (id) on delete restrict
);
alter table terranova.wifi_router enable row level security;
alter table terranova.stay_welcomes enable row level security;
revoke all on table terranova.wifi_router, terranova.stay_welcomes from public, anon, authenticated, service_role;

create function terranova.wifi_network() returns text
language sql immutable set search_path = '' as $$ select 'HOTEL TERRANOVA'::text $$;

-- ---------- Router ----------
create function public.terranova_wifi(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- El router no trae sesión del personal: se identifica con la huella de su clave.
  if p_op is distinct from 'pins' or p_token is not null then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if not exists (select 1 from terranova.wifi_router where key_hash = p_data ->> 'keyHash') then
    raise exception 'El router no está autorizado.' using errcode = 'PT401';
  end if;
  -- Las estadías de ejemplo nunca abren el wifi real.
  return jsonb_build_object('pins', (select coalesce(jsonb_agg(distinct r.wifi_pin), '[]'::jsonb)
    from terranova.stay_records r join terranova.stays s on s.id = r.stay_id and s.mode = r.mode
    where r.mode = 'real' and s.checked_out_at is null
      and (select mode from terranova.cash_config) = 'real'));
end $$;

-- ---------- Bienvenida ----------
create function terranova.stay_welcome_body(p_stay integer) returns text
language sql stable set search_path = '' as $$
  select '¡Hola, ' || initcap(split_part(btrim(r.holder ->> 'name'), ' ', 1)) || '! Te damos la bienvenida al Hotel Terranova.'
    || E'\n\nEstás en la habitación ' || res.room_code || '. '
    || case when h.stay_id is not null
      then 'Tu rato de 3 horas va hasta las ' || ltrim(to_char(h.ends_at at time zone 'America/Bogota', 'HH12:MI'), '0')
        || case when extract(hour from h.ends_at at time zone 'America/Bogota') < 12 then ' a. m' else ' p. m' end
        || '. Si te pasas, se cobra la estadía completa.'
      else 'Tu salida es el ' || terranova.spanish_day(res.check_out)
        || coalesce('. Hora de salida: ' || nullif(rtrim(btrim(a.settings ->> 'checkOut'), '.'), ''), '') || '.' end
    || E'\n\nPara el wifi, conéctate a la red *' || terranova.wifi_network() || '* y escribe este PIN: *' || r.wifi_pin
    || '*. Sirve para 3 equipos a la vez y funciona hasta tu salida.'
    || coalesce(E'\n\nEn el hotel tienes: ' || (select left(string_agg(x, ', '), 500)
      from jsonb_array_elements_text(coalesce(a.settings -> 'services', '[]'::jsonb)) x) || '.', '')
    || E'\n\nSi necesitas algo, escríbeme por aquí.'
  from terranova.stay_records r
  join terranova.stays s on s.id = r.stay_id
  join terranova.reservations res on res.id = s.reservation_id
  left join terranova.short_stays h on h.stay_id = s.id
  left join terranova.assistant_settings a on true
  where r.stay_id = p_stay;
$$;

-- Se ejecuta al cerrar la transacción del ingreso, cuando el rato ya está registrado.
-- Un problema con el mensaje nunca impide el ingreso.
create function terranova.stay_welcome() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := regexp_replace(coalesce(new.holder ->> 'phoneCode', '') || coalesce(new.holder ->> 'phone', ''), '[^0-9]', '', 'g');
  v_conversation terranova.conversations;
  v_message integer;
begin
  -- En Colombia, solo celulares.
  if v_phone !~ '^[1-9][0-9]{7,14}$' or (v_phone ~ '^57' and v_phone !~ '^573[0-9]{9}$') then return null; end if;
  if exists (select 1 from terranova.stays where id = new.stay_id and checked_out_at is not null) then return null; end if;
  select * into v_conversation from terranova.conversations
    where kind = 'channel' and contact_phone = v_phone order by updated_at desc, id desc limit 1;
  if not found then
    insert into terranova.conversations (kind, contact_name, contact_phone, chat_key)
    values ('channel', left(btrim(new.holder ->> 'name'), 80), v_phone, v_phone || '@s.whatsapp.net')
    on conflict (chat_key) do update set contact_phone = excluded.contact_phone
    returning * into v_conversation;
  end if;
  insert into terranova.conversation_messages (conversation_id, author_type, author_name, body, status, revision)
  values (v_conversation.id, 'staff', 'Bienvenida automática', terranova.stay_welcome_body(new.stay_id), 'pending', v_conversation.revision)
  returning id into v_message;
  insert into terranova.stay_welcomes (stay_id, message_id) values (new.stay_id, v_message);
  update terranova.conversations set updated_at = now() where id = v_conversation.id;
  return null;
exception when others then
  raise warning 'Bienvenida no preparada: %', sqlstate;
  return null;
end $$;
create constraint trigger stay_record_welcome after insert on terranova.stay_records
  deferrable initially deferred for each row when (new.mode = 'real')
  execute function terranova.stay_welcome();

-- Si WhatsApp estuvo desconectado y el huésped ya salió, la bienvenida no se envía tarde.
create function terranova.stay_welcome_expire() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update terranova.conversation_messages set status = 'discarded'
    where status = 'pending' and id = (select message_id from terranova.stay_welcomes where stay_id = new.id);
  return null;
end $$;
create trigger stay_welcome_expire after update on terranova.stays
  for each row when (old.checked_out_at is null and new.checked_out_at is not null)
  execute function terranova.stay_welcome_expire();

-- ---------- Huésped conocido: igual que antes, con el nombre real de la red ----------
create or replace function terranova.bot_guest(p_phone text) returns jsonb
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
        'wifiNetwork', terranova.wifi_network(), 'wifiPin', wifi_pin) from current_stay)
  ) end;
$$;

revoke all on function public.terranova_wifi(text, text, jsonb), terranova.wifi_network(), terranova.stay_welcome_body(integer),
  terranova.stay_welcome(), terranova.stay_welcome_expire() from public, anon, authenticated;
grant execute on function public.terranova_wifi(text, text, jsonb) to service_role;
