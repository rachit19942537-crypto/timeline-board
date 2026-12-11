// The imported purchase history (erp_purchase_history): filters shared by the register, the overview page and the
// caller-scoped chat tool, the addresses of its pages, and the small sums of the overview. No DOM, no database client:
// the chat Edge Function and the node tests import this file as it is.
export const historyTable = 'erp_purchase_history';
export const historyListFields = 'id,kind,report_year,buyer,po,doc_date,source_date,vendor,job,net,currency,fx_rate,net_foreign';

/** The two kinds of the history (migration 0022). Every order of the old report "ใบสั่งซื้อในประเทศ" is domestic. */
export const historyKinds = { domestic: 'ในประเทศ', import: 'ต่างประเทศ' };
/**
 * The kind a page shows for the value in its address: 'domestic' unless 'import' or 'all' is asked for.
 * The two pages open on the domestic orders; "ทั้งหมด" (all) is the third choice.
 */
export const historyKind = (value) => (value === 'import' || value === 'all' ? value : 'domestic');
/** The kind as the database functions take it: null = every kind. */
export const kindArg = (kind) => (kind === 'domestic' || kind === 'import' ? kind : null);

/** The register "ประวัติการสั่งซื้อ". Its menu key is also the one right of the whole history: the overview page,
 *  the register, the detail page, the row policies (migration 0021) and the chat tool all follow it. */
export const HISTORY_ROUTE = 'quotation-purchase/history';
/** The page "ภาพรวมประวัติการจัดซื้อ". */
export const HISTORY_OVERVIEW_ROUTE = 'quotation-purchase/history-overview';

/** What a history order can lack. The overview counts these and the register can list them. */
export const missingLabels = { net: 'ไม่มียอดสุทธิ (บาท)', date: 'ไม่มีวันที่', po: 'ไม่มีเลข PO', rate: 'ไม่มีอัตราแลกเปลี่ยน' };
const missingColumn = { net: 'net', date: 'doc_date', po: 'po' };
const like = (term) => '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
const vendorName = name => String(name ?? '').trim().replace(/\s+/g, ' ');
const exact = (term) => term.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Apply the filters of the register to a PostgREST query.
 * kind: domestic | import (anything else, or nothing: every kind) · year, buyer: equal · currency: ISO code, THB = the
 * orders in baht · po, vendor, item_names, job: contains (what a person types) ·
 * vendor_is, item_is: the whole name, as the overview groups it (a bar of the overview opens exactly its orders;
 * "ผู้ขาย 1" must not bring "ผู้ขาย 10") · missing: net | date | po | rate (an amount in a foreign currency that
 * could not be turned into baht).
 */
export function filterHistory(query, filters) {
  if (kindArg(filters.kind)) query = query.eq('kind', filters.kind);
  if (filters.year) query = query.eq('report_year', Number(filters.year));
  const currency = String(filters.currency || '').trim().toUpperCase();
  if (currency === 'THB') query = query.is('currency', null);
  else if (/^[A-Z]{3}$/.test(currency)) query = query.eq('currency', currency);
  if (filters.buyer) query = query.eq('buyer', filters.buyer);
  for (const key of ['po','vendor','item_names','job','note']) {
    const term = filters[key]?.trim();
    if (term) query = query.ilike(key, like(term));
  }
  if (filters.vendor_is?.trim()) query = query.filter('vendor', 'match', '^\\s*' + vendorName(filters.vendor_is).split(' ').map(exact).join('\\s+') + '\\s*$');
  if (filters.item_is?.trim()) query = query.filter('item_names', 'match', '(^|\\n)\\s*' + exact(filters.item_is) + '\\s*(\\n|$)');
  if (Object.hasOwn(missingColumn, filters.missing || '')) query = query.is(missingColumn[filters.missing], null);
  if (filters.missing === 'rate') query = query.is('net', null).not('net_foreign', 'is', null);
  return query;
}

export const historySorts = { report:'ปีรายงานล่าสุด', newest:'วันที่ล่าสุด', oldest:'วันที่เก่าสุด', high:'ยอดบาทมากไปน้อย', low:'ยอดบาทน้อยไปมาก' };

// Order the complete filtered result before PostgREST applies the page range.
export function orderHistory(query, sort) {
  if (!Object.hasOwn(historySorts,sort) || sort === 'report')
    query = query.order('report_year',{ascending:false});
  if (sort === 'high' || sort === 'low')
    query = query.order('net',{ascending:sort === 'low',nullsFirst:false});
  return query.order('doc_date',{ascending:sort === 'oldest',nullsFirst:false}).order('id');
}

export function withoutHistoryFilter(params, key) {
  const next = new URLSearchParams(params);
  next.delete(key);
  next.delete('page');
  return next;
}

/* ============================================================ addresses */
const historyKeys = ['kind', 'year', 'buyer', 'currency', 'vendor', 'vendor_is', 'po', 'item_names', 'item_is', 'job', 'note', 'missing', 'sort', 'page'];
/** The query of the register as it stands in the address: only known keys, empty values left out; the kind only
 *  when it is not the one the register opens on (domestic). */
