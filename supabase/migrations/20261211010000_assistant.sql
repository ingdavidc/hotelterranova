-- Hotel Terranova: datos que el asistente de WhatsApp comparte con los huéspedes
-- (contacto, horarios, servicios, medios de pago y políticas). Requiere team. No siembra datos.
-- Una sola fila. Administración la edita; la lectura pública solo devuelve el documento.
-- Acceso exclusivo mediante public.terranova_assistant (solo service_role).

create table terranova.assistant_settings (
  id boolean primary key default true check (id),
  version integer not null check (version > 0),
  settings jsonb not null check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 16384),
  updated_by integer not null references terranova.staff (id) on delete restrict,
  updated_at timestamptz not null default now()
);

alter table terranova.assistant_settings enable row level security;
revoke all on table terranova.assistant_settings from public, anon, authenticated, service_role;

-- Forma mínima del documento. El gateway valida tipos y longitudes campo por campo.
create function terranova.assistant_valid(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'object'
    and octet_length(p::text) <= 16384
    and not exists (select 1 from jsonb_object_keys(p) k where k not in (
      'receptionPhone', 'address', 'city', 'howToArrive', 'checkIn', 'checkOut',
      'services', 'paymentMethods', 'policies'))
    and jsonb_typeof(coalesce(p -> 'services', '[]')) = 'array'
    and jsonb_typeof(coalesce(p -> 'paymentMethods', '[]')) = 'array'
    and jsonb_typeof(coalesce(p -> 'policies', '{}')) = 'object'
    and not exists (select 1 from jsonb_object_keys(coalesce(p -> 'policies', '{}')) k
      where k not in ('reservation', 'cancellation', 'children', 'pets', 'smoking'))
$$;

create function public.terranova_assistant(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_row terranova.assistant_settings;
  v_version integer;
begin
  if p_op is null or p_op not in ('public', 'get', 'save') then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Los datos enviados no son válidos.' using errcode = 'PT400';
  end if;

  -- Público: lo mismo que el asistente dice a cualquier huésped. Sin autor ni fechas internas.
  if p_op = 'public' then
    select * into v_row from terranova.assistant_settings;
    return jsonb_build_object('version', coalesce(v_row.version, 0), 'settings', v_row.settings);
  end if;

  v_actor := terranova.auth_session(p_token, false);
  perform terranova.require_admin(v_actor);

  if p_op = 'get' then
    select * into v_row from terranova.assistant_settings;
    return jsonb_build_object('version', coalesce(v_row.version, 0), 'settings', v_row.settings,
      'updatedAt', v_row.updated_at,
      'updatedBy', (select s.name from terranova.staff s where s.id = v_row.updated_by));
  end if;

  -- save: solo si nadie guardó antes desde la versión que se editó.
  if jsonb_typeof(v_data -> 'version') is distinct from 'number'
     or not terranova.assistant_valid(v_data -> 'settings') then
    raise exception 'Los datos del asistente no son válidos.' using errcode = 'PT400';
  end if;
  -- Bloqueo explícito: con la tabla vacía, FOR UPDATE no serializaría dos primeros guardados.
  perform pg_advisory_xact_lock(hashtextextended('terranova.assistant_settings', 0));
  select * into v_row from terranova.assistant_settings;
  v_version := coalesce(v_row.version, 0);
  if (v_data ->> 'version')::numeric <> v_version then
    raise exception 'Otra sesión guardó cambios. Recarga los datos antes de guardar.' using errcode = 'PT409';
  end if;
  insert into terranova.assistant_settings (id, version, settings, updated_by)
  values (true, v_version + 1, v_data -> 'settings', v_actor.id)
  on conflict (id) do update set version = excluded.version, settings = excluded.settings,
    updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true, 'version', v_version + 1);
end $$;

revoke all on function public.terranova_assistant(text, text, jsonb) from public, anon, authenticated;
revoke all on function terranova.assistant_valid(jsonb) from public, anon, authenticated;
grant execute on function public.terranova_assistant(text, text, jsonb) to service_role;
