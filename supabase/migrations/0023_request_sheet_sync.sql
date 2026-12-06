-- Sync grants are deliberately separate from the interactive request editor.
begin;
alter table public.erp_quotation_requests
  add column if not exists sheet_received_at timestamptz,
  add column if not exists sheet_opened_at timestamptz;

create table if not exists public.erp_request_sync_state (
  singleton boolean primary key default true check(singleton),
  started_at timestamptz, lease uuid, last_success timestamptz,
  last_count integer, result jsonb, error_code text
);
insert into public.erp_request_sync_state(singleton) values(true) on conflict do nothing;
alter table public.erp_request_sync_state enable row level security;
create or replace function public.erp_request_menu_access() returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select from public.erp_users where auth_user_id=(select auth.uid()) and active and
    (role='admin' or ((menu_groups is null or 'quotation'=any(menu_groups))
    and not ('quotation/requests'=any(coalesce(menu_hidden,'{}'))))));
$$;
drop policy if exists sync_read on public.erp_request_sync_state;
create policy sync_read on public.erp_request_sync_state for select to authenticated using ((select public.erp_request_menu_access()));
revoke all on public.erp_request_sync_state from public,anon,authenticated,service_role;
grant select(singleton,started_at,last_success,result,error_code) on public.erp_request_sync_state to authenticated;

-- Durable ownership list; never adopt a local/demo row merely because its id matches.
create table if not exists public.erp_request_sheet_ids (
  id text primary key references public.erp_quotation_requests(id) on delete cascade
);
alter table public.erp_request_sheet_ids enable row level security;
revoke all on public.erp_request_sheet_ids from public,anon,authenticated,service_role;
insert into public.erp_request_sheet_ids
 select r.id from public.erp_quotation_requests r join public.erp_quotation_import_log l
 on l.kind='requests' and l.source_id=r.id
 where jsonb_typeof(l.source_data->'sheet')='object' and r.sheet_row>0
 on conflict do nothing;

create or replace function public.erp_request_sync_begin() returns uuid
language plpgsql security definer set search_path='' as $$
declare ticket uuid;
begin
  update public.erp_request_sync_state set lease=gen_random_uuid(), started_at=clock_timestamp()
  where singleton and (started_at is null or started_at < now()-interval '90 seconds')
  returning lease into ticket;
  return ticket;
end $$;

