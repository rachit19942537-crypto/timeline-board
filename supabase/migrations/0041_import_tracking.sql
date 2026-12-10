-- 0041: overseas order tracker ("ติดตามสั่งของต่างประเทศ", page purchase/tracking, menu สั่งซื้อต่างประเทศ).
-- One row per job of the owner's tracking sheet. A job walks through 11 fixed steps (erp/import-tracking.js),
-- from "a request came in" to "the goods are at the company". Most jobs have no purchase order yet, so this is
-- its own table and not erp_shipments (which needs an order).
--
-- Cost: there is no amount column. A job is linked to zero or more purchase orders (erp_import_job_pos) and its
-- cost is the sum of those orders, worked out by the page with the rule of the purchase pages (poBaht).
--
-- Rights (the purchase group, as the other purchase pages):
--   read   an active account that has the group "purchase" and has not had the page purchase/tracking hidden; admin always
--   write  the same, with role admin, manager or staff
--   trash  role admin or manager (soft delete: deleted_at)
-- The step, the state and the cancel reason of an existing job change only through erp_import_job_move().
-- Rows of the importer carry source_ref and updated_by null; the first change by a person sets updated_by,
-- and from then on the importer leaves the row alone.
-- Does not touch tasks, categories or any existing table.
begin;

create or replace function public.erp_import_tracking_access() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.erp_users u where u.auth_user_id = (select auth.uid()) and u.active
    and (u.role = 'admin' or ((u.menu_groups is null or 'purchase' = any (u.menu_groups))
      and not ('purchase/tracking' = any (coalesce(u.menu_hidden, '{}'::text[]))))));
$$;
create or replace function public.erp_import_tracking_write() returns boolean
language sql stable security invoker set search_path = '' as $$
  select public.erp_import_tracking_access() and coalesce(public.erp_my_role() in ('admin', 'manager', 'staff'), false);
$$;
revoke all on function public.erp_import_tracking_access(), public.erp_import_tracking_write() from public, anon;
grant execute on function public.erp_import_tracking_access(), public.erp_import_tracking_write() to authenticated, service_role;

create table if not exists public.erp_import_jobs (
  id uuid primary key default gen_random_uuid(),
  ref_no text not null default '',          -- quotation / invoice number of the maker, free text ("INV 900001")
  maker text not null default '',
  product text not null check (btrim(product) <> ''),
  job_no text not null default '',          -- our job number, when there is one
  -- active = at step 1-11; unconfirmed = nobody confirmed the step (never guessed); cancelled = stopped, with a reason
  state text not null default 'active' check (state in ('active', 'unconfirmed', 'cancelled')),
  step smallint check (step between 1 and 11), -- a cancelled job keeps the step it had, so a restore puts it back
  cancel_reason text not null default '',
  -- the day the job passed each step; steps are skipped in real life, so any of them may be empty
  step1_date date, step2_date date, step3_date date, step4_date date, step5_date date, step6_date date,
  step7_date date, step8_date date, step9_date date, step10_date date, step11_date date,
  next_action text not null default '',
  owner_name text not null default '',      -- the person who follows the job, free text as in the sheet
  next_date date,                           -- next appointment
  contract_due date,                        -- delivery date of the contract
  tracking text not null default '',        -- tracking / AWB
  note text not null default '',            -- entries separated by " | "
  sheet_updated date,                       -- "last update" as written in the sheet
  source_ref text unique,                   -- import-tracking:<sha1>; null for a job typed in the ERP
  step_changed_at timestamptz,
  step_changed_by uuid references public.erp_users(id) on delete set null,
  created_by uuid references public.erp_users(id) on delete set null,
  updated_by uuid references public.erp_users(id) on delete set null, -- last person who changed it; null = untouched import
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,                   -- soft delete (trash)
  constraint erp_import_jobs_step_state check (
    (state = 'active' and step is not null) or (state = 'unconfirmed' and step is null) or state = 'cancelled'),
  constraint erp_import_jobs_reason check (state = 'cancelled' or cancel_reason = '')
);
create index if not exists erp_import_jobs_state_idx on public.erp_import_jobs (state, step) where deleted_at is null;

-- A job has any number of purchase orders; a purchase order belongs to at most one job.
create table if not exists public.erp_import_job_pos (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.erp_import_jobs(id) on delete cascade,
  po_id uuid not null references public.erp_purchase_orders(id) on delete cascade,
  created_by uuid references public.erp_users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint erp_import_job_pos_one_job unique (po_id)
);
create index if not exists erp_import_job_pos_job_idx on public.erp_import_job_pos (job_id);

