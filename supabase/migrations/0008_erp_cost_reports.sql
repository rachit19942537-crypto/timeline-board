-- Saved import-cost jobs from cost.html (the owner's costing tool).
-- Company is a text code, not a foreign key: migration 0007 is adding a companies
-- table at the same time. Codes used by the tool: SEI, BDS, SH, SWE (the old form
-- also offers PC). Do not add a foreign key here.
-- cost_date is the tool's own date text (day/month/BE year), not a SQL date.
-- state is the full form record the page saves and reloads. The number columns are
-- only for the history list.

begin;

create table if not exists public.erp_cost_reports (
  id           uuid primary key default gen_random_uuid(),
  company      text,
  job_name     text not null default '',
  customer     text not null default '',
  cost_date    text not null default '',
  fiscal_year  text not null default '',
  product      text not null default '',
  qty          numeric,
  rate         numeric,
  sales        numeric(14,2),
  total_cost   numeric(14,2),
  net          numeric(14,2),
  quote_url    text,
  state        jsonb not null default '{}'::jsonb,
  created_by   uuid references public.erp_users(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists erp_cost_reports_updated_idx
  on public.erp_cost_reports (updated_at desc);

alter table public.erp_cost_reports enable row level security;
revoke all on table public.erp_cost_reports from public, anon;
grant select, insert, update, delete on table public.erp_cost_reports to authenticated;

drop policy if exists "erp read" on public.erp_cost_reports;
drop policy if exists "erp insert" on public.erp_cost_reports;
drop policy if exists "erp update" on public.erp_cost_reports;
drop policy if exists "erp delete" on public.erp_cost_reports;

-- read: any active ERP user (erp_my_role is null when the user is missing or inactive)
create policy "erp read" on public.erp_cost_reports
  for select to authenticated
  using ((select public.erp_my_role()) is not null);

create policy "erp insert" on public.erp_cost_reports
  for insert to authenticated
  with check ((select public.erp_my_role()) in ('admin', 'manager', 'staff'));

create policy "erp update" on public.erp_cost_reports
  for update to authenticated
  using ((select public.erp_my_role()) in ('admin', 'manager', 'staff'))
  with check ((select public.erp_my_role()) in ('admin', 'manager', 'staff'));

create policy "erp delete" on public.erp_cost_reports
  for delete to authenticated
  using ((select public.erp_my_role()) in ('admin', 'manager'));

-- The signed-in user owns the row. The page does not send created_by.
create or replace function public.erp_cost_reports_stamp_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_by := public.erp_my_id();
  return new;
end $$;

revoke all on function public.erp_cost_reports_stamp_owner() from public, anon, authenticated;

drop trigger if exists erp_cost_reports_stamp_owner on public.erp_cost_reports;
create trigger erp_cost_reports_stamp_owner
  before insert on public.erp_cost_reports
  for each row execute function public.erp_cost_reports_stamp_owner();

drop trigger if exists erp_cost_reports_updated_at on public.erp_cost_reports;
create trigger erp_cost_reports_updated_at
  before update on public.erp_cost_reports
  for each row execute function public.set_updated_at();

commit;