export function historyQuery(filters = {}) {
  const q = new URLSearchParams();
  for (const key of historyKeys) {
    const value = filters[key] == null ? '' : String(filters[key]).trim();
    if (key === 'kind' ? value === 'import' || value === 'all' : value) q.set(key, value);
  }
  return q;
}
/** '#/quotation-purchase/history' or '…/find/<filters>': the register with these filters. */
export function historyHref(filters = {}) {
  const q = historyQuery(filters).toString();
  return '#/' + (filters.kind === 'import' ? 'quotation-purchase/import-history' : HISTORY_ROUTE) + (q ? '/find/' + encodeURIComponent(q) : '');
}
/** '#/quotation-purchase/history-overview[/<year|all>[/<buyer|all>[/<import|all>]]]'; the kind is left out for domestic. */
export function historyDocHref(q,id) {
  const base=q.get('kind')==='import'?'#/quotation-purchase/import-history':historyHref();
  return base+'/doc/'+encodeURIComponent(id)+(q.size?'/find/'+encodeURIComponent(q.toString()):'');
}

export function docNeighbours(rows,id) {
  const index=rows.findIndex(row=>row.id===id);
  return {previous:index>0?rows[index-1].id:null,next:index>=0?rows[index+1]?.id??null:null};
}

export function overviewHref(year = null, buyer = '', kind = 'domestic') {
  const k = kind === 'import' || kind === 'all' ? kind : '';
  const b = buyer ? encodeURIComponent(buyer) : k ? 'all' : '';
  const y = year || (b ? 'all' : '');
  return '#/' + (kind === 'import' ? 'quotation-purchase/import-history-overview' : HISTORY_OVERVIEW_ROUTE) + [y, b, k].filter(Boolean).map((part) => '/' + part).join('');
}
/**
 * The year, the buyer and the kind of an overview address. Anything else means "every year, every company, domestic":
 * an old link to the removed page "ภาพรวมจัดซื้อ" arrives here with its own parameters (…/year/2026,
 * …/scope/company/3/year/all).
 */
export function overviewScope(params = []) {
  const first = String(params[0] ?? '');
  if (first !== 'all' && !/^2[4-7]\d\d$/.test(first)) return { year: null, buyer: '', kind: 'domestic' };
  let buyer = params[1] && params[1] !== 'all' ? String(params[1]) : '';
  try { buyer = decodeURIComponent(buyer); } catch { /* a broken escape: keep the text as it is */ }
  return { year: first === 'all' ? null : Number(first), buyer, kind: historyKind(params[2]) };
}

/* ============================================================ foreign currency */
/**
 * How the net amount of one order can be shown. → { state, currency, foreign, rate, net }
 *   state 'baht'     the order is in baht (domestic, or an import order paid in baht)
 *         'converted' a foreign amount with its amount in baht
 *         'no-rate'  a foreign amount that could not be turned into baht: it is in no baht sum
 *         'none'     no net amount at all
 */
export function netState(row) {
  const net = num(row?.net), foreign = num(row?.net_foreign), currency = row?.currency || null;
  const state = !currency ? (net === null ? 'none' : 'baht') : net !== null ? 'converted' : foreign !== null ? 'no-rate' : 'none';
  return { state, currency, foreign: currency ? foreign : null, rate: currency ? num(row?.fx_rate) : null, net };
}
/**
 * The currency rows of the overview, ready to show. Amounts in two currencies are never added together: there is
 * one foreign sum per currency, and only the baht amounts (of the orders that have one) are added up.
 * rows = [{ currency, orders, net_foreign, no_foreign, net, no_net, no_rate }]
 * → { rows: [{ currency, orders, foreign, net, noRate, noForeign, withBaht }], baht, withBaht, noRate, noForeign }
 */
export function currencySummary(rows) {
  const out = (rows || []).map((r) => ({ currency: r.currency, orders: r.orders || 0, foreign: num(r.net_foreign), net: num(r.net),
    noRate: r.no_rate || 0, noForeign: r.no_foreign || 0, withBaht: (r.orders || 0) - (r.no_net || 0) }));
  const known = out.filter((r) => r.net !== null);
  return { rows: out, baht: known.length ? known.reduce((n, r) => n + cents(r.net), 0) / 100 : null,
    withBaht: out.reduce((n, r) => n + r.withBaht, 0), noRate: out.reduce((n, r) => n + r.noRate, 0),
    noForeign: out.reduce((n, r) => n + r.noForeign, 0) };
}

/* ============================================================ sums of the overview */
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const cents = (v) => Math.round(v * 100);

export function chartColour(value) {
  return typeof value==='string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ? value : '#64748b';
}

export const signedAmountsNote = 'มียอดติดลบ จึงแสดงยอดสุทธิพร้อมเครื่องหมายโดยไม่แบ่งสัดส่วน';

export function hasNegative(values) {
  return values.some(value => value < 0);
}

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
 * → { complete, noNet, noRate, noDate, noPo, withNet } (counts of orders; noRate is the part of noNet that has an
 *   amount in a foreign currency but no rate)
 */
