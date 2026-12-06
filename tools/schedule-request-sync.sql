-- Manager runs once per environment AFTER configuring Vault and verifying a manual sync.
-- Requires hosted Supabase Cron, pg_net and Vault; never paste secret values into this file.
begin;
do $$
declare target text; key_length integer;
begin
  select decrypted_secret into strict target from vault.decrypted_secrets where name='quote_request_sync_url';
  select length(decrypted_secret) into strict key_length from vault.decrypted_secrets where name='quote_request_sync_key';
  if target !~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/erp-request-sync$' or key_length<32 then
    raise exception 'Check Vault URL and scheduler key';
  end if;
end $$;
select cron.schedule('erp-request-sheet-sync','*/5 * * * *',$job$
  select net.http_post(url=>u.decrypted_secret,
    headers=>jsonb_build_object('Content-Type','application/json','x-request-sync-key',k.decrypted_secret),
    body=>'{}'::jsonb,timeout_milliseconds=>45000)
  from vault.decrypted_secrets u cross join vault.decrypted_secrets k
  where u.name='quote_request_sync_url' and k.name='quote_request_sync_key'
    and u.decrypted_secret ~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/erp-request-sync$'
    and length(k.decrypted_secret)>=32
$job$);
commit;
-- Stop scheduling: select cron.unschedule('erp-request-sheet-sync');
