-- A supplier quotation attached to a purchase order.
--
-- erp_files already lists owner_type 'po', but erp_check_project_attachment
-- rejects every owner that is not a project, and the Drive function only
-- registers project files. This does not open that path.
--
-- Smallest store: two nullable columns and one function that writes only them.
-- The file itself is uploaded by the same Apps Script action the cost page uses
-- (uploadFile). The page keeps the returned https link in memory and calls this
-- function when the person saves the order. It does not save by itself.
--
-- Trade-off: the link is not an erp-drive file, so the project-file policies do
-- not cover it. Anyone who can open the link can open the file. The columns
-- hold the link and the file name only, never a document body.
-- erp_save_document is unchanged, so a later edit of that function does not
-- have to know about these columns. The updated_at trigger still runs.

begin;

alter table public.erp_purchase_orders
  add column if not exists quote_file_url text,
  add column if not exists quote_file_name text;

alter table public.erp_purchase_orders drop constraint if exists erp_purchase_orders_quote_file_url_check;
alter table public.erp_purchase_orders add constraint erp_purchase_orders_quote_file_url_check
  check (quote_file_url is null or (char_length(quote_file_url) <= 2000 and quote_file_url ~ '^https://'));

alter table public.erp_purchase_orders drop constraint if exists erp_purchase_orders_quote_file_name_check;
alter table public.erp_purchase_orders add constraint erp_purchase_orders_quote_file_name_check
  check (quote_file_name is null or char_length(quote_file_name) <= 240);

create or replace function public.erp_po_set_quote_file(p_id uuid, p_url text, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := nullif(btrim(p_url), '');
  v_name text := nullif(btrim(p_name), '');
begin
  if coalesce(public.erp_my_role(), '') not in ('admin', 'manager', 'staff') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_id is null then raise exception 'not_found'; end if;
  if v_url is not null and (char_length(v_url) > 2000 or v_url !~ '^https://') then
    raise exception 'bad_url';
  end if;
  if v_name is not null and char_length(v_name) > 240 then raise exception 'bad_name'; end if;
  update public.erp_purchase_orders
     set quote_file_url = v_url,
         quote_file_name = case when v_url is null then null else left(v_name, 240) end
   where id = p_id and deleted_at is null;
  if not found then raise exception 'not_found'; end if;
end $$;

revoke all on function public.erp_po_set_quote_file(uuid, text, text) from public, anon;
grant execute on function public.erp_po_set_quote_file(uuid, text, text) to authenticated;

commit;
