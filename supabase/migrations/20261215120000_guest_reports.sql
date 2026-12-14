-- Datos de cada huésped para la TRA (MinCIT) y el SIRE (Migración Colombia) y control de lo ya reportado.
-- Requiere 20261214090000_service_prices.sql. No modifica el ingreso, la ficha, la caja ni las reservas: solo las lee.
-- No envía nada a las entidades: el personal reporta en cada portal y lo marca aquí.

create table terranova.guest_reports (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  stay_id integer not null,
  -- 'holder', 'c1'... (acompañantes de la ficha) o 'a<id>' (agregados durante la estadía).
  person_key text not null check (person_key ~ '^(holder|[ca][1-9][0-9]{0,8})$'),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  updated_by integer not null references terranova.staff (id) on delete restrict,
  updated_name text not null,
  updated_at timestamptz not null default now(),
  unique (stay_id, person_key),
  foreign key (stay_id, mode) references terranova.stays (id, mode)
);

-- Corregir una marca la anula; el historial se conserva.
create table terranova.guest_report_marks (
  id integer generated always as identity primary key,
  mode text not null check (mode in ('example', 'real')),
  stay_id integer not null,
  person_key text not null check (person_key ~ '^(holder|[ca][1-9][0-9]{0,8})$'),
  kind text not null check (kind in ('tra', 'sire_in', 'sire_out')),
  marked_by integer not null references terranova.staff (id) on delete restrict,
  marked_name text not null,
  marked_at timestamptz not null default now(),
  voided_by integer references terranova.staff (id) on delete restrict,
  voided_name text,
  voided_at timestamptz,
  check ((voided_at is null) = (voided_by is null)),
  foreign key (stay_id, mode) references terranova.stays (id, mode)
);
create unique index guest_report_marks_live_idx on terranova.guest_report_marks (stay_id, person_key, kind) where voided_at is null;

alter table terranova.guest_reports enable row level security;
alter table terranova.guest_report_marks enable row level security;
revoke all on table terranova.guest_reports, terranova.guest_report_marks from public, anon, authenticated, service_role;
revoke all on sequence terranova.guest_reports_id_seq, terranova.guest_report_marks_id_seq from public, anon, authenticated, service_role;

-- Personas de una estadía según la ficha de ingreso. Una estadía sin ficha solo tiene el nombre de la reserva.
create function terranova.guest_report_people(p_stay integer)
returns table (n bigint, person_key text, person jsonb)
language sql stable set search_path = '' as $$
  select 0::bigint, 'holder', coalesce(
    (select d.holder from terranova.stay_records d where d.stay_id = s.id), jsonb_build_object('name', r.guest_name))
  from terranova.stays s join terranova.reservations r on r.id = s.reservation_id where s.id = p_stay
  union all
  select e.n, 'c' || e.n, e.item
  from terranova.stay_records d cross join lateral jsonb_array_elements(d.companions) with ordinality as e(item, n)
  where d.stay_id = p_stay
  union all
  select 1000 + c.id::bigint, 'a' || c.id, c.person from terranova.stay_companions c where c.stay_id = p_stay
$$;

-- Lo guardado para el reporte; si aún no hay, lo que ya dice la ficha. El nombre no se separa solo.
create function terranova.guest_report_data(p_stay integer, p_key text, p_person jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('firstNames', '', 'lastNames', '', 'idType', coalesce(p_person ->> 'idType', ''),
      'idNumber', coalesce(p_person ->> 'idNumber', ''), 'nationality', '', 'birthDate', '', 'residence', '',
      'origin', coalesce(p_person ->> 'origin', ''), 'destination', '')
    || coalesce((select g.data from terranova.guest_reports g where g.stay_id = p_stay and g.person_key = p_key), '{}'::jsonb)
$$;

-- Campos que faltan. El SIRE suma nacimiento y destino; la nacionalidad decide si el huésped va al SIRE.
create function terranova.guest_report_missing(p_data jsonb, p_kind text)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(f.key order by f.n), '[]'::jsonb)
  from unnest(case when p_kind = 'tra'
      then array['firstNames', 'lastNames', 'idType', 'idNumber', 'nationality', 'residence', 'origin']
      else array['firstNames', 'lastNames', 'idType', 'idNumber', 'nationality', 'birthDate', 'origin', 'destination'] end)
    with ordinality as f(key, n)
  where coalesce(p_data ->> f.key, '') = ''
