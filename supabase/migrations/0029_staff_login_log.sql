-- Staff name on each login account, and the access log (who came in, when, from where).
--
--   erp_users.staff_name, position   the real name and the job title of the person behind a login name. Both may be
--                                    empty: the screens then show the login name. Written only through the erp-auth
--                                    function (admin), like every other column of erp_users.
--   erp_access_log                   one row per sign-in attempt, sign-out and account event. Written only by the
--                                    erp-auth function (service role). A browser can never insert, change or delete a
--                                    row: RLS is on and there is no write policy and no write grant. Only an
--                                    administrator can read it. A PIN is never stored, right or wrong.
--   erp_auth_verify                  same checks, same lock (5 wrong tries = 15 minutes), same answer to the caller.
--                                    New: the answer also says, for the log only, why a sign-in failed ("log") and,
--                                    when the PIN was right, the staff name and position. erp-auth does not pass
--                                    "log" on to the browser: an unknown name and a wrong PIN still look the same.
--   erp_access_last_logins()         last successful sign-in per account (administrators only)
--   erp_access_log_purge(days)       deletes rows older than `days` (default 365, never less than 90). For an
--                                    administrator or the SQL editor. No schedule is set up here.
--
-- Idempotent: safe to run again. Timeline tables (tasks, categories) are not touched.

begin;

alter table public.erp_users
  add column if not exists staff_name text not null default '',
  add column if not exists position text not null default '';
alter table public.erp_users
  drop constraint if exists erp_users_staff_name_check,
  add constraint erp_users_staff_name_check check (length(staff_name) <= 120 and length(position) <= 120);
comment on column public.erp_users.staff_name is 'real name of the person; empty = show the login name (0029)';
comment on column public.erp_users.position is 'job title, optional (0029)';

create table if not exists public.erp_access_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  event      text not null,
  -- the account the event is about; null when the typed name is no account
  user_id    uuid references public.erp_users(id) on delete set null,
  -- the login name as typed (sign-in attempts) or as it was at that time (other events)
  login_name text not null default '',
  -- who did it, when that is somebody else (an administrator resetting a PIN, creating or editing an account)
  actor_id   uuid references public.erp_users(id) on delete set null,
  -- short plain note such as the list of changed fields; never a PIN
  detail     text not null default '',
  agent      text not null default ''
);
alter table public.erp_access_log
  drop constraint if exists erp_access_log_event_check,
  add constraint erp_access_log_event_check check (event in (
    'login_ok', 'login_bad_pin', 'login_unknown', 'login_locked', 'login_inactive', 'logout',
    'pin_changed', 'pin_change_failed', 'pin_reset', 'user_created', 'user_updated', 'setup')),
  drop constraint if exists erp_access_log_size_check,
  add constraint erp_access_log_size_check check (
    length(login_name) <= 60 and length(detail) <= 300 and length(agent) <= 120);
-- The address (IP) of the caller is not kept: the log is about the account only (owner, 2026-12-07).
alter table public.erp_access_log drop column if exists ip;
create index if not exists erp_access_log_at_idx on public.erp_access_log (at desc, id desc);
create index if not exists erp_access_log_user_idx on public.erp_access_log (user_id, at desc);
create index if not exists erp_access_log_event_idx on public.erp_access_log (event, at desc);

alter table public.erp_access_log enable row level security;
drop policy if exists "erp access log read" on public.erp_access_log;
create policy "erp access log read" on public.erp_access_log for select to authenticated
  using ((select public.erp_my_role()) = 'admin');
revoke all on table public.erp_access_log from public, anon, authenticated, service_role;
grant select on table public.erp_access_log to authenticated;
grant select, insert on table public.erp_access_log to service_role;

