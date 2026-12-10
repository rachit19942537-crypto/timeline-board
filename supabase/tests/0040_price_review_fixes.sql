-- Rollback-only, run under a fictional ERP writer in the local fixture.
begin;
select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.erp_users where name='dev-admin'),true);
set local role authenticated;
do $$
declare receipt bigint; result jsonb; items jsonb; old_stamp timestamptz;
begin
 if has_table_privilege('authenticated','public.erp_price_merge_receipts','insert,update,delete') then
   raise exception 'receipts writable'; end if;
 insert into public.erp_price_contracts(id,product) values
   ('C994001','P1'),('C994002','P2'),('C994003','P1'),('C994004','P1');
 insert into public.erp_price_items(id,contract_id,catalog_code,name,spec,price_total) values
   ('IT994001','C994001','','Cable','A / X',10),('IT994002','C994002','','Cable','B / Y',20),
   ('IT994003','C994003','n:Cable','Cable','C / Z',30),('IT994004','C994004','D','Other','D / Q',40);
 result:=public.erp_price_edit_row_text('','Cable','{"name":"Wire"}','{"IT994001":{"name":"Cable","spec":"A / X"}}');
 if (select name from public.erp_price_items where id='IT994002')<>'Cable' or
    (select name from public.erp_price_items where id='IT994003')<>'Cable' then raise exception 'wrong scope'; end if;
 if public.erp_price_row_key('n:Cable','Cable')=public.erp_price_row_key('','Cable') then raise exception 'key collision'; end if;
 begin perform public.erp_price_edit_row_text('','Wire',jsonb_build_object('name',chr(9)),'{"IT994001":{"name":"Wire","spec":"A / X"}}');
   raise exception 'accepted whitespace'; exception when raise_exception then if sqlerrm='accepted whitespace' then raise; end if; end;
 begin perform public.erp_price_save_contract('{"id":"C994001"}',null,null); raise exception 'accepted missing stamp';
 exception when raise_exception then if sqlerrm<>'changed_elsewhere' then raise; end if; end;
 items:=public.erp_price_merge_snapshot(array['D','n:Wire']);
 receipt:=public.erp_price_merge_rows('n:Wire','IT994004',null,items);
 perform public.erp_price_undo_merge(receipt);
 if (select name from public.erp_price_items where id='IT994001')<>'Wire' then raise exception 'undo failed'; end if;
 receipt:=public.erp_price_merge_rows('n:Wire','IT994004',null,items);
 select updated_at into old_stamp from public.erp_price_contracts where id='C994001';
 begin perform public.erp_price_save_contract('{"id":"C994001"}',null,old_stamp-interval '1 second');
   raise exception 'accepted stale stamp';
 exception when raise_exception then if sqlerrm<>'changed_elsewhere' then raise; end if; end;
 -- A legitimate line replacement may put back the same id and exactly the same fields.
 with removed as (delete from public.erp_price_items where id='IT994001' returning id,contract_id,catalog_code,name,spec,price_total)
 insert into public.erp_price_items(id,contract_id,catalog_code,name,spec,price_total) select * from removed;
 begin perform public.erp_price_undo_merge(receipt); raise exception 'undo accepted stale item';
 exception when raise_exception then if sqlerrm='undo accepted stale item' then raise; end if; end;
 perform public.erp_price_delete_contract('C994001');
 begin perform public.erp_price_undo_merge(receipt); raise exception 'undo restored deleted job';
 exception when raise_exception then if sqlerrm='undo restored deleted job' then raise; end if; end;
 if public.erp_price_order_valid('[3]') or public.erp_price_order_valid('bad') or not public.erp_price_order_valid('["ok"]') then raise exception 'invalid order validation'; end if;
 if public.erp_price_patch_spec('A / Y','{"brand":"B"}')<>'B / Y' or
    public.erp_price_patch_spec('A / X','{"brand":"B"}')<>'B / X' then raise exception 'lost model'; end if;
end $$;
do $$
declare lane uuid; a uuid; b uuid; seen jsonb;
begin
 insert into public.categories(name) values('0040 fictional lane') returning id into lane;
 insert into public.tasks(category_id,title,start_date,end_date) values(lane,'A',current_date,current_date) returning id into a;
 insert into public.tasks(category_id,title,start_date,end_date) values(lane,'B',current_date,current_date) returning id into b;
 seen:=jsonb_build_object(a,null,b,null);
 perform public.erp_timeline_reorder_checked('tasks',array[b,a],lane,b,lane,seen);
 begin perform public.erp_timeline_reorder_checked('tasks',array[a,b],lane,a,lane,seen);
   raise exception 'accepted stale order';
 exception when raise_exception then if sqlerrm not like 'ลำดับเปลี่ยนแล้ว%' then raise; end if; end;
end $$;
rollback;
