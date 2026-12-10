import { makePeriod, monthKeys, monthSeries, satang } from './exec-data.js';
import { amount, dateKey, digits } from './report-values.js';

const baht = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 0 });
const million = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export function topicMoney(value) {
  if (value == null) return 'ไม่ระบุยอด';
  return Math.abs(value) >= 1e6 ? million.format(value / 1e6) + ' ล้านบาท' : baht.format(value) + ' บาท';
}

export function salesTopic(rows, period, today) {
  const months = monthKeys(period, today);
  const offered = rows.filter(r => r.status !== 'draft' && r.status !== 'cancelled' && r.d < period.to);
  const series = monthSeries(offered, months.keys);
  const priced = monthSeries(offered.filter(r => r.v != null), months.keys).counts;
  const values = series.values.map((v,i) => series.counts[i] && !priced[i] ? null : v);
  const outcomes = { won: 0, waiting: 0, lost: 0, cancelled: 0 };
  const customers = new Map();
  for (const r of rows) {
    if (!r.d || r.d < period.from || r.d >= period.to || r.status === 'draft') continue;
    outcomes[Object.hasOwn(outcomes, r.status) ? r.status : 'waiting']++;
    if (r.status === 'cancelled' || r.v == null) continue;
    const key = r.customer_id || r.name;
    const entry = customers.get(key) || { name: r.name, cents: 0 };
    entry.cents += satang(r.v);
    customers.set(key, entry);
  }
  return { months, counts:series.counts, values, priced, outcomes, customers: [...customers.values()].sort((a,b) => b.cents - a.cents).slice(0,5) };
}

export function waitingStages(rows, today) {
  const stages = [
    { label: 'ออกใบแล้ว รอส่งผู้ขาย', statuses: ['issued'] },
    { label: 'ส่งผู้ขายแล้ว รอของ', statuses: ['sent','ordered'] },
    { label: 'รับของแล้วบางส่วน', statuses: ['partial'] },
  ];
  return stages.map(({ label, statuses }) => {
    const stage = { label, domestic: 0, import: 0, unknown: 0, late: 0, total: 0 };
    for (const row of rows) {
      if (!statuses.includes(row.status)) continue;
      stage.total++;
      stage[['domestic','import'].includes(row.type) ? row.type : 'unknown']++;
      if (row.due && row.due < today) stage.late++;
    }
    return stage;
  });
}

export function costTopic(rows) {
  const totals = new Map(), margins = [];
  for (const r of rows) {
    const year = totals.get(r.year) || { year:r.year, sales:null, total_cost:null, net:null };
    for (const key of ['sales','total_cost','net']) {
      if (amount(r[key]) != null) year[key] = (year[key] ?? 0) + satang(r[key]);
    }
    totals.set(r.year, year);
    if (amount(r.sales) > 0 && amount(r.net) != null)
      margins.push({ name:r.job_name || 'ไม่ระบุชื่องาน', margin:100 * Number(r.net) / Number(r.sales) });
  }
  margins.sort((a,b) => b.margin - a.margin || a.name.localeCompare(b.name,'th'));
  const years = [...totals.values()].sort((a,b) => (Number(b.year) || 0) - (Number(a.year) || 0) || a.year.localeCompare(b.year,'th'));
  return { years, margins: margins.length <= 6 ? margins : [...margins.slice(0,3), ...margins.slice(-3)] };
}

export function homePeriod(kind,today,pickedYear) {
  const period=makePeriod(kind,today,pickedYear);
  if(kind==='month')return period;
  const year=period.year, label='ปี '+(year+543);
  return {...period, label, short:label, from:year+'-01-01', to:(year+1)+'-01-01',
    prevFrom:(year-1)+'-01-01', prevTo:year+'-01-01', prevPhrase:'ปี '+(year+542)};
}

export function reportYears(rows,currentYear) {
  let first = currentYear - 1;
  for (const row of rows) {
    const date = dateKey(row.doc_date || row.paid_date || row.cost_date);
    const fiscal = digits(row.fiscal_year) || digits(row.fiscal_year_label).match(/^\d+/)?.[0];
    for (const raw of [String(row.printed_year || ''), date?.slice(0, 4), fiscal]) {
      if (!/^(?:\d{2}|\d{4})$/.test(raw)) continue;
      const n = Number(raw);
      const year = raw.length === 2 ? 2500 + n - 543 : n >= 2400 ? n - 543 : n;
      if (year >= 1900 && year < first) first = year;
    }
  }
  return Array.from({length: currentYear - first + 1}, (_, i) => currentYear - i);
}