-- Service-role only, as before. The checks and the lock are unchanged from 0006; added: "log" on every failure,
-- "user_id" where an account was found, and the staff name on success.
create or replace function public.erp_auth_verify(p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.erp_users; s public.erp_user_secrets; n int;
begin
  select * into u from public.erp_users where lower(name) = lower(btrim(p_name));
  if not found or not u.active then
    perform extensions.crypt(coalesce(p_pin, ''), extensions.gen_salt('bf', 10));
    return jsonb_build_object('ok', false, 'reason', 'invalid',
      'log', case when u.id is null then 'login_unknown' else 'login_inactive' end, 'user_id', u.id);
  end if;
  select * into s from public.erp_user_secrets where user_id = u.id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid', 'log', 'login_bad_pin', 'user_id', u.id);
  end if;
  if s.locked_until is not null and s.locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', s.locked_until,
      'log', 'login_locked', 'user_id', u.id);
  end if;
  if s.pin_hash = extensions.crypt(coalesce(p_pin, ''), s.pin_hash) then
    update public.erp_user_secrets set failed_attempts = 0, locked_until = null where user_id = u.id;
    return jsonb_build_object('ok', true, 'user_id', u.id, 'name', u.name, 'role', u.role,
                              'staff_name', u.staff_name, 'position', u.position,
                              'email', s.auth_email, 'password', s.auth_password);
  end if;
  n := s.failed_attempts + 1;
  if n >= 5 then
    update public.erp_user_secrets set failed_attempts = 0, locked_until = now() + interval '15 minutes' where user_id = u.id;
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', now() + interval '15 minutes',
      'log', 'login_locked', 'user_id', u.id, 'detail', 'ใส่ PIN ผิดครบ 5 ครั้ง ล็อก 15 นาที');
  end if;
  update public.erp_user_secrets set failed_attempts = n where user_id = u.id;
  return jsonb_build_object('ok', false, 'reason', 'invalid', 'tries_left', 5 - n,
    'log', 'login_bad_pin', 'user_id', u.id);
end $$;
revoke all on function public.erp_auth_verify(text, text) from public, anon, authenticated;
grant execute on function public.erp_auth_verify(text, text) to service_role;

-- Last successful sign-in of every account, for the page ผู้ใช้ระบบ. Invoker: the read rule of the log applies, so
-- anybody but an administrator gets nothing.
create or replace function public.erp_access_last_logins() returns table (user_id uuid, last_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select l.user_id, max(l.at) from public.erp_access_log l
  where l.event in ('login_ok', 'setup') and l.user_id is not null group by l.user_id;
$$;

-- Retention. Deletes rows older than p_keep_days and answers how many. An administrator (or the SQL editor / a
-- scheduled job running as the service role) may call it; 90 days is the least that can be kept.
create or replace function public.erp_access_log_purge(p_keep_days integer default 365) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  -- a signed-in person (a JWT with a user) must be an administrator; the service role and the SQL editor have no user
  if (select auth.uid()) is not null and coalesce((select public.erp_my_role()), '') <> 'admin' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_keep_days is null or p_keep_days < 90 then
    raise exception 'keep_days_too_short' using errcode = '22023';
  end if;
  delete from public.erp_access_log where at < now() - make_interval(days => p_keep_days);
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.erp_access_last_logins(), public.erp_access_log_purge(integer)
  from public, anon, authenticated, service_role;
grant execute on function public.erp_access_last_logins() to authenticated;
grant execute on function public.erp_access_log_purge(integer) to authenticated, service_role;

commit;

-- Check after the run:
--   select count(*) from public.erp_access_log;                       -- 0 until the new erp-auth is deployed
--   select name, staff_name, position from public.erp_users order by name;
-- The old erp-auth bundle keeps working with this migration (it ignores the new keys), and the new bundle keeps
-- working without it except that nothing is logged and no staff name is shown: either order of rollout is safe.
--
-- Suggested schedule for the retention (not set up here), with pg_cron:
--   select cron.schedule('erp-access-log-purge', '15 20 * * 0', $$select public.erp_access_log_purge(365)$$);
--
-- Rollback (the log and the staff names are lost: export both first):
--   begin;
--   drop function if exists public.erp_access_log_purge(integer), public.erp_access_last_logins();
--   drop table if exists public.erp_access_log;
--   alter table public.erp_users drop constraint if exists erp_users_staff_name_check,
--     drop column if exists staff_name, drop column if exists position;
--   -- then run the definition of public.erp_auth_verify from 0006_erp_hardening.sql again
--   commit;
