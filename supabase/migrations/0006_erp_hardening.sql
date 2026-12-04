-- ERP Survey: document write boundaries, delete integrity and atomic admin setup.
-- Before applying, save the rollback SQL using the read-only query after COMMIT.
begin;
set local search_path = pg_catalog;

-- The transaction-local flag is cleared on return and rolled back on error. The
-- invoker-mode header trigger also checks the function owner, so the flag alone grants nothing.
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
  v_currency text;
  v_rate numeric(14,6);
  v_bad int;
begin
  -- Supabase does not let the owner attach a custom setting to a function, so the flag is set
  -- for the transaction here and cleared before returning (an error rolls it back anyway).
  perform set_config('erp.doc_save', '1', true);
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
  if v_sub < 0 then raise exception 'bad_number'; end if;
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

  perform set_config('erp.doc_save', '', true);
  return jsonb_build_object('id', v_id, 'doc_no', v_doc_no, 'status', v_status, 'updated_at', v_updated,
    'subtotal', v_sub, 'discount', v_discount, 'vat_rate', v_vat_rate, 'vat_amount', v_vat,
    'wht_rate', v_wht_rate, 'wht_amount', v_wht, 'total', v_total);
end $$;

revoke insert, update, delete on public.erp_quotation_items, public.erp_po_items, public.erp_invoice_items from authenticated;
revoke insert on public.erp_quotations, public.erp_purchase_orders, public.erp_invoices from authenticated;

create or replace function public.erp_guard_document_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_setting('erp.doc_save', true) = '1' and current_user = (
    select pg_get_userbyid(p.proowner) from pg_proc p
    where p.oid = 'public.erp_save_document(text,uuid,jsonb,jsonb,timestamptz)'::regprocedure
  ) then return new; end if;
  raise exception 'not_allowed' using errcode = '42501';
end $$;
revoke all on function public.erp_guard_document_fields() from public, anon, authenticated;

-- Compare values, so status, dates, notes and receipt-driven updates retain their existing behavior.
drop trigger if exists erp_guard_protected_fields on public.erp_quotations;
create trigger erp_guard_protected_fields before update on public.erp_quotations
  for each row when (
    (new.doc_no, new.customer_id, new.subtotal, new.discount, new.vat_rate, new.vat_amount, new.total)
    is distinct from
    (old.doc_no, old.customer_id, old.subtotal, old.discount, old.vat_rate, old.vat_amount, old.total)
  ) execute function public.erp_guard_document_fields();

drop trigger if exists erp_guard_protected_fields on public.erp_purchase_orders;
create trigger erp_guard_protected_fields before update on public.erp_purchase_orders
  for each row when (
    (new.doc_no, new.supplier_id, new.subtotal, new.vat_rate, new.vat_amount, new.total, new.currency, new.exchange_rate)
    is distinct from
    (old.doc_no, old.supplier_id, old.subtotal, old.vat_rate, old.vat_amount, old.total, old.currency, old.exchange_rate)
  ) execute function public.erp_guard_document_fields();

drop trigger if exists erp_guard_protected_fields on public.erp_invoices;
create trigger erp_guard_protected_fields before update on public.erp_invoices
  for each row when (
    (new.doc_no, new.customer_id, new.subtotal, new.vat_rate, new.vat_amount, new.wht_rate, new.wht_amount, new.total)
    is distinct from
    (old.doc_no, old.customer_id, old.subtotal, old.vat_rate, old.vat_amount, old.wht_rate, old.wht_amount, old.total)
  ) execute function public.erp_guard_document_fields();

create or replace function public.erp_guard_draft_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status <> 'draft' then raise exception 'locked_status'; end if;
  return old;
end $$;
revoke all on function public.erp_guard_draft_delete() from public, anon, authenticated;

drop trigger if exists erp_guard_delete on public.erp_quotations;
create trigger erp_guard_delete before delete on public.erp_quotations
  for each row execute function public.erp_guard_draft_delete();

drop trigger if exists erp_guard_delete on public.erp_purchase_orders;
create trigger erp_guard_delete before delete on public.erp_purchase_orders
  for each row execute function public.erp_guard_draft_delete();

