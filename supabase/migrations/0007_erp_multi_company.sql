-- Keep erp_company as the single source of issuer data. Existing id=1 reads still select SEI.
begin;
set local search_path = pg_catalog;
alter table public.erp_company drop constraint if exists erp_company_id_check;
alter table public.erp_company
  add column if not exists code text,
  add column if not exists short_name text,
  add column if not exists color text,
  add column if not exists prefix text,
  add column if not exists vat_mode text not null default 'inclusive' check (vat_mode in ('inclusive','exclusive')),
  add column if not exists approver text,
  add column if not exists approver_role text,
  add column if not exists signature_path text,
  add column if not exists stamp_path text,
  add column if not exists signature_position jsonb,
  add column if not exists stamp_position jsonb,
  add column if not exists asset_sources jsonb not null default '{}',
  add column if not exists po_settings jsonb not null default '{}',
  add column if not exists quote_prefix text not null default '',
  add column if not exists quote_separator text not null default '/',
  add column if not exists po_prefix text not null default '',
  add column if not exists po_separator text not null default '/';
update public.erp_company set code='SEI',short_name='SEI',quote_prefix='QTN',quote_separator='-',
  po_prefix='DPS',po_separator='-' where id=1 and code is null;
insert into public.erp_company(id,code,short_name,name,name_en,po_prefix)
values (2,'BDS','BDS','BDS','','B'),(3,'SH','SH','SH','',''),(4,'SWE','SWE','SWE','','SW')
on conflict (id) do nothing;
alter table public.erp_company alter column code set not null;
create unique index if not exists erp_company_code on public.erp_company(code);

revoke update on public.erp_company from authenticated;
grant update(name,name_en,address,tax_id,phone,email,vat_rate,short_name,color,prefix,vat_mode,
 approver,approver_role,signature_path,stamp_path,signature_position,stamp_position,po_settings,
 quote_prefix,quote_separator,po_prefix,po_separator) on public.erp_company to authenticated;

-- One row per issuer, kind and Buddhist calendar year (last two digits as on the old forms).
create table if not exists public.erp_company_counters (
  company_id integer not null references public.erp_company(id),
  kind text not null check(kind in ('quotation','po')), yy text not null check(yy ~ '^[0-9]{2}$'),
  last_no bigint not null check(last_no>=0), primary key(company_id,kind,yy)
);
insert into public.erp_company_counters(company_id,kind,yy,last_no)
values (1,'po','69',140),(2,'po','69',30),(3,'po','69',10),(4,'po','69',51)
on conflict do nothing;

create table if not exists public.erp_quotation_requests (
  id text primary key, sheet_row integer, customer text, contact text, product text, spec text,
  due text, channel text, qty text, budget text, fiscal_year text, note text, mode text,
  status text not null default '', price text, address text, attention text, prices jsonb,
  quote_no text, pdf text, done boolean not null default false, done_at timestamptz,
  mark_data jsonb, sheet_data jsonb, updated_at timestamptz not null default now()
);
create table if not exists public.erp_quotation_archives (
  id uuid primary key default gen_random_uuid(), company_id integer references public.erp_company(id),
  name text not null, doc_no text, date_label text, file_type text, mime text, size_bytes bigint,
  state text, sha256 text, file_path text, extracted_path text, source_refs jsonb, detail jsonb,
  has_extracted boolean, created_at timestamptz default now(), updated_at timestamptz default now()
);
-- A separate, read-only sheet projection. It can contain duplicate or missing IDs/numbers.
create table if not exists public.erp_quotation_legacy_rows (
  source_row integer primary key, legacy_id text, doc_no text, company_code text,
  customer text, total numeric, source_data jsonb not null
);
alter table public.erp_quotation_legacy_rows enable row level security;
revoke all on public.erp_quotation_legacy_rows from public,anon,authenticated,service_role;
grant select on public.erp_quotation_legacy_rows to authenticated;
drop policy if exists "erp read" on public.erp_quotation_legacy_rows;
create policy "erp read" on public.erp_quotation_legacy_rows for select to authenticated using ((select public.erp_my_role()) is not null);
-- Immutable copy for source reconciliation and retry detection. No grants to app users.
create table if not exists public.erp_quotation_import_log (
  kind text not null, source_id text not null, source_data jsonb not null, primary key(kind,source_id)
);

