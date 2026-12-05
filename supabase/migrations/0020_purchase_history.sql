-- Imported domestic PO reports: separate from numbered operational documents and cash flows.
begin;

create function public.erp_po_history_item_names(items jsonb) returns text
language sql immutable strict parallel safe set search_path = '' as $$
  select coalesce(string_agg(item ->> 0, E'\n' order by n), '')
  from jsonb_array_elements(items) with ordinality as l(item,n);
$$;

create table public.erp_purchase_history (
  id uuid primary key default gen_random_uuid(),
  source_ref text not null unique,
  report_year integer not null check (report_year between 2400 and 2799),
  buyer text not null check (btrim(buyer) <> ''),
  po text, doc_date date, source_date text, vendor text, job text,
  supplier_id uuid references public.erp_suppliers(id) on delete set null,
  subtotal numeric, vat numeric, withheld numeric, discount numeric, net numeric,
  vendor_from_file text, vendor_document text,
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  item_names text generated always as (public.erp_po_history_item_names(lines)) stored,
  note text not null default '',
  edited_at timestamptz,
  edited_by uuid references public.erp_users(id) on delete set null,
  imported_at timestamptz not null default now()
);
create index erp_po_history_year_idx on public.erp_purchase_history(report_year desc, doc_date desc nulls last,id);
create index erp_po_history_buyer_idx on public.erp_purchase_history(buyer,report_year);
alter table public.erp_purchase_history enable row level security;

create function public.erp_po_history_access() returns boolean language sql stable security invoker set search_path = '' as $$
  select exists(select 1 from public.erp_users u where u.auth_user_id=(select auth.uid()) and u.active and
    (u.role='admin' or ((u.menu_groups is null or 'purchase'=any(u.menu_groups))
    and not ('quotation-purchase/domestic'=any(coalesce(u.menu_hidden,'{}'::text[]))))));
$$;

create policy history_read on public.erp_purchase_history for select to authenticated
  using ((select public.erp_po_history_access()));
create policy history_edit on public.erp_purchase_history for update to authenticated
  using ((select public.erp_po_history_access()) and (select public.erp_my_role()) in ('staff','manager','admin'))
  with check ((select public.erp_po_history_access()) and (select public.erp_my_role()) in ('staff','manager','admin'));

create function public.erp_po_history_mark_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user='authenticated' then
    new.edited_at := clock_timestamp();
    new.edited_by := public.erp_my_id();
  end if;
  return new;
end $$;
create trigger mark_history_edit before update of job,note on public.erp_purchase_history
  for each row execute function public.erp_po_history_mark_edit();

create function public.erp_po_history_filters() returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'years',coalesce((select jsonb_agg(y order by y desc) from (select distinct report_year y from public.erp_purchase_history) a),'[]'),
    'buyers',coalesce((select jsonb_agg(b order by b) from (select distinct buyer b from public.erp_purchase_history) a),'[]'));
$$;
revoke all on public.erp_purchase_history from public,anon,authenticated;
grant select, update(job,note) on public.erp_purchase_history to authenticated;
revoke all on function public.erp_po_history_access(),public.erp_po_history_filters(),public.erp_po_history_item_names(jsonb),public.erp_po_history_mark_edit() from public,anon,authenticated;
grant execute on function public.erp_po_history_access(),public.erp_po_history_filters(),public.erp_po_history_item_names(jsonb) to authenticated;
commit;

-- Rollback after exporting any archived records and ERP notes:
-- begin; drop function public.erp_po_history_filters(); drop table public.erp_purchase_history;
-- drop function public.erp_po_history_mark_edit(),public.erp_po_history_access(),public.erp_po_history_item_names(jsonb); commit;