do $foreign_keys$
declare
  spec record;
  fk record;
begin
  for spec in select * from (values
    ('erp_invoices', 'project_id', 'erp_projects'),
    ('erp_invoices', 'milestone_id', 'erp_milestones'),
    ('erp_invoices', 'quotation_id', 'erp_quotations'),
    ('erp_purchase_orders', 'project_id', 'erp_projects'),
    ('erp_expenses', 'project_id', 'erp_projects'),
    ('erp_expenses', 'po_id', 'erp_purchase_orders'),
    ('erp_shipments', 'po_id', 'erp_purchase_orders'),
    ('erp_projects', 'quotation_id', 'erp_quotations')
  ) as targets(child, col, parent) loop
    -- Resolve the actual single-column FK. Fail the transaction on missing or ambiguous schema.
    select c.conname, c.confdeltype, pg_get_constraintdef(c.oid) as definition into strict fk
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and c.conkey = array[a.attnum]
      join pg_attribute p on p.attrelid = c.confrelid and c.confkey = array[p.attnum]
      where c.contype = 'f' and c.conrelid = format('public.%I', spec.child)::regclass
        and c.confrelid = format('public.%I', spec.parent)::regclass
        and a.attname = spec.col and p.attname = 'id';
    if fk.confdeltype = 'r' then continue; end if;
    if fk.confdeltype <> 'n' or position('ON DELETE SET NULL' in fk.definition) = 0 then
      raise exception 'Unexpected foreign key action on %.%', spec.child, spec.col;
    end if;
    execute format('alter table public.%I drop constraint %I, add constraint %I %s',
      spec.child, fk.conname, fk.conname, replace(fk.definition, 'ON DELETE SET NULL', 'ON DELETE RESTRICT'));
  end loop;
end $foreign_keys$;

-- An installed ERP remains installed even if its existing admin accounts need recovery.
create or replace function public.erp_auth_has_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.erp_users)
$$;

create or replace function public.erp_guard_last_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Only the removal/demotion/deactivation of an active admin can reduce the count.
  if old.active and old.role = 'admin' then
    if tg_op = 'UPDATE' then
      if new.active and new.role = 'admin' then return new; end if;
    end if;
    perform pg_advisory_xact_lock(76221, 6);
    if current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
      raise exception 'conflict' using errcode = '40001';
    end if;
    if not exists (select 1 from public.erp_users where role = 'admin' and active and id <> old.id) then
      raise exception 'last_admin';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.erp_guard_last_admin() from public, anon, authenticated;
drop trigger if exists erp_guard_last_admin on public.erp_users;
create trigger erp_guard_last_admin before update or delete on public.erp_users
  for each row execute function public.erp_guard_last_admin();

drop function if exists public.erp_auth_create(text,text,text,uuid,text,text);
create or replace function public.erp_auth_create(p_name text, p_pin text, p_role text, p_auth_user_id uuid, p_email text, p_password text,
  p_setup boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  -- The old Edge bundle omits p_setup. During rollout it can only attempt first-user setup.
  perform pg_advisory_xact_lock(76221, 6);
  if p_setup is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_setup then
    -- The existence check after waiting needs a fresh statement snapshot.
    if current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
      raise exception 'conflict' using errcode = '40001';
    end if;
    if public.erp_auth_has_admin() then raise exception 'has_admin'; end if;
    if p_role is distinct from 'admin' then raise exception 'not_allowed' using errcode = '42501'; end if;
  elsif not public.erp_auth_has_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if btrim(coalesce(p_name, '')) = '' or length(btrim(p_name)) > 60 then raise exception 'bad_name'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4,8}$' then raise exception 'bad_pin'; end if;
  insert into public.erp_users (name, role, auth_user_id) values (btrim(p_name), p_role, p_auth_user_id) returning id into v_id;
  insert into public.erp_user_secrets (user_id, pin_hash, auth_email, auth_password)
  values (v_id, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), p_email, p_password);
  return v_id;