do $$
declare t text;
begin
 foreach t in array array['erp_quotations','erp_purchase_orders','erp_invoices','erp_projects','erp_receipts','erp_expenses'] loop
  execute format('alter table public.%I add column if not exists company_id integer not null default 1 references public.erp_company(id)',t);
  execute format('create index if not exists %I on public.%I(company_id)',t||'_company',t);
 end loop;
 foreach t in array array['erp_quotations','erp_purchase_orders'] loop
  execute format('alter table public.%I drop constraint if exists %I',t,t||'_doc_no_key');
  execute format('create unique index if not exists %I on public.%I(company_id,btrim(doc_no))',t||'_company_number',t);
  execute format($ddl$alter table public.%I
    add column if not exists vat_mode text not null default 'exclusive' check (vat_mode in ('exclusive','inclusive','none')),
    add column if not exists form_data jsonb not null default '{}',
    add column if not exists history jsonb not null default '[]',
    add column if not exists manual_no boolean not null default false,
    add column if not exists deleted_at timestamptz,
    add column if not exists goods_amount numeric,
    alter column subtotal drop not null, alter column vat_amount drop not null,
    alter column total drop not null, alter column doc_date drop not null$ddl$,t);
 end loop;
 foreach t in array array['erp_quotation_items','erp_po_items'] loop
  execute format('alter table public.%I add column if not exists item_data jsonb not null default ''{}'', alter column amount drop not null',t);
 end loop;
 foreach t in array array['erp_customers','erp_products','erp_suppliers'] loop
  execute format('alter table public.%I add column if not exists deleted_at timestamptz',t);
 end loop;
end $$;
alter table public.erp_quotations
  alter column customer_id drop not null,
  add column if not exists request_id text references public.erp_quotation_requests(id) on delete restrict,
  add column if not exists batch_id text,
  add column if not exists date_label text,
  add column if not exists sent_at timestamptz,
  add column if not exists line_sent_at timestamptz;
alter table public.erp_quotations drop constraint if exists erp_quote_vat_mode;
alter table public.erp_quotations add constraint erp_quote_vat_mode check(vat_mode in ('exclusive','inclusive'));
create index if not exists erp_quotations_request on public.erp_quotations(request_id);
create index if not exists erp_quotations_batch on public.erp_quotations(batch_id);
alter table public.erp_quotations drop constraint if exists erp_quotations_status_check;
alter table public.erp_quotations add constraint erp_quotations_status_check
  check(status in ('draft','ready','sent_line','cancelled','sent','won','lost'));
alter table public.erp_purchase_orders
  alter column supplier_id drop not null,
  add column if not exists discount numeric not null default 0,
  add column if not exists shipping numeric not null default 0,
  add column if not exists after_discount numeric;
alter table public.erp_purchase_orders drop constraint if exists erp_purchase_orders_status_check;
alter table public.erp_purchase_orders add constraint erp_purchase_orders_status_check
  check(status in ('draft','issued','sent','received','cancelled','ordered','partial'));

