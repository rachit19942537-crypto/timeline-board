import { filterHistory, historyTable, historyListFields, HISTORY_ROUTE } from '../../../erp/purchase-history-data.js';
import {
  fromDB,
  parseThaiDate,
  isActive,
  amount as lgAmount,
  labels as lgLabels,
} from '../../../erp/guarantee-rules.js';
import { agingStory, monthlyFinance, satang } from '../../../erp/exec-data.js';
import { documentDate, poBaht } from '../../../erp/report-values.js';
import { routeAllowed } from '../../../erp/nav.js';
import { projectJobs, RESULT_LABEL } from '../../../erp/bids-data.js';
import { groupCosts, totalCost, donationUsed } from '../../../erp/company-cost-data.js';

const text = { type: 'string', minLength: 1, maxLength: 100 };
const day = { type: 'string', description: 'Gregorian YYYY-MM-DD, inclusive (Bangkok)', format: 'date' };
const choice = (...values) => ({ type: 'string', enum: values });
const company = { ...text, description: 'Issuer code, e.g. SEI' };
const dates = { from: day, to: day };
const qs = choice('draft', 'ready', 'sent', 'sent_line', 'won', 'lost', 'cancelled');
const ps = choice('draft', 'issued', 'sent', 'ordered', 'partial', 'received', 'cancelled', 'waiting');
const purchase_type = choice('domestic', 'import');
const range = { company, ...dates };
const quoteFilters = { ...range, customer: text, status: qs, text };
const poFilters = { ...range, supplier: text, purchase_type, status: ps, text };
function tool(name, group, description, properties = {}, required = []) {
  return {
    name,
    group,
    description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
  };
}
const lgFilters = {
  company,
  bank: text,
  text,
  status: choice('active', ...Object.keys(lgLabels)),
  fiscal_year: { type: 'integer', minimum: 2400, maximum: 2999 },
};
const costFilters = {company, year_be:{type:'integer',minimum:2400,maximum:2799}, month:{type:'integer',minimum:1,maximum:12},category:text,text};
export const catalog = [
  tool('search_purchase_history','purchase','Search up to 50 imported purchase orders from old reports. kind: domestic (ในประเทศ) or import (ต่างประเทศ); leave it out for both. year is the original Buddhist report year. net is the value in baht; null is unknown. An import order may have currency, net_foreign (the amount in that currency) and fx_rate (baht per unit); net_foreign without net means no rate was recorded, so it has no baht value. Never add amounts of different currencies; add only net (baht) and say how many orders have none. These are archived purchases, separate from active queues and cash paid.',
    { kind:choice('domestic','import'),year:{type:'integer',minimum:2400,maximum:2799},buyer:text,vendor:text,po:text,item_names:text,job:text,currency:text }),
  tool('search_company_costs','finance','Monthly company operating costs by Buddhist year, category code or Thai name, company and item. Annual donations are separate. Only caller-visible rows.',costFilters),
  tool('company_cost_summary','finance','Sum monthly company operating costs (THB) by category for one Buddhist year. Report annual donations separately from monthly costs and cash paid. Totals only cover accessible categories.',costFilters),
  tool(
    'search_guarantees',
    'finance',
    'Find guarantee letters by issuer, subject, agency, number, bank, status or Thai fiscal year (BE).',
    lgFilters,
  ),
  tool(
    'guarantee_summary',
    'finance',
    'Count guarantee letters and values; active burden excludes expired, waiting and returned letters. Recorded monthly fees, expiry in 90 days, overdue, awaiting issue.',
    lgFilters,
  ),
  tool(
    'search_quotations',
    'quotation',
    'Find non-trashed quotations including drafts. Search title, number or customer.',
    quoteFilters,
  ),
  tool(
    'get_quotation',
    'quotation',
    'Read one document and its first 50 lines. Specify company if numbers coincide.',
    { doc_no: text, company },
    ['doc_no'],
  ),
  tool(
    'quotation_totals',
    'quotation',
    'Quoted value excluding trash, draft and cancelled. Returns exact total, counts, largest groups.',
    { ...range, customer: text, group_by: choice('month', 'company', 'customer', 'status') },
  ),
  tool(
    'search_purchase_orders',
    'purchase',
    'Find non-trashed POs. waiting = issued/sent/ordered/partial.',
    poFilters,
  ),
  tool(
    'get_purchase_order',
    'purchase',
    'Read PO and first 50 lines. Line prices in original currency.',
    { doc_no: text, company },
    ['doc_no'],
  ),
  tool(
    'purchase_totals',
    'purchase',
    'Total value in THB using stored FX, all non-trashed statuses unless filtered. Use waiting for open goods.',
    { ...poFilters, group_by: choice('month', 'company', 'supplier', 'status', 'purchase_type') },
  ),
  tool('search_invoices', 'finance', 'Find invoices by number, customer, date or billing status.', {
    ...range,
    customer: text,
    text,
    status: choice('draft', 'issued', 'partial', 'paid', 'void'),
  }),
  tool(
    'receivables_aging',
    'finance',
    'Open invoices outstanding today. Exact age buckets and customers ranked by balance.',
    { company, customer: text },
  ),
  tool(
    'search_receipts',
    'finance',
    'Payments in the job register. Unknown dates count only in all-time results.',
    { ...range, text },
  ),
  tool(
    'search_expenses',
    'finance',
    'Expenses booked or actually paid. paid_date basis includes only paid expenses.',
    { ...range, text, basis: choice('doc_date', 'paid_date') },
  ),
  tool(
    'search_projects',
    'projects',
    'Projects by code or name, scheduled dates and status. A bidding job (งานประมูล) is a project: bid_result is given when the outcome is recorded. Bid facts of the same projects: search_bids.',
    {
      text,
      status: choice('planning', 'active', 'on_hold', 'done', 'cancelled'),
    },
  ),
  tool(
    'project_profit',
    'finance',
    'Finance profit report for matching project code/name. Invoiced before VAT minus PO, import and other costs.',
    { project: text },
    ['project'],
  ),
  tool(
    'monthly_finance',
    'finance',
    'Monthly billed before VAT, job-register payments, real cash in/out and net cash. CE year; current year to today.',
    { year: { type: 'integer', minimum: 1900, maximum: 2200 }, company },
    ['year'],
  ),
  tool('cost_jobs', 'cost', 'Saved cost history. Job name, company, sales, costs and net in THB.', {
    text,
    company,
  }),
  tool('lookup_customers', 'master', 'Find active customers by name/code.', { text }),
  tool('lookup_suppliers', 'master', 'Find active suppliers by name/code; country included.', { text }),
  tool(
    'timeline_tasks',
    'timeline',
    'Timeline summary and tasks. upcoming = starts in next 7 days, running = unfinished spanning today, late = unfinished past end.',
    { scope: choice('running', 'late', 'upcoming', 'done'), text },
  ),
  tool(
    'document_counts',
    'scoped',
    'Count quotations, POs and invoices separately; active menu groups only. Includes drafts, excludes trash.',
    dates,
  ),
];
// Cross-list tools may return rows from each of their menus, so all must be available.
const quoteLists = ['quotation/quotes', 'quotation/drafts'];
const purchaseLists = ['quotation-purchase/domestic', 'quotation-purchase/import'];
const countMenus = { quotation: quoteLists, purchase: purchaseLists, finance: ['finance/invoices'] };
const domains = Object.keys(countMenus);
const toolMenus = {
  search_purchase_history: [HISTORY_ROUTE],   // the one right of the imported history (menu "ประวัติการสั่งซื้อ", row policies of 0021)
  search_company_costs: ['finance/company-costs'],
  company_cost_summary: ['finance/company-costs'],
  search_guarantees: ['finance/guarantees'],
  guarantee_summary: ['finance/guarantees'],
  search_quotations: quoteLists,
  get_quotation: quoteLists,
  quotation_totals: ['quotation/dashboard'],
  search_purchase_orders: purchaseLists,
  get_purchase_order: purchaseLists,
  purchase_totals: purchaseLists,   // the overview page it used to follow was removed; the sums cover both lists
  search_invoices: ['finance/invoices'],
  receivables_aging: ['finance/receipts'],
  search_receipts: ['finance/income-register'],
  search_expenses: ['finance/expenses'],
  search_projects: ['projects/list'],
  project_profit: ['finance/profit'],
  monthly_finance: ['finance/profit','finance/income-register'],
  cost_jobs: ['cost/history'],
  lookup_customers: ['sales/customers'],
  lookup_suppliers: ['purchase/suppliers'],
  timeline_tasks: ['timeline/board'],
};
const permitted = (u, g, routes = []) =>
  u.active === true &&
  (u.role === 'admin' ||
    u.menu_groups === null ||
    (Array.isArray(u.menu_groups) && u.menu_groups.includes(g))) &&
  routes.every((route) => routeAllowed(u, route));
