// Old purchase reports → erp_purchase_history (domestic and import orders; see docs/purchase-history-import-th.md).
//   node tools/import-purchase-history.mjs input.json [out.sql] --header-unit=satang|baht [--kind=domestic|import]
//        [--dry-run] [--report=file] [--expect=file]
// --header-unit is required: the order amounts (sub, vat, withheld, discount, net, netForeign) of the old report
// files are in satang while the line amounts are in baht. The importer converts them itself and stops when most
// orders are about 100 times off their line totals, which is what a wrong unit looks like.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

export const KINDS = ['domestic', 'import'];
/** Decimal places between the unit of the file and baht (or the main unit of the foreign currency). */
export const HEADER_UNITS = { baht: 0, satang: 2 };
const amounts = ['sub', 'vat', 'withheld', 'discount', 'net'];
const baseFields = ['kind','source_ref','report_year','buyer','po','doc_date','source_date','vendor','job',
  'subtotal','vat','withheld','discount','net','currency','fx_rate','net_foreign','vendor_from_file','vendor_document','lines'];
const identity = ['kind', 'source_ref'];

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
  const negative = mantissa.startsWith('-');
  const [whole, frac = ''] = mantissa.replace('-', '').split('.');
  const scale = frac.length - Number(exponent);
  const units = BigInt(whole + frac) * 10n ** BigInt(Math.max(0,-scale));
  return { units: negative ? -units : units, scale: Math.max(0,scale) };
}
function decimalText(n, scale) {
  const digits = (n < 0n ? -n : n).toString().padStart(scale+1,'0');
  return (n < 0n ? '-' : '') + (scale ? digits.slice(0,-scale) + '.' + digits.slice(-scale) : digits);
}
export function sumDecimal(values) {
  const parts = values.map(decimalParts);
  const scale = parts.reduce((s,p)=>Math.max(s,p.scale),2);
  return decimalText(parts.reduce((s,p)=>s + p.units * 10n ** BigInt(scale-p.scale),0n), scale);
}
/** value ÷ 10^places without binary rounding: 12345 satang → 123.45 baht. */
export function toMainUnit(value, places) {
  if (value === null || !places) return value;
  const { units, scale } = decimalParts(value);
  return Number(decimalText(units, scale + places));
}
/** a × b rounded half away from zero to two decimals, worked out in whole numbers. */
export function multiplyMoney(a, b) {
  const x = decimalParts(a), y = decimalParts(b);
  const units = x.units * y.units, scale = x.scale + y.scale;
  if (scale <= 2) return Number(decimalText(units * 10n ** BigInt(2 - scale), 2));
  const cut = 10n ** BigInt(scale - 2), sign = units < 0n ? -1n : 1n, abs = units * sign;
  return Number(decimalText(sign * ((abs + cut / 2n) / cut), 2));
}

/**
 * How an order amount stands to the total of its lines: 'x100' (about a hundred times larger: satang read as
 * baht), 'x001' (about a hundredth: baht divided once too often), 'ok', or null when the two cannot be compared.
 */
export function unitGap(header, lineTotal) {
  if (!header || !lineTotal) return null;
  const ratio = Math.abs(header / lineTotal);
  return ratio >= 60 && ratio <= 160 ? 'x100' : ratio >= 1 / 160 && ratio <= 1 / 60 ? 'x001' : 'ok';
}

/**
 * input: the orders of one report file. options: { kind = 'domestic', headerUnit: 'satang' | 'baht' (required) }.
 * An import order may carry currency (ISO code; THB or empty = baht), rate (baht for one unit) and netForeign (net in
 * that currency, in the same unit as the other order amounts). net stays the amount in baht: when it is missing and
 * both netForeign and rate are there it is worked out; without a rate it stays null and is never part of a baht sum.
 */
