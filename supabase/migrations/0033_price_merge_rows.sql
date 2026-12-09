-- Contract saves and both row operations serialize using the price ID lock.
create or replace function public.erp_price_merge_snapshot(p_keys text[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(i.id,jsonb_build_array(i.contract_id,i.catalog_code,i.name,i.spec,i.price_total)), '{}')
  from public.erp_price_items i join public.erp_price_contracts c on c.id=i.contract_id
  where c.deleted_at is null and coalesce(nullif(i.catalog_code,''),'n:'||i.name)=any(p_keys)
$$;

create or replace function public.erp_price_merge_rows(p_source text,p_target_id text,p_job text,p_expected jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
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

  update public.erp_price_items i set catalog_code=dest.catalog_code,name=dest.name,
    spec=case when btrim(i.spec)='' then dest.spec else i.spec end where moved ? i.id;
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
