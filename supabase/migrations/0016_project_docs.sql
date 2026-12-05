-- 0016: Configurable document types and Google Drive file metadata (polymorphic across ERP records; UI built for projects first).
-- Additive and idempotent.
--   erp_doc_types : document categories per scope ('project', 'quotation', 'po', 'bid', 'guarantee').
--                   Read: active ERP users. Add / rename / reorder / hide: admin only (hidden types keep their files).
--   erp_files     : metadata for files stored in the company Google Drive (owner_type + owner_id).
--                   Read: active ERP users with menu access to that domain.
--                   Insert / edit note: staff+. Trash (deleted_at) / delete: admin + manager only.

begin;

-- Ensure menu-group helper from 0013 exists even if applied standalone in a test setup.
create or replace function public.erp_my_menu_group(p_group text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select u.role = 'admin' or u.menu_groups is null or p_group = any (u.menu_groups)
    from public.erp_users u where u.auth_user_id = (select auth.uid()) and u.active), false)
$$;
revoke all on function public.erp_my_menu_group(text) from public, anon;
grant execute on function public.erp_my_menu_group(text) to authenticated, service_role;

create or replace function public.erp_owner_menu_group(p_owner_type text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select case p_owner_type
    when 'project' then 'projects'
    when 'bid' then 'projects'
    when 'quotation' then 'quotation'
    when 'po' then 'purchase'
    when 'guarantee' then 'finance'
    else ''
  end
$$;
revoke all on function public.erp_owner_menu_group(text) from public, anon;
grant execute on function public.erp_owner_menu_group(text) to authenticated, service_role;

-- ============================================================ 1. Document types (data-driven)
create table if not exists public.erp_doc_types (
  id          uuid primary key default gen_random_uuid(),
  scope       text not null default 'project'
              check (scope in ('project', 'quotation', 'po', 'bid', 'guarantee')),
  code        text check (code is null or code ~ '^[a-z][a-z0-9_]{0,39}$'),
  name        text not null check (btrim(name) <> '' and char_length(btrim(name)) <= 100),
  hint        text not null default '' check (char_length(hint) <= 300),
  sort_order  integer not null default 100,
  active      boolean not null default true,
  created_by  uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create unique index if not exists erp_doc_types_scope_code_uidx
  on public.erp_doc_types (scope, code)
  where code is not null;

create unique index if not exists erp_doc_types_scope_name_uidx
  on public.erp_doc_types (scope, lower(btrim(name)));

create index if not exists erp_doc_types_scope_sort_idx
  on public.erp_doc_types (scope, sort_order, created_at);

alter table public.erp_doc_types enable row level security;
revoke all on table public.erp_doc_types from public, anon, authenticated;
grant select, insert, update on table public.erp_doc_types to authenticated;

drop policy if exists "erp read" on public.erp_doc_types;
drop policy if exists "erp insert" on public.erp_doc_types;
drop policy if exists "erp update" on public.erp_doc_types;

create policy "erp read" on public.erp_doc_types
  for select to authenticated
  using ((select public.erp_my_role()) is not null);

create policy "erp insert" on public.erp_doc_types
  for insert to authenticated
  with check ((select public.erp_my_role()) = 'admin');

create policy "erp update" on public.erp_doc_types
  for update to authenticated
  using ((select public.erp_my_role()) = 'admin')
  with check ((select public.erp_my_role()) = 'admin');

drop trigger if exists erp_doc_types_updated_at on public.erp_doc_types;
create trigger erp_doc_types_updated_at
  before update on public.erp_doc_types
  for each row execute function public.set_updated_at();

-- Seed default project document types for Thai government-supply & survey projects.
insert into public.erp_doc_types (scope, code, name, hint, sort_order)
values
  ('project', 'tor',         'เอกสาร TOR',              'ร่างหรือประกาศขอบเขตงาน (TOR) คุณลักษณะเฉพาะ และตารางเปรียบเทียบสเปก', 10),
  ('project', 'catalogue',   'แค็ตตาล็อก (Catalogue)',  'แค็ตตาล็อกสินค้า แผ่นพับข้อมูลทางเทคนิค (Datasheet) และคู่มืออุปกรณ์', 20),
  ('project', 'auth_letter', 'หนังสือแต่งตั้งตัวแทน',   'หนังสือรับรองหรือแต่งตั้งตัวแทนจำหน่ายจากผู้ผลิตหรือผู้นำเข้า', 30),
  ('project', 'contract',    'สัญญาและเอกสารแนบ',       'สัญญาจ้าง ใบสั่งจ้าง หนังสือสนองรับราคา และหลักประกันสัญญา', 40),
  ('project', 'delivery',    'ใบส่งมอบ-ตรวจรับ',        'หนังสือส่งมอบงาน ใบตรวจรับพัสดุ ภาพถ่ายการติดตั้ง และผลทดสอบหน้างาน', 50),
  ('project', 'other',       'อื่น ๆ',                  'เอกสารประกอบอื่น ๆ เช่น หนังสือขอขยายเวลา แบบแก้ไข หรือบันทึกข้อความ', 60)
on conflict (scope, code) where code is not null do nothing;

-- ============================================================ 2. Attached Drive files (owner_type + owner_id)
create table if not exists public.erp_files (
  id               uuid primary key default gen_random_uuid(),
  owner_type       text not null default 'project'
                   check (owner_type in ('project', 'quotation', 'po', 'bid', 'guarantee')),
  owner_id         uuid not null,
  type_id          uuid not null references public.erp_doc_types(id) on delete restrict,
  drive_file_id    text not null check (drive_file_id ~ '^[A-Za-z0-9_-]{5,128}$'),
  drive_folder_id  text check (drive_folder_id is null or drive_folder_id ~ '^[A-Za-z0-9_-]{10,128}$'),
  drive_url        text check (drive_url is null or (char_length(drive_url) <= 500 and drive_url ~ '^https://(drive|docs)\.google\.com/')),
  name             text not null check (btrim(name) <> '' and char_length(name) <= 255),
  size_bytes       bigint not null default 0 check (size_bytes >= 0),
  mime_type        text not null default 'application/octet-stream' check (char_length(mime_type) <= 160),
  note             text not null default '' check (char_length(note) <= 500),
  uploaded_by      uuid default public.erp_my_id() references public.erp_users(id) on delete set null,
  uploaded_by_name text not null default '' check (char_length(uploaded_by_name) <= 80),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  deleted_by       uuid references public.erp_users(id) on delete set null
);

create index if not exists erp_files_owner_idx
  on public.erp_files (owner_type, owner_id, type_id, created_at desc)
  where deleted_at is null;

create unique index if not exists erp_files_drive_file_uidx
  on public.erp_files (drive_file_id)
  where deleted_at is null;

create index if not exists erp_files_type_idx
  on public.erp_files (type_id);

-- Enforce owner existence, matching type scope, uploader stamp, immutable Drive IDs, and admin/manager-only trash.
create or replace function public.erp_files_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.erp_my_role();
  v_uid  uuid := public.erp_my_id();
  v_name text;
  v_type_scope text;
  v_owner_ok boolean := false;
begin
  select scope into v_type_scope from public.erp_doc_types where id = new.type_id;
  if v_type_scope is distinct from new.owner_type then
    raise exception 'bad_request' using errcode = '22023';
  end if;

  if tg_op = 'INSERT' then
    case new.owner_type
      when 'project' then select exists(select 1 from public.erp_projects where id = new.owner_id) into v_owner_ok;
      when 'quotation' then select exists(select 1 from public.erp_quotations where id = new.owner_id) into v_owner_ok;
      when 'po' then select exists(select 1 from public.erp_purchase_orders where id = new.owner_id) into v_owner_ok;
      when 'bid' then select exists(select 1 from public.erp_bids where id = new.owner_id) into v_owner_ok;
      when 'guarantee' then select exists(select 1 from public.erp_guarantees where id = new.owner_id) into v_owner_ok;
      else v_owner_ok := false;
    end case;
    if not v_owner_ok then
      raise exception 'not_found' using errcode = '23503';
    end if;

    if new.deleted_at is not null and coalesce(v_role, '') not in ('admin', 'manager') then
      raise exception 'not_allowed' using errcode = '42501';
    end if;

    if v_uid is not null then
      select u.name into v_name from public.erp_users u where u.id = v_uid;
      new.uploaded_by := v_uid;
      new.uploaded_by_name := coalesce(v_name, '');
    end if;
    return new;
  end if;

  -- UPDATE
  if (new.owner_type, new.owner_id, new.drive_file_id, new.uploaded_by, new.created_at)
     is distinct from
     (old.owner_type, old.owner_id, old.drive_file_id, old.uploaded_by, old.created_at) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if new.deleted_at is distinct from old.deleted_at then
    if coalesce(v_role, '') not in ('admin', 'manager') then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    new.deleted_by := case when new.deleted_at is not null then v_uid else null end;
    return new;
  end if;

  if old.deleted_at is not null then
    raise exception 'locked_status' using errcode = '42501';
  end if;

  return new;
end $$;
revoke all on function public.erp_files_guard() from public, anon, authenticated;

drop trigger if exists erp_files_guard on public.erp_files;
create trigger erp_files_guard
  before insert or update on public.erp_files
  for each row execute function public.erp_files_guard();

drop trigger if exists erp_files_updated_at on public.erp_files;
create trigger erp_files_updated_at
  before update on public.erp_files
  for each row execute function public.set_updated_at();

-- Clean up project file metadata rows if a project itself is deleted.
create or replace function public.erp_projects_cleanup_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.erp_files where owner_type = 'project' and owner_id = old.id;
  return old;
end $$;
revoke all on function public.erp_projects_cleanup_files() from public, anon, authenticated;

drop trigger if exists erp_projects_cleanup_files on public.erp_projects;
create trigger erp_projects_cleanup_files
  after delete on public.erp_projects
  for each row execute function public.erp_projects_cleanup_files();

alter table public.erp_files enable row level security;
revoke all on table public.erp_files from public, anon, authenticated;
grant select, insert, update, delete on table public.erp_files to authenticated;

drop policy if exists "erp read" on public.erp_files;
drop policy if exists "erp insert" on public.erp_files;
drop policy if exists "erp update" on public.erp_files;
drop policy if exists "erp delete" on public.erp_files;

create policy "erp read" on public.erp_files
  for select to authenticated
  using (
    (select public.erp_my_role()) is not null
    and public.erp_my_menu_group(public.erp_owner_menu_group(owner_type))
  );

create policy "erp insert" on public.erp_files
  for insert to authenticated
  with check (
    (select public.erp_my_role()) in ('admin', 'manager', 'staff')
    and public.erp_my_menu_group(public.erp_owner_menu_group(owner_type))
  );

create policy "erp update" on public.erp_files
  for update to authenticated
  using (
    (select public.erp_my_role()) in ('admin', 'manager', 'staff')
    and public.erp_my_menu_group(public.erp_owner_menu_group(owner_type))
  )
  with check (
    (select public.erp_my_role()) in ('admin', 'manager', 'staff')
    and public.erp_my_menu_group(public.erp_owner_menu_group(owner_type))
  );

create policy "erp delete" on public.erp_files
  for delete to authenticated
  using (
    (select public.erp_my_role()) in ('admin', 'manager')
    and public.erp_my_menu_group(public.erp_owner_menu_group(owner_type))
  );

-- Convenience read view for project documents (for chatbot / reporting queries).
create or replace view public.erp_project_files with (security_invoker = true) as
select
  f.id,
  f.owner_id as project_id,
  f.type_id,
  t.code as type_code,
  t.name as type_name,
  t.sort_order as type_sort_order,
  f.drive_file_id,
  f.drive_folder_id,
  f.drive_url,
  f.name,
  f.size_bytes,
  f.mime_type,
  f.note,
  f.uploaded_by,
  f.uploaded_by_name,
  f.created_at,
  f.updated_at,
  f.deleted_at
from public.erp_files f
join public.erp_doc_types t on t.id = f.type_id
where f.owner_type = 'project';

revoke all on public.erp_project_files from public, anon;
grant select on public.erp_project_files to authenticated;

notify pgrst, 'reload schema';

commit;

-- Rollback (drops document type definitions and attached Drive file metadata; files in Google Drive are untouched):
-- begin;
-- drop view if exists public.erp_project_files;
-- drop trigger if exists erp_projects_cleanup_files on public.erp_projects;
-- drop function if exists public.erp_projects_cleanup_files();
-- drop table if exists public.erp_files;
-- drop function if exists public.erp_files_guard();
-- drop table if exists public.erp_doc_types;
-- drop function if exists public.erp_owner_menu_group(text);
-- notify pgrst, 'reload schema';
-- commit;
