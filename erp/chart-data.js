// Read-only sources for the ERP chart blocks. Each mount has its own query cache.
import { agingIndex } from './exec-data.js';
import { sb, fmt } from './core.js';
import {filterYear,documentPages} from './document-year.js';
import { chartCard } from './charts.js';

const months = 'ม.ค. ก.พ. มี.ค. เม.ย. พ.ค. มิ.ย. ก.ค. ส.ค. ก.ย. ต.ค. พ.ย. ธ.ค.'.split(' ');
const longMonths =
  'มกราคม กุมภาพันธ์ มีนาคม เมษายน พฤษภาคม มิถุนายน กรกฎาคม สิงหาคม กันยายน ตุลาคม พฤศจิกายน ธันวาคม'.split(
    ' ',
  );
const digits = (value) =>
  String(value || '')
    .trim()
    .replace(/[๐-๙]/g, (c) => String('๐๑๒๓๔๕๖๗๘๙'.indexOf(c)));
export function dateKey(value) {
  const raw = digits(value).replace(/พ\.ศ\.\s*/g, '');
  let year, month, day;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  const thai = /^(\d{1,2})(?:\/|\s+)([^\s/]+)(?:\/|\s+)(\d{4})$/.exec(raw);
  if (iso) [, year, month, day] = iso;
  else if (thai) {
    [, day, month, year] = thai;
    if (!/^\d+$/.test(month))
      month =
        longMonths.indexOf(month) + 1 ||
        months.findIndex((m) => m.replaceAll('.', '') === month.replaceAll('.', '')) + 1;
  } else return null;
  year = Number(year);
  month = Number(month);
  day = Number(day);
  if (year >= 2400) year -= 543;
  const d = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 &&
    year <= 2200 &&
    d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day
    ? d.toISOString().slice(0, 10)
    : null;
}
export const documentDate = (row) => dateKey(row.date_label) || dateKey(row.doc_date);
export const amount = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const round = (n) => Math.round(n * 100) / 100;
export const fiscalYear = (iso) => Number(iso.slice(0, 4)) + (Number(iso.slice(5, 7)) >= 10 ? 1 : 0) + 543;
export function costYear(row) {
  const yr = digits(row.fiscal_year);
  if (/^\d{4}$/.test(yr)) return String(+yr >= 2400 ? +yr : +yr + 543);
  if (yr) return String(row.fiscal_year).trim(); // Preserve named funding periods from the history register.
  const date = dateKey(row.cost_date);
  return date ? String(fiscalYear(date)) : 'ไม่ระบุ';
}
export function monthsThrough(today) {
  const [y, m] = today.split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(y, m - 12 + i, 1)).toISOString().slice(0, 7));
}
const monthLabel = (key) =>
  months[Number(key.slice(5)) - 1] + ' ' + String(Number(key.slice(0, 4)) + 543).slice(-2);
export function poBaht(row) {
  const total = amount(row.total),
    rate = amount(row.exchange_rate);
  if (total === null) return null;
  if ((row.currency || 'THB').toUpperCase() === 'THB') return round(total);
  if (rate === null || rate <= 0) return null;
  // Stored totals have two decimal places and FX rates six. Round once like PostgreSQL numeric.
  const product = BigInt(Math.round(Math.abs(total) * 100)) * BigInt(Math.round(rate * 1e6));
  return (Math.sign(total) * Number((product + 500000n) / 1000000n)) / 100;
}
export const dayAge = (today, date) => Math.floor((Date.parse(today) - Date.parse(date)) / 86400000);
export function context(ctx = {}) {
  const db = ctx.sb || sb,
    cache = new Map(),
    today = ctx.today || fmt.today();
  // Ordered keyset pages keep a report complete when a table grows past PostgREST's row cap.
  async function read(table, fields, narrow, key) {
    const rows = [];
    let last;
    for (;;) {
      let q = db.from(table).select([key, fields].filter(Boolean).join(',')).order(key).limit(500);
      if (narrow) q = narrow(q);
      if (last != null) q = q.gt(key, last);
      const { data, error } = await q;
      if (error || !Array.isArray(data)) throw error || Error('invalid chart source');
      rows.push(...data);
      if (data.length < 500) return rows;
      last = data.at(-1)[key];
    }
  }
  return {
    today, year:ctx.year?.value, db,
    months: monthsThrough(/^\d{4}$/.test(ctx.year?.value||'')?ctx.year.value+'-12-31':today),
    rows(table, fields, narrow, key = 'id') {
      if (!cache.has(table)) cache.set(table, read(table, fields, narrow, key));
      return cache.get(table);
    },
  };
}
export const companies = (env) => env.rows('erp_company', 'code');
export const quotes = (env, fields = '') =>
  env.rows(
    'erp_quotations',
    'doc_date,date_label,company_id,status,total' + (fields ? ',' + fields : ''),
    (q) => filterYear(q.is('deleted_at', null),env.year),
  );
