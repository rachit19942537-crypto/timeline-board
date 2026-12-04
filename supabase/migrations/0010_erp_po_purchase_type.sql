-- Classify purchases and index documents by their printed calendar year.
begin;

create or replace function public.erp_po_type(p_explicit text,p_po uuid,p_currency text,p_supplier uuid)
returns text language plpgsql stable set search_path='' as $$
declare foreign_currency boolean := upper(coalesce(nullif(btrim(p_currency),''),'THB')) <> 'THB';
begin
  if p_explicit is not null then
    if p_explicit not in ('domestic','import') or (p_explicit='domestic' and foreign_currency) then
      raise exception 'ประเภทการซื้อไม่ตรงกับสกุลเงิน ใบสั่งซื้อในประเทศต้องใช้เงินบาท';
    end if;
    return p_explicit;
  end if;
  if foreign_currency or exists(select from public.erp_suppliers where id=p_supplier
      and lower(btrim(coalesce(country,''))) not in ('','th','thailand','ไทย','ประเทศไทย'))
    or exists(select from public.erp_shipments where po_id=p_po) then return 'import'; end if;
  return 'domestic';
end $$;
revoke all on function public.erp_po_type(text,uuid,text,uuid) from public,anon,authenticated;

alter table public.erp_purchase_orders add column if not exists purchase_type text;
-- The column is initially NULL only on pre-migration rows. Preserve timestamps and the
-- existing trash/history, including already-trashed POs. DDL holds the exclusive table lock.
do $$ begin
 if exists(select from public.erp_purchase_orders where purchase_type is null) then
   alter table public.erp_purchase_orders disable trigger erp_purchase_orders_updated_at;
   alter table public.erp_purchase_orders disable trigger erp_guard_trashed;
   update public.erp_purchase_orders set purchase_type=public.erp_po_type(null,id,currency,supplier_id)
     where purchase_type is null;
   alter table public.erp_purchase_orders enable trigger erp_guard_trashed;
   alter table public.erp_purchase_orders enable trigger erp_purchase_orders_updated_at;
 end if;
 if not exists(select from pg_constraint where conrelid='public.erp_purchase_orders'::regclass and conname='erp_purchase_orders_purchase_type_check') then
   alter table public.erp_purchase_orders add constraint erp_purchase_orders_purchase_type_check check (purchase_type in ('domestic','import'));
 end if;
end $$;
alter table public.erp_purchase_orders alter column purchase_type set default 'domestic', alter column purchase_type set not null;
drop trigger if exists erp_guard_purchase_type on public.erp_purchase_orders;
create trigger erp_guard_purchase_type before update of purchase_type on public.erp_purchase_orders
  for each row when (new.purchase_type is distinct from old.purchase_type)
  execute function public.erp_guard_document_fields();

-- A composite foreign key also protects concurrent PO edits and shipment inserts at every isolation level.
create unique index if not exists erp_po_id_type_uidx on public.erp_purchase_orders(id,purchase_type);
alter table public.erp_shipments add column if not exists required_po_type text generated always as ('import'::text) stored;
do $$ begin
 if not exists(select from pg_constraint where conrelid='public.erp_shipments'::regclass and conname='erp_shipment_import_po_fk') then
   alter table public.erp_shipments add constraint erp_shipment_import_po_fk foreign key (po_id,required_po_type)
     references public.erp_purchase_orders(id,purchase_type) on delete restrict on update restrict;
 end if;
end $$;
create or replace function public.erp_check_shipment_po() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' then if new.po_id is not distinct from old.po_id then return new; end if; end if;
 if new.po_id is null or not exists(select from public.erp_purchase_orders where id=new.po_id
     and purchase_type='import' and deleted_at is null and status<>'cancelled') then
   raise exception 'กรุณาเลือกใบสั่งซื้อต่างประเทศที่ยังใช้งานอยู่';
 end if;
 return new;
end $$;
revoke all on function public.erp_check_shipment_po() from public,anon,authenticated;
drop trigger if exists erp_check_shipment_po on public.erp_shipments;
create trigger erp_check_shipment_po before insert or update of po_id on public.erp_shipments
 for each row execute function public.erp_check_shipment_po();

