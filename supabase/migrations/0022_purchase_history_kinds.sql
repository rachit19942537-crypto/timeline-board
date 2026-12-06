-- 0022: the imported purchase history is split into domestic and import (foreign) orders.
--
-- Every row that exists was imported from the old report "ใบสั่งซื้อในประเทศ", so it becomes kind = 'domestic'.
-- Import orders get the three fields they need:
--   currency     ISO code of the order's currency (USD, EUR, JPY …); null = the order is in baht
--   fx_rate      baht for one unit of that currency, as written in the old report; null = not known
--   net_foreign  the net amount in that currency
-- "net" keeps its meaning for every row: the net amount in BAHT. An import order whose report has no rate has
-- net = null and net_foreign filled: it is counted, shown in its own currency, and never added to a baht sum.
-- Amounts of different currencies are never added together; line amounts (lines[..][4]) are in the order's currency.
--
-- The right stays the one key quotation-purchase/history (0021). No new menu key, no change of who reads what.
-- The script can be run again: every step checks what is already there.
-- Release order: 0021 → 0022 → Edge Function erp-chat → the web. A page released before 0022 keeps working:
-- erp_po_history_overview and erp_po_history_filters answer for every kind when the new argument is left out.
-- SQL files made by tools/import-purchase-history.mjs BEFORE this migration use "on conflict (source_ref)" and
-- must be produced again with the new importer.
begin;

alter table public.erp_purchase_history
  add column if not exists kind text not null default 'domestic',
  add column if not exists currency text,
  add column if not exists fx_rate numeric,
  add column if not exists net_foreign numeric;

do $$
declare
  t constant regclass := 'public.erp_purchase_history'::regclass;
  has boolean;
begin
  select exists(select 1 from pg_constraint where conrelid = t and conname = 'erp_po_history_kind_check') into has;
  if not has then
    alter table public.erp_purchase_history add constraint erp_po_history_kind_check check (kind in ('domestic', 'import'));
  end if;
  -- baht is "no currency": a baht order never carries a rate or a foreign amount, and a domestic order is in baht
  select exists(select 1 from pg_constraint where conrelid = t and conname = 'erp_po_history_currency_check') into has;
  if not has then
    alter table public.erp_purchase_history add constraint erp_po_history_currency_check check (
      (currency is null or (currency ~ '^[A-Z]{3}$' and currency <> 'THB'))
      and (fx_rate is null or fx_rate > 0)
      and (currency is not null or (fx_rate is null and net_foreign is null))
      and (kind = 'import' or currency is null));
  end if;
  -- the same source_ref may exist once per kind: a domestic file and an import file can never overwrite each other
  select exists(select 1 from pg_constraint where conrelid = t and conname = 'erp_po_history_kind_ref_key') into has;
  if not has then
    alter table public.erp_purchase_history add constraint erp_po_history_kind_ref_key unique (kind, source_ref);
  end if;
  alter table public.erp_purchase_history drop constraint if exists erp_purchase_history_source_ref_key;
end $$;

create index if not exists erp_po_history_kind_year_idx
  on public.erp_purchase_history (kind, report_year desc, doc_date desc nulls last, id);

