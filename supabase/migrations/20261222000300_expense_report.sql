-- =============================================================================
-- Expense report for QuickBooks (owner request, 2026-12-22)
--
-- The office ticks off each receipt once it's entered in QuickBooks, and maps
-- each category to a QuickBooks account name in Settings.
-- =============================================================================

alter table public.app_settings
  add column expense_accounts jsonb not null default '{}'
    check (jsonb_typeof(expense_accounts) = 'object' and length(expense_accounts::text) <= 4000);

alter table public.expenses
  add column reconciled_by uuid references public.employees (id) on delete set null,
  add column reconciled_at timestamptz;
create index expenses_not_reconciled_idx on public.expenses (spent_on) where reconciled_at is null and status = 'active';

-- What was entered in QuickBooks no longer matches once one of these changes,
-- so the receipt goes back to "not reconciled yet".
create function app.expense_needs_reconciling_again() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.reconciled_by := null;
  new.reconciled_at := null;
  return new;
end $$;
revoke all on function app.expense_needs_reconciling_again() from public;
create trigger expenses_reconcile_again before update on public.expenses
  for each row when (
    old.reconciled_at is not null
    and (old.project_id, old.spent_on, old.vendor, old.amount, old.category, old.paid_with)
        is distinct from (new.project_id, new.spent_on, new.vendor, new.amount, new.category, new.paid_with)
  ) execute function app.expense_needs_reconciling_again();

create function public.set_expense_reconciled(p_id uuid, p_reconciled boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.expenses;
begin
  begin
    v := app.lock_expense(p_id);
  exception when raise_exception then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
  -- Ticked twice (two people, or a double tap): the first one keeps it.
  if coalesce(p_reconciled, false) = (v.reconciled_at is not null) then
    return jsonb_build_object('ok', true, 'replayed', true);
  end if;
  update public.expenses
    set reconciled_by = case when p_reconciled then app.current_employee_id() end,
        reconciled_at = case when p_reconciled then now() end,
        updated_at = now(), updated_by = app.current_employee_id()
    where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.set_expense_reconciled(uuid, boolean) from public, anon;
grant execute on function public.set_expense_reconciled(uuid, boolean) to authenticated;