$$;

create function public.terranova_guest_reports(p_op text, p_token text default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor terranova.staff;
  v_mode text;
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_from date;
  v_to date;
  v_stay terranova.stays;
  v_key text := v_data ->> 'personKey';
  v_kind text := v_data ->> 'kind';
  v_person jsonb;
  v_saved jsonb;
  v_birth date;
begin
  if p_op is null or p_op not in ('list', 'save', 'mark', 'unmark') or jsonb_typeof(v_data) <> 'object' then
    raise exception 'Operación no válida.' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('terranova.admins', 0));
  v_actor := terranova.auth_session(p_token, false);
  if v_actor.role not in ('admin', 'reception') then
    raise exception 'No tienes permiso para esta operación.' using errcode = 'PT403';
  end if;
  select mode into v_mode from terranova.cash_config;

  if p_op = 'list' then
    v_to := coalesce(terranova.jdate(v_data, 'to'), v_today);
    v_from := coalesce(terranova.jdate(v_data, 'from'), v_to - 7);
    if v_from > v_to or v_to - v_from > 31 then
      raise exception 'Elige un rango de hasta 31 días.' using errcode = 'PT400';
    end if;
    return jsonb_build_object('mode', v_mode, 'from', to_char(v_from, 'YYYY-MM-DD'), 'to', to_char(v_to, 'YYYY-MM-DD'),
      'today', to_char(v_today, 'YYYY-MM-DD'), 'guests', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'stayId', s.id, 'personKey', p.person_key, 'name', p.person ->> 'name', 'roomCode', r.room_code,
          'travelReason', d.holder ->> 'travelReason', 'lodgingTotal', r.total, 'category', r.category,
          'companions', (select count(*) - 1 from terranova.guest_report_people(s.id)),
          'checkIn', to_char(s.checked_in_at at time zone 'America/Bogota', 'YYYY-MM-DD'),
          'checkOut', to_char(s.checked_out_at at time zone 'America/Bogota', 'YYYY-MM-DD'),
          'plannedCheckOut', to_char(r.check_out, 'YYYY-MM-DD'),
          'data', g.data, 'foreign', coalesce(g.data ->> 'nationality', '') not in ('', 'CO'),
          'missing', jsonb_build_object('tra', terranova.guest_report_missing(g.data, 'tra'),
            'sire', terranova.guest_report_missing(g.data, 'sire')),
          'marks', (select coalesce(jsonb_object_agg(m.kind, jsonb_build_object('by', m.marked_name,
                'at', terranova.cash_time(m.marked_at),
                -- Si los datos cambiaron después, hay que corregirlos también en el portal.
                'changed', exists (select 1 from terranova.guest_reports x where x.stay_id = s.id
                  and x.person_key = p.person_key and x.updated_at > m.marked_at))), '{}'::jsonb)
              from terranova.guest_report_marks m
              where m.stay_id = s.id and m.person_key = p.person_key and m.voided_at is null)
        ) order by s.checked_in_at desc, s.id desc, p.n), '[]'::jsonb)
      from terranova.stays s
      join terranova.reservations r on r.id = s.reservation_id
      left join terranova.stay_records d on d.stay_id = s.id
      cross join lateral terranova.guest_report_people(s.id) p
      cross join lateral (select terranova.guest_report_data(s.id, p.person_key, p.person) as data) g
      where s.mode = v_mode and (s.checked_in_at at time zone 'America/Bogota')::date <= v_to
        and (s.checked_out_at is null or (s.checked_out_at at time zone 'America/Bogota')::date >= v_from)));
  end if;

  if v_data ->> 'mode' is distinct from v_mode then
    raise exception 'El modo de operación cambió. Actualiza la página.' using errcode = 'PT409';
  end if;
  select * into v_stay from terranova.stays
    where id = terranova.jint(v_data, 'stayId', 'La estadía') and mode = v_mode;
  if not found then
    raise exception 'Estadía no encontrada.' using errcode = 'PT404';
  end if;
  select p.person into v_person from terranova.guest_report_people(v_stay.id) p where p.person_key = v_key;
  if v_person is null then
    raise exception 'Huésped no encontrado.' using errcode = 'PT404';
  end if;
  -- Guardar y marcar al mismo huésped van en fila.
  perform pg_advisory_xact_lock(hashtextextended('terranova.guest_report:' || v_stay.id || ':' || v_key, 0));

  if p_op = 'save' then
    v_birth := terranova.jdate(v_data, 'birthDate');
    if v_birth is not null and (v_birth < date '1900-01-01' or v_birth > v_today) then
      raise exception 'La fecha de nacimiento no es válida.' using errcode = 'PT400';
    end if;
    if coalesce(v_data ->> 'idType', '') not in ('', 'CC', 'TI', 'RC', 'CE', 'PA', 'PPT', 'PEP', 'DE') then
      raise exception 'El tipo de documento no es válido.' using errcode = 'PT400';
    end if;
    if coalesce(v_data ->> 'nationality', '') !~ '^([A-Z]{2})?$' then
      raise exception 'La nacionalidad no es válida.' using errcode = 'PT400';
    end if;
    v_saved := jsonb_build_object(
      'firstNames', terranova.jtext(v_data, 'firstNames', 'Los nombres', 0, 80),
      'lastNames', terranova.jtext(v_data, 'lastNames', 'Los apellidos', 0, 80),
      'idType', coalesce(v_data ->> 'idType', ''),
      'idNumber', terranova.jtext(v_data, 'idNumber', 'El documento', 0, 30),
      'nationality', coalesce(v_data ->> 'nationality', ''),
      'birthDate', coalesce(to_char(v_birth, 'YYYY-MM-DD'), ''),
      'residence', terranova.jtext(v_data, 'residence', 'La residencia', 0, 80),
      'origin', terranova.jtext(v_data, 'origin', 'La procedencia', 0, 80),
      'destination', terranova.jtext(v_data, 'destination', 'El próximo destino', 0, 80));
    insert into terranova.guest_reports as g (mode, stay_id, person_key, data, updated_by, updated_name, updated_at)
    values (v_mode, v_stay.id, v_key, v_saved, v_actor.id, v_actor.name, clock_timestamp())
    on conflict (stay_id, person_key) do update
      set data = excluded.data, updated_by = excluded.updated_by, updated_name = excluded.updated_name, updated_at = excluded.updated_at
      -- Guardar sin cambios no altera lo reportado.
      where g.data <> excluded.data;
    return jsonb_build_object('ok', true);
  end if;

  if v_kind is null or v_kind not in ('tra', 'sire_in', 'sire_out') then
    raise exception 'El reporte no es válido.' using errcode = 'PT400';
  end if;
  if p_op = 'unmark' then
    update terranova.guest_report_marks set voided_by = v_actor.id, voided_name = v_actor.name, voided_at = now()
      where stay_id = v_stay.id and person_key = v_key and kind = v_kind and voided_at is null;
    return jsonb_build_object('ok', true);
  end if;

  v_saved := terranova.guest_report_data(v_stay.id, v_key, v_person);
  if jsonb_array_length(terranova.guest_report_missing(v_saved, case when v_kind = 'tra' then 'tra' else 'sire' end)) > 0 then
    raise exception 'Completa los datos del huésped antes de marcarlo como reportado.' using errcode = 'PT409';
  end if;
  if v_kind <> 'tra' and v_saved ->> 'nationality' = 'CO' then
    raise exception 'El SIRE es solo para huéspedes extranjeros.' using errcode = 'PT409';
  end if;
  if v_kind = 'sire_out' and v_stay.checked_out_at is null then
    raise exception 'El huésped todavía no ha salido.' using errcode = 'PT409';
  end if;
  insert into terranova.guest_report_marks (mode, stay_id, person_key, kind, marked_by, marked_name, marked_at)
  values (v_mode, v_stay.id, v_key, v_kind, v_actor.id, v_actor.name, clock_timestamp())
  on conflict (stay_id, person_key, kind) where voided_at is null do nothing;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.terranova_guest_reports(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.terranova_guest_reports(text, text, jsonb) to service_role;
revoke all on function terranova.guest_report_people(integer), terranova.guest_report_data(integer, text, jsonb),
  terranova.guest_report_missing(jsonb, text) from public, anon, authenticated, service_role;
