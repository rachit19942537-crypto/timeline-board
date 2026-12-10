-- Structured brand/model edits reuse the row membership check, job stamps and write lock.
create or replace function public.erp_price_edit_row_details(
  p_code text, p_old_name text, p_patch jsonb, p_expected jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare master text; result jsonb; brand_value text;
begin
  if not coalesce(public.erp_price_write(),false) then raise exception 'not_allowed' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  master := public.erp_price_catalog_for_row(p_code,p_old_name);
  result := public.erp_price_edit_row_text(p_code,p_old_name,p_patch,p_expected);
  if p_patch ? 'spec' then
    brand_value := btrim(regexp_replace(p_patch->>'spec','[|/].*$',''));
    update public.erp_price_catalog set brand=brand_value where code=master and brand is distinct from brand_value;
  end if;
  return result || jsonb_build_object('_catalogCode',master);
end $$;
revoke all on function public.erp_price_edit_row_details(text,text,jsonb,jsonb) from public,anon;
grant execute on function public.erp_price_edit_row_details(text,text,jsonb,jsonb) to authenticated;

-- Save the job and its shared item names together, under the existing price-write lock.
create or replace function public.erp_price_save_contract_rename(
  p_contract jsonb, p_items jsonb, p_expected timestamptz, p_renames jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  job_id text := p_contract->>'id';
  version timestamptz;
  change jsonb;
  result jsonb;
  synced jsonb := '[]';
begin
  if not coalesce(public.erp_price_write(),false) then
    raise exception 'not_allowed' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  select updated_at into version from public.erp_price_contracts where id=job_id and deleted_at is null for update;
  if not found or p_expected is null or version is distinct from p_expected then raise exception 'changed_elsewhere'; end if;
  for change in select value from jsonb_array_elements(p_renames) loop
    if not exists (select 1 from public.erp_price_items where contract_id=job_id and catalog_code=change->>'code'
      and (catalog_code<>'' or name=change->>'old_name')) then raise exception 'changed_elsewhere'; end if;
    if change ? 'spec' then
      result := public.erp_price_edit_row_details(change->>'code',change->>'old_name',
        change - 'code' - 'old_name' - 'expected',change->'expected');
    else
      result := public.erp_price_edit_row_text(change->>'code',change->>'old_name',
        jsonb_build_object('name',change->>'name'),change->'expected');
    end if;
    synced := synced || jsonb_build_array(result);
    version := (result->>job_id)::timestamptz;
  end loop;
  return public.erp_price_save_contract(p_contract,p_items,version) || jsonb_build_object('renames',synced);
end $$;
revoke all on function public.erp_price_save_contract_rename(jsonb,jsonb,timestamptz,jsonb) from public,anon;
grant execute on function public.erp_price_save_contract_rename(jsonb,jsonb,timestamptz,jsonb) to authenticated;
