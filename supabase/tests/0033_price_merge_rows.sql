begin;
select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.erp_users where name='dev-admin'),true);
set local role authenticated;
insert into public.erp_price_contracts(id,product,contract_no,fiscal_year) values
 ('C993301','QA33','TEST-A','2566'),('C993302','QA33','TEST-B','2567'),('C993303','QA33','TEST-C','2568');
insert into public.erp_price_items(id,contract_id,seq,catalog_code,name,spec,qty,price_unit,price_total) values
 ('IT993301','C993301',3,'QA33-W','Typo','custom',2,9,18),
 ('IT993302','C993302',2,'QA33-W','Typo','',3,11,33),
 ('IT993303','C993303',1,'QA33-T','Correct','standard',1,8,8);
insert into public.erp_price_lists(type,value,label) values ('roworder','QA33','["QA33-W","middle","QA33-T"]');
do $$
declare s jsonb; a text; b text; rid bigint; original text; mode int;
begin
 for mode in 1..3 loop
   a := case when mode=1 then 'QA33-W' else 'n:Typo' end;
   b := case when mode=3 then 'n:Correct' else 'QA33-T' end;
   update public.erp_price_items set catalog_code=case when mode=1 then 'QA33-W' else '' end
     where id in ('IT993301','IT993302');
   update public.erp_price_items set catalog_code=case when mode=3 then '' else 'QA33-T' end where id='IT993303';
   original:=jsonb_build_array(a,'middle',b)::text;
   update public.erp_price_lists set label=original where type='roworder' and value='QA33';
   s:=public.erp_price_merge_snapshot(array[a,b]);
   begin
     perform public.erp_price_merge_rows(a,'IT993303',null,'{}');
     raise exception 'stale accepted';
   exception when raise_exception then if sqlerrm not like 'ข้อมูลเปลี่ยนแล้ว%' then raise; end if; end;
   rid:=public.erp_price_merge_rows(a,'IT993303',null,s);
   if (select count(*) from public.erp_price_items where name='Correct' and id in ('IT993301','IT993302','IT993303'))<>3
      or (select (spec,qty,price_total,seq)<>('custom',2,18,3) from public.erp_price_items where id='IT993301')
      or (select (spec,qty,price_total,seq)<>('standard',3,33,2) from public.erp_price_items where id='IT993302')
      or (select label::jsonb<>jsonb_build_array('middle',b) from public.erp_price_lists where type='roworder' and value='QA33')
      then raise exception 'merge mismatch'; end if;
   perform public.erp_price_undo_merge(rid);
   if public.erp_price_merge_snapshot(array[a,b])<>s or
      (select label<>original from public.erp_price_lists where type='roworder' and value='QA33') then raise exception 'undo mismatch'; end if;
 end loop;
 rid:=public.erp_price_merge_rows(a,'IT993303','C993301',s);
 if (select name<>'Typo' from public.erp_price_items where id='IT993302') then raise exception 'wrong scope'; end if;
 update public.erp_price_items set spec='later' where id='IT993301';
 begin
   perform public.erp_price_undo_merge(rid); raise exception 'stale undo accepted';
 exception when raise_exception then if sqlerrm not like 'ข้อมูลเปลี่ยนแล้ว%' then raise; end if; end;
 update public.erp_price_items set spec='custom' where id='IT993301';
 perform public.erp_price_undo_merge(rid);
 insert into public.erp_price_items(id,contract_id,name) values ('IT993304','C993301','Correct');
 begin
   perform public.erp_price_merge_rows(a,'IT993303',null,public.erp_price_merge_snapshot(array[a,b]));
   raise exception 'duplicate accepted';
 exception when raise_exception then if sqlerrm not like '%TEST-A%' then raise; end if; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.erp_users where name='dev-viewer'),true);
set local role authenticated;
do $$ begin
 if public.erp_my_role() is distinct from 'viewer' then raise exception 'missing viewer'; end if;
 begin perform public.erp_price_merge_rows('x','x',null,'{}'); raise exception 'viewer merge accepted';
 exception when insufficient_privilege then null; end;
 begin perform public.erp_price_undo_merge(1); raise exception 'viewer undo accepted';
 exception when insufficient_privilege then null; end;
end $$;
rollback;