end $$;
revoke all on function public.erp_auth_create(text,text,text,uuid,text,text,boolean) from public, anon, authenticated;
grant execute on function public.erp_auth_create(text,text,text,uuid,text,text,boolean) to service_role;

-- Same bcrypt work factor for an unknown/inactive account as for PIN creation/reset.
create or replace function public.erp_auth_verify(p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.erp_users; s public.erp_user_secrets; n int;
begin
  select * into u from public.erp_users where lower(name) = lower(btrim(p_name));
  if not found or not u.active then
    perform extensions.crypt(coalesce(p_pin, ''), extensions.gen_salt('bf', 10));
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  select * into s from public.erp_user_secrets where user_id = u.id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if s.locked_until is not null and s.locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', s.locked_until);
  end if;
  if s.pin_hash = extensions.crypt(coalesce(p_pin, ''), s.pin_hash) then
    update public.erp_user_secrets set failed_attempts = 0, locked_until = null where user_id = u.id;
    return jsonb_build_object('ok', true, 'user_id', u.id, 'name', u.name, 'role', u.role,
                              'email', s.auth_email, 'password', s.auth_password);
  end if;
  n := s.failed_attempts + 1;
  if n >= 5 then
    update public.erp_user_secrets set failed_attempts = 0, locked_until = now() + interval '15 minutes' where user_id = u.id;
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', now() + interval '15 minutes');
  end if;
  update public.erp_user_secrets set failed_attempts = n where user_id = u.id;
  return jsonb_build_object('ok', false, 'reason', 'invalid', 'tries_left', 5 - n);
end $$;

commit;

/* Optional rollback for the 0001–0005 baseline, run by the migration owner.
Before applying 0006, execute the SELECT below in the existing database and save its
output in order (psql -XAt). If rolling back, run that output as one script and
redeploy the matching pre-0006 erp-auth bundle together. The query preserves local FK names.

-- Run against the pre-0006 database. Save the query output (one column, tuples only) as rollback.sql.
with fk(child,col) as (values
 ('erp_invoices','project_id'), ('erp_invoices','milestone_id'), ('erp_invoices','quotation_id'),
 ('erp_purchase_orders','project_id'), ('erp_expenses','project_id'), ('erp_expenses','po_id'),
 ('erp_shipments','po_id'), ('erp_projects','quotation_id')),
undo(seq,ddl) as (
  select 1, 'begin; set local search_path = public, pg_catalog;'
  union all select 2, format('drop trigger %I on public.%I;', name, tab)
    from (values ('erp_guard_protected_fields','erp_quotations'), ('erp_guard_protected_fields','erp_purchase_orders'),
      ('erp_guard_protected_fields','erp_invoices'), ('erp_guard_delete','erp_quotations'),
      ('erp_guard_delete','erp_purchase_orders'), ('erp_guard_last_admin','erp_users')) t(name,tab)
  union all select 3, 'drop function public.erp_guard_document_fields(), public.erp_guard_draft_delete(), public.erp_guard_last_admin(), public.erp_auth_create(text,text,text,uuid,text,text,boolean);'
  union all select 4, pg_get_functiondef(p.oid) || ';' from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in
      ('erp_save_document','erp_auth_verify','erp_auth_create','erp_auth_has_admin')
  union all select 5, format('alter table public.%I drop constraint %I, add constraint %I %s;',
      f.child,c.conname,c.conname,pg_get_constraintdef(c.oid))
    from fk f join pg_attribute a on a.attrelid = format('public.%I',f.child)::regclass and a.attname = f.col
    join pg_constraint c on c.conrelid = a.attrelid and c.conkey = array[a.attnum] and c.contype = 'f'
  union all select 6, 'revoke all on function public.erp_auth_create(text,text,text,uuid,text,text) from public, anon, authenticated; grant execute on function public.erp_auth_create(text,text,text,uuid,text,text) to service_role;'
  union all select 7, 'grant insert on public.erp_quotations, public.erp_purchase_orders, public.erp_invoices to authenticated; grant insert, update, delete on public.erp_quotation_items, public.erp_po_items, public.erp_invoice_items to authenticated;'
  union all select 8, 'commit;')
select ddl from undo order by seq, ddl;
*/
