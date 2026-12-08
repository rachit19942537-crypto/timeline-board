-- Disposable database only. Fixture setup: signed-in staff TEST-PO (auth.uid() answers its account); nothing else.
-- Checks 0030: a purchase order can be edited in every status but "cancelled" and the trash; the edit keeps the
-- status, the number, the shipments and the project, and is written to the order's history.
begin;
insert into public.erp_suppliers(id,name) values('00000000-0000-4000-8000-000000000301','TEST-PO supplier');
insert into public.erp_projects(id,code,name) values('00000000-0000-4000-8000-000000000302','TEST-PO-JOB','TEST-PO project');
set local role authenticated;
do $$
declare
 sup uuid := '00000000-0000-4000-8000-000000000301';
 job uuid := '00000000-0000-4000-8000-000000000302';
 two jsonb := '[{"description":"TEST-A","qty":2,"unit":"u","unit_price":100},{"description":"TEST-B","qty":1,"unit":"u","unit_price":50}]';
 one jsonb := '[{"description":"TEST-A","qty":5,"unit":"u","unit_price":10}]';
 head jsonb; d jsonb; e jsonb; o public.erp_purchase_orders; st text; kind text; moves int;
begin
 foreach kind in array array['domestic','import'] loop
  foreach st in array array['ordered','sent','partial','received'] loop
   head := jsonb_build_object('supplier_id',sup,'project_id',job,'purchase_type',kind,'status','issued','vat_mode','exclusive','vat_rate',7,
     'currency',case kind when 'import' then 'USD' else 'THB' end,'exchange_rate',case kind when 'import' then 35 else 1 end,
     'note','TEST-PO '||kind||' '||st);
   d := public.erp_save_document('po',null,head,two);
   update public.erp_purchase_orders set status=st where id=(d->>'id')::uuid;
   if kind='import' then
     insert into public.erp_shipments(ref_no,po_id,freight_cost) values('TEST-SHIP-'||st,(d->>'id')::uuid,1200);
   end if;
   select * into strict o from public.erp_purchase_orders where id=(d->>'id')::uuid;
   moves := (select count(*) from jsonb_array_elements(o.history) x where x ? 'to');
   -- a stale copy is still refused
   begin
     perform public.erp_save_document('po',o.id,head,one,o.updated_at - interval '1 second');
     raise exception 'accepted a stale copy';
   exception when raise_exception then if sqlerrm<>'conflict' then raise; end if; end;
   -- the edit: other lines, and a header that asks for another status
   e := public.erp_save_document('po',o.id,head||jsonb_build_object('status','draft','note','TEST-PO edited'),one,o.updated_at);
   assert e->>'status'=st, format('%s %s: answer says %s', kind, st, e->>'status');
   assert e->>'doc_no'=o.doc_no and (e->>'total')::numeric=53.50;
   select * into strict o from public.erp_purchase_orders where id=o.id;
   assert o.status=st and o.doc_no=d->>'doc_no' and o.total=53.50 and o.note='TEST-PO edited' and o.project_id=job
     and o.supplier_id=sup and o.purchase_type=kind and o.deleted_at is null, format('%s %s: header', kind, st);
   assert (select count(*)=1 and sum(amount)=50 from public.erp_po_items where po_id=o.id), 'lines replaced';
   assert (select count(*) from jsonb_array_elements(o.history) x where x ? 'to')=moves, 'no status entry was added';
   assert o.history->-1 @> jsonb_build_object('edit',true,'status',st,'total_before',267.5,'total_after',53.5)
     and (o.history->-1->>'by')::uuid=public.erp_my_id() and (o.history->-1->>'at')::timestamptz<=clock_timestamp(),
     format('%s %s: history %s', kind, st, o.history->-1);
   if kind='import' then
     assert (select count(*)=1 and sum(freight_cost)=1200 from public.erp_shipments where po_id=o.id), 'shipment kept';
   end if;
  end loop;
 end loop;

 -- cancelled: locked
 d := public.erp_save_document('po',null,jsonb_build_object('supplier_id',sup,'status','issued','note','TEST-PO cancelled'),two);
 update public.erp_purchase_orders set status='cancelled' where id=(d->>'id')::uuid;
 begin
   perform public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'status','issued'),one);
   raise exception 'edited a cancelled order';
 exception when raise_exception then if sqlerrm<>'locked_status' then raise; end if; end;
 assert (select status='cancelled' and total=267.50 from public.erp_purchase_orders where id=(d->>'id')::uuid);

 -- draft and issued behave as before; only the edit of an issued order is written to the history
 d := public.erp_save_document('po',null,jsonb_build_object('supplier_id',sup,'status','draft','note','TEST-PO draft'),two);
 e := public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'status','draft'),one);
 assert e->>'status'='draft' and not exists(select from public.erp_purchase_orders p, jsonb_array_elements(p.history) x
   where p.id=(d->>'id')::uuid and x ? 'edit'), 'a draft has no edit entry';
 e := public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'status','issued'),one);
 assert e->>'status'='issued' and e->>'doc_no'=d->>'doc_no';
 e := public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'status','issued'),two);
 assert (select status='issued' and history->-1 @> '{"edit":true,"status":"issued"}' from public.erp_purchase_orders where id=(d->>'id')::uuid);
 e := public.erp_save_document('po',(d->>'id')::uuid,jsonb_build_object('supplier_id',sup,'status','draft'),two);
 assert e->>'status'='draft', 'an issued order can still go back to a draft';

 -- quotations keep their own lock
 d := public.erp_save_document('quotation',null,'{"status":"draft","form_data":{"customer":"TEST-PO customer"}}',two);
 update public.erp_quotations set status='won' where id=(d->>'id')::uuid;
 begin
   perform public.erp_save_document('quotation',(d->>'id')::uuid,'{"status":"draft","form_data":{"customer":"TEST-PO customer"}}',one);
   raise exception 'edited a won quotation';
 exception when raise_exception then if sqlerrm<>'locked_status' then raise; end if; end;
end $$;
reset role;
-- an order in the trash stays locked
select set_config('erp.doc_save','1',true);
update public.erp_purchase_orders set deleted_at=clock_timestamp() where note='TEST-PO edited' and status='sent' and purchase_type='domestic';
select set_config('erp.doc_save','',true);
set local role authenticated;
do $$ declare o public.erp_purchase_orders; begin
 select * into strict o from public.erp_purchase_orders where deleted_at is not null and note='TEST-PO edited';
 begin
   perform public.erp_save_document('po',o.id,jsonb_build_object('supplier_id',o.supplier_id,'status','sent'),
     '[{"description":"TEST-A","qty":1,"unit_price":1}]',o.updated_at);
   raise exception 'edited an order in the trash';
 exception when raise_exception then if sqlerrm<>'locked_status' then raise; end if; end;
end $$;
reset role;
-- a viewer cannot edit
update public.erp_users set role='viewer' where name='TEST-PO';
set local role authenticated;
do $$ declare o public.erp_purchase_orders; begin
 select * into strict o from public.erp_purchase_orders where note='TEST-PO edited' and status='received' and purchase_type='domestic';
 begin
   perform public.erp_save_document('po',o.id,jsonb_build_object('supplier_id',o.supplier_id),'[{"description":"TEST-A","qty":1,"unit_price":1}]',o.updated_at);
   raise exception 'a viewer edited an order';
 exception when insufficient_privilege then if sqlerrm<>'not_allowed' then raise; end if; end;
 assert (select total=53.50 from public.erp_purchase_orders where id=o.id);
end $$;
rollback;
