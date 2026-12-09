-- Hotel Terranova: solicitudes de recuperación de acceso atendidas por Administración.
-- Requiere 20261209123000_team.sql. Acceso exclusivo mediante public.terranova_password_recovery (solo service_role).

-- Una sola solicitud pendiente por persona; no guarda credenciales ni texto libre.
create table terranova.password_recovery (
  staff_id integer primary key references terranova.staff (id) on delete cascade,
  requested_at timestamptz not null default now(),
  request_id uuid not null default gen_random_uuid()
);
alter table terranova.password_recovery enable row level security;
revoke all on table terranova.password_recovery from public, anon, authenticated, service_role;

create function public.terranova_password_recovery(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_username text;
  v_id integer;
  v_request_id uuid;
  v_result jsonb;
begin
  -- Pública (sin sesión): responde igual exista o no la cuenta.
  if p_op = 'request' then
    v_username := terranova.jusername(v_data -> 'username');
    insert into terranova.password_recovery (staff_id)
      select id from terranova.staff where username = v_username and active
      on conflict (staff_id) do nothing;
    return jsonb_build_object('ok', true);
  end if;

  if p_op is null or p_op not in ('list', 'snapshot', 'resolve') then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  perform terranova.require_admin(v_actor);

  if p_op = 'list' then
    select coalesce(jsonb_agg(jsonb_build_object(
        'staffId', r.staff_id,
        'requestedAt', to_char(r.requested_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      order by r.requested_at, r.staff_id), '[]'::jsonb)
      into v_result
    from terranova.password_recovery r join terranova.staff s on s.id = r.staff_id
    where s.active;
    return jsonb_build_object('requests', v_result);
  end if;

  v_id := terranova.jint(v_data, 'id', 'La persona');
  if p_op = 'snapshot' then
    select request_id into v_request_id from terranova.password_recovery where staff_id = v_id;
    return jsonb_build_object('requestId', v_request_id);
  end if;

  -- Cierra solo la solicitud que ya existía antes del restablecimiento.
  v_request_id := terranova.juuid(v_data, 'requestId');
  delete from terranova.password_recovery where staff_id = v_id and request_id = v_request_id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.terranova_password_recovery(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_password_recovery(text, text, jsonb) to service_role;
