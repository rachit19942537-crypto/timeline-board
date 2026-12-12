-- Confirmed invoices keep their identity even if the history row is later archived.
begin;
alter table public.erp_sales_history add column if not exists source_invoice_id uuid
  references public.erp_invoices(id) on delete restrict;
create unique index if not exists erp_sales_history_source_invoice_key
  on public.erp_sales_history(source_invoice_id) where source_invoice_id is not null;

create table if not exists public.erp_sales_pending_skips (
  invoice_id uuid primary key references public.erp_invoices(id) on delete cascade,
  skipped_at timestamptz not null default now(),
  skipped_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null
);
alter table public.erp_sales_pending_skips enable row level security;
revoke all on public.erp_sales_pending_skips from public, anon, authenticated;
grant select on public.erp_sales_pending_skips to authenticated;
drop policy if exists sales_pending_read on public.erp_sales_pending_skips;
create policy sales_pending_read on public.erp_sales_pending_skips for select to authenticated
  using ((select public.erp_sales_history_access()));

-- Read and write use the same eligible set. Check the register right before disclosing
-- anything. The owner can see archived source links that viewer RLS would hide.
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
  left join public.erp_projects p on p.id=i.project_id
  left join public.erp_sales_pending_skips s on s.invoice_id=i.id
  where (select public.erp_sales_history_access()) and i.status in ('issued','partial','paid')
    and not exists (select from public.erp_sales_history h where h.source_invoice_id=i.id)
$$;

create or replace function public.erp_sales_pending_apply(p_action text, p_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare affected integer;
begin
  if public.erp_sales_history_access() is not true or public.erp_my_role() is distinct from 'admin' then
    raise exception 'forbidden' using errcode='42501';
  end if;
  -- Identical order for bulk and individual actions, including concurrent skip/restore.
  perform i.id from public.erp_invoices i where i.id=any(p_ids) order by i.id for update;
  if p_action='confirm' then
    insert into public.erp_sales_history(source_invoice_id, invoice_no, bill_date, bill_year_be, bill_month,
      bill_day, company_code, dept, job_no, item, amount_before_vat, vat, amount_total, wht, status)
    select q.invoice_id,q.invoice_no,q.bill_date,extract(year from q.bill_date)::int+543,
      extract(month from q.bill_date),extract(day from q.bill_date),q.company_code,q.customer,q.job_no,
      (select string_agg(nullif(btrim(l.description),''), E'\n' order by l.line_no,l.id)
       from public.erp_invoice_items l where l.invoice_id=q.invoice_id),
      q.subtotal,q.vat,q.total,q.wht,
      case q.invoice_status when 'paid' then 'รับเงินแล้ว' when 'partial' then 'ชำระบางส่วน' else 'ยังไม่ได้รับเงิน' end
    from public.erp_sales_pending_list() q where q.invoice_id=any(p_ids) and not q.skipped
    on conflict (source_invoice_id) where source_invoice_id is not null do nothing;
  elsif p_action='skip' then
    insert into public.erp_sales_pending_skips(invoice_id)
      select q.invoice_id from public.erp_sales_pending_list() q where q.invoice_id=any(p_ids) and not q.skipped
      on conflict do nothing;
  elsif p_action='restore' then
    delete from public.erp_sales_pending_skips where invoice_id=any(p_ids);
  else
    raise exception 'unknown action' using errcode='22023';
  end if;
  get diagnostics affected = row_count;
  return affected;
end $$;
revoke all on function public.erp_sales_pending_list(), public.erp_sales_pending_apply(text,uuid[]) from public,anon,authenticated;
grant execute on function public.erp_sales_pending_list(), public.erp_sales_pending_apply(text,uuid[]) to authenticated;
notify pgrst,'reload schema';
commit;
