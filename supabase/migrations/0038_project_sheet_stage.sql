-- 0038: where a job stands according to the "งานงบ" sheet (erp_projects.sheet_stage).
-- The jobs imported from that sheet (supabase/import/budget_jobs_import.mjs) come with a state the ERP has no
-- documents for: "ส่งของแล้ว" and "รับเงินแล้ว" were done outside the ERP, so there is no purchase order, milestone,
-- invoice or receipt to prove them. Instead of inventing such rows, the state of the sheet is kept as it is, and
-- the station sign (erp/project-stations.js) counts the stations it proves as passed "ตามชีตงานงบ".
--
--   not_submitted      ยังไม่ยื่น      nothing proven
--   to_submit          รอยื่นงาน       nothing proven
--   awaiting_result    รอประกาศผล     เสนอราคา passed
--   awaiting_delivery  รอส่งของ        เสนอราคา, ได้รับงาน passed
--   delivered          ส่งของแล้ว      … and ส่งมอบงาน passed
--   paid               รับเงินแล้ว     … and วางบิล, รับเงินครบ passed
--   null               a project made in the ERP: the sign goes by the documents only, as before
--
-- Only the import writes the column; no screen edits it. Documents recorded in the ERP still count on top of it.
-- Additive and safe to run again. Rights: the column follows the policies erp_projects has had since 0001.
begin;

alter table public.erp_projects add column if not exists sheet_stage text;
alter table public.erp_projects
  drop constraint if exists erp_projects_sheet_stage_check,
  add constraint erp_projects_sheet_stage_check check (sheet_stage is null
    or sheet_stage in ('not_submitted', 'to_submit', 'awaiting_result', 'awaiting_delivery', 'delivered', 'paid'));
comment on column public.erp_projects.sheet_stage is
  'state of the job in the งานงบ sheet it was imported from (0038); null = not from the sheet';

notify pgrst, 'reload schema';
commit;

-- Check after the run:
--   select sheet_stage, count(*) from public.erp_projects group by 1 order by 1;
--
-- Rollback (the stage of imported jobs is lost; a re-import after running this migration again brings it back):
--   begin;
--   alter table public.erp_projects drop constraint if exists erp_projects_sheet_stage_check, drop column if exists sheet_stage;
--   notify pgrst, 'reload schema';
--   commit;
