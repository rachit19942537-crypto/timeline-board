-- 0024: "แตกราคา" (price breakdown) moves from its own site (Google Sheets + Apps Script) into the ERP.
--
-- Tables (one per sheet of the old workbook; the old ids stay the keys, so links and row orders survive):
--   erp_price_contracts  one job: header, budget and sale amounts            (sheet Contracts, id C0001…)
--   erp_price_items      the price breakdown lines of a job                  (sheet Items, id IT00001…)
--   erp_price_serials    the serial / well list of a job                     (sheet Serials, id SN00001…)
--   erp_price_catalog    the items that are sold, with one picture each      (sheet Catalog, code I001…)
--   erp_price_lists      choice lists and the saved row order per product    (sheet Lists, key type + value)
--   erp_price_log        who changed what: the old sheet "Log" (read-only history) plus the changes made in the ERP
-- The sheet "Users" (PIN login of the old site) is not moved: the page uses the ERP sign-in, roles and menu rights.
--
-- One right: the menu entry price/breakdown ("แตกราคา", menu group quotation). Reading needs that entry not to be
-- hidden for the account; writing needs it and the role staff, manager or admin. A viewer reads and prints only.
-- Nobody gains or loses another right by this migration.
--
-- Pictures: private Storage bucket erp-price-images, object name catalog/<code>.<ext>; the column
-- erp_price_catalog.image holds that object name (never a Google Drive id). After copying the old pictures into the
-- bucket, run  select public.erp_price_link_images();  once: it fills the column from the objects that exist.
--
-- Jobs and catalog items are soft-deleted (deleted_at), as the ERP documents are. Lines and serials are replaced as a
-- whole when a job is saved, exactly as the old site did.
-- The script can be run again: every step checks what is already there.
begin;

/* ------------------------------------------------------------------ rights */
create or replace function public.erp_price_access() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists(select 1 from public.erp_users u where u.auth_user_id = (select auth.uid()) and u.active and
    (u.role = 'admin' or ((u.menu_groups is null or 'quotation' = any(u.menu_groups))
    and not ('price/breakdown' = any(coalesce(u.menu_hidden, '{}'::text[]))))));
$$;

create or replace function public.erp_price_write() returns boolean
language sql stable security invoker set search_path = '' as $$
  select (select public.erp_price_access()) and coalesce((select public.erp_my_role()), '') in ('staff', 'manager', 'admin');
$$;

/* ------------------------------------------------------------------ tables */
create table if not exists public.erp_price_contracts (
  id text primary key check (id ~ '^C[0-9]{4,}$'),
  brand text not null default '',
  product text not null default '',
  fiscal_year text not null default '',          -- พ.ศ. as text; may be blank
  company text not null default '',
  agency text not null default '',
  contract_no text not null default '',
  contract_ref text not null default '',
  description text not null default '',
  cable_length text not null default '',
  qty numeric,
  budget_unit numeric,
  budget_total numeric,
  sale_unit numeric,
  sale_total numeric,
  status text not null default '',
  note text not null default '',
  contract_date text not null default '',        -- free Thai text such as "26 เม.ย. 65"
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default '',           -- the name the old site showed
  updated_by_id uuid references public.erp_users(id) on delete set null,
  deleted_at timestamptz,
  deleted_by uuid references public.erp_users(id) on delete set null
);

create table if not exists public.erp_price_items (
  id text primary key check (id ~ '^IT[0-9]{5,}$'),
  contract_id text not null references public.erp_price_contracts(id) on delete cascade,
  seq integer not null default 0,
  item_group text not null default '',           -- column "group" of the sheet
  catalog_code text not null default '',
  name text not null default '',
  spec text not null default '',
  unit text not null default '',
  qty numeric,
  cost_unit numeric,
  price_unit numeric,
  price_total numeric,
  note text not null default ''
);
create index if not exists erp_price_items_contract_idx on public.erp_price_items(contract_id, seq);
create index if not exists erp_price_items_catalog_idx on public.erp_price_items(catalog_code);

