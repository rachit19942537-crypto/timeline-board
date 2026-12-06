-- Job number (เลขจ๊อบ): the number a won project gets, and the key that ties purchase orders, the income register
-- and letters of guarantee to that one project.
--
--   erp_projects.job_no            typed by hand, stored upper case without spaces, unique among projects, refused on
--                                  a project that was lost or not joined
--   erp_income_jobs                a row whose job number matches a project is linked to it (project_id) by itself;
--                                  project_linked_by_job tells such a link from one a person chose, so only the
--                                  automatic links are ever moved or removed
--   erp_purchase_history           nothing is stored and no row is changed: erp_job_history(job) finds the rows, also
--                                  when one cell holds several numbers ("JS69001, JW69002" counts for both jobs)
--   erp_purchase_orders, erp_guarantees   keep their project_id (chosen in the form); no change here
--
-- Idempotent: safe to run again. erp_job_link_all() can be run at any time to repeat the matching.
-- Rights: no policy changes. The job number follows the rights of erp_projects; the income register and the purchase
-- history stay behind their own rules (erp_income_access, erp_po_history_access).

begin;

-- One job number, comparable: upper case, every kind of space removed ("js 69001" = "JS69001").
create or replace function public.erp_job_key(v text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select upper(regexp_replace(coalesce(v, ''), '[\s ​]+', '', 'g'));
$$;

-- Every job number of one cell. Numbers are separated by a comma, a semicolon or a line break.
create or replace function public.erp_job_keys(v text) returns text[]
language sql immutable parallel safe set search_path = '' as $$
  select coalesce(array_agg(distinct t.k order by t.k), '{}'::text[])
  from (select public.erp_job_key(x) as k from regexp_split_to_table(coalesce(v, ''), '[,;\n\r]+') as x) t
  where t.k <> '';
$$;

alter table public.erp_projects add column if not exists job_no text not null default '';

create or replace function public.erp_projects_job_fill() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.job_no := public.erp_job_key(new.job_no);
  return new;
end $$;

drop trigger if exists erp_projects_job_fill on public.erp_projects;
create trigger erp_projects_job_fill before insert or update on public.erp_projects
  for each row execute function public.erp_projects_job_fill();

-- The shape is loose on purpose: the usual number is J + company letter + 2-digit Buddhist year + 3 digits (JS69001),
-- but older jobs carry longer running numbers.
alter table public.erp_projects
  drop constraint if exists erp_projects_job_no_format,
  add constraint erp_projects_job_no_format check (job_no = '' or job_no ~ '^[A-Z0-9][A-Z0-9._/-]{2,19}$'),
  drop constraint if exists erp_projects_job_no_won,
  add constraint erp_projects_job_no_won check (job_no = '' or bid_result is null or bid_result = 'won');

create unique index if not exists erp_projects_job_no_key on public.erp_projects (job_no) where job_no <> '';

-- The project a job cell points at: only when exactly one project matches (a cell naming two projects links to none).
create or replace function public.erp_job_project(p_job text) returns uuid
language sql stable security invoker set search_path = '' as $$
  select case when count(*) = 1 then (array_agg(p.id))[1] end
  from public.erp_projects p
  where p.job_no <> '' and p.job_no = any(public.erp_job_keys(p_job));
$$;

alter table public.erp_income_jobs add column if not exists project_linked_by_job boolean not null default false;
comment on column public.erp_income_jobs.project_linked_by_job is
  'true = project_id was set by the job number match (0028), false = chosen by a person or not linked';

-- Income register row saved: a project picked by a person stays; an empty link is filled from the job number.
create or replace function public.erp_income_job_link() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('erp.job_link', true), '') = 'on' then
    return new; -- written by the matching itself
  end if;
  if tg_op = 'UPDATE' then
    if new.project_id is distinct from old.project_id then
      new.project_linked_by_job := false;
    elsif old.project_linked_by_job and new.job_no is distinct from old.job_no then
      new.project_id := null; -- an automatic link follows the job number
      new.project_linked_by_job := false;
    else
      new.project_linked_by_job := old.project_linked_by_job;
    end if;
  else
    new.project_linked_by_job := false;
  end if;
  if new.project_id is null then
    new.project_id := public.erp_job_project(new.job_no);
    new.project_linked_by_job := new.project_id is not null;
  end if;
  return new;
end $$;

drop trigger if exists income_job_link on public.erp_income_jobs;
create trigger income_job_link before insert or update on public.erp_income_jobs
  for each row execute function public.erp_income_job_link();

