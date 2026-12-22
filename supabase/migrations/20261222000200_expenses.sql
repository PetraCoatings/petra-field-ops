-- =============================================================================
-- Job expense receipts (owner request, 2026-12-22)
--
-- Crew leads (jobs they lead), PMs and office admins record receipts with at
-- least one photo. Most are paid with the company card; receipts paid with a
-- person's own money are approved and paid back by an office admin.
--
-- Only the functions here write, so every rule is checked in one place, and
-- the audit trigger records each change. Receipts are voided, never deleted.
-- =============================================================================

create table public.expenses (
  id              uuid primary key,             -- made on the phone, so a resend never saves it twice
  project_id      uuid not null references public.projects (id) on delete cascade,
  spent_on        date not null,
  vendor          text not null check (length(vendor) between 1 and 120),
  amount          numeric(10, 2) not null check (amount > 0 and amount <= 100000),
  category        text not null check (category in ('fuel', 'sundries', 'lodging', 'meals', 'auto', 'materials', 'tools', 'other')),
  description     text not null check (length(description) between 2 and 200),  -- "What was it?"
  paid_with       text not null check (paid_with in ('company_card', 'own_money')),
  note            text check (length(note) <= 1000),
  entered_by      uuid references public.employees (id) on delete set null,     -- for own money, who is paid back
  device_ts       timestamptz not null,
  status          text not null default 'active' check (status in ('active', 'void')),
  void_reason     text check (length(void_reason) <= 500),
  voided_by       uuid references public.employees (id) on delete set null,
  voided_at       timestamptz,
  -- Own money only.
  reimbursement   text check (reimbursement in ('waiting', 'approved', 'paid', 'declined')),
  decided_by      uuid references public.employees (id) on delete set null,
  decided_at      timestamptz,
  decline_reason  text check (length(decline_reason) <= 500),
  paid_back_how   text check (length(paid_back_how) <= 200),
  paid_back_on    date,
  paid_back_by    uuid references public.employees (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid references public.employees (id) on delete set null,
  check ((status = 'void') = (void_reason is not null)),
  check ((paid_with = 'own_money') = (reimbursement is not null)),
  check ((reimbursement is not distinct from 'declined') = (decline_reason is not null)),
  check ((reimbursement is not distinct from 'paid') = (paid_back_on is not null and paid_back_how is not null))
);
create index expenses_project_idx on public.expenses (project_id, spent_on);
create index expenses_date_idx on public.expenses (spent_on);
create index expenses_entered_by_idx on public.expenses (entered_by) where paid_with = 'own_money';
create index expenses_waiting_idx on public.expenses (created_at) where reimbursement = 'waiting' and status = 'active';

create table public.expense_photos (
  id            uuid primary key,               -- made on the phone; also the file's name
  expense_id    uuid not null references public.expenses (id) on delete cascade,
  position      smallint not null check (position between 1 and 10),
  storage_path  text not null unique,
  thumb_path    text not null unique,
  width         integer not null check (width between 1 and 4096),
  height        integer not null check (height between 1 and 4096),
  size_bytes    integer not null check (size_bytes between 1 and 20971520),
  created_at    timestamptz not null default now(),
  unique (expense_id, position)
);

-- "Category changed from Sundries to Tools by …", shown on the receipt.
create table public.expense_category_changes (
  id             uuid primary key default gen_random_uuid(),
  expense_id     uuid not null references public.expenses (id) on delete cascade,
  from_category  text not null,
  to_category    text not null,
  changed_by     uuid references public.employees (id) on delete set null,
  changed_at     timestamptz not null default now()
);
create index expense_category_changes_idx on public.expense_category_changes (expense_id, changed_at);

create trigger audit_row after insert or update or delete on public.expenses
  for each row execute function audit.capture();
create trigger audit_row after insert or update or delete on public.expense_photos
  for each row execute function audit.capture();
create trigger audit_row after insert or update or delete on public.expense_category_changes
  for each row execute function audit.capture();

create function app.note_expense_category_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.expense_category_changes (expense_id, from_category, to_category, changed_by)
  values (new.id, old.category, new.category, app.current_employee_id());
  return null;
end $$;
create trigger expenses_category_change after update of category on public.expenses
  for each row when (old.category is distinct from new.category) execute function app.note_expense_category_change();

-- -----------------------------------------------------------------------------
-- Who may do what
-- -----------------------------------------------------------------------------
-- Crew lead on jobs they lead; project managers and office admins on any job.
create function app.can_add_expense(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_office_staff() or app.leads_project(p_project_id)
$$;

create function app.can_see_expense(p_expense_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.expenses e
                 where e.id = p_expense_id and (e.entered_by = app.current_employee_id() or app.can_add_expense(e.project_id)))
$$;

-- A receipt's file: the job it's kept on may have been corrected since, so
-- look at the receipt, not at the folder's name.
create function app.can_see_receipt_file(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.expense_photos p where (p.storage_path = p_name or p.thumb_path = p_name) and app.can_see_expense(p.expense_id))
$$;

revoke all on function app.note_expense_category_change(), app.can_add_expense(uuid), app.can_see_expense(uuid), app.can_see_receipt_file(text) from public;
grant execute on function app.can_add_expense(uuid), app.can_see_expense(uuid), app.can_see_receipt_file(text) to authenticated, service_role;

-- What's wrong with a receipt's details, or null when they're fine.
create function app.expense_problem(p_spent_on date, p_vendor text, p_amount numeric, p_category text, p_description text, p_paid_with text, p_note text) returns text
language sql stable set search_path = '' as $$
  select case
    when p_spent_on is null or p_spent_on > app.company_today() or p_spent_on < app.company_today() - 730 then 'bad_date'
    when length(trim(coalesce(p_vendor, ''))) not between 1 and 120 then 'bad_vendor'
    when p_amount is null or p_amount <= 0 or p_amount > 100000 or p_amount <> round(p_amount, 2) then 'bad_amount'
    when p_category is null or p_category not in ('fuel', 'sundries', 'lodging', 'meals', 'auto', 'materials', 'tools', 'other') then 'bad_category'
    when length(trim(coalesce(p_description, ''))) not between 2 and 200 then 'bad_description'
    when p_paid_with is null or p_paid_with not in ('company_card', 'own_money') then 'invalid'
    when length(coalesce(p_note, '')) > 1000 then 'invalid'
  end
$$;
revoke all on function app.expense_problem(date, text, numeric, text, text, text, text) from public;

-- -----------------------------------------------------------------------------
-- Adding a receipt (from the phone, right away or later). The photos' files
-- are uploaded first; p_photos lists them: [{id, width, height, sizeBytes}].
-- -----------------------------------------------------------------------------
create function public.add_expense(
  p_id uuid, p_project_id uuid, p_spent_on date, p_vendor text, p_amount numeric, p_category text,
  p_description text, p_paid_with text, p_note text, p_photos jsonb, p_device_ts timestamptz
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.current_employee_id();
  v_problem text;
  v_missing integer := 0;
begin
  if v_me is null or not app.can_add_expense(p_project_id) or not exists (select 1 from public.projects where id = p_project_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_id is null then
    raise exception 'Missing required values' using errcode = '22023';
  end if;
  if exists (select 1 from public.expenses where id = p_id) then
    if exists (select 1 from public.expenses where id = p_id and entered_by = v_me) then
      return jsonb_build_object('ok', true, 'replayed', true);
    end if;
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  v_problem := app.expense_problem(p_spent_on, p_vendor, p_amount, p_category, p_description, p_paid_with, p_note);
  if v_problem is not null then
    return jsonb_build_object('ok', false, 'error', v_problem);
  end if;
  if jsonb_typeof(p_photos) is distinct from 'array' or jsonb_array_length(p_photos) not between 1 and 10 then
    return jsonb_build_object('ok', false, 'error', 'no_photo');
  end if;
  -- The files must really be there (not checked where Storage isn't installed, e.g. the local test database).
  if to_regclass('storage.objects') is not null then
    execute $q$
      select count(*) from jsonb_array_elements($1) x
      cross join unnest(array['.jpg', '_thumb.jpg']) suffix
      where not exists (select 1 from storage.objects o where o.bucket_id = 'receipts' and o.name = $2 || '/' || lower(x ->> 'id') || suffix)
    $q$ into v_missing using p_photos, p_project_id::text;
    if v_missing > 0 then
      return jsonb_build_object('ok', false, 'error', 'no_photo');
    end if;
  end if;
  insert into public.expenses (id, project_id, spent_on, vendor, amount, category, description, paid_with, note, entered_by, device_ts, reimbursement, updated_by)
  values (p_id, p_project_id, p_spent_on, trim(p_vendor), p_amount, p_category, trim(p_description), p_paid_with, nullif(trim(p_note), ''), v_me,
          least(coalesce(p_device_ts, now()), now()), case when p_paid_with = 'own_money' then 'waiting' end, v_me);
  insert into public.expense_photos (id, expense_id, position, storage_path, thumb_path, width, height, size_bytes)
  select (x ->> 'id')::uuid, p_id, n, p_project_id || '/' || lower(x ->> 'id') || '.jpg', p_project_id || '/' || lower(x ->> 'id') || '_thumb.jpg',
         (x ->> 'width')::integer, (x ->> 'height')::integer, (x ->> 'sizeBytes')::integer
  from jsonb_array_elements(p_photos) with ordinality as t (x, n);
  return jsonb_build_object('ok', true);
end $$;

-- -----------------------------------------------------------------------------
-- Office corrections and reimbursements (office admins only)
-- -----------------------------------------------------------------------------
create function app.lock_expense(p_id uuid) returns public.expenses
language plpgsql security definer set search_path = '' as $$
declare
  v public.expenses;
begin
  if not app.is_office_admin() then
    raise exception 'Only the office can change a receipt' using errcode = '42501';
  end if;
  select * into v from public.expenses where id = p_id for update;
  if v.id is null then
    raise exception 'missing' using errcode = 'P0001';
  end if;
  if v.status = 'void' then
    raise exception 'void' using errcode = 'P0001';
  end if;
  return v;
end $$;
revoke all on function app.lock_expense(uuid) from public;

create function public.update_expense(
  p_id uuid, p_project_id uuid, p_spent_on date, p_vendor text, p_amount numeric, p_category text,
  p_description text, p_paid_with text, p_note text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.expenses;
  v_problem text;
  v_reset boolean;
begin
  begin
    v := app.lock_expense(p_id);
  exception when raise_exception then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
  v_problem := app.expense_problem(p_spent_on, p_vendor, p_amount, p_category, p_description, p_paid_with, p_note);
  if v_problem is not null then
    return jsonb_build_object('ok', false, 'error', v_problem);
  end if;
  if not exists (select 1 from public.projects where id = p_project_id) then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  -- What was approved or paid back must stay what the receipt says.
  v_reset := (p_amount, p_paid_with) is distinct from (v.amount, v.paid_with);
  if v_reset and v.reimbursement = 'paid' then
    return jsonb_build_object('ok', false, 'error', 'already_paid');
  end if;
  update public.expenses
    set project_id = p_project_id, spent_on = p_spent_on, vendor = trim(p_vendor), amount = p_amount, category = p_category,
        description = trim(p_description), paid_with = p_paid_with, note = nullif(trim(p_note), ''),
        reimbursement  = case when p_paid_with = 'company_card' then null when v_reset then 'waiting' else reimbursement end,
        decided_by     = case when v_reset then null else decided_by end,
        decided_at     = case when v_reset then null else decided_at end,
        decline_reason = case when v_reset then null else decline_reason end,
        updated_at = now(), updated_by = app.current_employee_id()
    where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create function public.set_expense_category(p_id uuid, p_category text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform app.lock_expense(p_id);
  exception when raise_exception then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
  if p_category is null or p_category not in ('fuel', 'sundries', 'lodging', 'meals', 'auto', 'materials', 'tools', 'other') then
    return jsonb_build_object('ok', false, 'error', 'bad_category');
  end if;
  update public.expenses set category = p_category, updated_at = now(), updated_by = app.current_employee_id()
    where id = p_id and category <> p_category;
  return jsonb_build_object('ok', true);
end $$;

create function public.void_expense(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform app.lock_expense(p_id);
  exception when raise_exception then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
  if not app.valid_reason(p_reason) then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  update public.expenses
    set status = 'void', void_reason = trim(p_reason), voided_by = app.current_employee_id(), voided_at = now(),
        updated_at = now(), updated_by = app.current_employee_id()
    where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- Waiting → approved → paid, or declined with a reason. An office admin can
-- also put a decision back to waiting (a mistake); the audit log keeps it all.
create function public.set_reimbursement(p_id uuid, p_status text, p_reason text default null, p_how text default null, p_paid_on date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.expenses;
  v_me uuid := app.current_employee_id();
begin
  begin
    v := app.lock_expense(p_id);
  exception when raise_exception then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
  if v.paid_with <> 'own_money' or p_status is null or p_status not in ('waiting', 'approved', 'paid', 'declined') then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if v.reimbursement = p_status then
    return jsonb_build_object('ok', true, 'replayed', true);
  end if;
  if (p_status = 'paid' and v.reimbursement <> 'approved') or (p_status in ('approved', 'declined') and v.reimbursement <> 'waiting') then
    return jsonb_build_object('ok', false, 'error', 'changed');
  end if;
  if p_status = 'declined' and not app.valid_reason(p_reason) then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  if p_status = 'paid' and (length(trim(coalesce(p_how, ''))) not between 1 and 200) then
    return jsonb_build_object('ok', false, 'error', 'how_required');
  end if;
  if p_status = 'paid' and (p_paid_on is null or p_paid_on > app.company_today() or p_paid_on < v.spent_on) then
    return jsonb_build_object('ok', false, 'error', 'bad_date');
  end if;
  update public.expenses
    set reimbursement  = p_status,
        decided_by     = case p_status when 'waiting' then null when 'paid' then decided_by else v_me end,
        decided_at     = case p_status when 'waiting' then null when 'paid' then decided_at else now() end,
        decline_reason = case when p_status = 'declined' then trim(p_reason) end,
        paid_back_how  = case when p_status = 'paid' then trim(p_how) end,
        paid_back_on   = case when p_status = 'paid' then p_paid_on end,
        paid_back_by   = case when p_status = 'paid' then v_me end,
        updated_at = now(), updated_by = v_me
    where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- Job names for my own-money receipts (a crew lead may no longer be on the job).
create function public.my_reimbursement_jobs() returns table (expense_id uuid, project_name text)
language sql stable security definer set search_path = '' as $$
  select e.id, p.name from public.expenses e join public.projects p on p.id = e.project_id
  where e.entered_by = app.current_employee_id() and e.paid_with = 'own_money'
$$;

revoke all on function
  public.add_expense(uuid, uuid, date, text, numeric, text, text, text, text, jsonb, timestamptz),
  public.update_expense(uuid, uuid, date, text, numeric, text, text, text, text),
  public.set_expense_category(uuid, text), public.void_expense(uuid, text),
  public.set_reimbursement(uuid, text, text, text, date), public.my_reimbursement_jobs()
  from public, anon;
grant execute on function
  public.add_expense(uuid, uuid, date, text, numeric, text, text, text, text, jsonb, timestamptz),
  public.update_expense(uuid, uuid, date, text, numeric, text, text, text, text),
  public.set_expense_category(uuid, text), public.void_expense(uuid, text),
  public.set_reimbursement(uuid, text, text, text, date), public.my_reimbursement_jobs()
  to authenticated;

-- -----------------------------------------------------------------------------
-- Permanent records
-- -----------------------------------------------------------------------------
create function app.guard_expense_records() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then
    return old;  -- the server key / database owner (test cleanup, support work)
  end if;
  if tg_table_name = 'projects' and exists (select 1 from public.expenses where project_id = old.id) then
    raise exception 'This job has expense receipts, which must be kept. Close the job instead.' using errcode = '42501';
  end if;
  if tg_table_name = 'employees' and exists (select 1 from public.expenses where entered_by = old.id) then
    raise exception 'This person has expense receipts, which must be kept. Turn their account off instead.' using errcode = '42501';
  end if;
  return old;
end $$;
create trigger expense_records_guard before delete on public.projects  for each row execute function app.guard_expense_records();
create trigger expense_records_guard before delete on public.employees for each row execute function app.guard_expense_records();

-- -----------------------------------------------------------------------------
-- Row Level Security: reading only. The people who manage a job's receipts see
-- them all; whoever entered one always sees it. Installers see none.
-- -----------------------------------------------------------------------------
alter table public.expenses                 enable row level security;
alter table public.expense_photos           enable row level security;
alter table public.expense_category_changes enable row level security;
revoke all on public.expenses, public.expense_photos, public.expense_category_changes from anon, authenticated;
grant select on public.expenses, public.expense_photos, public.expense_category_changes to authenticated;
grant select, insert, update, delete on public.expenses, public.expense_photos, public.expense_category_changes to service_role;
create policy expenses_read on public.expenses for select to authenticated
  using (entered_by = app.current_employee_id() or app.can_add_expense(project_id));
create policy expense_photos_read on public.expense_photos for select to authenticated using (app.can_see_expense(expense_id));
create policy expense_category_changes_read on public.expense_category_changes for select to authenticated using (app.can_see_expense(expense_id));

-- Private storage bucket (skipped where Supabase Storage isn't installed, e.g. the local test database).
do $$
begin
  if to_regclass('storage.objects') is null then
    raise notice 'Supabase Storage not installed; skipping the receipts bucket.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('receipts', 'receipts', false, 20971520, array['image/jpeg'])
  on conflict (id) do nothing;

  -- Files can be added on jobs where the person may add receipts, and never replaced or deleted from the app.
  create policy receipts_select on storage.objects for select to authenticated
    using (bucket_id = 'receipts' and (app.can_add_expense(app.uuid_or_null((storage.foldername(name))[1])) or app.can_see_receipt_file(name)));
  create policy receipts_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'receipts' and app.can_add_expense(app.uuid_or_null((storage.foldername(name))[1])));
end $$;
