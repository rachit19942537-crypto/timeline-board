-- 0013: government bidding records ("งานประมูล", menu group โครงการ).
-- One row per job in the old bidding sheet; the ERP becomes the master copy.
-- Imported rows carry source_ref, so tools/import-bids.mjs can be run again without doubling them.
begin;

-- True when the caller's menu list allows this group (erp_users.menu_groups, migration 0009).
-- No list (null) and role admin = every group, the same rule the menu itself uses.
create or replace function public.erp_my_menu_group(p_group text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select u.role = 'admin' or u.menu_groups is null or p_group = any (u.menu_groups)
    from public.erp_users u where u.auth_user_id = (select auth.uid()) and u.active), false)
$$;
revoke all on function public.erp_my_menu_group(text) from public, anon;
grant execute on function public.erp_my_menu_group(text) to authenticated, service_role;

create table if not exists public.erp_bids (
  id uuid primary key default gen_random_uuid(),
  -- the year exactly as it is written in the sheet ('70', '70 / งบกองทุน 69'); the filter groups by this text
  fiscal_year_label text not null default '',
  fiscal_year integer,                     -- first number of the label (70), for sorting
  budget_source text not null default '',  -- the rest of the label ('งบกองทุน 69'), '' = ordinary budget
  dept_code text not null default '',      -- DGR, RID, DEDE … upper case, single spaces
  dept_name text not null default '',      -- full name of the department, optional
  job_title text not null default '',
  product text not null default '',
  quantity numeric(14,2),
  unit_price numeric(16,2),
  total numeric(16,2) not null default 0,  -- as recorded; not always quantity × unit price
  winner text not null default '',
  winner_company_id integer references public.erp_company(id) on delete set null, -- set by trigger when the winner is one of ours
  runner_up text not null default '',
  result text not null default 'not_joined' check (result in ('won', 'lost', 'not_joined')),
  result_manual boolean not null default false, -- true = a person chose the result; the trigger leaves it alone
  bid_date date,
  note text not null default '',
  project_id uuid references public.erp_projects(id) on delete set null,
  quotation_id uuid references public.erp_quotations(id) on delete set null,
  source_ref text unique,                  -- stable key of the imported row; null for rows typed in the ERP
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  updated_by uuid references public.erp_users(id) on delete set null, -- last person who changed it in the ERP; null = untouched import
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,                  -- soft delete (trash)
  constraint erp_bids_has_text check (btrim(dept_code) <> '' or btrim(job_title) <> ''),
  constraint erp_bids_amounts check (total >= 0 and (quantity is null or quantity >= 0) and (unit_price is null or unit_price >= 0))
);

create index if not exists erp_bids_year_idx on public.erp_bids (fiscal_year desc, dept_code) where deleted_at is null;
create index if not exists erp_bids_project_idx on public.erp_bids (project_id) where project_id is not null;
create index if not exists erp_bids_quotation_idx on public.erp_bids (quotation_id) where quotation_id is not null;

-- Which of our companies a name in the sheet means: the company code (SEI, BDS, SH, SWE) or its exact name.
create or replace function public.erp_bid_company(p_name text) returns integer
language sql stable set search_path = '' as $$
  select c.id from public.erp_company c
  where p_name is not null and btrim(p_name) <> '' and upper(regexp_replace(btrim(p_name), '\s+', ' ', 'g')) in (
    upper(c.code), upper(btrim(coalesce(c.short_name, ''))), upper(btrim(coalesce(c.name, ''))), upper(btrim(coalesce(c.name_en, ''))))
  order by c.id limit 1
$$;
revoke all on function public.erp_bid_company(text) from public, anon;
grant execute on function public.erp_bid_company(text) to authenticated, service_role;

-- Tidy the text, link the winner to our company, work out the result for us, stamp the editor.
create or replace function public.erp_bids_fill() returns trigger
language plpgsql set search_path = '' as $$
declare v_me uuid := public.erp_my_id();
begin
  new.fiscal_year_label := regexp_replace(btrim(coalesce(new.fiscal_year_label, '')), '\s+', ' ', 'g');
  new.budget_source := regexp_replace(btrim(coalesce(new.budget_source, '')), '\s+', ' ', 'g');
  new.dept_code := upper(regexp_replace(btrim(coalesce(new.dept_code, '')), '\s+', ' ', 'g'));
  new.dept_name := btrim(coalesce(new.dept_name, ''));
  new.job_title := regexp_replace(btrim(coalesce(new.job_title, '')), '\s+', ' ', 'g');
  new.product := regexp_replace(btrim(coalesce(new.product, '')), '\s+', ' ', 'g');
  new.winner := upper(regexp_replace(btrim(coalesce(new.winner, '')), '\s+', ' ', 'g'));
  new.runner_up := upper(regexp_replace(btrim(coalesce(new.runner_up, '')), '\s+', ' ', 'g'));
  new.note := coalesce(new.note, '');
  new.fiscal_year := nullif(substring(new.fiscal_year_label from '\d+'), '')::integer;
  new.winner_company_id := public.erp_bid_company(new.winner);
  if not coalesce(new.result_manual, false) then
    new.result_manual := false;
    new.result := case
      when new.winner_company_id is not null then 'won'
      when public.erp_bid_company(new.runner_up) is not null then 'lost'
      else 'not_joined' end;
  end if;
  if tg_op = 'INSERT' then
    if v_me is not null then new.created_by := v_me; end if;
  elsif v_me is not null then
    -- a re-import (no ERP user) keeps the name of the last person who edited the row
    new.updated_by := v_me;
  end if;
  return new;
end $$;
revoke all on function public.erp_bids_fill() from public, anon, authenticated;

drop trigger if exists erp_bids_fill on public.erp_bids;
create trigger erp_bids_fill before insert or update on public.erp_bids
  for each row execute function public.erp_bids_fill();
drop trigger if exists erp_bids_updated_at on public.erp_bids;
create trigger erp_bids_updated_at before update on public.erp_bids
  for each row execute function public.set_updated_at();

alter table public.erp_bids enable row level security;
revoke all on table public.erp_bids from public, anon;
grant select, insert, update, delete on table public.erp_bids to authenticated;

-- Read: an active ERP user who has the โครงการ menu group. Write: the roles that edit projects
-- (admin, manager, staff). Hard delete: admin, manager; the screens only move a row to the trash (deleted_at).
drop policy if exists "erp read" on public.erp_bids;
create policy "erp read" on public.erp_bids for select to authenticated
  using ((select public.erp_my_role()) is not null and (select public.erp_my_menu_group('projects')));
drop policy if exists "erp insert" on public.erp_bids;
create policy "erp insert" on public.erp_bids for insert to authenticated
  with check ((select public.erp_my_role()) in ('admin', 'manager', 'staff') and (select public.erp_my_menu_group('projects')));
drop policy if exists "erp update" on public.erp_bids;
create policy "erp update" on public.erp_bids for update to authenticated
  using ((select public.erp_my_role()) in ('admin', 'manager', 'staff') and (select public.erp_my_menu_group('projects')))
  with check ((select public.erp_my_role()) in ('admin', 'manager', 'staff') and (select public.erp_my_menu_group('projects')));
drop policy if exists "erp delete" on public.erp_bids;
create policy "erp delete" on public.erp_bids for delete to authenticated
  using ((select public.erp_my_role()) in ('admin', 'manager') and (select public.erp_my_menu_group('projects')));

-- Rollback: drop table public.erp_bids; drop function public.erp_bids_fill();
--           drop function public.erp_bid_company(text); drop function public.erp_my_menu_group(text);
notify pgrst, 'reload schema';
commit;
