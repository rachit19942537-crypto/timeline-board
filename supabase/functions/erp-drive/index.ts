import { createClient } from 'npm:@supabase/supabase-js@2.99.2';
import { handler } from './service.js';

Deno.serve(
  handler({
    env: (key: string) => Deno.env.get(key),
    // Used only for server-owned folder reservations and verified upload/trash metadata.
    writeClient: (signal: AbortSignal) =>
      createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
        global: { fetch: (url, init) => fetch(url, { ...init, signal: init?.signal ?? signal }) },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      }),
    client: (authorization: string, signal: AbortSignal) =>
      createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
        global: {
          headers: { Authorization: authorization },
          fetch: (url, init) => fetch(url, { ...init, signal }),
        },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      }),
  }),
);
