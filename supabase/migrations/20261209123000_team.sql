-- Hotel Terranova: personal, sesiones, turnos y auditoría sobre Supabase.
-- Acceso exclusivo mediante public.terranova_team (solo service_role).

create schema if not exists terranova;
revoke all on schema terranova from public, anon, authenticated, service_role;

-- ---------- Tablas ----------
create table terranova.staff (
  id integer generated always as identity primary key,
  auth_id uuid not null unique references auth.users (id) on delete restrict,
  name text not null check (char_length(name) between 2 and 80),
  username text not null unique check (username ~ '^[a-z0-9._-]{3,32}$'),
  job_title text not null default '' check (char_length(job_title) <= 80),
  role text not null check (role in ('admin', 'reception', 'housekeeping')),
  active boolean not null default true,
  must_change boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table terranova.sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  staff_id integer not null references terranova.staff (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (expires_at > created_at)
);
create index sessions_staff_idx on terranova.sessions (staff_id, created_at);
create index sessions_expires_idx on terranova.sessions (expires_at);

create table terranova.shifts (
  id integer generated always as identity primary key,
  employee_id integer not null references terranova.staff (id) on delete restrict,
  starts_at timestamp not null,  -- hora local de Bogotá (sin DST)
  ends_at timestamp not null,
  notes text not null default '' check (char_length(notes) <= 500),
  cancelled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (ends_at - starts_at <= interval '24 hours')
);
create index shifts_employee_idx on terranova.shifts (employee_id, starts_at);
create index shifts_starts_idx on terranova.shifts (starts_at);

create table terranova.audit (
  id integer generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id integer references terranova.staff (id) on delete set null,
  actor_name text not null,
  action text not null check (action in (
    'auth.password_change', 'staff.bootstrap', 'staff.create', 'staff.update', 'staff.role',
    'staff.deactivate', 'staff.reactivate', 'staff.password_reset',
    'shift.create', 'shift.update', 'shift.cancel', 'shift.restore')),
  target_name text
);

-- El personal no se elimina.
create function terranova.block_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'El personal no puede eliminarse.' using errcode = 'PT409';
end $$;
create trigger staff_no_delete before delete on terranova.staff
  for each row execute function terranova.block_delete();

alter table terranova.staff enable row level security;
alter table terranova.sessions enable row level security;
alter table terranova.shifts enable row level security;
alter table terranova.audit enable row level security;
revoke all on all tables in schema terranova from public, anon, authenticated, service_role;
revoke all on all sequences in schema terranova from public, anon, authenticated, service_role;

-- ---------- Ayudantes privados ----------
create function terranova.jtext(p_data jsonb, p_key text, p_label text, p_min integer, p_max integer, p_multi boolean default false)
returns text language plpgsql immutable set search_path = '' as $$
declare v jsonb := p_data -> p_key; t text;
begin
  if v is null or jsonb_typeof(v) = 'null' then t := '';
  elsif jsonb_typeof(v) <> 'string' then
    raise exception '% no es válido.', p_label using errcode = 'PT400';
  else t := v #>> '{}';
  end if;
  t := regexp_replace(t, '^\s+|\s+$', '', 'g');
  if not p_multi then t := regexp_replace(t, '\s+', ' ', 'g'); end if;
  if t ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]' then
    raise exception '% contiene caracteres no permitidos.', p_label using errcode = 'PT400';
  end if;
  if char_length(t) < p_min then
    raise exception '% es obligatorio.', p_label using errcode = 'PT400';
  end if;
  if char_length(t) > p_max then
    raise exception '% no puede superar % caracteres.', p_label, p_max using errcode = 'PT400';
  end if;
  return t;
end $$;