-- Live saves still calculate in satang. Historical amounts use unrestricted numeric so
-- importing a nonstandard stored decimal does not silently round the owner's record.
-- A view referencing a column prevents even widening its numeric modifier. Temporarily
-- detach the view's column dependencies inside this transaction, preserving its OID,
-- output column types, downstream views and grants. Its final SELECT is below.
do $money$
declare signature text;
begin
 if exists(select from pg_attribute where attrelid='public.erp_purchase_orders'::regclass
      and attname='subtotal' and atttypmod<>-1) then
   select string_agg(format('null::%s as %I',format_type(atttypid,atttypmod),attname),',' order by attnum)
     into signature from pg_attribute where attrelid='public.erp_project_summary'::regclass
     and attnum>0 and not attisdropped;
   execute 'create or replace view public.erp_project_summary with (security_invoker=true) as select '||signature||' where false';
   drop trigger erp_guard_protected_fields on public.erp_quotations;
   drop trigger erp_guard_protected_fields on public.erp_purchase_orders;
   alter table public.erp_quotations alter column subtotal type numeric, alter column discount type numeric,
     alter column vat_amount type numeric, alter column total type numeric;
   alter table public.erp_purchase_orders alter column subtotal type numeric,
     alter column vat_amount type numeric, alter column total type numeric;
   create trigger erp_guard_protected_fields before update on public.erp_quotations for each row when (
     (new.doc_no,new.customer_id,new.subtotal,new.discount,new.vat_rate,new.vat_amount,new.total) is distinct from
     (old.doc_no,old.customer_id,old.subtotal,old.discount,old.vat_rate,old.vat_amount,old.total))
     execute function public.erp_guard_document_fields();
   create trigger erp_guard_protected_fields before update on public.erp_purchase_orders for each row when (
     (new.doc_no,new.supplier_id,new.subtotal,new.vat_rate,new.vat_amount,new.total,new.currency,new.exchange_rate) is distinct from
     (old.doc_no,old.supplier_id,old.subtotal,old.vat_rate,old.vat_amount,old.total,old.currency,old.exchange_rate))
     execute function public.erp_guard_document_fields();
 end if;
end $money$;

-- Let old callers omit company: derive it from the parent. A foreign key, including
-- company_id, keeps the relationship consistent even under concurrent parent edits.
do $$
declare r record; old_fk name;
begin
 for r in select * from (values ('erp_projects','quotation_id','erp_quotations'),
    ('erp_purchase_orders','project_id','erp_projects'),('erp_invoices','project_id','erp_projects'),
    ('erp_invoices','quotation_id','erp_quotations'),('erp_receipts','invoice_id','erp_invoices'),
    ('erp_expenses','po_id','erp_purchase_orders'),('erp_expenses','project_id','erp_projects')) v(t,col,parent) loop
  execute format('create unique index if not exists %I on public.%I(id,company_id)',r.parent||'_id_company',r.parent);
  -- Replace the old single-column FK. Keeping both makes PostgREST embeds ambiguous.
  select c.conname into old_fk from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid
   and c.conkey=array[a.attnum] where c.contype='f' and c.conrelid=format('public.%I',r.t)::regclass
   and c.confrelid=format('public.%I',r.parent)::regclass and a.attname=r.col;
  if old_fk is not null then execute format('alter table public.%I drop constraint %I',r.t,old_fk); end if;
  if not exists(select from pg_constraint where conrelid=format('public.%I',r.t)::regclass and conname=r.col||'_issuer_fk') then
   execute format('alter table public.%I add constraint %I foreign key (%I,company_id) references public.%I(id,company_id) on delete restrict',r.t,r.col||'_issuer_fk',r.col,r.parent);
  end if;
 end loop;
end $$;
alter table public.erp_receipts alter column company_id drop default;
alter table public.erp_projects alter column company_id drop default;
alter table public.erp_expenses alter column company_id drop default;
create or replace function public.erp_inherit_company() returns trigger language plpgsql set search_path='' as $$
begin
 if new.company_id is null then
  if tg_table_name='erp_receipts' then
    select company_id into new.company_id from public.erp_invoices where id=new.invoice_id;
  elsif tg_table_name='erp_projects' then
    select company_id into new.company_id from public.erp_quotations where id=new.quotation_id;
  else
    select company_id into new.company_id from public.erp_projects where id=new.project_id;
    if new.company_id is null then
      select company_id into new.company_id from public.erp_purchase_orders where id=new.po_id;
    end if;
  end if;
  new.company_id:=coalesce(new.company_id,1);
 end if;
 return new;
end $$;
do $$ declare t text; begin
 foreach t in array array['erp_projects','erp_receipts','erp_expenses'] loop
 execute format('drop trigger if exists erp_inherit_company on public.%I',t);
 execute format('create trigger erp_inherit_company before insert or update on public.%I for each row execute function public.erp_inherit_company()',t);
 end loop;
