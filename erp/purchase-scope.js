// The scope a link can put on a purchase-order list (ใบสั่งซื้อในประเทศ / ต่างประเทศ / ทั้งหมด): the home page and its
// work flow open a list already narrowed to a status, a company, a month… The list applies the same rule to its rows.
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

// A link and its destination list share each drill-down predicate.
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

// Normalize type-bearing bookmarks before the shell resolves the highlighted entry.
export function purchaseBookmark(parts) {
  const [module, page, ...tail] = parts;
  if (module !== 'quotation-purchase') return parts;
  if (page === 'create' && ['domestic','import'].includes(tail[0]))
    return [module, tail[0] === 'import' ? 'import-create' : 'create', ...tail.slice(1)];
  if (page === 'history-overview' && tail[2] === 'import') return [module,'import-history-overview',...tail];
  if (page === 'history' && tail.includes('find') && new URLSearchParams(tail[tail.indexOf('find')+1]).get('kind') === 'import')
    return [module,'import-history',...tail];
  return parts;
}