-- Tidy the text, stamp who and when, date the first step of a job typed in the ERP.
create or replace function public.erp_import_jobs_fill() returns trigger
language plpgsql set search_path = '' as $$
declare v_me uuid; v_key text;
begin
  new.ref_no := btrim(coalesce(new.ref_no, '')); new.maker := btrim(coalesce(new.maker, ''));
  new.product := btrim(coalesce(new.product, '')); new.job_no := btrim(coalesce(new.job_no, ''));
  new.cancel_reason := btrim(coalesce(new.cancel_reason, '')); new.next_action := btrim(coalesce(new.next_action, ''));
  new.owner_name := btrim(coalesce(new.owner_name, '')); new.tracking := btrim(coalesce(new.tracking, ''));
  new.note := btrim(coalesce(new.note, ''));
  if current_user = 'authenticated' then
    v_me := public.erp_my_id();
    if (new.deleted_at is not null or (tg_op = 'UPDATE' and old.deleted_at is not null))
      and coalesce(public.erp_my_role() not in ('admin', 'manager'), true) then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' then
      new.created_by := v_me; new.source_ref := null;
      new.step_changed_at := clock_timestamp(); new.step_changed_by := v_me;
      if new.state = 'active' and new.step is not null then
        v_key := 'step' || new.step || '_date';
        if (to_jsonb(new) ->> v_key) is null then
          new := jsonb_populate_record(new, jsonb_build_object(v_key, (now() at time zone 'Asia/Bangkok')::date));
        end if;
      end if;
    end if;
    new.updated_by := v_me;
  end if;
  if tg_op = 'INSERT' then new.created_at := coalesce(new.created_at, clock_timestamp()); end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;
revoke all on function public.erp_import_jobs_fill() from public, anon, authenticated;
drop trigger if exists erp_import_jobs_fill on public.erp_import_jobs;
create trigger erp_import_jobs_fill before insert or update on public.erp_import_jobs
  for each row execute function public.erp_import_jobs_fill();

-- Linking or unlinking a purchase order is a change made by a person: it marks the job as edited in the ERP.
create or replace function public.erp_import_job_pos_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := public.erp_my_id(); v_job uuid := case when tg_op = 'DELETE' then old.job_id else new.job_id end;
begin
  if v_me is null then return null; end if; -- the importer and the owner of the tables are not a person
  update public.erp_import_jobs set updated_by = v_me where id = v_job;
  if tg_op = 'INSERT' then update public.erp_import_job_pos set created_by = v_me where id = new.id; end if;
  return null;
end $$;
revoke all on function public.erp_import_job_pos_stamp() from public, anon, authenticated;
drop trigger if exists erp_import_job_pos_stamp on public.erp_import_job_pos;
create trigger erp_import_job_pos_stamp after insert or delete on public.erp_import_job_pos
  for each row execute function public.erp_import_job_pos_stamp();

-- The one way to change where a job stands.
--   p_to  '1' … '11'    move to that step (forward or back). The step gets p_date; without p_date it keeps the
--                       date it has, and a step without a date gets today (Thailand).
--         'unconfirmed' the step is not known
--         'cancelled'   stop the job; p_reason is required; the step it had is kept
--         'restore'     undo a cancel: back to the step it had (or to "unconfirmed" when it had none)
--   p_expected_updated_at  when given, the row must not have changed since it was read (else 'conflict')
create or replace function public.erp_import_job_move(
  p_id uuid, p_to text, p_date date default null, p_reason text default '', p_expected_updated_at timestamptz default null)
