// Offline conversion. Only decode CSV and JSON string literals; never run the dashboard.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepare, sumDecimal } from './import-purchase-history.mjs';

export const docHeaders = 'doc_id|ปี (โฟลเดอร์)|หมวดโฟลเดอร์|โฟลเดอร์ย่อย|ประเภทเอกสาร|ซื้อ/ขาย|ในประเทศ/ต่างประเทศ|เลขที่เอกสาร|วันที่เอกสาร|วันที่ (ตามเอกสาร)|เดือน|ปี ค.ศ.|เลขอ้างอิง|คู่ค้า|ประเทศคู่ค้า|เลขผู้เสียภาษีคู่ค้า|ผู้ติดต่อ|โครงการ/งาน|สกุลเงิน|ยอดก่อน VAT|ส่วนลด|VAT|หัก ณ ที่จ่าย|ยอดรวม|จำนวนรายการ|เงื่อนไขชำระ|เงื่อนไขส่งมอบ|สรุป|ตรวจสอบยอด|สถานะ|คีย์ตรวจซ้ำ|ชนิดไฟล์|ชื่อไฟล์|ชีต|ที่อยู่ไฟล์|วันที่บันทึก'.split('|');
export const itemHeaders = 'doc_id|ประเภทเอกสาร|เลขที่เอกสาร|วันที่เอกสาร|เดือน|คู่ค้า|ซื้อ/ขาย|ลำดับ|Part No.|รายการ|ยี่ห้อ|รุ่น|จำนวน|หน่วย|ราคาต่อหน่วย|ส่วนลด|จำนวนเงิน|สกุลเงิน'.split('|');
const baseRates = {
  USD:[34.25,35.30,33.94,32.31,31.05,31.29,31.98,35.06,34.80,35.29,32.86,32.45],
  EUR:[38,39.1,38.3,38.2,34.8,35.7,37.8,36.9,37.6,38.2,37.12,37.6],
  GBP:[52.3,47.8,43.7,43.1,39.6,40.1,44,43.2,43.3,45.1,43.32,43.6],
};
// Thousandths of a USD. Scale as integers to retain all exchange-rate decimals.
const usdFactors = {NOK:105,AUD:700,CAD:750,SGD:740,CNY:148,INR:13};
const buyers = ['SEI','PC','SWE','BDS','PCM','SH','MK pro','KAISER'];
const unspecified = 'ไม่ระบุ';
const idOf = r => r.doc_id.toLowerCase();
const validId = id => /^[0-9a-f]{8}$/.test(id);

export function annualRate(currency, year) {
  const index = Math.min(2026, Math.max(2015,year)) - 2015;
  if (Object.hasOwn(baseRates,currency)) return baseRates[currency][index];
  if (!Object.hasOwn(usdFactors,currency)) throw Error('unsupported currency');
  return Math.round(baseRates.USD[index]*100) * usdFactors[currency] / 100000;
}

// CSV records may span physical lines. A quote is valid only around a whole field.
function readTable(input, expected) {
  const src = input.replace(/^\uFEFF/,'');
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|[\r\n]|$)/y;
  let cells = [], headers, pos = 0;
  const rows = [];
  while (pos < src.length) {
    field.lastIndex = pos;
    const m = field.exec(src);
    if (!m) throw Error('invalid CSV quoting');
    pos = field.lastIndex;
    cells.push(m[1] === undefined ? m[2] : m[1].replaceAll('""','"'));
    if (m[3] === ',') {
      if (pos < src.length) continue;
      cells.push('');
    }
    if (!headers) {
      if (cells.length !== expected.length || !expected.every(k=>cells.includes(k))) throw Error('invalid CSV headers');
      headers = cells;
    } else {
      if (cells.length !== headers.length || cells.some(v=>v.includes('\0'))) throw Error('invalid CSV row');
      rows.push(Object.fromEntries(headers.map((k,i)=>[k,cells[i]])));
    }
    cells = [];
  }
  if (!headers) throw Error('missing CSV headers');
  return rows;
}

export function embeddedCsv(html) {
  const starts = [...html.matchAll(/\bconst\s+RAW\s*=\s*\{/g)];
  if (starts.length !== 1) throw Error('expected one RAW data block');
  let pos = starts[0].index + starts[0][0].length;
  const entry = /\s*(docs|items)\s*:\s*parseCSV\s*\(\s*("(?:[^"\\\x00-\x1f]|\\.)*")\s*\)\s*/y;
  const data = {};
  for (let i=0;i<2;i++) {
    entry.lastIndex = pos;
    const m = entry.exec(html);
    if (!m || Object.hasOwn(data,m[1])) throw Error('invalid RAW CSV literal');
    try { data[m[1]] = JSON.parse(m[2]); } catch { throw Error('invalid RAW JSON string'); }
    pos = entry.lastIndex;
    if (i === 0 && html[pos++] !== ',') throw Error('invalid RAW separator');
  }
  if (!/^\s*,?\s*}/.test(html.slice(pos))) throw Error('invalid RAW terminator');
  return data;
}

