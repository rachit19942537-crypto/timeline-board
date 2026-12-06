-- One ledger for the cash actually received. The imported opening amount is one snapshot.
begin;
lock table public.erp_income_jobs in share row exclusive mode;
create table if not exists public.erp_income_payments (
 id uuid primary key default gen_random_uuid(),
 job_id uuid not null references public.erp_income_jobs(id) on delete restrict,
 received_on date, amount numeric(14,2) not null check(amount > 0 and amount <> 'NaN'::numeric),
 source_date_text text, tax_invoice_text text not null default '', opening boolean not null default false,
 created_at timestamptz not null default now(), created_by uuid references public.erp_users(id),
 deleted_at timestamptz, deleted_by uuid references public.erp_users(id),
 check(opening or received_on is not null)
);
create unique index if not exists income_opening on public.erp_income_payments(job_id) where opening;
create index if not exists income_payments_job on public.erp_income_payments(job_id,received_on);
create or replace function public.erp_income_sheet_date(t text) returns date
language plpgsql immutable set search_path='' as $$
declare m text[]; y int;
begin
 m:=regexp_match(btrim(t),'^([0-9]{4})-([0-9]{2})-([0-9]{2})$');
 if m is not null then return make_date(m[1]::int,m[2]::int,m[3]::int); end if;
 m:=regexp_match(btrim(t),'^([0-9]{1,2})/([0-9]{1,2})/([0-9]{2}|[0-9]{4})$');
 if m is null then return null; end if;
 y:=m[3]::int;
 if length(m[3])=2 then y:=1957+y;
 elsif y between 2400 and 2699 then y:=y-543;
 elsif y not between 1900 and 2199 then return null; end if;
 return make_date(y,m[2]::int,m[1]::int);
exception when datetime_field_overflow then return null;
end $$;
-- Once there is any ledger history (including a cancelled row), never invent another opening.
insert into public.erp_income_payments(job_id,received_on,amount,tax_invoice_text,opening,source_date_text)
select id,public.erp_income_sheet_date(received_date_text),received,tax_invoice_text,true,received_date_text from public.erp_income_jobs j
where received>0 and not exists(select from public.erp_income_payments p where p.job_id=j.id);

-- Keep the 0025 importer working for future imports of untouched source rows.
create or replace function public.erp_income_import_opening() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.source_ref is not null and new.edited_at is null then
   if new.received>0 then
     insert into public.erp_income_payments(job_id,received_on,amount,tax_invoice_text,opening,source_date_text)
     values(new.id,public.erp_income_sheet_date(new.received_date_text),new.received,new.tax_invoice_text,true,new.received_date_text)
     on conflict(job_id) where opening do update set amount=excluded.amount,received_on=excluded.received_on,
       tax_invoice_text=excluded.tax_invoice_text,source_date_text=excluded.source_date_text,deleted_at=null;
   else
     update public.erp_income_payments set deleted_at=now() where job_id=new.id and opening and deleted_at is null;
   end if;
 end if;
 if new.received<>(select coalesce(sum(amount),0) from public.erp_income_payments where job_id=new.id and deleted_at is null)
 then raise exception 'income_balance_mismatch'; end if;
 return null;
end $$;
drop trigger if exists income_import_opening on public.erp_income_jobs;
create trigger income_import_opening after insert or update of received,source_cells on public.erp_income_jobs
for each row execute function public.erp_income_import_opening();
alter table public.erp_income_payments enable row level security;
drop policy if exists income_payment_read on public.erp_income_payments;
create policy income_payment_read on public.erp_income_payments for select to authenticated using ((select public.erp_income_access()));
revoke all on public.erp_income_payments from public,anon,authenticated,service_role;
grant select on public.erp_income_payments to authenticated;
revoke insert(received,received_date_text),update(received,received_date_text) on public.erp_income_jobs from authenticated;

create or replace view public.erp_income_cash with (security_invoker=true) as
select p.id,p.received_on as doc_date,p.amount,p.tax_invoice_text,p.job_id,j.job_no,j.agency,j.item,j.company_id
from public.erp_income_payments p join public.erp_income_jobs j on j.id=p.job_id
where p.deleted_at is null and j.deleted_at is null;
revoke all on public.erp_income_cash from public,anon,authenticated,service_role;
grant select on public.erp_income_cash to authenticated;

-- expected timestamp prevents double submissions and stale edits, even after a lost response.
create or replace function public.erp_income_payment(p_job uuid,p_expected timestamptz,p_amount numeric default null,
 p_date date default null,p_ref text default '',p_void uuid default null,p_status text default null)
returns void language plpgsql security definer set search_path='' as $$
declare j public.erp_income_jobs; latest public.erp_income_payments; paid numeric; actor uuid:=public.erp_my_id();
begin
 if actor is null or not public.erp_income_access() or coalesce(public.erp_my_role()::text,'') not in ('admin','manager','staff')
 then raise exception 'not_allowed'; end if;
 select * into j from public.erp_income_jobs where id=p_job and deleted_at is null for update;
 if not found or j.updated_at is distinct from p_expected then raise exception 'income_stale'; end if;
 if p_void is not null then
   if public.erp_my_role() not in ('admin','manager') then raise exception 'not_allowed'; end if;
   update public.erp_income_payments set deleted_at=clock_timestamp(),deleted_by=actor
    where id=p_void and job_id=p_job and deleted_at is null;
   if not found then raise exception 'income_stale'; end if;
 else
   if p_date is null or p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) then raise exception 'invalid_payment'; end if;
   insert into public.erp_income_payments(job_id,amount,received_on,tax_invoice_text,created_by)
    values(p_job,p_amount,p_date,coalesce(p_ref,''),actor);
 end if;
 select coalesce(sum(amount),0) into paid from public.erp_income_payments where job_id=p_job and deleted_at is null;
 select * into latest from public.erp_income_payments where job_id=p_job and deleted_at is null
 order by received_on desc nulls last,created_at desc,id desc limit 1;
 update public.erp_income_jobs set received=paid,edited_at=clock_timestamp(),edited_by=actor,
 status=coalesce(p_status,case when paid>0 and paid>=total then 'ครบแล้ว' when paid>0 then 'ยังไม่ครบ' else 'ยังไม่ได้รับเงิน' end),
 received_date_text=case when latest.received_on is not null then extract(day from latest.received_on)::text||'/'||
 extract(month from latest.received_on)::text||'/'||right((extract(year from latest.received_on)::int+543)::text,2)
 when latest.opening then coalesce(latest.source_date_text,'') else '' end where id=p_job;
end $$;
revoke all on function public.erp_income_payment(uuid,timestamptz,numeric,date,text,uuid,text),public.erp_income_import_opening()
 from public,anon,authenticated,service_role;
grant execute on function public.erp_income_payment(uuid,timestamptz,numeric,date,text,uuid,text) to authenticated;
commit;
