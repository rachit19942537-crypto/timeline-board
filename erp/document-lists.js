import { sb } from './core.js';
import { currentDocumentYear, filterYear, rememberedDocumentYear } from './document-year.js';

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

export function menuCountUnit(route) {
  return counts.get(route)?.unit;
}

export async function readMenuCount(route) {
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
