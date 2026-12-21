import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMenu, routeAllowed } from './nav.js';
import { canOpen, menuMatches, normalizeSearch, searchRecords } from './global-search-data.js';

const all = () => true;
const id = '91d3fe73-4ecc-4d63-a9e4-2acb528aea78';
const sample = { id, name: 'ตัวอย่าง', code: 'AA', doc_no: 'AA-05', purchase_type: 'domestic' };
function mock(data = () => ({ data: [sample] })) {
  const calls = [];
  return { calls, from(table) {
    const entry = { table };
    calls.push(entry);
    const q = { abortSignal(signal) { entry.signal = signal; return data(entry); } };
    for (const key of ['select','ilike','order','is','in','neq','limit']) {
      q[key] = (...args) => { entry[key] = args; return q; };
    }
    return q;
  } };
}
const find = (db, visible = all, term = 'AA', signal = new AbortController().signal) =>
  searchRecords(db, term, visible, signal);

test('Thai and English menu terms, no hidden group, no disabled rights', () => {
  const groups = buildMenu({ role: 'admin' });
  for (const [term, path] of [['ใบเสนอราคา','quotation/quotes'], ['PROJECT','projects/list'],
    ['invoice','finance/invoices'], ['PO','quotation-purchase/domestic'], ['customer','sales/customers']]) {
    assert.ok(menuMatches(groups, term, all).some(hit => hit.route === path));
    assert.ok(!menuMatches(groups, term, route => route !== path).some(hit => hit.route === path));
  }
  assert.deepEqual(menuMatches(groups,'insights',all), []);
  assert.deepEqual(menuMatches(groups,'วิเคราะห์และพยากรณ์',all), []);
  assert.equal(canOpen({ route: 'insights/overview' }, all), false);
  assert.equal(menuMatches(groups,'',all).length, 6);
  assert.ok(menuMatches(groups,'า',all).length <= 10);
});

test('no database queries without permission, including missing detail or list rights', async () => {
  for (const visible of [() => false, route => ['sales/quotations','purchase/orders'].includes(route),
    route => ['quotation/quotes','quotation-purchase/import'].includes(route)]) {
    const db = mock();
    assert.deepEqual(await find(db, visible), { hits: [], failed: [] });
    assert.equal(db.calls.length, 0);
  }
  const db = mock();
  await find(db, path => routeAllowed({role:'staff',menu_groups:['finance','purchase'],
    menu_hidden:['quotation-purchase/import']}, path));
  assert.deepEqual(db.calls.map(c => c.table), ['erp_invoices']);
});

test('one link per record, direct paths, bounded requests and exclusion of trash', async () => {
  const db = mock();
  const { hits, failed } = await find(db);
  assert.deepEqual(failed, []);
  assert.deepEqual(hits.map(h => h.route), ['sales/customers','projects/list','sales/quotations','purchase/orders',
    'finance/invoices','purchase/suppliers','sales/products'].map(route => route + '/' + id));
  assert.equal(db.calls.length, 13);
  for (const call of db.calls) {
    assert.deepEqual(call.limit, [4]);
    assert.ok(call.signal instanceof AbortSignal);
    assert.ok(!call.select[0].includes('*'));
    if (!['erp_invoices','erp_projects'].includes(call.table)) assert.deepEqual(call.is, ['deleted_at',null]);
  }
  for (const result of hits) assert.equal(canOpen(result, () => false), false);
});

test('PO kind and quote draft restrictions apply before dispatch and on results', async () => {
  const permitted = r => !['quotation-purchase/domestic','quotation/drafts'].includes(r);
  const db = mock(() => ({ data: [{ ...sample, status: 'draft' }] }));
  const { hits } = await find(db, permitted);
  assert.deepEqual(db.calls.find(c => c.table === 'erp_purchase_orders').in, ['purchase_type',['import']]);
  assert.deepEqual(db.calls.find(c => c.table === 'erp_quotations').neq, ['status','draft']);
  assert.ok(!hits.some(h => /orders|quotations/.test(h.route)));
  const other = mock(() => ({ data: [{ ...sample, purchase_type:'import' }] }));
  const po = (await find(other, permitted)).hits.find(h => h.route.startsWith('purchase/orders/'));
  assert.equal(po.type, 'ใบสั่งซื้อต่างประเทศ');
  assert.equal(canOpen(po, route => route !== 'quotation-purchase/import'), false);
});

test('no wildcard-only queries, LIKE specials escaped, expression syntax stays a literal filter value', async () => {
  const db = mock();
  for (const term of ['', '   ', 'a','***','a*','%_%','a\nb']) await find(db, all, term);
  assert.equal(db.calls.length, 0);
  const phrase = 'Thai%_\\,name.eq.test)&or=(id.gt.0';
  const { failed } = await find(db, all, phrase);
  assert.deepEqual(failed, []);
  for (const call of db.calls) assert.equal(call.ilike[1], '%Thai\\%\\_\\\\,name.eq.test)&or=(id.gt.0%');
  assert.equal(normalizeSearch('x'.repeat(100)).length, 80);
});

test('one section can fail without exposing error details or losing other results', async () => {
  const db = mock(c => {
    if (c.table === 'erp_projects') throw Error('private server error');
    if (c.table === 'erp_customers') return { error: 'private server error' };
    return { data: [sample] };
  });
  const { hits, failed } = await find(db);
  assert.deepEqual(failed, ['ลูกค้า','โครงการ']);
  assert.equal(hits.length, 5);
});

test('reject malformed IDs and cap each category after combining columns', async () => {
  const db = mock(() => ({ data: [{ ...sample, id: '../new' }, ...Array.from({length: 8}, (_,i) =>
    ({ ...sample, id: id.slice(0,-1) + i }))] }));
  const { hits } = await find(db);
  assert.equal(hits.length, 28);
  assert.ok(!hits.some(hit => hit.route.includes('..')));
});

test('aborting stops queued work and discards even successful late responses', async () => {
  const ctrl = new AbortController();
  const db = mock();
  const pending = find(db, all, 'slow', ctrl.signal);
  assert.equal(db.calls.length, 4);
  ctrl.abort();
  assert.deepEqual(await pending, { hits: [], failed: [] });
  await find(db, all, 'slow', ctrl.signal);
  assert.equal(db.calls.length, 4);
});

test('permission removal while awaiting a response drops the hits and stops queued queries', async () => {
  let allowed = true;
  const db = mock();
  const pending = find(db, () => allowed);
  allowed = false;
  assert.deepEqual(await pending, { hits: [], failed: [] });
  assert.equal(db.calls.length, 4);
});
