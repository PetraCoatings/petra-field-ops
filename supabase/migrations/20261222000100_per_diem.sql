-- =============================================================================
-- Cash per diem on out-of-town jobs (owner request, 2026-12-22)
--
-- Tracks cash per diem handed to crews so it can be reconciled. NOT part of
-- payroll or the Gusto sheet (this replaces "nothing about per diem is
-- tracked" in docs/ARCHITECTURE_PLAN.md §0 Q5).
--
--   per_diem_trips         one trip on one job: start, end, the daily rate used
--   per_diem_members       who is on it, each with their own first / last day
--   per_diem_skipped_days  single days that don't count for a person
--   per_diem_handouts      cash handed to one person (never deleted; voided)
--   per_diem_signatures    the signature for a handout (can never be changed)
--
-- Rules enforced here, not just on screen:
--   * Nothing starts by itself: only a crew lead (jobs they lead), a project
--     manager or an office admin starts and ends a trip.
--   * Nobody is on two trips on the same day (an exclusion constraint).
--   * A handout is signed by, or for, the person who received it, for exactly
--     the amount handed out. Signed on the giver's phone or on their own.
--   * After a trip has ended, only an office admin changes it, with a reason.
--   * Voided records stay, marked void, with who and why.
--
-- All changes go through the functions below; signed-in users can't write to
-- the tables directly. Every table has the append-only audit trigger.
-- Each function accepts the same request twice (a retry from a phone's send
-- queue) without recording it twice. Answers a crew lead can act on ("Ivan is
-- already on a trip at Acme") come back as {ok:false, error, …}.
--
-- Safe to run while people are clocked in (no time records are touched).
-- =============================================================================

alter table public.app_settings
  add column per_diem_daily_rate numeric(8, 2) not null default 40.00
    check (per_diem_daily_rate > 0 and per_diem_daily_rate <= 1000);

create table public.per_diem_trips (
  id                uuid primary key,          -- made on the phone, so a retry isn't saved twice
  project_id        uuid not null references public.projects (id) on delete cascade,
  start_date        date not null,
  first_day_counts  boolean not null default false,
  end_date          date,                      -- null while the trip is running
  last_day_counts   boolean not null default false,
  daily_rate        numeric(8, 2) not null check (daily_rate > 0 and daily_rate <= 1000),
  status            text not null default 'active' check (status in ('active', 'void')),
  started_by        uuid references public.employees (id) on delete set null,
  started_at        timestamptz not null default now(),
  ended_by          uuid references public.employees (id) on delete set null,
  ended_at          timestamptz,
  change_reason     text check (length(change_reason) <= 500),  -- the latest office correction
  changed_by        uuid references public.employees (id) on delete set null,
  void_reason       text check (length(void_reason) <= 500),
  voided_by         uuid references public.employees (id) on delete set null,
  voided_at         timestamptz,
  updated_at        timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  check ((status = 'void') = (void_reason is not null))
);
create index per_diem_trips_project_idx on public.per_diem_trips (project_id, start_date desc);
-- One running trip per job: people who join later are added to it.
create unique index per_diem_trips_one_running on public.per_diem_trips (project_id)
  where end_date is null and status = 'active';

create table public.per_diem_members (
  id                uuid primary key default gen_random_uuid(),
  trip_id           uuid not null references public.per_diem_trips (id) on delete cascade,
  employee_id       uuid not null references public.employees (id) on delete cascade,
  start_date        date not null,
  first_day_counts  boolean not null default false,
  own_start         boolean not null default false,  -- joined late: doesn't follow the trip's start
  end_date          date,
  last_day_counts   boolean not null default false,
  own_end           boolean not null default false,  -- went home early: doesn't follow the trip's end
  is_active         boolean not null default true,   -- false: added by mistake, or the trip was voided
  added_by          uuid references public.employees (id) on delete set null,
  change_reason     text check (length(change_reason) <= 500),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (trip_id, employee_id),
  check (end_date is null or end_date >= start_date),
  constraint per_diem_one_trip_a_day exclude using gist
    (employee_id with =, daterange(start_date, end_date, '[]') with &&) where (is_active)
);
create index per_diem_members_employee_idx on public.per_diem_members (employee_id);

create table public.per_diem_skipped_days (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references public.per_diem_trips (id) on delete cascade,
  employee_id  uuid not null references public.employees (id) on delete cascade,
  day          date not null,
  skipped_by   uuid references public.employees (id) on delete set null,
  reason       text check (length(reason) <= 500),
  created_at   timestamptz not null default now(),
  unique (trip_id, employee_id, day)
);

create table public.per_diem_handouts (
  id               uuid primary key,           -- made on the phone
  trip_id          uuid not null references public.per_diem_trips (id) on delete cascade,
  employee_id      uuid not null references public.employees (id) on delete cascade,
  amount           numeric(8, 2) not null check (amount > 0 and amount <= 10000),
  days             smallint check (days > 0),   -- a block of whole days at the trip's rate (3 days = $120); null for any other amount
  given_by         uuid references public.employees (id) on delete set null,
  handed_on        date not null,
  device_ts        timestamptz not null,
  status           text not null default 'active' check (status in ('active', 'void')),
  sign_status      text not null default 'waiting' check (sign_status in ('waiting', 'signed', 'disputed')),
  dispute_note     text check (length(trim(dispute_note)) between 3 and 500),
  disputed_at      timestamptz,
  disputed_device  text check (disputed_device in ('giver_phone', 'own_phone')),
  replaces_id      uuid references public.per_diem_handouts (id) on delete set null,
  void_reason      text check (length(void_reason) <= 500),
  voided_by        uuid references public.employees (id) on delete set null,
  voided_at        timestamptz,
  created_by       uuid references public.employees (id) on delete set null,
  created_at       timestamptz not null default now(),
  check ((status = 'void') = (void_reason is not null)),
  check ((disputed_at is null) = (dispute_note is null))
);
create index per_diem_handouts_trip_idx on public.per_diem_handouts (trip_id);
create index per_diem_handouts_employee_idx on public.per_diem_handouts (employee_id, handed_on);
create index per_diem_handouts_giver_idx on public.per_diem_handouts (given_by, handed_on);
create index per_diem_handouts_open_idx on public.per_diem_handouts (sign_status) where status = 'active' and sign_status <> 'signed';

create table public.per_diem_signatures (
  id              uuid primary key,            -- made on the phone
  handout_id      uuid not null unique references public.per_diem_handouts (id) on delete cascade,
  signed_by       uuid references public.employees (id) on delete set null,
  amount          numeric(8, 2) not null,
  wording         text not null check (length(wording) between 10 and 1000),  -- exactly what the screen said
  signed_at       timestamptz not null,        -- when they tapped the button
  received_at     timestamptz not null default now(),
  device          text not null check (device in ('giver_phone', 'own_phone')),
  submitted_by    uuid references public.employees (id) on delete set null,  -- whose account the phone was signed in to
  gps_status      public.gps_status not null,
  gps_lat         double precision,
  gps_lng         double precision,
  gps_accuracy_m  real,
  -- A small PNG, kept in the row itself so a signature and its details can't
  -- be separated or swapped.
  image           text not null check (length(image) between 100 and 200000 and image ~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$'),
  check ((gps_status = 'captured') = (gps_lat is not null and gps_lng is not null))
);

create trigger per_diem_trips_touch before update on public.per_diem_trips
  for each row execute function app.touch_updated_at();
create trigger per_diem_members_touch before update on public.per_diem_members
  for each row execute function app.touch_updated_at();

create trigger audit_per_diem_trips after insert or update or delete on public.per_diem_trips
  for each row execute function audit.capture();
create trigger audit_per_diem_members after insert or update or delete on public.per_diem_members
  for each row execute function audit.capture();
create trigger audit_per_diem_skipped_days after insert or update or delete on public.per_diem_skipped_days
  for each row execute function audit.capture();
create trigger audit_per_diem_handouts after insert or update or delete on public.per_diem_handouts
  for each row execute function audit.capture();
create trigger audit_per_diem_signatures after insert or update or delete on public.per_diem_signatures
  for each row execute function audit.capture();

-- A signature can't be changed by anyone, the server key included. (Only the
-- links to a deleted test account may go blank.)
create function app.guard_per_diem_signature() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - array['signed_by', 'submitted_by']) is distinct from (to_jsonb(old) - array['signed_by', 'submitted_by'])
     or (new.signed_by is distinct from old.signed_by and new.signed_by is not null)
     or (new.submitted_by is distinct from old.submitted_by and new.submitted_by is not null) then
    raise exception 'A signature can''t be changed' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger per_diem_signatures_guard before update on public.per_diem_signatures
  for each row execute function app.guard_per_diem_signature();

-- What was handed out, to whom, by whom and when can't be changed either: an
-- office correction voids the handout and makes a new one.
create function app.guard_per_diem_handout() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.trip_id <> old.trip_id or new.employee_id <> old.employee_id or new.amount <> old.amount or new.days is distinct from old.days
     or new.handed_on <> old.handed_on or new.device_ts <> old.device_ts
     or (new.given_by is distinct from old.given_by and new.given_by is not null)
     or (old.status = 'void' and new.status <> 'void')
     or (old.sign_status = 'signed' and new.sign_status <> 'signed') then
    raise exception 'A cash handout can''t be changed. Void it and make a new one.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger per_diem_handouts_guard before update on public.per_diem_handouts
  for each row execute function app.guard_per_diem_handout();

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create function app.company_today() returns date
language sql stable security definer set search_path = '' as $$
  select (now() at time zone company_timezone)::date from public.app_settings
$$;

-- Is the current user a crew lead leading this job?
create function app.leads_project(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_role('crew_lead') and (
    exists (select 1 from public.projects p where p.id = p_project_id and p.crew_lead_id = app.current_employee_id())
    or exists (select 1 from public.project_assignments pa
               where pa.project_id = p_project_id and pa.employee_id = app.current_employee_id() and pa.role_on_job = 'lead')
  )
$$;

-- Crew lead on jobs they lead; project managers and office admins on any job.
create function app.can_manage_per_diem(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_office_staff() or app.leads_project(p_project_id)
$$;

create function app.can_manage_per_diem_trip(p_trip_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select app.can_manage_per_diem(t.project_id) from public.per_diem_trips t where t.id = p_trip_id), false)
$$;

create function app.on_per_diem_trip(p_trip_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.per_diem_members m where m.trip_id = p_trip_id and m.employee_id = app.current_employee_id())
$$;

create function app.can_see_per_diem_handout(p_handout_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.per_diem_handouts h
    where h.id = p_handout_id
      and (h.employee_id = app.current_employee_id() or h.given_by = app.current_employee_id() or app.can_manage_per_diem_trip(h.trip_id))
  )
$$;

-- Trips the given people are already on during these days (other than p_trip):
-- the answer names the job and who started it, so they can sort it out.
create function app.per_diem_conflicts(p_trip uuid, p_employees uuid[], p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'employeeId', m.employee_id, 'name', e.display_name, 'job', p.name, 'startedBy', s.display_name,
           'from', m.start_date, 'to', m.end_date) order by e.display_name, m.start_date), '[]'::jsonb)
  from public.per_diem_members m
  join public.per_diem_trips t on t.id = m.trip_id
  join public.projects p on p.id = t.project_id
  join public.employees e on e.id = m.employee_id
  left join public.employees s on s.id = t.started_by
  where m.is_active and m.trip_id is distinct from p_trip and m.employee_id = any (p_employees)
    and daterange(m.start_date, m.end_date, '[]') && daterange(p_from, p_to, '[]')
