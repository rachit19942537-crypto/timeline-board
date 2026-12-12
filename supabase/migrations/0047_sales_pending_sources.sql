-- Preserve the 0046 invoice RPC signature and skip records.
begin;
alter table public.erp_sales_history
 add column if not exists source_income_job_id uuid references public.erp_income_jobs(id) on delete restrict,
 add column if not exists source_project_id uuid references public.erp_projects(id) on delete restrict;
create unique index if not exists sales_history_income_source on public.erp_sales_history(source_income_job_id) where source_income_job_id is not null;
create unique index if not exists sales_history_project_source on public.erp_sales_history(source_project_id) where source_project_id is not null;

create table if not exists public.erp_sales_work_skips(
 income_id uuid unique references public.erp_income_jobs(id) on delete cascade,
 project_id uuid unique references public.erp_projects(id) on delete cascade,
 skipped_at timestamptz not null default now(),
 skipped_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
 check(num_nonnulls(income_id,project_id)=1)
);
alter table public.erp_sales_work_skips enable row level security;
revoke all on public.erp_sales_work_skips from public,anon,authenticated;
grant select on public.erp_sales_work_skips to authenticated;
drop policy if exists work_skips_read on public.erp_sales_work_skips;
create policy work_skips_read on public.erp_sales_work_skips for select to authenticated using(
 (select public.erp_sales_history_access()) and
 ((income_id is not null and (select public.erp_income_access())) or
  (project_id is not null and (select public.erp_can_read_project_files()))));

-- A sales reader without project access may read the invoice, but not linked project details.
create or replace function public.erp_sales_pending_list()
returns table(invoice_id uuid, invoice_no text, bill_date date, company_code text,
  customer text, project_name text, job_no text, subtotal numeric, vat numeric,
  total numeric, wht numeric, invoice_status text, skipped boolean)
language sql stable security definer set search_path = '' as $$
  select i.id, i.doc_no, i.doc_date, c.code, u.name, p.name, nullif(p.job_no,''),
         i.subtotal, i.vat_amount, i.total, i.wht_amount, i.status, s.invoice_id is not null
  from public.erp_invoices i
  join public.erp_company c on c.id=i.company_id
  join public.erp_customers u on u.id=i.customer_id
  left join public.erp_projects p on p.id=i.project_id and (select public.erp_can_read_project_files())
  left join public.erp_sales_pending_skips s on s.invoice_id=i.id
  where (select public.erp_sales_history_access()) and i.status in ('issued','partial','paid')
    and not exists (select from public.erp_sales_history h where h.source_invoice_id=i.id)
$$;

create or replace function public.erp_sales_pending_work()
returns table(source text,source_id uuid, company_code text,customer text,office text,job_no text,
 item text,total numeric,status text,bill_year_be integer,year_hint text,skipped boolean,revision timestamptz)
language sql stable security definer set search_path='' as $$
 with billed as (
   select distinct i.project_id from public.erp_invoices i where i.project_id is not null and
     (i.status in ('issued','partial','paid') or exists(select from public.erp_sales_history h where h.source_invoice_id=i.id))
 )
 select 'income'::text,j.id,c.code,nullif(j.agency,''),nullif(j.division,''),nullif(j.job_no,''),nullif(j.item,''),
   j.total,case j.status when 'ครบแล้ว' then 'รับเงินแล้ว' when 'ยังไม่ครบ' then 'ชำระบางส่วน' else j.status end,
   j.fiscal_year,'ปีงบประมาณในทะเบียนรับเงิน',s.income_id is not null,j.updated_at
 from public.erp_income_jobs j join public.erp_company c on c.id=j.company_id
 left join public.erp_sales_work_skips s on s.income_id=j.id
 where (select public.erp_sales_history_access()) and (select public.erp_income_access()) and j.deleted_at is null
 and not exists(select from billed b where b.project_id=j.project_id)
 and not exists(select from public.erp_sales_history h where h.source_income_job_id=j.id)
 union all
 select 'project',p.id,c.code,coalesce(nullif(p.dept_name,''),u.name,nullif(p.dept_code,'')),null::text,
   nullif(p.job_no,''),coalesce(nullif(p.product,''),p.name),p.contract_value,null::text,
   case when coalesce(p.delivered_on,p.end_date) is not null then extract(year from coalesce(p.delivered_on,p.end_date))::int+543
     when p.fiscal_year between 0 and 99 then p.fiscal_year+2500 when p.fiscal_year between 2500 and 2599 then p.fiscal_year end,
   case when p.delivered_on is not null then 'วันที่ส่งมอบ' when p.end_date is not null then 'วันสิ้นสุดโครงการ' else 'ปีงบประมาณโครงการ' end,
   s.project_id is not null,p.updated_at
 from public.erp_projects p left join public.erp_company c on c.id=p.company_id left join public.erp_customers u on u.id=p.customer_id
 left join public.erp_sales_work_skips s on s.project_id=p.id
 where (select public.erp_sales_history_access()) and (select public.erp_can_read_project_files()) and p.status='done'
 and not exists(select from billed b where b.project_id=p.id)
 and not exists(select from public.erp_income_jobs j where j.project_id=p.id and (j.deleted_at is null or exists
   (select from public.erp_sales_history h where h.source_income_job_id=j.id)))
 and not exists(select from public.erp_sales_history h where h.source_project_id=p.id)