export function prepare(input, options = {}) {
  if (!Array.isArray(input)) throw Error('Expected an array of purchase orders');
  const { kind = 'domestic', headerUnit } = options;
  if (!KINDS.includes(kind)) throw Error('Unknown kind: ' + kind + ' (domestic or import)');
  if (!Object.hasOwn(HEADER_UNITS, headerUnit || ''))
    throw Error('State the unit of the order amounts: header unit "satang" (the old report files) or "baht"');
  const places = HEADER_UNITS[headerUnit];
  const records = [], skipped = [], warnings = [], keys = new Set(), groups = new Map(), money = new Map();
  const unit = { compared: 0, hundredTimes: 0, hundredth: 0 };
  let computedNet = 0;
  for (const [i, r] of input.entries()) {
    const row = i+1;
    try {
      if (!r || !Number.isInteger(r.year) || r.year < 2400 || r.year > 2799) throw Error('invalid report year');
      const buyer = text(r.buyer,'buyer');
      if (!buyer?.trim()) throw Error('missing buyer');
      const po = text(r.po,'po'), vendor = text(r.vendor,'vendor'), raw = text(r.date,'date');
      const explicitDate = kind === 'import' && Object.hasOwn(r, 'docDate');
      const docDate = explicitDate ? text(r.docDate, 'docDate') : sourceDate(raw);
      if (explicitDate && docDate !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(docDate) ||
          !Number.isFinite(Date.parse(docDate)) || new Date(docDate).toISOString().slice(0,10) !== docDate))
        throw Error('invalid ISO date');
      const unknownCurrency = kind === 'import' && r.unknownCurrency === true;
      if (unknownCurrency && [r.currency, r.net, r.sub, r.vat, r.discount, r.withheld, r.rate, r.netForeign].some(v => v != null))
        throw Error('unknown currency with monetary header fields');
      const job = text(r.job,'job');
      const source = text(r.source_ref,'source_ref') || (kind === 'domestic' ? 'report-v1:' : 'import-v1:') +
        createHash('sha256').update(JSON.stringify(kind === 'domestic' ? [r.year,buyer,po,vendor,raw] : [kind,r.year,buyer,po,vendor,raw])).digest('hex');
      if (keys.has(source)) throw Error('ambiguous source_ref; supply a persistent source_ref for the distinct documents');
      if (!Array.isArray(r.lines)) throw Error('invalid lines');
      const lines = r.lines.map((l,j)=>{
        if (!Array.isArray(l) || l.length!==5) throw Error('invalid line ' + (j+1));
        text(l[0],'item'); text(l[2],'unit');
        for (const k of [1,3,4]) number(l[k],'line '+(j+1));
        // The overview RPC only aggregates JSON numbers. Keep an unlabelled amount
        // readable in the detail table without counting it as baht (0022).
        return unknownCurrency && l[4] !== null ? [...l.slice(0,4), String(l[4])] : l;
      });
      const head = {};
      for (const k of amounts) head[k] = toMainUnit(number(r[k],k), places);
      let currency = text(r.currency ?? null,'currency')?.trim().toUpperCase() || null;
      if (currency === 'THB') currency = null;
      const rate = number(r.rate ?? null,'rate');
      const netForeign = toMainUnit(number(r.netForeign ?? null,'netForeign'), places);
      if (kind === 'domestic' && (currency || rate !== null || netForeign !== null))
        throw Error('foreign currency fields in a domestic file; import it with --kind=import');
      if (currency && !/^[A-Z]{3}$/.test(currency)) throw Error('invalid currency code');
      if (rate !== null && !(rate > 0)) throw Error('invalid exchange rate');
      if (!currency && (rate !== null || netForeign !== null)) throw Error('rate or foreign amount without a currency');
      const noted = [];
      if (currency && netForeign !== null && rate !== null) {
        const baht = multiplyMoney(netForeign, rate);
        if (head.net === null) { head.net = baht; computedNet++; }
        else if (Math.abs(head.net - baht) > Math.max(1, Math.abs(baht) * 0.01))
          noted.push({row,reason:'baht net differs from foreign net × rate',value:head.net + ' / ' + baht});
      }
      if (currency && netForeign === null) noted.push({row,reason:'missing amount in the foreign currency'});
      if (currency && head.net === null && netForeign !== null) noted.push({row,reason:'missing exchange rate: not converted to baht'});

      // the unit check: the order amount in the currency of its lines against the total of the lines
      const lineTotal = !unknownCurrency && lines.length && lines.every(l=>l[4] !== null) ? lines.reduce((n,l)=>n+l[4],0) : null;
      const gap = unitGap(currency ? netForeign : head.sub ?? head.net, lineTotal);
      if (gap) unit.compared++;
      if (gap === 'x100') { unit.hundredTimes++; noted.push({row,reason:'order amount is about 100 times its line total: check --header-unit'}); }
      if (gap === 'x001') { unit.hundredth++; noted.push({row,reason:'order amount is about a hundredth of its line total: check --header-unit'}); }

      const rec = {kind,source_ref:source, report_year:r.year,buyer,po,doc_date:docDate,source_date:raw,vendor,job,
        subtotal:head.sub,vat:head.vat,withheld:head.withheld,discount:head.discount,net:head.net,
        currency,fx_rate:currency ? rate : null,net_foreign:netForeign,
        vendor_from_file:text(r.vendorFromFile,'vendorFromFile'),vendor_document:text(r.vendorDocument,'vendorDocument'),lines};
      if (kind === 'import' && Object.hasOwn(r,'note')) rec.note = text(r.note,'note') || '';
      records.push(rec); keys.add(source);
      if (!po) warnings.push({row,reason:'missing PO number'});
      if (!docDate && (explicitDate || !raw)) warnings.push({row,reason:'missing date'});
      else if (!docDate) warnings.push({row,reason:'invalid calendar date retained verbatim',value:raw});
      if (!explicitDate && raw && /^\d\d\/\d\d\/\d{4}$/.test(raw) && Number(raw.slice(-4))!==r.year)
        warnings.push({row,reason:'date year differs from report year'});
      if (head.net === null) warnings.push({row,reason:'missing net'});
      warnings.push(...noted);
      const key = JSON.stringify([r.year,buyer]);
      if (!groups.has(key)) groups.set(key,{year:r.year,buyer,orders:0,lines:0,missingNet:0,values:[]});
      const g = groups.get(key);g.orders++;g.lines+=lines.length;
      if (head.net===null) g.missingNet++; else g.values.push(head.net);
      if (currency) {
        if (!money.has(currency)) money.set(currency,{currency,orders:0,missingForeign:0,missingRate:0,foreign:[],baht:[]});
        const m = money.get(currency); m.orders++;
        if (netForeign === null) m.missingForeign++; else m.foreign.push(netForeign);
        if (head.net === null) { if (netForeign !== null) m.missingRate++; } else m.baht.push(head.net);
      }
    } catch(e) { skipped.push({row,reason:e.message}); }
  }
  const totals = [...groups.values()].sort((a,b)=>a.year-b.year || a.buyer.localeCompare(b.buyer))
    .map(({values,...g})=>({...g,knownNet:values.length ? sumDecimal(values) : null}));
  // one sum per currency: amounts of two currencies are never added together
  const currencies = [...money.values()].sort((a,b)=>a.currency.localeCompare(b.currency))
    .map(({foreign,baht,...m})=>({...m,knownForeign:foreign.length ? sumDecimal(foreign) : null,knownNetBaht:baht.length ? sumDecimal(baht) : null}));
  const off = unit.hundredTimes + unit.hundredth;
  const unitCheck = {headerUnit, ...unit, verdict: off * 2 > unit.compared ? 'stop' : off ? 'warn' : 'ok'};
  return {records, report:{kind, read:input.length, imported:records.length, lines:records.reduce((n,r)=>n+r.lines.length,0),
    vendors:new Set(records.map(r=>r.vendor).filter(Boolean)).size, unitCheck, computedNet, skipped, warnings, totals, currencies}};
}

