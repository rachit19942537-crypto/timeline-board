// Offline acceptance test. Creates a fresh, randomly authenticated PostgreSQL cluster on loopback.
import assert from 'node:assert/strict';
import { randomBytes,randomUUID,createHash } from 'node:crypto';
import { mkdtemp,readFile,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { pathToFileURL,fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:net';

const require=createRequire(resolve('package.json'));
const {default:Postgres}=await import(pathToFileURL(require.resolve('embedded-postgres')));
const {Client}=require('pg'),exec=promisify(execFile);
const repo=fileURLToPath(new URL('../../',import.meta.url));
const dir=await mkdtemp(join(tmpdir(),'erp7-fixture-'));
const password=randomBytes(24).toString('hex');
const socket=createServer(); await new Promise(r=>socket.listen(0,'127.0.0.1',r));
const port=socket.address().port; await new Promise(r=>socket.close(r));
const server=new Postgres({databaseDir:join(dir,'cluster'),port,user:'postgres',password,persistent:true,
  initdbFlags:['--encoding=UTF8','--locale=C'],postgresFlags:['-c','listen_addresses=127.0.0.1'],onLog:()=>{}});
const config={host:'127.0.0.1',port,user:'postgres',password,database:'postgres'};
const db=new Client(config);
let passed=0;
const ok=label=>{passed++;console.log('PASS '+label);};
const query=async(sql,params=[]) => (await db.query(sql,params)).rows;
const one=async(sql,params=[]) => (await query(sql,params))[0];
const rejected=async (fun,code)=>assert.rejects(fun,e=>e.code===code||e.message===code);
const authId=randomUUID(),customer=randomUUID(),vendor=randomUUID(),quoteId=randomUUID();
const word='fixture',date='2026-12-01';
const save=(kind,id,header,items=[{description:word,qty:1,unit_price:107}],at=null,conn=db)=>
  conn.query('select public.erp_save_document($1,$2,$3,$4,$5) d',[kind,id,header,JSON.stringify(items),at]).then(r=>r.rows[0].d);
const yy=String((Number(new Intl.DateTimeFormat('en',{timeZone:'Asia/Bangkok',year:'numeric'}).format(new Date()))+543)%100).padStart(2,'0');
const seq=(n)=>String(n).padStart(3,'0');
const number=(n)=>'QTN'+yy+'-'+seq(n);
const records={
 companies:['SEI','BDS','SH','SWE'].map(id=>({id,name:id,short:id,vatMode:'inclusive'})),
 positions:[{id:'SEI',signature:{x:12,y:43,w:20,h:7},stamp:{x:22,y:42,w:20,h:5}}],
 customers:[{id:customer,name:word,address:'',tax:'',phone:''}],
 products:[{id:'text-product',name:word,unit:'unit',price:3.45}],
 vendors:[{id:vendor,name:word}],requests:[{id:'sheet-key',done:true,note:'mark context'}],
 archives:[{id:'source-file',company:'SEI',name:'fixture.pdf',no:number(301),driveId:'fixture-file'}],
 quotes:[{id:quoteId,no:number(250),company:'SEI',customer:word,date:'1 ธันวาคม 2569',total:13.11234,
  status:'sent_line',manualNo:true,batchId:'one-batch',deletedAt:'2026-12-02T01:02:03Z',
  history:[{from:'ready',to:'sent_line'}],detail:{date,customerId:customer,requestId:'sheet-key',customer:word,
   items:[{name:'heading',isTitle:true,qty:0,unit:'',prices:{}},{name:word,no:'2.1',qty:2,unit:'u',prices:{SEI:5.1234,BDS:4}}]}}],
 purchaseOrders:[{id:'po-key',no:'PS'+yy+'/205',company:'SEI',date,vendorId:vendor,vendorName:word,
  status:'issued',discount:10,shipping:9.85,vatMode:'exclusive',subtotal:100,after:90,net:90,vat:6.3,total:106.15,
  items:[{name:word,qty:1,unit:'u',price:100}]}]};
const state={records,legacy:[{id:'repeat',no:'same'},{id:'repeat',no:'same'},{id:'',no:''}],nextNumbers:{SEI:number(280)},poNextNumbers:{SEI:'PS'+yy+'/210'}};
const writeJson=(name,data)=>writeFile(join(dir,name),JSON.stringify(data));
const importer=join(repo,'supabase/import/old_quotation_import.mjs');
const env={...process.env,ERP_IMPORT_DATABASE_URL:'postgresql://postgres:'+password+'@127.0.0.1:'+port+'/postgres'};
async function runImport(args=[],extraEnv={},preload=[]) {
 const r=await exec(process.execPath,[...preload,importer,dir,...args],{cwd:process.cwd(),env:{...env,...extraEnv}});
 return JSON.parse(r.stdout);
}
async function asRole(role) {
 await db.query('reset role');
 await db.query('update public.erp_users set role=$1 where auth_user_id=$2',[role,authId]);
 await db.query('set role authenticated');
 await db.query("select set_config('test.uid',$1,false)",[authId]);
}
try {
 await server.initialise(); await server.start(); await db.connect();
 await db.query(`create role authenticated; create role anon; create role service_role bypassrls;
 create schema auth;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 grant usage on schema auth to authenticated;create schema extensions;create extension pgcrypto schema extensions;
 create function public.set_updated_at() returns trigger language plpgsql as $$begin new.updated_at:=clock_timestamp();return new;end$$;
 create table public.tasks(id int);create table public.categories(id int);
 create schema storage;create table storage.buckets(id text primary key,name text,public boolean);
 create table storage.objects(id uuid default gen_random_uuid() primary key,bucket_id text,name text);
 alter table storage.objects enable row level security;grant usage on schema storage to authenticated;
 grant select,update,delete,insert on storage.objects to authenticated;`);
 for(const name of ['0001_erp_foundation','0002_erp_service_grants','0003_timeline_lockdown','0004_erp_atomic_documents',
   '0005_erp_finance_rules','0006_erp_hardening','0007_erp_multi_company','0007_erp_multi_company']) {
   await db.query(await readFile(join(repo,'supabase/migrations/'+name+'.sql'),'utf8'));
 }
 assert.equal((await one('select count(*)::int n from erp_company')).n,4);
 assert.equal((await one('select public from storage.buckets')).public,false);
 ok('0001–0007 install, second apply, four issuers and private bucket');

 await writeJson('state.json',state);
 await writeJson('requests.json',{requests:[{id:'sheet-key',row:2,customer:word,qty:'02',prices:{SEI:'1,234'},status:'',mode:'3 บริษัท'}]});
 await writeJson('archives.json',{archives:[{...records.archives[0],hasExtracted:false}]});
 const dry=await runImport(['--dry-run']);assert.equal(dry.mode,'dry-run');assert.equal(dry.assetsMissing,1);assert.deepEqual(dry.warnings['quotes.mismatch_total'],[1]);
 assert.equal((await one('select count(*)::int n from erp_quotations')).n,0);
 const first=await runImport();assert.equal(first.records.quotes.inserted,1);
 const again=await runImport();for(const counts of Object.values(again.records)) assert.equal(counts.skipped,counts.planned);
 ok('offline dry run, service-role import, identical replay and missing asset report');

 assert.equal((await one("select count(*)::int n from erp_quotation_legacy_rows where legacy_id='repeat'")).n,2);
 assert.equal((await one('select count(*)::int n from erp_quotation_legacy_rows')).n,3);
 ok('independent legacy sheet retains duplicates, missing numbers and source row order');

 // Exercise Storage client upload/409 recovery with a local in-memory transport.
 // No HTTP is permitted in this child. The parent verifies the actual PostgreSQL references.
 const bytes=Buffer.from('synthetic archive bytes');
 const sha=createHash('sha256').update(bytes).digest('hex');
 await writeFile(join(dir,'example.bin'),bytes);
 await writeJson('assets.json',[{owner:'source-file',kind:'file',path:'example.bin',mime:'application/octet-stream'}]);
 const stub=join(dir,'storage-stub.mjs');
 await writeFile(stub,`import { readFile } from 'node:fs/promises';
 globalThis.fetch=async(url,init)=>{
   const base='https://local.invalid/storage/v1/object/'+(init.method==='POST'?'':'authenticated/');
   if(!url.startsWith(base+'erp-quotation-files/archives/') || init.redirect!=='error') throw Error('unexpected transport');
   if(init.method==='POST') return new Response('',{status:process.env.FIXTURE_DUPLICATE?'409':'201'});
   if(process.env.FIXTURE_DUPLICATE) return new Response(await readFile(process.env.FIXTURE_BYTES),{status:200});
   throw Error('unexpected request');
 };`);
 const vars={ERP_SUPABASE_URL:'https://local.invalid',ERP_STORAGE_SERVICE_KEY:randomBytes(32).toString('hex'),FIXTURE_BYTES:join(dir,'example.bin')};
 const archiveId=(await one('select id from erp_quotation_archives')).id;
 await rejected(()=>db.query("select erp_bind_import_asset($1,'file',$2)",[archiveId,sha]),'asset_object_missing');
 await db.query("insert into storage.objects(bucket_id,name) values('erp-quotation-files',$1)",['archives/'+archiveId+'/file/'+sha]);
 const staged=await runImport([],vars,['--import',pathToFileURL(stub).href]);
 assert.equal(staged.assetsMissing,0);assert.equal(staged.assetsAvailable,1);
 const path=(await one('select file_path from erp_quotation_archives')).file_path;assert.ok(path.endsWith('/file/'+sha));
 await runImport([],{...vars,FIXTURE_DUPLICATE:'true'},['--import',pathToFileURL(stub).href]);
 assert.equal((await one('select file_path from erp_quotation_archives')).file_path,path);
 await writeJson('assets.json',[]);
 ok('asset manifest upload, content hash, duplicate byte verification and binding using stubbed Storage transport');

 const old=await one('select * from erp_quotations where id=$1',[quoteId]);
 assert.equal(old.doc_no,number(250));assert.equal(old.total,'13.11234');assert.equal(old.subtotal,null);assert.equal(old.vat_amount,null);
 assert.equal(old.customer_id,customer);assert.equal(old.status,'sent_line');assert.equal(old.batch_id,'one-batch');assert.ok(old.deleted_at);
 assert.deepEqual(old.history,records.quotes[0].history);assert.equal(old.request_id,'sheet-key');assert.equal(old.date_label,records.quotes[0].date);
 const lines=await query('select * from erp_quotation_items order by line_no');
 assert.deepEqual(lines.map(x=>x.item_data),records.quotes[0].detail.items);assert.equal(lines[1].unit_price,'5.1234');
 assert.equal(lines[0].amount,null);assert.equal(lines[1].amount,null);
 const po=await one('select * from erp_purchase_orders');assert.equal(po.goods_amount,'100');assert.equal(po.subtotal,'90');
 assert.equal(po.total,'106.15');assert.equal(po.status,'issued');
 const req=await one('select * from erp_quotation_requests');assert.ok(req.done);assert.equal(req.qty,'02');assert.equal(req.mark_data.note,'mark context');
 assert.deepEqual((await one('select signature_position from erp_company where id=1')).signature_position,records.positions[0].signature);
 ok('raw and typed history, dates, prices, heading lines, missing money, request marks, PO totals and placements');

 // Only change the disposable fixtures. A changed source aborts even records inserted earlier in this run.
 records.customers.push({id:'extra',name:word});records.quotes[0].total=99;await writeJson('state.json',state);
 await assert.rejects(()=>runImport(),e=>e.stderr.includes('source_changed')&&!e.stderr.includes(customer));
 assert.equal((await one('select count(*)::int n from erp_customers')).n,1);
 records.customers.pop();records.quotes[0].total=13.11234;await writeJson('state.json',state);
 ok('changed source rolls back the entire import');

 await db.query('insert into auth.users(id) values($1)',[authId]);
 await db.query("insert into erp_users(name,role,auth_user_id) values('fixtureuser','staff',$1)",[authId]);
 await asRole('staff');
 const header={vat_mode:'inclusive',company_id:1,customer_id:customer,doc_date:date,status:'ready',batch_id:'ui-batch'};
 await db.query('begin');
 try {
   const items=[{description:'fixture',qty:2,unit_price:100}];
   for (const kind of ['quotation','po','invoice']) {
     const party=kind==='po'?{supplier_id:vendor}:{customer_id:customer};
     const id=randomUUID(), base={...party,vat_rate:7};
     const d=await save(kind,id,base,items);
     assert.deepEqual([d.subtotal,d.vat_amount,d.total],[200,14,214]);
     if (kind!=='invoice') {
       const inclusive=await save(kind,id,{...base,vat_mode:'inclusive'},items,d.updated_at);
       assert.equal(inclusive.total,200);
       const edited=await save(kind,id,base,items,inclusive.updated_at);
       assert.deepEqual([edited.subtotal,edited.vat_amount,edited.total],[200,14,214]);
     }
   }
 } finally { await db.query('rollback'); }
 ok('omitted VAT mode preserves legacy quotation, PO and invoice maths on creation and edits');
 const newId=randomUUID();
 const q=await save('quotation',newId,header);assert.equal(q.doc_no,number(302));assert.equal(q.subtotal,100);assert.equal(q.vat_amount,7);assert.equal(q.total,107);
 const edit=await save('quotation',newId,{...header,status:'sent_line',manual_number:number(400)},undefined,q.updated_at);
 assert.equal(edit.doc_no,number(400));assert.equal(edit.status,'sent_line');
 const changed=await save('quotation',newId,{...header,status:'ready'},undefined,edit.updated_at);assert.equal(changed.doc_no,number(400));
 await rejected(()=>save('quotation',newId,header,undefined,q.updated_at),'conflict');
 await rejected(()=>save('quotation',newId,{...header,company_id:2},undefined,changed.updated_at),'bad_company');
 await rejected(()=>save('quotation',randomUUID(),{...header,manual_number:number(301)}),'23505');
 await rejected(()=>db.query('update erp_quotations set total=0 where id=$1',[newId]),'42501');
 await rejected(()=>db.query('update erp_quotations set company_id=2 where id=$1',[newId]),'42501');
 await rejected(()=>db.query('delete from erp_quotation_items'),'42501');
 await rejected(()=>db.query("select erp_import_old_record('x','x','{}','{}','[]')"),'42501');
 await rejected(()=>save('quotation',randomUUID(),{...header,company_id:99}),'bad_company');
 ok('company numbering, old statuses/edit/renumber, optimistic lock, archive reservation and 0006 write boundary');

 const blank=await save('quotation',randomUUID(),{customer_id:customer,company_id:4,status:'draft'},[]);
 assert.equal(blank.status,'draft');assert.equal(blank.total,0);
 const poId=randomUUID();
 const p=await save('po',poId,{company_id:1,supplier_id:vendor,status:'issued',vat_mode:'inclusive',discount:7,shipping:4});
 assert.equal(p.doc_no,'PS'+yy+'/210');assert.equal(p.total,104);assert.equal(p.vat_amount,6.54);
 const poNone=await save('po',poId,{supplier_id:vendor,status:'received',vat_mode:'none',discount:7,shipping:4},undefined,p.updated_at);
 assert.equal(poNone.total,104);assert.equal(poNone.vat_amount,0);
 const perCompany=await save('quotation',randomUUID(),{...header,company_id:2,manual_number:edit.doc_no});
 assert.equal(perCompany.doc_no,edit.doc_no);
 ok('custom PO high-water mark, shipping after VAT, no-VAT, same number across companies');

 const batchId=randomUUID(), line=[{qty:1,unit_price:15,description:'fixture',item_data:{prices:{BDS:15,SH:16}}}];
 const batch=[2,3].map(company_id=>({id:randomUUID(),header:{company_id,customer_id:customer,batch_id:batchId,request_id:'sheet-key'},items:line}));
 const batchSave=ds=>one('select erp_save_quotation_batch($1) as data',[JSON.stringify(ds)]);
 const bad=structuredClone(batch);bad[1].items=[];
 await rejected(()=>batchSave(bad),'no_items');assert.equal((await one('select count(*)::int n from erp_quotations where batch_id=$1',[batchId])).n,0);
 assert.equal((await batchSave(batch)).data.length,2);
 ok('all-or-nothing sibling batch with per-company prices and one request');

 const bdsQ=batch[0].id;
 const proj=await one("insert into erp_projects(code,name,quotation_id) values('fixture', 'fixture',$1) returning *",[bdsQ]);
 assert.equal(proj.company_id,2);
 const milestone=await one("insert into erp_milestones(project_id,title) values($1,'fixture') returning id",[proj.id]);
 const inv=await save('invoice',randomUUID(),{customer_id:customer,milestone_id:milestone.id,vat_rate:0});
 assert.equal((await one('select company_id from erp_invoices where id=$1',[inv.id])).company_id,2);
 await db.query("update erp_invoices set status='issued' where id=$1",[inv.id]);
 const receipt=await one("insert into erp_receipts(doc_no,invoice_id,amount) values('fixture',$1,107) returning company_id",[inv.id]);
 assert.equal(receipt.company_id,2);
 assert.equal((await one('select status from erp_milestones where id=$1',[milestone.id])).status,'paid');
 await rejected(()=>db.query("insert into erp_expenses(project_id,company_id) values($1,1)",[proj.id]),'23503');
 const cost=await save('po',randomUUID(),{supplier_id:vendor,project_id:proj.id,status:'issued',vat_mode:'exclusive',vat_rate:0});
 assert.equal((await one('select company_id,po_cost from erp_project_summary where project_id=$1',[proj.id])).po_cost,'107.00000000');
 await rejected(()=>db.query("select erp_set_document_trash('po',$1,true,$2)",[cost.id,cost.updated_at]),'42501');
 await asRole('manager');
 const trash=await one("select erp_set_document_trash('po',$1,true,$2) d",[cost.id,cost.updated_at]);
 assert.equal(Number((await one('select po_cost from erp_project_summary where project_id=$1',[proj.id])).po_cost),0);
 await rejected(()=>db.query('delete from erp_purchase_orders where id=$1',[cost.id]),'locked_status');
 await db.query("select erp_set_document_trash('po',$1,false,$2)",[cost.id,trash.d.updated_at]);
 ok('project/invoice/receipt company inheritance, FK restrictions, milestone sync, trash/restore and profit totals');

 await asRole('viewer');
 assert.ok((await query('select id from erp_company')).length===4);
 assert.ok((await query('select id from erp_quotation_requests')).length);
 await rejected(()=>save('quotation',randomUUID(),header),'42501');
 await rejected(()=>db.query("insert into storage.objects(bucket_id,name) values('erp-quotation-files','archives/test')"),'42501');
 await asRole('staff');
 await db.query("insert into storage.objects(bucket_id,name) values('erp-quotation-files','archives/test')");
 await rejected(()=>db.query("insert into storage.objects(bucket_id,name) values('erp-quotation-files','companies/test')"),'42501');
 await db.query('reset role');await db.query("insert into erp_users(name,role) values('fixture backup admin','admin')");
 await asRole('admin');await db.query("insert into storage.objects(bucket_id,name) values('erp-quotation-files','companies/test')");
 assert.equal((await one("select erp_set_number_floor(1,'quotation',$1,415) n",[yy])).n,'415');
 await db.query('reset role');await db.query('set role anon');
 await rejected(()=>db.query('select * from erp_quotation_archives'),'42501');await db.query('reset role');
 ok('viewer/staff/manager/admin/anonymous permissions, private object policies and number floor');

 const readConnection=async()=>{const c=new Client(config);await c.connect();await c.query('set role authenticated');await c.query("select set_config('test.uid',$1,false)",[authId]);return c;};
 const a=await readConnection(),b=await readConnection();
 try {
   const head={company_id:1,customer_id:customer},same=randomUUID();
   const both=await Promise.all([save('quotation',same,head,undefined,null,a),save('quotation',same,head,undefined,null,b)]);
   assert.equal(both[0].doc_no,both[1].doc_no);
   const results=await Promise.all([save('quotation',randomUUID(),head,undefined,null,a),save('quotation',randomUUID(),head,undefined,null,b)]);
   assert.notEqual(results[0].doc_no,results[1].doc_no);
 } finally {await a.end();await b.end();}
 ok('concurrent UUID retries and independent number allocations');
 await db.query("update erp_customers set name='edited fixture' where id=$1",[customer]);
 await runImport();assert.equal((await one('select name from erp_customers where id=$1',[customer])).name,'edited fixture');
 ok('snapshot replay preserves subsequent ERP edits');

 const fks=await query("select conrelid,confrelid,count(*) from pg_constraint where contype='f' and conrelid in ('erp_purchase_orders'::regclass,'erp_invoices'::regclass,'erp_receipts'::regclass) group by conrelid,confrelid having count(*)>1");
 assert.equal(fks.length,0);
 await db.query(await readFile(join(repo,'supabase/migrations/0007_erp_multi_company.sql'),'utf8'));
 assert.equal((await one('select doc_no from erp_quotations where id=$1',[quoteId])).doc_no,number(250));
 assert.equal((await one("select last_no from erp_company_counters where company_id=1 and kind='quotation' and yy=$1",[yy])).last_no,'417');
 ok('populated rerun preserves history, counter and unambiguous FK relations');

 console.log(passed+' acceptance groups passed');
} finally {
 await db.end().catch(()=>{});await server.stop();await rm(dir,{recursive:true,force:true});
}