create function terranova.jusername(p_value jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare t text;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'string' then
    raise exception 'El usuario no es válido.' using errcode = 'PT400';
  end if;
  t := regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g');
  if t !~ '^[A-Za-z0-9._-]{3,32}$' then
    raise exception 'El usuario debe tener de 3 a 32 caracteres: letras, números, punto, guion o guion bajo.' using errcode = 'PT400';
  end if;
  return lower(t);
end $$;

create function terranova.jrole(p_value jsonb) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if p_value is null or jsonb_typeof(p_value) <> 'string'
     or (p_value #>> '{}') not in ('admin', 'reception', 'housekeeping') then
    raise exception 'El perfil no es válido.' using errcode = 'PT400';
  end if;
  return p_value #>> '{}';
end $$;

create function terranova.jint(p_data jsonb, p_key text, p_label text) returns integer
language plpgsql immutable set search_path = '' as $$
declare v jsonb := p_data -> p_key; n numeric;
begin
  if v is not null and jsonb_typeof(v) = 'number' then n := (v #>> '{}')::numeric;
  elsif v is not null and jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^[0-9]{1,10}$' then n := (v #>> '{}')::numeric;
  else raise exception '% no es válido.', p_label using errcode = 'PT400';
  end if;
  if n <> trunc(n) or n <= 0 or n > 2147483647 then
    raise exception '% no es válido.', p_label using errcode = 'PT400';
  end if;
  return n::integer;
end $$;

create function terranova.jbool(p_data jsonb, p_key text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare v jsonb := p_data -> p_key;
begin
  if v is null or jsonb_typeof(v) <> 'boolean' then
    raise exception 'El estado no es válido.' using errcode = 'PT400';
  end if;
  return (v #>> '{}')::boolean;
end $$;

create function terranova.juuid(p_data jsonb, p_key text) returns uuid
language plpgsql immutable set search_path = '' as $$
declare v jsonb := p_data -> p_key;
begin
  if v is null or jsonb_typeof(v) <> 'string' then
    raise exception 'La identidad no es válida.' using errcode = 'PT400';
  end if;
  return (v #>> '{}')::uuid;
exception when invalid_text_representation then
  raise exception 'La identidad no es válida.' using errcode = 'PT400';
end $$;

-- Fecha AAAA-MM-DD opcional (null si falta).
create function terranova.jdate(p_data jsonb, p_key text) returns date
language plpgsql immutable set search_path = '' as $$
declare v jsonb := p_data -> p_key; s text; d date;
begin
  if v is null or jsonb_typeof(v) = 'null' then return null; end if;
  if jsonb_typeof(v) <> 'string' then
    raise exception 'Las fechas deben tener el formato AAAA-MM-DD.' using errcode = 'PT400';
  end if;
  s := v #>> '{}';
  if s !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Las fechas deben tener el formato AAAA-MM-DD.' using errcode = 'PT400';
  end if;
  d := s::date;
  if to_char(d, 'YYYY-MM-DD') <> s then
    raise exception 'Las fechas deben tener el formato AAAA-MM-DD.' using errcode = 'PT400';
  end if;
  return d;
exception when others then
  if sqlstate = 'PT400' then raise; end if;
  raise exception 'Las fechas deben tener el formato AAAA-MM-DD.' using errcode = 'PT400';
end $$;

-- Fecha y hora local AAAA-MM-DDTHH:mm (obligatoria).
create function terranova.jlocal(p_value jsonb) returns timestamp
language plpgsql immutable set search_path = '' as $$
declare s text; t timestamp;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'string' then
    raise exception 'Las fechas deben tener el formato AAAA-MM-DDTHH:mm (hora de Bogotá).' using errcode = 'PT400';
  end if;
  s := p_value #>> '{}';
  if s !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' then
    raise exception 'Las fechas deben tener el formato AAAA-MM-DDTHH:mm (hora de Bogotá).' using errcode = 'PT400';
  end if;
  t := replace(s, 'T', ' ')::timestamp;
  if to_char(t, 'YYYY-MM-DD"T"HH24:MI') <> s then
    raise exception 'Las fechas deben tener el formato AAAA-MM-DDTHH:mm (hora de Bogotá).' using errcode = 'PT400';
  end if;
  return t;
exception when others then
  if sqlstate = 'PT400' then raise; end if;
  raise exception 'Las fechas deben tener el formato AAAA-MM-DDTHH:mm (hora de Bogotá).' using errcode = 'PT400';
end $$;

create function terranova.public_user(s terranova.staff) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'name', s.name, 'username', s.username, 'jobTitle', s.job_title,
    'role', s.role, 'active', s.active, 'mustChangePassword', s.must_change);
$$;

create function terranova.shift_json(p_id integer) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'employeeId', s.employee_id, 'employeeName', e.name, 'role', e.role,
    'startsAt', to_char(s.starts_at, 'YYYY-MM-DD"T"HH24:MI'),
    'endsAt', to_char(s.ends_at, 'YYYY-MM-DD"T"HH24:MI'),
    'notes', s.notes, 'cancelled', s.cancelled)
  from terranova.shifts s join terranova.staff e on e.id = s.employee_id
  where s.id = p_id;
$$;

create function terranova.audit_add(p_actor_id integer, p_actor_name text, p_action text, p_target text)
returns void language sql set search_path = '' as $$
  insert into terranova.audit (actor_id, actor_name, action, target_name)
  values (p_actor_id, p_actor_name, p_action, p_target);
$$;

-- Sesión vigente (8 h) de personal activo; fila nula si no existe.
create function terranova.find_session(p_token text) returns terranova.staff
language plpgsql set search_path = '' as $$
declare v terranova.staff;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return v; end if;
  select st.* into v
  from terranova.sessions se join terranova.staff st on st.id = se.staff_id
  where se.token_hash = p_token and se.expires_at > now() and st.active;
  return v;
end $$;

create function terranova.auth_session(p_token text, p_allow_temp boolean) returns terranova.staff
language plpgsql set search_path = '' as $$
declare v terranova.staff;
begin
  v := terranova.find_session(p_token);
  if v.id is null then
    raise exception 'Inicia sesión para continuar.' using errcode = 'PT401';
  end if;
  if v.must_change and not p_allow_temp then
    raise exception 'Debes cambiar tu contraseña temporal antes de continuar.'
      using errcode = 'PT403', detail = 'password_change_required';
  end if;
  return v;
end $$;

create function terranova.require_admin(p_actor terranova.staff) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_actor.role <> 'admin' then
    raise exception 'No tienes permiso para realizar esta acción.' using errcode = 'PT403';
  end if;
end $$;

-- ---------- RPC único ----------
create function public.terranova_team(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_target terranova.staff;
  v_id integer;
  v_auth uuid;
  v_name text;
  v_username text;
  v_job text;
  v_role text;
  v_active boolean;
  v_from date;
  v_to date;
  v_emp integer;
  v_starts timestamp;
  v_ends timestamp;
  v_notes text;
  v_cancelled boolean;
  v_cur terranova.shifts;
  v_action text;
  v_email text;
  v_recent integer;
  v_admins integer;
  v_result jsonb;
begin
  if p_op is null then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;

  -- Un cambio de permisos espera a los comandos activos antes de revocar sus sesiones.
  if p_op in ('bootstrap_admin', 'staff_create', 'staff_update', 'staff_reset_begin') then
    perform pg_advisory_xact_lock(hashtextextended('terranova.admins', 0));
  elsif p_op not in ('session', 'login_lookup', 'logout') then
    perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  end if;

  -- ===== Sesión =====
  if p_op = 'session' then
    v_actor := terranova.find_session(p_token);
    if v_actor.id is null then return jsonb_build_object('user', null); end if;
    return jsonb_build_object('user', terranova.public_user(v_actor));

  elsif p_op = 'logout' then
    if p_token is not null and p_token ~ '^[0-9a-f]{64}$' then
      delete from terranova.sessions where token_hash = p_token;
    end if;
    return jsonb_build_object('ok', true);

  elsif p_op = 'login_lookup' then
    if jsonb_typeof(v_data -> 'username') = 'string'
       and btrim(v_data ->> 'username') ~ '^[A-Za-z0-9._-]{3,32}$' then
      v_username := lower(btrim(v_data ->> 'username'));
      select u.email::text, u.id into v_email, v_auth
      from terranova.staff st join auth.users u on u.id = st.auth_id
      where st.username = v_username and st.active;
    end if;
    return jsonb_build_object('authEmail', v_email, 'authId', v_auth);

  elsif p_op = 'session_start' then
    v_auth := terranova.juuid(v_data, 'authId');
    if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
      raise exception 'La sesión no es válida.' using errcode = 'PT400';
    end if;
    select * into v_target from terranova.staff where auth_id = v_auth and active for update;
    if not found then
      raise exception 'Credenciales no válidas.' using errcode = 'PT401';
    end if;
    select count(*) into v_recent from terranova.sessions
      where staff_id = v_target.id and created_at > now() - interval '15 minutes';
    if v_recent >= 20 then
      raise exception 'Demasiados intentos. Inténtalo más tarde.' using errcode = 'PT429';
    end if;
    delete from terranova.sessions where staff_id = v_target.id and expires_at <= now();
    begin
      insert into terranova.sessions (token_hash, staff_id, expires_at)
      values (p_token, v_target.id, now() + interval '8 hours');
    exception when unique_violation then
      raise exception 'La sesión ya existe.' using errcode = 'PT409';
    end;
    return jsonb_build_object('user', terranova.public_user(v_target));

  elsif p_op = 'password_context' then
    v_actor := terranova.auth_session(p_token, true);
    select u.email::text into v_email from auth.users u where u.id = v_actor.auth_id;
    return jsonb_build_object('authEmail', v_email, 'authId', v_actor.auth_id);

  elsif p_op = 'password_complete' then
    v_actor := terranova.auth_session(p_token, true);
    update terranova.staff set must_change = false, updated_at = now()
      where id = v_actor.id returning * into v_target;
    delete from terranova.sessions where staff_id = v_actor.id and token_hash <> p_token;
    perform terranova.audit_add(v_actor.id, v_actor.name, 'auth.password_change', v_actor.name);
    return jsonb_build_object('user', terranova.public_user(v_target));

  -- ===== Personal =====
  elsif p_op = 'bootstrap_admin' then
    if exists (select 1 from terranova.staff) then
      raise exception 'La configuración inicial ya se realizó.' using errcode = 'PT409';
    end if;
    v_auth := terranova.juuid(v_data, 'authId');
    v_name := terranova.jtext(v_data, 'name', 'El nombre', 2, 80);
    v_username := terranova.jusername(v_data -> 'username');
    if not exists (select 1 from auth.users where id = v_auth) then
      raise exception 'Identidad no encontrada.' using errcode = 'PT404';
    end if;
    insert into terranova.staff (auth_id, name, username, job_title, role, active, must_change)
    values (v_auth, v_name, v_username, 'Administración', 'admin', true, false)
    returning * into v_target;
    perform terranova.audit_add(v_target.id, 'Sistema', 'staff.bootstrap', v_name);
    return jsonb_build_object('staffMember', terranova.public_user(v_target));

  elsif p_op = 'staff_list' then
    v_actor := terranova.auth_session(p_token, false);
    perform terranova.require_admin(v_actor);
    select coalesce(jsonb_agg(terranova.public_user(s) order by s.active desc, lower(s.name), s.id), '[]'::jsonb)
      into v_result from terranova.staff s;
    return jsonb_build_object('staff', v_result);

  elsif p_op = 'staff_create' then
    v_actor := terranova.auth_session(p_token, false);
    perform terranova.require_admin(v_actor);
    v_auth := terranova.juuid(v_data, 'authId');
    v_name := terranova.jtext(v_data, 'name', 'El nombre', 2, 80);
    v_username := terranova.jusername(v_data -> 'username');
    v_job := terranova.jtext(v_data, 'jobTitle', 'El cargo', 0, 80);
    v_role := terranova.jrole(v_data -> 'role');
    if not exists (select 1 from auth.users where id = v_auth) then
      raise exception 'Identidad no encontrada.' using errcode = 'PT404';
    end if;
    begin
      insert into terranova.staff (auth_id, name, username, job_title, role, active, must_change)
      values (v_auth, v_name, v_username, v_job, v_role, true, true)
      returning * into v_target;
    exception when unique_violation then
      raise exception 'Ese usuario ya existe.' using errcode = 'PT409';
    end;
    perform terranova.audit_add(v_actor.id, v_actor.name, 'staff.create', v_name);
    return jsonb_build_object('staffMember', terranova.public_user(v_target));

  elsif p_op = 'staff_update' then
    v_actor := terranova.auth_session(p_token, false);
    perform terranova.require_admin(v_actor);
    if exists (select 1 from jsonb_object_keys(v_data) k
               where k <> all (array['id', 'name', 'username', 'jobTitle', 'role', 'active']))
       or (select count(*) from jsonb_object_keys(v_data)) < 2 then
      raise exception 'Los campos enviados no son válidos.' using errcode = 'PT400';
    end if;
    v_id := terranova.jint(v_data, 'id', 'La persona');
    select * into v_target from terranova.staff where id = v_id for update;
    if not found then
      raise exception 'Persona no encontrada.' using errcode = 'PT404';
    end if;
    v_name := v_target.name; v_username := v_target.username; v_job := v_target.job_title;
    v_role := v_target.role; v_active := v_target.active;
    if v_data ? 'name' then v_name := terranova.jtext(v_data, 'name', 'El nombre', 2, 80); end if;
    if v_data ? 'username' then v_username := terranova.jusername(v_data -> 'username'); end if;
    if v_data ? 'jobTitle' then v_job := terranova.jtext(v_data, 'jobTitle', 'El cargo', 0, 80); end if;
    if v_data ? 'role' then v_role := terranova.jrole(v_data -> 'role'); end if;
    if v_data ? 'active' then v_active := terranova.jbool(v_data, 'active'); end if;
    if v_target.id = v_actor.id and v_role <> v_target.role then
      raise exception 'No puedes cambiar tu propio perfil.' using errcode = 'PT400';
    end if;
    if v_target.id = v_actor.id and v_target.active and not v_active then
      raise exception 'No puedes desactivar tu propia cuenta.' using errcode = 'PT400';
    end if;
    if v_target.role = 'admin' and v_target.active
       and ((v_role <> 'admin') or not v_active) then
      select count(*) into v_admins from terranova.staff where role = 'admin' and active;
      if v_admins <= 1 then
        raise exception 'Debe quedar al menos un administrador activo.' using errcode = 'PT409';
      end if;
    end if;
    begin
      update terranova.staff
        set name = v_name, username = v_username, job_title = v_job, role = v_role,
            active = v_active, updated_at = now()
        where id = v_id;
    exception when unique_violation then
      raise exception 'Ese usuario ya existe.' using errcode = 'PT409';
    end;
    if v_role <> v_target.role or (v_target.active and not v_active) then
      delete from terranova.sessions where staff_id = v_id;
    end if;
    if v_name <> v_target.name or v_username <> v_target.username or v_job <> v_target.job_title then
      perform terranova.audit_add(v_actor.id, v_actor.name, 'staff.update', v_name);
    end if;
    if v_role <> v_target.role then
      perform terranova.audit_add(v_actor.id, v_actor.name, 'staff.role', v_name);
    end if;
    if v_target.active and not v_active then
      perform terranova.audit_add(v_actor.id, v_actor.name, 'staff.deactivate', v_name);
    end if;
    if not v_target.active and v_active then
      perform terranova.audit_add(v_actor.id, v_actor.name, 'staff.reactivate', v_name);
    end if;
    select * into v_target from terranova.staff where id = v_id;
    return jsonb_build_object('staffMember', terranova.public_user(v_target));

  elsif p_op = 'staff_reset_begin' then
    v_actor := terranova.auth_session(p_token, false);
    perform terranova.require_admin(v_actor);
    v_id := terranova.jint(v_data, 'id', 'La persona');
    if v_id = v_actor.id then
      raise exception 'Cambia tu propia contraseña desde tu cuenta.' using errcode = 'PT400';
    end if;
    select * into v_target from terranova.staff where id = v_id for update;
    if not found then
      raise exception 'Persona no encontrada.' using errcode = 'PT404';
    end if;
    update terranova.staff set must_change = true, updated_at = now()
      where id = v_id returning * into v_target;
    delete from terranova.sessions where staff_id = v_id;
    perform terranova.audit_add(v_actor.id, v_actor.name, 'staff.password_reset', v_target.name);
    return jsonb_build_object('authId', v_target.auth_id, 'staffMember', terranova.public_user(v_target));

  -- ===== Turnos =====
  elsif p_op in ('shifts_list', 'my_shifts_list') then
    v_actor := terranova.auth_session(p_token, false);
    if p_op = 'shifts_list' then perform terranova.require_admin(v_actor); end if;
    v_from := terranova.jdate(v_data, 'from');
    v_to := terranova.jdate(v_data, 'to');
    if v_from is not null and v_to is not null and v_from > v_to then
      raise exception 'La fecha inicial no puede ser posterior a la final.' using errcode = 'PT400';
    end if;
    select coalesce(jsonb_agg(terranova.shift_json(q.id) order by q.starts_at, q.id), '[]'::jsonb)
      into v_result
    from (
      select s.id, s.starts_at from terranova.shifts s
      where (p_op = 'shifts_list' or s.employee_id = v_actor.id)
        and (v_from is null or s.ends_at > v_from::timestamp)
        and (v_to is null or s.starts_at <= v_to::timestamp + interval '23 hours 59 minutes')
      order by s.starts_at, s.id
      limit 1000
    ) q;
    return jsonb_build_object('shifts', v_result);

  elsif p_op = 'shift_create' then
    v_actor := terranova.auth_session(p_token, false);
    perform terranova.require_admin(v_actor);
    v_emp := terranova.jint(v_data, 'employeeId', 'El empleado');
    v_starts := terranova.jlocal(v_data -> 'startsAt');
    v_ends := terranova.jlocal(v_data -> 'endsAt');
    v_notes := terranova.jtext(v_data, 'notes', 'Las notas', 0, 500, true);
    if v_ends <= v_starts then
      raise exception 'El fin del turno debe ser posterior al inicio.' using errcode = 'PT400';
    end if;
    if v_ends - v_starts > interval '24 hours' then
      raise exception 'El turno no puede superar 24 horas.' using errcode = 'PT400';
    end if;
    -- El bloqueo de la fila del empleado serializa altas, bajas y turnos.
    select * into v_target from terranova.staff where id = v_emp for update;
    if not found or not v_target.active then
      raise exception 'El empleado no existe o está inactivo.' using errcode = 'PT400';
    end if;
    if exists (select 1 from terranova.shifts
               where employee_id = v_emp and not cancelled
                 and starts_at < v_ends and ends_at > v_starts) then
      raise exception 'El turno se solapa con otro turno de la misma persona.' using errcode = 'PT409';
    end if;
    insert into terranova.shifts (employee_id, starts_at, ends_at, notes)
      values (v_emp, v_starts, v_ends, v_notes) returning id into v_id;
    perform terranova.audit_add(v_actor.id, v_actor.name, 'shift.create', v_target.name);
    return jsonb_build_object('shift', terranova.shift_json(v_id));

  elsif p_op = 'shift_update' then
    v_actor := terranova.auth_session(p_token, false);
    perform terranova.require_admin(v_actor);
    if exists (select 1 from jsonb_object_keys(v_data) k
               where k <> all (array['id', 'employeeId', 'startsAt', 'endsAt', 'notes', 'cancelled']))
       or (select count(*) from jsonb_object_keys(v_data)) < 2 then
      raise exception 'Los campos enviados no son válidos.' using errcode = 'PT400';
    end if;
    v_id := terranova.jint(v_data, 'id', 'El turno');
    if v_data ? 'cancelled' then v_cancelled := terranova.jbool(v_data, 'cancelled'); end if;
    select * into v_cur from terranova.shifts where id = v_id for update;
    if not found then
      raise exception 'Turno no encontrado.' using errcode = 'PT404';
    end if;
    v_cancelled := coalesce(v_cancelled, v_cur.cancelled);
    if v_cur.cancelled and v_cancelled
       and exists (select 1 from jsonb_object_keys(v_data) k where k not in ('id', 'cancelled')) then
      raise exception 'Un turno cancelado no puede modificarse.' using errcode = 'PT409';
    end if;
    v_emp := v_cur.employee_id; v_starts := v_cur.starts_at; v_ends := v_cur.ends_at; v_notes := v_cur.notes;
    if v_data ? 'employeeId' then v_emp := terranova.jint(v_data, 'employeeId', 'El empleado'); end if;
    if v_data ? 'startsAt' then v_starts := terranova.jlocal(v_data -> 'startsAt'); end if;
    if v_data ? 'endsAt' then v_ends := terranova.jlocal(v_data -> 'endsAt'); end if;
    if v_data ? 'notes' then v_notes := terranova.jtext(v_data, 'notes', 'Las notas', 0, 500, true); end if;
    if v_ends <= v_starts then
      raise exception 'El fin del turno debe ser posterior al inicio.' using errcode = 'PT400';
    end if;
    if v_ends - v_starts > interval '24 hours' then
      raise exception 'El turno no puede superar 24 horas.' using errcode = 'PT400';
    end if;
    select * into v_target from terranova.staff where id = v_emp for update;
    if not v_cancelled then
      if not found or not v_target.active then
        raise exception 'El empleado no existe o está inactivo.' using errcode = 'PT400';
      end if;
      if exists (select 1 from terranova.shifts
                 where employee_id = v_emp and not cancelled and id <> v_id
                   and starts_at < v_ends and ends_at > v_starts) then
        raise exception 'El turno se solapa con otro turno de la misma persona.' using errcode = 'PT409';
      end if;
    elsif not found then
      raise exception 'El empleado no existe o está inactivo.' using errcode = 'PT400';
    end if;
    update terranova.shifts
      set employee_id = v_emp, starts_at = v_starts, ends_at = v_ends, notes = v_notes,
          cancelled = v_cancelled, updated_at = now()
      where id = v_id;
    v_action := 'shift.update';
    if not v_cur.cancelled and v_cancelled then v_action := 'shift.cancel';
    elsif v_cur.cancelled and not v_cancelled then v_action := 'shift.restore';
    end if;
    perform terranova.audit_add(v_actor.id, v_actor.name, v_action, v_target.name);
    return jsonb_build_object('shift', terranova.shift_json(v_id));

  -- ===== Auditoría =====
  elsif p_op = 'audit_list' then
    v_actor := terranova.auth_session(p_token, false);
    perform terranova.require_admin(v_actor);
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', q.id,
        'at', to_char(q.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'actorName', q.actor_name, 'action', q.action, 'targetName', q.target_name)
      order by q.id desc), '[]'::jsonb)
      into v_result
    from (select * from terranova.audit order by id desc limit 100) q;
    return jsonb_build_object('events', v_result);

  else
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
end $$;

revoke all on function public.terranova_team(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_team(text, text, jsonb) to service_role;
revoke all on all functions in schema terranova from public, anon, authenticated, service_role;
