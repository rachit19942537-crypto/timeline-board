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
function difference(a,b) {
  if (a == null || b == null) return null;
  const negative = String(b).startsWith('-') ? String(b).slice(1) : '-'+b;
  return invoiceTotal([{total:a},{total:negative}]);
}
function near(a,b) {
  const delta=difference(a,b);
  return delta!==null && /^-?(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(delta);
}
function companyYear(company,year) {
  return key(company) && year ? JSON.stringify([key(company),String(year)]) : null;
}

export function relatedSales(history) {
  const jobs=new Map(), invoices=new Map(), years=new Map();
  function add(map,id,row) {
    if (!id) return;
    if (!map.has(id)) map.set(id,[]);
    map.get(id).push(row);
  }
  for (const row of history) {
    add(jobs,jobKey(row.job_no),row);
    add(invoices,key(row.invoice_no),row);
    add(years,companyYear(row.company_code,row.bill_year_be),row);
  }
  return source => {
    const job=jobKey(source.job_no);
    const jobRows=jobs.get(job) || [];
    const byInvoice=invoices.get(key(source.invoice_no)) || [];
    const fallback=!job && source.source==='project'
      ? (years.get(companyYear(source.company_code,source.bill_year_be)) || []).filter(r=>near(r.amount_total,source.total))
      : [];
    const rows=[...new Set([...jobRows,...byInvoice,...fallback])];
    const group=jobRows.length ? jobRows : rows;
    const complete=group.length>0 && group.every(r=>r.amount_total!=null);
    const sum=registerTotals(group,false).totals.amount_total;
    let level='none', reason='';
    if (byInvoice.length) { level='likely'; reason='เลขใบแจ้งหนี้ตรงกัน'; }
    else if (jobRows.some(r=>near(r.amount_total,source.total))) { level='likely'; reason='ยอดของบิลตรงกับต้นทาง'; }
    else if (jobRows.length && complete && near(sum,source.total)) { level='likely'; reason='ยอดรวมทุกงวดตรงกับต้นทาง'; }
    else if (jobRows.length) { level='possible'; reason='เลขงานนี้มีในยอดขายแล้ว'; }
    else if (fallback.length) { level='possible'; reason='ยอดและปีตรงกับรายการเดิม'; }
    return {level,reason,rows,sum,jobGroup:jobRows.length>0,complete,difference:complete?difference(sum,source.total):null};
  };
}
export function splitIncludedVat(total) {
  const cents = incomeCents(total);
  const before = (cents * 100n + 53n) / 107n;
  return {amount_before_vat:decimalBaht(before),vat:decimalBaht(cents-before)};
}
