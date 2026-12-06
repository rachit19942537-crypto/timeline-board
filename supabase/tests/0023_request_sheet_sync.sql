-- Temporary PostgreSQL ONLY. Fixture transaction always rolls back.
begin;
do $$
declare t uuid; result jsonb; initial jsonb; changed jsonb; curr public.erp_quotation_requests;
begin
 insert into public.erp_quotation_requests(id,done,status,quote_no,pdf,mark_data,sheet_row,sheet_data)
 values('fixture-old',true,'handled','QT-test','test.pdf','{"done":true}',2,'{"id":"fixture-old","customer":"old","row":2}');
 insert into public.erp_request_sheet_ids values('fixture-old');
 insert into public.erp_quotation_requests(id,customer) values('fixture-local','local');
 initial:='[{"key":"fixture-old","sheet":{"id":"fixture-old","customer":"updated","row":2}},{"key":"fixture-new","sheet":{"id":"fixture-new","customer":"new","row":3}}]';
 t:=public.erp_request_sync_begin();
 if public.erp_request_sync_begin() is not null then raise exception 'second lease'; end if;
 result:=public.erp_request_sync_finish(t,initial);
 if not result @> '{"added":1,"updated":1,"unchanged":0,"missing":0}' then raise exception 'merge %',result; end if;
 select * into strict curr from public.erp_quotation_requests where id='fixture-old';
 if not curr.done or curr.status<>'handled' or curr.quote_no<>'QT-test' or curr.pdf<>'test.pdf'
 or curr.mark_data<>'{"done":true}' or curr.sheet_received_at is not null or curr.customer<>'updated' then raise exception 'handled state changed'; end if;
 update public.erp_request_sync_state set started_at=null;
 result:=public.erp_request_sync_finish(public.erp_request_sync_begin(),initial);
 if not result @> '{"added":0,"updated":0,"unchanged":2}' then raise exception 'repeat %',result; end if;
 update public.erp_quotation_requests set done=true where id='fixture-new';
 if not exists(select from public.erp_quotation_requests where id='fixture-new' and sheet_opened_at is not null) then raise exception 'unread'; end if;
 update public.erp_request_sync_state set started_at=null;
 result:=public.erp_request_sync_finish(public.erp_request_sync_begin(),initial-0);
 if result->>'error' is distinct from 'drop' then raise exception 'shrink %',result; end if;
 changed:=jsonb_set(initial,'{0,sheet,customer}','"should roll back"');
 changed:=jsonb_set(changed,'{1,key}','"fixture-local"');
 update public.erp_request_sync_state set started_at=null;
 result:=public.erp_request_sync_finish(public.erp_request_sync_begin(),changed);
 if result->>'error' is distinct from 'identity' or exists(select from public.erp_quotation_requests where customer='should roll back')
 or not exists(select from public.erp_quotation_requests where id='fixture-local' and customer='local') then raise exception 'collision %',result; end if;
 changed:=jsonb_set(initial,'{1,key}','"fixture-replacement"');
 changed:=jsonb_set(changed,'{1,sheet,id}','"fixture-replacement"');
 update public.erp_request_sync_state set started_at=null;
 result:=public.erp_request_sync_finish(public.erp_request_sync_begin(),changed);
 if not result @> '{"missing":1,"added":1}' or not exists(select from public.erp_quotation_requests where id='fixture-new' and done) then raise exception 'missing %',result; end if;
 -- A quotation created directly in the editor also consumes the badge.
 insert into public.erp_quotations(doc_no,request_id,status,manual_no) values('FIXTURE-Q','fixture-replacement','draft',true);
 if not exists(select from public.erp_quotation_requests where id='fixture-replacement' and sheet_opened_at is not null) then raise exception 'linked badge'; end if;
 update public.erp_request_sync_state set started_at=null;
 changed:=jsonb_set(changed,'{1,sheet,customer}','"silent edit"');
 result:=public.erp_request_sync_finish(public.erp_request_sync_begin(),changed);
 if not result @> '{"updated":1,"added":0}' or exists(
   select from public.erp_quotation_requests r where not r.done and r.status='' and r.sheet_received_at is not null
   and not exists(select from public.erp_quotations q where q.request_id=r.id and q.deleted_at is null)
 ) then raise exception 'handled request reappeared %',result; end if;
 if has_function_privilege('authenticated','public.erp_request_sync_finish(uuid,jsonb,text)','execute') or
 has_table_privilege('anon','public.erp_request_sync_state','select') then raise exception 'permissions'; end if;
end $$;

-- Replace the test auth shim only inside this disposable transaction.
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.request_uid',true),'')::uuid;
$$;
do $$
declare uid uuid:=gen_random_uuid();
begin
  insert into auth.users(id) values(uid);
  insert into public.erp_users(name,auth_user_id,role) values('fixture-sync-menu',uid,'viewer');
  perform set_config('test.request_uid',uid::text,true);
  if not public.erp_request_menu_access() then raise exception 'visible viewer'; end if;
  update public.erp_users set menu_hidden=array['quotation/requests'] where auth_user_id=uid;
  if public.erp_request_menu_access() then raise exception 'hidden route'; end if;
  update public.erp_users set role='staff',menu_hidden=null,menu_groups=array['finance'] where auth_user_id=uid;
  if public.erp_request_menu_access() then raise exception 'hidden group'; end if;
  update public.erp_users set role='admin' where auth_user_id=uid;
  if not public.erp_request_menu_access() then raise exception 'admin'; end if;
  insert into public.erp_users(name,role) values('fixture-other-admin','admin');
  update public.erp_users set active=false where auth_user_id=uid;
  if public.erp_request_menu_access() then raise exception 'inactive'; end if;
end $$;
rollback;
