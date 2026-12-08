-- Disposable database only. Fixture setup: signed-in staff TEST-PO (auth.uid() answers its account); the companies
-- 1 and 2 of migration 0007 exist. Checks 0031: the issuing company of a purchase order can be changed on edit.
-- The edit entry is not always the last one of the history: when the number changes, the status trigger
-- (erp_document_history) adds its own {from, to, oldNo, newNo} entry after it.
begin;
insert into public.erp_suppliers(id,name) values('00000000-0000-4000-8000-000000000311','TEST-PO supplier');
insert into public.erp_projects(id,company_id,code,name) values
 ('00000000-0000-4000-8000-000000000312',1,'TEST-PO-JOB-1','TEST-PO project of company 1'),
 ('00000000-0000-4000-8000-000000000313',2,'TEST-PO-JOB-2','TEST-PO project of company 2');
set local role authenticated;
do $$
declare
 sup uuid := '00000000-0000-4000-8000-000000000311';
 job1 uuid := '00000000-0000-4000-8000-000000000312';
 job2 uuid := '00000000-0000-4000-8000-000000000313';
 two jsonb := '[{"description":"TEST-A","qty":2,"unit":"u","unit_price":100},{"description":"TEST-B","qty":1,"unit":"u","unit_price":50}]';
 head jsonb; d jsonb; e jsonb; o public.erp_purchase_orders; st text; ptype text; n1 bigint; n2 bigint; code1 text; code2 text; other uuid;
 yr text := to_char((now() at time zone 'Asia/Bangkok')+interval '543 years','YY');
 counter constant text := 'select coalesce((select last_no from public.erp_company_counters where company_id=$1 and kind=''po'' and yy=$2),0)';
