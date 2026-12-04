-- This project does not grant table access to service_role by default.
-- The erp-auth function (service role) needs to read and update erp_users; PINs stay behind security-definer functions.
grant select, insert, update, delete on table public.erp_users to service_role;
