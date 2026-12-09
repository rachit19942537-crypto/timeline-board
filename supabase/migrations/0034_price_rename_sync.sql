-- Resolve legacy name-only rows as the catalog picker does: active first, then code.
create or replace function public.erp_price_label_key(p_label text)
returns text language sql immutable strict set search_path='' as $$
  select lower(btrim(regexp_replace(normalize(p_label), '[[:space:]]+', ' ', 'g')))
$$;
create or replace function public.erp_price_catalog_for_row(p_code text,p_name text)
returns text language sql stable security invoker set search_path='' as $$
  select code from public.erp_price_catalog where deleted_at is null and
    (case when p_code<>'' then code=p_code
     else public.erp_price_label_key(name)=public.erp_price_label_key(p_name) end)
  order by active desc,code limit 1
$$;
revoke all on function public.erp_price_label_key(text),public.erp_price_catalog_for_row(text,text) from public,anon;
grant execute on function public.erp_price_label_key(text),public.erp_price_catalog_for_row(text,text) to authenticated;

-- Shared row labels. Use the same transaction lock as contract saves (0024).
create or replace function public.erp_price_edit_row_text(
  p_code text, p_old_name text, p_patch jsonb, p_expected jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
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
     or p_patch = '{}' or p_patch - 'name' - 'spec' <> '{}'
     or (p_patch ? 'name' and (jsonb_typeof(p_patch->'name') <> 'string' or btrim(new_name) = ''))
     or (p_patch ? 'spec' and jsonb_typeof(p_patch->'spec') <> 'string') then
    raise exception 'กรุณาระบุชื่อรายการหรือรายละเอียดให้ถูกต้อง';
  end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  select jsonb_object_agg(i.id, jsonb_build_object('name',i.name,'spec',i.spec)),
         array_agg(i.id), array_agg(distinct i.contract_id)
    into previous, ids, jobs
    from public.erp_price_items i join public.erp_price_contracts c on c.id = i.contract_id
   where c.deleted_at is null and i.catalog_code = p_code and (p_code <> '' or i.name = p_old_name);
  if previous is null or previous is distinct from p_expected then
    raise exception 'ข้อมูลแถวนี้เปลี่ยนแล้ว กรุณาโหลดตารางใหม่ก่อนแก้ไข';
  end if;
  if p_code = '' and new_name is not null and new_name <> p_old_name then
    if exists (select 1 from public.erp_price_items i join public.erp_price_contracts c on c.id = i.contract_id
               where c.deleted_at is null and (i.catalog_code = '' and i.name = new_name
                     or i.catalog_code = 'n:' || new_name)) then
      raise exception 'ชื่อนี้ตรงกับแถวอื่น กรุณาใช้ชื่ออื่น';
    end if;
    update public.erp_price_lists l set label = (
      select jsonb_agg(case when k = 'n:' || p_old_name then 'n:' || new_name else k end order by pos)::text
        from jsonb_array_elements_text(l.label::jsonb) with ordinality parts(k,pos))
      where l.type = 'roworder' and l.value in
        (select c.product from public.erp_price_contracts c where c.id = any(jobs))
        and case when l.type = 'roworder' then l.label::jsonb ? ('n:' || p_old_name) else false end;
  end if;
  update public.erp_price_items i set name = coalesce(new_name,i.name), spec = coalesce(p_patch->>'spec',i.spec)
    where i.id = any(ids);
  -- Touch job versions so another editor's stale full-contract save detects the change.
  with touched as (update public.erp_price_contracts set product = product where id = any(jobs)
                   returning id,updated_at)
    select jsonb_object_agg(id,updated_at) into versions from touched;
  if new_name is not null then
    master := public.erp_price_catalog_for_row(p_code,p_old_name);
    update public.erp_price_catalog set name=new_name where code=master and name<>new_name;
  end if;
  return versions || jsonb_build_object('_catalogCode',master);
end $$;
revoke all on function public.erp_price_edit_row_text(text,text,jsonb,jsonb) from public,anon;
grant execute on function public.erp_price_edit_row_text(text,text,jsonb,jsonb) to authenticated;

create or replace function public.erp_price_merge_rows(p_source text,p_target_id text,p_job text,p_expected jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  master text; target_master text; retired_at timestamptz;
  dest record; target_key text; keys text[]; snapshot jsonb; moved jsonb; jobs text[];
  conflicts text; rec record; new_order text; orders jsonb := '{}'; receipt bigint;
begin
  if not coalesce(public.erp_price_write(),false) then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  select i.catalog_code,i.name,i.spec into strict dest from public.erp_price_items i
    join public.erp_price_contracts c on c.id=i.contract_id where i.id=p_target_id and c.deleted_at is null;
  target_key := coalesce(nullif(dest.catalog_code,''),'n:'||dest.name);
  if target_key=p_source then raise exception 'รายการนี้อยู่ในแถวปลายทางแล้ว'; end if;
  keys := array[p_source,target_key];
  snapshot := public.erp_price_merge_snapshot(keys);
  if snapshot is distinct from p_expected then raise exception 'ข้อมูลเปลี่ยนแล้ว กรุณาโหลดตารางใหม่'; end if;
  select jsonb_object_agg(e.key,e.value),array_agg(distinct e.value->>0) into moved,jobs
    from jsonb_each(snapshot) e where coalesce(nullif(e.value->>1,''),'n:'||(e.value->>2))=p_source
    and (p_job is null or e.value->>0=p_job);
  if moved is null then raise exception 'ไม่พบรายการต้นทาง'; end if;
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
      where c.deleted_at is null and c.product=rec.value and coalesce(nullif(i.catalog_code,''),'n:'||i.name)=p_source)
    then continue; end if;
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
  insert into public.erp_price_log(user_name,action,table_name,ref,detail)
    select u.name,'merge_rows','Items',target_key,jsonb_build_object('actor',u.id,'keys',keys,
      'retired',case when retired_at is not null then jsonb_build_object('code',master,'at',retired_at) end,
      'before',(select jsonb_object_agg(key,value - 4) from jsonb_each(moved)),
      'after',md5(public.erp_price_merge_snapshot(keys)::text),'orders',orders)::text
    from public.erp_users u where u.id=public.erp_my_id() returning id into strict receipt;
  return receipt;
end $$;

create or replace function public.erp_price_undo_merge(p_receipt bigint)
returns void language plpgsql security invoker set search_path = '' as $$
declare r jsonb; keys text[]; entry record; current_order text;
begin
  if not coalesce(public.erp_price_write(),false) then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  select detail::jsonb into strict r from public.erp_price_log where id=p_receipt and action='merge_rows';
  if r->>'actor' is distinct from public.erp_my_id()::text then raise insufficient_privilege; end if;
  keys := array(select jsonb_array_elements_text(r->'keys'));
  if exists(select 1 from public.erp_price_log where action='undo_merge' and ref=p_receipt::text)
     or md5(public.erp_price_merge_snapshot(keys)::text) is distinct from r->>'after'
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
revoke all on function public.erp_price_merge_snapshot(text[]),public.erp_price_merge_rows(text,text,text,jsonb),
  public.erp_price_undo_merge(bigint) from public,anon;
grant execute on function public.erp_price_merge_snapshot(text[]),public.erp_price_merge_rows(text,text,text,jsonb),
  public.erp_price_undo_merge(bigint) to authenticated;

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
  if not (select public.erp_price_write()) then raise exception 'not_allowed' using errcode = '42501'; end if;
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
  if not v_new and p_expected is not null and r.updated_at <> p_expected then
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
