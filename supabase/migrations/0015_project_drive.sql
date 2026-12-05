-- Project document folder fields on erp_projects (manual Google Drive link + optional erp-drive integration).
-- Additive and idempotent. Existing erp_projects table grants and RLS policies from 0001 apply automatically:
--   SELECT: any active ERP user (admin, manager, staff, viewer)
--   INSERT / UPDATE: write roles (admin, manager, staff)
--   DELETE: delete roles (admin, manager)

begin;

alter table public.erp_projects
  add column if not exists drive_folder_url text,
  add column if not exists drive_folder_id text;

alter table public.erp_projects
  drop constraint if exists erp_projects_drive_folder_url_check,
  add constraint erp_projects_drive_folder_url_check check (
    drive_folder_url is null
    or (
      length(drive_folder_url) <= 500
      and drive_folder_url ~ '^https://drive\.google\.com/drive/(?:u/[0-9]+/|mobile/)?folders/[A-Za-z0-9_-]{10,128}(?:\?resourcekey=[A-Za-z0-9_-]{1,64})?$'
    )
  );

alter table public.erp_projects
  drop constraint if exists erp_projects_drive_folder_id_check,
  add constraint erp_projects_drive_folder_id_check check (
    drive_folder_id is null
    or drive_folder_id ~ '^[A-Za-z0-9_-]{10,128}$'
  );

create index if not exists erp_projects_drive_folder_id_idx
  on public.erp_projects (drive_folder_id)
  where drive_folder_id is not null;

notify pgrst, 'reload schema';

commit;

-- Rollback (run in one transaction; drops stored Google Drive folder links/ids on projects):
-- begin;
-- drop index if exists public.erp_projects_drive_folder_id_idx;
-- alter table public.erp_projects
--   drop constraint if exists erp_projects_drive_folder_id_check,
--   drop constraint if exists erp_projects_drive_folder_url_check,
--   drop column if exists drive_folder_id,
--   drop column if exists drive_folder_url;
-- notify pgrst, 'reload schema';
-- commit;