$$;

create or replace function public.erp_sales_pending_work_apply(p_source text,p_action text,p_ids uuid[],
 p_values jsonb default null,p_revision timestamptz default null)
returns integer language plpgsql security definer set search_path='' as $$
declare rec public.erp_sales_history; candidate record; affected integer:=0;
begin
 if public.erp_my_role() is distinct from 'admin' or public.erp_sales_history_access() is not true then
   raise exception 'forbidden' using errcode='42501';
 end if;
 if p_source='income' and public.erp_income_access() then
   perform id from public.erp_income_jobs where id=any(p_ids) order by id for update;
 elsif p_source='project' and public.erp_can_read_project_files() then
   perform id from public.erp_projects where id=any(p_ids) order by id for update;
 else raise exception 'forbidden' using errcode='42501'; end if;
 if p_action='confirm' then
   if cardinality(p_ids) is distinct from 1 or jsonb_typeof(p_values) is distinct from 'object' then raise exception 'single reviewed entry required'; end if;
   select * into candidate from public.erp_sales_pending_work() where source=p_source and source_id=p_ids[1] and not skipped;
   if not found then return 0; end if;
   if candidate.revision is distinct from p_revision then raise exception 'source changed' using errcode='40001'; end if;
   select * into rec from jsonb_populate_record(null::public.erp_sales_history,p_values);
   insert into public.erp_sales_history(source_income_job_id,source_project_id,
     company_code,dept,office,job_no,item,brand,model,serial_no,qty,contract_no,amount_before_vat,vat,amount_total,wht,amount_net,bill_day,bill_month,bill_year_be,bill_date,received_day,received_month,received_year_be,received_date,days_to_pay,status,channel,job_type,purchase_method,purchase_kind,invoice_no,receipt_no,intercompany)
   values(case when p_source='income' then candidate.source_id end,case when p_source='project' then candidate.source_id end,
     rec.company_code,rec.dept,rec.office,rec.job_no,rec.item,rec.brand,rec.model,rec.serial_no,rec.qty,rec.contract_no,rec.amount_before_vat,rec.vat,rec.amount_total,rec.wht,rec.amount_net,rec.bill_day,rec.bill_month,rec.bill_year_be,rec.bill_date,rec.received_day,rec.received_month,rec.received_year_be,rec.received_date,rec.days_to_pay,rec.status,rec.channel,rec.job_type,rec.purchase_method,rec.purchase_kind,rec.invoice_no,rec.receipt_no,coalesce(rec.intercompany,false))
   on conflict do nothing;
 elsif p_action='skip' then
   insert into public.erp_sales_work_skips(income_id,project_id)
   select case when source='income' then source_id end, case when source='project' then source_id end
   from public.erp_sales_pending_work() where source=p_source and source_id=any(p_ids) and not skipped on conflict do nothing;
 elsif p_action='restore' then
   delete from public.erp_sales_work_skips where (p_source='income' and income_id=any(p_ids)) or
     (p_source='project' and project_id=any(p_ids));
 else raise exception 'unknown action'; end if;
 get diagnostics affected=row_count;
 return affected;
end $$;
revoke all on function public.erp_sales_pending_work(),public.erp_sales_pending_work_apply(text,text,uuid[],jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.erp_sales_pending_work(),public.erp_sales_pending_work_apply(text,text,uuid[],jsonb,timestamptz) to authenticated;
notify pgrst,'reload schema';
commit;
