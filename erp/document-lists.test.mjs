import assert from 'node:assert/strict';
import { beforeEach, after, test } from 'node:test';
import { registerHooks } from 'node:module';
import { buildMenu } from './nav.js';
import { MILESTONES_ON } from './features.js';
import { filterJobs, LAST_STEP } from './import-tracking.js';
import { projectJobs } from './bids-data.js';
import { registerTotals } from './sales-history-data.js';

// Exercise the actual list builders, permissions and year filters without
// loading the browser client or connecting to a database.
const core = 'data:text/javascript,' + encodeURIComponent(`
  export const sb = {}, h = null, fmt = {today: () => '2026-12-21'};
  export const user = () => sb.profile;
`);
const { sb } = await import(core);
const hook = registerHooks({
  resolve(name, ctx, next) {
    if (name === './core.js') return { url: core, shortCircuit: true };
    return next(name, ctx);
  },
});
const { menuCountUnit, readMenuCount, isLazyMenuCount } = await import('./document-lists.js');
hook.deregister();

const storage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
const saved = new Map();
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: key => saved.get(key) } });
after(() => {
  if (storage) Object.defineProperty(globalThis, 'sessionStorage', storage);
  else delete globalThis.sessionStorage;
});

const calls = [];
let rows;
beforeEach(() => {
  calls.length = 0;
  saved.clear();
  rows = {};
  sb.profile = { role: 'admin' };
  sb.from = table => ({
    select(fields, options) {
      assert.deepEqual(options, { head: true, count: 'exact' });
      calls.push({ table, fields });
      const tests = [];
      return {
        eq(k, v) { tests.push(r => r[k] === v); return this; },
        neq(k, v) { tests.push(r => r[k] != null && r[k] !== v); return this; },
        is(k, v) { tests.push(r => r[k] === v); return this; },
        not(k, op, v) { assert.equal(op, 'is'); tests.push(r => r[k] !== v); return this; },
        in(k, vs) { tests.push(r => vs.includes(r[k])); return this; },
        or(expr) {
          const terms = expr.split(',').map(term => {
            const [key, op] = term.split('.');
            if (term === key + '.is.null') return r => r[key] === null;
            if (term === key + '.not.is.null') return r => r[key] != null;
            assert.equal(op, 'neq');
            return r => r[key] != null && String(r[key]) !== term.split('.')[2];
          });
          tests.push(r => terms.some(f => f(r)));
          return this;
        },
        then(resolve) {
          const data = rows[table];
          resolve(Array.isArray(data) ? { count: data.filter(r => tests.every(f => f(r))).length } : data || { count: null });
        },
      };
    },
  });
});

test('only new register and explicit KPI counts are lazy, and menu setup never reads rows', () => {
  const old = [
    'finance/guarantees', 'quotation/requests', 'quotation/drafts', 'quotation/quotes', 'quotation/legacy', 'quotation/trash',
    'quotation-purchase/domestic', 'quotation-purchase/import', 'quotation-purchase/domestic-receive',
    'quotation-purchase/import-receive', 'quotation-purchase/receive', 'purchase/shipments', 'quotation-purchase/trash',
  ];
  for (const route of old) {
    assert.ok(menuCountUnit(route), route);
    assert.equal(isLazyMenuCount(route), false, route);
  }
  const skip = ['quotation/create', 'quotation/settings', 'quotation-purchase/create', 'quotation-purchase/settings',
    'quotation-purchase/import-create', 'purchase/simulate', 'finance/company-costs', 'finance/profit', 'admin/backup'];
  for (const group of buildMenu(sb.profile).filter(g => !g.single)) {
    for (const { route } of group.items) {
      assert.equal(Boolean(menuCountUnit(route)), !skip.includes(route), route);
      assert.equal(isLazyMenuCount(route), !skip.includes(route) && !old.includes(route), route);
    }
  }
  assert.equal(isLazyMenuCount('projects/milestones'), MILESTONES_ON);
  assert.equal(isLazyMenuCount('missing'), false);
  assert.deepEqual(calls, []);
});

test('unavailable and hidden routes never issue a count request', async () => {
  sb.profile = null;
  assert.equal(await readMenuCount('sales/products'), null);
  sb.profile = {role:'staff', menu_groups:['purchase', 'settings'], menu_hidden:['quotation-purchase/history']};
  for (const route of ['admin/doc-types', 'admin/access-log', 'quotation-purchase/import-history',
    'quotation-purchase/history-overview', 'finance/invoices', 'quotation/quotes', 'admin/backup', 'missing']) {
    assert.equal(await readMenuCount(route), null, route);
  }
  assert.equal(calls.length, 0);
  rows.erp_users = [{active:true}, {active:false}];
  assert.equal(await readMenuCount('admin/users'), 2);
});

test('purchase history shares the same in-flight count per type and user, across all report years', async () => {
  rows.erp_purchase_history = [{kind:'domestic', report_year:2568}, {kind:'domestic', report_year:2569}, {kind:'import'}];
  const history = 'quotation-purchase/history', overseas = 'quotation-purchase/import-history';
  assert.equal(menuCountUnit(history), 'ใบ');
  assert.deepEqual(await Promise.all([history, history+'-overview', overseas, overseas+'-overview'].map(readMenuCount)), [2,2,1,1]);
  assert.equal(calls.length, 2);
  rows.erp_purchase_history.push({kind:'import'});
  const a = readMenuCount(overseas);
  sb.profile = {role:'staff'};
  assert.deepEqual(await Promise.all([a, readMenuCount(overseas)]), [2,2]);
  assert.equal(calls.length, 4);
});

