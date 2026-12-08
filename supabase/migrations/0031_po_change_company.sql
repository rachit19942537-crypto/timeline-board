-- The company that issues a purchase order can be changed when the order is edited
-- (owner's rule 2026-12-08: "ตอนแก้ไข ข้อมูล อยากไห้เลือก ได้หลายบริษัทด้วย ตรงผู้ออกใบสั่งซื้อ").
--
-- Only public.erp_save_document changes, and only its purchase-order path. Compared with 0030:
--   1. an existing order may be saved with another company_id (before: bad_company). Quotations and invoices
--      still answer bad_company. The company must exist; the right to write is the same (admin, manager, staff).
--   2. number: without a typed number the order takes the next number of the new company
--      (erp_issue_company_number); with a typed number it takes that one. The old company's counter is not
--      moved back, so the old number is not handed out again. The unique rule (company, number) is unchanged.
--   3. project: an order cannot be saved with a project of another company: project_other_company (before: a
--      foreign-key error). The form clears the project when the company changes.
--   4. payments recorded against the order (erp_expenses.po_id) carry the company of the order. An order that
--      has any cannot change company: po_has_expenses. Nothing is moved silently.
--   5. history: the edit entry of 0030 also gets company_before, company_after (codes), no_before, no_after,
--      and is written for a draft too when the company changes.
-- Unchanged: everything of 0030 (status kept past "issued", cancelled and the trash locked, the version check),
-- the purchase type, shipments (erp_shipments has no company: it follows its order), all money rules.
--
-- Idempotent: safe to run again. Timeline tables (tasks, categories) are not touched.

begin;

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
  v_stored text;
  v_moved boolean := false;
  v_old_no text;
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
  if v_exists then v_stored := v_status; end if;
  if v_exists then
    if p_expected_updated_at is not null and v_updated is distinct from p_expected_updated_at then
      raise exception 'conflict';
    end if;
    if v_deleted is not null then raise exception 'locked_status'; end if;
    if (p_kind = 'quotation' and v_status in ('won','lost'))
       or (p_kind = 'po' and v_status = 'cancelled')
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
     or (v_exists and v_company<>v_existing_company and p_kind<>'po') then raise exception 'bad_company'; end if;
  -- 0031: a purchase order may move to another company of the group when it is edited.
  v_moved := p_kind='po' and v_exists and v_company<>v_existing_company;
  if v_moved then
    -- payments recorded against the order (erp_expenses.po_id) carry the old company: they are not moved silently
    if exists(select from public.erp_expenses where po_id=v_id) then raise exception 'po_has_expenses'; end if;
    v_old_no := v_doc_no;
  end if;
  -- a project belongs to one company; say so in words instead of a foreign-key error
  if p_kind='po' and exists(select from public.erp_projects where id=nullif(h->>'project_id','')::uuid and company_id<>v_company) then
    raise exception 'project_other_company';
  end if;
  if p_kind='quotation' and v_manual is not null and v_manual is distinct from v_doc_no
     and exists(select from public.erp_quotation_archives where company_id=v_company and btrim(doc_no)=v_manual) then
    raise exception 'archive_number_in_use' using errcode='23505';
  end if;
  if v_manual is not null and (p_kind='invoice' or length(v_manual)>100) then raise exception 'bad_doc_type'; end if;
  v_form:=coalesce(h->'form_data',v_form,'{}'::jsonb);
  if jsonb_typeof(v_form)<>'object' then raise exception 'bad_items'; end if;
  v_request:=nullif(coalesce(h->>'request_id',v_form->>'requestId'),'');

  if p_kind in ('quotation','po') and h ? 'status' then v_status:=h->>'status'; end if;
  -- 0030: a purchase order that is past "issued" keeps its status when it is edited. Its status moves only
  -- through the status buttons (ส่งผู้ขายแล้ว, รับของแล้ว, ยกเลิก), never as a side effect of saving the form.
  if p_kind = 'po' and v_stored is not null and v_stored not in ('draft','issued') then v_status := v_stored; end if;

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
      -- 0031: the old number belongs to the old company. Without a typed number the order takes the next
      -- number of the new company; the old company's counter is never moved back.
      if v_moved then v_doc_no := coalesce(v_manual,public.erp_issue_company_number(v_company,'po')); end if;
      update public.erp_purchase_orders set purchase_type=v_purchase_type, company_id=v_company,
        status=v_status, doc_no=case when v_moved then v_doc_no else coalesce(v_manual,doc_no) end,
        manual_no=case when v_moved then v_manual is not null else manual_no or v_manual is not null end,
        vat_mode=v_mode, form_data=v_form, goods_amount=v_lines,
        doc_date = v_doc_date, supplier_id = v_party, project_id = nullif(h->>'project_id', '')::uuid,
        currency = v_currency, exchange_rate = v_rate, vat_rate = v_vat_rate, subtotal = v_sub,
        vat_amount = v_vat, total = v_total, expected_date = nullif(h->>'expected_date', '')::date,
        discount=v_discount, after_discount=v_lines-v_discount, shipping=v_shipping,
        note = coalesce(h->>'note', ''), updated_at = clock_timestamp(),
        -- 0030: who edited an issued order, when, in which status, and the total before and after.
        -- No "to" key: the status entries written by erp_document_history keep their meaning.
        -- 0031: a change of company is written for every status, with the company and the number before and after.
        history = case when v_stored = 'draft' and not v_moved then history else history || jsonb_build_array(jsonb_build_object(
          'edit', true, 'status', v_stored, 'at', clock_timestamp(), 'by', public.erp_my_id(),
          'total_before', total, 'total_after', v_total)
          || case when v_moved then jsonb_build_object(
            'company_before', (select c.code from public.erp_company c where c.id=v_existing_company),
            'company_after', (select c.code from public.erp_company c where c.id=v_company),
            'no_before', v_old_no, 'no_after', v_doc_no) else '{}'::jsonb end) end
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

commit;

-- Check after the run: on the web, edit a fictional order, choose another company and save; then
--   select doc_no, company_id, history -> -1 from public.erp_purchase_orders order by updated_at desc limit 1;
--   shows the new company, its next number and {"edit": true, "company_before": ..., "no_before": ...}.
--
-- Rollback (orders already moved stay with their new company and number):
--   run the definition of public.erp_save_document from 0030_po_edit_after_issue.sql again.
