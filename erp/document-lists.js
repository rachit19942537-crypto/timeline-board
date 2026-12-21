import { sb, user } from './core.js';
import { currentDocumentYear, filterYear, rememberedDocumentYear } from './document-year.js';
import { MILESTONES_ON } from './features.js';
import { LAST_STEP } from './import-tracking.js';
import { routeAllowed } from './nav.js';
import { filterHistory, historyTable } from './purchase-history-data.js';

export const WAITING_PO_STATUSES = ['issued', 'sent', 'ordered', 'partial'];
export const DOCUMENT_LISTS_CHANGED = 'erp:document-lists-changed';

export function documentListsChanged(group) {
  window.dispatchEvent(new CustomEvent(DOCUMENT_LISTS_CHANGED, { detail: group }));
}

function trashScope(query, trashed) {
  return trashed ? query.not('deleted_at', 'is', null) : query.is('deleted_at', null);
}

export function selectQuotationList(page, fields, options) {
  const query = trashScope(sb.from('erp_quotations').select(fields, options), page === 'trash');
  return page === 'drafts' ? query.eq('status', 'draft') : query;
}

export function selectWaitingQuotationRequests(options, fields = 'id') {
  // An empty embed filters the requests without returning any quotation data.
  return sb.from('erp_quotation_requests').select(fields + ',active_quotes:erp_quotations()', options)
    .eq('status', '').eq('done', false)
    .is('active_quotes.deleted_at', null).is('active_quotes', null);
}

export function selectLegacyQuotations(fields, options) {
  return sb.from('erp_quotation_legacy_rows').select(fields, options);
}

export function selectQuotationArchives(fields, options) {
  return sb.from('erp_quotation_archives').select(fields, options);
}

export function selectPurchaseOrderList(page, fields, options) {
  let query = trashScope(sb.from('erp_purchase_orders').select(fields, options), page === 'trash');
  if (page === 'domestic' || page === 'import') query = query.eq('purchase_type', page);
  if (page === 'domestic-receive' || page === 'import-receive') query = query.eq('purchase_type',page.split('-')[0]);
  if (page === 'receive' || page.endsWith('-receive')) query = query.in('status', WAITING_PO_STATUSES);
  return query;
}

export function selectShipmentList(fields, options) {
  return sb.from('erp_shipments').select(fields, options);
}

async function exactCount(query) {
  const { count, error } = await query;
  if (error) throw error;
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Missing list count');
  return count;
}

const countOptions = { head: true, count: 'exact' };
const quotation = page => () => selectQuotationList(page, 'id', countOptions);
const purchase = page => () => selectPurchaseOrderList(page, 'id', countOptions);
const counts = new Map([
  ['finance/guarantees', { unit: 'ฉบับ', queries: [() => sb.from('erp_guarantees').select('id',countOptions).is('deleted_at',null)] }],
  ['quotation/requests', { unit: 'รายการ', queries: [() => selectWaitingQuotationRequests(countOptions)] }],
  ['quotation/drafts', { year: true, unit: 'ใบ', queries: [quotation('drafts')] }],
  ['quotation/quotes', { year: true, unit: 'ใบ', queries: [quotation('quotes')] }],
  ['quotation/legacy', { year: true, unit: 'รายการ', queries: [
    () => selectLegacyQuotations('source_row', countOptions),
    () => selectQuotationArchives('id', countOptions),
  ] }],
  ['quotation/trash', { year: true, unit: 'ใบ', queries: [quotation('trash')] }],
  ['quotation-purchase/domestic', { year: true, unit: 'ใบ', queries: [purchase('domestic')] }],
  ['quotation-purchase/import', { year: true, unit: 'ใบ', queries: [purchase('import')] }],
  ...['domestic-receive','import-receive'].map(page => ['quotation-purchase/'+page,{year:true,unit:'ใบ',queries:[purchase(page)]}]),
  ['quotation-purchase/receive', { year: true, unit: 'ใบ', queries: [purchase('receive')] }],
  ['purchase/shipments', { unit: 'รายการ', queries: [() => selectShipmentList('id', countOptions)] }],
  ['quotation-purchase/trash', { year: true, unit: 'ใบ', queries: [purchase('trash')] }],
]);

