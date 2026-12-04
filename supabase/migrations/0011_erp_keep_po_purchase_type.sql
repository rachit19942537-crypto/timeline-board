-- Preserve the selected type on PO edits by older clients.
begin;
create or replace function public.erp_po_type(p_explicit text,p_po uuid,p_currency text,p_supplier uuid)
returns text language plpgsql stable set search_path='' as $$
declare foreign_currency boolean := upper(coalesce(nullif(btrim(p_currency),''),'THB')) <> 'THB';
begin
  -- erp_save_document has already locked the existing header FOR UPDATE.
  -- A legacy caller can omit the type without losing a deliberate supplier/currency override.
  if p_explicit is null and p_po is not null then
    select purchase_type into p_explicit from public.erp_purchase_orders where id=p_po;
  end if;
  if p_explicit is not null then
    if p_explicit not in ('domestic','import') or (p_explicit='domestic' and foreign_currency) then
      raise exception 'ประเภทการซื้อไม่ตรงกับสกุลเงิน ใบสั่งซื้อในประเทศต้องใช้เงินบาท';
    end if;
    return p_explicit;
  end if;
  if foreign_currency or exists(select from public.erp_suppliers where id=p_supplier
      and lower(btrim(coalesce(country,''))) not in ('','th','thailand','ไทย','ประเทศไทย'))
    or exists(select from public.erp_shipments where po_id=p_po) then return 'import'; end if;
  return 'domestic';
end $$;
revoke all on function public.erp_po_type(text,uuid,text,uuid) from public,anon,authenticated;

-- Rollback: restore erp_po_type from 0010. No data is changed.
notify pgrst,'reload schema';
commit;
