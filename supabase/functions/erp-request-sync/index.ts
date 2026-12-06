import {createClient} from 'npm:@supabase/supabase-js@2.99.2';
import {fetchSheet} from './sheet.js';

const env = (key: string) => Deno.env.get(key);
const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'};
const reply = (data: unknown,status=200) => new Response(JSON.stringify(data),{status,headers});

async function sameSecret(candidate: string, expected: string) {
  if (!candidate || expected.length < 32 || candidate.length > 512) return false;
  const digest = (s: string) => crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
  const [a,b] = await Promise.all([digest(candidate),digest(expected)]);
  const right = new Uint8Array(b);
  return new Uint8Array(a).reduce((diff,x,i) => diff | (x ^ right[i]),0) === 0;
}

Deno.serve(async req => {
  if (req.method==='OPTIONS') return reply({});
  if (req.method!=='POST') return reply({error:'method'},405);
  const url=env('SUPABASE_URL')!;
  const options={auth:{persistSession:false,autoRefreshToken:false}};
  try {
    if (!await sameSecret(req.headers.get('x-request-sync-key') || '',env('QUOTE_REQUEST_SYNC_KEY') || '')) {
      const auth=req.headers.get('Authorization') || '';
      if (!/^Bearer \S+$/i.test(auth)) return reply({error:'session'},401);
      const db=createClient(url,env('SUPABASE_ANON_KEY')!,{...options,global:{headers:{Authorization:auth}}});
      const {data,error}=await db.auth.getUser(auth.slice(7));
      if (error || !data.user) return reply({error:'session'},401);
      const access=await db.rpc('erp_request_menu_access');
      if (access.error) return reply({error:'database'},503);
      if (access.data!==true) return reply({error:'permission'},403);
    }
    const writer=createClient(url,env('SUPABASE_SERVICE_ROLE_KEY')!,options);
    const claim=await writer.rpc('erp_request_sync_begin');
    if (claim.error) return reply({error:'database'},503);
    if (!claim.data) return reply({throttled:true});
    let payload=null, failure=null;
    const signal=AbortSignal.timeout(25000);
    try { payload=await fetchSheet(env,signal); }
    catch (e) {
      const msg=e instanceof Error ? e.message : '';
      if (signal.aborted) failure='timeout';
      else if (msg==='misconfigured') failure='config';
      else if (msg==='drive_auth_failed') failure='google_denied';
      else failure=['limit','drop','identity','format','headers','config','google_denied','google_export'].includes(msg) ? msg : 'google_export';
    }
    const saved=await writer.rpc('erp_request_sync_finish',{ticket:claim.data,payload,failure});
    if (saved.error) return reply({error:'database'},503);
    return reply(saved.data);
  } catch { return reply({error:'sync_failed'},503); }
});
