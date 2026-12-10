-- 0042: the date a job was handed over (erp_projects.delivered_on).
-- Milestones stay hidden. This one date is how a person records that the work was delivered.
-- Null means nobody has recorded it. An issued invoice still moves the station line on without this date.
-- Additive and safe to run again. No rows are changed. Rights stay the policies erp_projects has had since 0001:
--   SELECT: any active ERP user. INSERT / UPDATE: write roles. DELETE: delete roles.
begin;

alter table public.erp_projects
  add column if not exists delivered_on date;

comment on column public.erp_projects.delivered_on is
  'date the job was delivered, recorded on the project page (0042); null = not recorded';

notify pgrst, 'reload schema';
commit;

-- Check after the run:
--   select count(*) from public.erp_projects where delivered_on is not null;
--
-- Rollback (dates recorded on the project page are lost):
--   begin;
--   alter table public.erp_projects drop column if exists delivered_on;
--   notify pgrst, 'reload schema';
--   commit;
