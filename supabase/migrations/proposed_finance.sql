-- PROPOSED by Claude 1 (finance module). NOT APPLIED — Manager reviews and applies. Not run against any database by me.
-- The finance module works without this file; each part closes a gap that the browser alone cannot close.
-- Builds on 0004 (erp_save_document + receipts trigger). Additive: no column or table is changed or dropped.

-- ---------------------------------------------------------------- 1. invoice status rules in the database
-- Why: today any write role can run `update erp_invoices set status = ...` or `delete` from the browser console
-- (or from a second tab with stale data) and so: delete an issued invoice, void an invoice that has receipts,
-- put a paid invoice back to draft, or set paid_amount by hand. The UI refuses all of these, the database does not.
-- Rules:
--   delete            only while draft
--   draft  -> issued  needs at least one line and total > 0
--   draft  -> void    always
--   issued -> void    only when no receipt exists
--   partial / paid    are set by the receipts trigger only (pg_trigger_depth() > 1), never by a client
--   paid_amount       changes only through the receipts trigger
-- Messages follow the existing convention (dbError in core.js already knows `locked_status` and `not_allowed`;
-- `has_receipts` and `bad_status` are new and would need one line each in RAISED).
create or replace function public.erp_invoices_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'locked_status'; end if;
    return old;
  end if;

  if pg_trigger_depth() > 1 then return new; end if;   -- change made by the receipts trigger

  if new.paid_amount is distinct from old.paid_amount then raise exception 'not_allowed' using errcode = '42501'; end if;

  if new.status is distinct from old.status then
    if old.status = 'draft' and new.status = 'issued' then
      if new.total <= 0 or not exists (select 1 from public.erp_invoice_items i where i.invoice_id = new.id) then
        raise exception 'no_items';
      end if;
    elsif old.status = 'draft' and new.status = 'void' then
      null;
    elsif old.status = 'issued' and new.status = 'void' then
      if exists (select 1 from public.erp_receipts r where r.invoice_id = new.id) then raise exception 'has_receipts'; end if;
    else
      raise exception 'bad_status';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.erp_invoices_guard() from public, anon, authenticated;

drop trigger if exists erp_invoices_guard on public.erp_invoices;
create trigger erp_invoices_guard before update or delete on public.erp_invoices
  for each row execute function public.erp_invoices_guard();

-- ---------------------------------------------------------------- 2. milestone status follows its invoices
-- Why: the module updates erp_milestones.status from the browser after issuing / voiding / a receipt change
-- (as the task asks). That is a second request: if the connection drops between the two, the invoice is issued or
-- paid but the milestone still says "delivered". (The invoice page shows a "fix milestone status" button for that
-- case.) In the database it is one transaction and also covers receipts recorded by any other client.
-- Rule (same as the module): no issued/partial/paid invoice on the milestone -> if it was invoiced/paid, back to
-- delivered (when delivered_date is set) or pending; all such invoices paid -> paid; otherwise -> invoiced.
create or replace function public.erp_sync_milestone_status(p_milestone_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text; v_delivered date; v_all int; v_paid int; v_next text;
begin
  if p_milestone_id is null then return; end if;
  select m.status, m.delivered_date into v_status, v_delivered from public.erp_milestones m where m.id = p_milestone_id for update;
  if not found then return; end if;
  select count(*), count(*) filter (where i.status = 'paid') into v_all, v_paid
    from public.erp_invoices i where i.milestone_id = p_milestone_id and i.status in ('issued', 'partial', 'paid');
  if v_all = 0 then
    v_next := case when v_status in ('invoiced', 'paid') then (case when v_delivered is not null then 'delivered' else 'pending' end) else v_status end;
  elsif v_paid = v_all then v_next := 'paid';
  else v_next := 'invoiced';
  end if;
  if v_next is distinct from v_status then
    update public.erp_milestones set status = v_next where id = p_milestone_id;
  end if;
end $$;
revoke all on function public.erp_sync_milestone_status(uuid) from public, anon, authenticated;

create or replace function public.erp_invoices_sync_milestone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform public.erp_sync_milestone_status(old.milestone_id); end if;
  if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.milestone_id is distinct from old.milestone_id or new.status is distinct from old.status) then
    perform public.erp_sync_milestone_status(new.milestone_id);
  end if;
  return null;
end $$;
revoke all on function public.erp_invoices_sync_milestone() from public, anon, authenticated;

drop trigger if exists erp_invoices_sync_milestone on public.erp_invoices;
create trigger erp_invoices_sync_milestone after insert or delete or update of status, milestone_id on public.erp_invoices
  for each row execute function public.erp_invoices_sync_milestone();

-- ---------------------------------------------------------------- 3. project summary: comparable money bases
-- Why: in erp_project_summary `invoiced` is before VAT (sum of subtotal) but `received` is paid_amount, which
-- includes VAT and withheld tax. Side by side they look as if the customer overpaid by 7 %. Two columns are added
-- at the end (existing columns keep their names, order and meaning, so nothing that reads the view breaks):
--   invoiced_total   invoiced including VAT            (compare with received)
--   received_net     received with VAT taken out pro rata (compare with invoiced / costs)
create or replace view public.erp_project_summary with (security_invoker = true) as
select p.id as project_id, p.code, p.name, p.status, p.contract_value,
  coalesce((select sum(i.subtotal) from public.erp_invoices i where i.project_id = p.id and i.status <> 'void' and i.status <> 'draft'), 0) as invoiced,
  coalesce((select sum(i.paid_amount) from public.erp_invoices i where i.project_id = p.id and i.status <> 'void'), 0) as received,
  coalesce((select sum(o.subtotal * o.exchange_rate) from public.erp_purchase_orders o where o.project_id = p.id and o.status <> 'cancelled' and o.status <> 'draft'), 0) as po_cost,
  coalesce((select sum(s.freight_cost + s.duty_cost + s.other_cost) from public.erp_shipments s join public.erp_purchase_orders o on o.id = s.po_id where o.project_id = p.id and s.status <> 'cancelled'), 0) as import_cost,
  coalesce((select sum(e.amount) from public.erp_expenses e where e.project_id = p.id and e.po_id is null), 0) as expense_cost,
  coalesce((select sum(i.total) from public.erp_invoices i where i.project_id = p.id and i.status <> 'void' and i.status <> 'draft'), 0) as invoiced_total,
  coalesce((select sum(round(i.paid_amount * i.subtotal / nullif(i.total, 0), 2)) from public.erp_invoices i where i.project_id = p.id and i.status <> 'void'), 0) as received_net
from public.erp_projects p;
