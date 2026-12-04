-- ERP Survey — foundation schema (additive; does not touch the Timeline tables `tasks` and `categories`)
-- Applied by Manager only. All ERP objects live in schema `public` with the prefix `erp_`.

-- ============================================================ users & login
create table public.erp_users (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  role          text not null default 'staff' check (role in ('admin','manager','staff','viewer')),
  active        boolean not null default true,
  auth_user_id  uuid unique references auth.users(id) on delete set null,
  created_at    timestamptz not null default now()
);
create unique index erp_users_name_key on public.erp_users (lower(name));

-- PIN hash and the hidden Supabase Auth credentials. Never readable by the browser (RLS on, no policies).
create table public.erp_user_secrets (
  user_id          uuid primary key references public.erp_users(id) on delete cascade,
  pin_hash         text not null,
  auth_email       text not null,
  auth_password    text not null,
  failed_attempts  int not null default 0,
  locked_until     timestamptz
);

create or replace function public.erp_my_role() returns text
language sql stable security definer set search_path = '' as $$
  select u.role from public.erp_users u where u.auth_user_id = (select auth.uid()) and u.active
$$;

create or replace function public.erp_my_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from public.erp_users u where u.auth_user_id = (select auth.uid()) and u.active
$$;

-- Service-role only: check a name + PIN, with lockout (5 wrong tries = 15 minutes).
create or replace function public.erp_auth_verify(p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.erp_users; s public.erp_user_secrets; n int;
begin
  select * into u from public.erp_users where lower(name) = lower(btrim(p_name));
  if not found or not u.active then
    perform extensions.crypt(coalesce(p_pin, ''), extensions.gen_salt('bf', 8));
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  select * into s from public.erp_user_secrets where user_id = u.id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if s.locked_until is not null and s.locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', s.locked_until);
  end if;
  if s.pin_hash = extensions.crypt(coalesce(p_pin, ''), s.pin_hash) then
    update public.erp_user_secrets set failed_attempts = 0, locked_until = null where user_id = u.id;
    return jsonb_build_object('ok', true, 'user_id', u.id, 'name', u.name, 'role', u.role,
                              'email', s.auth_email, 'password', s.auth_password);
  end if;
  n := s.failed_attempts + 1;
  if n >= 5 then
    update public.erp_user_secrets set failed_attempts = 0, locked_until = now() + interval '15 minutes' where user_id = u.id;
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', now() + interval '15 minutes');
  end if;
  update public.erp_user_secrets set failed_attempts = n where user_id = u.id;
  return jsonb_build_object('ok', false, 'reason', 'invalid', 'tries_left', 5 - n);
end $$;

create or replace function public.erp_auth_create(p_name text, p_pin text, p_role text, p_auth_user_id uuid, p_email text, p_password text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if btrim(coalesce(p_name, '')) = '' or length(btrim(p_name)) > 60 then raise exception 'bad_name'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4,8}$' then raise exception 'bad_pin'; end if;
  insert into public.erp_users (name, role, auth_user_id) values (btrim(p_name), p_role, p_auth_user_id) returning id into v_id;
  insert into public.erp_user_secrets (user_id, pin_hash, auth_email, auth_password)
  values (v_id, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), p_email, p_password);
  return v_id;
end $$;

create or replace function public.erp_auth_set_pin(p_user_id uuid, p_pin text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_pin, '') !~ '^[0-9]{4,8}$' then raise exception 'bad_pin'; end if;
  update public.erp_user_secrets
     set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), failed_attempts = 0, locked_until = null
   where user_id = p_user_id;
  if not found then raise exception 'no_user'; end if;
end $$;

create or replace function public.erp_auth_has_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.erp_users where role = 'admin' and active)
$$;

