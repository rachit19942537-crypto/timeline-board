// Only a connected import needs pg@8. Both offline modes print counts, never row values.
// --sql-out FILE emits the record transaction only. File uploads and bindings remain separate.
import { readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve, relative, isAbsolute, sep } from 'node:path';

const codes = new Map([['SEI',1],['BDS',2],['SH',3],['SWE',4]]);
const kinds = ['companies','positions','customers','products','vendors','requests','archives','quotes','purchaseOrders'];
const errors = new Set(['source_changed','bad_company','bad_import_shape','bad_import_kind','asset_conflict','asset_object_missing','import_amount_precision']);
class InputError extends Error {}
function fail(message) { throw new InputError(message); }
function object(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function array(v, label) { if (!Array.isArray(v)) fail('Expected array: '+label); return v; }
function text(v) { return v == null ? '' : String(v); }
function optional(v) { return v == null || v === '' ? null : v; }
function num(v) {
  if (optional(v) === null) return null;
  if (!['number','string'].includes(typeof v) || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(v)) || !Number.isFinite(Number(v))) fail('Invalid numeric field');
  return v;
}
function integer(v, max) {
  if (optional(v) === null) return null;
  if (!['number','string'].includes(typeof v) || !/^[+-]?\d+$/.test(String(v).trim())) fail('Invalid integer field');
  const n = BigInt(String(v).trim());
  if (n < -max-1n || n > max) fail('Integer field out of range');
  return v;
}
function companyId(code) { return codes.get(code) ?? fail('Unrecognised company'); }
function uuid(kind, id) {
  if (/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return id.toLowerCase();
  // Derive a stable, namespaced UUID for historical non-UUID keys.
  const bytes=createHash('sha256').update('erp-old-quotation/'+kind+'\0'+id).digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|128; bytes[8]=(bytes[8]&63)|128;
  const h=bytes.toString('hex');
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}
function onlyDefined(record) { return Object.fromEntries(Object.entries(record).filter(([,v])=>v!==undefined)); }
function timestamps(r) { return {created_at:optional(r.createdAt)??undefined,updated_at:optional(r.updatedAt)??undefined}; }
function except(record,...keys) { return Object.fromEntries(Object.entries(record).filter(([k])=>!keys.includes(k))); }
function formatNumber(n) {
  const m=String(n).match(/^(.*?)(\d{2})(\s*[-/]\s*)(\d+)$/);
  if (!m) fail('Unrecognised next-number format');
  return {prefix:m[1],separator:m[3]};
}
const thaiMonths='มกราคม กุมภาพันธ์ มีนาคม เมษายน พฤษภาคม มิถุนายน กรกฎาคม สิงหาคม กันยายน ตุลาคม พฤศจิกายน ธันวาคม'.split(' ');
const shortMonths='มค กพ มีค เมย พค มิย กค สค กย ตค พย ธค'.split(' ');
function isoDate(value) {
  if (!value) return null;
  const v=String(value).replace(/[๐-๙]/g,c=>String('๐๑๒๓๔๕๖๗๘๙'.indexOf(c))).trim();
  let y,m,d;
  let match=v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) [,y,m,d]=match;
  else {
    match=v.replace(/พ\.ศ\.\s*/g,'').match(/^(\d{1,2})\s+([^\s]+)\s+(\d{4})$/);
    if (match) {
      [,d,,y]=match;
      m=thaiMonths.indexOf(match[2])+1 || shortMonths.indexOf(match[2].replaceAll('.',''))+1;
    } else {
      match=v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (!match) return null;
      [,d,m,y]=match;
    }
  }
  y=Number(y); if (y>=2400) y-=543;
  if (y<1900 || y>2200) return null;
  const result=new Date(Date.UTC(y,Number(m)-1,Number(d)));
  if (result.getUTCFullYear()!==y || result.getUTCMonth()+1!==Number(m) || result.getUTCDate()!==Number(d)) return null;
  return result.toISOString().slice(0,10);
}

