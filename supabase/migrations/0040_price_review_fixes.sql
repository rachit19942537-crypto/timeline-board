-- Rollback: restore the function definitions and grants from 0033–0037, then
-- drop erp_timeline_reorder_checked, the 0040 triggers, roworder constraint and private receipts table.
-- Do not re-enable legacy undo on an untrusted log.
create table if not exists public.erp_price_merge_receipts (
  id bigint primary key references public.erp_price_log(id), payload jsonb not null
);
alter table public.erp_price_merge_receipts enable row level security;
revoke all on public.erp_price_merge_receipts from public, anon, authenticated;

create or replace function public.erp_price_row_key(code text,name text)
returns text language sql immutable set search_path='' as $$
 select case when coalesce(code,'')='' then 'n:'||name when code ~ '^[ns]:' then 's:'||code else code end
$$;

-- Serialize direct writes, deletes and existing RPCs before their first row lock.
create or replace function public.erp_price_lock_writes() returns trigger
language plpgsql set search_path='' as $$ begin
 perform pg_advisory_xact_lock(hashtext('erp_price_ids')); return null;
end $$;
do $$ declare t text; begin
 foreach t in array array['erp_price_items','erp_price_contracts','erp_price_catalog','erp_price_lists'] loop
  execute format('drop trigger if exists price_write_lock on public.%I',t);
  execute format('create trigger price_write_lock before insert or update or delete on public.%I for each statement execute function public.erp_price_lock_writes()',t);
 end loop;
end $$;

create or replace function public.erp_price_order_valid(label text)
returns boolean language plpgsql immutable set search_path='' as $$
declare a jsonb;
begin
 a:=label::jsonb;
 if jsonb_typeof(a) is distinct from 'array' then return false; end if;
 return not exists(select from jsonb_array_elements(a) e where jsonb_typeof(e)<>'string');
exception when invalid_text_representation then return false;
end $$;
alter table public.erp_price_lists drop constraint if exists price_roworder_strings;
alter table public.erp_price_lists add constraint price_roworder_strings
 check(type <> 'roworder' or public.erp_price_order_valid(label)) not valid;

create or replace function public.erp_price_scoped_snapshot(keys text[], product text)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_object_agg(i.id,jsonb_build_array(i.contract_id,i.catalog_code,i.name,i.spec,i.price_total)),'{}')
 from public.erp_price_items i join public.erp_price_contracts c on c.id=i.contract_id
 where c.deleted_at is null and (i.catalog_code<>'' or c.product=$2) and public.erp_price_row_key(i.catalog_code,i.name)=any(keys)
$$;
-- Older callers do not specify a product. Require a unique product for name-only keys.
create or replace function public.erp_price_merge_snapshot(p_keys text[])
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare products integer; snapshot jsonb;
begin
 select count(distinct c.product) filter(where i.catalog_code=''),
   coalesce(jsonb_object_agg(i.id,jsonb_build_array(i.contract_id,i.catalog_code,i.name,i.spec,i.price_total)),'{}')
 into products,snapshot from public.erp_price_items i join public.erp_price_contracts c on c.id=i.contract_id
 where c.deleted_at is null and public.erp_price_row_key(i.catalog_code,i.name)=any(p_keys);
 if products>1 then raise exception 'พบรายการชื่อเดียวกันหลายสินค้า กรุณาเลือกสินค้า'; end if;
 return snapshot;
end $$;

-- The private receipt records complete row identities and versions, including
-- the case where a full job save reuses the same item id and amounts.
create or replace function public.erp_price_merge_versions(keys text[],product text)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select coalesce(jsonb_object_agg(i.id,jsonb_build_array(i.contract_id,i.xmin::text,i.ctid::text,c.updated_at,md5(to_jsonb(i)::text))),'{}')
 from public.erp_price_items i join public.erp_price_contracts c on c.id=i.contract_id
 where c.deleted_at is null and (i.catalog_code<>'' or c.product=$2) and public.erp_price_row_key(i.catalog_code,i.name)=any(keys)
