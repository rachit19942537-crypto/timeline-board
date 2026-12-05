-- 0017: a bidding job is a project ("โครงการกับงานประมูลคืออันเดียวกัน").
-- erp_projects becomes the one record of a job and gains the fields of the bidding sheet; every row of erp_bids
-- (migration 0013) gets its project. Guarantees, documents, milestones, invoices, purchase orders, expenses and
-- the station sign already hang on erp_projects, so nothing else moves.
--
-- Safe to run again: columns and constraints are added only when missing, and a bid that already has its
-- project is skipped (erp_projects.bid_id). Nothing is deleted: erp_bids stays as it is (the screens stop
-- reading it; drop it in a later migration once the release is confirmed).
--
-- Rights: the new columns follow the policies erp_projects has had since 0001 (read: any active ERP user;
-- write: admin, manager, staff; delete: admin, manager). erp_bids, its policies and erp_my_menu_group() are
-- not changed.
begin;

-- ------------------------------------------------------------------ 1. the bidding fields on the project
alter table public.erp_projects
  -- the year exactly as it is written ('70', '70 / งบกองทุน 69'); the screens group by this text
  add column if not exists fiscal_year_label text not null default '',
  add column if not exists fiscal_year integer,                      -- first number of the label, for sorting
  add column if not exists budget_source text not null default '',   -- the rest of the label; '' = ordinary budget
  add column if not exists dept_code text not null default '',       -- DGR, RID … upper case, single spaces
  add column if not exists dept_name text not null default '',       -- full name of the department, optional
  add column if not exists product text not null default '',
  add column if not exists quantity numeric(14,2),
  add column if not exists unit_price numeric(16,2),
  -- the outcome of the offer for us: won, lost, not_joined; null = not recorded (an ordinary project in progress)
  add column if not exists bid_result text,
  -- who got the job when it was not us (bid_result lost / not_joined). For a won job the winner is company_id.
  add column if not exists winner text not null default '',
  add column if not exists runner_up text not null default '',
  add column if not exists bid_date date,
  -- stable key of a row imported from the old sheet (tools/import-bids.mjs); null for projects made in the ERP
  add column if not exists source_ref text,
  -- the erp_bids row this project was made from by this migration; null for every other project
  add column if not exists bid_id uuid references public.erp_bids(id) on delete set null,
  -- last ERP user who changed the row; null = nobody since it was imported (a re-import may still correct it)
  add column if not exists updated_by uuid references public.erp_users(id) on delete set null;

