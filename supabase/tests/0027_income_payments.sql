-- Disposable database only. Fixture setup: signed-in admin TEST-INCOME; fixture:2 and fixture:3
-- imported before 0027 with opening amounts 200 (6/12/69) and 100 (invalid date).
begin;
set local role authenticated;
do $$
declare j public.erp_income_jobs; old_version timestamptz; payment uuid;
begin
 select * into strict j from public.erp_income_jobs where source_ref='fixture:2';
 assert (select count(*)=2 and sum(amount)=300 and count(doc_date)=1 from public.erp_income_cash);
 assert (select doc_date=date '2026-12-06' from public.erp_income_cash where job_id=j.id);
 old_version:=j.updated_at;
 perform public.erp_income_payment(j.id,old_version,25.75,'2027-01-01','TEST');
 begin
   perform public.erp_income_payment(j.id,old_version,25.75,'2027-01-01','TEST');
   raise exception 'accepted stale submission';
 exception when raise_exception then if sqlerrm<>'income_stale' then raise; end if; end;
 select * into strict j from public.erp_income_jobs where id=j.id;
 assert j.received=225.75 and j.edited_at is not null and j.edited_by is not null;
 assert (select sum(amount)=25.75 from public.erp_income_cash where doc_date>='2027-01-01');
 select id into strict payment from public.erp_income_payments where job_id=j.id and not opening;
 perform public.erp_income_payment(j.id,j.updated_at,p_void=>payment);
 assert (select received=200 and received_date_text='6/12/69' from public.erp_income_jobs where id=j.id);
 assert (select deleted_at is not null and deleted_by is not null from public.erp_income_payments where id=payment);
 begin update public.erp_income_jobs set received=1 where id=j.id; raise exception 'accepted direct balance edit';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
update public.erp_income_jobs set received=110,source_cells='["test"]' where source_ref='fixture:3';
do $$ begin assert (select sum(amount)=310 from public.erp_income_cash); end $$;
update public.erp_users set role='viewer' where name='TEST-INCOME';
set local role authenticated;
do $$ declare j public.erp_income_jobs; begin
 select * into strict j from public.erp_income_jobs where source_ref='fixture:2';
 begin perform public.erp_income_payment(j.id,j.updated_at,20,'2027-01-01','');
 raise exception 'viewer wrote a payment';
 exception when raise_exception then if sqlerrm<>'not_allowed' then raise; end if; end;
end $$;
reset role;
update public.erp_users set role='staff' where name='TEST-INCOME';
set local role authenticated;
do $$ declare j public.erp_income_jobs; pid uuid; begin
 insert into public.erp_income_jobs(company_id,item,total,status) values(1,'TEST-NEW',125,'ยังไม่ได้รับเงิน') returning * into j;
 perform public.erp_income_payment(j.id,j.updated_at,125,'2026-12-04');
 select * into j from public.erp_income_jobs where id=j.id;
 assert j.received=125 and j.status='ครบแล้ว';
 select id into strict pid from public.erp_income_payments where job_id=j.id;
 begin perform public.erp_income_payment(j.id,j.updated_at,p_void=>pid); raise exception 'staff cancelled';
 exception when raise_exception then if sqlerrm<>'not_allowed' then raise; end if; end;
end $$;
reset role;
update public.erp_users set role='manager' where name='TEST-INCOME';
set local role authenticated;
do $$ declare j public.erp_income_jobs; pid uuid; begin
 select * into strict j from public.erp_income_jobs where item='TEST-NEW';
 select id into strict pid from public.erp_income_payments where job_id=j.id;
 perform public.erp_income_payment(j.id,j.updated_at,p_void=>pid);
 assert (select received=0 and status='ยังไม่ได้รับเงิน' from public.erp_income_jobs where id=j.id);
end $$;
reset role;
update public.erp_users set menu_hidden=array['finance/income-register'] where name='TEST-INCOME';
set local role authenticated;
do $$ begin assert not exists(select from public.erp_income_cash); end $$;
rollback;
