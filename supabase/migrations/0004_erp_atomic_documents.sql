-- ERP Survey — atomic document saving and money consistency.
-- 1. Line-item tables: staff may delete lines (they are part of editing a document).
-- 2. erp_save_document(): header + lines in one transaction, totals computed by the database.
-- 3. Receipts keep erp_invoices.paid_amount / status in step (trigger), no overpayment.
-- 4. One project per quotation.

-- ---------------------------------------------------------------- 1. line items: delete = write roles
do $$
declare t text;
begin
  foreach t in array array['erp_quotation_items', 'erp_po_items', 'erp_invoice_items'] loop
    execute format('drop policy if exists "erp delete" on public.%I', t);
    execute format($p$create policy "erp delete" on public.%I for delete to authenticated using ((select public.erp_my_role()) in ('admin','manager','staff'))$p$, t);
  end loop;
end $$;

-- ---------------------------------------------------------------- 2. save a document with its lines
-- p_kind: 'quotation' | 'po' | 'invoice'.
-- p_id: null = new document. A client may instead send its own new uuid with p_expected_updated_at null:
--   if no such row exists it is created with that id; if it exists (the first try did get through), it is
--   updated. So pressing save again after a lost connection never creates a second document.
--   An id that does not exist together with a non-null p_expected_updated_at raises 'not_found'.
-- p_header: only the keys listed below are read; status, doc_no and totals are never taken from the client.
--   quotation: doc_date, valid_until, customer_id, title, discount, vat_rate, terms, note
--   po:        doc_date, supplier_id, project_id, currency, exchange_rate, vat_rate, expected_date, note
--   invoice:   doc_date, due_date, customer_id, project_id, milestone_id, quotation_id, vat_rate, wht_rate, note
-- p_items: [{ product_id, description, qty, unit, unit_price }] in display order (invoice lines ignore product_id).
-- p_expected_updated_at: updated_at the client loaded; if the row changed since, raises 'conflict'.
-- Editable while status is: quotation draft/sent, po draft/ordered, invoice draft.
-- Errors (exception message): not_allowed, bad_kind, bad_items, no_items, too_many_items, bad_number,
--   customer_required, supplier_required, not_found, conflict, locked_status.
-- Returns { id, doc_no, status, updated_at, subtotal, discount, vat_rate, vat_amount, wht_rate, wht_amount, total }.
create or replace function public.erp_save_document(
  p_kind text, p_id uuid, p_header jsonb, p_items jsonb, p_expected_updated_at timestamptz default null
) returns jsonb
language plpgsql set search_path = '' as $$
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
  v_currency text;
  v_rate numeric(14,6);
  v_bad int;
