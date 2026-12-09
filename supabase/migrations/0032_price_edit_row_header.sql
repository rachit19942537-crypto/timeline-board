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
  return versions;
end $$;
revoke all on function public.erp_price_edit_row_text(text,text,jsonb,jsonb) from public,anon;
grant execute on function public.erp_price_edit_row_text(text,text,jsonb,jsonb) to authenticated;
