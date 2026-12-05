-- 0016: Configurable document types and Google Drive file metadata (polymorphic across ERP records; UI built for projects first).
-- Additive and idempotent.
--   erp_doc_types : document categories per scope ('project', 'quotation', 'po', 'bid', 'guarantee').
--                   Read: active ERP users. Add / rename / reorder / hide: admin only (hidden types keep their files).
--   erp_files     : metadata for files stored in the company Google Drive (owner_type + owner_id).
--                   Read: active ERP users with menu access to that domain.
--                   Edge-only attachment registration and trash; staff+ may edit the note.

begin;

-- Only projects have an attachment UI and an authorized edge-function path today.
create or replace function public.erp_can_read_project_files() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.erp_users u where u.auth_user_id = (select auth.uid())
    and u.active and (u.role = 'admin' or
      ((u.menu_groups is null or 'projects' = any(u.menu_groups))
       and not ('projects/list' = any(coalesce(u.menu_hidden,'{}'::text[]))))));
$$;
revoke all on function public.erp_can_read_project_files() from public, anon;
grant execute on function public.erp_can_read_project_files() to authenticated;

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
grant select, insert (scope,name,hint,sort_order,active), update (name,hint,sort_order,active) on table public.erp_doc_types to authenticated;
grant select on public.erp_doc_types to service_role;
create unique index if not exists erp_doc_types_scope_id on public.erp_doc_types(scope,id);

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
  type_id          uuid not null,
  foreign key(owner_type,type_id) references public.erp_doc_types(scope,id) on delete restrict,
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
  on public.erp_files (drive_file_id);

create index if not exists erp_files_type_idx
  on public.erp_files (type_id);

-- Check at the time of attachment; prevent project deletion from orphaning live files.
create or replace function public.erp_check_project_attachment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.owner_type <> 'project' then raise exception 'unsupported_owner'; end if;
  perform 1 from public.erp_projects where id=new.owner_id for key share;
  if not found then raise exception 'not_found' using errcode='23503'; end if;
  perform 1 from public.erp_doc_types where id=new.type_id and scope=new.owner_type and active for share;
  if not found then raise exception 'type_inactive'; end if;
  return new;
end $$;
drop trigger if exists erp_files_check_project on public.erp_files;
create trigger erp_files_check_project before insert on public.erp_files
for each row execute function public.erp_check_project_attachment();

create or replace function public.erp_protect_attached_project() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.erp_files where owner_type='project' and owner_id=old.id and deleted_at is null)
    then raise exception 'project_has_files' using errcode='23503'; end if;
  return old;
end $$;
drop trigger if exists erp_protect_attached_project on public.erp_projects;
create trigger erp_protect_attached_project before delete on public.erp_projects
for each row execute function public.erp_protect_attached_project();
revoke all on function public.erp_protect_attached_project(), public.erp_check_project_attachment() from public, anon, authenticated;
drop trigger if exists erp_files_timestamp on public.erp_files;
create trigger erp_files_timestamp before update on public.erp_files for each row execute function public.set_updated_at();

alter table public.erp_files enable row level security;
revoke all on public.erp_files from public,anon,authenticated;
grant select, update(note) on public.erp_files to authenticated;
grant select,insert,update(deleted_at,deleted_by) on public.erp_files to service_role;
drop policy if exists files_read on public.erp_files;
create policy files_read on public.erp_files for select to authenticated using
  (owner_type='project' and deleted_at is null and (select public.erp_can_read_project_files()));
drop policy if exists files_note on public.erp_files;
create policy files_note on public.erp_files for update to authenticated using
  (owner_type='project' and deleted_at is null and (select public.erp_can_read_project_files())
   and (select public.erp_my_role()) in ('admin','manager','staff'))
  with check (owner_type='project' and deleted_at is null and (select public.erp_can_read_project_files()));

-- Pre-allocate one Google-generated ID per folder. Concurrent first uploads reuse it.
create table if not exists public.erp_drive_folders (
  folder_key text primary key,
  drive_id text not null unique check(drive_id ~ '^[A-Za-z0-9_-]{10,128}$')
);
alter table public.erp_drive_folders enable row level security;
revoke all on public.erp_drive_folders from public,anon,authenticated;
grant select,insert on public.erp_drive_folders to service_role;

create or replace function public.erp_reorder_doc_types(p_scope text, p_before uuid[], p_after uuid[]) returns void
language plpgsql security definer set search_path='' as $$
declare current_ids uuid[];
begin
  if public.erp_my_role() is distinct from 'admin' then raise exception 'not_allowed' using errcode='42501'; end if;
  lock table public.erp_doc_types in share row exclusive mode;
  select array_agg(id order by sort_order,created_at,id) into current_ids from public.erp_doc_types where scope=p_scope;
  if current_ids is distinct from p_before then raise exception 'conflict'; end if;
  if current_ids is null or (select array_agg(i order by i) from unnest(current_ids) i)
    is distinct from (select array_agg(i order by i) from unnest(p_after) i) then raise exception 'bad_request'; end if;
  update public.erp_doc_types t set sort_order=o.n*10 from unnest(p_after) with ordinality as o(id,n)
    where t.id=o.id and t.sort_order <> o.n*10;
end $$;
revoke all on function public.erp_reorder_doc_types(text,uuid[],uuid[]) from public, anon;
grant execute on function public.erp_reorder_doc_types(text,uuid[],uuid[]) to authenticated;
notify pgrst,'reload schema';
commit;
-- Rollback before use: drop erp_protect_attached_project trigger on erp_projects,
-- then erp_files, erp_drive_folders, erp_doc_types and the three new functions.
-- Once populated, export and reconcile the metadata with Drive before reverting.
