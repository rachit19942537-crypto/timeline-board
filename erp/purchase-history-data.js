// The imported purchase history (erp_purchase_history): filters shared by the register, the overview page and the
// caller-scoped chat tool, the addresses of its pages, and the small sums of the overview. No DOM, no database client:
// the chat Edge Function and the node tests import this file as it is.
export const historyTable = 'erp_purchase_history';
export const historyListFields = 'id,report_year,buyer,po,doc_date,source_date,vendor,job,net';

/** The register "ประวัติการสั่งซื้อ". Its menu key is also the one right of the whole history: the overview page,
 *  the register, the detail page, the row policies (migration 0021) and the chat tool all follow it. */
export const HISTORY_ROUTE = 'quotation-purchase/history';
/** The page "ภาพรวมประวัติการจัดซื้อ". */
export const HISTORY_OVERVIEW_ROUTE = 'quotation-purchase/history-overview';

/** What a history order can lack. The overview counts these and the register can list them. */
export const missingLabels = { net: 'ไม่มียอดสุทธิ', date: 'ไม่มีวันที่', po: 'ไม่มีเลข PO' };
const missingColumn = { net: 'net', date: 'doc_date', po: 'po' };
const like = (term) => '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
const exact = (term) => term.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Apply the filters of the register to a PostgREST query.
 * year, buyer: equal · po, vendor, item_names, job: contains (what a person types) ·
 * vendor_is, item_is: the whole name, as the overview groups it (a bar of the overview opens exactly its orders;
 * "ผู้ขาย 1" must not bring "ผู้ขาย 10") · missing: net | date | po.
 */
export function filterHistory(query, filters) {
  if (filters.year) query = query.eq('report_year', Number(filters.year));
  if (filters.buyer) query = query.eq('buyer', filters.buyer);
  for (const key of ['po','vendor','item_names','job']) {
    const term = filters[key]?.trim();
    if (term) query = query.ilike(key, like(term));
  }
  if (filters.vendor_is?.trim()) query = query.filter('vendor', 'match', '^\\s*' + exact(filters.vendor_is) + '\\s*$');
  if (filters.item_is?.trim()) query = query.filter('item_names', 'match', '(^|\\n)\\s*' + exact(filters.item_is) + '\\s*(\\n|$)');
  if (Object.hasOwn(missingColumn, filters.missing || '')) query = query.is(missingColumn[filters.missing], null);
  return query;
}

/* ============================================================ addresses */
const historyKeys = ['year', 'buyer', 'vendor', 'vendor_is', 'po', 'item_names', 'item_is', 'job', 'missing', 'page'];
/** The query of the register as it stands in the address: only known keys, empty values left out. */
export function historyQuery(filters = {}) {
  const q = new URLSearchParams();
  for (const key of historyKeys) {
    const value = filters[key] == null ? '' : String(filters[key]).trim();
    if (value) q.set(key, value);
  }
  return q;
}
/** '#/quotation-purchase/history' or '…/find/<filters>': the register with these filters. */
export function historyHref(filters = {}) {
  const q = historyQuery(filters).toString();
  return '#/' + HISTORY_ROUTE + (q ? '/find/' + encodeURIComponent(q) : '');
}
/** '#/quotation-purchase/history-overview/<year|all>/<buyer|all>'. */
export function overviewHref(year = null, buyer = '') {
  return '#/' + HISTORY_OVERVIEW_ROUTE + (year || buyer ? '/' + (year || 'all') + (buyer ? '/' + encodeURIComponent(buyer) : '') : '');
}
/**
 * The year and the buyer of an overview address. Anything else means "every year, every company": an old link to
 * the removed page "ภาพรวมจัดซื้อ" arrives here with its own parameters (…/year/2026, …/scope/company/3/year/all).
 */
export function overviewScope(params = []) {
  const first = String(params[0] ?? '');
  if (first !== 'all' && !/^2[4-7]\d\d$/.test(first)) return { year: null, buyer: '' };
  let buyer = params[1] && params[1] !== 'all' ? String(params[1]) : '';
  try { buyer = decodeURIComponent(buyer); } catch { /* a broken escape: keep the text as it is */ }
  return { year: first === 'all' ? null : Number(first), buyer };
}

/* ============================================================ sums of the overview */
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const cents = (v) => Math.round(v * 100);

/** part / whole in percent with one decimal; null when there is nothing to divide by. */
export function share(part, whole) {
  const a = num(part), b = num(whole);
  return a === null || !b ? null : Math.round(a / b * 1000) / 10;
}

/** The row with the highest known value; ties go to the first. null when no row has a value. */
export function highest(rows, key = 'net') {
  let best = null;
  for (const row of rows || []) if (num(row[key]) !== null && (best === null || Number(row[key]) > Number(best[key]))) best = row;
  return best;
}

/**
 * One report year against the year before it.
 * years = [{ year, orders, net, no_net }] of the overview; selected = the chosen year, or null for the latest year.
 * → null when there is no year at all, else
 *   { year, prevYear, cur, prior, comparable, diff, percent, ordersDiff, partial }
 *   comparable: both years exist and both have a known sum · diff, percent: of the net sums (percent null when the
 *   year before is 0) · partial: one of the two sums leaves out orders that have no net amount.
 */
export function yearCompare(years, selected = null) {
  const list = [...(years || [])].sort((a, b) => a.year - b.year);
  const cur = selected ? list.find((y) => y.year === Number(selected)) : list.at(-1);
  if (!cur) return selected ? { year: Number(selected), prevYear: Number(selected) - 1, cur: null, prior: null, comparable: false, diff: null, percent: null, ordersDiff: null, partial: false } : null;
  const prior = list.find((y) => y.year === cur.year - 1) || null;
  const a = num(cur.net), b = prior ? num(prior.net) : null;
  const comparable = a !== null && b !== null;
  const diff = comparable ? (cents(a) - cents(b)) / 100 : null;
  return {
    year: cur.year, prevYear: cur.year - 1, cur, prior, comparable, diff,
    percent: comparable && b !== 0 ? Math.round(diff / Math.abs(b) * 1000) / 10 : null,
    ordersDiff: prior ? cur.orders - prior.orders : null,
    partial: (cur.no_net || 0) > 0 || (prior?.no_net || 0) > 0,
  };
}

/** Twelve months from the rows the overview returns for a selected year (months without an order: null). */
export function monthSeries(months) {
  const out = Array.from({ length: 12 }, () => null);
  for (const m of months || []) if (m.month >= 1 && m.month <= 12) out[m.month - 1] = m;
  return out;
}

/**
 * What the sums leave out, in the words the page shows. totals = totals of the overview.
 * → { complete, noNet, noDate, noPo, withNet } (counts of orders)
 */
export function completeness(totals) {
  const t = totals || {};
  const orders = t.orders || 0, noNet = t.no_net || 0, noDate = t.no_date || 0, noPo = t.no_po || 0;
  return { orders, noNet, noDate, noPo, withNet: orders - noNet, complete: !noNet && !noDate };
}