create or replace function public.erp_request_sync_finish(ticket uuid, payload jsonb, failure text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare state public.erp_request_sync_state; n integer; baseline integer; missing integer;
  added integer:=0; changed integer:=0; item jsonb; s jsonb; k text;
  prev public.erp_quotation_requests; summary jsonb;
begin
  select * into strict state from public.erp_request_sync_state where singleton for update;
  if ticket is null or state.lease is distinct from ticket then raise exception 'expired'; end if;
  if failure is null then
    begin
      if jsonb_typeof(payload) is distinct from 'array' then raise exception 'format'; end if;
      n:=jsonb_array_length(payload);
      if n>10000 then raise exception 'limit'; end if;
      select count(*) into baseline from public.erp_request_sheet_ids;
      if n=0 or n < 0.8*coalesce(state.last_count,baseline) then raise exception 'drop'; end if;
      select count(*) into missing from public.erp_request_sheet_ids ids where not exists
        (select from jsonb_array_elements(payload) x where x->>'key'=ids.id);
      if (select count(distinct x->>'key') from jsonb_array_elements(payload) x) <> n then raise exception 'identity'; end if;
      for item in select value from jsonb_array_elements(payload) loop
        k:=item->>'key'; s:=item->'sheet';
        select * into prev from public.erp_quotation_requests where id=k for update;
        if found then
          if not exists(select from public.erp_request_sheet_ids where id=k) then raise exception 'identity'; end if;
          -- A repeated ID is tied to physical sheet rows by the legacy import.
          if prev.sheet_row<>(s->>'row')::integer and exists(
            select from public.erp_quotation_requests r join public.erp_request_sheet_ids ids using(id)
            where r.id<>k and r.sheet_data->>'id'=s->>'id') then raise exception 'identity'; end if;
          if not (coalesce(prev.sheet_data,'{}') @> s) then
            update public.erp_quotation_requests set sheet_row=(s->>'row')::integer,
              customer=case when prev.sheet_data->>'customer' is distinct from s->>'customer' then s->>'customer' else prev.customer end,
              contact=case when prev.sheet_data->>'contact' is distinct from s->>'contact' then s->>'contact' else prev.contact end,
              product=case when prev.sheet_data->>'product' is distinct from s->>'product' then s->>'product' else prev.product end,
              spec=case when prev.sheet_data->>'spec' is distinct from s->>'spec' then s->>'spec' else prev.spec end,
              due=case when prev.sheet_data->>'due' is distinct from s->>'due' then s->>'due' else prev.due end,
              channel=case when prev.sheet_data->>'channel' is distinct from s->>'channel' then s->>'channel' else prev.channel end,
              qty=case when prev.sheet_data->>'qty' is distinct from s->>'qty' then s->>'qty' else prev.qty end,
              budget=case when prev.sheet_data->>'budget' is distinct from s->>'budget' then s->>'budget' else prev.budget end,
              fiscal_year=case when prev.sheet_data->>'fiscalYear' is distinct from s->>'fiscalYear' then s->>'fiscalYear' else prev.fiscal_year end,
              note=case when prev.sheet_data->>'note' is distinct from s->>'note' then s->>'note' else prev.note end,
              mode=case when prev.sheet_data->>'mode' is distinct from s->>'mode' then s->>'mode' else prev.mode end,
              sheet_data=coalesce(sheet_data,'{}') || s where id=k;
            changed:=changed+1;
          end if;
        else
          insert into public.erp_quotation_requests(id,sheet_row,customer,contact,product,spec,due,channel,qty,budget,fiscal_year,note,mode,sheet_data,sheet_received_at)
          values(k,(s->>'row')::integer,s->>'customer',s->>'contact',s->>'product',s->>'spec',s->>'due',s->>'channel',s->>'qty',s->>'budget',s->>'fiscalYear',s->>'note',s->>'mode',
            jsonb_build_object('status','','price','','address','','attention','','prices',jsonb_build_object('SWE','','BDS','','SEI','','SH',''),'quoteNo','','pdf','') || s,now());
          insert into public.erp_request_sheet_ids values(k);
          added:=added+1;
        end if;
      end loop;
      summary:=jsonb_build_object('added',added,'updated',changed,'unchanged',n-added-changed,'missing',missing,'batch_at',now(),'at',clock_timestamp());
      update public.erp_request_sync_state set last_success=clock_timestamp(),last_count=n,result=summary,error_code=null,lease=null where singleton;
      return summary;
    exception when others then
      failure:=case when sqlerrm in ('limit','drop','identity','format') then sqlerrm else 'database' end;
    end;
  end if;
  failure:=case when failure in ('limit','drop','identity','format','headers','config','google_denied','google_export','database','timeout') then failure else 'sync_failed' end;
  update public.erp_request_sync_state set error_code=failure,lease=null where singleton;
  return jsonb_build_object('error',failure);
end $$;

-- A handled request stays seen even when its quotation is later moved to trash.
create or replace function public.erp_request_seen_on_work() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='erp_quotations' then
    if new.request_id is not null and new.deleted_at is null then
      update public.erp_quotation_requests set sheet_opened_at=now()
      where id=new.request_id and sheet_received_at is not null and sheet_opened_at is null;
    end if;
  elsif new.sheet_received_at is not null and (new.done or new.status<>'') then
    new.sheet_opened_at:=coalesce(old.sheet_opened_at,now());
  end if;
  return new;
end $$;
drop trigger if exists request_seen on public.erp_quotations;
create trigger request_seen after insert or update of request_id,deleted_at on public.erp_quotations for each row execute function public.erp_request_seen_on_work();
drop trigger if exists request_seen on public.erp_quotation_requests;
create trigger request_seen before update of done,status on public.erp_quotation_requests for each row execute function public.erp_request_seen_on_work();

revoke all on function public.erp_request_menu_access(),public.erp_request_sync_begin(),public.erp_request_sync_finish(uuid,jsonb,text),public.erp_request_seen_on_work() from public,anon,authenticated,service_role;
grant execute on function public.erp_request_menu_access() to authenticated;
grant execute on function public.erp_request_sync_begin(),public.erp_request_sync_finish(uuid,jsonb,text) to service_role;
commit;

-- Rollback: first unschedule the job per docs/request-sheet-sync.md and revert the UI/function.
-- begin;
-- drop trigger request_seen on public.erp_quotations; drop trigger request_seen on public.erp_quotation_requests;
-- drop function public.erp_request_seen_on_work(), public.erp_request_sync_begin(), public.erp_request_sync_finish(uuid,jsonb,text);
-- drop table public.erp_request_sync_state,public.erp_request_sheet_ids; drop function public.erp_request_menu_access();
-- alter table public.erp_quotation_requests drop column sheet_received_at, drop column sheet_opened_at;
-- commit; Imported business rows remain intact.