-- contract_value holds the total of the job (the sheet's "ราคารวม"); it is not always quantity × unit price.
alter table public.erp_projects
  drop constraint if exists erp_projects_bid_result_check,
  add constraint erp_projects_bid_result_check check (bid_result is null or bid_result in ('won', 'lost', 'not_joined')),
  drop constraint if exists erp_projects_bid_amounts_check,
  add constraint erp_projects_bid_amounts_check check ((quantity is null or quantity >= 0) and (unit_price is null or unit_price >= 0)),
  -- a job we did not get never runs: it is kept as a stopped project, so every sum that leaves out cancelled
  -- projects leaves it out too (the trigger below sets this; the check keeps it true)
  drop constraint if exists erp_projects_not_won_is_stopped,
  add constraint erp_projects_not_won_is_stopped check (bid_result is null or bid_result = 'won' or status = 'cancelled');

create unique index if not exists erp_projects_source_ref_key on public.erp_projects (source_ref);
create unique index if not exists erp_projects_bid_id_key on public.erp_projects (bid_id);
create index if not exists erp_projects_year_dept_idx on public.erp_projects (fiscal_year desc, dept_code);

-- Tidy the text the way erp_bids_fill did (so "Rid " and "RID" stay one department), keep a job we did not
-- get stopped, and stamp the editor.
create or replace function public.erp_projects_bid_fill() returns trigger
language plpgsql set search_path = '' as $$
declare v_me uuid := public.erp_my_id();
begin
  new.fiscal_year_label := regexp_replace(btrim(coalesce(new.fiscal_year_label, '')), '\s+', ' ', 'g');
  new.budget_source := regexp_replace(btrim(coalesce(new.budget_source, '')), '\s+', ' ', 'g');
  new.dept_code := upper(regexp_replace(btrim(coalesce(new.dept_code, '')), '\s+', ' ', 'g'));
  new.dept_name := btrim(coalesce(new.dept_name, ''));
  new.product := regexp_replace(btrim(coalesce(new.product, '')), '\s+', ' ', 'g');
  new.winner := upper(regexp_replace(btrim(coalesce(new.winner, '')), '\s+', ' ', 'g'));
  new.runner_up := upper(regexp_replace(btrim(coalesce(new.runner_up, '')), '\s+', ' ', 'g'));
  new.fiscal_year := nullif(substring(new.fiscal_year_label from '\d+'), '')::integer;
  if new.bid_result = 'won' then
    new.winner := '';              -- we won: the winner is the company of the project
  elsif new.bid_result in ('lost', 'not_joined') then
    new.status := 'cancelled';
  end if;
  if tg_op = 'UPDATE' and v_me is not null then
    -- an import or a migration (no ERP user) keeps the name of the last person who edited the row
    new.updated_by := v_me;
  end if;
  return new;
end $$;
revoke all on function public.erp_projects_bid_fill() from public, anon, authenticated;

drop trigger if exists erp_projects_bid_fill on public.erp_projects;
create trigger erp_projects_bid_fill before insert or update on public.erp_projects
  for each row execute function public.erp_projects_bid_fill();

-- The next project number, PJ-<year>-<nnnn>: the same counter and format as erp_next_doc_no('PJ'), for SQL that
-- runs without an ERP user (this migration, the import file of tools/import-bids.mjs). Not callable from the app.
create or replace function public.erp_issue_project_code() returns text
language plpgsql security definer set search_path = '' as $$
declare y int := extract(year from (now() at time zone 'Asia/Bangkok'))::int; n int; v_code text;
begin
  loop
    insert into public.erp_doc_counters (doc_type, year, last_no) values ('PJ', y, 1)
    on conflict (doc_type, year) do update set last_no = public.erp_doc_counters.last_no + 1
    returning last_no into n;
    v_code := 'PJ-' || y || '-' || lpad(n::text, 4, '0');
    exit when not exists (select 1 from public.erp_projects p where p.code = v_code);
  end loop;
  return v_code;
end $$;
revoke all on function public.erp_issue_project_code() from public, anon, authenticated;
grant execute on function public.erp_issue_project_code() to service_role;

-- ------------------------------------------------------------------ 2. one project for every bidding job
-- company = the company of ours that won (else the one of ours that was runner-up, else company 1);
-- name = the job, else the product; number = the next PJ number; contract value = the bid total as recorded
-- (not multiplied or divided: the sheet does not say whether it includes VAT, the note says so);
-- won → status planning ("won, not started"); lost / not joined → stopped (the trigger above).
do $$
declare
  b public.erp_bids;
  v_project uuid;
  v_company integer;
  v_quote uuid;
  v_made integer := 0;
  v_filled integer := 0;
begin
  for b in
    select * from public.erp_bids x
    where x.deleted_at is null and not exists (select 1 from public.erp_projects p where p.bid_id = x.id)
    order by x.fiscal_year nulls last, x.created_at, x.id
  loop
    v_project := null;
    -- a project was already started from this job (button "สร้างโครงการจากงานนี้"): that project is the record;
    -- only the bidding fields are filled in, its name, status, value and company stay as people left them
    if b.project_id is not null then
      update public.erp_projects p set
        bid_id = b.id, source_ref = b.source_ref,
        fiscal_year_label = b.fiscal_year_label, budget_source = b.budget_source, dept_code = b.dept_code, dept_name = b.dept_name,
        product = b.product, quantity = b.quantity, unit_price = b.unit_price,
        bid_result = case when b.result = 'won' then 'won' else p.bid_result end,
        winner = case when b.result = 'won' then '' else b.winner end, runner_up = b.runner_up, bid_date = b.bid_date
      where p.id = b.project_id and p.bid_id is null
      returning p.id into v_project;
    end if;
    if v_project is not null then
      v_filled := v_filled + 1;
      continue;
    end if;

    v_company := coalesce(b.winner_company_id, public.erp_bid_company(b.runner_up), 1);
    -- the linked quotation is kept only when it can belong to this project (same company, not used by another project)
    select q.id into v_quote from public.erp_quotations q
    where q.id = b.quotation_id and q.company_id = v_company
      and not exists (select 1 from public.erp_projects p where p.quotation_id = q.id);

    insert into public.erp_projects (
      code, name, company_id, status, contract_value, quotation_id, note,
      fiscal_year_label, budget_source, dept_code, dept_name, product, quantity, unit_price,
      bid_result, winner, runner_up, bid_date, source_ref, bid_id, created_by, updated_by, created_at)
    values (
      public.erp_issue_project_code(),
      coalesce(nullif(btrim(b.job_title), ''), nullif(btrim(b.product), ''), 'งาน ' || b.dept_code),
      v_company,
      case when b.result = 'won' then 'planning' else 'cancelled' end,
      b.total, v_quote,
      concat_ws(E'\n', nullif(btrim(b.note), ''),
        case when b.result = 'won' and b.winner_company_id is null and btrim(b.winner) <> '' then 'บริษัทชนะตามที่บันทึกเดิม: ' || b.winner end,
        'ที่มา: งานประมูล' || case when b.source_ref is not null then ' (นำเข้าจากชีตเดิม)' else '' end
          || ' · มูลค่าสัญญาคือ “ราคารวม” ตามที่บันทึกไว้ ยังไม่ทราบว่ารวมภาษีมูลค่าเพิ่มหรือไม่'),
      b.fiscal_year_label, b.budget_source, b.dept_code, b.dept_name, b.product, b.quantity, b.unit_price,
      b.result, b.winner, b.runner_up, b.bid_date, b.source_ref, b.id, b.created_by, b.updated_by, b.created_at)
    returning id into v_project;

    -- the old row remembers which project it became (the old link of the bidding screens keeps working)
    update public.erp_bids set project_id = v_project where id = b.id;
    v_made := v_made + 1;
  end loop;
  raise notice '0017: % project(s) made from bidding jobs, % existing project(s) filled in', v_made, v_filled;
end $$;

-- ------------------------------------------------------------------ 3. per-account menu: งานประมูล → ภาพรวมโครงการ
-- An account that had the entry "งานประมูล" (bids/analysis) hidden gets the page that replaces it hidden too.
-- The old key stays in the list, so the old screens keep the same answer until the new ones are released.
update public.erp_users u
set menu_hidden = array(select distinct k from unnest(u.menu_hidden || array['projects/analysis']) as t(k) order by 1)
where u.menu_hidden is not null and 'bids/analysis' = any (u.menu_hidden) and not ('projects/analysis' = any (u.menu_hidden));

notify pgrst, 'reload schema';
commit;

-- Check after the run (the two lines must agree):
--   select count(*), sum(total) from public.erp_bids where deleted_at is null;
--   select count(*), sum(contract_value) from public.erp_projects where bid_id is not null;
--
-- Rollback (only before people work on the new projects: it deletes the projects this migration made, and that
-- is refused for a project that already has documents, guarantees or files):
--   begin;
--   update public.erp_bids b set project_id = null from public.erp_projects p
--     where p.id = b.project_id and p.bid_id = b.id and p.created_at = b.created_at;
--   delete from public.erp_projects p using public.erp_bids b where p.bid_id = b.id and p.created_at = b.created_at;
--   drop trigger if exists erp_projects_bid_fill on public.erp_projects;
--   drop function if exists public.erp_projects_bid_fill();
--   drop function if exists public.erp_issue_project_code();
--   alter table public.erp_projects
--     drop constraint if exists erp_projects_not_won_is_stopped, drop constraint if exists erp_projects_bid_amounts_check,
--     drop constraint if exists erp_projects_bid_result_check,
--     drop column if exists fiscal_year_label, drop column if exists fiscal_year, drop column if exists budget_source,
--     drop column if exists dept_code, drop column if exists dept_name, drop column if exists product,
--     drop column if exists quantity, drop column if exists unit_price, drop column if exists bid_result,
--     drop column if exists winner, drop column if exists runner_up, drop column if exists bid_date,
--     drop column if exists source_ref, drop column if exists bid_id, drop column if exists updated_by;
--   update public.erp_users set menu_hidden = array_remove(menu_hidden, 'projects/analysis') where 'projects/analysis' = any (menu_hidden);
--   notify pgrst, 'reload schema';
--   commit;
--   (The PJ numbers that were issued are not given back.)