export function completeness(totals) {
  const t = totals || {};
  const orders = t.orders || 0, noNet = t.no_net || 0, noDate = t.no_date || 0, noPo = t.no_po || 0, noRate = t.no_rate || 0;
  return { orders, noNet, noRate, noDate, noPo, withNet: orders - noNet, complete: !noNet && !noDate };
}


// Add base-ten amounts before rounding for display, like the overview's SUM(numeric).
function netSum(values) {
  if (!values.length) return null;
  let units=0n, scale=0;
  for (const value of values) {
    const [mantissa,exp='0']=String(value).toLowerCase().split('e');
    const decimals=(mantissa.split('.')[1]?.length || 0)-Number(exp);
    const next=Math.max(scale,decimals);
    units=units*10n**BigInt(next-scale)+BigInt(mantissa.replace('.',''))*10n**BigInt(next-decimals);
    scale=next;
  }
  return Number(units+'e-'+scale);
}

export function registerSummary(rows) {
  const vendors=new Map(), byYear=new Map(), amounts=[];
  let latest=null;
  for(const r of rows) {
    const vendor=vendorName(r.vendor);
    if(!vendors.has(vendor))vendors.set(vendor,{vendor,count:0,values:[]});
    const supplier=vendors.get(vendor);
    supplier.count++;
    if(r.net!=null)supplier.values.push(r.net);
    if(!byYear.has(r.report_year))byYear.set(r.report_year,{year:r.report_year,count:0,values:[]});
    const year=byYear.get(r.report_year);
    year.count++;
    if(r.net!=null){amounts.push(r.net);year.values.push(r.net);}
    if(r.doc_date && (!latest || r.doc_date>latest.doc_date || (r.doc_date===latest.doc_date && r.id<latest.id)))latest=r;
  }
  return {count:rows.length,net:netSum(amounts),missing:rows.length-amounts.length,vendors:vendors.size-Number(vendors.has('')),latest,
    suppliers:[...vendors.values()].map(({vendor,count,values})=>({vendor,count,net:netSum(values)})),
    years:[...byYear.values()].sort((a,b)=>a.year-b.year).map(({year,count,values})=>({year,count,net:netSum(values)}))};
}

// Rank named suppliers only. The unnamed group still owns its orders and baht.
export function rankSuppliers(groups,mode='net',limit=10) {
  const named=groups.filter(g=>g.vendor);
  const metric=g=>mode==='count'?g.count:g.net;
  const ranked=named.filter(g=>metric(g)!==null).sort((a,b)=>
    metric(b)-metric(a) || (a.vendor<b.vendor?-1:a.vendor>b.vendor?1:0));
  const top=ranked.slice(0,limit);
  const shown=new Set(top.map(g=>g.vendor));
  const rest=named.filter(g=>!shown.has(g.vendor));
  const other=rest.length?{suppliers:rest.length,count:rest.reduce((n,g)=>n+g.count,0),
    net:netSum(rest.map(g=>g.net).filter(n=>n!==null))}:null;
  return {top,other,unnamed:groups.find(g=>!g.vendor)||null};
}

export function matchSegments(value,term) {
  const text=String(value??'');
  if(!term)return [text];
  const escaped=term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return text.split(new RegExp('('+escaped+')','igu'));
}

const shortNumber=new Intl.NumberFormat('th-TH',{maximumFractionDigits:1});
const smallAmount=new Intl.NumberFormat('th-TH',{maximumFractionDigits:2});
export function shortBaht(value) {
  if(value==null)return '—';
  const abs=Math.abs(value);
  if(abs>=999950000)return shortNumber.format(value/1e9)+' พันล้าน';
  if(abs>=999950)return shortNumber.format(value/1e6)+' ล้าน';
  if(abs>=999.995)return shortNumber.format(value/1e3)+' พัน';
  return smallAmount.format(value);
}

const displayAmount = new Intl.NumberFormat('en-US',{useGrouping:false,maximumFractionDigits:2});
export function annualChange(year,years) {
  const prior=years.find(y=>y.year===year.year-1)?.net;
  if(year.net==null || prior==null)return null;
  // The tooltip shows amounts to two decimals. Compare those same amounts.
  const shown = n => Number(displayAmount.format(n));
  const base = shown(prior);
  return base===0 ? null : (shown(year.net)-base)/Math.abs(base)*100;
}

// Signed net amounts cannot be represented as slices of a whole.
export function donutParts(values) {
  const total=values.reduce((sum,v)=>sum+(v??0),0);
  if(total<=0 || values.some(v=>v<0))return [];
  let start=0;
  return values.map(value=>{
    const size=(value??0)/total*100;
    const part={start,size};
    start+=size;
    return part;
  });
}

// Both registers and overviews put signed amounts on the same zero baseline.
export function columnScale(values) {
  const high = Math.max(0, ...values), low = Math.min(0, ...values);
  const range = high-low || 1;
  return value => ({
    height: Math.abs(value ?? 0)/range*100,
    bottom: (Math.min(0,value ?? 0)-low)/range*100
  });
}
