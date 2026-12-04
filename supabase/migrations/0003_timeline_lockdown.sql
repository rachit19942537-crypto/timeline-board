-- GO-LIVE ONLY. Not applied yet (Manager applies it together with the first production deploy
-- of the login version). Until then the old public Timeline page must keep working.
--
-- Closes the Timeline tables to people who are not logged in to the ERP.
-- read = any active ERP user; add / edit / delete = admin, manager, staff
-- (deleting a task or subtask is normal editing in the Timeline board).

do $$
declare t text;
begin
  foreach t in array array['tasks', 'categories'] loop
    execute format('drop policy if exists "public read" on public.%I', t);
    execute format('drop policy if exists "public write" on public.%I', t);
    execute format('drop policy if exists "public update" on public.%I', t);
    execute format('drop policy if exists "public delete" on public.%I', t);
    execute format('drop policy if exists "erp read" on public.%I', t);
    execute format('drop policy if exists "erp insert" on public.%I', t);
    execute format('drop policy if exists "erp update" on public.%I', t);
    execute format('drop policy if exists "erp delete" on public.%I', t);
    execute format($p$create policy "erp read" on public.%I for select to authenticated using ((select public.erp_my_role()) is not null)$p$, t);
    execute format($p$create policy "erp insert" on public.%I for insert to authenticated with check ((select public.erp_my_role()) in ('admin','manager','staff'))$p$, t);
    execute format($p$create policy "erp update" on public.%I for update to authenticated using ((select public.erp_my_role()) in ('admin','manager','staff')) with check ((select public.erp_my_role()) in ('admin','manager','staff'))$p$, t);
    execute format($p$create policy "erp delete" on public.%I for delete to authenticated using ((select public.erp_my_role()) in ('admin','manager','staff'))$p$, t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end $$;

-- Pre-existing warning from the security advisor: fixed search path for the trigger function.
alter function public.set_updated_at() set search_path = '';