const countPermitted = (u, g) => permitted(u, g, countMenus[g]);
export function allowedTools(u) {
  return catalog.filter((t) =>
    t.group === 'scoped' ? domains.some((g) => countPermitted(u, g)) : permitted(u, t.group, toolMenus[t.name]),
  );
}
function validate(t, a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw Error('invalid_arguments');
  const schema = t.parameters;
  if (schema.required.some((k) => !Object.hasOwn(a, k))) throw Error('invalid_arguments');
  for (const [k, v] of Object.entries(a)) {
    if (!Object.hasOwn(schema.properties, k)) throw Error('invalid_arguments');
    const f = schema.properties[k];
    if (
      f.type === 'integer'
        ? !Number.isInteger(v) || v < f.minimum || v > f.maximum
        : typeof v !== 'string' ||
          !v.trim() ||
          v.length > 100 ||
          /[\u0000-\u001f]/.test(v) ||
          (f.enum && !f.enum.includes(v))
    )
      throw Error('invalid_arguments');
    if (f.format === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || documentDate({ doc_date: v }) !== v))
      throw Error('invalid_arguments');
  }
  if (a.from && a.to && a.from > a.to) throw Error('invalid_arguments');
}
const partyQ = 'party:form_data->>customer,registered:erp_customers(name)';
const partyP = 'party:form_data->>vendorName,registered:erp_suppliers(name)';
const issuer = 'issuer:erp_company(code)';
const QT = {
  table: 'erp_quotations',
  cols: 'id,doc_no,doc_date,date_label,title,status,total,customer_id,' + issuer + ',' + partyQ,
  items: 'erp_quotation_items',
  fk: 'quotation_id',
  route: 'sales/quotations',
};
const PO = {
  table: 'erp_purchase_orders',
  cols:
    'id,doc_no,doc_date,expected_date,status,purchase_type,total,currency,exchange_rate,supplier_id,' +
    issuer +
    ',' +
    partyP,
  items: 'erp_po_items',
  fk: 'po_id',
  route: 'quotation-purchase/list',
};
const INV = {
  table: 'erp_invoices',
  cols:
    'id,doc_no,doc_date,due_date,status,total,paid_amount,customer_id,' +
    issuer +
    ',registered:erp_customers(name)',
  route: 'finance/invoices',
};
const OPEN = ['issued', 'partial'],
  BILLED = [...OPEN, 'paid'],
  WAIT = ['issued', 'sent', 'ordered', 'partial'];