create or replace function public.erp_save_document(
  p_kind text, p_id uuid, p_header jsonb, p_items jsonb, p_expected_updated_at timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.erp_my_role();
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_id uuid := coalesce(p_id, gen_random_uuid());
  v_exists boolean := false;
  v_status text := 'draft';
  v_updated timestamptz;
  v_doc_no text;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_doc_date date;
  v_party uuid;
  v_lines numeric(14,2);
  v_discount numeric(14,2) := 0;
  v_sub numeric(14,2);
  v_vat_rate numeric(5,2);
  v_vat numeric(14,2);
  v_wht_rate numeric(5,2) := 0;
  v_wht numeric(14,2) := 0;
  v_total numeric(14,2);
  v_purchase_type text;
  v_currency text;
  v_rate numeric(14,6);
  v_bad int;
  v_company int;
  v_existing_company int;
  v_deleted timestamptz;
  v_mode text;
  v_shipping numeric(14,2) := 0;
  v_manual text := nullif(btrim(h->>'manual_number'),'');
  v_form jsonb;
  v_request text;
begin
  -- Supabase does not let the owner attach a custom setting to a function, so the flag is set
  -- for the transaction here and cleared before returning (an error rolls it back anyway).
  perform set_config('erp.doc_save', '1', true);
  if v_role is null or v_role not in ('admin', 'manager', 'staff') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('quotation', 'po', 'invoice') then raise exception 'bad_kind'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'bad_items'; end if;
  if jsonb_array_length(p_items)=0 and not (p_kind='quotation' and coalesce(h->>'status','')='draft')
    then raise exception 'no_items'; end if;
  if jsonb_array_length(p_items) > 300 then raise exception 'too_many_items'; end if;

  -- Serialise simultaneous retries of a client-generated UUID, including a new draft.
  perform pg_advisory_xact_lock(hashtextextended(v_id::text,7));
  -- existing document: lock, check version and status
  if p_id is not null then
    if p_kind = 'quotation' then
      select q.status, q.updated_at, q.doc_no, q.company_id, q.deleted_at, q.form_data into v_status, v_updated, v_doc_no, v_existing_company, v_deleted, v_form
        from public.erp_quotations q where q.id = v_id for update;
    elsif p_kind = 'po' then
      select q.status, q.updated_at, q.doc_no, q.company_id, q.deleted_at, q.form_data into v_status, v_updated, v_doc_no, v_existing_company, v_deleted, v_form
        from public.erp_purchase_orders q where q.id = v_id for update;
    else
      select q.status, q.updated_at, q.doc_no, q.company_id into v_status, v_updated, v_doc_no, v_existing_company
        from public.erp_invoices q where q.id = v_id for update;
    end if;
    v_exists := found;
    if not v_exists and p_expected_updated_at is not null then raise exception 'not_found'; end if;
    if not v_exists then v_status := 'draft'; end if;
  end if;
  if v_exists then
    if p_expected_updated_at is not null and v_updated is distinct from p_expected_updated_at then
      raise exception 'conflict';
    end if;
    if v_deleted is not null then raise exception 'locked_status'; end if;
    if (p_kind = 'quotation' and v_status in ('won','lost'))
       or (p_kind = 'po' and v_status = 'partial')
       or (p_kind = 'invoice' and v_status <> 'draft') then
      raise exception 'locked_status';
    end if;
  end if;

  v_company := coalesce(nullif(h->>'company_id','')::integer, v_existing_company);
  if v_company is null and p_kind in ('invoice','po') then
    select company_id into v_company from public.erp_projects where id=nullif(h->>'project_id','')::uuid;
    if v_company is null and p_kind='invoice' then
      select company_id into v_company from public.erp_quotations where id=nullif(h->>'quotation_id','')::uuid;
      if v_company is null then
        select p.company_id into v_company from public.erp_milestones m join public.erp_projects p on p.id=m.project_id
        where m.id=nullif(h->>'milestone_id','')::uuid;
      end if;
    end if;
  end if;
  v_company := coalesce(v_company,1);
  if not exists(select from public.erp_company where id=v_company)
     or (v_exists and v_company<>v_existing_company) then raise exception 'bad_company'; end if;
  if p_kind='quotation' and v_manual is not null and v_manual is distinct from v_doc_no
     and exists(select from public.erp_quotation_archives where company_id=v_company and btrim(doc_no)=v_manual) then
    raise exception 'archive_number_in_use' using errcode='23505';
  end if;
  if v_manual is not null and (p_kind='invoice' or length(v_manual)>100) then raise exception 'bad_doc_type'; end if;
  v_form:=coalesce(h->'form_data',v_form,'{}'::jsonb);
  if jsonb_typeof(v_form)<>'object' then raise exception 'bad_items'; end if;
  v_request:=nullif(coalesce(h->>'request_id',v_form->>'requestId'),'');

  if p_kind in ('quotation','po') and h ? 'status' then v_status:=h->>'status'; end if;

  -- lines
  select count(*) filter (where x.qty is null or x.unit_price is null
                             or abs(x.qty) > 99999999 or abs(x.unit_price) > 999999999),
         coalesce(sum(round(x.qty * x.unit_price, 2)), 0)
    into v_bad, v_lines
  from (select nullif(e.v->>'qty', '')::numeric as qty, nullif(e.v->>'unit_price', '')::numeric as unit_price
        from jsonb_array_elements(p_items) as e(v)) x;
  if v_bad > 0 then raise exception 'bad_number'; end if;

  -- header numbers
  v_vat_rate := coalesce(nullif(h->>'vat_rate', '')::numeric, (select c.vat_rate from public.erp_company c where c.id = v_company), 7);
  if v_vat_rate < 0 or v_vat_rate > 100 then raise exception 'bad_number'; end if;
  if p_kind in ('quotation','po') then
    v_discount := round(coalesce(nullif(h->>'discount', '')::numeric, 0), 2);
    if v_discount < 0 or v_discount > greatest(v_lines, 0) then raise exception 'bad_number'; end if;
  end if;
  if p_kind = 'invoice' then
    v_wht_rate := coalesce(nullif(h->>'wht_rate', '')::numeric, 0);
    if v_wht_rate < 0 or v_wht_rate > 100 then raise exception 'bad_number'; end if;
  end if;
  v_sub := v_lines - v_discount;
  if v_sub < 0 then raise exception 'bad_number'; end if;
  -- An omitted mode is the pre-0007 API contract, including on edit. The new UI
  -- supplies the issuer's chosen mode explicitly. Invoices always use exclusive prices.
  v_mode := case when p_kind='invoice' then 'exclusive' else coalesce(nullif(h->>'vat_mode',''),'exclusive') end;
  if v_mode not in ('inclusive','exclusive','none') or (p_kind='quotation' and v_mode='none') then raise exception 'bad_number'; end if;
  if v_mode='none' then v_vat_rate:=0; end if;
  if v_mode='inclusive' then
    v_vat:=round(v_sub*v_vat_rate/(100+v_vat_rate),2);
    v_sub:=v_sub-v_vat;
  else
    v_vat:=round(v_sub*v_vat_rate/100,2);
  end if;
  if p_kind='po' then
    v_shipping:=coalesce(nullif(h->>'shipping','')::numeric,0);
    if v_shipping<0 then raise exception 'bad_number'; end if;
  end if;
  v_wht := round(v_sub * v_wht_rate / 100, 2);
  v_total := v_sub + v_vat + v_shipping;
  v_doc_date := coalesce(nullif(h->>'doc_date', '')::date, v_today);

  if p_kind = 'po' then
    v_party := nullif(h->>'supplier_id', '')::uuid;
    if v_party is null and btrim(coalesce(v_form->>'vendorName',''))='' then raise exception 'supplier_required'; end if;
    v_currency := upper(coalesce(nullif(trim(h->>'currency'), ''), 'THB'));
    v_rate := coalesce(nullif(h->>'exchange_rate', '')::numeric, 1);
    v_purchase_type := public.erp_po_type(h->>'purchase_type', v_id, v_currency, v_party);
    if h->>'purchase_type' = 'import' and
       (nullif(btrim(h->>'currency'),'') is null or nullif(btrim(h->>'exchange_rate'),'') is null)
       then raise exception 'bad_number'; end if;
    if v_currency = 'THB' then v_rate := 1; end if;
    if v_rate <= 0 or v_rate > 100000 then raise exception 'bad_number'; end if;
  else
    v_party := nullif(h->>'customer_id', '')::uuid;
    if v_party is null and (p_kind='invoice' or btrim(coalesce(v_form->>'customer',''))='') then raise exception 'customer_required'; end if;
  end if;

  if p_kind = 'quotation' then
    if not v_exists then
      v_doc_no := coalesce(v_manual,public.erp_issue_company_number(v_company,'quotation'));
      insert into public.erp_quotations (id, company_id, status, vat_mode, form_data, goods_amount, manual_no, doc_no, doc_date, valid_until, customer_id, title, request_id, batch_id, discount,
                                         vat_rate, subtotal, vat_amount, total, terms, note)
      values (v_id, v_company, v_status, v_mode, v_form, v_lines, v_manual is not null, v_doc_no, v_doc_date, nullif(h->>'valid_until', '')::date, v_party, coalesce(h->>'title', ''), v_request, nullif(h->>'batch_id',''), v_discount,
              v_vat_rate, v_sub, v_vat, v_total, coalesce(h->>'terms', ''), coalesce(h->>'note', ''))
      returning id, updated_at into v_id, v_updated;
    else
      update public.erp_quotations set
        status=v_status, doc_no=coalesce(v_manual,doc_no), manual_no=manual_no or v_manual is not null,
        vat_mode=v_mode, form_data=v_form, goods_amount=v_lines,
        doc_date = v_doc_date, valid_until = nullif(h->>'valid_until', '')::date, customer_id = v_party,
        request_id=case when h ? 'request_id' or h ? 'form_data' then v_request else request_id end,
        batch_id=coalesce(nullif(h->>'batch_id',''),batch_id), title = coalesce(h->>'title', ''), discount = v_discount, vat_rate = v_vat_rate, subtotal = v_sub,
        vat_amount = v_vat, total = v_total, terms = coalesce(h->>'terms', ''), note = coalesce(h->>'note', ''),
        updated_at = clock_timestamp()
      where id = v_id returning updated_at into v_updated;
      delete from public.erp_quotation_items where quotation_id = v_id;
    end if;
    insert into public.erp_quotation_items (quotation_id, line_no, item_data, product_id, description, qty, unit, unit_price, amount)
    select v_id, e.ord::int, coalesce(e.v->'item_data','{}'::jsonb), nullif(e.v->>'product_id', '')::uuid, coalesce(e.v->>'description', ''), (e.v->>'qty')::numeric,
           coalesce(e.v->>'unit', ''), (e.v->>'unit_price')::numeric,
           round((e.v->>'qty')::numeric * (e.v->>'unit_price')::numeric, 2)
    from jsonb_array_elements(p_items) with ordinality as e(v, ord);

  elsif p_kind = 'po' then
    if not v_exists then
      v_doc_no := coalesce(v_manual,public.erp_issue_company_number(v_company,'po'));
      insert into public.erp_purchase_orders (purchase_type, id, company_id, status, vat_mode, form_data, goods_amount, manual_no, doc_no, doc_date, supplier_id, project_id, currency, exchange_rate,
                                              vat_rate, subtotal, vat_amount, total, expected_date, discount, after_discount, shipping, note)
      values (v_purchase_type, v_id, v_company, v_status, v_mode, v_form, v_lines, v_manual is not null, v_doc_no, v_doc_date, v_party, nullif(h->>'project_id', '')::uuid, v_currency, v_rate,
              v_vat_rate, v_sub, v_vat, v_total, nullif(h->>'expected_date', '')::date, v_discount, v_lines-v_discount, v_shipping, coalesce(h->>'note', ''))
      returning id, updated_at into v_id, v_updated;
    else
      update public.erp_purchase_orders set purchase_type=v_purchase_type,
        status=v_status, doc_no=coalesce(v_manual,doc_no), manual_no=manual_no or v_manual is not null,
        vat_mode=v_mode, form_data=v_form, goods_amount=v_lines,
        doc_date = v_doc_date, supplier_id = v_party, project_id = nullif(h->>'project_id', '')::uuid,
        currency = v_currency, exchange_rate = v_rate, vat_rate = v_vat_rate, subtotal = v_sub,
        vat_amount = v_vat, total = v_total, expected_date = nullif(h->>'expected_date', '')::date,
        discount=v_discount, after_discount=v_lines-v_discount, shipping=v_shipping,
        note = coalesce(h->>'note', ''), updated_at = clock_timestamp()
      where id = v_id returning updated_at into v_updated;
      delete from public.erp_po_items where po_id = v_id;
    end if;
    insert into public.erp_po_items (po_id, line_no, item_data, product_id, description, qty, unit, unit_price, amount)
    select v_id, e.ord::int, coalesce(e.v->'item_data','{}'::jsonb), nullif(e.v->>'product_id', '')::uuid, coalesce(e.v->>'description', ''), (e.v->>'qty')::numeric,
           coalesce(e.v->>'unit', ''), (e.v->>'unit_price')::numeric,
           round((e.v->>'qty')::numeric * (e.v->>'unit_price')::numeric, 2)
    from jsonb_array_elements(p_items) with ordinality as e(v, ord);

  else
    if not v_exists then
      v_doc_no := public.erp_next_doc_no('INV');
      insert into public.erp_invoices (id, company_id, doc_no, doc_date, due_date, customer_id, project_id, milestone_id, quotation_id,
                                       vat_rate, wht_rate, subtotal, vat_amount, wht_amount, total, note)
      values (v_id, v_company, v_doc_no, v_doc_date, nullif(h->>'due_date', '')::date, v_party, nullif(h->>'project_id', '')::uuid,
              nullif(h->>'milestone_id', '')::uuid, nullif(h->>'quotation_id', '')::uuid,
              v_vat_rate, v_wht_rate, v_sub, v_vat, v_wht, v_total, coalesce(h->>'note', ''))
      returning id, updated_at into v_id, v_updated;
    else
      update public.erp_invoices set
        doc_date = v_doc_date, due_date = nullif(h->>'due_date', '')::date, customer_id = v_party,
        project_id = nullif(h->>'project_id', '')::uuid, milestone_id = nullif(h->>'milestone_id', '')::uuid,
        quotation_id = nullif(h->>'quotation_id', '')::uuid, vat_rate = v_vat_rate, wht_rate = v_wht_rate,
        subtotal = v_sub, vat_amount = v_vat, wht_amount = v_wht, total = v_total, note = coalesce(h->>'note', ''),
        updated_at = clock_timestamp()
      where id = v_id returning updated_at into v_updated;
      delete from public.erp_invoice_items where invoice_id = v_id;
    end if;
    insert into public.erp_invoice_items (invoice_id, line_no, description, qty, unit, unit_price, amount)
    select v_id, e.ord::int, coalesce(e.v->>'description', ''), (e.v->>'qty')::numeric,
           coalesce(e.v->>'unit', ''), (e.v->>'unit_price')::numeric,
           round((e.v->>'qty')::numeric * (e.v->>'unit_price')::numeric, 2)
    from jsonb_array_elements(p_items) with ordinality as e(v, ord);
  end if;

  v_doc_no:=coalesce(v_manual,v_doc_no);
  perform set_config('erp.doc_save', '', true);
  return (case when p_kind='po' then jsonb_build_object('purchase_type',v_purchase_type) else '{}'::jsonb end) || jsonb_build_object('id', v_id, 'doc_no', v_doc_no, 'status', v_status, 'updated_at', v_updated,
    'subtotal', v_sub, 'discount', v_discount, 'vat_rate', v_vat_rate, 'vat_amount', v_vat,
    'wht_rate', v_wht_rate, 'wht_amount', v_wht, 'total', v_total);
end $$;

create or replace function public.erp_import_old_record(k text, source_key text, original jsonb, fields jsonb, lines jsonb default '[]')
returns text language plpgsql security definer set search_path='' as $$
declare t text; cols text; sets text; previous jsonb; n integer; stored jsonb; money_key text;
begin
 if source_key is null or source_key='' or original is null or jsonb_typeof(fields) is distinct from 'object'
    then raise exception 'bad_import_shape'; end if;
 insert into public.erp_quotation_import_log(kind,source_id,source_data) values(k,source_key,original)
 on conflict do nothing;
 if not found then
   select source_data into strict previous from public.erp_quotation_import_log where kind=k and source_id=source_key;
   if previous is distinct from original then raise exception 'source_changed'; end if;
   return 'skipped';
 end if;
 if k in ('nextQuotation','nextPO') then
   perform public.erp_observe_company_number((fields->>'company_id')::integer,
        case k when 'nextQuotation' then 'quotation' else 'po' end,fields->>'number',-1);
   return 'inserted';
 end if;
 t:=case k when 'companies' then 'erp_company' when 'positions' then 'erp_company'
    when 'customers' then 'erp_customers' when 'products' then 'erp_products' when 'vendors' then 'erp_suppliers'
    when 'requests' then 'erp_quotation_requests' when 'archives' then 'erp_quotation_archives'
    when 'legacy' then 'erp_quotation_legacy_rows' when 'quotes' then 'erp_quotations' when 'purchaseOrders' then 'erp_purchase_orders' end;
 if t is null then raise exception 'bad_import_kind'; end if;
 if k='purchaseOrders' then
   fields:=fields||jsonb_build_object('purchase_type',public.erp_po_type(fields->>'purchase_type',
     (fields->>'id')::uuid,fields->>'currency',nullif(fields->>'supplier_id','')::uuid));
 end if;
 -- Quote identifiers, bind all data, use the fixed table's types, and leave unspecified defaults intact.
 select string_agg(format('%I',key),',' order by key),
        string_agg(format('%1$I=x.%1$I',key),',' order by key) filter(where key not in ('id','code'))
   into cols,sets from jsonb_object_keys(fields) key;
 if k in ('companies','positions') then
   execute format('update public.erp_company c set %s from jsonb_populate_record(null::public.erp_company,$1) x where c.code=$2 and c.id=x.id',sets)
     using fields,source_key;
   get diagnostics n=row_count;
   if n<>1 then raise exception 'bad_company'; end if;
 else
   execute format('insert into public.%1$I(%2$s) select %2$s from jsonb_populate_record(null::public.%1$I,$1)',t,cols) using fields;
 end if;
 -- Fail closed if a future source contains an amount outside the ERP currency column's precision.
 -- Omitted or explicitly null values are different from zero. Neither is inferred from the lines.
 if k in ('quotes','purchaseOrders') then
   execute format('select to_jsonb(d) from public.%I d where id=$1',t) into stored using (fields->>'id')::uuid;
   foreach money_key in array array['subtotal','total','vat_amount','discount','goods_amount','shipping','after_discount'] loop
     if fields ? money_key and (fields->>money_key)::numeric is distinct from (stored->>money_key)::numeric then
       raise exception 'import_amount_precision';
     end if;
   end loop;
 end if;
 if k='quotes' then
   insert into public.erp_quotation_items(quotation_id,line_no,description,qty,unit,unit_price,amount,item_data)
   select (fields->>'id')::uuid,x.ord,x.v->>'description',(x.v->>'qty')::numeric,x.v->>'unit',
     (x.v->>'unit_price')::numeric,(x.v->>'amount')::numeric,x.v->'item_data'
     from jsonb_array_elements(lines) with ordinality x(v,ord);
 elsif k='purchaseOrders' then
   insert into public.erp_po_items(po_id,line_no,description,qty,unit,unit_price,amount,item_data)
   select (fields->>'id')::uuid,x.ord,x.v->>'description',(x.v->>'qty')::numeric,x.v->>'unit',
     (x.v->>'unit_price')::numeric,(x.v->>'amount')::numeric,x.v->'item_data'
     from jsonb_array_elements(lines) with ordinality x(v,ord);
 end if;
 return 'inserted';
end $$;

-- Parse the printed date, including historical Thai text. Never use the upload date or guess from the serial number.
create or replace function public.erp_printed_year(p_label text,p_date date) returns integer
language plpgsql immutable parallel safe set search_path='' as $$
declare s text:=btrim(replace(translate(coalesce(p_label,''),'๐๑๒๓๔๕๖๗๘๙','0123456789'),'พ.ศ.',''));
 m text[]; y int; mon int; d int;
begin
 m:=regexp_match(s,'^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})$');
 if m is not null then y:=m[1]::int;mon:=m[2]::int;d:=m[3]::int;
 else
   m:=regexp_match(s,'^([0-9]{1,2})[[:space:]/]+([^/[:space:]]+)[[:space:]/]+([0-9]{4})$');
   if m is not null then
     d:=m[1]::int;y:=m[3]::int;
     if m[2] ~ '^[0-9]{1,2}$' then mon:=m[2]::int;
     else mon:=coalesce(array_position(string_to_array('มกราคม กุมภาพันธ์ มีนาคม เมษายน พฤษภาคม มิถุนายน กรกฎาคม สิงหาคม กันยายน ตุลาคม พฤศจิกายน ธันวาคม',' '),m[2]),
       array_position(string_to_array('มค กพ มีค เมย พค มิย กค สค กย ตค พย ธค',' '),replace(m[2],'.','')));end if;
   end if;
 end if;
 if y>=2400 then y:=y-543;end if;
 if y between 1900 and 2200 and mon between 1 and 12 and d between 1 and 31 then
   begin perform make_date(y,mon,d);return y;exception when datetime_field_overflow then null;end;
 end if;
 return extract(year from p_date)::int;
end $$;
revoke all on function public.erp_printed_year(text,date) from public,anon;
grant execute on function public.erp_printed_year(text,date) to authenticated,service_role;
alter table public.erp_quotations add column if not exists printed_year integer generated always as (public.erp_printed_year(date_label,doc_date)) stored;
alter table public.erp_purchase_orders add column if not exists printed_year integer generated always as (extract(year from doc_date)::integer) stored;
alter table public.erp_quotation_archives add column if not exists printed_year integer generated always as (public.erp_printed_year(coalesce(nullif(date_label,''),detail->>'date'),null)) stored;
alter table public.erp_quotation_legacy_rows add column if not exists printed_year integer generated always as (public.erp_printed_year(source_data->>'date',null)) stored;
create index if not exists erp_po_type_year_idx on public.erp_purchase_orders(purchase_type,printed_year,status) where deleted_at is null;
create index if not exists erp_po_year_idx on public.erp_purchase_orders(printed_year);
create index if not exists erp_quote_year_idx on public.erp_quotations(printed_year,status);
create index if not exists erp_archive_year_idx on public.erp_quotation_archives(printed_year);
create index if not exists erp_legacy_year_idx on public.erp_quotation_legacy_rows(printed_year);

-- Count scope in SQL. The caller receives one small row per year instead of all document headers/lines.
create or replace function public.erp_document_year_counts(p_kind text,p_scope text default 'live',p_type text default null)
returns table (doc_year integer, n bigint) language plpgsql stable security invoker set search_path='' as $$
begin
 if p_kind='quotation' then return query select q.printed_year,count(*) from public.erp_quotations q
   where ((q.deleted_at is not null)=(p_scope='trash')) and (p_scope<>'draft' or q.status='draft') group by 1;
 elsif p_kind='po' then return query select o.printed_year,count(*) from public.erp_purchase_orders o
   where ((o.deleted_at is not null)=(p_scope='trash')) and (p_type is null or o.purchase_type=p_type)
   and (p_scope<>'waiting' or o.status in ('issued','sent','ordered','partial')) group by 1;
 elsif p_kind='archive' then return query select a.printed_year,count(*) from public.erp_quotation_archives a group by 1;
 elsif p_kind='legacy' then return query select l.printed_year,count(*) from public.erp_quotation_legacy_rows l group by 1;
 else raise exception 'bad_kind'; end if;
end $$;
revoke all on function public.erp_document_year_counts(text,text,text) from public,anon;
grant execute on function public.erp_document_year_counts(text,text,text) to authenticated,service_role;

-- Rollback in one transaction: restore erp_save_document and erp_import_old_record from 0007;
-- drop erp_document_year_counts and the four printed_year columns before dropping erp_printed_year;
-- drop the shipment trigger, erp_shipment_import_po_fk and required_po_type, then the PO type trigger,
-- purchase_type and its helper functions. This removes classifications entered after migration.
notify pgrst,'reload schema';
commit;
