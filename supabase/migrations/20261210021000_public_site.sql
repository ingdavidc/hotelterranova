-- Hotel Terranova: web pública (disponibilidad, solicitudes de estancia) y contenido publicado.
-- Requiere, en orden: team, cash_folios, cash_refunds, reservations y operations. No siembra datos.
-- Acceso exclusivo mediante public.terranova_site (solo service_role).
-- Una solicitud NO ocupa habitaciones: solo la confirmación manual del personal crea la reserva.

create table terranova.stay_requests (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  reference text not null unique,
  request_id uuid not null unique,
  payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
  client_hash text not null check (client_hash ~ '^[a-f0-9]{64}$'),
  category text not null check (char_length(category) between 2 and 60),
  guests integer not null check (guests between 1 and 20),
  check_in date not null,
  check_out date not null,
  guest_name text not null check (char_length(guest_name) between 2 and 80),
  contact text not null check (char_length(contact) between 7 and 100),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  reservation_id integer unique references terranova.reservations (id) on delete restrict,
  decided_by integer references terranova.staff (id) on delete restrict,
  decided_at timestamptz,
  reject_reason text check (char_length(reject_reason) between 5 and 200),
  created_at timestamptz not null default now(),
  check (check_out - check_in between 1 and 90),
  check ((status = 'confirmed') = (reservation_id is not null))
);
create index stay_requests_recent_idx on terranova.stay_requests (mode, created_at);

create table terranova.site_content (
  mode text primary key check (mode in ('example', 'real')),
  version integer not null check (version > 0),
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  updated_by integer not null references terranova.staff (id) on delete restrict,
  updated_at timestamptz not null default now()
);

alter table terranova.stay_requests enable row level security;
alter table terranova.site_content enable row level security;
revoke all on table terranova.stay_requests, terranova.site_content from public, anon, authenticated, service_role;
revoke all on sequence terranova.stay_requests_id_seq from public, anon, authenticated, service_role;