begin
  if v_role is null or v_role not in ('admin', 'manager', 'staff') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('quotation', 'po', 'invoice') then raise exception 'bad_kind'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'bad_items'; end if;
  if jsonb_array_length(p_items) = 0 then raise exception 'no_items'; end if;
  if jsonb_array_length(p_items) > 300 then raise exception 'too_many_items'; end if;

  -- lines
  select count(*) filter (where x.qty is null or x.unit_price is null
                             or abs(x.qty) > 99999999 or abs(x.unit_price) > 999999999),
         coalesce(sum(round(x.qty * x.unit_price, 2)), 0)
    into v_bad, v_lines
  from (select nullif(e.v->>'qty', '')::numeric as qty, nullif(e.v->>'unit_price', '')::numeric as unit_price
        from jsonb_array_elements(p_items) as e(v)) x;
  if v_bad > 0 then raise exception 'bad_number'; end if;

  -- header numbers
  v_vat_rate := coalesce(nullif(h->>'vat_rate', '')::numeric, (select c.vat_rate from public.erp_company c where c.id = 1), 7);
  if v_vat_rate < 0 or v_vat_rate > 100 then raise exception 'bad_number'; end if;
  if p_kind = 'quotation' then
    v_discount := round(coalesce(nullif(h->>'discount', '')::numeric, 0), 2);
    if v_discount < 0 or v_discount > greatest(v_lines, 0) then raise exception 'bad_number'; end if;
  end if;
  if p_kind = 'invoice' then
    v_wht_rate := coalesce(nullif(h->>'wht_rate', '')::numeric, 0);
    if v_wht_rate < 0 or v_wht_rate > 100 then raise exception 'bad_number'; end if;
  end if;
  v_sub := v_lines - v_discount;
  v_vat := round(v_sub * v_vat_rate / 100, 2);
  v_wht := round(v_sub * v_wht_rate / 100, 2);
  v_total := v_sub + v_vat;
  v_doc_date := coalesce(nullif(h->>'doc_date', '')::date, v_today);

  if p_kind = 'po' then
    v_party := nullif(h->>'supplier_id', '')::uuid;
    if v_party is null then raise exception 'supplier_required'; end if;
    v_currency := upper(coalesce(nullif(trim(h->>'currency'), ''), 'THB'));
    v_rate := coalesce(nullif(h->>'exchange_rate', '')::numeric, 1);
    if v_currency = 'THB' then v_rate := 1; end if;
    if v_rate <= 0 or v_rate > 100000 then raise exception 'bad_number'; end if;
  else
    v_party := nullif(h->>'customer_id', '')::uuid;
    if v_party is null then raise exception 'customer_required'; end if;
  end if;

  -- existing document: lock, check version and status
  if p_id is not null then
    if p_kind = 'quotation' then
      select q.status, q.updated_at, q.doc_no into v_status, v_updated, v_doc_no
        from public.erp_quotations q where q.id = v_id for update;
    elsif p_kind = 'po' then
      select q.status, q.updated_at, q.doc_no into v_status, v_updated, v_doc_no
        from public.erp_purchase_orders q where q.id = v_id for update;
    else
      select q.status, q.updated_at, q.doc_no into v_status, v_updated, v_doc_no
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
    if (p_kind = 'quotation' and v_status not in ('draft', 'sent'))
       or (p_kind = 'po' and v_status not in ('draft', 'ordered'))
       or (p_kind = 'invoice' and v_status <> 'draft') then
      raise exception 'locked_status';
    end if;
  end if;

  if p_kind = 'quotation' then
    if not v_exists then
      v_doc_no := public.erp_next_doc_no('QT');
      insert into public.erp_quotations (id, doc_no, doc_date, valid_until, customer_id, title, discount,
                                         vat_rate, subtotal, vat_amount, total, terms, note)
      values (v_id, v_doc_no, v_doc_date, nullif(h->>'valid_until', '')::date, v_party, coalesce(h->>'title', ''), v_discount,
              v_vat_rate, v_sub, v_vat, v_total, coalesce(h->>'terms', ''), coalesce(h->>'note', ''))
      returning id, updated_at into v_id, v_updated;
    else
      update public.erp_quotations set
        doc_date = v_doc_date, valid_until = nullif(h->>'valid_until', '')::date, customer_id = v_party,
        title = coalesce(h->>'title', ''), discount = v_discount, vat_rate = v_vat_rate, subtotal = v_sub,
        vat_amount = v_vat, total = v_total, terms = coalesce(h->>'terms', ''), note = coalesce(h->>'note', ''),
        updated_at = clock_timestamp()
      where id = v_id returning updated_at into v_updated;
      delete from public.erp_quotation_items where quotation_id = v_id;
    end if;
    insert into public.erp_quotation_items (quotation_id, line_no, product_id, description, qty, unit, unit_price, amount)
    select v_id, e.ord::int, nullif(e.v->>'product_id', '')::uuid, coalesce(e.v->>'description', ''), (e.v->>'qty')::numeric,
           coalesce(e.v->>'unit', ''), (e.v->>'unit_price')::numeric,
           round((e.v->>'qty')::numeric * (e.v->>'unit_price')::numeric, 2)
    from jsonb_array_elements(p_items) with ordinality as e(v, ord);

  elsif p_kind = 'po' then
    if not v_exists then
      v_doc_no := public.erp_next_doc_no('PO');
      insert into public.erp_purchase_orders (id, doc_no, doc_date, supplier_id, project_id, currency, exchange_rate,
                                              vat_rate, subtotal, vat_amount, total, expected_date, note)
      values (v_id, v_doc_no, v_doc_date, v_party, nullif(h->>'project_id', '')::uuid, v_currency, v_rate,
              v_vat_rate, v_sub, v_vat, v_total, nullif(h->>'expected_date', '')::date, coalesce(h->>'note', ''))
      returning id, updated_at into v_id, v_updated;
    else
      update public.erp_purchase_orders set
        doc_date = v_doc_date, supplier_id = v_party, project_id = nullif(h->>'project_id', '')::uuid,
        currency = v_currency, exchange_rate = v_rate, vat_rate = v_vat_rate, subtotal = v_sub,
        vat_amount = v_vat, total = v_total, expected_date = nullif(h->>'expected_date', '')::date,
        note = coalesce(h->>'note', ''), updated_at = clock_timestamp()
      where id = v_id returning updated_at into v_updated;
      delete from public.erp_po_items where po_id = v_id;
    end if;
    insert into public.erp_po_items (po_id, line_no, product_id, description, qty, unit, unit_price, amount)
    select v_id, e.ord::int, nullif(e.v->>'product_id', '')::uuid, coalesce(e.v->>'description', ''), (e.v->>'qty')::numeric,
           coalesce(e.v->>'unit', ''), (e.v->>'unit_price')::numeric,
           round((e.v->>'qty')::numeric * (e.v->>'unit_price')::numeric, 2)
    from jsonb_array_elements(p_items) with ordinality as e(v, ord);

  else
    if not v_exists then
      v_doc_no := public.erp_next_doc_no('INV');
      insert into public.erp_invoices (id, doc_no, doc_date, due_date, customer_id, project_id, milestone_id, quotation_id,
                                       vat_rate, wht_rate, subtotal, vat_amount, wht_amount, total, note)
      values (v_id, v_doc_no, v_doc_date, nullif(h->>'due_date', '')::date, v_party, nullif(h->>'project_id', '')::uuid,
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

  return jsonb_build_object('id', v_id, 'doc_no', v_doc_no, 'status', v_status, 'updated_at', v_updated,
    'subtotal', v_sub, 'discount', v_discount, 'vat_rate', v_vat_rate, 'vat_amount', v_vat,
    'wht_rate', v_wht_rate, 'wht_amount', v_wht, 'total', v_total);
end $$;
revoke all on function public.erp_save_document(text, uuid, jsonb, jsonb, timestamptz) from public, anon;
grant execute on function public.erp_save_document(text, uuid, jsonb, jsonb, timestamptz) to authenticated;

-- ---------------------------------------------------------------- 3. receipts keep the invoice in step
-- paid_amount = sum(receipt.amount + receipt.wht_amount); status issued / partial / paid follows.
-- Refuses a receipt on a draft or void invoice ('invoice_not_open') and overpayment ('overpaid').
create or replace function public.erp_receipts_sync_invoice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[] := '{}';
  v_inv uuid;
  v_status text;
  v_total numeric(14,2);
  v_paid numeric(14,2);
begin
  if tg_op in ('UPDATE', 'DELETE') then v_ids := v_ids || old.invoice_id; end if;
  if tg_op in ('INSERT', 'UPDATE') then
    if new.amount < 0 or new.wht_amount < 0 or new.amount + new.wht_amount <= 0 then raise exception 'bad_number'; end if;
    v_ids := v_ids || new.invoice_id;
  end if;
  for v_inv in select distinct u from unnest(v_ids) u loop
    select i.status, i.total into v_status, v_total from public.erp_invoices i where i.id = v_inv for update;
    if not found then continue; end if;
    select coalesce(sum(r.amount + r.wht_amount), 0) into v_paid from public.erp_receipts r where r.invoice_id = v_inv;
    if tg_op in ('INSERT', 'UPDATE') and v_inv = new.invoice_id then
      if v_status in ('draft', 'void') then raise exception 'invoice_not_open'; end if;
      if v_paid > v_total then raise exception 'overpaid'; end if;
    end if;
    update public.erp_invoices i set
      paid_amount = v_paid,
      status = case when i.status in ('draft', 'void') then i.status
                    when v_paid <= 0 then 'issued'
                    when v_paid >= i.total then 'paid'
                    else 'partial' end
    where i.id = v_inv;
  end loop;
  return null;
end $$;
revoke all on function public.erp_receipts_sync_invoice() from public, anon, authenticated;

drop trigger if exists erp_receipts_sync on public.erp_receipts;
create trigger erp_receipts_sync after insert or update or delete on public.erp_receipts
  for each row execute function public.erp_receipts_sync_invoice();

-- ---------------------------------------------------------------- 4. one project per quotation
create unique index if not exists erp_projects_quotation_unique
  on public.erp_projects (quotation_id) where quotation_id is not null;