end $$;

-- Number observation is separate from allocation: importing a number never consumes one.
create or replace function public.erp_observe_company_number(c integer,k text,num text,offset_by integer default 0)
returns void language plpgsql security definer set search_path='' as $$
declare m text[]:=regexp_match(num,'([0-9]{2})\s*[-/]\s*([0-9]+)\s*$');
begin
 if c is null or m is null then return; end if;
 insert into public.erp_company_counters(company_id,kind,yy,last_no)
 values(c,k,m[1],greatest(0,m[2]::bigint+offset_by))
 on conflict(company_id,kind,yy) do update set last_no=greatest(erp_company_counters.last_no,excluded.last_no)
 where erp_company_counters.last_no<excluded.last_no;
end $$;
create or replace function public.erp_track_company_number() returns trigger language plpgsql set search_path='' as $$
begin
 perform public.erp_observe_company_number(new.company_id,tg_argv[0],new.doc_no);
 return null;
end $$;
do $$ declare r record; begin
 for r in select * from (values ('erp_quotations','quotation'),('erp_quotation_archives','quotation'),('erp_purchase_orders','po')) v(t,k) loop
 execute format('drop trigger if exists erp_track_company_number on public.%I',r.t);
 execute format('create trigger erp_track_company_number after insert or update of doc_no,company_id on public.%I for each row execute function public.erp_track_company_number(%L)',r.t,r.k);
 end loop;
end $$;
create or replace function public.erp_issue_company_number(c integer,k text) returns text
language plpgsql set search_path='' as $$
declare y text:=to_char((now() at time zone 'Asia/Bangkok')+interval '543 years','YY');
 n bigint; fmt text;
begin
 select case k when 'quotation' then quote_prefix||y||quote_separator when 'po' then po_prefix||y||po_separator end
 into strict fmt from public.erp_company where id=c;
 insert into public.erp_company_counters(company_id,kind,yy,last_no) values(c,k,y,1)
 on conflict(company_id,kind,yy) do update set last_no=erp_company_counters.last_no+1 returning last_no into n;
 return fmt||lpad(n::text,greatest(3,length(n::text)),'0');
end $$;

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
  v_company int;
  v_existing_company int;
  v_existing_mode text;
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
      select q.status, q.updated_at, q.doc_no, q.company_id, q.vat_mode, q.deleted_at, q.form_data into v_status, v_updated, v_doc_no, v_existing_company, v_existing_mode, v_deleted, v_form
        from public.erp_quotations q where q.id = v_id for update;
    elsif p_kind = 'po' then
      select q.status, q.updated_at, q.doc_no, q.company_id, q.vat_mode, q.deleted_at, q.form_data into v_status, v_updated, v_doc_no, v_existing_company, v_existing_mode, v_deleted, v_form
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
  v_mode := case when p_kind='invoice' then 'exclusive' else coalesce(nullif(h->>'vat_mode',''),v_existing_mode,
    case when p_kind='quotation' then (select vat_mode from public.erp_company where id=v_company) else 'exclusive' end) end;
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
      insert into public.erp_purchase_orders (id, company_id, status, vat_mode, form_data, goods_amount, manual_no, doc_no, doc_date, supplier_id, project_id, currency, exchange_rate,
                                              vat_rate, subtotal, vat_amount, total, expected_date, discount, after_discount, shipping, note)
      values (v_id, v_company, v_status, v_mode, v_form, v_lines, v_manual is not null, v_doc_no, v_doc_date, v_party, nullif(h->>'project_id', '')::uuid, v_currency, v_rate,
              v_vat_rate, v_sub, v_vat, v_total, nullif(h->>'expected_date', '')::date, v_discount, v_lines-v_discount, v_shipping, coalesce(h->>'note', ''))
      returning id, updated_at into v_id, v_updated;
    else
      update public.erp_purchase_orders set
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
  return jsonb_build_object('id', v_id, 'doc_no', v_doc_no, 'status', v_status, 'updated_at', v_updated,
    'subtotal', v_sub, 'discount', v_discount, 'vat_rate', v_vat_rate, 'vat_amount', v_vat,
    'wht_rate', v_wht_rate, 'wht_amount', v_wht, 'total', v_total);