begin
 select code into strict code1 from public.erp_company where id=1;
 select code into strict code2 from public.erp_company where id=2;
 foreach ptype in array array['domestic','import'] loop
  foreach st in array array['draft','issued','sent','received'] loop
   head := jsonb_build_object('supplier_id',sup,'purchase_type',ptype,'status',case st when 'draft' then 'draft' else 'issued' end,
     'vat_mode','exclusive','vat_rate',7,'company_id',1,
     'currency',case ptype when 'import' then 'USD' else 'THB' end,'exchange_rate',case ptype when 'import' then 35 else 1 end,
     'note','TEST-PO '||ptype||' '||st);
   d := public.erp_save_document('po',null,head,two);
   if st in ('sent','received') then update public.erp_purchase_orders set status=st where id=(d->>'id')::uuid; end if;
   if ptype='import' then
     insert into public.erp_shipments(ref_no,po_id,freight_cost) values('TEST-SHIP-'||st,(d->>'id')::uuid,1200);
   end if;
   select * into strict o from public.erp_purchase_orders where id=(d->>'id')::uuid;
   assert o.company_id=1;
   execute counter into n1 using 1, yr; execute counter into n2 using 2, yr;
   -- move to company 2 without typing a number
   e := public.erp_save_document('po',o.id,head||jsonb_build_object('company_id',2,'note','TEST-PO moved'),two,o.updated_at);
   select * into strict o from public.erp_purchase_orders where id=o.id;
   assert o.company_id=2 and o.status=st and e->>'status'=st, format('%s %s: company %s status %s', ptype, st, o.company_id, o.status);
   assert o.doc_no<>d->>'doc_no' and e->>'doc_no'=o.doc_no and not o.manual_no, format('%s %s: number %s', ptype, st, o.doc_no);
   assert o.doc_no=(select po_prefix||yr||po_separator from public.erp_company where id=2)||lpad((n2+1)::text,3,'0'), 'next number of company 2: '||o.doc_no;
   execute counter into n2 using 2, yr;
   assert n2=(regexp_match(o.doc_no,'([0-9]+)$'))[1]::bigint, 'counter of company 2 moved on';
   execute counter into n2 using 1, yr;
   assert n2=n1, 'counter of company 1 not moved back';
   assert o.total=267.50 and o.purchase_type=ptype and o.supplier_id=sup and o.deleted_at is null;
   assert (select x from jsonb_array_elements(o.history) with ordinality t(x,i) where x ? 'edit' order by i desc limit 1) @> jsonb_build_object('edit',true,'status',st,'company_before',code1,'company_after',code2,
     'no_before',d->>'doc_no','no_after',o.doc_no) and ((select x from jsonb_array_elements(o.history) with ordinality t(x,i) where x ? 'edit' order by i desc limit 1)->>'by')::uuid=public.erp_my_id(),
     format('%s %s: history %s', ptype, st, (select x from jsonb_array_elements(o.history) with ordinality t(x,i) where x ? 'edit' order by i desc limit 1));
   if ptype='import' then
     assert (select count(*)=1 and sum(freight_cost)=1200 from public.erp_shipments where po_id=o.id), 'shipment kept';
   end if;
   -- an edit that keeps the company keeps the number and writes no company to the history
   e := public.erp_save_document('po',o.id,head||jsonb_build_object('company_id',2),two,o.updated_at);
   assert e->>'doc_no'=o.doc_no and (select company_id=2 and doc_no=o.doc_no and
     (select count(*) from jsonb_array_elements(history) x where x ? 'company_before')=1 from public.erp_purchase_orders where id=o.id);
  end loop;
 end loop;

 -- a typed number is used as typed; the same number may exist in another company, not twice in one
 d := public.erp_save_document('po',null,jsonb_build_object('supplier_id',sup,'status','issued','company_id',1,'note','TEST-PO typed'),two);
 e := public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'status','issued','company_id',2,'manual_number','TEST-PO-TYPED'),two);
 assert e->>'doc_no'='TEST-PO-TYPED' and (select company_id=2 and manual_no and (select x from jsonb_array_elements(history) with ordinality t(x,i) where x ? 'edit' order by i desc limit 1)->>'no_after'='TEST-PO-TYPED' from public.erp_purchase_orders where id=(d->>'id')::uuid);
 select id into strict other from public.erp_purchase_orders where note='TEST-PO domestic sent';
 begin
   perform public.erp_save_document('po',other,jsonb_build_object('supplier_id',sup,'company_id',1,'manual_number','TEST-PO-TYPED'),two);
   perform public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'status','issued','company_id',1,'manual_number','TEST-PO-TYPED'),two);
   raise exception 'two orders of one company got the same number';
 exception when unique_violation then null; end;
 assert (select company_id=2 from public.erp_purchase_orders where id=other), 'the refused save changed nothing';

 -- project: must belong to the company of the order
 d := public.erp_save_document('po',null,jsonb_build_object('supplier_id',sup,'status','issued','company_id',1,'project_id',job1,'note','TEST-PO job'),two);
 begin
   perform public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'company_id',2,'project_id',job1),two);
   raise exception 'kept a project of the old company';
 exception when raise_exception then if sqlerrm<>'project_other_company' then raise; end if; end;
 assert (select company_id=1 and project_id=job1 and doc_no=d->>'doc_no' from public.erp_purchase_orders where id=(d->>'id')::uuid);
 e := public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'company_id',2,'project_id',job2),two);
 assert (select company_id=2 and project_id=job2 from public.erp_purchase_orders where id=(d->>'id')::uuid);
 e := public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'company_id',1),two);
 assert (select company_id=1 and project_id is null from public.erp_purchase_orders where id=(d->>'id')::uuid);
 begin
   perform public.erp_save_document('po',null,jsonb_build_object('supplier_id',sup,'company_id',2,'project_id',job1),two);
   raise exception 'a new order took a project of another company';
 exception when raise_exception then if sqlerrm<>'project_other_company' then raise; end if; end;

 -- a payment recorded against the order keeps it in its company
 insert into public.erp_expenses(company_id,po_id,description,amount) values(1,(d->>'id')::uuid,'TEST-PO payment',10);
 begin
   perform public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'company_id',2),two);
   raise exception 'moved an order that has payments';
 exception when raise_exception then if sqlerrm<>'po_has_expenses' then raise; end if; end;
 e := public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'company_id',1,'note','still editable'),two);
 assert (select company_id=1 and note='still editable' from public.erp_purchase_orders where id=(d->>'id')::uuid);

 -- a company that does not exist; a cancelled order; a stale copy
 begin
   perform public.erp_save_document('po',other,jsonb_build_object('supplier_id',sup,'company_id',987654),two);
   raise exception 'unknown company accepted';
 exception when raise_exception then if sqlerrm<>'bad_company' then raise; end if; end;
 select * into strict o from public.erp_purchase_orders where id=other;
 begin
   perform public.erp_save_document('po',other,jsonb_build_object('supplier_id',sup,'company_id',1),two,o.updated_at - interval '1 second');
   raise exception 'accepted a stale copy';
 exception when raise_exception then if sqlerrm<>'conflict' then raise; end if; end;
 update public.erp_purchase_orders set status='cancelled' where id=other;
 begin
   perform public.erp_save_document('po',other,jsonb_build_object('supplier_id',sup,'company_id',1),two);
   raise exception 'moved a cancelled order';
 exception when raise_exception then if sqlerrm<>'locked_status' then raise; end if; end;

 -- quotations keep their company
 d := public.erp_save_document('quotation',null,'{"status":"draft","company_id":1,"form_data":{"customer":"TEST-PO customer"}}',two);
 begin
   perform public.erp_save_document('quotation',(d->>'id')::uuid,'{"status":"draft","company_id":2,"form_data":{"customer":"TEST-PO customer"}}',two);
   raise exception 'a quotation changed company';
 exception when raise_exception then if sqlerrm<>'bad_company' then raise; end if; end;
end $$;
reset role;
-- a viewer cannot move an order
update public.erp_users set role='viewer' where name='TEST-PO';
set local role authenticated;
do $$ declare o public.erp_purchase_orders; begin
 select * into strict o from public.erp_purchase_orders where note='TEST-PO domestic received';
 begin
   perform public.erp_save_document('po',o.id,jsonb_build_object('supplier_id',o.supplier_id,'company_id',1),'[{"description":"TEST-A","qty":1,"unit_price":1}]',o.updated_at);
   raise exception 'a viewer moved an order';
 exception when insufficient_privilege then if sqlerrm<>'not_allowed' then raise; end if; end;
 assert (select company_id=2 from public.erp_purchase_orders where id=o.id);
end $$;
rollback;