-- Years, buyers and currencies that exist for one kind (null = every kind), and how many orders each kind has.
drop function if exists public.erp_po_history_filters();
create or replace function public.erp_po_history_filters(p_kind text default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with h as (select * from public.erp_purchase_history where p_kind is null or kind = p_kind)
  select jsonb_build_object(
    'years', coalesce((select jsonb_agg(y order by y desc) from (select distinct report_year y from h) a), '[]'::jsonb),
    'buyers', coalesce((select jsonb_agg(b order by b) from (select distinct buyer b from h) a), '[]'::jsonb),
    'currencies', coalesce((select jsonb_agg(c order by c) from (select distinct currency c from h where currency is not null) a), '[]'::jsonb),
    'kinds', coalesce((select jsonb_object_agg(kind, n) from (select kind, count(*) n from public.erp_purchase_history group by kind) a), '{}'::jsonb));
$$;

-- The overview of 0021 with a kind. p_kind = 'domestic' | 'import' | null (every kind).
-- Added to the answer of 0021:
--   filters.currencies, filters.kinds   as erp_po_history_filters
--   totals.foreign   orders in a foreign currency
--   totals.no_rate   orders with an amount in a foreign currency but no baht amount (no rate): part of no_net
--   kinds        one row per kind for the selected year and buyer (the two tabs), whatever p_kind is
--   currencies   one row per foreign currency: orders, the sum IN THAT CURRENCY (net_foreign), the baht sum of the
--                orders that have one (net), and how many have no rate. Sums of two currencies are never added.
-- Item values are in baht: a line of a foreign order is its amount × fx_rate; without a rate it has no amount.
drop function if exists public.erp_po_history_overview(integer, text);
create or replace function public.erp_po_history_overview(p_year integer default null, p_buyer text default null, p_kind text default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with a as (
    select id, kind, report_year, buyer, nullif(btrim(vendor), '') as vendor, net, doc_date, nullif(btrim(po), '') as po, lines,
      currency, fx_rate, net_foreign
    from public.erp_purchase_history
  ), h as (
    select * from a where p_kind is null or kind = p_kind
  ), sel as (
    select * from h where (p_year is null or report_year = p_year) and (p_buyer is null or buyer = p_buyer)
  ), v as (
    select vendor, count(*) as orders, sum(net) as net, count(*) filter (where net is null) as no_net
    from sel where vendor is not null group by vendor
  ), l as (
    select s.id, nullif(btrim(e.item ->> 0), '') as name,
      case when jsonb_typeof(e.item -> 4) = 'number'
        then (e.item ->> 4)::numeric * case when s.currency is null then 1 else s.fx_rate end end as amount
    from sel s cross join lateral jsonb_array_elements(s.lines) as e(item)
  ), i as (
    select name, count(distinct id) as orders, count(*) as lines, sum(amount) as amount,
      count(*) filter (where amount is null) as no_amount
    from l where name is not null group by name
  )
  select jsonb_build_object(
    'filters', jsonb_build_object(
      'years', coalesce((select jsonb_agg(y order by y desc) from (select distinct report_year as y from h) x), '[]'::jsonb),
      'buyers', coalesce((select jsonb_agg(b order by b) from (select distinct buyer as b from h) x), '[]'::jsonb),
      'currencies', coalesce((select jsonb_agg(c order by c) from (select distinct currency as c from h where currency is not null) x), '[]'::jsonb),
      'kinds', coalesce((select jsonb_object_agg(kind, n) from (select kind, count(*) as n from a group by kind) x), '{}'::jsonb)),
    'totals', (select jsonb_build_object('orders', count(*), 'net', sum(net),
        'no_net', count(*) filter (where net is null), 'no_date', count(*) filter (where doc_date is null),
        'no_po', count(*) filter (where po is null), 'no_vendor', count(*) filter (where vendor is null),
        'vendors', count(distinct vendor), 'foreign', count(*) filter (where currency is not null),
        'no_rate', count(*) filter (where net is null and net_foreign is not null)) from sel),
    'kinds', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'orders', orders, 'net', net, 'no_net', no_net) order by kind)
      from (select kind, count(*) as orders, sum(net) as net, count(*) filter (where net is null) as no_net
        from a where (p_year is null or report_year = p_year) and (p_buyer is null or buyer = p_buyer) group by kind) x), '[]'::jsonb),
    'currencies', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'orders', orders, 'net_foreign', net_foreign,
          'no_foreign', no_foreign, 'net', net, 'no_net', no_net, 'no_rate', no_rate)
        order by net desc nulls last, orders desc, currency)
      from (select currency, count(*) as orders, sum(net_foreign) as net_foreign,
          count(*) filter (where net_foreign is null) as no_foreign, sum(net) as net,
          count(*) filter (where net is null) as no_net,
          count(*) filter (where net is null and net_foreign is not null) as no_rate
        from sel where currency is not null group by currency) x), '[]'::jsonb),
    'years', coalesce((select jsonb_agg(jsonb_build_object('year', report_year, 'orders', orders, 'net', net, 'no_net', no_net)
        order by report_year)
      from (select report_year, count(*) as orders, sum(net) as net, count(*) filter (where net is null) as no_net
        from h where p_buyer is null or buyer = p_buyer group by report_year) x), '[]'::jsonb),
    'buyers', coalesce((select jsonb_agg(jsonb_build_object('buyer', buyer, 'orders', orders, 'net', net, 'no_net', no_net)
        order by net desc nulls last, orders desc, buyer)
      from (select buyer, count(*) as orders, sum(net) as net, count(*) filter (where net is null) as no_net
        from h where p_year is null or report_year = p_year group by buyer) x), '[]'::jsonb),
    'months', case when p_year is null then null else coalesce((select jsonb_agg(
        jsonb_build_object('month', month, 'orders', orders, 'net', net, 'no_net', no_net) order by month)
      from (select extract(month from doc_date)::integer as month, count(*) as orders, sum(net) as net,
          count(*) filter (where net is null) as no_net
        from sel where doc_date is not null group by 1) x), '[]'::jsonb) end,
    'vendors', coalesce((select jsonb_agg(jsonb_build_object('vendor', vendor, 'orders', orders, 'net', net, 'no_net', no_net)
        order by net desc, vendor)
      from (select * from v where net is not null order by net desc, vendor limit 10) x), '[]'::jsonb),
    'vendors_by_orders', coalesce((select jsonb_agg(
        jsonb_build_object('vendor', vendor, 'orders', orders, 'net', net, 'no_net', no_net) order by orders desc, vendor)
      from (select * from v order by orders desc, vendor limit 10) x), '[]'::jsonb),
    'items_by_value', coalesce((select jsonb_agg(
        jsonb_build_object('name', name, 'orders', orders, 'lines', lines, 'amount', amount, 'no_amount', no_amount)
        order by amount desc, name)
      from (select * from i where amount is not null order by amount desc, name limit 10) x), '[]'::jsonb),
    'items_by_orders', coalesce((select jsonb_agg(
        jsonb_build_object('name', name, 'orders', orders, 'lines', lines, 'amount', amount, 'no_amount', no_amount)
        order by orders desc, name)
      from (select * from i order by orders desc, name limit 10) x), '[]'::jsonb),
    'item_lines', (select jsonb_build_object('lines', count(*), 'no_amount', count(*) filter (where amount is null),
        'no_name', count(*) filter (where name is null), 'names', count(distinct name)) from l));
$$;

revoke all on function public.erp_po_history_filters(text), public.erp_po_history_overview(integer, text, text) from public, anon, authenticated;
grant execute on function public.erp_po_history_filters(text), public.erp_po_history_overview(integer, text, text) to authenticated;
notify pgrst, 'reload schema';
commit;

-- Rollback (only while no import order is stored: export and delete the rows of kind 'import' first, otherwise two
-- rows may share one source_ref):
-- begin;
-- drop function public.erp_po_history_overview(integer, text, text); drop function public.erp_po_history_filters(text);
-- -- then create erp_po_history_filters() as in 0020 and erp_po_history_overview(integer, text) as in 0021, with their grants
-- delete from public.erp_purchase_history where kind = 'import';
-- alter table public.erp_purchase_history add constraint erp_purchase_history_source_ref_key unique (source_ref);
-- alter table public.erp_purchase_history drop constraint erp_po_history_kind_ref_key,
--   drop constraint erp_po_history_currency_check, drop constraint erp_po_history_kind_check;
-- drop index public.erp_po_history_kind_year_idx;
-- alter table public.erp_purchase_history drop column net_foreign, drop column fx_rate, drop column currency, drop column kind;
-- notify pgrst, 'reload schema'; commit;