end $$;

-- Make a multi-company save atomic across the selected quote siblings.
create or replace function public.erp_save_quotation_batch(p_documents jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare d jsonb; result jsonb:='[]'; batch text;
begin
 if jsonb_typeof(p_documents) is distinct from 'array' then raise exception 'bad_items'; end if;
 if jsonb_array_length(p_documents) not between 1 and 4 then raise exception 'bad_items'; end if;
 if exists(select from jsonb_array_elements(p_documents) e group by (e->'header'->>'company_id')::integer
           having count(*)>1 or (e->'header'->>'company_id')::integer is null)
    or exists(select from jsonb_array_elements(p_documents) e group by (e->>'id')::uuid
           having count(*)>1 or (e->>'id')::uuid is null) then raise exception 'bad_items'; end if;
 select min(e->'header'->>'batch_id') into batch from jsonb_array_elements(p_documents) e;
 if coalesce(batch,'')='' or exists(select from jsonb_array_elements(p_documents) e
     where (e->'header'->>'batch_id') is distinct from batch) then raise exception 'bad_items'; end if;
 for d in select value from jsonb_array_elements(p_documents) order by (value->'header'->>'company_id')::integer loop
  result:=result||jsonb_build_array(public.erp_save_document('quotation',(d->>'id')::uuid,
     d->'header',d->'items',(d->>'expected_updated_at')::timestamptz));
 end loop;
 return result;
end $$;

-- Only this RPC can toggle trash. Purge still passes the 0006 draft-only and FK checks.
create or replace function public.erp_set_document_trash(p_kind text,p_id uuid,p_deleted boolean,p_expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t text; outrow jsonb; version timestamptz;
begin
 if coalesce(public.erp_my_role(),'') not in ('admin','manager') then raise exception 'not_allowed' using errcode='42501'; end if;
 t:=case p_kind when 'quotation' then 'erp_quotations' when 'po' then 'erp_purchase_orders' end;
 if t is null or p_deleted is null then raise exception 'bad_kind'; end if;
 execute format('select updated_at from public.%I where id=$1 for update',t) into version using p_id;
 if version is null then raise exception 'not_found'; end if;
 if version is distinct from p_expected_updated_at then raise exception 'conflict'; end if;
 perform set_config('erp.doc_save','1',true);
 execute format('update public.%I a set deleted_at=case when $2 then coalesce(deleted_at,clock_timestamp()) end where id=$1 returning jsonb_build_object(''id'',id,''deleted_at'',deleted_at,''updated_at'',updated_at)',t)
 into outrow using p_id,p_deleted;
 perform set_config('erp.doc_save','',true);
 return outrow;
end $$;
create or replace function public.erp_draft_trash_purge() returns trigger language plpgsql set search_path='' as $$
begin
 if old.deleted_at is null or old.status<>'draft' then raise exception 'locked_status'; end if;
 return old;
end $$;

create or replace function public.erp_document_history() returns trigger language plpgsql set search_path='' as $$
declare entry jsonb;
begin
 if tg_op='INSERT' then
   if current_setting('erp.doc_save',true) is distinct from '1' then return new; end if;
   entry:=jsonb_build_object('from',null,'to',new.status);
 elsif new.status is distinct from old.status or new.doc_no is distinct from old.doc_no then
   entry:=jsonb_build_object('from',old.status,'to',new.status);
   if new.doc_no<>old.doc_no then
     entry:=entry||jsonb_build_object('oldNo',old.doc_no,'newNo',new.doc_no);
   end if;
   if tg_table_name='erp_quotations' and new.status='sent_line' then
     new.line_sent_at:=coalesce(new.line_sent_at,clock_timestamp());
   end if;
 else return new;
 end if;
 new.history:=new.history||jsonb_build_array(entry||jsonb_build_object('at',clock_timestamp(),'by',public.erp_my_id()));
 return new;
end $$;
do $$ declare t text; protected text; begin
 foreach t in array array['erp_quotations','erp_purchase_orders'] loop
  protected:=case t when 'erp_quotations' then 'new.request_id,new.batch_id,new.sent_at,new.line_sent_at'
    else 'new.discount,new.after_discount,new.shipping' end;
  protected:=protected||',new.company_id,new.vat_mode,new.goods_amount,new.form_data,new.manual_no,new.history,new.deleted_at';
  execute format('drop trigger if exists erp_guard_company_fields on public.%I',t);
  execute format('create trigger erp_guard_company_fields before update on public.%I for each row when ((%s) is distinct from (%s)) execute function public.erp_guard_document_fields()',t,protected,replace(protected,'new.','old.'));
  execute format('drop trigger if exists erp_history on public.%I',t);
  execute format('create trigger erp_history before insert or update on public.%I for each row execute function public.erp_document_history()',t);
  execute format('drop trigger if exists erp_guard_trashed on public.%I',t);
  execute format('create trigger erp_guard_trashed before update on public.%I for each row when (old.deleted_at is not null and old.deleted_at is not distinct from new.deleted_at) execute function public.erp_guard_document_fields()',t);
  execute format('drop trigger if exists erp_trash_purge on public.%I',t);
  execute format('create trigger erp_trash_purge before delete on public.%I for each row execute function public.erp_draft_trash_purge()',t);
 end loop;
end $$;
drop trigger if exists erp_guard_company_fields on public.erp_invoices;
create trigger erp_guard_company_fields before update on public.erp_invoices for each row
 when (new.company_id is distinct from old.company_id) execute function public.erp_guard_document_fields();

-- If an invoice supplies just a milestone, its project is implied. Keep both links consistent.
create unique index if not exists erp_milestones_id_project on public.erp_milestones(id,project_id);
do $$ declare old_fk name; begin
 select c.conname into old_fk from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and c.conkey=array[a.attnum]
 where c.contype='f' and c.conrelid='public.erp_invoices'::regclass and c.confrelid='public.erp_milestones'::regclass and a.attname='milestone_id';
 if old_fk is not null then execute format('alter table public.erp_invoices drop constraint %I',old_fk); end if;
 if not exists(select from pg_constraint where conrelid='public.erp_invoices'::regclass and conname='erp_invoice_milestone_project') then
  alter table public.erp_invoices add constraint erp_invoice_milestone_project
    foreign key(milestone_id,project_id) references public.erp_milestones(id,project_id) on delete restrict;
 end if;
end $$;
create or replace function public.erp_invoice_milestone_project() returns trigger language plpgsql set search_path='' as $$
begin
 if new.milestone_id is not null and new.project_id is null then
   select project_id into strict new.project_id from public.erp_milestones where id=new.milestone_id;
 end if;
 return new;
end $$;
drop trigger if exists erp_invoice_milestone_project on public.erp_invoices;
create trigger erp_invoice_milestone_project before insert or update of project_id,milestone_id on public.erp_invoices
 for each row execute function public.erp_invoice_milestone_project();

-- Counter changes happen through document writes, including new archive metadata.
alter function public.erp_track_company_number() security definer;
alter table public.erp_company_counters enable row level security;
alter table public.erp_quotation_import_log enable row level security;
revoke all on public.erp_company_counters,public.erp_quotation_import_log from public, anon, authenticated, service_role;
grant select on public.erp_company_counters to authenticated;
drop policy if exists "erp read" on public.erp_company_counters;
create policy "erp read" on public.erp_company_counters for select to authenticated using ((select public.erp_my_role()) is not null);
do $$ declare t text; begin
 foreach t in array array['erp_quotation_requests','erp_quotation_archives'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select,insert,update,delete on public.%I to authenticated',t);
  execute format('drop policy if exists "erp read" on public.%I',t);
  execute format('drop policy if exists "erp insert" on public.%I',t);
  execute format('drop policy if exists "erp update" on public.%I',t);
  execute format('drop policy if exists "erp delete" on public.%I',t);
  execute format('create policy "erp read" on public.%I for select to authenticated using ((select public.erp_my_role()) is not null)',t);
  execute format('create policy "erp insert" on public.%I for insert to authenticated with check ((select public.erp_my_role()) in (''admin'',''manager'',''staff''))',t);
  execute format('create policy "erp update" on public.%I for update to authenticated using ((select public.erp_my_role()) in (''admin'',''manager'',''staff'')) with check ((select public.erp_my_role()) in (''admin'',''manager'',''staff''))',t);
  execute format('create policy "erp delete" on public.%I for delete to authenticated using ((select public.erp_my_role()) in (''admin'',''manager''))',t);
  execute format('drop trigger if exists erp_touch on public.%I',t);
  execute format('create trigger erp_touch before update on public.%I for each row execute function public.set_updated_at()',t);
 end loop;
end $$;
revoke all on function public.erp_inherit_company(), public.erp_observe_company_number(integer,text,text,integer),
 public.erp_track_company_number(),public.erp_issue_company_number(integer,text),public.erp_document_history(),
 public.erp_draft_trash_purge(), public.erp_invoice_milestone_project(),
 public.erp_save_quotation_batch(jsonb), public.erp_set_document_trash(text,uuid,boolean,timestamptz)
 from public,anon,authenticated,service_role;
create or replace function public.erp_set_number_floor(c integer,k text,year_suffix text,next_value bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare n bigint;
begin
 if coalesce(public.erp_my_role(),'') not in ('admin','manager') then raise exception 'not_allowed' using errcode='42501'; end if;
 if next_value is null or next_value<1 or next_value>999999999999 then raise exception 'bad_number'; end if;
 insert into public.erp_company_counters(company_id,kind,yy,last_no) values(c,k,year_suffix,next_value-1)
 on conflict(company_id,kind,yy) do update set last_no=greatest(erp_company_counters.last_no,excluded.last_no) returning last_no+1 into n;
 return n;
end $$;
revoke all on function public.erp_set_number_floor(integer,text,text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.erp_set_number_floor(integer,text,text,bigint) to authenticated;
grant execute on function public.erp_save_quotation_batch(jsonb),public.erp_set_document_trash(text,uuid,boolean,timestamptz) to authenticated;

-- Keep raw file bytes in the Storage service; its metadata is managed only by that service.
insert into storage.buckets(id,name,public) values('erp-quotation-files','erp-quotation-files',false)
on conflict(id) do update set public=false where storage.buckets.public;
drop policy if exists erp_quote_asset_read on storage.objects;
drop policy if exists erp_quote_asset_add on storage.objects;
drop policy if exists erp_quote_asset_edit on storage.objects;
drop policy if exists erp_quote_asset_delete on storage.objects;
create policy erp_quote_asset_read on storage.objects for select to authenticated
 using(bucket_id='erp-quotation-files' and (select public.erp_my_role()) is not null);
create or replace function public.erp_asset_write_allowed(path text) returns boolean language sql stable set search_path='' as $$
 select case when split_part(path,'/',1)='archives' then public.erp_my_role() in ('admin','manager','staff')
 when split_part(path,'/',1)='companies' then public.erp_my_role() in ('admin','manager') else false end
$$;
revoke all on function public.erp_asset_write_allowed(text) from public,anon;
grant execute on function public.erp_asset_write_allowed(text) to authenticated;
create policy erp_quote_asset_add on storage.objects for insert to authenticated
 with check(bucket_id='erp-quotation-files' and public.erp_asset_write_allowed(name));
create policy erp_quote_asset_edit on storage.objects for update to authenticated
 using(bucket_id='erp-quotation-files' and public.erp_asset_write_allowed(name))
 with check(bucket_id='erp-quotation-files' and public.erp_asset_write_allowed(name));
create policy erp_quote_asset_delete on storage.objects for delete to authenticated
 using(bucket_id='erp-quotation-files' and public.erp_asset_write_allowed(name) and (select public.erp_my_role()) in ('admin','manager'));

-- Parametrised, service-role-only import. One source record and all its lines are a unit.
-- The CLI wraps all calls in one transaction. Source changes are explicit conflicts.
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
revoke all on function public.erp_import_old_record(text,text,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.erp_import_old_record(text,text,jsonb,jsonb,jsonb) to service_role;

-- Exact line inputs, including section headings or missing historical price cells.
alter table public.erp_quotation_items alter column qty type numeric, alter column unit_price type numeric, alter column amount type numeric,
  alter column qty drop not null, alter column unit_price drop not null;
alter table public.erp_po_items alter column qty type numeric, alter column unit_price type numeric, alter column amount type numeric,
  alter column qty drop not null, alter column unit_price drop not null;
create or replace function public.erp_bind_import_asset(owner_key text,k text,sha text) returns void
language plpgsql security definer set search_path='' as $$
declare col text; target text; existing text;
begin
 if sha is null or sha !~ '^[a-f0-9]{64}$' then raise exception 'bad_asset'; end if;
 if k in ('signature','stamp') then
  col:=k||'_path'; target:='companies/'||owner_key||'/'||k||'/'||sha;
  execute format('select %I from public.erp_company where code=$1 for update',col) into strict existing using owner_key;
  if not exists(select from storage.objects where bucket_id='erp-quotation-files' and name=target)
    then raise exception 'asset_object_missing'; end if;
  if existing=target then return; end if;
  if existing is not null then raise exception 'asset_conflict'; end if;
  execute format('update public.erp_company set %I=$1 where code=$2',col) using target,owner_key;
 elsif k in ('file','extracted') then
  col:=k||'_path'; target:='archives/'||owner_key::uuid::text||'/'||k||'/'||sha;
  execute format('select %I from public.erp_quotation_archives where id=$1 for update',col) into strict existing using owner_key::uuid;
  if not exists(select from storage.objects where bucket_id='erp-quotation-files' and name=target)
    then raise exception 'asset_object_missing'; end if;
  if existing=target then return; end if;
  if existing is not null then raise exception 'asset_conflict'; end if;
  execute format('update public.erp_quotation_archives set %I=$1 where id=$2',col) using target,owner_key::uuid;
 else raise exception 'bad_asset'; end if;
end $$;
revoke all on function public.erp_bind_import_asset(text,text,text) from public,anon,authenticated;
grant execute on function public.erp_bind_import_asset(text,text,text) to service_role;


create or replace view public.erp_project_summary with (security_invoker = true) as
select p.id as project_id, p.code, p.name, p.status, p.contract_value,
  coalesce((select sum(i.subtotal) from public.erp_invoices i where i.project_id = p.id and i.status <> 'void' and i.status <> 'draft'), 0) as invoiced,
  coalesce((select sum(i.paid_amount) from public.erp_invoices i where i.project_id = p.id and i.status <> 'void'), 0) as received,
  coalesce((select sum((o.subtotal + o.shipping) * o.exchange_rate) from public.erp_purchase_orders o where o.project_id = p.id and o.deleted_at is null and o.status <> 'cancelled' and o.status <> 'draft'), 0) as po_cost,
  coalesce((select sum(s.freight_cost + s.duty_cost + s.other_cost) from public.erp_shipments s join public.erp_purchase_orders o on o.id = s.po_id where o.project_id = p.id and o.deleted_at is null and s.status <> 'cancelled'), 0) as import_cost,
  coalesce((select sum(e.amount) from public.erp_expenses e where e.project_id = p.id and e.po_id is null), 0) as expense_cost,
  coalesce((select sum(i.total) from public.erp_invoices i where i.project_id = p.id and i.status <> 'void' and i.status <> 'draft'), 0) as invoiced_total,
  coalesce((select sum(round(i.paid_amount * i.subtotal / nullif(i.total, 0), 2)) from public.erp_invoices i where i.project_id = p.id and i.status <> 'void'), 0) as received_net, p.company_id,
  (select count(*) from public.erp_purchase_orders o where o.project_id=p.id and o.deleted_at is null and o.status not in ('draft','cancelled') and o.subtotal is null) as po_missing_cost_count
from public.erp_projects p;

commit;