async function loadJson(dir,file) {
  if (!file || /[\\/]/.test(file) || !file.endsWith('.json')) fail('Expected a JSON filename in the snapshot folder');
  try { return JSON.parse((await readFile(resolve(dir,file),'utf8')).replace(/^\uFEFF/,'')); }
  catch { fail('Cannot read a required JSON file'); }
}
function keyed(rows,label) {
  const records=new Map();
  for (const [i,r] of rows.entries()) {
    if (!object(r)) fail(label+' row '+(i+1)+' must be an object');
    let id=text(r.id);
    if (!id && label==='quotes' && r.no && r.company) id='legacy-'+r.company+'-'+r.no+'-'+i;
    if (!id || records.has(id)) fail(label+' row '+(i+1)+' has missing or duplicate identity');
    records.set(id,r);
  }
  return records;
}

function indexSheetRequests(rows, referencedIds, warnings) {
  const groups = new Map();
  for (const [i, sheet] of rows.entries()) {
    if (!object(sheet)) fail('sheet requests row '+(i+1)+' must be an object');
    const rawId = text(sheet.id);
    const row = Number(integer(sheet.row, 2147483647n));
    let id = rawId;
    if (!id.trim()) id = row > 0 ? 'sheet-row:'+sheet.row : null;
    if (!id) fail('sheet requests row '+(i+1)+' has missing identity');
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({sheet, row});
  }

  const records = new Map();
  let repeatedRows = 0, rowsSharingId = 0;
  for (const [id, group] of groups) {
    if (group.length > 1) {
      const numbers = new Set(group.map(r => r.row));
      if (group.some(r => r.row <= 0 || !text(r.sheet.id).trim()) || numbers.size !== group.length)
        fail('Repeated sheet request identity requires distinct positive sheet row numbers');
      // Historical quotations reference only the old id. Keep it on the lowest numbered row.
      group.sort((a,b) => a.row-b.row);
      repeatedRows += group.length-1;
      rowsSharingId += group.length;
    }
    for (const [i, {sheet, row}] of group.entries()) {
      const key = i === 0 ? id : id+':sheet-row:'+row;
      if (i > 0 && (groups.has(key) || referencedIds.has(key))) fail('Generated sheet request identity collides with a source identity');
      records.set(key, {sheet, markId:id});
    }
  }
  if (repeatedRows) {
    warnings['sheetRequests.repeatedRows'] = repeatedRows;
    warnings['sheetRequests.rowsSharingId'] = rowsSharingId;
  }
  return records;
}

