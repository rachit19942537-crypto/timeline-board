-- Navigation preferences only. Existing role policies remain the data boundary.
begin;
alter table public.erp_users add column if not exists menu_groups text[];

-- A promoted administrator should keep unrestricted navigation on future logins.
create or replace function public.erp_clear_admin_menu_groups()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.role = 'admin' then new.menu_groups := null; end if;
  return new;
end $$;
revoke all on function public.erp_clear_admin_menu_groups() from public, anon, authenticated;
drop trigger if exists erp_clear_admin_menu_groups on public.erp_users;
create trigger erp_clear_admin_menu_groups before insert or update of role, menu_groups
on public.erp_users for each row execute function public.erp_clear_admin_menu_groups();

-- 0001 already grants SELECT via its active-user directory policy and denies
-- client table writes. Do not give authenticated users direct UPDATE here.
create or replace function public.erp_set_user_menu_groups(p_user uuid, p_groups text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  target_role text;
  normalized text[];
begin
  if public.erp_my_role() is distinct from 'admin' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select role into target_role from public.erp_users where id = p_user for update;
  if not found then raise exception 'not_found'; end if;
  if p_groups is not null then
    if target_role = 'admin' then raise exception 'not_allowed' using errcode = '42501'; end if;
    select coalesce(array_agg(distinct lower(btrim(k)) order by lower(btrim(k))), '{}'::text[])
      into normalized from unnest(p_groups) as g(k);
    if array_position(normalized, null) is not null or not (normalized <@
      array['home','timeline','quotation','purchase','projects','finance','cost','master','settings','help']::text[]) then
      raise exception 'invalid_menu_groups' using errcode = '22023';
    end if;
  end if;
  update public.erp_users set menu_groups = normalized where id = p_user;
end $$;
revoke all on function public.erp_set_user_menu_groups(uuid,text[]) from public, anon, authenticated;
grant execute on function public.erp_set_user_menu_groups(uuid,text[]) to authenticated;
notify pgrst, 'reload schema';
commit;

-- Rollback: drop trigger erp_clear_admin_menu_groups on public.erp_users;
-- drop function public.erp_clear_admin_menu_groups(), public.erp_set_user_menu_groups(uuid,text[]);
-- alter table public.erp_users drop column menu_groups; notify pgrst, 'reload schema';
