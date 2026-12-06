-- 0021: the imported purchase history gets its own right and a summary for the page "ภาพรวมประวัติการจัดซื้อ".
--
-- 1. One right. 0020 let a row of erp_purchase_history be read when the menu entry "ใบสั่งซื้อในประเทศ"
--    (quotation-purchase/domestic) was not hidden, while the menu shows the history under its own entry
--    "ประวัติการสั่งซื้อ" (quotation-purchase/history). From now on the row policies, the overview page, the
--    register, the detail page and the chat tool all follow the one key quotation-purchase/history.
--    Nobody gains or loses the history by this migration: an account that could not read it (domestic hidden)
--    gets the new key hidden as well; an administrator can tick "ประวัติการสั่งซื้อ" for it afterwards.
-- 2. erp_po_history_overview(year, buyer): every sum of the overview page in one call, worked out in the database
--    with the caller's row policies (security invoker). The page never downloads the 3,660 lines.
begin;

update public.erp_users
   set menu_hidden = menu_hidden || array['quotation-purchase/history']
 where role <> 'admin'
   and 'quotation-purchase/domestic' = any(menu_hidden)
   and not ('quotation-purchase/history' = any(menu_hidden));

create or replace function public.erp_po_history_access() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists(select 1 from public.erp_users u where u.auth_user_id=(select auth.uid()) and u.active and
    (u.role='admin' or ((u.menu_groups is null or 'purchase'=any(u.menu_groups))
    and not ('quotation-purchase/history'=any(coalesce(u.menu_hidden,'{}'::text[]))))));
$$;

-- p_year = report year (พ.ศ.) or null for every year; p_buyer = buying company or null for every company.
-- "net" is the sum of the recorded net amounts; an order without a net amount is counted in "no_net" and adds
-- nothing to "net", so the page can say how many orders a sum leaves out. A sum over no known amount is null.
--   filters  years and buyers that exist (for the two selects)
--   totals   the selected year and buyer
--   years    one row per report year, selected buyer (the yearly bars and "latest year against the year before")
--   buyers   one row per buyer, selected year
--   months   one row per month of doc_date, only when a year is selected; orders without a date are in totals.no_date
--   vendors, vendors_by_orders   the ten vendors with the highest known net / the most orders
--   items_by_value, items_by_orders   the ten item names with the highest line amounts / in the most orders;
--            a line amount is the amount written on the line (before VAT and discount of the order)
--   item_lines   how many lines the item lists were made from, and how many have no amount
create function public.erp_po_history_overview(p_year integer default null, p_buyer text default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with h as (
    select id, report_year, buyer, nullif(btrim(vendor), '') as vendor, net, doc_date, nullif(btrim(po), '') as po, lines
    from public.erp_purchase_history
  ), sel as (
    select * from h where (p_year is null or report_year = p_year) and (p_buyer is null or buyer = p_buyer)
  ), v as (
    select vendor, count(*) as orders, sum(net) as net, count(*) filter (where net is null) as no_net
    from sel where vendor is not null group by vendor
  ), l as (
    select s.id, nullif(btrim(e.item ->> 0), '') as name,
      case when jsonb_typeof(e.item -> 4) = 'number' then (e.item ->> 4)::numeric end as amount
    from sel s cross join lateral jsonb_array_elements(s.lines) as e(item)
  ), i as (
    select name, count(distinct id) as orders, count(*) as lines, sum(amount) as amount,
      count(*) filter (where amount is null) as no_amount
    from l where name is not null group by name
  )
  select jsonb_build_object(
    'filters', jsonb_build_object(
      'years', coalesce((select jsonb_agg(y order by y desc) from (select distinct report_year as y from h) a), '[]'::jsonb),
      'buyers', coalesce((select jsonb_agg(b order by b) from (select distinct buyer as b from h) a), '[]'::jsonb)),
    'totals', (select jsonb_build_object('orders', count(*), 'net', sum(net),
        'no_net', count(*) filter (where net is null), 'no_date', count(*) filter (where doc_date is null),
        'no_po', count(*) filter (where po is null), 'no_vendor', count(*) filter (where vendor is null),
        'vendors', count(distinct vendor)) from sel),
    'years', coalesce((select jsonb_agg(jsonb_build_object('year', report_year, 'orders', orders, 'net', net, 'no_net', no_net)
        order by report_year)
      from (select report_year, count(*) as orders, sum(net) as net, count(*) filter (where net is null) as no_net
        from h where p_buyer is null or buyer = p_buyer group by report_year) a), '[]'::jsonb),
    'buyers', coalesce((select jsonb_agg(jsonb_build_object('buyer', buyer, 'orders', orders, 'net', net, 'no_net', no_net)
        order by net desc nulls last, orders desc, buyer)
      from (select buyer, count(*) as orders, sum(net) as net, count(*) filter (where net is null) as no_net
        from h where p_year is null or report_year = p_year group by buyer) a), '[]'::jsonb),
    'months', case when p_year is null then null else coalesce((select jsonb_agg(
        jsonb_build_object('month', month, 'orders', orders, 'net', net, 'no_net', no_net) order by month)
      from (select extract(month from doc_date)::integer as month, count(*) as orders, sum(net) as net,
          count(*) filter (where net is null) as no_net
        from sel where doc_date is not null group by 1) a), '[]'::jsonb) end,
    'vendors', coalesce((select jsonb_agg(jsonb_build_object('vendor', vendor, 'orders', orders, 'net', net, 'no_net', no_net)
        order by net desc, vendor)
      from (select * from v where net is not null order by net desc, vendor limit 10) a), '[]'::jsonb),
    'vendors_by_orders', coalesce((select jsonb_agg(
        jsonb_build_object('vendor', vendor, 'orders', orders, 'net', net, 'no_net', no_net) order by orders desc, vendor)
      from (select * from v order by orders desc, vendor limit 10) a), '[]'::jsonb),
    'items_by_value', coalesce((select jsonb_agg(
        jsonb_build_object('name', name, 'orders', orders, 'lines', lines, 'amount', amount, 'no_amount', no_amount)
        order by amount desc, name)
      from (select * from i where amount is not null order by amount desc, name limit 10) a), '[]'::jsonb),
    'items_by_orders', coalesce((select jsonb_agg(
        jsonb_build_object('name', name, 'orders', orders, 'lines', lines, 'amount', amount, 'no_amount', no_amount)
        order by orders desc, name)
      from (select * from i order by orders desc, name limit 10) a), '[]'::jsonb),
    'item_lines', (select jsonb_build_object('lines', count(*), 'no_amount', count(*) filter (where amount is null),
        'no_name', count(*) filter (where name is null), 'names', count(distinct name)) from l));
$$;
revoke all on function public.erp_po_history_overview(integer, text) from public, anon, authenticated;
grant execute on function public.erp_po_history_overview(integer, text) to authenticated;
notify pgrst, 'reload schema';
commit;

-- Rollback:
-- begin; drop function public.erp_po_history_overview(integer, text);
-- create or replace function public.erp_po_history_access() ... with 'quotation-purchase/domestic' as in 0020;
-- (the key quotation-purchase/history added to erp_users.menu_hidden may stay: 0020 ignores it) notify pgrst, 'reload schema'; commit;