create function public.terranova_site(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_request terranova.stay_requests;
  v_site terranova.site_content;
  v_mode text;
  v_from date;
  v_to date;
  v_guests integer;
  v_id integer;
  v_uuid uuid;
  v_hash text;
  v_client text;
  v_name text;
  v_contact text;
  v_category text;
  v_reason text;
  v_version integer;
  v_result jsonb;
begin
  if p_op is null or p_op not in ('availability', 'request', 'content',
      'requests', 'request_confirm', 'request_reject', 'content_save') then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;
  select mode into v_mode from terranova.cash_config;

  -- ===== Público: nunca devuelve habitaciones, personas, cuentas ni contactos =====
  if p_op = 'content' then
    select * into v_site from terranova.site_content where mode = v_mode;
    return jsonb_build_object('example', v_mode = 'example',
      'version', coalesce(v_site.version, 0), 'content', v_site.content);

  elsif p_op in ('availability', 'request') then
    v_from := terranova.jdate(v_data, 'checkIn');
    v_to := terranova.jdate(v_data, 'checkOut');
    v_guests := terranova.jint(v_data, 'guests', 'El número de huéspedes');
    perform terranova.check_stay(v_from, v_to);
    if v_guests > 20 then
      raise exception 'El número de huéspedes no es válido.' using errcode = 'PT400';
    end if;

    if p_op = 'availability' then
      return jsonb_build_object('example', v_mode = 'example',
        'checkIn', to_char(v_from, 'YYYY-MM-DD'), 'checkOut', to_char(v_to, 'YYYY-MM-DD'),
        'nights', v_to - v_from, 'guests', v_guests, 'currency', 'COP',
        'categories', (select coalesce(jsonb_agg(jsonb_build_object(
              'category', c.category, 'available', c.available, 'nightlyRateFrom', c.rate,
              'totalFrom', c.rate * (v_to - v_from)) order by c.rate, c.category), '[]'::jsonb)
          from (select r.category, count(*) as available, min(r.nightly_rate) as rate
            from terranova.free_rooms(v_mode, v_from, v_to, v_guests) r group by r.category) c));
    end if;

    perform pg_advisory_xact_lock(hashtextextended('terranova.stay_requests', 0));
    if v_data ->> 'mode' is distinct from v_mode then
      raise exception 'La disponibilidad cambió. Consulta de nuevo.' using errcode = 'PT409';
    end if;
    v_uuid := terranova.juuid(v_data, 'requestId');
    v_hash := encode(sha256(convert_to((v_data - 'requestId' - 'clientHash')::text, 'UTF8')), 'hex');
    select * into v_request from terranova.stay_requests where request_id = v_uuid;
    if found then
      if v_request.payload_hash <> v_hash or v_request.mode <> v_mode then
        raise exception 'La clave de la solicitud ya se usó con otros datos.' using errcode = 'PT409';
      end if;
      return jsonb_build_object('ok', true, 'reference', v_request.reference, 'example', v_mode = 'example');
    end if;

    v_name := terranova.jtext(v_data, 'guestName', 'El nombre', 2, 80);
    v_contact := terranova.jtext(v_data, 'contact', 'El teléfono o correo', 7, 100);
    v_category := terranova.jtext(v_data, 'category', 'La categoría', 2, 60);
    if not (v_contact ~ '^[^@ ]+@[^@ ]+\.[^@ ]+$'
        or (v_contact ~ '^\+?[0-9 ()-]+$'
          and char_length(regexp_replace(v_contact, '[^0-9]', '', 'g')) between 7 and 15)) then
      raise exception 'Escribe un solo teléfono o correo válido.' using errcode = 'PT400';
    end if;
    v_client := v_data ->> 'clientHash';
    if v_client is null or v_client !~ '^[a-f0-9]{64}$' then
      raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
    end if;
    -- Límites sin servicios externos: 5 por origen y 60 en total cada hora.
    if (select count(*) from terranova.stay_requests
          where mode = v_mode and client_hash = v_client and created_at > now() - interval '1 hour') >= 5
       or (select count(*) from terranova.stay_requests
          where mode = v_mode and created_at > now() - interval '1 hour') >= 60 then
      raise exception 'Se recibieron demasiadas solicitudes. Intenta más tarde.' using errcode = 'PT429';
    end if;
    if not exists (select 1 from terranova.free_rooms(v_mode, v_from, v_to, v_guests) r where r.category = v_category) then
      raise exception 'Esa categoría ya no está disponible en esas fechas.' using errcode = 'PT409';
    end if;
    insert into terranova.stay_requests (mode, reference, request_id, payload_hash, client_hash, category,
      guests, check_in, check_out, guest_name, contact)
    values (v_mode, 'SOL-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), v_uuid, v_hash,
      v_client, v_category, v_guests, v_from, v_to, v_name, v_contact)
    returning * into v_request;
    return jsonb_build_object('ok', true, 'reference', v_request.reference, 'example', v_mode = 'example');
  end if;

  -- ===== Personal =====
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  if v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para esta operación.' using errcode = 'PT403';
  end if;

  if p_op = 'requests' then
    return jsonb_build_object('example', v_mode = 'example', 'requests', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', s.id, 'reference', s.reference, 'guestName', s.guest_name, 'contact', s.contact,
          'category', s.category, 'guests', s.guests, 'checkIn', to_char(s.check_in, 'YYYY-MM-DD'),
          'checkOut', to_char(s.check_out, 'YYYY-MM-DD'), 'createdAt', terranova.cash_time(s.created_at))
        order by s.check_in, s.id), '[]'::jsonb)
      from (select * from terranova.stay_requests
        where mode = v_mode and status = 'pending' and check_out > (now() at time zone 'America/Bogota')::date
        order by check_in, id limit 100) s),
      'decided', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', s.id, 'reference', s.reference, 'contact', s.contact, 'status', s.status,
          'reservationId', s.reservation_id) order by s.decided_at desc, s.id desc), '[]'::jsonb)
      from (select * from terranova.stay_requests
        where mode = v_mode and status <> 'pending'
        order by decided_at desc, id desc limit 10) s));
  end if;

  if p_op = 'content_save' then
    perform terranova.require_admin(v_actor);
    perform pg_advisory_xact_lock(hashtextextended('terranova.site_content', 0));
    if v_data ->> 'mode' is distinct from v_mode then
      raise exception 'El modo de operación cambió. Actualiza la página.' using errcode = 'PT409';
    end if;
    if jsonb_typeof(v_data -> 'content') is distinct from 'object'
       or octet_length((v_data -> 'content')::text) > 65536
       or jsonb_typeof(v_data -> 'version') is distinct from 'number' then
      raise exception 'El contenido no es válido.' using errcode = 'PT400';
    end if;
    select * into v_site from terranova.site_content where mode = v_mode;
    v_version := coalesce(v_site.version, 0);
    if (v_data ->> 'version')::numeric <> v_version then
      raise exception 'Otra sesión publicó cambios. Recarga la versión publicada antes de guardar.' using errcode = 'PT409';
    end if;
    insert into terranova.site_content (mode, version, content, updated_by)
    values (v_mode, v_version + 1, v_data -> 'content', v_actor.id)
    on conflict (mode) do update set version = excluded.version, content = excluded.content,
      updated_by = excluded.updated_by, updated_at = now();
    return jsonb_build_object('ok', true, 'version', v_version + 1);
  end if;

  -- Mismo primer bloqueo que las reservas para no invertir el orden.
  perform pg_advisory_xact_lock(hashtextextended('terranova.reservations', 0));
  select mode into v_mode from terranova.cash_config;
  if v_data ->> 'mode' is distinct from v_mode then
    raise exception 'El modo de operación cambió. Actualiza la página.' using errcode = 'PT409';
  end if;
  v_id := terranova.jint(v_data, 'id', 'La solicitud');
  select * into v_request from terranova.stay_requests where id = v_id and mode = v_mode for update;
  if not found then
    raise exception 'Solicitud no encontrada.' using errcode = 'PT404';
  end if;

  if p_op = 'request_confirm' then
    -- Un reintento devuelve la misma reserva vinculada.
    if v_request.status = 'confirmed' then
      return jsonb_build_object('ok', true, 'id', v_request.reservation_id, 'reference', v_request.reference);
    end if;
    if v_request.status <> 'pending' then
      raise exception 'La solicitud ya fue rechazada.' using errcode = 'PT409';
    end if;
    v_id := terranova.jint(v_data, 'roomId', 'La habitación');
    if not exists (select 1 from terranova.rooms where id = v_id and mode = v_mode and category = v_request.category) then
      raise exception 'Elige una habitación de la categoría solicitada.' using errcode = 'PT409';
    end if;
    -- La reserva la crea el procedimiento normal, con sus validaciones y su idempotencia.
    v_result := public.terranova_reservations('confirm', p_token, jsonb_build_object(
      'mode', v_mode, 'requestId', v_data -> 'requestId', 'roomId', v_id,
      'checkIn', to_char(v_request.check_in, 'YYYY-MM-DD'), 'checkOut', to_char(v_request.check_out, 'YYYY-MM-DD'),
      'guests', v_request.guests, 'guestName', v_request.guest_name,
      'expectedNightlyRate', v_data -> 'expectedNightlyRate'));
    update terranova.stay_requests
      set status = 'confirmed', reservation_id = (v_result ->> 'id')::integer,
          decided_by = v_actor.id, decided_at = now()
      where id = v_request.id;
    return jsonb_build_object('ok', true, 'id', (v_result ->> 'id')::integer, 'reference', v_request.reference);
  end if;

  if v_request.status = 'rejected' then
    return jsonb_build_object('ok', true, 'reference', v_request.reference);
  end if;
  if v_request.status <> 'pending' then
    raise exception 'La solicitud ya fue confirmada.' using errcode = 'PT409';
  end if;
  v_reason := terranova.jtext(v_data, 'reason', 'El motivo', 5, 200);
  update terranova.stay_requests
    set status = 'rejected', reject_reason = v_reason, decided_by = v_actor.id, decided_at = now()
    where id = v_request.id;
  return jsonb_build_object('ok', true, 'reference', v_request.reference);
end $$;

revoke all on function public.terranova_site(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_site(text, text, jsonb) to service_role;
