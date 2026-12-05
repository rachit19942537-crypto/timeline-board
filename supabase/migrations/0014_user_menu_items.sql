-- Menu visibility preferences. Existing role grants and row policies are unchanged.
begin;

alter table public.erp_users add column if not exists menu_hidden text[];

create or replace function public.erp_clear_admin_menu_hidden()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.role = 'admin' then new.menu_hidden := null; end if;
  return new;
end;
$$;
revoke all on function public.erp_clear_admin_menu_hidden() from public, anon, authenticated;
drop trigger if exists erp_clear_admin_menu_hidden on public.erp_users;
create trigger erp_clear_admin_menu_hidden before insert or update of role, menu_hidden
on public.erp_users for each row execute function public.erp_clear_admin_menu_hidden();

create or replace function public.erp_set_user_menu_items(p_user uuid, p_groups text[], p_hidden text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  target_role text;
  allowed_groups text[];
  hidden_items text[];
begin
  if public.erp_my_role() is distinct from 'admin' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select role into target_role from public.erp_users where id = p_user for update;
  if not found then raise exception 'not_found'; end if;
  if target_role = 'admin' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- Check key shape so a new nav group or route needs no database migration.
  if coalesce(cardinality(p_groups), 0) > 128 or exists (
    select 1 from unnest(p_groups) as g(key)
    where key is null or lower(btrim(key)) !~ '^[a-z][a-z0-9-]{0,63}$'
  ) then
    raise exception 'invalid_menu_groups' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_hidden), 0) > 512 or exists (
    select 1 from unnest(p_hidden) as h(key)
    where key is null or lower(btrim(key)) !~ '^[a-z][a-z0-9-]{0,63}/[a-z][a-z0-9-]{0,63}$'
  ) then
    raise exception 'invalid_menu_items' using errcode = '22023';
  end if;
  if p_groups is not null then
    select array(select distinct lower(btrim(key)) from unnest(p_groups) as g(key) order by 1)
      into allowed_groups;
  end if;
  if p_hidden is not null then
    select array(select distinct lower(btrim(key)) from unnest(p_hidden) as h(key) order by 1)
      into hidden_items;
  end if;

  update public.erp_users set menu_groups = allowed_groups, menu_hidden = hidden_items where id = p_user;
end;
$$;
revoke all on function public.erp_set_user_menu_items(uuid,text[],text[]) from public, anon, authenticated;
grant execute on function public.erp_set_user_menu_items(uuid,text[],text[]) to authenticated;
notify pgrst, 'reload schema';
commit;

-- Rollback (the 0009 group selections are retained):
-- drop function if exists public.erp_set_user_menu_items(uuid,text[],text[]);
-- drop trigger if exists erp_clear_admin_menu_hidden on public.erp_users;
-- drop function if exists public.erp_clear_admin_menu_hidden();
-- alter table public.erp_users drop column if exists menu_hidden;
-- notify pgrst, 'reload schema';
