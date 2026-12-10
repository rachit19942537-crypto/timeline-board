create table public.erp_timeline_order (
  task_id uuid primary key references public.tasks(id) on delete cascade,
  position double precision not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.erp_timeline_order enable row level security;
revoke all on public.erp_timeline_order from anon, public;
grant select,insert,update,delete on public.erp_timeline_order to authenticated;
create policy timeline_order_read on public.erp_timeline_order for select to authenticated
  using ((select public.erp_my_role()) is not null);
create policy timeline_order_insert on public.erp_timeline_order for insert to authenticated
  with check ((select public.erp_my_role()) in ('admin','manager','staff'));
create policy timeline_order_update on public.erp_timeline_order for update to authenticated
  using ((select public.erp_my_role()) in ('admin','manager','staff'))
  with check ((select public.erp_my_role()) in ('admin','manager','staff'));
create policy timeline_order_delete on public.erp_timeline_order for delete to authenticated
  using ((select public.erp_my_role()) in ('admin','manager','staff'));

-- One call per drop, including moves between categories. A filtered board still sends the entire destination lane.
create function public.erp_timeline_reorder(p_kind text,p_ids uuid[],p_lane uuid,p_task uuid,p_from uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare members uuid[];
begin
  if not coalesce(public.erp_my_role() in ('admin','manager','staff'),false) then
    raise exception 'not_allowed' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('erp_timeline_reorder'));
  if p_kind='reset' then
    delete from public.erp_timeline_order o using public.tasks t where t.id=o.task_id and t.category_id is not distinct from p_lane;
    return;
  elsif p_kind='categories' then
    select array_agg(id order by id) into members from public.categories;
  elsif p_kind='tasks' then
    perform 1 from public.tasks where id=p_task and category_id is not distinct from p_from for update;
    if not found then raise exception 'รายการเปลี่ยนแล้ว กรุณาโหลดใหม่'; end if;
    if p_lane is distinct from p_from then update public.tasks set category_id=p_lane where id=p_task; end if;
    select array_agg(id order by id) into members from public.tasks where category_id is not distinct from p_lane;
  else raise exception 'invalid operation'; end if;
  if members is distinct from (select array_agg(id order by id) from unnest(p_ids) ids(id))
    then raise exception 'รายการเปลี่ยนแล้ว กรุณาโหลดใหม่'; end if;
  if p_kind='categories' then
    update public.categories c set sort_order=x.pos from unnest(p_ids) with ordinality x(id,pos)
     where c.id=x.id and c.sort_order is distinct from x.pos;
  else
    insert into public.erp_timeline_order as o(task_id,position,updated_by)
    select id,pos,auth.uid() from unnest(p_ids) with ordinality x(id,pos)
    on conflict(task_id) do update set position=excluded.position,updated_at=now(),updated_by=excluded.updated_by
    where o.position is distinct from excluded.position;
  end if;
end $$;
revoke all on function public.erp_timeline_reorder(text,uuid[],uuid,uuid,uuid) from public,anon;
grant execute on function public.erp_timeline_reorder(text,uuid[],uuid,uuid,uuid) to authenticated;

do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime' and not puballtables)
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime'
                    and schemaname='public' and tablename='erp_timeline_order') then
    alter publication supabase_realtime add table public.erp_timeline_order;
  end if;
end $$;
