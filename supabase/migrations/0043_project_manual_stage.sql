-- 0043: a station the user placed a job at (erp_projects.manual_stage).
-- Null means the documents decide, which is every existing row. Adding the column does not move a job.
-- The screen shows the further of the document station and this one. A value is a station key, or null.
-- Additive and safe to run again. No rows are updated. Rights stay the policies erp_projects has had since 0001.
begin;

alter table public.erp_projects
  add column if not exists manual_stage text;

alter table public.erp_projects
  drop constraint if exists erp_projects_manual_stage_check;

alter table public.erp_projects
  add constraint erp_projects_manual_stage_check check (
    manual_stage is null
    or manual_stage in ('quote', 'won', 'order', 'receive', 'deliver', 'invoice', 'paid', 'closed')
  );

comment on column public.erp_projects.manual_stage is
  'station the user placed the job at (0043); null = documents decide; the screen shows the further of the two';

notify pgrst, 'reload schema';
commit;

-- Check after the run (expect one row, manual_stage null, and the same count as before):
--   select manual_stage, count(*) from public.erp_projects group by 1 order by 1;
--
-- Rollback (places the user set are lost; document stations are not):
--   begin;
--   alter table public.erp_projects drop constraint if exists erp_projects_manual_stage_check;
--   alter table public.erp_projects drop column if exists manual_stage;
--   notify pgrst, 'reload schema';
--   commit;