-- Project gets, changes or loses its job number (or is deleted): move the automatic links only.
-- Definer: the person editing a project need not have the finance menu.
create or replace function public.erp_projects_job_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.job_no is not distinct from old.job_no then
    return null;
  end if;
  perform set_config('erp.job_link', 'on', true);
  if tg_op = 'DELETE' then
    update public.erp_income_jobs set project_id = null, project_linked_by_job = false
      where project_id = old.id and project_linked_by_job;
    perform set_config('erp.job_link', '', true);
    return old;
  end if;
  update public.erp_income_jobs set project_id = null, project_linked_by_job = false
    where project_id = new.id and project_linked_by_job
      and not (new.job_no <> '' and new.job_no = any(public.erp_job_keys(job_no)));
  if new.job_no <> '' then
    update public.erp_income_jobs set project_id = new.id, project_linked_by_job = true
      where project_id is null and new.job_no = any(public.erp_job_keys(job_no))
        and public.erp_job_project(job_no) = new.id;
  end if;
  perform set_config('erp.job_link', '', true);
  return null;
end $$;

drop trigger if exists erp_projects_job_link on public.erp_projects;
create trigger erp_projects_job_link after insert or update on public.erp_projects
  for each row execute function public.erp_projects_job_link();
drop trigger if exists erp_projects_job_unlink on public.erp_projects;
create trigger erp_projects_job_unlink before delete on public.erp_projects
  for each row execute function public.erp_projects_job_link();

-- Repeat the whole matching (SQL editor only): select * from public.erp_job_link_all();
-- Links a person chose are never touched; automatic links that no longer match are removed, missing ones are added.
create or replace function public.erp_job_link_all() returns table (linked integer, unlinked integer)
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('erp.job_link', 'on', true);
  update public.erp_income_jobs j set project_id = null, project_linked_by_job = false
    where j.project_linked_by_job and public.erp_job_project(j.job_no) is distinct from j.project_id;
  get diagnostics unlinked = row_count;
  update public.erp_income_jobs j set project_id = public.erp_job_project(j.job_no), project_linked_by_job = true
    where j.project_id is null and public.erp_job_project(j.job_no) is not null;
  get diagnostics linked = row_count;
  perform set_config('erp.job_link', '', true);
  return next;
end $$;

-- Old purchase history of one job. Invoker: the history's own read rule applies, the rows are not changed.
create index if not exists erp_po_history_job_keys_idx on public.erp_purchase_history using gin (public.erp_job_keys(job));
create or replace function public.erp_job_history(p_job text) returns setof public.erp_purchase_history
language sql stable security invoker set search_path = '' as $$
  select h.* from public.erp_purchase_history h
  where public.erp_job_key(p_job) <> '' and public.erp_job_keys(h.job) @> array[public.erp_job_key(p_job)]
  order by h.doc_date desc nulls last, h.id;
$$;

revoke all on function public.erp_job_key(text), public.erp_job_keys(text), public.erp_job_project(text),
  public.erp_job_history(text), public.erp_projects_job_fill(), public.erp_income_job_link(),
  public.erp_projects_job_link(), public.erp_job_link_all() from public, anon, authenticated, service_role;
grant execute on function public.erp_job_key(text), public.erp_job_keys(text), public.erp_job_project(text)
  to authenticated, service_role;
grant execute on function public.erp_job_history(text) to authenticated;

select * from public.erp_job_link_all();

commit;

-- Check after the run:
--   select count(*) filter (where job_no <> '') as with_job from public.erp_projects;
--   select count(*) filter (where project_linked_by_job) as auto_linked, count(*) filter (where project_id is not null) as linked
--     from public.erp_income_jobs;
--
-- Rollback (job numbers typed into projects are lost: export "select id, code, job_no from erp_projects" first;
-- links in the income register that the matching made are removed, links chosen by a person stay):
--   begin;
--   update public.erp_income_jobs set project_id = null where project_linked_by_job;
--   drop trigger if exists income_job_link on public.erp_income_jobs;
--   drop trigger if exists erp_projects_job_link on public.erp_projects;
--   drop trigger if exists erp_projects_job_unlink on public.erp_projects;
--   drop trigger if exists erp_projects_job_fill on public.erp_projects;
--   drop function if exists public.erp_job_history(text), public.erp_job_link_all(), public.erp_projects_job_link(),
--     public.erp_income_job_link(), public.erp_job_project(text), public.erp_projects_job_fill();
--   drop index if exists public.erp_po_history_job_keys_idx, public.erp_projects_job_no_key;
--   alter table public.erp_income_jobs drop column if exists project_linked_by_job;
--   alter table public.erp_projects drop constraint if exists erp_projects_job_no_won,
--     drop constraint if exists erp_projects_job_no_format, drop column if exists job_no;
--   drop function if exists public.erp_job_keys(text), public.erp_job_key(text);
--   commit;
