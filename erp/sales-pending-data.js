import { incomeCents, decimalBaht } from './income-register-data.js';
import { registerTotals } from './sales-history-data.js';

const key = value => String(value ?? '').trim().toUpperCase();
function jobAmount(job, amount) {
  if (!key(job) || amount == null || amount === '') return null;
  const [integer, fraction = ''] = String(amount).split('.');
  return JSON.stringify([key(job), integer, fraction.replace(/0+$/, '')]);
}

export function duplicateCheck(history) {
  const numbers = new Set(), jobs = new Set();
  for (const row of history) {
    if (key(row.invoice_no)) numbers.add(key(row.invoice_no));
    const pair = jobAmount(row.job_no, row.amount_total);
    if (pair) jobs.add(pair);
  }
  return row => numbers.has(key(row.invoice_no)) || jobs.has(jobAmount(row.job_no, row.total));
}

export function invoiceTotal(rows) {
  return registerTotals(rows.map(row => ({amount_total: row.total})), false).totals.amount_total ?? '0';
}

const jobKey = value => key(value).replace(/\s+/gu,'');
export function relatedSales(history) {
  const jobs = new Map(), numbers = new Map();
  function add(map, id, row) {
    if (!id) return;
    if (!map.has(id)) map.set(id,[]);
    map.get(id).push(row);
  }
  for (const row of history) {
    add(jobs,jobKey(row.job_no),row);
    add(numbers,key(row.invoice_no),row);
  }
  return source => {
    const found = new Set(numbers.get(key(source.invoice_no)));
    for (const row of jobs.get(jobKey(source.job_no)) || []) {
      if (row.amount_total == null || source.total == null) continue;
      if (Math.abs(Number(row.amount_total)-Number(source.total)) <= 1) found.add(row);
    }
    return [...found];
  };
}
export function splitIncludedVat(total) {
  const cents = incomeCents(total);
  const before = (cents * 100n + 53n) / 107n;
  return {amount_before_vat:decimalBaht(before),vat:decimalBaht(cents-before)};
}