returns public.erp_import_jobs
language plpgsql security definer set search_path = '' as $$
declare v public.erp_import_jobs; v_me uuid := public.erp_my_id(); v_step integer;
  v_today date := (now() at time zone 'Asia/Bangkok')::date; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.erp_import_tracking_write() then raise exception 'not_allowed' using errcode = '42501'; end if;
  select * into v from public.erp_import_jobs where id = p_id for update;
  if not found or v.deleted_at is not null then raise exception 'not_found'; end if;
  if p_expected_updated_at is not null and v.updated_at <> p_expected_updated_at then
    raise exception 'conflict' using errcode = '40001';
  end if;
  if p_to ~ '^[0-9]{1,2}$' and p_to::integer between 1 and 11 then
    v_step := p_to::integer;
    execute format('update public.erp_import_jobs set state = ''active'', step = $1, cancel_reason = '''',
      %1$I = coalesce($2, %1$I, $3) where id = $4', 'step' || v_step || '_date') using v_step, p_date, v_today, p_id;
  elsif p_to = 'unconfirmed' then
    update public.erp_import_jobs set state = 'unconfirmed', step = null, cancel_reason = '' where id = p_id;
  elsif p_to = 'cancelled' then
    if v_reason = '' then raise exception 'reason_required'; end if;
    update public.erp_import_jobs set state = 'cancelled', cancel_reason = v_reason where id = p_id;
  elsif p_to = 'restore' then
    if v.state <> 'cancelled' then raise exception 'bad_status'; end if;
    update public.erp_import_jobs set state = case when step is null then 'unconfirmed' else 'active' end, cancel_reason = ''
      where id = p_id;
  else
    raise exception 'bad_status';
  end if;
  update public.erp_import_jobs set updated_by = v_me, step_changed_at = clock_timestamp(), step_changed_by = v_me
    where id = p_id returning * into v;
  return v;
end $$;
revoke all on function public.erp_import_job_move(uuid, text, date, text, timestamptz) from public, anon;
grant execute on function public.erp_import_job_move(uuid, text, date, text, timestamptz) to authenticated;

alter table public.erp_import_jobs enable row level security;
alter table public.erp_import_job_pos enable row level security;
revoke all on public.erp_import_jobs, public.erp_import_job_pos from public, anon, authenticated;
grant select, insert, update, delete on public.erp_import_jobs, public.erp_import_job_pos to service_role;
grant select on public.erp_import_jobs, public.erp_import_job_pos to authenticated;
-- a new job may start at any step; afterwards step, state and cancel_reason are not updatable columns
grant insert (id, ref_no, maker, product, job_no, state, step, cancel_reason,
    step1_date, step2_date, step3_date, step4_date, step5_date, step6_date, step7_date, step8_date, step9_date, step10_date, step11_date,
    next_action, owner_name, next_date, contract_due, tracking, note),
  update (ref_no, maker, product, job_no,
    step1_date, step2_date, step3_date, step4_date, step5_date, step6_date, step7_date, step8_date, step9_date, step10_date, step11_date,
    next_action, owner_name, next_date, contract_due, tracking, note, deleted_at)
  on public.erp_import_jobs to authenticated;
grant insert (id, job_id, po_id), delete on public.erp_import_job_pos to authenticated;

drop policy if exists import_jobs_read on public.erp_import_jobs;
create policy import_jobs_read on public.erp_import_jobs for select to authenticated
  using ((select public.erp_import_tracking_access()));
drop policy if exists import_jobs_insert on public.erp_import_jobs;
create policy import_jobs_insert on public.erp_import_jobs for insert to authenticated
  with check ((select public.erp_import_tracking_write()));
drop policy if exists import_jobs_update on public.erp_import_jobs;
create policy import_jobs_update on public.erp_import_jobs for update to authenticated
  using ((select public.erp_import_tracking_write())) with check ((select public.erp_import_tracking_write()));

drop policy if exists import_job_pos_read on public.erp_import_job_pos;
create policy import_job_pos_read on public.erp_import_job_pos for select to authenticated
  using ((select public.erp_import_tracking_access()));
drop policy if exists import_job_pos_insert on public.erp_import_job_pos;
create policy import_job_pos_insert on public.erp_import_job_pos for insert to authenticated
  with check ((select public.erp_import_tracking_write())
    and exists (select 1 from public.erp_import_jobs j where j.id = job_id and j.deleted_at is null));
drop policy if exists import_job_pos_delete on public.erp_import_job_pos;
create policy import_job_pos_delete on public.erp_import_job_pos for delete to authenticated
  using ((select public.erp_import_tracking_write()));

commit;

-- Rollback (after exporting the two tables if they hold data):
-- begin; drop table public.erp_import_job_pos; drop table public.erp_import_jobs;
-- drop function public.erp_import_job_move(uuid, text, date, text, timestamptz), public.erp_import_job_pos_stamp(),
--   public.erp_import_jobs_fill(), public.erp_import_tracking_write(), public.erp_import_tracking_access(); commit;
