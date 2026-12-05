-- Company operating costs. No changes to cash expenses or executive figures.
begin;

create table public.erp_cost_groups (
  code text primary key, name text not null check (btrim(name)<>''), sort_order integer not null default 100,
  hidden boolean not null default false, updated_at timestamptz not null default now()
);
create table public.erp_cost_categories (
  code text primary key, group_code text not null references public.erp_cost_groups(code),
  name text not null check (btrim(name)<>''), sort_order integer not null default 100,
  hidden boolean not null default false, restricted boolean not null default false,
  updated_at timestamptz not null default now(), check(code <> 'salary' or restricted)
);
create table public.erp_cost_access (
  user_id uuid references public.erp_users(id) on delete cascade,
  category_code text references public.erp_cost_categories(code), allowed boolean not null default true,
  updated_by uuid references public.erp_users(id), updated_at timestamptz not null default now(),
  primary key(user_id, category_code)
);
create table public.erp_cost_entries (
  id uuid primary key default gen_random_uuid(),
  category_code text not null references public.erp_cost_categories(code) check(category_code <> 'donations'),
  year_be integer not null check(year_be between 2400 and 2799),
  month integer not null check(month between 1 and 12), company_code text not null check(btrim(company_code)<>''),
  item text not null check(btrim(item)<>''), supplier text not null default '', amount numeric(16,2) not null,
  note text not null default '', source_key text unique, edited_in_erp boolean not null default false, deleted_at timestamptz,
  created_by uuid references public.erp_users(id), updated_by uuid references public.erp_users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index erp_cost_period on public.erp_cost_entries(year_be,category_code,company_code) where deleted_at is null;
create table public.erp_cost_donations (
  id uuid primary key default gen_random_uuid(), year_be integer not null check(year_be between 2400 and 2799),
  company_code text not null check(btrim(company_code)<>''), estimate numeric(16,2), general numeric(16,2),
  education numeric(16,2), reported_remaining numeric(16,2), note text not null default '',
  source_key text unique, edited_in_erp boolean not null default false, deleted_at timestamptz,
  created_by uuid references public.erp_users(id), updated_by uuid references public.erp_users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index erp_cost_donation_year on public.erp_cost_donations(year_be,company_code) where deleted_at is null;
-- Side table has its own headings and periods: retain its original cells, never add them to spending.
create table public.erp_cost_donation_reference (
  source_key text primary key, source_row integer not null, cells jsonb not null check(jsonb_typeof(cells)='array')
);
insert into public.erp_cost_groups(code,name,sort_order) values
 ('people','บุคลากร',10),('finance','การเงิน บัญชี และภาษี',20),('travel','ขนส่งและเดินทาง',30),
 ('office','สำนักงานและเทคโนโลยี',40),('social','สังคม',50);
insert into public.erp_cost_categories(code,group_code,name,sort_order,restricted) values
 ('salary','people','เงินเดือนและผลตอบแทน',10,true),('training','people','ค่าอบรมและสัมมนา',20,false),
 ('tax','finance','ภาษี',10,false),('accounting','finance','ค่าทำบัญชี',20,false),('petty-cash','finance','เงินสดย่อย',30,false),
 ('transport','travel','ค่าขนส่งสินค้า',10,false),('shipping','travel','ค่าออกของต่างประเทศ',20,false),('flights','travel','ค่าตั๋วเครื่องบิน',30,false),
 ('utilities','office','ค่าน้ำ ไฟ โทรศัพท์ และอินเทอร์เน็ต',10,false),('ai','office','ค่าบริการ AI',20,false),('subscriptions','office','ค่าสมาชิกบริการ',30,false),
 ('donations','social','ยอดบริจาค',10,false);

create function public.erp_cost_menu_access() returns boolean language sql stable security invoker set search_path='' as $$
 select public.erp_lg_finance_access() and exists(select 1 from public.erp_users u where u.id=public.erp_my_id()
  and (u.role='admin' or not ('finance/company-costs'=any(coalesce(u.menu_hidden,'{}'::text[])))))
$$;
revoke all on function public.erp_cost_menu_access() from public,anon;
grant execute on function public.erp_cost_menu_access() to authenticated,service_role;

do $$
declare t text;
begin
 foreach t in array array['erp_cost_groups','erp_cost_categories','erp_cost_access','erp_cost_entries','erp_cost_donations','erp_cost_donation_reference'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
create policy cost_group_read on public.erp_cost_groups for select to authenticated using ((select public.erp_cost_menu_access()));
create policy cost_category_read on public.erp_cost_categories for select to authenticated using (
 (select public.erp_cost_menu_access()) and (not restricted or (select public.erp_my_role())='admin' or exists
  (select 1 from public.erp_cost_access a where a.user_id=(select public.erp_my_id()) and a.category_code=code and a.allowed)));
create policy cost_access_read on public.erp_cost_access for select to authenticated using (
 (select public.erp_cost_menu_access()) and (user_id=(select public.erp_my_id()) or (select public.erp_my_role())='admin'));
grant insert(code,name,sort_order,hidden),update(name,sort_order,hidden) on public.erp_cost_groups to authenticated;
grant insert(code,group_code,name,sort_order,hidden,restricted),update(group_code,name,sort_order,hidden,restricted) on public.erp_cost_categories to authenticated;
grant insert(user_id,category_code,allowed),update(allowed) on public.erp_cost_access to authenticated;

create function public.erp_cost_config_stamp() returns trigger language plpgsql set search_path='' as $$
begin
 new.updated_at := clock_timestamp();
 if tg_table_name = 'erp_cost_access' then new.updated_by := public.erp_my_id(); end if;
 return new;
end $$;
revoke all on function public.erp_cost_config_stamp() from public,anon,authenticated;
do $$
declare t text;
begin
 foreach t in array array['erp_cost_groups','erp_cost_categories','erp_cost_access'] loop
  execute format('create policy cost_admin_insert on public.%I for insert to authenticated with check ((select public.erp_my_role())=''admin'')',t);
  execute format('create policy cost_admin_update on public.%I for update to authenticated using ((select public.erp_my_role())=''admin'') with check ((select public.erp_my_role())=''admin'')',t);
  execute format('create trigger cost_config_stamp before insert or update on public.%I for each row execute function public.erp_cost_config_stamp()',t);
 end loop;
end $$;

-- Category lookup runs with the caller's RLS; no aggregation or direct API can see a hidden salary row.
create function public.erp_cost_can_read(p_category text) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.erp_cost_categories c where c.code=p_category)
$$;
revoke all on function public.erp_cost_can_read(text) from public,anon;
grant execute on function public.erp_cost_can_read(text) to authenticated,service_role;
do $$
declare t text; cols text; predicate text;
begin
 foreach t in array array['erp_cost_entries','erp_cost_donations'] loop
  predicate := case when t='erp_cost_entries' then 'public.erp_cost_can_read(category_code)' else '(select public.erp_cost_can_read(''donations''))' end;
  cols := case when t='erp_cost_entries' then 'category_code,year_be,month,company_code,item,supplier,amount,note,deleted_at'
          else 'year_be,company_code,estimate,general,education,reported_remaining,note,deleted_at' end;
  execute format('grant insert(id,%s),update(%s) on public.%I to authenticated',cols,cols,t);
  execute format('create policy cost_read on public.%I for select to authenticated using (%s)',t,predicate);
  predicate := predicate || ' and (select public.erp_my_role()) in (''admin'',''manager'',''staff'')';
  execute format('create policy cost_insert on public.%I for insert to authenticated with check (%s)',t,predicate);
  execute format('create policy cost_update on public.%I for update to authenticated using (%s) with check (%s)',t,predicate,predicate);
  execute format('create trigger cost_stamp before insert or update on public.%I for each row execute function public.erp_lg_stamp()',t);
 end loop;
end $$;
create policy cost_reference_read on public.erp_cost_donation_reference for select to authenticated using ((select public.erp_cost_can_read('donations')));
notify pgrst,'reload schema';
commit;
-- Rollback after exporting the new data: drop erp_cost_donation_reference, erp_cost_donations,
-- erp_cost_entries, then erp_cost_can_read(text), erp_cost_categories and erp_cost_access together,
-- erp_cost_groups, erp_cost_config_stamp() and erp_cost_menu_access(). No legacy table is modified.
