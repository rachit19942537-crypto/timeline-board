begin;
select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.erp_users where name='dev-admin'),true);
set local role authenticated;
insert into public.erp_price_catalog(code,name) values ('TEST35JOB','Old');
insert into public.erp_price_contracts(id,product) values ('C9351','TEST35JOB'),('C9352','TEST35JOB');
insert into public.erp_price_items(id,contract_id,catalog_code,name,price_total) values
 ('IT93501','C9351','TEST35JOB','Old',11),('IT93502','C9352','TEST35JOB','Other',22);
do $$ declare v timestamptz; ops jsonb; begin
 select updated_at into v from public.erp_price_contracts where id='C9351';
 ops:='[{"code":"TEST35JOB","old_name":"Old","name":"New","expected":{"IT93501":{"name":"Old","spec":""},"IT93502":{"name":"Other","spec":""}}}]';
 begin
   perform public.erp_price_save_contract_rename('{"id":"C9351"}','{}',v,ops);
   raise exception 'invalid item list accepted';
 exception when raise_exception then if sqlerrm<>'items must be a list' then raise; end if; end;
 if (select name from public.erp_price_catalog where code='TEST35JOB')<>'Old' then raise exception 'partial rename'; end if;
 perform public.erp_price_save_contract_rename('{"id":"C9351"}','[{"catalog_code":"TEST35JOB","name":"New","price_total":11}]',v,ops);
 if (select count(*) from public.erp_price_items where catalog_code='TEST35JOB' and name='New')<>2 or
    (select name from public.erp_price_catalog where code='TEST35JOB')<>'New' or
    (select sum(price_total) from public.erp_price_items where catalog_code='TEST35JOB')<>33 then raise exception 'rename failed'; end if;
end $$;
rollback;
