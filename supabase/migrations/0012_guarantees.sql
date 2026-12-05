-- Imported data and limits are loaded separately by the owner.
begin;
create or replace function public.erp_lg_finance_access() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.erp_users u where u.auth_user_id = (select auth.uid())
    and u.active and (u.role = 'admin' or u.menu_groups is null or 'finance' = any(u.menu_groups)));
$$;
revoke all on function public.erp_lg_finance_access() from public, anon;
grant execute on function public.erp_lg_finance_access() to authenticated, service_role;

create table if not exists public.erp_guarantees (
  id uuid primary key default gen_random_uuid(),
  company_code text not null check (btrim(company_code) <> ''),
  company_id integer references public.erp_company(id) on delete set null,
  guarantee_type text, bank text, pool_code text, agency_code text, agency_name text,
  subject text not null check (btrim(subject) <> ''),
  guarantee_amount numeric, job_value numeric, start_date date, end_date date, months text,
  letter_no text, letter_date date, bank_fee numeric, monthly_fee numeric, fee_two_percent numeric,
  contract_no text, contract_date date, work_start date, work_end date,
  receipt_book text, receipt_no text, receipt_date date,
  -- Legacy sheets sometimes record a return without its date.
  returned boolean not null default false, returned_date date check (returned_date is null or returned),
  sheet_year integer check (sheet_year between 2400 and 2999),
  fiscal_year integer generated always as (case when start_date is null then sheet_year else
    extract(year from start_date)::integer + 543 + case when extract(month from start_date)>=10 then 1 else 0 end end) stored,
  notes text, project_id uuid references public.erp_projects(id) on delete restrict,
  quotation_id uuid references public.erp_quotations(id) on delete restrict,
  source_key text unique, source_row integer, source_values jsonb not null default '{}'::jsonb,
  edited_in_erp boolean not null default false, deleted_at timestamptz,
  created_by uuid references public.erp_users(id) on delete set null,
  updated_by uuid references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists erp_lg_due on public.erp_guarantees(end_date) where not returned and deleted_at is null;
create index if not exists erp_lg_year_company on public.erp_guarantees(fiscal_year,company_code) where deleted_at is null;
create index if not exists erp_lg_project on public.erp_guarantees(project_id) where deleted_at is null;

-- One row per bank pool or separately reported cash/cheque collateral.
-- Shared member codes and the bank's reported balance survive the import.
create table if not exists public.erp_guarantee_limits (
  id uuid primary key default gen_random_uuid(),
  fiscal_year integer not null check (fiscal_year between 2400 and 2999),
  bank text not null, branch text not null default '', owner_code text not null default '',
  pool_codes text[] not null default '{}', members jsonb not null default '[]'::jsonb,
  collateral boolean not null default false, limit_amount numeric, reported_used numeric, reported_left numeric,
  source_key text unique, edited_in_erp boolean not null default false, deleted_at timestamptz,
  created_by uuid references public.erp_users(id) on delete set null,
  updated_by uuid references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists erp_lg_pool_year on public.erp_guarantee_limits
  (fiscal_year,bank,branch,owner_code) where not collateral and deleted_at is null;

create or replace function public.erp_lg_stamp() returns trigger
language plpgsql set search_path = '' as $$
declare editor uuid := public.erp_my_id();
begin
  if current_user = 'authenticated' then
    if (new.deleted_at is not null or (tg_op = 'UPDATE' and old.deleted_at is not null))
      and public.erp_my_role() not in ('admin','manager') then
      raise exception 'not_allowed' using errcode='42501';
    end if;
    if tg_op='INSERT' then new.created_by := editor; end if;
    new.updated_by := editor;
    new.edited_in_erp := true;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;
revoke all on function public.erp_lg_stamp() from public, anon, authenticated;

do $$
declare t text; fields text;
begin
  foreach t in array array['erp_guarantees','erp_guarantee_limits'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    fields := case when t = 'erp_guarantees' then
      'company_code,company_id,guarantee_type,bank,pool_code,agency_code,agency_name,subject,guarantee_amount,job_value,start_date,end_date,months,letter_no,letter_date,bank_fee,monthly_fee,fee_two_percent,contract_no,contract_date,work_start,work_end,receipt_book,receipt_no,receipt_date,returned,returned_date,sheet_year,notes,project_id,quotation_id,deleted_at'
      else 'fiscal_year,bank,branch,owner_code,pool_codes,members,collateral,limit_amount,reported_used,reported_left,deleted_at' end;
    execute format('grant insert (id,%s), update (%s) on public.%I to authenticated', fields,fields,t);
    execute format('grant select, insert, update, delete on public.%I to service_role',t);
    execute format('drop policy if exists lg_read on public.%I',t);
    execute format('create policy lg_read on public.%I for select to authenticated using ((select public.erp_lg_finance_access()))',t);
    execute format('drop policy if exists lg_insert on public.%I',t);
    execute format($p$create policy lg_insert on public.%I for insert to authenticated with check
      ((select public.erp_lg_finance_access()) and (select public.erp_my_role()) in ('admin','manager','staff'))$p$,t);
    execute format('drop policy if exists lg_update on public.%I',t);
    execute format($p$create policy lg_update on public.%I for update to authenticated using
      ((select public.erp_lg_finance_access()) and (select public.erp_my_role()) in ('admin','manager','staff'))
      with check ((select public.erp_lg_finance_access()) and (select public.erp_my_role()) in ('admin','manager','staff'))$p$,t);
    execute format('drop trigger if exists lg_stamp on public.%I',t);
    execute format('create trigger lg_stamp before insert or update on public.%I for each row execute function public.erp_lg_stamp()',t);
  end loop;
end $$;
notify pgrst,'reload schema';
commit;
-- Rollback before import: drop the two new tables, then erp_lg_stamp() and erp_lg_finance_access().
-- Once populated, export both tables before reverting the schema.
