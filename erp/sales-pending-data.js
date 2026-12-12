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