async function loadSnapshot(dir, stateFile) {
  const names=await readdir(dir);
  const candidates=['state.json','snapshot.json','records.json','quotation-state.json'].filter(k=>names.includes(k));
  if (!stateFile && candidates.length!==1) fail('Supply --state followed by the state JSON filename');
  const file=await loadJson(dir,stateFile||candidates[0]), snapshot=file.records?file:(file.data?.records?file.data:file);
  const records=snapshot.records||snapshot;
  const groups={};
  for (const k of kinds) groups[k]=keyed(array(records[k]??(['archives','requests'].includes(k)?[]:undefined),'records.'+k),k);
  const sheet=await loadJson(dir,'requests.json'), archive=await loadJson(dir,'archives.json');
  const sheetRows=array(sheet.requests??sheet,'requests.json');
  const files=keyed(array(archive.archives??archive,'archives.json'),'archive list');
  return {groups,sheetRows,files,legacy:array(snapshot.legacy??[],'legacy'),next:snapshot.nextNumbers??{},poNext:snapshot.poNextNumbers??{}};
}
function makePlan({groups:g,sheetRows,files,legacy,next,poNext}) {
  const rows=[], warnings={}, assets=[], waiting=[];
  const warn=(k,i)=>{ (warnings[k]??=[]).push(i); };
  function add(kind,key,original,fields,lines=[]) {
    rows.push({kind,key,original,fields:onlyDefined(fields),lines});
  }
  function ref(kind,key) { return key && g[kind].has(text(key))?uuid(kind,text(key)):null; }
  const expectedAssets=new Map();
  for (const [code,r] of g.companies) {
    const pos=g.positions.get(code), id=companyId(code), po=r.po??{};
    const qFmt=next[code]?formatNumber(next[code]):{}, pFmt=poNext[code]?formatNumber(poNext[code]):{};
    const sources={};
    for (const field of ['stamp','signature']) {
      for (const suffix of ['DriveId','DriveUrl']) if (r[field+suffix]) sources[field+suffix]=r[field+suffix];
      const value=r[field];
      if (value && !String(value).startsWith('data:')) sources[field]=value;
      if (value || sources[field+'DriveId'] || sources[field+'DriveUrl']) expectedAssets.set(code+'/'+field,true);
      assets.push({kind:field,owner:code,inline:typeof value==='string'&&value.startsWith('data:')?value:null});
    }
    add('companies',code,r,{id,name:r.name,name_en:r.en,short_name:r.short,address:r.address,tax_id:r.tax,
      phone:r.phone,email:r.email,color:r.color,prefix:r.prefix,vat_mode:r.vatMode,approver:r.approver,
      approver_role:r.approverRole,asset_sources:sources,po_settings:po,quote_prefix:qFmt.prefix,
      quote_separator:qFmt.separator,po_prefix:pFmt.prefix??po.prefix,po_separator:pFmt.separator??po.sep});
    if (po.next!=null && /^\d{2}$/.test(po.nextYear) && Number.isSafeInteger(Number(po.next)) && Number(po.next)>0) {
      add('nextPO',code+':settings',po,{company_id:id,number:String(po.nextYear)+'/'+po.next});
    }
    if (pos) add('positions',code,pos,{id,stamp_position:pos.stamp,signature_position:pos.signature});
  }
  if (g.companies.size!==codes.size || [...g.positions.keys()].some(k=>!codes.has(k))) fail('Expected the four issuing companies');
  for (const k of ['customers','products','vendors']) {
    for (const [key,r] of g[k]) {
      const f={id:uuid(k,key),name:r.name,deleted_at:optional(r.deletedAt),active:!r.deletedAt,...timestamps(r)};
      if (k==='products') Object.assign(f,{sku:optional(r.sku),description:r.description,unit:r.unit,price:num(r.price)??undefined});
      else Object.assign(f,{address:r.address,tax_id:r.tax,phone:r.phone,contact_name:r.contact,email:r.email,note:r.note});
      add(k,key,r,f);
    }
  }
  // The sheet contains the request; records.requests is the independent manual completion mark.
  // Keep orphan marks and historic quote references even when the corresponding sheet row disappeared.
  const linked=[...g.quotes.values()].map(q=>text(q.detail?.requestId)).filter(Boolean);
  const referencedIds=new Set([...g.requests.keys(),...linked]);
  const indexedSheet=indexSheetRequests(sheetRows,referencedIds,warnings);
  for (const key of new Set([...indexedSheet.keys(),...referencedIds])) {
    const entry=indexedSheet.get(key), sheet=entry?.sheet, mark=g.requests.get(entry?.markId??key);
    const r=sheet??mark??{};
    if (!sheet && !mark) waiting.push('request_without_source');
    const f={id:key,sheet_row:integer(r.row,2147483647n),fiscal_year:r.fiscalYear,quote_no:r.quoteNo,done:mark?.done===true,
      done_at:optional(mark?.doneAt),sheet_data:sheet,mark_data:mark};
    for (const name of ['customer','contact','product','spec','due','channel','qty','budget','note','mode','status','price','address','attention','prices','pdf']) {
      if (r[name]!=null) f[name]=r[name];
    }
    add('requests',key,{sheet:sheet??null,mark:mark??null},f);
  }
  for (const key of new Set([...g.archives.keys(),...files.keys()])) {
    const original=g.archives.get(key), listed=files.get(key);
    const r={...original,...listed}, id=uuid('archives',key);
    add('archives',key,{record:original??null,listing:listed??null},{id,company_id:r.company?companyId(r.company):null,
      name:r.name,doc_no:r.no,date_label:r.date,file_type:r.type,mime:r.mime,size_bytes:integer(r.size,9223372036854775807n),state:r.state,
      sha256:r.sha256,has_extracted:r.hasExtracted,detail:r.detail,source_refs:onlyDefined({fileUrl:r.fileUrl,
        driveId:r.driveId,driveUrl:r.driveUrl,extractedDriveId:r.extractedDriveId}),...timestamps(r)});
    for (const kind of ['file','extracted']) {
      assets.push({kind,owner:key,id,extracted:kind==='extracted'?r.extracted:undefined,sha256:kind==='file'?r.sha256:null,mime:kind==='file'?r.mime:null});
      if (kind==='file'||r.hasExtracted||r.extractedDriveId||r.extracted) expectedAssets.set(key+'/'+kind,true);
    }
  }
  for (const [i,r] of legacy.entries()) {
    if (!object(r)) fail('Invalid legacy sheet projection');
    add('legacy',String(i+1),r,{source_row:i+1,legacy_id:r.id,doc_no:r.no,company_code:r.company,customer:r.customer,
      total:typeof r.total==='number'?num(r.total):null,source_data:r});
  }
  const oldLabels={pending:'ready',awaiting_approval:'ready',changes_requested:'draft',approved:'ready',sent:'sent_line',accepted:'sent_line',rejected:'sent_line'};
  for (const k of ['quotes','purchaseOrders']) {
    let ordinal=0;
    const numbers=new Set();
    for (const [key,r] of g[k]) {
      ordinal++;
      const isQuote=k==='quotes', code=r.company, company=g.companies.get(code), detail=isQuote?(r.detail??{}):r;
      const id=uuid(k,key), mode=detail.vatMode||(isQuote?company?.vatMode||'inclusive':'exclusive');
      const date=isoDate(detail.date)||isoDate(r.date);
      if (!date) warn(k+'.missing_typed_date',ordinal);
      const status=isQuote?(oldLabels[r.status]??r.status??'draft'):(r.status??'draft');
      if (!r.no || !String(r.no).trim()) fail(k+' row '+ordinal+' lacks a document number');
      const numberKey=JSON.stringify([code,String(r.no).trim()]);
      if (numbers.has(numberKey)) fail(k+' row '+ordinal+' repeats a company/document number');
      numbers.add(numberKey);
      const allowed=isQuote?['draft','ready','sent_line','cancelled','won','lost']:['draft','issued','sent','received','cancelled','ordered','partial'];
      if (!allowed.includes(status)) fail(k+' row '+ordinal+' has an unknown status');
      const items=array(detail.items??[],k+'.items').map(i=>{
        if (!object(i)) fail(k+' invalid line');
        return {description:text(i.name),qty:num(i.qty),unit:i.unit??null,
          unit_price:num(isQuote?i.prices?.[code]:i.price),amount:num(i.amount),item_data:i};
      });
      const f={id,company_id:companyId(code),doc_no:r.no,doc_date:date,status,deleted_at:optional(r.deletedAt),
        manual_no:r.manualNo??false,history:r.history??[],vat_mode:mode,vat_rate:mode==='none'?0:7,
        goods_amount:num(r.subtotal),subtotal:num(r.net),vat_amount:num(r.vat),total:num(r.total),
        form_data:except(detail,'items'),...timestamps(r)};
      if (isQuote) {
        Object.assign(f,{customer_id:ref('customers',detail.customerId),title:detail.project??'',request_id:optional(detail.requestId),
          batch_id:optional(r.batchId),date_label:r.date,sent_at:optional(r.sentAt),line_sent_at:optional(r.lineSentAt),
          terms:detail.payment??'',discount:num(r.discount)??0});
        if (detail.customerId&&!f.customer_id) warn(k+'.unmatched_customer',ordinal);
        if (!f.form_data.customer && r.customer) f.form_data.customer=r.customer;
      } else {
        Object.assign(f,{supplier_id:ref('vendors',r.vendorId),discount:num(r.discount)??0,shipping:num(r.shipping)??0,
          after_discount:num(r.after),expected_date:isoDate(r.deliveryDate),note:r.note??''});
        if (r.vendorId&&!f.supplier_id) warn(k+'.unmatched_vendor',ordinal);
      }
      // Compare in satang solely for the report. Never write a derived historical monetary value.
      if (!items.length || items.some(i=>!i.item_data.isTitle&&(i.qty==null||i.unit_price==null))) warn(k+'.incomplete_lines',ordinal);
      else {
        const satang=v=>Math.round(Number((Number(v)*100).toPrecision(13)));
        const gross=items.reduce((s,i)=>s+satang(Number(i.qty)*Number(i.unit_price)),0);
        const after=gross-satang(f.discount||0);
        const vat=mode==='inclusive'?Math.round(after*7/107):mode==='exclusive'?Math.round(after*7/100):0;
        const net=mode==='inclusive'?after-vat:after;
        const diagnostics={subtotal:gross,after,vat,net,total:net+vat+satang(f.shipping||0)};
        for (const [name,calculated] of Object.entries(diagnostics)) {
          if (r[name]!=null && Number(r[name])!==calculated/100) warn(k+'.mismatch_'+name,ordinal);
        }
        items.forEach((i,j)=>{if(i.amount!==null && Number(i.amount)!==satang(Number(i.qty)*Number(i.unit_price))/100) warn(k+'.mismatch_line',ordinal+'.'+(j+1));});
      }
      if (f.subtotal===null || f.vat_amount===null || f.total===null) warn(k+'.missing_amounts',ordinal);
      add(k,key,r,f,items);
    }
  }
  for (const [kind,values] of [['nextQuotation',next],['nextPO',poNext]]) {
    for (const [code,number] of Object.entries(values)) {
      formatNumber(number);
      add(kind,code,number,{company_id:companyId(code),number});
    }
  }
  const sourceCounts=Object.fromEntries(kinds.map(kind=>[kind,g[kind].size]));
  Object.assign(sourceCounts,{sheetRequests:sheetRows.length,archiveListing:files.size,legacy:legacy.length});
  return {rows,warnings,assets,expectedAssets,missingRequests:waiting.length,sourceCounts};
}

