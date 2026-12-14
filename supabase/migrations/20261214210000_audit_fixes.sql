-- Correcciones de la auditoría del 14 de diciembre de 2026.
-- 1. Límite de intentos fallidos de ingreso. Supabase Auth limita por IP y todo llega desde Cloudflare.
-- 2. Una habitación con la salida vencida y el huésped adentro no se ofrece desde hoy.
-- 3. Un mensaje del personal que esperó más de 24 horas ya no se envía: queda como no enviado en la Bandeja.

-- ---------- 1. Intentos de ingreso ----------
create table terranova.login_attempts (
  key_hash text primary key check (key_hash ~ '^[0-9a-f]{64}$'),
  attempts integer not null default 1 check (attempts > 0),
  started_at timestamptz not null default now()
);
create index login_attempts_started_idx on terranova.login_attempts (started_at);
alter table terranova.login_attempts enable row level security;
revoke all on terranova.login_attempts from public, anon, authenticated, service_role;

create function public.terranova_login_guard(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client text := p_data ->> 'client';
  v_user text := lower(btrim(coalesce(p_data ->> 'username', '')));
  v_keys text[];
  v_limits integer[] := array[8, 40, 60];
  v_count integer;
begin
  if p_op is null or p_op not in ('attempt', 'success') or p_token is not null
     or v_client is null or v_client !~ '^[0-9a-f]{64}$' or char_length(v_user) not between 1 and 64 then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  -- Origen con esa cuenta, origen y cuenta. Solo se guardan huellas, siempre en el mismo orden.
  v_keys := array[
    encode(sha256(convert_to('pair:' || v_client || ':' || v_user, 'UTF8')), 'hex'),
    encode(sha256(convert_to('client:' || v_client, 'UTF8')), 'hex'),
    encode(sha256(convert_to('user:' || v_user, 'UTF8')), 'hex')];

  if p_op = 'success' then
    -- El total de la cuenta se conserva: un ingreso legítimo no reinicia un ataque desde otros lugares.
    delete from terranova.login_attempts where key_hash = any (v_keys[1:2]);
    return jsonb_build_object('ok', true);
  end if;

  delete from terranova.login_attempts where started_at < now() - interval '1 day';
  for i in 1..3 loop
    insert into terranova.login_attempts as a (key_hash) values (v_keys[i])
    on conflict (key_hash) do update set
      attempts = case when a.started_at < now() - interval '15 minutes' then 1 else a.attempts + 1 end,
      started_at = case when a.started_at < now() - interval '15 minutes' then now() else a.started_at end
    returning attempts into v_count;
    -- El error revierte este intento: el bloqueo dura hasta que se cumplen los 15 minutos del primero.
    if v_count > v_limits[i] then
      raise exception 'Demasiados intentos. Espera 15 minutos antes de volver a intentarlo.' using errcode = 'PT429';
    end if;
  end loop;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.terranova_login_guard(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_login_guard(text, text, jsonb) to service_role;

-- ---------- 2. Habitaciones con la salida vencida ----------
create or replace function terranova.free_rooms(p_mode text, p_from date, p_to date, p_guests integer)
returns setof terranova.rooms
language sql stable set search_path = '' as $$
  select r.* from terranova.rooms r
  where r.mode = p_mode and r.active and r.capacity >= p_guests
    and (r.web_visible or current_setting('terranova.public_only', true) is distinct from 'on')
    and not exists (select 1 from terranova.reservation_nights n
      where n.room_id = r.id and n.night >= p_from and n.night < p_to)
    -- Debió salir antes de hoy y sigue adentro: no hay cupo desde hoy hasta registrar la salida.
    and not exists (select 1 from terranova.stays s join terranova.reservations v on v.id = s.reservation_id
      where s.room_id = r.id and s.checked_out_at is null
        and v.check_out < (now() at time zone 'America/Bogota')::date
        and p_from <= (now() at time zone 'America/Bogota')::date);
$$;

-- ---------- 3. Mensajes que esperaron demasiado ----------
alter function public.terranova_bot(text, text, jsonb) set schema terranova;
alter function terranova.terranova_bot(text, text, jsonb) rename to bot_core;
revoke all on function terranova.bot_core(text, text, jsonb) from public, anon, authenticated, service_role;

create function public.terranova_bot(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Con confirmaciones por registrar se espera a la siguiente vuelta: lo ya enviado no debe figurar como fallido.
  if p_op = 'sync' and p_token is null and coalesce(p_data -> 'acks', '[]'::jsonb) = '[]'::jsonb then
    update terranova.conversation_messages set status = 'failed'
      where author_type = 'staff' and status = 'pending' and created_at < now() - interval '24 hours';
  end if;
  return terranova.bot_core(p_op, p_token, p_data);
end $$;
revoke all on function public.terranova_bot(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_bot(text, text, jsonb) to service_role;
