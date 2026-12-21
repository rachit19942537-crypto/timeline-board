// Direct links use the read-only entry points of each module, not an edit form.
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const poPages = { domestic: 'quotation-purchase/domestic', import: 'quotation-purchase/import' };
const sources = [
  { route: 'sales/customers', table: 'erp_customers', label: 'ลูกค้า', icon: 'users',
    fields: ['name','code'], live: true },
  { route: 'projects/list', table: 'erp_projects', label: 'โครงการ', icon: 'folder',
    fields: ['name','code','job_no'] },
  { route: 'sales/quotations', page: 'quotation/quotes', table: 'erp_quotations', label: 'ใบเสนอราคา',
    fields: ['doc_no','title'], icon: 'quote', live: true, doc: true, drafts: 'quotation/drafts' },
  { route: 'purchase/orders', table: 'erp_purchase_orders', label: 'ใบสั่งซื้อ',
    fields: ['doc_no'], icon: 'cart', live: true, doc: true, po: true },
  { route: 'finance/invoices', table: 'erp_invoices', label: 'ใบแจ้งหนี้',
    fields: ['doc_no'], icon: 'money', doc: true },
  { route: 'purchase/suppliers', table: 'erp_suppliers', label: 'ผู้ขาย', icon: 'truck',
    fields: ['name','code'], live: true },
  { route: 'sales/products', table: 'erp_products', label: 'สินค้าและบริการ', icon: 'inbox',
    fields: ['name','sku'], live: true },
];

const aliases = {
  'quotation/quotes': 'quote quotation qt', 'quotation/create': 'new quote',
  'quotation-purchase/domestic': 'purchase order po domestic',
  'quotation-purchase/import': 'purchase order po overseas',
  'finance/invoices': 'invoice inv billing', 'finance/guarantees': 'guarantee lg',
  'sales/customers': 'client customer', 'purchase/suppliers': 'supplier vendor',
  'sales/products': 'product service sku', 'projects/list': 'project job',
  'home/dashboard': 'home overview', 'admin/users': 'users staff',
};

export const normalizeSearch = value => String(value ?? '').normalize('NFC').trim().slice(0, 80);
const fold = value => normalizeSearch(value).toLowerCase();
export function searchable(value) {
  return value.length >= 2 && /[\p{L}\p{N}]/u.test(value) && !/[*\p{Cc}]/u.test(value);
}

export function menuMatches(groups, value, visible) {
  const words = fold(value).split(/\s+/);
  const results = [];
  for (const group of groups) {
    if (group.key === 'insights') continue;
    for (const { route, label } of group.items) {
      if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(route) || route.startsWith('insights/') || !visible(route)) continue;
      const wordsFromRoute = route.replace(/^quotation-purchase\//, 'purchase/').replace(/[/-]/g, ' ');
      const tokens = [label, group.label, wordsFromRoute, aliases[route]].map(fold).join(' ');
      if (words.every(word => tokens.includes(word))) {
        results.push({ route, title: label, detail: group.label === label ? '' : group.label, icon: group.icon, type: 'เมนู' });
      }
    }
  }
  const score = r => fold(r.title).startsWith(fold(value)) ? 0 : 1;
  return results.sort((a,b) => score(a)-score(b)).slice(0, value ? 10 : 6);
}

function permitted(source, visible) {
  return visible(source.route) && (!source.page || visible(source.page)) &&
    (!source.po || Object.values(poPages).some(route => visible(route)));
}

export function canOpen(hit, visible) {
  return !hit.route.startsWith('insights/') && visible(hit.route.split('/').slice(0,2).join('/')) &&
    (!hit.page || visible(hit.page)) && (!hit.draftPage || visible(hit.draftPage));
}

function result(source, row) {
  if (!uuid.test(row.id) || (source.po && !Object.hasOwn(poPages, row.purchase_type))) return null;
  const type = source.po ? (row.purchase_type === 'import' ? 'ใบสั่งซื้อต่างประเทศ' : 'ใบสั่งซื้อในประเทศ') : source.label;
  const title = source.doc ? row.doc_no : row.name;
  const detail = source.doc ? [row.issuer?.code, row.doc_date, row.title] : [row.code || row.sku, row.job_no];
  return { title: title || type, detail: detail.filter(Boolean).join(' · '), type, icon: source.icon,
    route: source.route + '/' + row.id, page: source.po ? poPages[row.purchase_type] : source.page,
    draftPage: row.status === 'draft' ? source.drafts : undefined };
}

const perType = 4;
export async function searchRecords(client, value, visible, signal) {
  const term = normalizeSearch(value);
  if (!searchable(term) || signal.aborted) return { hits: [], failed: [] };

  // A separate typed filter per column keeps user input outside PostgREST's
  // boolean expression grammar. Reject its '*' alias and escape LIKE specials.
  const pattern = '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
  const jobs = sources.filter(s => permitted(s, visible)).flatMap(s =>
    s.fields.map(field => ({ s, field, rows: [] })));
  let cursor = 0;
  async function worker() {
    while (cursor < jobs.length && !signal.aborted) {
      const job = jobs[cursor++];
      const { s, field } = job;
      if (!permitted(s, visible)) continue;
      const columns = ['id', ...s.fields];
      if (s.doc) columns.push('doc_date', 'issuer:erp_company(code)');
      if (s.po) columns.push('purchase_type');
      if (s.drafts) columns.push('status');
      try {
        let query = client.from(s.table).select(columns.join(',')).ilike(field, pattern);
        if (s.live) query = query.is('deleted_at', null);
        if (s.drafts && !visible(s.drafts)) query = query.neq('status', 'draft');
        if (s.po) query = query.in('purchase_type', Object.keys(poPages).filter(k => visible(poPages[k])));
        const { data, error } = await query.order(s.doc ? 'doc_date' : 'name', { ascending: !s.doc })
          .order('id').limit(perType).abortSignal(signal);
        if (error || !Array.isArray(data)) job.failed = true;
        else job.rows = data;
      } catch {
        job.failed = true;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, worker));
  if (signal.aborted) return { hits: [], failed: [] };
  const hits = [], failed = new Set();
  for (const s of sources) {
    if (!permitted(s, visible)) continue;
    const found = new Map();
    for (const job of jobs.filter(j => j.s === s)) {
      if (job.failed) failed.add(s.label);
      for (const row of job.rows) {
        const hit = result(s, row);
        if (hit && canOpen(hit, visible)) found.set(hit.route, hit);
      }
    }
    const exact = hit => [hit.title, ...hit.detail.split(' · ')].some(v => fold(v) === fold(term));
    hits.push(...[...found.values()].sort((a,b) => Number(exact(b)) - Number(exact(a))).slice(0, perType));
  }
  return { hits, failed: [...failed] };
}