test('tracking includes unconfirmed jobs, but not arrivals, cancellations or trash', async () => {
  const open = [
    {state:'active',step:1}, {state:'unconfirmed',step:null}, {state:'active',step:LAST_STEP},
    {state:'cancelled',step:2}, {state:'cancelled',step:null},
  ];
  rows.erp_import_jobs = [...open.map(r => ({...r,deleted_at:null})), {state:'active',step:1,deleted_at:'removed'}];
  assert.equal(menuCountUnit('purchase/tracking'), 'งาน');
  assert.equal(await readMenuCount('purchase/tracking'), filterJobs(open).length);
});

test('project analysis excludes manual cancellations only, list includes all statuses', async () => {
  rows.erp_projects = [{status:'planning',bid_result:null}, {status:'cancelled',bid_result:null},
    {status:'cancelled',bid_result:'lost'}, {status:'cancelled',bid_result:'not_joined'}];
  assert.equal(await readMenuCount('projects/list'), 4);
  assert.equal(await readMenuCount('projects/analysis'), projectJobs(rows.erp_projects).length);
});

test('sales uses the non-intercompany bill KPI, income counts undeleted jobs across fiscal years', async () => {
  const sales = [{intercompany:false}, {intercompany:true}, {intercompany:false,amount_total:'0'}];
  rows.erp_sales_history = [...sales.map(r => ({...r,deleted_at:null})), {intercompany:false,deleted_at:'removed'}];
  rows.erp_income_jobs = [{deleted_at:null,fiscal_year:2568}, {deleted_at:null,fiscal_year:null}, {deleted_at:'removed'}];
  assert.equal(await readMenuCount('finance/sales-history'), registerTotals(sales, true).count);
  assert.equal(await readMenuCount('finance/income-register'), 2);
  assert.equal(menuCountUnit('finance/sales-history'), 'บิล');
  assert.equal(menuCountUnit('finance/income-register'), 'งาน');
});

test('only registers that load the latest 500 are capped, inactive master rows still count', async () => {
  const many = Array(612).fill({active:false, deleted_at:null});
  for (const [route, table, unit, count] of [
    ['projects/list','erp_projects','โครงการ',500],
    ['finance/invoices','erp_invoices','ใบ',500],
    ['finance/expenses','erp_expenses','รายการ',500],
    ['sales/customers','erp_customers','ราย',500],
    ['sales/products','erp_products','รายการ',500],
    ['purchase/suppliers','erp_suppliers','ราย',612],
    ['quotation/company','erp_company','บริษัท',612],
    ['admin/users','erp_users','บัญชี',500],
    ['admin/access-log','erp_access_log','รายการ',612],
  ]) {
    rows[table] = many;
    assert.equal(menuCountUnit(route), unit, route);
    assert.equal(await readMenuCount(route), count, route);
    assert.deepEqual(calls.at(-1), { table, fields:'id' });
  }
  for (const [route, table] of [['sales/customers','erp_customers'], ['sales/products','erp_products'], ['purchase/suppliers','erp_suppliers']]) {
    rows[table] = [{active:false, deleted_at:null}, {active:true, deleted_at:'removed'}];
    assert.equal(await readMenuCount(route), 1, route);
  }
  rows.erp_doc_types = [{scope:'project',active:false}, {scope:'po'}];
  assert.equal(await readMenuCount('admin/doc-types'), 1);
  assert.equal(menuCountUnit('admin/doc-types'), 'หมวด');
});

test('existing PO badges retain type, waiting statuses, trash, remembered year and fallback', async () => {
  const base = {purchase_type:'import',status:'issued',deleted_at:null,printed_year:2026};
  rows.erp_purchase_orders = [base, {...base,status:'draft'}, {...base,deleted_at:'removed'},
    {...base,printed_year:null}, {...base,printed_year:2025}, {...base,printed_year:2025,purchase_type:'domestic'}];
  const route = 'quotation-purchase/import-receive';
  assert.equal(await readMenuCount('quotation-purchase/import'), 2);
  assert.equal(await readMenuCount('quotation-purchase/trash'), 1);
  assert.equal(await readMenuCount('quotation-purchase/domestic-receive'), 1);
  assert.equal(await readMenuCount(route), 1);
  for (const [year, expected] of [['all',3], ['unknown',1], ['2024',0]]) {
    saved.set('erp:document-year:' + route, year);
    assert.equal(await readMenuCount(route), expected);
  }
});

test('archive badge still combines the two sources before falling back to all years', async () => {
  rows.erp_quotation_legacy_rows = [{printed_year:2025}];
  rows.erp_quotation_archives = [{printed_year:2026}];
  assert.equal(await readMenuCount('quotation/legacy'), 1);
  saved.set('erp:document-year:quotation/legacy', 'all');
  assert.equal(await readMenuCount('quotation/legacy'), 2);
});

test('failed or missing counts never masquerade as zero, and retry starts fresh', async () => {
  const route = 'quotation-purchase/history';
  rows.erp_purchase_history = { error: new Error('failed') };
  await assert.rejects(readMenuCount(route), /failed/);
  for (const count of [null, -1, 0.5]) {
    rows.erp_purchase_history = { count };
    await assert.rejects(readMenuCount(route), /Missing list count/);
  }
  rows.erp_purchase_history = [];
  assert.equal(await readMenuCount(route), 0);
});