// "Quoted value" means the same on every page: documents not in the trash, without drafts and cancelled ones.
// Counts that include drafts are shown separately and labelled.
export const quoted = (row) => row.status !== 'draft' && row.status !== 'cancelled';
export const orders = (env, fields = '') =>
  env.rows('erp_purchase_orders', fields, (q) => filterYear(q.is('deleted_at', null),env.year));
// Requests without a dated quotation appear under “ไม่ระบุปี”. A request can have documents in multiple years.
export async function requestsForYear(requests,selectedQuotes,year,db) {
  if(!year || year==='all')return requests;
  const selected=new Set(selectedQuotes.map(q=>q.request_id).filter(Boolean));
  if(year!=='unknown')return requests.filter(r=>selected.has(r.id));
  const linked=await documentPages(()=>db.from('erp_quotations').select('request_id').is('deleted_at',null)
    .not('request_id','is',null).not('printed_year','is',null).order('id'));
  const dated=new Set(linked.map(q=>q.request_id));
  return requests.filter(r=>selected.has(r.id)||!dated.has(r.id));
}
export function invoices(env, part = 'aging') {
  if (part === 'invoiced')
    return env.rows('erp_invoices', 'doc_date,total', (q) =>
      q.in('status', ['issued', 'partial', 'paid']).gte('doc_date', env.months[0] + '-01'),
    );
  return env.rows('erp_invoices', 'doc_date,due_date,total,paid_amount,status', (q) =>
    q.in('status', part === 'aging' ? ['issued', 'partial'] : ['issued', 'partial', 'paid']),
  );
}
export const one = (type, unit, name, labels, values) => ({ type, labels, unit, series: [{ name, values }] });
export const quoteNames = {
  draft: 'ฉบับร่าง',
  ready: 'เสร็จเรียบร้อย',
  sent: 'ส่งแล้ว',
  sent_line: 'ส่งลูกค้าแล้ว · จบงาน',
  won: 'ได้รับงาน',
  lost: 'ไม่ได้งาน',
  cancelled: 'ยกเลิก',
};
export const poNames = {
  draft: 'ฉบับร่าง',
  issued: 'ออกแล้ว · รอส่งผู้ขาย',
  sent: 'ส่งผู้ขายแล้ว · รอของ',
  ordered: 'สั่งซื้อแล้ว · รอของ',
  partial: 'รับของบางส่วน',
  received: 'รับของครบแล้ว',
  cancelled: 'ยกเลิก',
};
// One colour per status: grey draft, blues from pale to deep while the document moves on,
// and the meaning colours of the status badges at the end (green done, amber lost, red cancelled).
export const quoteColors = {
  draft: '--dim',
  ready: '--chart-4',
  sent: '--chart-2',
  sent_line: '--chart-3',
  won: '--success',
  lost: '--warning',
  cancelled: '--danger',
};
export const poColors = {
  draft: '--dim',
  issued: '--chart-4',
  sent: '--chart-2',
  ordered: '--chart-3',
  partial: '--chart-1',
  received: '--success',
  cancelled: '--danger',
};
export function statusChart(rows, names, colors, split) {
  if (!rows.length) return null;
  const keys = [...new Set([...Object.keys(names), ...rows.map((r) => r.status)])];
  if (split) {
    const groups = Object.entries(split.groups);
    return {
      type: 'stacked', unit: 'ใบ', labels: groups.map(([,label]) => label),
      colors: keys.map(key => colors[key] || ''),
      series: keys.map(key => ({
        name: names[key] || key || 'ไม่ระบุ',
        values: groups.map(([group]) => rows.filter(row => row.status === key && row[split.field] === group).length),
      })),
    };
  }
  const spec = one(
    'donut',
    'ใบ',
    'จำนวนเอกสาร',
    keys.map((k) => names[k] || k || 'ไม่ระบุ'),
    keys.map((k) => rows.filter((r) => r.status === k).length),
  );
  if (colors) spec.colors = keys.map((k) => colors[k] || '');
  return spec;
}
export function monthly(rows, env, issuers, getValue, unit, type = 'stacked') {
  const indices = new Map(env.months.map((m, i) => [m, i]));
  const codes = new Map(issuers.map((c) => [c.id, c.code]));
  const groups = new Map(issuers.map((c) => [c.code, Array(12).fill(0)]));
  let valid = 0;
  for (const r of rows) {
    const key=documentDate(r)?.slice(0,7);
    const i = env.year==='all' && key ? Number(key.slice(5))-1 : indices.get(key),
      value = getValue(r);
    if (i == null || value == null) continue;
    const code = codes.get(r.company_id) || 'ไม่ระบุ';
    if (!groups.has(code)) groups.set(code, Array(12).fill(0));
    groups.get(code)[i] += Math.round(value * 100);
    valid++;
  }
  return valid
    ? {
        type,
        unit,
        labels: env.year==='all'?months:env.months.map(monthLabel),
        series: [...groups].map(([name, vs]) => ({ name, values: vs.map((v) => v / 100) })),
      }
    : null;
}
export const monthNames = (env) => env.months.map(monthLabel);
export function byName(rows, label, value) {
  const sums = new Map();
  for (const row of rows) {
    const v = value(row);
    if (v == null) continue;
    const k = label(row) || 'ไม่ระบุ';
    sums.set(k, (sums.get(k) || 0) + Math.round(v * 100));
  }
  return [...sums]
    .map(([k, n]) => [k, n / 100])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'th'));
}
export function ranked(pairs, unit = 'บาท', name = 'มูลค่า', type = 'horizontal') {
  return one(
    type,
    unit,
    name,
    pairs.map((p) => String(p[0])),
    pairs.map((p) => p[1]),
  );
}
export function aging(rows, today) {
  const labels = ['ยังไม่ถึงกำหนด', '1–30 วัน', '31–60 วัน', '61–90 วัน', 'เกิน 90 วัน', 'ไม่กำหนดวันครบ'];
  const totals = Array(labels.length).fill(0);
  let n = 0;
  for (const row of rows) {
    const age = row.due_date ? dayAge(today, row.due_date) : null;
    const balance = Math.round((row.total - row.paid_amount) * 100);
    if (!['issued', 'partial'].includes(row.status) || balance <= 0) continue;
    const idx = agingIndex(age);
    totals[idx] += balance;
    n++;
  }
  return n
    ? one(
        'horizontal',
        'บาท',
        'ยอดค้างชำระ',
        labels,
        totals.map((v) => v / 100),
      )
    : null;
}
// The card is added before the query starts. Each failed source affects only its own cards.
export async function mount(host, cards) {
  const grid = document.createElement('div');
  grid.className = 'erp-chart-grid';
  host.append(grid);
  await Promise.all(
    cards.map(async ([title, caption, load]) => {
      const draw = chartCard(grid, title, caption);
      try {
        draw(await load());
      } catch {
        draw(null);
      }
    }),
  );
  return () => grid.remove();
}