export function makeSQL({records,report}) {
  if (report.skipped.length) throw Error('Resolve skipped rows before producing SQL');
  if (report.unitCheck.verdict === 'stop')
    throw Error('Most order amounts are about 100 times off their line totals: the header unit "' + report.unitCheck.headerUnit + '" looks wrong');
  const sql = ['begin;', 'set local standard_conforming_strings = on;'];
  for (let i=0;i<records.length;) {
    // Older files omit note. Omit that column from their upsert as before.
    const hasNote = Object.hasOwn(records[i], 'note');
    const fields = hasNote ? [...baseFields, 'note'] : baseFields;
    const start = i++;
    while (i < records.length && i-start < 100 && Object.hasOwn(records[i], 'note') === hasNote) i++;
    const hex = Buffer.from(JSON.stringify(records.slice(start,i))).toString('hex');
    sql.push(`insert into public.erp_purchase_history as dest (${fields.join(',')},supplier_id)
select ${fields.map(f=>'r.'+f).join(',')},s.id
from jsonb_populate_recordset(null::public.erp_purchase_history, convert_from(decode('${hex}','hex'),'UTF8')::jsonb) r
left join (select name,min(id::text)::uuid id from public.erp_suppliers where deleted_at is null group by name having count(*)=1) s
on s.name=r.vendor
on conflict (kind,source_ref) do update set
${fields.filter(f=>!identity.includes(f)).map(f=>f+'=excluded.'+f).join(',')},supplier_id=excluded.supplier_id,imported_at=clock_timestamp()
where dest.edited_at is null and
row(${[...fields,'supplier_id'].map(f=>'dest.'+f).join(',')}) is distinct from
row(${[...fields,'supplier_id'].map(f=>'excluded.'+f).join(',')});`);
  }
  return sql.concat('commit;','').join('\n');
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url) {
  const usage = 'Usage: import-purchase-history.mjs input.json [out.sql] --header-unit=satang|baht [--kind=domestic|import] [--dry-run] [--report=file] [--expect=file]';
  const [file,...args] = process.argv.slice(2);
  if (!file || args.some(a=>a.startsWith('--') && !/^(?:--dry-run|--(?:report|expect)=.+|--kind=(?:domestic|import)|--header-unit=(?:satang|baht))$/.test(a)))
    throw Error(usage);
  const out = args.filter(a=>!a.startsWith('--')), value = k=>args.find(a=>a.startsWith('--'+k+'='))?.slice(k.length+3);
  if (out.length>1) throw Error('Specify one SQL output');
  if (!value('header-unit')) throw Error('--header-unit=satang|baht is required: say in which unit the order amounts of this file are (old report files: satang).\n' + usage);
  const reportPath=value('report'), expectPath=value('expect');
  const paths=[file,reportPath,expectPath,...out].filter(Boolean).map(p=>path.resolve(p).toLowerCase());
  if(new Set(paths).size!==paths.length) throw Error('Input, baseline and output paths must differ');
  const read = p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^﻿/,''));
  const data=prepare(read(file),{kind:value('kind') || 'domestic',headerUnit:value('header-unit')});
  const body=JSON.stringify(data.report,null,2)+'\n';
  if (reportPath) fs.writeFileSync(reportPath,body); else process.stdout.write(body);
  if (expectPath) assert.deepEqual(data.report,read(expectPath));
  if (data.report.skipped.length) throw Error('Some rows were skipped; review the reconciliation report');
  if (data.report.unitCheck.verdict === 'stop')
    throw Error('Most order amounts are about 100 times off their line totals (' + data.report.unitCheck.hundredTimes + ' too large, ' +
      data.report.unitCheck.hundredth + ' too small of ' + data.report.unitCheck.compared + ' compared): --header-unit=' + data.report.unitCheck.headerUnit + ' looks wrong. No SQL was written.');
  if (data.report.unitCheck.verdict === 'warn')
    process.stderr.write('Warning: ' + (data.report.unitCheck.hundredTimes + data.report.unitCheck.hundredth) + ' orders are about 100 times off their line totals; see the warnings of the report.\n');
  if (out.length && !args.includes('--dry-run')) fs.writeFileSync(out[0],makeSQL(data));
}
