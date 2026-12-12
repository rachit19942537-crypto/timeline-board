-- Historical sales register. The archived source identity is immutable for ERP clients.
begin;
create or replace function public.erp_sales_history_access() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.erp_users u
    where u.auth_user_id = (select auth.uid()) and u.active and
      (u.role = 'admin' or ((u.menu_groups is null or 'finance' = any(u.menu_groups))
      and not ('finance/sales-history' = any(coalesce(u.menu_hidden, '{}'::text[]))))));
$$;
revoke all on function public.erp_sales_history_access() from public, anon;
grant execute on function public.erp_sales_history_access() to authenticated, service_role;

create table if not exists public.erp_sales_history (
  id uuid primary key default gen_random_uuid(),
  legacy_key text unique, source_row int,
  company_code text, dept text, office text, job_no text, item text,
  brand text, model text, serial_no text, qty numeric, contract_no text,
  amount_before_vat numeric, vat numeric, amount_total numeric, wht numeric, amount_net numeric,
  bill_day int, bill_month int, bill_year_be int, bill_date date,
  received_day int, received_month int, received_year_be int, received_date date,
  status text, channel text, job_type text, purchase_method text, purchase_kind text,
  invoice_no text, receipt_no text, days_to_pay int,
  intercompany boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  updated_at timestamptz not null default now(), deleted_at timestamptz
);
create index if not exists erp_sales_history_bill_year_be_idx on public.erp_sales_history (bill_year_be);
create index if not exists erp_sales_history_company_code_idx on public.erp_sales_history (company_code);
create index if not exists erp_sales_history_dept_idx on public.erp_sales_history (dept);
create index if not exists erp_sales_history_job_no_idx on public.erp_sales_history (job_no);
drop trigger if exists erp_sales_history_updated_at on public.erp_sales_history;
create trigger erp_sales_history_updated_at before update on public.erp_sales_history
for each row execute function public.set_updated_at();

alter table public.erp_sales_history enable row level security;
revoke all on public.erp_sales_history from public, anon, authenticated;
grant select, insert, update, delete on public.erp_sales_history to service_role;
grant select, delete on public.erp_sales_history to authenticated;
grant insert (company_code, dept, office, job_no, item, brand, model, serial_no, qty, contract_no, amount_before_vat, vat, amount_total, wht, amount_net, bill_day, bill_month, bill_year_be, bill_date, received_day, received_month, received_year_be, received_date, status, channel, job_type, purchase_method, purchase_kind, invoice_no, receipt_no, days_to_pay, intercompany),
      update (company_code, dept, office, job_no, item, brand, model, serial_no, qty, contract_no, amount_before_vat, vat, amount_total, wht, amount_net, bill_day, bill_month, bill_year_be, bill_date, received_day, received_month, received_year_be, received_date, status, channel, job_type, purchase_method, purchase_kind, invoice_no, receipt_no, days_to_pay, intercompany, deleted_at)
  on public.erp_sales_history to authenticated;
drop policy if exists sales_history_read on public.erp_sales_history;
create policy sales_history_read on public.erp_sales_history for select to authenticated
using ((select public.erp_sales_history_access()) and (deleted_at is null or (select public.erp_my_role()) = 'admin'));
drop policy if exists sales_history_insert on public.erp_sales_history;
create policy sales_history_insert on public.erp_sales_history for insert to authenticated
with check ((select public.erp_my_role()) = 'admin');
drop policy if exists sales_history_update on public.erp_sales_history;
create policy sales_history_update on public.erp_sales_history for update to authenticated
using ((select public.erp_my_role()) = 'admin') with check ((select public.erp_my_role()) = 'admin');
drop policy if exists sales_history_delete on public.erp_sales_history;
create policy sales_history_delete on public.erp_sales_history for delete to authenticated
using ((select public.erp_my_role()) = 'admin');
notify pgrst, 'reload schema';
commit;