function numeric(value) {
  const s = value.trim();
  if (!s) return null;
  const n = Number(s);
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) ||
      !Number.isFinite(n) || Math.abs(n)>Number.MAX_SAFE_INTEGER) throw Error('invalid number');
  return n;
}

// A sequence that is a label instead of a number ("A1", "Option-2") keeps the order of the file, after the numbered lines.
function sequence(value) { try { return numeric(value); } catch { return null; } }

function buyerOf(folder, map) {
  const normalized = folder.trim().replaceAll('/','\\');
  if (Object.hasOwn(map,normalized)) return map[normalized];
  const m = /^ใบสั่งซื้อต่างประเทศ\\([^\\]+)$/.exec(normalized);
  const code = m?.[1].replace(/^\s*\d+\.\s*/,'').trim();
  if (code && Object.hasOwn(map,code)) return map[code];
  return buyers.includes(code) ? code : unspecified;
}

function orderFrom(doc, items, options) {
  const year = numeric(doc['ปี (โฟลเดอร์)']);
  const date = doc['วันที่เอกสาร'].trim() || null;
  if (!Number.isInteger(year) || year<2400 || year>2799 || !doc['คู่ค้า'].trim()) throw Error('missing document fields');
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10)!==date)) throw Error('invalid document date');
  const code = doc['สกุลเงิน'].trim().toUpperCase();
  const currency = code && code !== 'THB' ? code : null;
  const rate = currency ? annualRate(currency, date ? Number(date.slice(0,4)) : year-543) : null;
  const note = [];
  function add(label,v) { if (v !== '' && v != null) note.push(label+' '+v); }
  if (!code) note.push('ต้นฉบับไม่ระบุสกุลเงิน');
  if (rate && options.rates) note.push('อัตราแลกเปลี่ยนโดยประมาณ (เฉลี่ยรายปี)');
  for (const k of ['ประเทศคู่ค้า','ผู้ติดต่อ','เงื่อนไขชำระ','เงื่อนไขส่งมอบ','สรุป']) add(k,doc[k]);
  if (doc['ตรวจสอบยอด'] !== 'OK') add('ตรวจสอบยอด',doc['ตรวจสอบยอด']);
  add('ชื่อไฟล์ต้นฉบับ',doc['ชื่อไฟล์'].split(/[\\/]/).at(-1));
  const header = {};
  for (const [field,k] of Object.entries({sub:'ยอดก่อน VAT',vat:'VAT',discount:'ส่วนลด',withheld:'หัก ณ ที่จ่าย',net:'ยอดรวม'})) {
    const value = numeric(doc[k]);
    header[field] = code === 'THB' ? value : null;
    if (field === 'net') header.netForeign = currency ? value : null;
    if (code !== 'THB' && !(currency && field === 'net')) add(k, value === null ? null : doc[k]+(currency?' '+currency:''));
  }
  const lines = items.map(r=>({r,seq:sequence(r['ลำดับ'])})).sort((a,b)=>(a.seq??Infinity)-(b.seq??Infinity)).map(({r},i)=>{
    const name = [r['รายการ'], ...['Part No.','ยี่ห้อ','รุ่น'].filter(k=>r[k]).map(k=>k+' '+r[k])].filter(Boolean).join(' · ');
    const lineCode = r['สกุลเงิน'].trim().toUpperCase();
    if (lineCode && code && lineCode!==code) throw Error('conflicting line currency');
    if (!code && lineCode) add('สกุลเงินรายการ '+(i+1),lineCode);
    if (r['ส่วนลด']) add('ส่วนลดรายการ '+(i+1),r['ส่วนลด']);
    return [name,numeric(r['จำนวน']),r['หน่วย'],numeric(r['ราคาต่อหน่วย']),numeric(r['จำนวนเงิน'])];
  });
  return {year,buyer:buyerOf(doc['โฟลเดอร์ย่อย'],options.buyerMap),po:doc['เลขที่เอกสาร'],vendor:doc['คู่ค้า'],job:doc['โครงการ/งาน'],
    docDate:date,date:doc['วันที่ (ตามเอกสาร)'],source_ref:'import-dash-v1:'+idOf(doc),...header,currency,
    rate:options.rates ? rate : null,unknownCurrency:!code,vendorDocument:doc['เลขอ้างอิง'],note:note.join('\n'),lines};
}