$$;


create or replace function public.erp_price_patch_spec(spec text,patch jsonb)
returns text language sql immutable set search_path='' as $$
 select case when model='' then brand when brand='' then '/ '||model else brand||' / '||model end
 from (select btrim(coalesce(patch->>'brand',regexp_replace(spec,'[/|].*$','','s'))) brand,
              btrim(coalesce(patch->>'model',substring(spec from '[/|](.*)'),'')) model) parts
$$;

create or replace function public.erp_price_edit_row_text(
  p_code text, p_old_name text, p_patch jsonb, p_expected jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  scoped_product text;
  previous jsonb;
  ids text[];
  jobs text[];
  new_name text := p_patch->>'name';
  versions jsonb;
  master text;
begin
  if not coalesce(public.erp_price_write(), false) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_code is null or p_patch is null or jsonb_typeof(p_patch) <> 'object'
     or p_patch = '{}' or p_patch - 'name' - 'spec' - 'brand' - 'model' <> '{}'
     or (p_patch ? 'spec' and p_patch ?| array['brand','model'])
     or (p_patch ? 'brand' and (jsonb_typeof(p_patch->'brand') <> 'string' or p_patch->>'brand' ~ '[/|]'))
     or (p_patch ? 'model' and jsonb_typeof(p_patch->'model') <> 'string')
     or (p_patch ? 'name' and (jsonb_typeof(p_patch->'name') <> 'string' or new_name !~ '[^[:space:]]'))
     or (p_patch ? 'spec' and jsonb_typeof(p_patch->'spec') <> 'string') then
    raise exception 'กรุณาระบุชื่อรายการหรือรายละเอียดให้ถูกต้อง';
  end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  if p_code='' then
    select min(c.product) into scoped_product from public.erp_price_contracts c join public.erp_price_items i on i.contract_id=c.id
      where c.deleted_at is null and p_expected ? i.id having count(distinct c.product)=1;
    if scoped_product is null then raise exception 'กรุณาเลือกสินค้าให้ชัดเจนก่อนแก้ชื่อ'; end if;
  end if;
  select jsonb_object_agg(i.id, jsonb_build_object('name',i.name,'spec',i.spec)),
         array_agg(i.id), array_agg(distinct i.contract_id)
    into previous, ids, jobs
    from public.erp_price_items i join public.erp_price_contracts c on c.id = i.contract_id
   where c.deleted_at is null and i.catalog_code = p_code and (p_code <> '' or (c.product=scoped_product and i.name = p_old_name));
  if previous is null or previous is distinct from p_expected then
    raise exception 'ข้อมูลแถวนี้เปลี่ยนแล้ว กรุณาโหลดตารางใหม่ก่อนแก้ไข';
  end if;
  if p_code = '' and new_name is not null and new_name <> p_old_name then
    if exists (select 1 from public.erp_price_items i join public.erp_price_contracts c on c.id = i.contract_id
               where c.deleted_at is null and c.product=scoped_product and i.catalog_code='' and i.name=new_name) then
      raise exception 'ชื่อนี้ตรงกับแถวอื่น กรุณาใช้ชื่ออื่น';
    end if;
    update public.erp_price_lists l set label = (
      select jsonb_agg(case when k = 'n:' || p_old_name then 'n:' || new_name else k end order by pos)::text
        from jsonb_array_elements_text(l.label::jsonb) with ordinality parts(k,pos))
      where l.type = 'roworder' and l.value in
        (select c.product from public.erp_price_contracts c where c.id = any(jobs))
        and case when l.type = 'roworder' and public.erp_price_order_valid(l.label) then l.label::jsonb ? ('n:' || p_old_name) else false end;
  end if;
  update public.erp_price_items i set name = coalesce(new_name,i.name), spec = case when p_patch ?| array['brand','model'] then public.erp_price_patch_spec(i.spec,p_patch) else coalesce(p_patch->>'spec',i.spec) end
    where i.id = any(ids);
  -- Touch job versions so another editor's stale full-contract save detects the change.
  with touched as (update public.erp_price_contracts set product = product where id = any(jobs)
                   returning id,updated_at)
    select jsonb_object_agg(id,updated_at) into versions from touched;
  master := public.erp_price_catalog_for_row(p_code,p_old_name);
  if p_code='' and
     (select count(*) from public.erp_price_catalog where deleted_at is null and
       public.erp_price_label_key(name)=public.erp_price_label_key(p_old_name))>1 then
    raise exception 'พบหลาย SKU ที่ใช้ชื่อนี้ กรุณาเลือกรหัสสินค้าก่อนแก้ไข'; end if;
  if master is not null and p_code='' and exists(select from public.erp_price_items i
    join public.erp_price_contracts c on c.id=i.contract_id where c.deleted_at is null and
    (i.catalog_code=master or (c.product<>scoped_product and i.catalog_code='' and
     public.erp_price_label_key(i.name)=public.erp_price_label_key(p_old_name)))) then
    raise exception 'ชื่อในแค็ตตาล็อกใช้ร่วมกับสินค้าอื่น กรุณาเลือก SKU ให้ชัดเจน'; end if;
  update public.erp_price_catalog set name=coalesce(new_name,name),
    brand=case when p_patch ? 'brand' then btrim(p_patch->>'brand')
               when p_patch ? 'spec' then btrim(regexp_replace(p_patch->>'spec','[/|].*$','','s')) else brand end
    where code=master and (new_name is not null or p_patch ?| array['brand','spec']);
  return versions || jsonb_build_object('_catalogCode',master);
end $$;

create or replace function public.erp_price_edit_row_details(
  p_code text, p_old_name text, p_patch jsonb, p_expected jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
begin
  return public.erp_price_edit_row_text(p_code,p_old_name,p_patch,p_expected);
end $$;

create or replace function public.erp_price_merge_rows(p_source text,p_target_id text,p_job text,p_expected jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  scoped_product text; master text; target_master text; retired_at timestamptz;
  dest record; target_key text; keys text[]; snapshot jsonb; moved jsonb; jobs text[];
  conflicts text; rec record; new_order text; orders jsonb := '{}'; receipt bigint;
begin
  if not coalesce(public.erp_price_write(),false) then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  select i.catalog_code,i.name,i.spec into strict dest from public.erp_price_items i
    join public.erp_price_contracts c on c.id=i.contract_id where i.id=p_target_id and c.deleted_at is null;
  target_key := public.erp_price_row_key(dest.catalog_code,dest.name);
  if target_key=p_source then raise exception 'รายการนี้อยู่ในแถวปลายทางแล้ว'; end if;
  keys := array[p_source,target_key];
  select min(c.product) into scoped_product from public.erp_price_items i join public.erp_price_contracts c on c.id=i.contract_id
   where p_expected ? i.id and i.catalog_code='' and c.deleted_at is null having count(distinct c.product)=1;
  snapshot := public.erp_price_scoped_snapshot(keys,scoped_product);
  if not (snapshot ? p_target_id) or snapshot is distinct from p_expected then raise exception 'ข้อมูลเปลี่ยนแล้ว กรุณาโหลดตารางใหม่'; end if;
  select jsonb_object_agg(e.key,e.value),array_agg(distinct e.value->>0) into moved,jobs
    from jsonb_each(snapshot) e where public.erp_price_row_key(e.value->>1,e.value->>2)=p_source
    and (p_job is null or e.value->>0=p_job);
  if moved is null then raise exception 'ไม่พบรายการต้นทาง'; end if;
  if dest.catalog_code='' and exists(select from public.erp_price_contracts where id=any(jobs) and product<>scoped_product) then
    raise exception 'รายการไม่มี SKU อยู่คนละสินค้า กรุณาเลือกงานหรือ SKU ปลายทาง'; end if;
  select string_agg(coalesce(nullif(c.contract_no,''),c.id)||' ('||c.fiscal_year||')',', ' order by c.id)
    into conflicts from public.erp_price_contracts c where c.id=any(jobs) and
    (select count(*) from jsonb_each(snapshot) e where e.value->>0=c.id)>1;
  if conflicts is not null then raise exception 'รวมไม่ได้ งานต่อไปนี้จะมีรายการซ้ำ: %',conflicts; end if;

  select public.erp_price_catalog_for_row(value->>1,value->>2) into master from jsonb_each(moved) limit 1;
  target_master := public.erp_price_catalog_for_row(dest.catalog_code,dest.name);
  update public.erp_price_items i set catalog_code=dest.catalog_code,name=dest.name,
    spec=case when btrim(i.spec)='' then dest.spec else i.spec end where moved ? i.id;
  if master is not null and master is distinct from target_master then
    update public.erp_price_catalog k set active=false where k.code=master and k.active
      and not exists (select 1 from public.erp_price_items i join public.erp_price_contracts c on c.id=i.contract_id
        where c.deleted_at is null and (i.catalog_code=k.code or
          (i.catalog_code='' and public.erp_price_catalog_for_row('',i.name)=k.code)))
      returning k.updated_at into retired_at;
  end if;
  for rec in select l.value,l.label from public.erp_price_lists l where l.type='roworder'
    and l.value in (select product from public.erp_price_contracts where id=any(jobs)) for update loop
    -- Keep the source position if other jobs of this product still use it.
    if exists (select 1 from public.erp_price_items i join public.erp_price_contracts c on c.id=i.contract_id
      where c.deleted_at is null and c.product=rec.value and public.erp_price_row_key(i.catalog_code,i.name)=p_source)
    then continue; end if;
    if not public.erp_price_order_valid(rec.label) then raise exception 'ลำดับแถวไม่ถูกต้อง กรุณาจัดลำดับใหม่'; end if;
    if rec.label::jsonb ? p_source then
      select coalesce(jsonb_agg(case when k=p_source then target_key else k end order by pos),'[]')::text
        into new_order from jsonb_array_elements_text(rec.label::jsonb) with ordinality a(k,pos)
        where k<>p_source or not (rec.label::jsonb ? target_key);
      update public.erp_price_lists set label=new_order where type='roworder' and value=rec.value;
      orders := orders || jsonb_build_object(rec.value,jsonb_build_array(rec.label,new_order));
    end if;
  end loop;
  update public.erp_price_contracts set product=product where id=any(jobs);
  -- Store only reversible text and list changes, never financial amounts in the readable log.
  insert into public.erp_price_log(user_name,action,table_name,ref)
    select u.name,'merge_rows','Items',target_key from public.erp_users u where u.id=public.erp_my_id()
    returning id into strict receipt;
  insert into public.erp_price_merge_receipts(id,payload) values(receipt,
    jsonb_build_object('actor',public.erp_my_id(),'keys',keys,'product',scoped_product,
      'retired',case when retired_at is not null then jsonb_build_object('code',master,'at',retired_at) end,
      'before',(select jsonb_object_agg(key,value - 4) from jsonb_each(moved)),
      'after',public.erp_price_merge_versions(keys,scoped_product),'orders',orders));
  return receipt;
end $$;

create or replace function public.erp_price_undo_merge(p_receipt bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare r jsonb; keys text[]; entry record; current_order text;
begin
  if not coalesce(public.erp_price_write(),false) then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  delete from public.erp_price_merge_receipts where id=p_receipt returning payload into r;
  if not found then raise exception 'เลิกทำไม่ได้: เป็นประวัติเดิมหรือเลิกทำไปแล้ว'; end if;
  if r->>'actor' is distinct from public.erp_my_id()::text then raise insufficient_privilege; end if;
  keys:=array(select jsonb_array_elements_text(r->'keys'));
  if public.erp_price_merge_versions(keys,r->>'product') is distinct from r->'after'
  then raise exception 'ข้อมูลเปลี่ยนแล้ว เลิกทำการรวมครั้งนี้ไม่ได้'; end if;
  if r->>'retired' is not null then
    update public.erp_price_catalog set active=true where code=r->'retired'->>'code' and not active
      and deleted_at is null and updated_at=(r->'retired'->>'at')::timestamptz;
    if not found then raise exception 'ข้อมูลสินค้าเปลี่ยนแล้ว เลิกทำไม่ได้'; end if;
  end if;
  for entry in select * from jsonb_each(r->'orders') loop
    select label into current_order from public.erp_price_lists where type='roworder' and value=entry.key for update;
    if current_order is distinct from entry.value->>1 then raise exception 'ลำดับแถวเปลี่ยนแล้ว เลิกทำไม่ได้'; end if;
    update public.erp_price_lists set label=entry.value->>0 where type='roworder' and value=entry.key;
  end loop;
  update public.erp_price_items i set catalog_code=e.value->>1,name=e.value->>2,spec=e.value->>3
    from jsonb_each(r->'before') e where i.id=e.key and i.contract_id=e.value->>0;
  update public.erp_price_contracts set product=product where id in (select value->>0 from jsonb_each(r->'before'));
  perform public.erp_price_note('undo_merge','Items',p_receipt::text,'');
end $$;

create or replace function public.erp_price_save_contract(p_contract jsonb, p_items jsonb default null,
  p_expected timestamptz default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_id text := nullif(btrim(coalesce(p_contract ->> 'id', '')), '');
  j jsonb := coalesce(p_contract, '{}'::jsonb);
  r public.erp_price_contracts;
  v_new boolean := false;
  v_base bigint;
  v_items jsonb;
  k text;
begin
  if not coalesce(public.erp_price_write(),false) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_items is not null and jsonb_typeof(p_items) <> 'array' then raise exception 'items must be a list'; end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));

  if v_id is null then
    v_id := 'C' || lpad(public.erp_price_next_no('erp_price_contracts', 'id')::text, 4, '0');
    insert into public.erp_price_contracts(id) values (v_id);
    v_new := true;
  elsif not exists(select 1 from public.erp_price_contracts c where c.id = v_id) then
    insert into public.erp_price_contracts(id) values (v_id);   -- a job the page numbered itself (restored draft)
    v_new := true;
  end if;
  select * into r from public.erp_price_contracts c where c.id = v_id for update;
  if r.deleted_at is not null then raise exception 'deleted' using errcode = 'P0001', hint = 'the job was deleted'; end if;
  -- Compare the original snapshot even for two tabs of the same account.
  if (not v_new and r.updated_at is distinct from p_expected) or (v_new and p_expected is not null) then
    raise exception 'changed_elsewhere' using errcode = 'P0001', hint = 'saved by ' || r.updated_by;
  end if;

  -- text fields: a key that is present is written as text ('' for null); numbers go through erp_price_num
  foreach k in array array['brand', 'product', 'fiscal_year', 'company', 'agency', 'contract_no', 'contract_ref',
      'description', 'cable_length', 'status', 'note', 'contract_date'] loop
    if j ? k then j := jsonb_set(j, array[k], to_jsonb(coalesce(j ->> k, ''))); end if;
  end loop;
  update public.erp_price_contracts c set
    brand = case when j ? 'brand' then j ->> 'brand' else c.brand end,
    product = case when j ? 'product' then j ->> 'product' else c.product end,
    fiscal_year = case when j ? 'fiscal_year' then j ->> 'fiscal_year' else c.fiscal_year end,
    company = case when j ? 'company' then j ->> 'company' else c.company end,
    agency = case when j ? 'agency' then j ->> 'agency' else c.agency end,
    contract_no = case when j ? 'contract_no' then j ->> 'contract_no' else c.contract_no end,
    contract_ref = case when j ? 'contract_ref' then j ->> 'contract_ref' else c.contract_ref end,
    description = case when j ? 'description' then j ->> 'description' else c.description end,
    cable_length = case when j ? 'cable_length' then j ->> 'cable_length' else c.cable_length end,
    status = case when j ? 'status' then j ->> 'status' else c.status end,
    note = case when j ? 'note' then j ->> 'note' else c.note end,
    contract_date = case when j ? 'contract_date' then j ->> 'contract_date' else c.contract_date end,
    qty = case when j ? 'qty' then public.erp_price_num(j -> 'qty') else c.qty end,
    budget_unit = case when j ? 'budget_unit' then public.erp_price_num(j -> 'budget_unit') else c.budget_unit end,
    budget_total = case when j ? 'budget_total' then public.erp_price_num(j -> 'budget_total') else c.budget_total end,
    sale_unit = case when j ? 'sale_unit' then public.erp_price_num(j -> 'sale_unit') else c.sale_unit end,
    sale_total = case when j ? 'sale_total' then public.erp_price_num(j -> 'sale_total') else c.sale_total end
  where c.id = v_id
  returning * into r;

  if p_items is not null then
    delete from public.erp_price_items i where i.contract_id = v_id;
    v_base := public.erp_price_next_no('erp_price_items', 'id') - 1;
    insert into public.erp_price_items(id, contract_id, seq, item_group, catalog_code, name, spec, unit, qty, cost_unit, price_unit, price_total, note)
    select 'IT' || lpad((v_base + e.n)::text, 5, '0'), v_id, e.n::integer,
      coalesce(e.item ->> 'group', e.item ->> 'item_group', ''), coalesce(e.item ->> 'catalog_code', ''),
      coalesce(e.item ->> 'name', ''), coalesce(e.item ->> 'spec', ''), coalesce(e.item ->> 'unit', ''),
      public.erp_price_num(e.item -> 'qty'), public.erp_price_num(e.item -> 'cost_unit'),
      public.erp_price_num(e.item -> 'price_unit'), public.erp_price_num(e.item -> 'price_total'), coalesce(e.item ->> 'note', '')
    from jsonb_array_elements(p_items) with ordinality as e(item, n);
  end if;
  v_items := public.erp_price_lines(v_id);

  perform public.erp_price_note(case when v_new then 'create' else 'save' end, 'Contracts', v_id,
    coalesce(nullif(r.contract_no, ''), r.agency) || ' · ' || jsonb_array_length(v_items) || ' รายการ');
  return jsonb_build_object('contract', to_jsonb(r) - 'deleted_at' - 'deleted_by' - 'updated_by_id', 'items', v_items);
end $$;

revoke all on function public.erp_price_merge_versions(text[],text) from public,anon,authenticated;
revoke all on function public.erp_price_scoped_snapshot(text[],text) from public,anon,authenticated;

-- Keep 0037 available for older boards. New boards provide the order they actually saw.
create or replace function public.erp_timeline_reorder_checked(p_kind text,p_ids uuid[],p_lane uuid,
  p_task uuid,p_from uuid,p_expected jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare snapshot jsonb;
begin
 if not coalesce(public.erp_my_role() in ('admin','manager','staff'),false) then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('erp_timeline_reorder'));
 if p_kind='categories' then
   select jsonb_object_agg(id,sort_order) into snapshot from public.categories;
 else
   select jsonb_object_agg(t.id,o.position) into snapshot from public.tasks t left join public.erp_timeline_order o on o.task_id=t.id
    where t.category_id is not distinct from p_lane;
 end if;
 if coalesce(snapshot,'{}') is distinct from p_expected then raise exception 'ลำดับเปลี่ยนแล้ว กรุณาลองลากอีกครั้ง'; end if;
 perform public.erp_timeline_reorder(p_kind,p_ids,p_lane,p_task,p_from);
end $$;
revoke all on function public.erp_timeline_reorder_checked(text,uuid[],uuid,uuid,uuid,jsonb) from public,anon;
grant execute on function public.erp_timeline_reorder_checked(text,uuid[],uuid,uuid,uuid,jsonb) to authenticated;
