-- ERP Survey: the pictures of the price-breakdown catalog live in Google Drive (edge function erp-price-image),
-- not in Supabase Storage. Run after 0024 and 0025. Safe to run again.
--
-- erp_price_catalog.image now holds the Drive file id (as the old sheet did), '' = no picture.
-- Only the edge function writes that column, with the service role: a signed-in user who could set it freely could
-- point an item at any Drive file the ERP's Google account can open and read it through the function.
-- The Storage path of 0024 is retired: nothing was ever uploaded to the bucket erp-price-images.
begin;

/* ------------------------------------------------------------------ the picture column */
-- object names of the retired bucket (none on a real database) are not Drive ids
update public.erp_price_catalog set image = '' where image like 'catalog/%';
alter table public.erp_price_catalog drop constraint if exists erp_price_catalog_image_check;
alter table public.erp_price_catalog add constraint erp_price_catalog_image_check
  check (image = '' or image ~ '^[A-Za-z0-9_-]{10,200}$');
comment on column public.erp_price_catalog.image is 'Google Drive file id of the picture; written only by the edge function erp-price-image';
create index if not exists erp_price_catalog_image_idx on public.erp_price_catalog(image) where image <> '';

revoke insert (image), update (image) on public.erp_price_catalog from authenticated;
-- this project gives the service role no table access by default (see 0002)
grant select (code, image, deleted_at), update (image) on public.erp_price_catalog to service_role;

-- catalog items, as in 0024 but without the picture: a key "image" in a row is ignored
create or replace function public.erp_price_save_catalog(p_rows jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare e jsonb; v_code text; v_out jsonb := '[]'::jsonb; r public.erp_price_catalog;
begin
  if not (select public.erp_price_write()) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'rows must be a list'; end if;
  perform pg_advisory_xact_lock(hashtext('erp_price_ids'));
  for e in select * from jsonb_array_elements(p_rows) loop
    v_code := nullif(btrim(coalesce(e ->> 'code', '')), '');
    if v_code is null then
      v_code := 'I' || lpad(public.erp_price_next_no('erp_price_catalog', 'code')::text, 3, '0');
      while exists(select 1 from public.erp_price_catalog k where k.code = v_code) loop
        v_code := 'I' || lpad((regexp_replace(v_code, '\D', '', 'g')::bigint + 1)::text, 3, '0');
      end loop;
    end if;
    if not exists(select 1 from public.erp_price_catalog k where k.code = v_code) then
      insert into public.erp_price_catalog(code) values (v_code);
    end if;
    update public.erp_price_catalog k set
      sku = case when e ? 'sku' then coalesce(e ->> 'sku', '') else k.sku end,
      name = case when e ? 'name' then coalesce(e ->> 'name', '') else k.name end,
      brand = case when e ? 'brand' then coalesce(e ->> 'brand', '') else k.brand end,
      unit = case when e ? 'unit' then coalesce(e ->> 'unit', '') else k.unit end,
      category = case when e ? 'category' then coalesce(e ->> 'category', '') else k.category end,
      default_price = case when e ? 'default_price' then public.erp_price_num(e -> 'default_price') else k.default_price end,
      active = case when e ? 'active' then upper(coalesce(e ->> 'active', 'Y')) not in ('N', 'FALSE', '0') else k.active end,
      note = case when e ? 'note' then coalesce(e ->> 'note', '') else k.note end,
      deleted_at = null
    where k.code = v_code
    returning * into r;
    v_out := v_out || jsonb_build_array(to_jsonb(r) - 'deleted_at' - 'updated_at');
  end loop;
  return v_out;
end $$;

/* ------------------------------------------------------------------ the Storage path of 0024 is retired */
drop policy if exists erp_price_image_read on storage.objects;
drop policy if exists erp_price_image_add on storage.objects;
drop policy if exists erp_price_image_edit on storage.objects;
drop policy if exists erp_price_image_delete on storage.objects;
drop function if exists public.erp_price_link_images();
-- The empty private bucket erp-price-images stays (SQL may not delete Storage buckets); without policies nobody
-- but the service role reaches it. Delete it in the dashboard: Storage → erp-price-images → Delete bucket.

notify pgrst, 'reload schema';
commit;

-- Rollback (back to 0024: pictures in Storage; the Drive ids in erp_price_catalog.image then show no picture):
-- begin;
-- alter table public.erp_price_catalog drop constraint if exists erp_price_catalog_image_check;
-- drop index if exists public.erp_price_catalog_image_idx;
-- revoke select (code, image, deleted_at), update (image) on public.erp_price_catalog from service_role;
-- grant insert (image), update (image) on public.erp_price_catalog to authenticated;
-- commit;
-- then run 0024_price_breakdown.sql again (it re-creates erp_price_save_catalog with the picture key, the Storage
-- policies and erp_price_link_images), and deploy the web version that goes with it.
