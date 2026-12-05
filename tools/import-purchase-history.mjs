import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const amounts = ['sub', 'vat', 'withheld', 'discount', 'net'];
const fields = ['source_ref','report_year','buyer','po','doc_date','source_date','vendor','job',
  'subtotal','vat','withheld','discount','net','vendor_from_file','vendor_document','lines'];

function text(v, key) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || v.includes('\0')) throw Error('invalid text: ' + key);
  return v;
}
function number(v, key) {
  if (v === null) return null;
  if (!Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) throw Error('invalid number: ' + key);
  return v;
}
export function sourceDate(raw) {
  if (!raw) return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  if (!m || +m[3] < 2400 || +m[3] > 2799) return null;
  const iso = String(+m[3] - 543) + '-' + m[2] + '-' + m[1];
  const date = new Date(iso + 'T00:00:00Z');
  return !Number.isNaN(+date) && date.toISOString().startsWith(iso + 'T') ? iso : null;
}

// Keep fractional amounts exact in the reconciliation even when sources have more than two decimals.
function decimalParts(value) {
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, frac = ''] = mantissa.split('.');
  const scale = frac.length - Number(exponent);
  return { units: BigInt(whole + frac) * 10n ** BigInt(Math.max(0,-scale)), scale: Math.max(0,scale) };
}
function sumDecimal(values) {
  const parts = values.map(decimalParts);
  const scale = parts.reduce((s,p)=>Math.max(s,p.scale),2);
  const n = parts.reduce((s,p)=>s + p.units * 10n ** BigInt(scale-p.scale),0n);
  const digits = (n < 0n ? -n : n).toString().padStart(scale+1,'0');
  return (n < 0n ? '-' : '') + digits.slice(0,-scale) + '.' + digits.slice(-scale);
}

export function prepare(input) {
  if (!Array.isArray(input)) throw Error('Expected an array of purchase orders');
  const records = [], skipped = [], warnings = [], keys = new Set(), groups = new Map();
  for (const [i, r] of input.entries()) {
    const row = i+1;
    try {
      if (!r || !Number.isInteger(r.year) || r.year < 2400 || r.year > 2799) throw Error('invalid report year');
      const buyer = text(r.buyer,'buyer');
      if (!buyer?.trim()) throw Error('missing buyer');
      const po = text(r.po,'po'), vendor = text(r.vendor,'vendor'), raw = text(r.date,'date');
      const docDate = sourceDate(raw);
      const job = text(r.job,'job');
      const source = text(r.source_ref,'source_ref') || 'report-v1:' +
        createHash('sha256').update(JSON.stringify([r.year,buyer,po,vendor,raw])).digest('hex');
      if (keys.has(source)) throw Error('ambiguous source_ref; supply a persistent source_ref for the distinct documents');
      if (!Array.isArray(r.lines)) throw Error('invalid lines');
      const lines = r.lines.map((l,j)=>{
        if (!Array.isArray(l) || l.length!==5) throw Error('invalid line ' + (j+1));
        text(l[0],'item'); text(l[2],'unit');
        for (const k of [1,3,4]) number(l[k],'line '+(j+1));
        return l;
      });
      for (const k of amounts) number(r[k],k);
      const rec = {source_ref:source, report_year:r.year,buyer,po,doc_date:docDate,source_date:raw,vendor,job,
        subtotal:r.sub,vat:r.vat,withheld:r.withheld,discount:r.discount,net:r.net,
        vendor_from_file:text(r.vendorFromFile,'vendorFromFile'),vendor_document:text(r.vendorDocument,'vendorDocument'),lines};
      records.push(rec); keys.add(source);
      if (!po) warnings.push({row,reason:'missing PO number'});
      if (!raw) warnings.push({row,reason:'missing date'});
      else if (!docDate) warnings.push({row,reason:'invalid calendar date retained verbatim',value:raw});
      if (raw && /^\d\d\/\d\d\/\d{4}$/.test(raw) && Number(raw.slice(-4))!==r.year)
        warnings.push({row,reason:'date year differs from report year'});
      if (r.net === null) warnings.push({row,reason:'missing net'});
      const key = JSON.stringify([r.year,buyer]);
      if (!groups.has(key)) groups.set(key,{year:r.year,buyer,orders:0,lines:0,missingNet:0,values:[]});
      const g = groups.get(key);g.orders++;g.lines+=lines.length;
      if (r.net===null) g.missingNet++; else g.values.push(r.net);
    } catch(e) { skipped.push({row,reason:e.message}); }
  }
  const totals = [...groups.values()].sort((a,b)=>a.year-b.year || a.buyer.localeCompare(b.buyer))
    .map(({values,...g})=>({...g,knownNet:values.length ? sumDecimal(values) : null}));
  return {records, report:{read:input.length, imported:records.length, lines:records.reduce((n,r)=>n+r.lines.length,0),
    vendors:new Set(records.map(r=>r.vendor).filter(Boolean)).size, skipped, warnings, totals}};
}

export function makeSQL({records,report}) {
  if (report.skipped.length) throw Error('Resolve skipped rows before producing SQL');
  const sql = ['begin;', 'set local standard_conforming_strings = on;'];
  for (let i=0;i<records.length;i+=100) {
    const hex = Buffer.from(JSON.stringify(records.slice(i,i+100))).toString('hex');
    sql.push(`insert into public.erp_purchase_history as dest (${fields.join(',')},supplier_id)
select ${fields.map(f=>'r.'+f).join(',')},s.id
from jsonb_populate_recordset(null::public.erp_purchase_history, convert_from(decode('${hex}','hex'),'UTF8')::jsonb) r
left join (select name,min(id::text)::uuid id from public.erp_suppliers where deleted_at is null group by name having count(*)=1) s
on s.name=r.vendor
on conflict (source_ref) do update set
${fields.filter(f=>f!=='source_ref').map(f=>f+'=excluded.'+f).join(',')},supplier_id=excluded.supplier_id,imported_at=clock_timestamp()
where dest.edited_at is null and
row(${[...fields,'supplier_id'].map(f=>'dest.'+f).join(',')}) is distinct from
row(${[...fields,'supplier_id'].map(f=>'excluded.'+f).join(',')});`);
  }
  return sql.concat('commit;','').join('\n');
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url) {
  const [file,...args] = process.argv.slice(2);
  if (!file || args.some(a=>a.startsWith('--') && !/^(?:--dry-run|--(?:report|expect)=.+)$/.test(a)))
    throw Error('Usage: import-purchase-history.mjs input.json [out.sql] [--dry-run] [--report=file] [--expect=file]');
  const out = args.filter(a=>!a.startsWith('--')), value = k=>args.find(a=>a.startsWith('--'+k+'='))?.slice(k.length+3);
  if (out.length>1) throw Error('Specify one SQL output');
  const reportPath=value('report'), expectPath=value('expect');
  const paths=[file,reportPath,expectPath,...out].filter(Boolean).map(p=>path.resolve(p).toLowerCase());
  if(new Set(paths).size!==paths.length) throw Error('Input, baseline and output paths must differ');
  const read = p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
  const data=prepare(read(file));
  const body=JSON.stringify(data.report,null,2)+'\n';
  if (reportPath) fs.writeFileSync(reportPath,body); else process.stdout.write(body);
  if (expectPath) assert.deepEqual(data.report,read(expectPath));
  if (data.report.skipped.length) throw Error('Some rows were skipped; review the reconciliation report');
  if (out.length && !args.includes('--dry-run')) fs.writeFileSync(out[0],makeSQL(data));
}