-- every field of the well list is free text in the sheet (depths with units, mixed coordinate systems)
create table if not exists public.erp_price_serials (
  id text primary key check (id ~ '^SN[0-9]{5,}$'),
  contract_id text not null references public.erp_price_contracts(id) on delete cascade,
  seq integer not null default 0,
  model text not null default '', serial_logger text not null default '', serial_sensor text not null default '',
  station_no text not null default '', well_no text not null default '', zone text not null default '',
  east text not null default '', north text not null default '', lat text not null default '', lng text not null default '',
  location text not null default '', subdistrict text not null default '', district text not null default '',
  province text not null default '', drill_date text not null default '', drill_depth text not null default '',
  dev_depth text not null default '', screen_len text not null default '', well_size text not null default '',
  pipe_type text not null default '', wl_after text not null default '', wl_now text not null default '',
  note text not null default ''
);
create index if not exists erp_price_serials_contract_idx on public.erp_price_serials(contract_id, seq);

create table if not exists public.erp_price_catalog (
  code text primary key check (btrim(code) <> ''),
  sku text not null default '',
  name text not null default '',
  brand text not null default '',
  unit text not null default '',
  category text not null default '',
  default_price numeric,
  active boolean not null default true,
  note text not null default '',
  image text not null default '',                -- object name in the bucket erp-price-images, '' = no picture
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.erp_price_lists (
  type text not null check (btrim(type) <> ''),
  value text not null,
  label text not null default '',                -- for type roworder: the JSON list of row keys of that product
  list_group text not null default '',           -- column "group" of the sheet (the brand of a product)
  sort numeric not null default 0,
  primary key (type, value)
);

create table if not exists public.erp_price_log (
  id bigint generated always as identity primary key,
  ts timestamptz not null default now(),
  user_name text not null default '',
  action text not null default '',
  table_name text not null default '',
  ref text not null default '',
  detail text not null default '',
  sheet_row integer unique                       -- row number in the old sheet "Log"; null = written by the ERP
);
create index if not exists erp_price_log_ts_idx on public.erp_price_log(ts desc);

/* ------------------------------------------------------------------ who and when (set by the database) */
create or replace function public.erp_price_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' then
    new.updated_at := clock_timestamp();
    if tg_table_name = 'erp_price_contracts' then
      new.updated_by_id := public.erp_my_id();
      new.updated_by := coalesce((select u.name from public.erp_users u where u.id = new.updated_by_id), '');
      if tg_op = 'INSERT' then new.created_at := new.updated_at; else new.created_at := old.created_at; end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists erp_price_contracts_touch on public.erp_price_contracts;
create trigger erp_price_contracts_touch before insert or update on public.erp_price_contracts
  for each row execute function public.erp_price_touch();
drop trigger if exists erp_price_catalog_touch on public.erp_price_catalog;
create trigger erp_price_catalog_touch before insert or update on public.erp_price_catalog
  for each row execute function public.erp_price_touch();

/* ------------------------------------------------------------------ row policies and grants */
alter table public.erp_price_contracts enable row level security;
alter table public.erp_price_items enable row level security;
alter table public.erp_price_serials enable row level security;
alter table public.erp_price_catalog enable row level security;
alter table public.erp_price_lists enable row level security;
alter table public.erp_price_log enable row level security;

do $$
declare t text;
begin
  foreach t in array array['erp_price_contracts', 'erp_price_items', 'erp_price_serials', 'erp_price_catalog', 'erp_price_lists'] loop
    execute format('drop policy if exists price_read on public.%I', t);
    execute format('drop policy if exists price_add on public.%I', t);
    execute format('drop policy if exists price_edit on public.%I', t);
    execute format('drop policy if exists price_remove on public.%I', t);
    execute format('create policy price_read on public.%I for select to authenticated using ((select public.erp_price_access()))', t);
    execute format('create policy price_add on public.%I for insert to authenticated with check ((select public.erp_price_write()))', t);
    execute format('create policy price_edit on public.%I for update to authenticated using ((select public.erp_price_write())) with check ((select public.erp_price_write()))', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
  -- rows that are replaced or removed for good: lines and serials of a job, list entries. Jobs and catalog items are
  -- soft-deleted, so no delete policy and no delete grant for them.
  foreach t in array array['erp_price_items', 'erp_price_serials', 'erp_price_lists'] loop
    execute format('create policy price_remove on public.%I for delete to authenticated using ((select public.erp_price_write()))', t);
  end loop;
end $$;

drop policy if exists price_log_read on public.erp_price_log;
drop policy if exists price_log_add on public.erp_price_log;
create policy price_log_read on public.erp_price_log for select to authenticated using ((select public.erp_price_access()));
create policy price_log_add on public.erp_price_log for insert to authenticated with check ((select public.erp_price_write()) and sheet_row is null);
revoke all on public.erp_price_log from public, anon, authenticated;
grant select, insert (user_name, action, table_name, ref, detail) on public.erp_price_log to authenticated;

-- created_at, updated_at, updated_by, updated_by_id are written by the trigger, never by the page
grant select on public.erp_price_contracts, public.erp_price_serials,
  public.erp_price_catalog, public.erp_price_lists to authenticated;
-- the cost of a line is for accounts that may edit: the table gives every column except cost_unit, and the lines
-- with their cost come from erp_price_lines() only
grant select (id, contract_id, seq, item_group, catalog_code, name, spec, unit, qty, price_unit, price_total, note)
  on public.erp_price_items to authenticated;
grant insert (id, brand, product, fiscal_year, company, agency, contract_no, contract_ref, description, cable_length,
    qty, budget_unit, budget_total, sale_unit, sale_total, status, note, contract_date),
  update (brand, product, fiscal_year, company, agency, contract_no, contract_ref, description, cable_length,
    qty, budget_unit, budget_total, sale_unit, sale_total, status, note, contract_date, deleted_at, deleted_by)
  on public.erp_price_contracts to authenticated;
grant insert, update (contract_id, seq, item_group, catalog_code, name, spec, unit, qty, cost_unit, price_unit, price_total, note),
  delete on public.erp_price_items to authenticated;
grant insert, update (contract_id, seq, model, serial_logger, serial_sensor, station_no, well_no, zone, east, north, lat, lng,
    location, subdistrict, district, province, drill_date, drill_depth, dev_depth, screen_len, well_size, pipe_type,
    wl_after, wl_now, note),
  delete on public.erp_price_serials to authenticated;
grant insert (code, sku, name, brand, unit, category, default_price, active, note, image),
  update (sku, name, brand, unit, category, default_price, active, note, image, deleted_at)
  on public.erp_price_catalog to authenticated;
grant insert, update, delete on public.erp_price_lists to authenticated;

/* ------------------------------------------------------------------ helpers */
-- a number from a JSON value: 1200, "1,200.50" → number; "", null, text that is not a number → null
create or replace function public.erp_price_num(v jsonb) returns numeric
language sql immutable parallel safe set search_path = '' as $$
  select case
    when v is null or jsonb_typeof(v) = 'null' then null
    when jsonb_typeof(v) = 'number' then (v #>> '{}')::numeric
    when replace(btrim(v #>> '{}'), ',', '') ~ '^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)$' then replace(btrim(v #>> '{}'), ',', '')::numeric
  end;
$$;

-- the next id of a table: prefix + (highest number in use + 1), at least p_width digits. Call it under the id lock.
create or replace function public.erp_price_next_no(p_table text, p_column text) returns bigint
language plpgsql security invoker set search_path = '' as $$
declare n bigint;
begin
  execute format('select coalesce(max(nullif(regexp_replace(%I, ''\D'', '''', ''g''), '''')::bigint), 0) from public.%I', p_column, p_table) into n;
  return n + 1;
end $$;

create or replace function public.erp_price_note(p_action text, p_table text, p_ref text, p_detail text) returns void
language sql security invoker set search_path = '' as $$
  insert into public.erp_price_log(user_name, action, table_name, ref, detail)
  values (coalesce((select u.name from public.erp_users u where u.id = (select public.erp_my_id())), ''), p_action, p_table, p_ref, left(p_detail, 500));
$$;

/* ------------------------------------------------------------------ the lines of the jobs */
-- The only way to read cost_unit. p_contract_id null = the lines of every job that is not deleted.
-- Runs with the owner's rights (the column is closed to signed-in users), so it checks the caller itself:
-- no right on the menu entry = no rows; a view-only account gets the lines without cost_unit.
create or replace function public.erp_price_lines(p_contract_id text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(case when w.ok then to_jsonb(i) else to_jsonb(i) - 'cost_unit' end order by i.contract_id, i.seq, i.id), '[]'::jsonb)
  from public.erp_price_items i
  join public.erp_price_contracts c on c.id = i.contract_id
  cross join (select public.erp_price_write() as ok) w
  where (select public.erp_price_access())
    and case when p_contract_id is null then c.deleted_at is null else i.contract_id = p_contract_id end;
$$;

/* ------------------------------------------------------------------ everything the page shows, in one call */
create or replace function public.erp_price_bootstrap() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'contracts', coalesce((select jsonb_agg(to_jsonb(c) - 'deleted_at' - 'deleted_by' - 'updated_by_id' order by c.id)
      from public.erp_price_contracts c where c.deleted_at is null), '[]'::jsonb),
    'items', public.erp_price_lines(null),
    'serials', coalesce((select jsonb_agg(to_jsonb(s) order by s.contract_id, s.seq, s.id)
      from public.erp_price_serials s join public.erp_price_contracts c on c.id = s.contract_id and c.deleted_at is null), '[]'::jsonb),
    'catalog', coalesce((select jsonb_agg(to_jsonb(k) - 'deleted_at' - 'updated_at' order by k.code)
      from public.erp_price_catalog k where k.deleted_at is null), '[]'::jsonb),
    'lists', coalesce((select jsonb_agg(to_jsonb(l) order by l.type, l.sort, l.value) from public.erp_price_lists l), '[]'::jsonb),
    'write', (select public.erp_price_write()));
$$;

/* ------------------------------------------------------------------ save a job with all its lines (one transaction) */
-- p_contract: the fields of the job; only the keys that are present are written. id missing or '' = a new job.
-- p_items: every line of the job in order, or null to leave the lines as they are. Lines get new ids and seq 1…n.
-- p_expected: the updated_at the page last saw for this job. When the job was saved by somebody else since then,
--   nothing is written and the call fails with 'changed_elsewhere' (null = no check).
drop function if exists public.erp_price_save_contract(jsonb, jsonb);
create or replace function public.erp_price_save_contract(p_contract jsonb, p_items jsonb default null,
  p_expected timestamptz default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_id text := nullif(btrim(coalesce(p_contract ->> 'id', '')), '');
  j jsonb := coalesce(p_contract, '{}'::jsonb);
  r public.erp_price_contracts;
  v_new boolean := false;
  v_base bigint;
  v_items jsonb;
  k text;
begin
  if not (select public.erp_price_write()) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_items is not null and jsonb_typeof(p_items) <> 'array' then raise exception 'items must be a list'; end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));

  if v_id is null then
    v_id := 'C' || lpad(public.erp_price_next_no('erp_price_contracts', 'id')::text, 4, '0');
    insert into public.erp_price_contracts(id) values (v_id);
    v_new := true;
  elsif not exists(select 1 from public.erp_price_contracts c where c.id = v_id) then
    insert into public.erp_price_contracts(id) values (v_id);   -- a job the page numbered itself (restored draft)
    v_new := true;
  end if;
  select * into r from public.erp_price_contracts c where c.id = v_id for update;
  if r.deleted_at is not null then raise exception 'deleted' using errcode = 'P0001', hint = 'the job was deleted'; end if;
  -- (a second save of the same person, for example from another tab, is let through)
  if not v_new and p_expected is not null and r.updated_at <> p_expected
     and r.updated_by_id is distinct from (select public.erp_my_id()) then
    raise exception 'changed_elsewhere' using errcode = 'P0001', hint = 'saved by ' || r.updated_by;
  end if;

  -- text fields: a key that is present is written as text ('' for null); numbers go through erp_price_num
  foreach k in array array['brand', 'product', 'fiscal_year', 'company', 'agency', 'contract_no', 'contract_ref',
      'description', 'cable_length', 'status', 'note', 'contract_date'] loop
    if j ? k then j := jsonb_set(j, array[k], to_jsonb(coalesce(j ->> k, ''))); end if;
  end loop;
  update public.erp_price_contracts c set
    brand = case when j ? 'brand' then j ->> 'brand' else c.brand end,
    product = case when j ? 'product' then j ->> 'product' else c.product end,
    fiscal_year = case when j ? 'fiscal_year' then j ->> 'fiscal_year' else c.fiscal_year end,
    company = case when j ? 'company' then j ->> 'company' else c.company end,
    agency = case when j ? 'agency' then j ->> 'agency' else c.agency end,
    contract_no = case when j ? 'contract_no' then j ->> 'contract_no' else c.contract_no end,
    contract_ref = case when j ? 'contract_ref' then j ->> 'contract_ref' else c.contract_ref end,
    description = case when j ? 'description' then j ->> 'description' else c.description end,
    cable_length = case when j ? 'cable_length' then j ->> 'cable_length' else c.cable_length end,
    status = case when j ? 'status' then j ->> 'status' else c.status end,
    note = case when j ? 'note' then j ->> 'note' else c.note end,
    contract_date = case when j ? 'contract_date' then j ->> 'contract_date' else c.contract_date end,
    qty = case when j ? 'qty' then public.erp_price_num(j -> 'qty') else c.qty end,
    budget_unit = case when j ? 'budget_unit' then public.erp_price_num(j -> 'budget_unit') else c.budget_unit end,
    budget_total = case when j ? 'budget_total' then public.erp_price_num(j -> 'budget_total') else c.budget_total end,
    sale_unit = case when j ? 'sale_unit' then public.erp_price_num(j -> 'sale_unit') else c.sale_unit end,
    sale_total = case when j ? 'sale_total' then public.erp_price_num(j -> 'sale_total') else c.sale_total end
  where c.id = v_id
  returning * into r;

  if p_items is not null then
    delete from public.erp_price_items i where i.contract_id = v_id;
    v_base := public.erp_price_next_no('erp_price_items', 'id') - 1;
    insert into public.erp_price_items(id, contract_id, seq, item_group, catalog_code, name, spec, unit, qty, cost_unit, price_unit, price_total, note)
    select 'IT' || lpad((v_base + e.n)::text, 5, '0'), v_id, e.n::integer,
      coalesce(e.item ->> 'group', e.item ->> 'item_group', ''), coalesce(e.item ->> 'catalog_code', ''),
      coalesce(e.item ->> 'name', ''), coalesce(e.item ->> 'spec', ''), coalesce(e.item ->> 'unit', ''),
      public.erp_price_num(e.item -> 'qty'), public.erp_price_num(e.item -> 'cost_unit'),
      public.erp_price_num(e.item -> 'price_unit'), public.erp_price_num(e.item -> 'price_total'), coalesce(e.item ->> 'note', '')
    from jsonb_array_elements(p_items) with ordinality as e(item, n);
  end if;
  v_items := public.erp_price_lines(v_id);

  perform public.erp_price_note(case when v_new then 'create' else 'save' end, 'Contracts', v_id,
    coalesce(nullif(r.contract_no, ''), r.agency) || ' · ' || jsonb_array_length(v_items) || ' รายการ');
  return jsonb_build_object('contract', to_jsonb(r) - 'deleted_at' - 'deleted_by' - 'updated_by_id', 'items', v_items);
end $$;

-- soft delete: the job, its lines and its serials stay in the database and leave every page
create or replace function public.erp_price_delete_contract(p_id text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not (select public.erp_price_write()) then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.erp_price_contracts c set deleted_at = clock_timestamp(), deleted_by = public.erp_my_id()
    where c.id = p_id and c.deleted_at is null;
  if found then perform public.erp_price_note('delete', 'Contracts', p_id, ''); end if;
end $$;

-- the serial / well list of a job: replaced as a whole, new ids and seq 1…n
create or replace function public.erp_price_save_serials(p_contract_id text, p_rows jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_base bigint; v_rows jsonb;
begin
  if not (select public.erp_price_write()) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'rows must be a list'; end if;
  if not exists(select 1 from public.erp_price_contracts c where c.id = p_contract_id and c.deleted_at is null) then
    raise exception 'deleted' using errcode = 'P0001', hint = 'the job was deleted';
  end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  delete from public.erp_price_serials s where s.contract_id = p_contract_id;
  v_base := public.erp_price_next_no('erp_price_serials', 'id') - 1;
  insert into public.erp_price_serials(id, contract_id, seq, model, serial_logger, serial_sensor, station_no, well_no, zone,
    east, north, lat, lng, location, subdistrict, district, province, drill_date, drill_depth, dev_depth, screen_len,
    well_size, pipe_type, wl_after, wl_now, note)
  select 'SN' || lpad((v_base + e.n)::text, 5, '0'), p_contract_id, e.n::integer,
    coalesce(e.r ->> 'model', ''), coalesce(e.r ->> 'serial_logger', ''), coalesce(e.r ->> 'serial_sensor', ''),
    coalesce(e.r ->> 'station_no', ''), coalesce(e.r ->> 'well_no', ''), coalesce(e.r ->> 'zone', ''),
    coalesce(e.r ->> 'east', ''), coalesce(e.r ->> 'north', ''), coalesce(e.r ->> 'lat', ''), coalesce(e.r ->> 'lng', ''),
    coalesce(e.r ->> 'location', ''), coalesce(e.r ->> 'subdistrict', ''), coalesce(e.r ->> 'district', ''),
    coalesce(e.r ->> 'province', ''), coalesce(e.r ->> 'drill_date', ''), coalesce(e.r ->> 'drill_depth', ''),
    coalesce(e.r ->> 'dev_depth', ''), coalesce(e.r ->> 'screen_len', ''), coalesce(e.r ->> 'well_size', ''),
    coalesce(e.r ->> 'pipe_type', ''), coalesce(e.r ->> 'wl_after', ''), coalesce(e.r ->> 'wl_now', ''), coalesce(e.r ->> 'note', '')
  from jsonb_array_elements(p_rows) with ordinality as e(r, n);
  select coalesce(jsonb_agg(to_jsonb(s) order by s.seq, s.id), '[]'::jsonb) into v_rows
    from public.erp_price_serials s where s.contract_id = p_contract_id;
  perform public.erp_price_note('save', 'Serials', p_contract_id, jsonb_array_length(v_rows) || ' เครื่อง');
  return v_rows;
end $$;

-- catalog items: a row without a code gets the next code (I001…); only the keys that are present are written
create or replace function public.erp_price_save_catalog(p_rows jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare e jsonb; v_code text; v_out jsonb := '[]'::jsonb; r public.erp_price_catalog;
begin
  if not (select public.erp_price_write()) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'rows must be a list'; end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  for e in select * from jsonb_array_elements(p_rows) loop
    v_code := nullif(btrim(coalesce(e ->> 'code', '')), '');
    if v_code is null then
      v_code := 'I' || lpad(public.erp_price_next_no('erp_price_catalog', 'code')::text, 3, '0');
      while exists(select 1 from public.erp_price_catalog k where k.code = v_code) loop
        v_code := 'I' || lpad((regexp_replace(v_code, '\D', '', 'g')::bigint + 1)::text, 3, '0');
      end loop;
    end if;
    if not exists(select 1 from public.erp_price_catalog k where k.code = v_code) then
      insert into public.erp_price_catalog(code) values (v_code);
    end if;
    update public.erp_price_catalog k set
      sku = case when e ? 'sku' then coalesce(e ->> 'sku', '') else k.sku end,
      name = case when e ? 'name' then coalesce(e ->> 'name', '') else k.name end,
      brand = case when e ? 'brand' then coalesce(e ->> 'brand', '') else k.brand end,
      unit = case when e ? 'unit' then coalesce(e ->> 'unit', '') else k.unit end,
      category = case when e ? 'category' then coalesce(e ->> 'category', '') else k.category end,
      default_price = case when e ? 'default_price' then public.erp_price_num(e -> 'default_price') else k.default_price end,
      active = case when e ? 'active' then upper(coalesce(e ->> 'active', 'Y')) not in ('N', 'FALSE', '0') else k.active end,
      note = case when e ? 'note' then coalesce(e ->> 'note', '') else k.note end,
      image = case when e ? 'image' then coalesce(e ->> 'image', '') else k.image end,
      deleted_at = null
    where k.code = v_code
    returning * into r;
    v_out := v_out || jsonb_build_array(to_jsonb(r) - 'deleted_at' - 'updated_at');
  end loop;
  return v_out;
end $$;

create or replace function public.erp_price_delete_catalog(p_code text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not (select public.erp_price_write()) then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.erp_price_catalog k set deleted_at = clock_timestamp() where k.code = p_code and k.deleted_at is null;
  if found then perform public.erp_price_note('delete', 'Catalog', p_code, ''); end if;
end $$;

/* ------------------------------------------------------------------ pictures */
insert into storage.buckets(id, name, public) values ('erp-price-images', 'erp-price-images', false)
on conflict (id) do update set public = false where storage.buckets.public;

drop policy if exists erp_price_image_read on storage.objects;
drop policy if exists erp_price_image_add on storage.objects;
drop policy if exists erp_price_image_edit on storage.objects;
drop policy if exists erp_price_image_delete on storage.objects;
create policy erp_price_image_read on storage.objects for select to authenticated
  using (bucket_id = 'erp-price-images' and (select public.erp_price_access()));
create policy erp_price_image_add on storage.objects for insert to authenticated
  with check (bucket_id = 'erp-price-images' and name ~ '^catalog/[A-Za-z0-9_-]+\.[a-z0-9]{2,5}$' and (select public.erp_price_write()));
create policy erp_price_image_edit on storage.objects for update to authenticated
  using (bucket_id = 'erp-price-images' and (select public.erp_price_write()))
  with check (bucket_id = 'erp-price-images' and name ~ '^catalog/[A-Za-z0-9_-]+\.[a-z0-9]{2,5}$' and (select public.erp_price_write()));
create policy erp_price_image_delete on storage.objects for delete to authenticated
  using (bucket_id = 'erp-price-images' and (select public.erp_price_write()));

-- For the person who copies the old pictures into the bucket (SQL editor / service role only): point every catalog item
-- at the object catalog/<code>.<ext> that exists. Returns how many items now have a picture. Safe to run again.
create or replace function public.erp_price_link_images() returns integer
language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  update public.erp_price_catalog k set image = o.name
    from (select distinct on (split_part(substr(name, 9), '.', 1)) name, split_part(substr(name, 9), '.', 1) as code
          from storage.objects where bucket_id = 'erp-price-images' and name ~ '^catalog/[^/]+\.[A-Za-z0-9]+$'
          order by split_part(substr(name, 9), '.', 1), updated_at desc nulls last) o
   where o.code = k.code and k.image is distinct from o.name;
  select count(*) into n from public.erp_price_catalog k where k.image <> '';
  return n;
end $$;

revoke all on function public.erp_price_access(), public.erp_price_write(), public.erp_price_touch(),
  public.erp_price_num(jsonb), public.erp_price_next_no(text, text), public.erp_price_note(text, text, text, text),
  public.erp_price_lines(text), public.erp_price_bootstrap(), public.erp_price_save_contract(jsonb, jsonb, timestamptz),
  public.erp_price_delete_contract(text),
  public.erp_price_save_serials(text, jsonb), public.erp_price_save_catalog(jsonb), public.erp_price_delete_catalog(text),
  public.erp_price_link_images() from public, anon, authenticated;
grant execute on function public.erp_price_access(), public.erp_price_write(), public.erp_price_num(jsonb),
  public.erp_price_next_no(text, text), public.erp_price_note(text, text, text, text),
  public.erp_price_lines(text), public.erp_price_bootstrap(), public.erp_price_save_contract(jsonb, jsonb, timestamptz),
  public.erp_price_delete_contract(text),
  public.erp_price_save_serials(text, jsonb), public.erp_price_save_catalog(jsonb), public.erp_price_delete_catalog(text)
  to authenticated;
notify pgrst, 'reload schema';
commit;

-- Rollback (export the six tables first: this removes every job that was entered in the ERP):
-- begin;
-- drop function public.erp_price_link_images(), public.erp_price_delete_catalog(text), public.erp_price_save_catalog(jsonb),
--   public.erp_price_save_serials(text, jsonb), public.erp_price_delete_contract(text),
--   public.erp_price_save_contract(jsonb, jsonb, timestamptz), public.erp_price_bootstrap(), public.erp_price_lines(text),
--   public.erp_price_note(text, text, text, text), public.erp_price_next_no(text, text), public.erp_price_num(jsonb);
-- drop table public.erp_price_log, public.erp_price_lists, public.erp_price_catalog, public.erp_price_serials,
--   public.erp_price_items, public.erp_price_contracts;
-- drop function public.erp_price_touch(), public.erp_price_write(), public.erp_price_access();
-- drop policy erp_price_image_read on storage.objects; drop policy erp_price_image_add on storage.objects;
-- drop policy erp_price_image_edit on storage.objects; drop policy erp_price_image_delete on storage.objects;
-- -- empty the bucket erp-price-images in the dashboard, then: delete from storage.buckets where id = 'erp-price-images';
-- update public.erp_users set menu_hidden = array_remove(menu_hidden, 'price/breakdown') where 'price/breakdown' = any(menu_hidden);
-- notify pgrst, 'reload schema'; commit;
