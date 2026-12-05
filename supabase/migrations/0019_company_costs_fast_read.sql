-- 0019: make the company-cost register fast to read.
-- 0018 checked every row with erp_cost_can_read(category_code), a function call that ran the category
-- lookup (and its own row policies) once per row: 2,000 rows took several seconds.
-- The same rule as a plain sub-select is worked out once per query. The sub-select still runs with the
-- caller's row policies on erp_cost_categories, so a restricted category (salary) stays hidden exactly as before.
begin;
drop policy if exists cost_read on public.erp_cost_entries;
drop policy if exists cost_insert on public.erp_cost_entries;
drop policy if exists cost_update on public.erp_cost_entries;
create policy cost_read on public.erp_cost_entries for select to authenticated
  using (category_code in (select c.code from public.erp_cost_categories c));
create policy cost_insert on public.erp_cost_entries for insert to authenticated
  with check (category_code in (select c.code from public.erp_cost_categories c)
    and (select public.erp_my_role()) in ('admin','manager','staff'));
create policy cost_update on public.erp_cost_entries for update to authenticated
  using (category_code in (select c.code from public.erp_cost_categories c)
    and (select public.erp_my_role()) in ('admin','manager','staff'))
  with check (category_code in (select c.code from public.erp_cost_categories c)
    and (select public.erp_my_role()) in ('admin','manager','staff'));
create index if not exists erp_cost_entries_live_idx on public.erp_cost_entries (id) where deleted_at is null;
notify pgrst, 'reload schema';
commit;
-- Rollback: recreate the three policies with public.erp_cost_can_read(category_code) as in 0018.