function digest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
async function collectAssets(dir,plan) {
  const manifest=(await readdir(dir)).includes('assets.json')?array(await loadJson(dir,'assets.json'),'assets.json'):[];
  const byOwner=new Map(plan.assets.map(a=>[a.owner+'/'+a.kind,a]));
  const entries=new Map();
  for (const m of manifest) {
    const key=m.owner+'/'+m.kind;
    if (!byOwner.has(key) || !m.path || isAbsolute(m.path) || entries.has(key)) fail('Invalid or duplicate asset manifest entry');
    const folder=await realpath(dir), file=await realpath(resolve(folder,m.path));
    const rel=relative(folder,file);
    if (!rel || isAbsolute(rel) || rel==='..' || rel.startsWith('..'+sep)) fail('Asset must be inside the snapshot folder');
    entries.set(key,{file,mime:m.mime});
  }
  const result=[];
  for (const a of plan.assets) {
    const key=a.owner+'/'+a.kind, entry=entries.get(key);
    if (!a.inline&&!entry&&!a.extracted) continue;
    let bytes,mime=entry?.mime||a.mime;
    if (entry) bytes=await readFile(entry.file);
    else if (a.extracted) {bytes=Buffer.from(JSON.stringify(a.extracted));mime='application/json';}
    else {
      const m=/^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(a.inline);
      if (!m) fail('Invalid inline PNG');
      bytes=Buffer.from(m[1],'base64');
    }
    if (a.kind==='stamp'||a.kind==='signature') {
      if (bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') fail('Invalid signature/stamp PNG');
      mime='image/png';
    }
    const sha=digest(bytes);
    if (a.sha256 && String(a.sha256).toLowerCase()!==sha) fail('Archive checksum mismatch');
    const path=(a.id?'archives/'+a.id:'companies/'+a.owner)+'/'+a.kind+'/'+sha;
    result.push({...a,bytes,mime:mime||'application/octet-stream',path,sha});
    plan.expectedAssets.delete(key);
  }
  return result;
}
function storageConfig() {
  const raw=process.env.ERP_SUPABASE_URL, key=process.env.ERP_STORAGE_SERVICE_KEY;
  if (!raw||!key) fail('Available file bytes require ERP_SUPABASE_URL and ERP_STORAGE_SERVICE_KEY');
  const url=new URL(raw);
  if(url.username||url.password||url.protocol!=='https:'||url.pathname!=='/'||url.search||url.hash) fail('Storage requires an HTTPS origin');
  const objectRoot=url.origin+'/storage/v1/object/';
  const headers={apikey:key};
  if (!key.startsWith('sb_secret_')) headers.Authorization='Bearer '+key;
  return {base:objectRoot+'erp-quotation-files/',readBase:objectRoot+'authenticated/erp-quotation-files/',headers};
}
async function putAsset(a,config) {
  const url=config.base+a.path;
  const res=await fetch(url,{method:'POST',headers:{...config.headers,'Content-Type':a.mime,'x-upsert':'false'},
    body:a.bytes,redirect:'error',signal:AbortSignal.timeout(120000)});
  if (!res.ok) {
    // Duplicate uploads can be returned as 400 or 409. Verify the stored bytes in both cases.
    if (![400,409].includes(res.status)) fail('Storage upload failed (HTTP '+res.status+')');
    const existing=await fetch(config.readBase+a.path,{headers:config.headers,redirect:'error',signal:AbortSignal.timeout(120000)});
    if (!existing.ok || digest(Buffer.from(await existing.arrayBuffer()))!==a.sha) fail('Could not verify existing private object');
  }
}

const serviceRole = 'set local role service_role';
const importLock = 'select pg_advisory_xact_lock(76221,7)';

function recordArgs(r) {
  return [r.kind,r.key,JSON.stringify(r.original),JSON.stringify(r.fields),JSON.stringify(r.lines)];
}

function importRecordSql([kind,key,original,fields,lines]) {
  return `select public.erp_import_old_record(${kind},${key},${original}::jsonb,${fields}::jsonb,${lines}::jsonb) as action`;
}

function dollarQuote(body) {
  let tag;
  // Include the closing tag in the check in case the body ends with a partial tag.
  do { tag = '$q' + randomBytes(12).toString('hex') + '$'; }
  while ((body + tag).indexOf(tag) !== body.length);
  return tag + body + tag;
}

function sqlScript(rows) {
  const statements = ['begin',serviceRole,importLock];
  for (const row of rows) statements.push(importRecordSql(recordArgs(row).map(dollarQuote)));
  statements.push('commit');
  return statements.join(';\n') + ';\n';
}

async function run() {
  const [folder,...args]=process.argv.slice(2);
  const usage='Usage: node old_quotation_import.mjs FOLDER [--state FILE] [--dry-run | --sql-out FILE]';
  if (!folder || folder.startsWith('--')) fail(usage);
  let stateFile, sqlOut, dry=false;
  for(let i=0;i<args.length;i++) {
    if(args[i]==='--state' || args[i]==='--sql-out') {
      const option=args[i], file=args[++i];
      if(!file || file.startsWith('--')) fail(usage);
      if(option==='--state') stateFile=file;
      else sqlOut=file;
    }
    else if(args[i]==='--dry-run') dry=true;
    else fail('Unknown import option');
  }
  if(dry && sqlOut) fail('--dry-run and --sql-out are mutually exclusive');
  const dir=resolve(folder),plan=makePlan(await loadSnapshot(dir,stateFile));
  const assets=await collectAssets(dir,plan);
  const report={mode:dry?'dry-run':sqlOut?'sql-out':'committed',sourceCounts:plan.sourceCounts,records:{},lineCounts:{},warnings:plan.warnings,
    linkedRequestsWithoutSource:plan.missingRequests,assetsAvailable:assets.length,assetsMissing:plan.expectedAssets.size};
  for(const r of plan.rows) {
    (report.records[r.kind]??={planned:0,inserted:0,skipped:0}).planned++;
    if(['quotes','purchaseOrders'].includes(r.kind)) report.lineCounts[r.kind]=(report.lineCounts[r.kind]??0)+r.lines.length;
  }
  if(sqlOut) {
    try { await writeFile(sqlOut,sqlScript(plan.rows),{mode:0o600}); }
    catch { fail('Cannot write the SQL file'); }
  }
  if(dry || sqlOut) {console.log(JSON.stringify(report,null,2)); return;}
  const connectionString=process.env.ERP_IMPORT_DATABASE_URL;
  if(!connectionString) fail('Set ERP_IMPORT_DATABASE_URL to a PostgreSQL connection string');
  const storage=assets.length?storageConfig():null;
  if (storage) {
    const dbUrl=new URL(connectionString), destination=new URL(storage.base);
    const ref=/^db\.([a-z0-9]+)\.supabase\.co$/.exec(dbUrl.hostname)?.[1]
      ?? (/\.pooler\.supabase\.com$/.test(dbUrl.hostname)?/\.([a-z0-9]+)$/.exec(dbUrl.username)?.[1]:null);
    if (ref && destination.hostname!==ref+'.supabase.co') fail('Storage origin and database project differ');
  }
  let pg;
  try { pg=createRequire(resolve('package.json'))('pg'); } catch { fail('Install pg@8 in the invoking directory'); }
  const db=new pg.Client({connectionString,application_name:'erp_old_quotation_import'});
  let step='connect', inTransaction=false;
  try {
    await db.connect();
    await db.query('begin'); inTransaction=true;
    await db.query(serviceRole);
    await db.query(importLock);
    const statement=importRecordSql(['$1','$2','$3','$4','$5']);
    const seen={};
    for(const r of plan.rows) {
      seen[r.kind]=(seen[r.kind]??0)+1;
      step=r.kind+' #'+seen[r.kind];
      const {rows}=await db.query(statement,recordArgs(r));
      report.records[r.kind][rows[0].action]++;
    }
    await db.query('commit'); inTransaction=false;
    // HTTP and PostgreSQL have independent transactions. Content-addressed uploads and conditional
    // bindings can resume safely after either operation. References never point at an unconfirmed upload.
    for (const [i,a] of assets.entries()) {
      step='asset #'+(i+1)+' (database records committed)';
      await putAsset(a,storage);
      await db.query('begin'); inTransaction=true;
      await db.query('set local role service_role');
      await db.query('select public.erp_bind_import_asset($1,$2,$3)',[a.id||a.owner,a.kind,a.sha]);
      await db.query('commit'); inTransaction=false;
    }
    console.log(JSON.stringify(report,null,2));
  } catch(e) {
    if (inTransaction) await db.query('rollback').catch(()=>{});
    const safeCode=/^[A-Z0-9]{5}$/.test(e.code)?e.code:'connection or storage failure';
    const reason=e instanceof InputError?e.message:errors.has(e.message)?e.message:safeCode;
    fail(step+' — '+reason);
  } finally {await db.end().catch(()=>{});}
}
run().catch(e=>{console.error(e instanceof InputError?e.message:'Could not read or validate the snapshot or file assets');process.exitCode=1;});