export function convert(csv,{buyerMap={},rates=true}={}) {
  if (!buyerMap || Array.isArray(buyerMap) || typeof buyerMap!=='object' ||
      Object.values(buyerMap).some(v=>typeof v!=='string' || !v.trim() || v.includes('\0'))) throw Error('invalid buyer map');
  const docs = readTable(csv.docs,docHeaders), items = readTable(csv.items,itemHeaders);
  const report = {listed:docs.length,planned:0,skipped:{duplicate:0,sale:0},invalid:0,missingDate:0,missingCurrency:0,
    missingTotal:0,listedLines:items.length,lines:0,skippedLines:0,currencies:[],yearBuyer:[]};
  const orders = [], byId = new Map(), eligible = new Set(), sums = new Map();
  for (const doc of docs) {
    const id = idOf(doc);
    if (!validId(id) || byId.has(id)) {report.invalid++; continue;}
    byId.set(id,[]);
    if (['ซ้ำ','ซ้ำ (มี PDF แล้ว)'].includes(doc['สถานะ'])) report.skipped.duplicate++;
    else if (doc['สถานะ'] !== 'ใช้งาน') report.invalid++;
    else if (doc['ซื้อ/ขาย'] === 'ขาย') report.skipped.sale++;
    else if (doc['ซื้อ/ขาย'] === 'ซื้อ') eligible.add(doc);
    else report.invalid++;
  }
  for (const r of items) {
    const group = byId.get(idOf(r));
    if (!group) report.invalid++;
    else group.push(r);
  }
  for (const doc of eligible) {
    try {
      const order = orderFrom(doc,byId.get(idOf(doc)),{rates,buyerMap});
      orders.push(order);
      if (!order.docDate) report.missingDate++;
      if (order.unknownCurrency) report.missingCurrency++;
      if (!doc['ยอดรวม'].trim()) report.missingTotal++;
      const code = doc['สกุลเงิน'].trim().toUpperCase() || unspecified;
      if (!sums.has(code)) sums.set(code,{orders:0,values:[]});
      const group = sums.get(code);
      group.orders++;
      if (order.netForeign!==null) group.values.push(order.netForeign);
    } catch { report.invalid++; }
  }
  const converted = prepare(orders,{kind:'import',headerUnit:'baht'}).report;
  report.invalid += converted.skipped.length;
  report.planned = converted.imported;
  report.lines = converted.lines;
  const selected = new Set([...eligible].map(idOf));
  report.skippedLines = items.filter(r=>byId.has(idOf(r)) && !selected.has(idOf(r))).length;
  report.yearBuyer = converted.totals.map(({year,buyer,orders})=>({year,buyer,orders}));
  report.currencies = [...sums].sort(([a],[b])=>a.localeCompare(b)).map(([currency,{orders,values}])=>({
    currency,orders,netForeign:values.length ? sumDecimal(values) : null
  }));
  return {orders,report};
}

function main([src,...args]) {
  const out = args.filter(s=>!s.startsWith('--'));
  if (!src || out.length>1 || (!out.length && !args.includes('--dry-run')) ||
      args.some(s=>s.startsWith('--') && !/^(?:--dry-run|--no-rates|--buyer-map=.+)$/.test(s)))
    throw Error('usage: po-dashboard-to-history.mjs dashboard.html|csv-folder [orders.json] [--dry-run] [--no-rates] [--buyer-map=file.json]');
  const read = file=>fs.readFileSync(file,'utf8');
  const csv = fs.statSync(src).isDirectory() ? {docs:read(path.join(src,'docs.csv')),items:read(path.join(src,'items.csv'))} : embeddedCsv(read(src));
  const map = args.find(s=>s.startsWith('--buyer-map='));
  let buyerMap = {};
  if (map) {
    try { buyerMap = JSON.parse(read(map.slice(12)).replace(/^\uFEFF/,'')); } catch { throw Error('cannot read buyer map JSON'); }
  }
  const {orders,report} = convert(csv,{buyerMap,rates:!args.includes('--no-rates')});
  console.log(JSON.stringify(report,null,2));
  if (report.invalid) throw Error('invalid input rows; no output written');
  if (!args.includes('--dry-run')) fs.writeFileSync(out[0],JSON.stringify(orders,null,2)+'\n',{flag:'wx'});
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { main(process.argv.slice(2)); } catch (err) {
    console.error(err.code ? 'File operation failed: '+err.code : err.message);
    process.exitCode = 1;
  }
}
