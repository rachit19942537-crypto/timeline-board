-- All fixtures, prices and audit entries roll back together.
begin;
select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.erp_users where name='dev-admin'),true);
set local role authenticated;
insert into public.erp_price_catalog(code,name,brand) values ('QA34A','Old','Brand'),('QA34B','Target','B'),('QA34C','Mixed Case','C');
insert into public.erp_price_contracts(id,product) values ('C993401','TEST34'),('C993402','TEST34'),('C993403','TEST34');
insert into public.erp_price_items(id,contract_id,catalog_code,name,price_total) values
 ('IT993401','C993401','QA34A','Typo',18),('IT993402','C993402','QA34B','Target',33),
 ('IT993403','C993403','','mixed   case',8);
do $$
declare result jsonb; receipt bigint; old_version timestamptz;
begin
 select updated_at into old_version from public.erp_price_contracts where id='C993401';
 result:=public.erp_price_edit_row_text('QA34A','Typo','{"name":"Correct","spec":"Brand / Model"}',
   '{"IT993401":{"name":"Typo","spec":""}}');
 if result->>'_catalogCode' is distinct from 'QA34A' or
   (select (name,brand) from public.erp_price_catalog where code='QA34A')<>row('Correct'::text,'Brand'::text)
 then raise exception 'master not synchronized'; end if;
 begin
   perform public.erp_price_save_contract('{"id":"C993401"}','[]',old_version);
   raise exception 'stale same-user tab accepted';
 exception when raise_exception then if sqlerrm<>'changed_elsewhere' then raise; end if; end;
 result:=public.erp_price_edit_row_text('','mixed   case','{"name":"Legacy"}','{"IT993403":{"name":"mixed   case","spec":""}}');
 if result->>'_catalogCode' is distinct from 'QA34C' or
    (select name from public.erp_price_catalog where code='QA34C')<>'Legacy'
 then raise exception 'legacy lookup mismatch'; end if;
 receipt:=public.erp_price_merge_rows('QA34A','IT993402',null,public.erp_price_merge_snapshot(array['QA34A','QA34B']));
 if (select active from public.erp_price_catalog where code='QA34A') or
    (select price_total from public.erp_price_items where id='IT993401')<>18
 then raise exception 'retirement mismatch'; end if;
 perform public.erp_price_undo_merge(receipt);
 if not (select active from public.erp_price_catalog where code='QA34A') or
    (select name from public.erp_price_items where id='IT993401')<>'Correct'
 then raise exception 'undo mismatch'; end if;
 receipt:=public.erp_price_merge_rows('n:Legacy','IT993402',null,public.erp_price_merge_snapshot(array['n:Legacy','QA34B']));
 if (select active from public.erp_price_catalog where code='QA34C') then raise exception 'legacy catalog still active'; end if;
 perform public.erp_price_undo_merge(receipt);
 insert into public.erp_price_items(id,contract_id,catalog_code,name) values ('IT993404','C993403','QA34A','another job');
 receipt:=public.erp_price_merge_rows('QA34A','IT993402','C993401',public.erp_price_merge_snapshot(array['QA34A','QA34B']));
 if not (select active from public.erp_price_catalog where code='QA34A') then raise exception 'retired a used SKU'; end if;
 perform public.erp_price_undo_merge(receipt);
 -- A local override from either job editor changes only that job.
 result:=public.erp_price_save_contract('{"id":"C993401"}','[{"catalog_code":"QA34A","name":"Job alias","price_total":18}]',
   (select updated_at from public.erp_price_contracts where id='C993401'));
 if result->'items'->0->>'name' is distinct from 'Job alias' or
   (select name from public.erp_price_catalog where code='QA34A')<>'Correct' then raise exception 'incorrect scope'; end if;
end $$;
rollback;
