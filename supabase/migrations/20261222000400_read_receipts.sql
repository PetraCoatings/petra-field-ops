-- =============================================================================
-- Fill in a receipt from its photo (owner request, 2026-12-22)
--
-- Office admins can turn it off in Settings. It also needs ANTHROPIC_API_KEY
-- on the server; without it the receipt form is simply filled in by hand.
-- =============================================================================

alter table public.app_settings
  add column read_receipts boolean not null default true;