// Count the default view reached from the menu, before any search or drill-down.
// A HEAD count ignores .limit(), so apply the same initial 500-row ceiling as
// the non-paged readers in projects, finance, sales and admin after counting.
const register = (unit, table, filter = q => q, limit = Infinity) => ({
  unit,
  async read() {
    const query = filter(sb.from(table).select('id', countOptions));
    return Math.min(await exactCount(query), limit);
  },
});
const live = q => q.is('deleted_at', null);

// Overview and register start with the same PO headers across all report years.
// Share only the in-flight request, never a result from a previous menu opening.
function historyCount(kind) {
  const list = register('ใบ', historyTable, q => filterHistory(q, { kind }));
  const pending = new WeakMap();
  return {
    unit: list.unit,
    read(profile) {
      if (!pending.has(profile)) pending.set(profile, list.read().finally(() => pending.delete(profile)));
      return pending.get(profile);
    },
  };
}

const domesticHistory = historyCount('domestic');
const importHistory = historyCount('import');
const lazyCounts = new Map([
  ['quotation-purchase/history', domesticHistory],
  ['quotation-purchase/history-overview', domesticHistory],
  ['quotation-purchase/import-history', importHistory],
  ['quotation-purchase/import-history-overview', importHistory],
  // filterJobs defaults to open jobs, including unconfirmed jobs with no step.
  ['purchase/tracking', register('งาน', 'erp_import_jobs', q =>
    live(q).neq('state', 'cancelled').or(`step.is.null,step.neq.${LAST_STEP}`))],
  ['projects/list', register('โครงการ', 'erp_projects', undefined, 500)],
  // jobResult includes lost/not-joined bids even though their status is cancelled.
  ['projects/analysis', register('งาน', 'erp_projects', q => q.or('status.neq.cancelled,bid_result.not.is.null'))],
  ['finance/invoices', register('ใบ', 'erp_invoices', undefined, 500)],
  ['finance/income-register', register('งาน', 'erp_income_jobs', live)],
  // Match the bill KPI, not the grid's optional display of blank rows.
  ['finance/sales-history', register('บิล', 'erp_sales_history', q => live(q).eq('intercompany', false))],
  ['finance/expenses', register('รายการ', 'erp_expenses', undefined, 500)],
  ['sales/customers', register('ราย', 'erp_customers', live, 500)],
  ['sales/products', register('รายการ', 'erp_products', live, 500)],
  ['purchase/suppliers', register('ราย', 'erp_suppliers', live)],
  ['quotation/company', register('บริษัท', 'erp_company')],
  ['admin/users', register('บัญชี', 'erp_users', undefined, 500)],
  ['admin/access-log', register('รายการ', 'erp_access_log')],
  ['admin/doc-types', register('หมวด', 'erp_doc_types', q => q.eq('scope', 'project'))],
]);
if (MILESTONES_ON) lazyCounts.set('projects/milestones', register('งวด', 'erp_milestones', undefined, 500));

export function isLazyMenuCount(route) {
  return lazyCounts.has(route);
}

export function menuCountUnit(route) {
  return counts.get(route)?.unit ?? lazyCounts.get(route)?.unit;
}

export async function readMenuCount(route) {
  const profile = user();
  if (!menuCountUnit(route) || !routeAllowed(profile, route)) return null;
  if (isLazyMenuCount(route)) return lazyCounts.get(route).read(profile);
  const { queries, year } = counts.get(route);
  const sum = async value => {
    const numbers = await Promise.all(queries.map(build => exactCount(filterYear(build(), value))));
    return numbers.reduce((total, count) => total + count, 0);
  };
  if (!year) return sum();
  const saved = rememberedDocumentYear(route);
  if (saved) return sum(saved);
  const current = await sum(currentDocumentYear());
  return current || sum('all');
}