const MAX_SCAN = 4000,
  PAGE = 250,
  REPORT_ROWS = 50;
const contains = (s, q) =>
  !q ||
  String(s ?? '')
    .toLowerCase()
    .includes(q.trim().toLowerCase());
const inRange = (d, a) => (!a.from || d >= a.from) && (!a.to || d <= a.to);
const party = (r) => r.party || r.registered?.name || null;
const addDays = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const period = (a) => ({ from: a.from || null, to: a.to || null });
const baht = (n) => n / 100;
const match = (values, q) => values.some((s) => contains(s, q));
function boundedList(rows) {
  return { count: rows.length, shown: Math.min(REPORT_ROWS, rows.length), rows: rows.slice(0, REPORT_ROWS) };
}
function bucket(rows, key, value, identity = key) {
  const groups = new Map();
  let sum = 0,
    missing = 0;
  for (const r of rows) {
    const label = key(r) || 'ไม่ระบุ',
      v = value(r);
    const identifier = identity(r) || label;
    const g = groups.get(identifier) || { name: label, count: 0, satang: 0, missing: 0 };
    g.count++;
    if (v == null) {
      g.missing++;
      missing++;
    } else {
      g.satang += satang(v);
      sum += satang(v);
    }
    groups.set(identifier, g);
  }
  return {
    count: rows.length,
    total_baht: baht(sum),
    missing_amounts: missing,
    group_count: groups.size,
    groups: [...groups.values()]
      .sort((a, b) => b.satang - a.satang)
      .slice(0, REPORT_ROWS)
      .map(({ name, count, satang: s, missing }) => ({ name, count, baht: baht(s), missing })),
  };
}
// A complete aggregate or an explicit error. Never present a page subtotal as the whole ledger.
export function reader(db, signal) {
  async function read(table, cols, filter = (q) => q, key = 'id', first = null) {
    const rows = [];
    let last;
    for (;;) {
      const size = first ? Math.min(first, PAGE) : PAGE;
      let q = filter(db.from(table).select(cols)).order(key).limit(size);
      if (last !== undefined) q = q.gt(key, last);
      const { data, error } = await q.abortSignal(signal);
      if (error || !Array.isArray(data)) throw Error('read_failed');
      rows.push(...data);
      if (rows.length > MAX_SCAN) throw Error('narrow_range');
      if (first || data.length < size) return rows;
      last = data.at(-1)[key];
    }
  }
  read.count = async (table, filter) => {
    const { count, error } = await filter(
      db.from(table).select('id', { count: 'exact', head: true }),
    ).abortSignal(signal);
    if (error || !Number.isSafeInteger(count) || count < 0) throw Error('read_failed');
    return count;
  };
  return read;
}
function dateFilter(q, col, a) {
  if (a.from) q = q.gte(col, a.from);
  if (a.to) q = q.lte(col, a.to);
  return q;
}
/* ============================================================ bidding (งานประมูล) — one block
   A bidding job IS a project (migration 0017). search_bids and bid_summary are thin views of erp_projects with its
   bid columns: the records search_projects lists, cited by the same link, so a job is never answered twice.
   Outcome rule and row shape come from erp/bids-data.js (the page ภาพรวมโครงการ reads the same). Read-only.
   Everything for these two tools is between this line and "end bidding"; run() only forwards to runBidTool. */
