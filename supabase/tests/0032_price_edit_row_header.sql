-- Dev fixture. All changes, including audit/version updates, roll back.
begin;
select set_config('request.jwt.claim.sub', (select auth_user_id::text from public.erp_users where name='dev-admin'),true);
set local role authenticated;
insert into public.erp_price_contracts(id,product,status) values
 ('C99000321','QA32','ส่งมอบแล้ว'),('C99000322','QA32','ได้งาน');
insert into public.erp_price_items(id,contract_id,name,spec,price_total) values
 ('IT99000321','C99000321','QA32-A','a',10),('IT99000322','C99000322','QA32-A','b',20),
 ('IT99000323','C99000322','QA32-B','',30);
do $$
declare
  expected jsonb := '{"IT99000321":{"name":"QA32-A","spec":"a"},"IT99000322":{"name":"QA32-A","spec":"b"}}';
  result jsonb;
begin
  begin
    perform public.erp_price_edit_row_text('','QA32-A','{"name":"QA32-B"}',expected);
    raise exception 'collision was accepted';
  exception when raise_exception then
    if sqlerrm <> 'ชื่อนี้ตรงกับแถวอื่น กรุณาใช้ชื่ออื่น' then raise; end if;
  end;
  result := public.erp_price_edit_row_text('','QA32-A','{"name":"QA32-C","spec":"changed"}',expected);
  if not (result ?& array['C99000321','C99000322']) or
     (select count(*) from public.erp_price_items where name='QA32-C' and spec='changed'
        and catalog_code='' and (id,price_total) in (('IT99000321',10),('IT99000322',20))) <> 2
  then raise exception 'partial or incorrect write'; end if;
  begin
    perform public.erp_price_edit_row_text('','QA32-A','{"name":"QA32-D"}',expected);
    raise exception 'stale edit was accepted';
  exception when raise_exception then
    if sqlerrm <> 'ข้อมูลแถวนี้เปลี่ยนแล้ว กรุณาโหลดตารางใหม่ก่อนแก้ไข' then raise; end if;
  end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', (select auth_user_id::text from public.erp_users where name='dev-viewer'),true);
set local role authenticated;
do $$ begin
  if public.erp_my_role() is distinct from 'viewer' then raise exception 'missing viewer fixture'; end if;
  perform public.erp_price_edit_row_text('','QA32-C','{"name":"denied"}','{}');
  raise exception 'viewer was accepted';
exception when insufficient_privilege then null; end $$;
rollback;