revoke all on function public.erp_auth_verify(text, text) from public, anon, authenticated;
revoke all on function public.erp_auth_create(text, text, text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.erp_auth_set_pin(uuid, text) from public, anon, authenticated;
revoke all on function public.erp_auth_has_admin() from public, anon, authenticated;
grant execute on function public.erp_auth_verify(text, text) to service_role;
grant execute on function public.erp_auth_create(text, text, text, uuid, text, text) to service_role;
grant execute on function public.erp_auth_set_pin(uuid, text) to service_role;
grant execute on function public.erp_auth_has_admin() to service_role;
revoke all on function public.erp_my_role() from public, anon;
revoke all on function public.erp_my_id() from public, anon;
grant execute on function public.erp_my_role() to authenticated, service_role;
grant execute on function public.erp_my_id() to authenticated, service_role;

-- ============================================================ company settings & document numbers
create table public.erp_company (
  id         int primary key default 1 check (id = 1),
  name       text not null default 'บริษัท สำรวจวิศว อินเตอร์เทค จำกัด',
  name_en    text default 'Survey Engineer Intertech Co., Ltd.',
  address    text default '',
  tax_id     text default '',
  phone      text default '',
  email      text default '',
  vat_rate   numeric(5,2) not null default 7,
  updated_at timestamptz not null default now()
);
insert into public.erp_company (id) values (1);

create table public.erp_doc_counters (
  doc_type text not null,
  year     int  not null,
  last_no  int  not null default 0,
  primary key (doc_type, year)
);

-- Returns e.g. QT-2026-0001. Types in use: QT quotation, PJ project, PO purchase order, SH shipment, INV invoice, RC receipt, EX expense.
create or replace function public.erp_next_doc_no(p_type text) returns text
language plpgsql security definer set search_path = '' as $$
declare y int := extract(year from (now() at time zone 'Asia/Bangkok'))::int; n int;
begin
  if coalesce(public.erp_my_role(), 'viewer') = 'viewer' then raise exception 'not_allowed'; end if;
  if p_type !~ '^[A-Z]{2,4}$' then raise exception 'bad_doc_type'; end if;
  insert into public.erp_doc_counters (doc_type, year, last_no) values (p_type, y, 1)
  on conflict (doc_type, year) do update set last_no = public.erp_doc_counters.last_no + 1
  returning last_no into n;
  return p_type || '-' || y || '-' || lpad(n::text, 4, '0');
end $$;
revoke all on function public.erp_next_doc_no(text) from public, anon;
grant execute on function public.erp_next_doc_no(text) to authenticated;

-- ============================================================ masters
create table public.erp_customers (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  name text not null,
  tax_id text default '',
  address text default '',
  contact_name text default '',
  phone text default '',
  email text default '',
  note text default '',
  active boolean not null default true,
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.erp_suppliers (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  name text not null,
  country text default 'TH',
  currency text not null default 'THB',
  tax_id text default '',
  address text default '',
  contact_name text default '',
  phone text default '',
  email text default '',
  note text default '',
  active boolean not null default true,
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.erp_products (
  id uuid primary key default gen_random_uuid(),
  sku text unique,
  name text not null,
  description text default '',
  unit text not null default 'ชิ้น',
  cost numeric(14,2) not null default 0,
  price numeric(14,2) not null default 0,
  supplier_id uuid references public.erp_suppliers(id) on delete set null,
  active boolean not null default true,
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================ sales
create table public.erp_quotations (
  id uuid primary key default gen_random_uuid(),
  doc_no text not null unique,
  doc_date date not null default (now() at time zone 'Asia/Bangkok')::date,
  valid_until date,
  customer_id uuid not null references public.erp_customers(id) on delete restrict,
  title text default '',
  status text not null default 'draft' check (status in ('draft','sent','won','lost','cancelled')),
  subtotal numeric(14,2) not null default 0,
  discount numeric(14,2) not null default 0,
  vat_rate numeric(5,2) not null default 7,
  vat_amount numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  terms text default '',
  note text default '',
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.erp_quotation_items (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references public.erp_quotations(id) on delete cascade,
  line_no int not null default 1,
  product_id uuid references public.erp_products(id) on delete set null,
  description text not null default '',
  qty numeric(14,3) not null default 1,
  unit text default '',
  unit_price numeric(14,2) not null default 0,
  amount numeric(14,2) not null default 0
);
create index erp_quotation_items_parent on public.erp_quotation_items (quotation_id, line_no);

-- ============================================================ projects
create table public.erp_projects (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  customer_id uuid references public.erp_customers(id) on delete restrict,
  quotation_id uuid references public.erp_quotations(id) on delete set null,
  status text not null default 'planning' check (status in ('planning','active','on_hold','done','cancelled')),
  contract_value numeric(14,2) not null default 0,
  start_date date,
  end_date date,
  manager_id uuid references public.erp_users(id) on delete set null,
  note text default '',
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.erp_milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.erp_projects(id) on delete cascade,
  seq int not null default 1,
  title text not null,
  due_date date,
  percent numeric(5,2) not null default 0,
  amount numeric(14,2) not null default 0,
  status text not null default 'pending' check (status in ('pending','delivered','invoiced','paid')),
  delivered_date date,
  note text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index erp_milestones_parent on public.erp_milestones (project_id, seq);

-- ============================================================ purchasing & import
create table public.erp_purchase_orders (
  id uuid primary key default gen_random_uuid(),
  doc_no text not null unique,
  doc_date date not null default (now() at time zone 'Asia/Bangkok')::date,
  supplier_id uuid not null references public.erp_suppliers(id) on delete restrict,
  project_id uuid references public.erp_projects(id) on delete set null,
  status text not null default 'draft' check (status in ('draft','ordered','partial','received','cancelled')),
  currency text not null default 'THB',
  exchange_rate numeric(14,6) not null default 1,
  subtotal numeric(14,2) not null default 0,
  vat_rate numeric(5,2) not null default 7,
  vat_amount numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  expected_date date,
  note text default '',
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.erp_po_items (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.erp_purchase_orders(id) on delete cascade,
  line_no int not null default 1,
  product_id uuid references public.erp_products(id) on delete set null,
  description text not null default '',
  qty numeric(14,3) not null default 1,
  unit text default '',
  unit_price numeric(14,2) not null default 0,
  amount numeric(14,2) not null default 0
);
create index erp_po_items_parent on public.erp_po_items (po_id, line_no);

create table public.erp_shipments (
  id uuid primary key default gen_random_uuid(),
  ref_no text not null unique,
  po_id uuid references public.erp_purchase_orders(id) on delete set null,
  forwarder text default '',
  incoterm text default '',
  tracking_no text default '',
  etd date,
  eta date,
  arrived_date date,
  status text not null default 'booked' check (status in ('booked','in_transit','customs','arrived','delivered','cancelled')),
  freight_cost numeric(14,2) not null default 0,
  duty_cost numeric(14,2) not null default 0,
  other_cost numeric(14,2) not null default 0,
  note text default '',
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================ finance
create table public.erp_invoices (
  id uuid primary key default gen_random_uuid(),
  doc_no text not null unique,
  doc_date date not null default (now() at time zone 'Asia/Bangkok')::date,
  due_date date,
  customer_id uuid not null references public.erp_customers(id) on delete restrict,
  project_id uuid references public.erp_projects(id) on delete set null,
  milestone_id uuid references public.erp_milestones(id) on delete set null,
  quotation_id uuid references public.erp_quotations(id) on delete set null,
  status text not null default 'draft' check (status in ('draft','issued','partial','paid','void')),
  subtotal numeric(14,2) not null default 0,
  vat_rate numeric(5,2) not null default 7,
  vat_amount numeric(14,2) not null default 0,
  wht_rate numeric(5,2) not null default 0,
  wht_amount numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  paid_amount numeric(14,2) not null default 0,
  note text default '',
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.erp_invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.erp_invoices(id) on delete cascade,
  line_no int not null default 1,
  description text not null default '',
  qty numeric(14,3) not null default 1,
  unit text default '',
  unit_price numeric(14,2) not null default 0,
  amount numeric(14,2) not null default 0
);
create index erp_invoice_items_parent on public.erp_invoice_items (invoice_id, line_no);

create table public.erp_receipts (
  id uuid primary key default gen_random_uuid(),
  doc_no text not null unique,
  doc_date date not null default (now() at time zone 'Asia/Bangkok')::date,
  invoice_id uuid not null references public.erp_invoices(id) on delete restrict,
  amount numeric(14,2) not null default 0,
  wht_amount numeric(14,2) not null default 0,
  method text not null default 'transfer' check (method in ('transfer','cheque','cash','other')),
  bank_ref text default '',
  note text default '',
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.erp_expenses (
  id uuid primary key default gen_random_uuid(),
  doc_no text unique,
  doc_date date not null default (now() at time zone 'Asia/Bangkok')::date,
  category text not null default 'ทั่วไป',
  description text not null default '',
  project_id uuid references public.erp_projects(id) on delete set null,
  supplier_id uuid references public.erp_suppliers(id) on delete set null,
  po_id uuid references public.erp_purchase_orders(id) on delete set null,
  amount numeric(14,2) not null default 0,
  vat_amount numeric(14,2) not null default 0,
  paid boolean not null default false,
  paid_date date,
  note text default '',
  created_by uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================ indexes on foreign keys
create index on public.erp_products (supplier_id);
create index on public.erp_quotations (customer_id);
create index on public.erp_projects (customer_id);
create index on public.erp_purchase_orders (supplier_id);
create index on public.erp_purchase_orders (project_id);
create index on public.erp_shipments (po_id);
create index on public.erp_invoices (customer_id);
create index on public.erp_invoices (project_id);
create index on public.erp_receipts (invoice_id);
create index on public.erp_expenses (project_id);

-- ============================================================ updated_at triggers, RLS, grants
do $$
declare t text;
  data_tables text[] := array['erp_customers','erp_suppliers','erp_products','erp_quotations','erp_quotation_items',
    'erp_projects','erp_milestones','erp_purchase_orders','erp_po_items','erp_shipments',
    'erp_invoices','erp_invoice_items','erp_receipts','erp_expenses'];
begin
  foreach t in array data_tables loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    execute format($p$create policy "erp read" on public.%I for select to authenticated using ((select public.erp_my_role()) is not null)$p$, t);
    execute format($p$create policy "erp insert" on public.%I for insert to authenticated with check ((select public.erp_my_role()) in ('admin','manager','staff'))$p$, t);
    execute format($p$create policy "erp update" on public.%I for update to authenticated using ((select public.erp_my_role()) in ('admin','manager','staff')) with check ((select public.erp_my_role()) in ('admin','manager','staff'))$p$, t);
    execute format($p$create policy "erp delete" on public.%I for delete to authenticated using ((select public.erp_my_role()) in ('admin','manager'))$p$, t);
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'updated_at') then
      execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_updated_at', t);
    end if;
  end loop;
end $$;

alter table public.erp_users enable row level security;
alter table public.erp_user_secrets enable row level security;
alter table public.erp_company enable row level security;
alter table public.erp_doc_counters enable row level security;
revoke all on table public.erp_users, public.erp_user_secrets, public.erp_company, public.erp_doc_counters from anon, authenticated;
grant select on table public.erp_users to authenticated;
grant select, update on table public.erp_company to authenticated;
create policy "erp read" on public.erp_users for select to authenticated using ((select public.erp_my_role()) is not null);
create policy "erp read" on public.erp_company for select to authenticated using ((select public.erp_my_role()) is not null);
create policy "erp update" on public.erp_company for update to authenticated
  using ((select public.erp_my_role()) in ('admin','manager')) with check ((select public.erp_my_role()) in ('admin','manager'));
create trigger erp_company_updated_at before update on public.erp_company for each row execute function public.set_updated_at();

-- ============================================================ per-project money summary (respects RLS of the caller)
create view public.erp_project_summary with (security_invoker = true) as
select p.id as project_id, p.code, p.name, p.status, p.contract_value,
  coalesce((select sum(i.subtotal) from public.erp_invoices i where i.project_id = p.id and i.status <> 'void' and i.status <> 'draft'), 0) as invoiced,
  coalesce((select sum(i.paid_amount) from public.erp_invoices i where i.project_id = p.id and i.status <> 'void'), 0) as received,
  coalesce((select sum(o.subtotal * o.exchange_rate) from public.erp_purchase_orders o where o.project_id = p.id and o.status <> 'cancelled' and o.status <> 'draft'), 0) as po_cost,
  coalesce((select sum(s.freight_cost + s.duty_cost + s.other_cost) from public.erp_shipments s join public.erp_purchase_orders o on o.id = s.po_id where o.project_id = p.id and s.status <> 'cancelled'), 0) as import_cost,
  coalesce((select sum(e.amount) from public.erp_expenses e where e.project_id = p.id and e.po_id is null), 0) as expense_cost
from public.erp_projects p;
revoke all on public.erp_project_summary from anon;
grant select on public.erp_project_summary to authenticated;