const bidResult = choice('won', 'lost', 'not_joined', 'pending');
const bidFilters = {
  year: { ...text, description: 'Fiscal year. A number (70) matches every budget of that year; a full label ("70 / งบกองทุน 69") matches only that label.' },
  dept: { ...text, description: 'Department code, e.g. DGR' },
  winner: { ...text, description: 'Company that got the job, e.g. SEI' },
  product: text,
  result: bidResult,
  text,
};
catalog.push(
  tool(
    'search_bids',
    'projects',
    'Bid facts of projects (งานประมูล = โครงการ), largest first: fiscal year, department, product, quantity, unit price, value, company that got the job, runner-up, outcome. Same records as search_projects: name each job once, by its project code. result: won = our company got the job, pending = no outcome yet.',
    bidFilters,
  ),
  tool(
    'bid_summary',
    'projects',
    'Project value and job counts grouped by fiscal year, department, company that got the job, product or outcome. Exact totals of the contract value. Projects cancelled by hand without a bid outcome are left out.',
    { ...bidFilters, group_by: choice('year', 'dept', 'winner', 'product', 'result') },
  ),
);
// Shown with the menu entry ภาพรวมโครงการ. bids/analysis is the key of the former entry งานประมูล: an account that
// had it hidden keeps these tools hidden (nav.js files the old key under projects/analysis).
toolMenus.search_bids = toolMenus.bid_summary = ['projects/analysis', 'bids/analysis'];
const bidText = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
async function runBidTool(name, a, read, cite) {
  const year = a.year ? bidText(a.year).replace(/^ปีงบ(?:ประมาณ)?\s*/, '') : '';
  const [projects, companies] = await Promise.all([
    read(
      'erp_projects',
      'id,code,name,status,company_id,quotation_id,contract_value,fiscal_year_label,fiscal_year,dept_code,dept_name,product,quantity,unit_price,bid_result,winner,runner_up,bid_date',
    ),
    read('erp_company', 'id,code'),
  ]);
  // a project still in planning counts as ours when its quotation was won: only those quotations are looked up
  const ask = [
    ...new Set(
      projects
        .filter((p) => !p.bid_result && p.quotation_id && (p.status === 'planning' || p.status === 'on_hold'))
        .map((p) => p.quotation_id),
    ),
  ];
  const wonQuote = new Set();
  for (let i = 0; i < ask.length; i += 100)
    for (const q of await read('erp_quotations', 'id', (q) =>
      q.in('id', ask.slice(i, i + 100)).eq('status', 'won').is('deleted_at', null),
    ))
      wonQuote.add(q.id);
  const code = new Map(companies.map((c) => [c.id, c.code]));
  const fiscal = new Map(projects.map((p) => [p.id, p.fiscal_year]));
  const rows = projectJobs(projects, {
    companyCode: (p) => code.get(p.company_id) || '',
    quotationStatus: (p) => (wonQuote.has(p.quotation_id) ? 'won' : ''),
  })
    .filter(
      (r) =>
        (!a.result || r.result === a.result) &&
        (!year || (/^\d+$/.test(year) ? fiscal.get(r.id) === Number(year) : r.fiscal_year_label === year)) &&
        (!a.dept || r.dept_code === bidText(a.dept).toUpperCase() || contains(r.dept_name, a.dept)) &&
        contains(r.winner, a.winner) &&
        contains(r.product, a.product) &&
        match([r.job_title, r.code, r.product, r.dept_code, r.dept_name, r.winner, r.runner_up], a.text),
    )
    .sort((x, y) => satang(y.total) - satang(x.total) || String(x.id).localeCompare(String(y.id)));
  const total = baht(rows.reduce((n, r) => n + satang(r.total), 0));
  const filters = Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'group_by'));
  if (name === 'search_bids') {
    const list = boundedList(rows);
    return {
      ...list,
      total_baht: total,
      filters,
      rows: list.rows.map((r) => {
        cite('projects/list', r.id, r.code);
        return {
          code: r.code,
          name: r.job_title,
          fiscal_year_label: r.fiscal_year_label,
          dept_code: r.dept_code,
          dept_name: r.dept_name,
          product: r.product,
          quantity: r.quantity,
          unit_price: r.unit_price,
          winner: r.winner,
          runner_up: r.runner_up,
          result: RESULT_LABEL[r.result],
          bid_date: r.bid_date,
          total_baht: r.total,
        };
      }),
    };
  }
  const group = a.group_by || 'winner';
  const key = {
    year: (r) => r.fiscal_year_label || 'ไม่ระบุปีงบ',
    dept: (r) => r.dept_code || 'ไม่ระบุกรม',
    winner: (r) => r.winner || 'ยังไม่ทราบผู้ได้งาน',
    product: (r) => r.product || 'ไม่ระบุสินค้า',
    result: (r) => RESULT_LABEL[r.result],
  }[group];
  const count = (result) => rows.filter((r) => r.result === result).length;
  const joined = count('won') + count('lost');
  return {
    ...bucket(rows, key, (r) => r.total),
    group_by: group,
    filters,
    results: { won: count('won'), lost: count('lost'), not_joined: count('not_joined'), pending: count('pending') },
    win_rate_percent: joined ? Math.round((count('won') / joined) * 1000) / 10 : null,
    definition:
      'มูลค่างานตามมูลค่าสัญญา (ราคารวม) ที่บันทึกในโครงการ (บาท) · ได้รับงาน = บริษัทของเราได้งาน · รอผล = ยังไม่มีผล ไม่นับในอัตราได้งาน · อัตราได้งานคิดจากงานที่เราเข้าร่วม (ได้รับงาน + ไม่ได้งาน) · โครงการที่ยกเลิกเองโดยไม่มีผลการเสนองานไม่นับ',
  };
}
/* ============================================================ end bidding */
export function createTools({ user, today, read }) {
  const allowed = allowedTools(user);
  const refs = new Map();
  function cite(route, id, label, company) {
    if (!route || !routeAllowed(user, route) || !label || !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)) return;
    const path = route + '/' + id;
    const key = path + '|' + label;
    if (!refs.has(key) && refs.size < 50)
      refs.set(key, { path, label: String(label).slice(0, 100), company: company || '' });
  }
  let companyCache;
  async function companyId(code) {
    if (!code) return null;
    companyCache ??= read('erp_company', 'id,code');
    return (
      (await companyCache).find((r) => String(r.code).toUpperCase() === code.trim().toUpperCase())?.id ?? -1
    );
  }
  async function docs(d, a, options = {}) {
    const cid = await companyId(a.company);
    const extra = options.detail
      ? ',subtotal,vat_amount,vat_rate,vat_mode,discount' + (d === QT ? ',valid_until' : ',shipping')
      : '';
    const rows = await read(d.table, d.cols + extra, (q) => {
      if (d !== INV) q = q.is('deleted_at', null);
      if (cid !== null) q = q.eq('company_id', cid);
      if (a.doc_no) q = q.eq('doc_no', a.doc_no);
      if (a.purchase_type) q = q.eq('purchase_type', a.purchase_type);
      if (options.quoted) q = q.not('status', 'in', '(draft,cancelled)');
      if (options.aging) q = q.in('status', OPEN);
      if (a.status) q = a.status === 'waiting' ? q.in('status', WAIT) : q.eq('status', a.status);
      // Thai printed labels can supersede doc_date. printed_year is the indexed normalized year.
      if (d === QT) {
        if (a.from) q = q.gte('printed_year', Number(a.from.slice(0, 4)));
        if (a.to) q = q.lte('printed_year', Number(a.to.slice(0, 4)));
      } else q = dateFilter(q, 'doc_date', a);
      return q;
    });
    return rows
      .map((r) => ({
        ...r,
        date: d === QT ? documentDate(r) : r.doc_date,
        party: party(r),
        company: r.issuer?.code,
      }))
      .filter(
        (r) =>
          inRange(r.date, a) &&
          contains(r.party, a.customer || a.supplier) &&
          match([r.doc_no, r.title, r.party], a.text),
      )
      .sort(
        (a, b) =>
          String(b.date || '').localeCompare(String(a.date || '')) || a.doc_no.localeCompare(b.doc_no),
      );
  }
  function summary(d, r) {
    cite(d.route, r.id, r.doc_no, r.company);
    const { id, issuer, registered, customer_id, supplier_id, date_label, doc_date, ...rest } = r;
    return d === PO ? { ...rest, total_baht: poBaht(r) } : rest;
  }
  async function run(name, a) {
    const t = allowed.find((t) => t.name === name);
    if (!t) throw Error('not_allowed');
    validate(t, a);
    if (name === 'search_purchase_history') {
      const rows = await read(historyTable, historyListFields, q => filterHistory(q, a), 'id', 50);
      for (const r of rows) cite(HISTORY_ROUTE + '/doc', r.id, r.po || 'ใบประวัติ '+r.report_year, r.buyer);
      // net is baht for every row; a row's own currency / net_foreign / fx_rate describe a foreign order
      return { source:'รายงานจัดซื้อเก่า (ในประเทศและต่างประเทศ)', kind:a.kind || 'all', net_currency:'THB', limit:50, rows };
    }
    if (name === 'search_company_costs' || name === 'company_cost_summary') {
      const year = a.year_be ?? Number(today.slice(0,4))+543;
      const categories = await read('erp_cost_categories','code,name',q=>q,'code');
      const visible = categories.filter(c=>!a.category || c.code===a.category || contains(c.name,a.category));
      const keys = visible.map(c=>c.code);
      const names = new Map(visible.map(c=>[c.code,c.name]));
      const period=q=>{
        q=q.eq('year_be',year).is('deleted_at',null);
        return a.company ? q.eq('company_code',a.company.trim().toUpperCase()) : q;
      };
      const monthly = keys.filter(k=>k!=='donations');
      let rows = monthly.length ? await read('erp_cost_entries','id,year_be,month,company_code,category_code,item,supplier,amount,note',q=>{
        q=period(q).in('category_code',monthly);
        return a.month ? q.eq('month',a.month):q;
      }) : [];
      rows=rows.filter(r=>match([r.item,r.supplier,r.note],a.text));
      const gifts=keys.includes('donations') && !a.month && !a.text ?
        await read('erp_cost_donations','id,company_code,estimate,general,education,reported_remaining',period) : [];
      const meta={year_be:year,month:a.month||null,definition:'เฉพาะหมวดที่บัญชีอ่านได้ ยอดรายเดือนแยกจากเงินบริจาครายปีและเงินออกตามเอกสาร',matched:rows.length};
      if(name==='company_cost_summary') {
        const ranked=groupCosts(rows,r=>r.category_code);
        return {...meta,total_baht:totalCost(rows)/100,category_count:ranked.length,
          by_category:ranked.slice(0,50).map(([c,v])=>({category:names.get(c),baht:v/100})),
          annual_donated_baht:gifts.length?gifts.reduce((n,r)=>n+donationUsed(r),0)/100:null,
          including_recorded_donations_baht:(totalCost(rows)+gifts.reduce((n,r)=>n+donationUsed(r),0))/100};
      }
      const first=rows.slice(0,50);
      return {...meta,rows:first.map(({id,...r})=>({...r,category:names.get(r.category_code)})),
        annual_count:gifts.length,annual_donations:gifts.slice(0,50-first.length).map(({id,...r})=>r)};
    }
    if (name === 'search_bids' || name === 'bid_summary') return runBidTool(name, a, read, cite); // bidding block above
    if (name === 'search_guarantees' || name === 'guarantee_summary') {
      const raw = await read(
        'erp_guarantees',
        'id,company_code,subject,letter_no,agency_code,agency_name,bank,guarantee_type,guarantee_amount,job_value,start_date,end_date,returned,monthly_fee,fiscal_year',
        (q) => {
          q = q.is('deleted_at', null);
          if (a.company) q = q.eq('company_code', a.company.trim().toUpperCase());
          if (a.bank) q = q.eq('bank', a.bank);
          if (a.fiscal_year) q = q.eq('fiscal_year', a.fiscal_year);
          return q;
        },
      );
      const day = parseThaiDate(today);
      const rows = raw
        .map((r) => fromDB(r, day))
        .filter(
          (r) =>
            (!a.status || (a.status === 'active' ? isActive(r) : r.st === a.status)) &&
            match([r.subj, r.lgNo, r.agc, r.agency], a.text),
        );
      const active = rows.filter(isActive);
      if (name === 'guarantee_summary')
        return {
          as_of: today,
          definition: 'ภาระค้ำ = ยังไม่คืนและวันสิ้นสุดตั้งแต่วันนี้ขึ้นไป ใช้ยอดเงินค้ำที่ระบุ',
          count: rows.length,
          amount: lgAmount(rows),
          active_count: active.length,
          active_baht: lgAmount(active),
          active_missing_amount: active.filter((r) => !r.amtLg).length,
          monthly_fees: baht(active.reduce((s, r) => s + satang(r.feeMo), 0)),
          due_within_90: active.filter((r) => r.st === 'warn').length,
          overdue: rows.filter((r) => r.st === 'late' || r.st === 'old').length,
          awaiting_issue: rows.filter((r) => r.st === 'pend').length,
        };
      const list = boundedList(
        rows.sort((a, b) => String(a.db.end_date || '9999').localeCompare(String(b.db.end_date || '9999'))),
      );
      return {
        ...list,
        as_of: today,
        rows: list.rows.map((r) => {
          cite('finance/guarantees', r.id, r.lgNo, r.co);
          return {
            number: r.lgNo,
            subject: r.subj,
            issuer: r.co,
            bank: r.bank,
            agency: r.agLabel,
            end_date: r.db.end_date,
            status: lgLabels[r.st],
            guarantee_baht: r.amtLg,
            job_value: r.amtJob,
          };
        }),
      };
    }
    if (name === 'document_counts') {
      const counts = {};
      await Promise.all(
        domains
          .filter((g) => countPermitted(user, g))
          .map(async (g) => {
            const d = { quotation: QT, purchase: PO, finance: INV }[g];
            const live = (q) => (d === INV ? q : q.is('deleted_at', null));
            if (d === QT && (a.from || a.to)) {
              const dates = await read(d.table, 'id,date_label,doc_date', (q) => {
                q = live(q);
                if (a.from) q = q.gte('printed_year', Number(a.from.slice(0, 4)));
                if (a.to) q = q.lte('printed_year', Number(a.to.slice(0, 4)));
                return q;
              });
              counts[g] = dates.filter((r) => inRange(documentDate(r), a)).length;
            } else counts[g] = await read.count(d.table, (q) => dateFilter(live(q), 'doc_date', a));
          }),
      );
      return {
        period: period(a),
        definition: 'จำนวนใบเสนอราคา ใบสั่งซื้อ และใบแจ้งหนี้ตามสิทธิ์ ทุกสถานะ รวมร่าง ไม่รวมถังขยะ',
        counts,
      };
    }
    if (['get_quotation', 'get_purchase_order'].includes(name)) {
      const d = name === 'get_quotation' ? QT : PO,
        rows = await docs(d, a, { detail: true });
      if (rows.length !== 1)
        return {
          matches: boundedList(rows.slice(0, 50).map((r) => summary(d, r))),
          needs_company: rows.length > 1,
        };
      const lines = await read(
        d.items,
        'id,line_no,description,qty,unit,unit_price,amount',
        (q) => q.eq(d.fk, rows[0].id),
        'line_no',
        51,
      );
      return {
        document: summary(d, rows[0]),
        items: lines.slice(0, 50).map(({ id, ...rest }) => rest),
        more_lines: lines.length > 50,
      };
    }
    if (name === 'search_quotations' || name === 'search_purchase_orders' || name === 'search_invoices') {
      const d = { search_quotations: QT, search_purchase_orders: PO, search_invoices: INV }[name],
        rows = await docs(d, a);
      const list = boundedList(rows);
      return { ...list, rows: list.rows.map((r) => summary(d, r)), period: period(a) };
    }
    if (name === 'quotation_totals' || name === 'purchase_totals') {
      const d = name === 'quotation_totals' ? QT : PO,
        rows = await docs(d, a, { quoted: d === QT }),
        group = a.group_by || 'company';
      const key = (r) =>
        group === 'month'
          ? r.date?.slice(0, 7)
          : ['customer', 'supplier'].includes(group)
            ? r.party
            : r[group];
      return {
        ...bucket(
          rows,
          key,
          (r) => (d === PO ? poBaht(r) : r.total),
          (r) =>
            group === 'customer'
              ? r.customer_id || key(r)
              : group === 'supplier'
                ? r.supplier_id || key(r)
                : key(r),
        ),
        period: period(a),
        group_by: group,
        definition:
          d === QT
            ? 'ยอดรวมบนใบเสนอราคา ไม่รวมร่าง ยกเลิก และถังขยะ'
            : 'ยอดรวมบนใบสั่งซื้อ ไม่รวมถังขยะ แปลงเป็นบาทตามอัตราบนใบ ตามสถานะที่เลือก',
        examples: rows.slice(0, 3).map((r) => summary(d, r).doc_no),
      };
    }
    if (name === 'receivables_aging') {
      const rows = (await docs(INV, a, { aging: true }))
        .map((r) => ({ ...r, out: baht(satang(r.total) - satang(r.paid_amount)), due: r.due_date }))
        .filter((r) => r.out > 0);
      const ag = agingStory(rows, today);
      return {
        as_of: today,
        definition: 'ใบที่ออกแล้วหรือรับบางส่วน ยอดคงเหลือ = รวม − ยอดตัดชำระ วันที่ครบวันนี้และไม่ระบุวันครบไม่ถือว่าเกินกำหนด',
        total_baht: ag.total,
        late_baht: ag.lateSum,
        count: ag.n,
        buckets: ag.labels.map((name, i) => ({ name, count: ag.counts[i], baht: ag.values[i] })),
        customers: bucket(
          rows,
          (r) => r.party,
          (r) => r.out,
          (r) => r.customer_id || r.party,
        ).groups,
        examples: rows.slice(0, 3).map((r) => summary(INV, r).doc_no),
      };
    }
    if (name === 'monthly_finance') {
      const cid = await companyId(a.company),
        bounds = {
          from: a.year + '-01-01',
          to: a.year === Number(today.slice(0, 4)) ? today : a.year + '-12-31',
        };
      const dated =
        (c, filter = (q) => q) =>
        (q) =>
          dateFilter(filter(cid === null ? q : q.eq('company_id', cid)), c, bounds);
      const [i, r, e, p] = await Promise.all([
        read(
          'erp_invoices',
          'id,doc_date,subtotal',
          dated('doc_date', (q) => q.in('status', BILLED)),
        ),
        read('erp_income_cash', 'id,doc_date,amount', dated('doc_date')),
        read('erp_expenses', 'id,doc_date,amount', dated('doc_date')),
        read(
          'erp_expenses',
          'id,paid,paid_date,amount,vat_amount',
          dated('paid_date', (q) => q.eq('paid', true)),
        ),
      ]);
      return {
        period: bounds,
        source_counts: {
          billed_invoices: i.length,
          receipts: r.length,
          booked_expenses: e.length,
          paid_expenses: p.length,
        },
        definition: 'วางบิลก่อน VAT เงินรับตามทะเบียนงาน จ่ายตามวันจ่ายจริงรวม VAT เงินสุทธิ = เงินสดรับ − เงินจ่ายจริง',
        months: monthlyFinance(a.year, i, r, e, p).filter((m) => m.ym <= bounds.to.slice(0, 7)),
        missing_subtotal: i.filter((r) => r.subtotal == null).length,
      };
    }
    if (name === 'search_receipts') {
      const cid = await companyId(a.company);
      const payments = await read('erp_income_cash','id,job_id,job_no,agency,item,doc_date,amount,tax_invoice_text,company_id',
        q => dateFilter(cid === null ? q : q.eq('company_id',cid),'doc_date',a));
      const rows = payments.filter(r=>match([r.job_no,r.agency,r.item,r.tax_invoice_text],a.text))
        .sort((a,b)=>(b.doc_date||'').localeCompare(a.doc_date||''));
      const list = boundedList(rows);
      for (const r of list.rows) cite('finance/income-register',r.job_id,r.job_no||r.item);
      return {...list,period:period(a),basis:'doc_date',total_baht:baht(rows.reduce((sum,r)=>sum+satang(r.amount),0))};
    }
    if (name === 'search_expenses') {
      const col = a.basis || 'doc_date',
        cid = await companyId(a.company);
      const rows = (
        await read(
          'erp_expenses',
          'id,doc_no,doc_date,amount,' +
            issuer +
            ',description,category,vat_amount,paid,paid_date',
          (q) => {
            if (cid !== null) q = q.eq('company_id', cid);
            if (col === 'paid_date') q = q.eq('paid', true);
            return dateFilter(q, col, a);
          },
        )
      )
        .filter((r) => match([r.doc_no, r.description, r.category], a.text))
        .sort((a, b) => String(b[col]).localeCompare(String(a[col])));
      const list = boundedList(rows);
      return {
        ...list,
        period: period(a),
        basis: col,
        rows: list.rows.map(({ id, issuer, ...r }) => {
          cite('finance/expenses', id, r.doc_no, issuer?.code);
          return { ...r, company: issuer?.code };
        }),
        total_baht: baht(
          rows.reduce((n, r) => n + satang(r.amount) + (col === 'paid_date' ? satang(r.vat_amount) : 0), 0),
        ),
      };
    }
    if (name === 'search_projects') {
      const rows = await read(
        'erp_projects',
        'id,code,name,status,start_date,end_date,contract_value,bid_result',
        (q) => (a.status ? q.eq('status', a.status) : q),
      );
      const list = boundedList(rows.filter((r) => match([r.name, r.code], a.text)));
      return {
        ...list,
        rows: list.rows.map(({ id, bid_result, ...r }) => {
          cite('projects/list', id, r.code);
          return bid_result ? { ...r, bid_result: RESULT_LABEL[bid_result] || bid_result } : r;
        }),
      };
    }
    if (name === 'project_profit') {
      const rows = (
        await read(
          'erp_project_summary',
          'project_id,code,name,invoiced,po_cost,import_cost,expense_cost,po_missing_cost_count',
          (q) => q,
          'project_id',
        )
      ).filter((r) => match([r.name, r.code], a.project));
      const list = boundedList(rows);
      return {
        ...list,
        definition: 'ตลอดโครงการ วางบิลก่อน VAT หักต้นทุนซื้อ ขนส่งนำเข้า และค่าใช้จ่ายอื่น',
        rows: list.rows.map(({ project_id, ...r }) => {
          cite('projects/list', project_id, r.code);
          const cost = satang(r.po_cost) + satang(r.import_cost) + satang(r.expense_cost);
          return { ...r, cost: baht(cost), profit: baht(satang(r.invoiced) - cost) };
        }),
      };
    }
    if (name === 'timeline_tasks') {
      const rows = await read('tasks', 'id,title,start_date,end_date,status,progress', (q) => {
        if (a.scope === 'done') q = q.eq('status', 'done');
        if (['late', 'running', 'upcoming'].includes(a.scope)) q = q.neq('status', 'done');
        if (a.scope === 'late') q = q.lt('end_date', today);
        if (a.scope === 'running') q = q.lte('start_date', today).gte('end_date', today);
        if (a.scope === 'upcoming') q = q.gt('start_date', today).lte('start_date', addDays(today, 7));
        return q;
      });
      return {
        as_of: today,
        ...boundedList(
          rows
            .filter((r) => contains(r.title, a.text))
            .sort((a, b) => a.end_date.localeCompare(b.end_date))
            .map(({ id, ...r }) => r),
        ),
      };
    }
    const jobs = name === 'cost_jobs',
      supplier = name === 'lookup_suppliers';
    const table = jobs ? 'erp_cost_reports' : supplier ? 'erp_suppliers' : 'erp_customers';
    const cols = jobs
      ? 'id,company,job_name,customer,cost_date,sales,total_cost,net'
      : 'id,code,name' + (supplier ? ',country' : '');
    const rows = await read(table, cols, (q) =>
      jobs
        ? a.company
          ? q.eq('company', a.company.toUpperCase())
          : q
        : q.is('deleted_at', null).eq('active', true),
    );
    return boundedList(
      rows.filter((r) => match([r.name, r.code, r.job_name, r.customer], a.text)).map(({ id, ...r }) => r),
    );
  }
  return { allowed, run, refs };
}
