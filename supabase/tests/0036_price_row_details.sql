begin;
select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.erp_users where name='dev-admin'),true);
set local role authenticated;
insert into public.erp_price_catalog(code,name,brand) values('QA36','Item','Old');
insert into public.erp_price_contracts(id,product) values ('C9361','TEST36'),('C9362','TEST36'),('C9363','TEST36'),('C9364','TEST36');
insert into public.erp_price_items(id,contract_id,catalog_code,name,spec,qty,price_unit,price_total,note) values
 ('IT93601','C9361','QA36','Item','',2,10,20,'keep'),('IT93602','C9362','QA36','Item','A / B',2,10,20,'keep'),
 ('IT93603','C9363','QA36','Item','Plain text',2,10,20,'keep');
do $$ declare snapshot jsonb; stamps jsonb; contract_items jsonb; begin
 select jsonb_object_agg(id,jsonb_build_object('name',name,'spec',spec)) into snapshot from public.erp_price_items where catalog_code='QA36';
 stamps:=public.erp_price_edit_row_details('QA36','Item','{"spec":"Acme / M/2"}',snapshot);
 if (select count(*) from public.erp_price_items where catalog_code='QA36' and spec='Acme / M/2' and qty=2 and price_total=20 and note='keep')<>3
 or (select brand from public.erp_price_catalog where code='QA36')<>'Acme'
 or exists(select 1 from public.erp_price_items where contract_id='C9364') then raise exception 'mixed group or missing job changed incorrectly'; end if;
 begin
  perform public.erp_price_edit_row_details('QA36','Item','{"spec":"Oops"}',snapshot);
  raise exception 'stale accepted';
 exception when raise_exception then if sqlerrm='stale accepted' then raise; end if; end;
 contract_items := '[{"name":"Item","catalog_code":"QA36","spec":"Acme / M/2","qty":2,"price_unit":11,"price_total":22,"note":"keep"}]';
 perform public.erp_price_save_contract('{"id":"C9361"}',contract_items,(stamps->>'C9361')::timestamptz);
 select jsonb_object_agg(id,jsonb_build_object('name',name,'spec',spec)) into snapshot from public.erp_price_items where catalog_code='QA36';
 perform public.erp_price_save_contract_rename('{"id":"C9362"}',
 '[{"name":"Item","catalog_code":"QA36","spec":"","qty":2,"price_unit":10,"price_total":20,"note":"keep"}]',
 (stamps->>'C9362')::timestamptz,jsonb_build_array(jsonb_build_object('code','QA36','old_name','Item','spec','','expected',snapshot)));
 if exists(select 1 from public.erp_price_items where catalog_code='QA36' and spec<>'')
 or (select brand from public.erp_price_catalog where code='QA36')<>'' then raise exception 'clear failed'; end if;
end $$;
insert into public.erp_price_catalog(code,name,brand) values ('QA36N','Legacy QA36','Old');
insert into public.erp_price_items(id,contract_id,catalog_code,name,spec) values
 ('IT93691','C9361','','Legacy QA36','Plain'),('IT93692','C9362','','Legacy QA36','');
select public.erp_price_edit_row_details('','Legacy QA36','{"spec":"/ Model only"}',
 '{"IT93691":{"name":"Legacy QA36","spec":"Plain"},"IT93692":{"name":"Legacy QA36","spec":""}}');
do $$ begin
 if (select count(*) from public.erp_price_items where name='Legacy QA36' and spec='/ Model only')<>2
 or (select brand from public.erp_price_catalog where code='QA36N')<>'' then raise exception 'legacy row mismatch'; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.erp_users where name='dev-viewer'),true);
set local role authenticated;
do $$ begin
 perform public.erp_price_edit_row_details('QA36','Item','{"spec":"Forbidden"}','{}');
 raise exception 'viewer accepted';
exception when insufficient_privilege then null; end $$;
rollback;
