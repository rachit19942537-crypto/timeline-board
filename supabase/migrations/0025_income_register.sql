-- Independent job-level payment register. No operational finance documents are posted.
begin;
create table public.erp_income_jobs (
  id uuid primary key default gen_random_uuid(),
  source_ref text unique, source_cells jsonb,
  fiscal_label text not null default '', fiscal_year integer, budget_source text not null default '',
  company_id integer not null references public.erp_company(id),
  agency text not null default '', division text not null default '', item text not null default '',
  total numeric(14,2) check(total>=0), received numeric(14,2) not null default 0 check(received>=0),
  status text not null check(status in ('ยังไม่ได้รับเงิน','ยังไม่ครบ','ครบแล้ว')),
  job_no text not null default '', tax_invoice_text text not null default '', received_date_text text not null default '',
  sort_order numeric, note text not null default '',
  project_id uuid references public.erp_projects(id) on delete restrict,
  created_at timestamptz not null default now(), created_by uuid default public.erp_my_id() references public.erp_users(id),
  updated_at timestamptz not null default now(), edited_at timestamptz, edited_by uuid references public.erp_users(id),
  deleted_at timestamptz, check (btrim(item)<>'' or btrim(job_no)<>'')
);
create index erp_income_jobs_year_company on public.erp_income_jobs(fiscal_year,company_id) where deleted_at is null;
create function public.erp_income_access() returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select from public.erp_users where auth_user_id=(select auth.uid()) and active and
   (role='admin' or ((menu_groups is null or 'finance'=any(menu_groups)) and
   not ('finance/income-register'=any(coalesce(menu_hidden,'{}'))))));
$$;
create function public.erp_income_audit() returns trigger language plpgsql set search_path='' as $$
begin
  new.updated_at:=clock_timestamp();
  if current_user='authenticated' then
    if new.deleted_at is distinct from old.deleted_at and public.erp_my_role() not in ('admin','manager') then
      raise exception 'not_allowed';
    end if;
    new.edited_at:=new.updated_at; new.edited_by:=public.erp_my_id();
  end if;
  return new;
end $$;
create trigger income_audit before update on public.erp_income_jobs for each row execute function public.erp_income_audit();
alter table public.erp_income_jobs enable row level security;
create policy income_read on public.erp_income_jobs for select to authenticated using ((select public.erp_income_access()));
create policy income_add on public.erp_income_jobs for insert to authenticated with check
 ((select public.erp_income_access()) and (select public.erp_my_role()) in ('admin','manager','staff'));
create policy income_change on public.erp_income_jobs for update to authenticated using
 ((select public.erp_income_access()) and (select public.erp_my_role()) in ('admin','manager','staff'))
 with check ((select public.erp_income_access()) and (select public.erp_my_role()) in ('admin','manager','staff'));
revoke all on public.erp_income_jobs from public,anon,authenticated,service_role;
grant select on public.erp_income_jobs to authenticated;
grant insert(fiscal_label,fiscal_year,budget_source,company_id,agency,division,item,total,received,status,job_no,tax_invoice_text,received_date_text,sort_order,note,project_id),
 update(fiscal_label,fiscal_year,budget_source,company_id,agency,division,item,total,received,status,job_no,tax_invoice_text,received_date_text,sort_order,note,project_id,deleted_at) on public.erp_income_jobs to authenticated;
revoke all on function public.erp_income_access(),public.erp_income_audit() from public,anon,authenticated,service_role;
grant execute on function public.erp_income_access() to authenticated;
commit;
-- Rollback after exporting the register: begin; drop table public.erp_income_jobs;
-- drop function public.erp_income_access(),public.erp_income_audit(); commit;