$$;

-- One change at a time per person, so two phones can't put someone on two trips.
create function app.lock_per_diem_people(p_employees uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  for v in select distinct x from unnest(p_employees) x order by x loop
    perform pg_advisory_xact_lock(hashtextextended(v::text, 11));
  end loop;
end $$;

create function app.valid_reason(p_reason text) returns boolean
language sql immutable set search_path = '' as $$
  select p_reason is not null and length(trim(p_reason)) between 3 and 500
$$;

-- How many whole days an amount pays for at a daily rate; null if it isn't a whole number of days.
create function app.per_diem_block_days(p_amount numeric, p_rate numeric) returns smallint
language sql immutable set search_path = '' as $$
  select case when p_rate > 0 and p_amount % p_rate = 0 then (p_amount / p_rate)::smallint end
$$;

-- Locks the trip and checks the person may change it now. Once a trip has
-- ended, changing it is an office correction and needs a reason.
create function app.open_per_diem_trip(p_trip uuid, p_reason text) returns public.per_diem_trips
language plpgsql security definer set search_path = '' as $$
declare
  v public.per_diem_trips;
begin
  select * into v from public.per_diem_trips where id = p_trip for update;
  if v.id is null or not app.can_manage_per_diem(v.project_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if v.status = 'void' then
    raise exception 'trip_void' using errcode = 'P0001';
  end if;
  if v.end_date is not null then
    if not app.is_office_admin() then
      raise exception 'trip_ended' using errcode = 'P0001';
    end if;
    if not app.valid_reason(p_reason) then
      raise exception 'reason_required' using errcode = 'P0001';
    end if;
  end if;
  return v;
end $$;

revoke all on function app.company_today(), app.leads_project(uuid), app.can_manage_per_diem(uuid),
  app.can_manage_per_diem_trip(uuid), app.on_per_diem_trip(uuid), app.can_see_per_diem_handout(uuid),
  app.per_diem_conflicts(uuid, uuid[], date, date), app.lock_per_diem_people(uuid[]), app.valid_reason(text), app.per_diem_block_days(numeric, numeric),
  app.open_per_diem_trip(uuid, text), app.guard_per_diem_signature(), app.guard_per_diem_handout() from public;
grant execute on function app.company_today(), app.leads_project(uuid), app.can_manage_per_diem(uuid),
  app.can_manage_per_diem_trip(uuid), app.on_per_diem_trip(uuid), app.can_see_per_diem_handout(uuid)
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Trips
-- -----------------------------------------------------------------------------
create function public.start_per_diem_trip(
  p_id uuid, p_project_id uuid, p_start date, p_first_day_counts boolean, p_employee_ids uuid[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.current_employee_id();
  v_today date := app.company_today();
  v_people uuid[];
  v_conflicts jsonb;
  v_running public.per_diem_trips;
begin
  if v_me is null or not app.can_manage_per_diem(p_project_id) or not exists (select 1 from public.projects where id = p_project_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_id is null or p_start is null then
    raise exception 'Missing required values' using errcode = '22023';
  end if;
  if exists (select 1 from public.per_diem_trips where id = p_id and project_id = p_project_id and started_by = v_me) then
    return jsonb_build_object('ok', true, 'replayed', true);
  end if;
  select array_agg(distinct e.id) into v_people from public.employees e where e.id = any (p_employee_ids) and e.is_active;
  if v_people is null then
    return jsonb_build_object('ok', false, 'error', 'no_people');
  end if;
  -- A little ahead (cash is often handed out the day before), and not a wrong month or year.
  if p_start > v_today + 14 or (p_start < v_today - 60 and not app.is_office_admin()) then
    return jsonb_build_object('ok', false, 'error', 'bad_date');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project_id::text, 12));
  perform app.lock_per_diem_people(v_people);
  select * into v_running from public.per_diem_trips where project_id = p_project_id and end_date is null and status = 'active';
  if v_running.id is not null then
    return jsonb_build_object('ok', false, 'error', 'already_running',
      'startedBy', (select display_name from public.employees where id = v_running.started_by), 'from', v_running.start_date);
  end if;
  v_conflicts := app.per_diem_conflicts(p_id, v_people, p_start, null);
  if jsonb_array_length(v_conflicts) > 0 then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'conflicts', v_conflicts);
  end if;
  insert into public.per_diem_trips (id, project_id, start_date, first_day_counts, daily_rate, started_by)
  values (p_id, p_project_id, p_start, coalesce(p_first_day_counts, false), (select per_diem_daily_rate from public.app_settings), v_me);
  insert into public.per_diem_members (trip_id, employee_id, start_date, first_day_counts, added_by)
  select p_id, x, p_start, coalesce(p_first_day_counts, false), v_me from unnest(v_people) x;
  return jsonb_build_object('ok', true);
end $$;

create function public.end_per_diem_trip(p_trip_id uuid, p_end date, p_last_day_counts boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.per_diem_trips;
  v_late text;
begin
  select * into v_trip from public.per_diem_trips where id = p_trip_id for update;
  if v_trip.id is null or not app.can_manage_per_diem(v_trip.project_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_end is null then
    raise exception 'Missing required values' using errcode = '22023';
  end if;
  if v_trip.status = 'void' then
    return jsonb_build_object('ok', false, 'error', 'trip_void');
  end if;
  if v_trip.end_date is not null then
    if v_trip.end_date = p_end and v_trip.last_day_counts = coalesce(p_last_day_counts, false) then
      return jsonb_build_object('ok', true, 'replayed', true);
    end if;
    return jsonb_build_object('ok', false, 'error', 'trip_ended');
  end if;
  if p_end < v_trip.start_date or p_end > app.company_today() then
    return jsonb_build_object('ok', false, 'error', 'bad_date');
  end if;
  select string_agg(e.display_name, ', ' order by e.display_name) into v_late
    from public.per_diem_members m join public.employees e on e.id = m.employee_id
    where m.trip_id = p_trip_id and m.is_active and m.start_date > p_end;
  if v_late is not null then
    return jsonb_build_object('ok', false, 'error', 'joined_later', 'name', v_late);
  end if;
  update public.per_diem_trips
    set end_date = p_end, last_day_counts = coalesce(p_last_day_counts, false), ended_by = app.current_employee_id(), ended_at = now()
    where id = p_trip_id;
  -- Everyone still on the trip ends with it; someone who went home earlier keeps their own last day.
  update public.per_diem_members
    set end_date = p_end, last_day_counts = coalesce(p_last_day_counts, false), own_end = false
    where trip_id = p_trip_id and is_active and (not own_end or end_date >= p_end);
  return jsonb_build_object('ok', true);
end $$;

-- Add someone, or set their own first / last day. A null date follows the
-- trip's. p_remove: they were added by mistake and were never on the trip.
create function public.set_per_diem_member(
  p_trip_id uuid, p_employee_id uuid,
  p_start date default null, p_first_day_counts boolean default false,
  p_end date default null, p_last_day_counts boolean default false,
  p_remove boolean default false, p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.per_diem_trips;
  v_member public.per_diem_members;
  v_from date;
  v_to date;
  v_own_start boolean;
  v_own_end boolean;
  v_conflicts jsonb;
begin
  begin
    v_trip := app.open_per_diem_trip(p_trip_id, p_reason);
  exception when raise_exception then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
  select * into v_member from public.per_diem_members where trip_id = p_trip_id and employee_id = p_employee_id;

  if p_remove then
    if v_member.id is null or not v_member.is_active then
      return jsonb_build_object('ok', true, 'replayed', true);
    end if;
    if exists (select 1 from public.per_diem_handouts where trip_id = p_trip_id and employee_id = p_employee_id and status = 'active') then
      return jsonb_build_object('ok', false, 'error', 'has_cash');
    end if;
    update public.per_diem_members set is_active = false, change_reason = nullif(trim(p_reason), '') where id = v_member.id;
    return jsonb_build_object('ok', true);
  end if;

  if v_member.id is null and not exists (select 1 from public.employees where id = p_employee_id and is_active) then
    return jsonb_build_object('ok', false, 'error', 'no_people');
  end if;
  v_from := coalesce(p_start, v_trip.start_date);
  v_to := coalesce(p_end, v_trip.end_date);
  if v_from < v_trip.start_date or v_from > app.company_today() + 14 or (v_to is not null and v_to < v_from)
     or (v_trip.end_date is not null and v_to > v_trip.end_date) or p_end > app.company_today() then
    return jsonb_build_object('ok', false, 'error', 'bad_date');
  end if;
  -- Dates that match the trip's just follow the trip (and any later correction of it).
  v_own_start := p_start is not null and (p_start, coalesce(p_first_day_counts, false)) is distinct from (v_trip.start_date, v_trip.first_day_counts);
  v_own_end := p_end is not null and (p_end, coalesce(p_last_day_counts, false)) is distinct from (v_trip.end_date, v_trip.last_day_counts);
  perform app.lock_per_diem_people(array[p_employee_id]);
  v_conflicts := app.per_diem_conflicts(p_trip_id, array[p_employee_id], v_from, v_to);
  if jsonb_array_length(v_conflicts) > 0 then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'conflicts', v_conflicts);
  end if;
  insert into public.per_diem_members as m (trip_id, employee_id, start_date, first_day_counts, own_start, end_date, last_day_counts, own_end, added_by, change_reason)
  values (p_trip_id, p_employee_id,
          v_from, case when v_own_start then coalesce(p_first_day_counts, false) else v_trip.first_day_counts end, v_own_start,
          v_to, case when v_own_end then coalesce(p_last_day_counts, false) else v_trip.last_day_counts end, v_own_end,
          app.current_employee_id(), nullif(trim(p_reason), ''))
  on conflict (trip_id, employee_id) do update
    set start_date = excluded.start_date, first_day_counts = excluded.first_day_counts, own_start = excluded.own_start,
        end_date = excluded.end_date, last_day_counts = excluded.last_day_counts, own_end = excluded.own_end,
        is_active = true, change_reason = excluded.change_reason;
  return jsonb_build_object('ok', true);
end $$;

-- Uncheck (or check again) a single day, for one or more people on the trip.
create function public.set_per_diem_day(
  p_trip_id uuid, p_day date, p_employee_ids uuid[], p_counts boolean, p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.per_diem_trips;
begin
  begin
    v_trip := app.open_per_diem_trip(p_trip_id, p_reason);
  exception when raise_exception then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
  if p_day is null or p_counts is null or p_day < v_trip.start_date or p_day > coalesce(v_trip.end_date, app.company_today() + 60) then
    return jsonb_build_object('ok', false, 'error', 'bad_date');
  end if;
  if p_counts then
    delete from public.per_diem_skipped_days where trip_id = p_trip_id and day = p_day and employee_id = any (p_employee_ids);
  else
    insert into public.per_diem_skipped_days (trip_id, employee_id, day, skipped_by, reason)
    select p_trip_id, m.employee_id, p_day, app.current_employee_id(), nullif(trim(p_reason), '')
    from public.per_diem_members m
    where m.trip_id = p_trip_id and m.is_active and m.employee_id = any (p_employee_ids)
    on conflict (trip_id, employee_id, day) do nothing;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Office correction of a trip's dates or rate. p_end null = running again.
create function public.correct_per_diem_trip(
  p_trip_id uuid, p_start date, p_first_day_counts boolean, p_end date, p_last_day_counts boolean, p_daily_rate numeric, p_reason text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.per_diem_trips;
  v_people uuid[];
  v_conflicts jsonb;
begin
  if not app.is_office_admin() then
    raise exception 'Only the office can correct a trip' using errcode = '42501';
  end if;
  if not app.valid_reason(p_reason) then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  select * into v_trip from public.per_diem_trips where id = p_trip_id for update;
  if v_trip.id is null or v_trip.status = 'void' then
    return jsonb_build_object('ok', false, 'error', 'trip_void');
  end if;
  if p_start is null or p_start > app.company_today() + 14 or p_end < p_start or p_end > app.company_today() then
    return jsonb_build_object('ok', false, 'error', 'bad_date');
  end if;
  if p_daily_rate is null or p_daily_rate <= 0 or p_daily_rate > 1000 then
    return jsonb_build_object('ok', false, 'error', 'bad_rate');
  end if;
  if p_end is null and exists (select 1 from public.per_diem_trips
                               where project_id = v_trip.project_id and id <> p_trip_id and end_date is null and status = 'active') then
    return jsonb_build_object('ok', false, 'error', 'already_running');
  end if;
  -- People with their own dates must still fit inside the trip.
  if exists (select 1 from public.per_diem_members
             where trip_id = p_trip_id and is_active
               and ((own_start and (start_date < p_start or start_date > p_end)) or (own_end and (end_date > p_end or end_date < p_start)))) then
    return jsonb_build_object('ok', false, 'error', 'own_dates');
  end if;
  select array_agg(employee_id) into v_people from public.per_diem_members where trip_id = p_trip_id and is_active;
  perform app.lock_per_diem_people(v_people);
  select coalesce(jsonb_agg(c), '[]'::jsonb) into v_conflicts
    from public.per_diem_members m,
         lateral jsonb_array_elements(app.per_diem_conflicts(p_trip_id, array[m.employee_id],
           case when m.own_start then m.start_date else p_start end, case when m.own_end then m.end_date else p_end end)) c
    where m.trip_id = p_trip_id and m.is_active;
  if jsonb_array_length(v_conflicts) > 0 then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'conflicts', v_conflicts);
  end if;
  update public.per_diem_trips
    set start_date = p_start, first_day_counts = coalesce(p_first_day_counts, false), end_date = p_end,
        last_day_counts = p_end is not null and coalesce(p_last_day_counts, false), daily_rate = p_daily_rate,
        ended_by = case when p_end is null then null else coalesce(ended_by, app.current_employee_id()) end,
        ended_at = case when p_end is null then null else coalesce(ended_at, now()) end,
        change_reason = trim(p_reason), changed_by = app.current_employee_id()
    where id = p_trip_id;
  update public.per_diem_members
    set start_date = case when own_start then start_date else p_start end,
        first_day_counts = case when own_start then first_day_counts else coalesce(p_first_day_counts, false) end,
        end_date = case when own_end then end_date else p_end end,
        last_day_counts = case when own_end then last_day_counts else p_end is not null and coalesce(p_last_day_counts, false) end
    where trip_id = p_trip_id and is_active;
  return jsonb_build_object('ok', true);
end $$;

-- Voiding a trip: its cash entries must be voided first, so no cash that
-- really changed hands disappears from the totals along with the trip.
create function public.void_per_diem_trip(p_trip_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.per_diem_trips;
begin
  if not app.is_office_admin() then
    raise exception 'Only the office can void a trip' using errcode = '42501';
  end if;
  if not app.valid_reason(p_reason) then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  select * into v_trip from public.per_diem_trips where id = p_trip_id for update;
  if v_trip.id is null or v_trip.status = 'void' then
    return jsonb_build_object('ok', false, 'error', 'trip_void');
  end if;
  if exists (select 1 from public.per_diem_handouts where trip_id = p_trip_id and status = 'active') then
    return jsonb_build_object('ok', false, 'error', 'has_cash');
  end if;
  update public.per_diem_trips
    set status = 'void', void_reason = trim(p_reason), voided_by = app.current_employee_id(), voided_at = now()
    where id = p_trip_id;
  update public.per_diem_members set is_active = false where trip_id = p_trip_id and is_active;
  return jsonb_build_object('ok', true);
end $$;

-- -----------------------------------------------------------------------------
-- Cash handed out
-- -----------------------------------------------------------------------------
create function public.hand_out_per_diem(
  p_id uuid, p_trip_id uuid, p_employee_id uuid, p_amount numeric, p_device_ts timestamptz, p_device_now timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.current_employee_id();
  v_trip public.per_diem_trips;
  v_old public.per_diem_handouts;
  v_ts timestamptz := p_device_ts;
  v_skew interval := coalesce(p_device_now, now()) - now();
begin
  select * into v_trip from public.per_diem_trips where id = p_trip_id for share;
  -- (A trip started on the phone that the server refused doesn't exist: say so.)
  if v_trip.id is null then
    return jsonb_build_object('ok', false, 'error', 'trip_missing');
  end if;
  if v_me is null or not app.can_manage_per_diem(v_trip.project_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into v_old from public.per_diem_handouts where id = p_id;
  if v_old.id is not null then
    if v_old.given_by = v_me and v_old.trip_id = p_trip_id and v_old.employee_id = p_employee_id and v_old.amount = p_amount then
      return jsonb_build_object('ok', true, 'replayed', true);
    end if;
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if v_trip.status = 'void' then
    return jsonb_build_object('ok', false, 'error', 'trip_void');
  end if;
  if p_id is null or p_device_ts is null or p_amount is null or p_amount <= 0 or p_amount > 10000 or p_amount <> round(p_amount, 2) then
    return jsonb_build_object('ok', false, 'error', 'bad_amount');
  end if;
  if not exists (select 1 from public.per_diem_members where trip_id = p_trip_id and employee_id = p_employee_id and is_active) then
    return jsonb_build_object('ok', false, 'error', 'not_on_trip');
  end if;
  -- A phone whose clock is wrong: use the server's idea of when it was saved.
  if abs(extract(epoch from v_skew)) > 600 then
    v_ts := p_device_ts - v_skew;
  end if;
  v_ts := least(v_ts, now());
  insert into public.per_diem_handouts (id, trip_id, employee_id, amount, days, given_by, handed_on, device_ts, created_by)
  values (p_id, p_trip_id, p_employee_id, p_amount, app.per_diem_block_days(p_amount, v_trip.daily_rate), v_me,
          (v_ts at time zone (select company_timezone from public.app_settings))::date, v_ts, v_me);
  return jsonb_build_object('ok', true);
end $$;

-- The person who received the cash signs for it: on the giver's phone right
-- after the handout, or later on their own. The amount must be the handout's.
create function public.sign_per_diem_handout(
  p_id uuid, p_handout_id uuid, p_amount numeric, p_wording text, p_image text, p_signed_at timestamptz,
  p_gps_status public.gps_status, p_gps_lat double precision default null, p_gps_lng double precision default null,
  p_gps_accuracy_m real default null, p_device_now timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.current_employee_id();
  v_h public.per_diem_handouts;
  v_skew interval := coalesce(p_device_now, now()) - now();
  v_ts timestamptz := p_signed_at;
begin
  select * into v_h from public.per_diem_handouts where id = p_handout_id for update;
  if v_h.id is null then
    return jsonb_build_object('ok', false, 'error', 'handout_missing');
  end if;
  if v_me is null or (v_h.employee_id <> v_me and v_h.given_by is distinct from v_me) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.per_diem_signatures where id = p_id and handout_id = p_handout_id) then
    return jsonb_build_object('ok', true, 'replayed', true);
  end if;
  if v_h.status = 'void' then
    return jsonb_build_object('ok', false, 'error', 'handout_void');
  end if;
  if v_h.sign_status = 'signed' then
    return jsonb_build_object('ok', false, 'error', 'already_signed');
  end if;
  -- After "This isn't right", only they themselves can still sign, on their own phone.
  if v_h.sign_status = 'disputed' and v_h.employee_id <> v_me then
    return jsonb_build_object('ok', false, 'error', 'disputed');
  end if;
  if p_amount is distinct from v_h.amount or position(trunc(v_h.amount)::text in replace(replace(coalesce(p_wording, ''), ',', ''), '.', '')) = 0 then
    return jsonb_build_object('ok', false, 'error', 'wrong_amount');
  end if;
  if abs(extract(epoch from v_skew)) > 600 then
    v_ts := p_signed_at - v_skew;
  end if;
  insert into public.per_diem_signatures (id, handout_id, signed_by, amount, wording, signed_at, device, submitted_by,
    gps_status, gps_lat, gps_lng, gps_accuracy_m, image)
  values (p_id, p_handout_id, v_h.employee_id, p_amount, p_wording, least(v_ts, now()),
    case when v_h.employee_id = v_me then 'own_phone' else 'giver_phone' end, v_me,
    p_gps_status, p_gps_lat, p_gps_lng, p_gps_accuracy_m, p_image);
  update public.per_diem_handouts set sign_status = 'signed' where id = p_handout_id;
  return jsonb_build_object('ok', true);
end $$;

-- "This isn't right": a note instead of a signature. Office admins are told right away.
create function public.dispute_per_diem_handout(p_handout_id uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.current_employee_id();
  v_h public.per_diem_handouts;
begin
  select * into v_h from public.per_diem_handouts where id = p_handout_id for update;
  if v_h.id is null then
    return jsonb_build_object('ok', false, 'error', 'handout_missing');
  end if;
  if v_me is null or (v_h.employee_id <> v_me and v_h.given_by is distinct from v_me) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not app.valid_reason(p_note) then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  if v_h.status = 'void' then
    return jsonb_build_object('ok', false, 'error', 'handout_void');
  end if;
  if v_h.sign_status = 'signed' then
    return jsonb_build_object('ok', false, 'error', 'already_signed');
  end if;
  if v_h.sign_status = 'disputed' then
    return jsonb_build_object('ok', true, 'replayed', true);
  end if;
  update public.per_diem_handouts
    set sign_status = 'disputed', dispute_note = trim(p_note), disputed_at = now(),
        disputed_device = case when v_h.employee_id = v_me then 'own_phone' else 'giver_phone' end
    where id = p_handout_id;
  insert into public.notifications (recipient_id, type, project_id, entity_id, data, dedup_key)
  select r, 'per_diem_disputed', t.project_id, p_handout_id,
         jsonb_build_object('projectName', p.name, 'name', e.display_name, 'by', g.display_name, 'amount', v_h.amount, 'note', left(trim(p_note), 200)),
         'per_diem_disputed:' || p_handout_id
  from public.per_diem_trips t
  join public.projects p on p.id = t.project_id
  join public.employees e on e.id = v_h.employee_id
  left join public.employees g on g.id = v_h.given_by
  cross join unnest(app.office_admin_ids()) r
  where t.id = v_h.trip_id
  on conflict (recipient_id, dedup_key) do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- Office correction: void a handout (signed or not). With a new amount, a
-- replacement from the same giver on the same day is made; it must be signed.
create function public.void_per_diem_handout(p_handout_id uuid, p_reason text, p_new_id uuid default null, p_new_amount numeric default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_h public.per_diem_handouts;
begin
  if not app.is_office_admin() then
    raise exception 'Only the office can void a cash entry' using errcode = '42501';
  end if;
  if not app.valid_reason(p_reason) then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  if (p_new_id is null) <> (p_new_amount is null) or p_new_amount <= 0 or p_new_amount > 10000 or p_new_amount <> round(p_new_amount, 2) then
    return jsonb_build_object('ok', false, 'error', 'bad_amount');
  end if;
  select * into v_h from public.per_diem_handouts where id = p_handout_id for update;
  if v_h.id is null or v_h.status = 'void' then
    return jsonb_build_object('ok', false, 'error', 'handout_void');
  end if;
  update public.per_diem_handouts
    set status = 'void', void_reason = trim(p_reason), voided_by = app.current_employee_id(), voided_at = now()
    where id = p_handout_id;
  if p_new_id is not null then
    insert into public.per_diem_handouts (id, trip_id, employee_id, amount, days, given_by, handed_on, device_ts, replaces_id, created_by)
    values (p_new_id, v_h.trip_id, v_h.employee_id, p_new_amount,
            app.per_diem_block_days(p_new_amount, (select daily_rate from public.per_diem_trips where id = v_h.trip_id)), v_h.given_by, v_h.handed_on, v_h.device_ts, v_h.id, app.current_employee_id());
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Job names for the trips I'm on. (Someone can be added to a trip without
-- being assigned to the job, and still needs to know what they sign for.)
create function public.my_per_diem_jobs() returns table (trip_id uuid, project_id uuid, project_name text, can_open boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, p.id, p.name, app.can_view_project(p.id)
  from public.per_diem_members m
  join public.per_diem_trips t on t.id = m.trip_id
  join public.projects p on p.id = t.project_id
  where m.employee_id = app.current_employee_id()
$$;
revoke all on function public.my_per_diem_jobs() from public, anon;
grant execute on function public.my_per_diem_jobs() to authenticated;

revoke all on function
  public.start_per_diem_trip(uuid, uuid, date, boolean, uuid[]),
  public.end_per_diem_trip(uuid, date, boolean),
  public.set_per_diem_member(uuid, uuid, date, boolean, date, boolean, boolean, text),
  public.set_per_diem_day(uuid, date, uuid[], boolean, text),
  public.correct_per_diem_trip(uuid, date, boolean, date, boolean, numeric, text),
  public.void_per_diem_trip(uuid, text),
  public.hand_out_per_diem(uuid, uuid, uuid, numeric, timestamptz, timestamptz),
  public.sign_per_diem_handout(uuid, uuid, numeric, text, text, timestamptz, public.gps_status, double precision, double precision, real, timestamptz),
  public.dispute_per_diem_handout(uuid, text),
  public.void_per_diem_handout(uuid, text, uuid, numeric)
  from public, anon;
grant execute on function
  public.start_per_diem_trip(uuid, uuid, date, boolean, uuid[]),
  public.end_per_diem_trip(uuid, date, boolean),
  public.set_per_diem_member(uuid, uuid, date, boolean, date, boolean, boolean, text),
  public.set_per_diem_day(uuid, date, uuid[], boolean, text),
  public.correct_per_diem_trip(uuid, date, boolean, date, boolean, numeric, text),
  public.void_per_diem_trip(uuid, text),
  public.hand_out_per_diem(uuid, uuid, uuid, numeric, timestamptz, timestamptz),
  public.sign_per_diem_handout(uuid, uuid, numeric, text, text, timestamptz, public.gps_status, double precision, double precision, real, timestamptz),
  public.dispute_per_diem_handout(uuid, text),
  public.void_per_diem_handout(uuid, text, uuid, numeric)
  to authenticated;

-- -----------------------------------------------------------------------------
-- Notifications, permanent records
-- -----------------------------------------------------------------------------
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('fwo_published', 'checklist_missing', 'time_off_requested', 'time_off_decided', 'dfr_submitted', 'dfr_correction', 'issue_reported', 'per_diem_disputed'));

create or replace function app.guard_record_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then
    return old;  -- the server key / database owner (test cleanup, support work)
  end if;
  if tg_table_name = 'employees' and (
       exists (select 1 from public.time_events where employee_id = old.id)
    or exists (select 1 from public.time_segments where employee_id = old.id)) then
    raise exception 'This person has time records, which must be kept. Turn their account off instead.' using errcode = '42501';
  end if;
  if tg_table_name = 'employees' and (
       exists (select 1 from public.per_diem_members where employee_id = old.id)
    or exists (select 1 from public.per_diem_handouts where given_by = old.id)
    or exists (select 1 from public.per_diem_trips where started_by = old.id)) then
    raise exception 'This person has per diem records, which must be kept. Turn their account off instead.' using errcode = '42501';
  end if;
  if tg_table_name = 'projects' and exists (
       select 1 from public.dfr_versions v join public.daily_field_reports d on d.id = v.dfr_id where d.project_id = old.id) then
    raise exception 'This job has submitted daily reports, which must be kept. Close the job instead.' using errcode = '42501';
  end if;
  if tg_table_name = 'projects' and exists (select 1 from public.per_diem_trips where project_id = old.id) then
    raise exception 'This job has per diem records, which must be kept. Close the job instead.' using errcode = '42501';
  end if;
  return old;
end $$;

-- -----------------------------------------------------------------------------
-- Row Level Security: reading only. The people who manage a job's per diem see
-- all of it; everyone else sees their own days, cash and signatures.
-- -----------------------------------------------------------------------------
alter table public.per_diem_trips        enable row level security;
alter table public.per_diem_members      enable row level security;
alter table public.per_diem_skipped_days enable row level security;
alter table public.per_diem_handouts     enable row level security;
alter table public.per_diem_signatures   enable row level security;
revoke all on public.per_diem_trips, public.per_diem_members, public.per_diem_skipped_days,
  public.per_diem_handouts, public.per_diem_signatures from anon, authenticated;
grant select on public.per_diem_trips, public.per_diem_members, public.per_diem_skipped_days,
  public.per_diem_handouts, public.per_diem_signatures to authenticated;
grant select, insert, update, delete on public.per_diem_trips, public.per_diem_members, public.per_diem_skipped_days,
  public.per_diem_handouts, public.per_diem_signatures to service_role;

create policy per_diem_trips_read on public.per_diem_trips for select to authenticated
  using (app.can_manage_per_diem(project_id) or app.on_per_diem_trip(id));
create policy per_diem_members_read on public.per_diem_members for select to authenticated
  using (employee_id = app.current_employee_id() or app.can_manage_per_diem_trip(trip_id));
create policy per_diem_skipped_days_read on public.per_diem_skipped_days for select to authenticated
  using (employee_id = app.current_employee_id() or app.can_manage_per_diem_trip(trip_id));
create policy per_diem_handouts_read on public.per_diem_handouts for select to authenticated
  using (employee_id = app.current_employee_id() or given_by = app.current_employee_id() or app.can_manage_per_diem_trip(trip_id));
create policy per_diem_signatures_read on public.per_diem_signatures for select to authenticated
  using (app.can_see_per_diem_handout(handout_id));
