import { amount, dateKey, poBaht } from './report-values.js';

export const purchaseWaiting = ['issued', 'sent', 'ordered', 'partial'];
export const ageLabels = ['ไม่เกิน 7 วัน', '8–30 วัน', '31–60 วัน', 'เกิน 60 วัน', 'ไม่ระบุวันที่'];
export const currencyOf = row => row.currency?.trim().toUpperCase() || 'THB';
export const supplierName = row => row.form_data?.vendorName || row.supplier?.name || 'ไม่ระบุผู้ขาย';
const supplierKey = row => row.supplier_id || supplierName(row);
const monthKey = row => dateKey(row.doc_date)?.slice(5, 7) || 'unknown';

function ageBucket(row, today) {
  const age = (Date.parse(today) - Date.parse(dateKey(row.doc_date))) / 86400000;
  if (!Number.isFinite(age)) return '4';
  return age <= 7 ? '0' : age <= 30 ? '1' : age <= 60 ? '2' : '3';
}
const missingRate = row => currencyOf(row) !== 'THB' && !(amount(row.exchange_rate) > 0);

// The dashboard and its destination lists share each drill-down predicate.
export function matchesPurchaseScope(row, scope, today) {
  return (!scope.company || String(row.company_id) === scope.company)
    && (!scope.status || row.status === scope.status)
    && (!scope.waiting || purchaseWaiting.includes(row.status))
    && (!scope.currency || currencyOf(row) === scope.currency)
    && (!scope.supplier || supplierKey(row) === scope.supplier)
    && (!scope.month || monthKey(row) === scope.month)
    && (!scope.age || ageBucket(row, today) === scope.age)
    && (!scope.basis || (scope.basis === 'known' ? poBaht(row) !== null
      : scope.basis === 'rate' ? missingRate(row) : amount(row.total) === null));
}

const scopeKeys = ['company','status','waiting','currency','supplier','month','age','basis'];
export function purchaseHref(page, year, scope = {}) {
  const parts = scopeKeys.filter(key => scope[key]).flatMap(key => [key, encodeURIComponent(scope[key])]);
  return '#/quotation-purchase/' + [page, ...(parts.length ? ['scope', ...parts] : []), 'year', year].join('/');
}
export function purchaseScope(params) {
  const scope = {};
  if (params[0] === 'scope') for (let i = 1; i + 1 < params.length; i += 2) {
    if (scopeKeys.includes(params[i])) scope[params[i]] = params[i + 1];
  }
  return scope;
}
const cents = value => Math.round(value * 100);
function add(map, key, value) {
  map.set(key, (map.get(key) || 0) + value);
}

export function purchaseSummary(rows, today) {
  const currencies = new Map(), monthly = new Map(), suppliers = new Map(), names = new Map();
  const statuses = new Map(), ages = Array(ageLabels.length).fill(0);
  let baht = 0, valued = 0, waitBaht = 0, waitValued = 0, waiting = 0, noRate = 0, noTotal = 0;
  for (const row of rows) {
    const currency = currencyOf(row), value = amount(row.total), converted = poBaht(row);
    const isWaiting = purchaseWaiting.includes(row.status);
    const original = currencies.get(currency) || { sum: 0, count: 0, valued: 0 };
    original.count++;
    if (value !== null) { original.sum += cents(value); original.valued++; }
    currencies.set(currency, original);
    if (missingRate(row)) noRate++;
    if (value === null) noTotal++;
    add(statuses, row.status, 1);
    if (isWaiting) { waiting++; ages[ageBucket(row, today)]++; }
    if (converted === null) continue;
    valued++;
    const satang = cents(converted);
    baht += satang;
    if (isWaiting) { waitValued++; waitBaht += satang; }
    const month = monthKey(row), key = supplierKey(row);
    if (!monthly.has(month)) monthly.set(month, { sum: 0, companies: new Map() });
    monthly.get(month).sum += satang;
    add(monthly.get(month).companies, String(row.company_id), satang);
    add(suppliers, key, satang);
    if (!names.has(key)) names.set(key, supplierName(row));
  }
  return { count: rows.length, baht, valued, waiting, waitBaht, waitValued, noRate, noTotal, ages, statuses,
    currencies: [...currencies].sort(([a], [b]) => a.localeCompare(b)),
    monthly: [...monthly].sort(([a], [b]) => a.localeCompare(b)),
    suppliers: [...suppliers].sort((a,b) => b[1]-a[1] || names.get(a[0]).localeCompare(names.get(b[0]), 'th'))
      .slice(0,5).map(([key,sum]) => ({key, name:names.get(key), sum})),
  };
}
