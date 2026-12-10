// Price breakdown: price math, row mapping, the Supabase adapter and the workbook importer.
// All names and numbers here are invented.
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {
  PRICE_ROUTE, IMAGE_FUNCTION, IMAGE_PLACEHOLDER, isDriveId, num, pctChange, pctState, referencePrice, itemsTotal, perSet, contractCheck,
  splitItemSpec, joinItemSpec, contractRowRenames, applyRowText, rowIdentity, jobNames, catalogAliases, mergeRowRequest, priceRowGroups, editItemText, roundPrice, stamp, stampToIso, fromDb, toDb, cleanNumber, pageRole, TABLES,
  skuFamily, nameLikeness, mergeClashYears, rankMergeTargets,
} from './price-data.js';
import { createPriceApi } from './price-api.js';
import { buildMenu, menuCatalog, routeAllowed } from './nav.js';
import { buildImport, driveId, reportText, sheetRows } from '../tools/import-price-breakdown.mjs';

/* ------------------------------------------------------------------ price math */
test('num reads sheet cells: commas, blanks and text', () => {
  assert.equal(num('1,200.50'), 1200.5);
  assert.equal(num(75), 75);
  assert.equal(num(''), 0);
  assert.equal(num(null), 0);
  assert.equal(num('ไม่มี'), 0);
});

test('percent change against the reference price', () => {
  assert.equal(pctChange(63000, 60000), 5);
  assert.equal(pctChange(57000, 60000), -5);
  assert.equal(pctChange('66,000', '60,000'), 10);
  assert.equal(pctChange(100, 0), null);
  assert.equal(pctChange(100, ''), null);
  assert.deepEqual(pctState(63000, 60000), { kind: 'up', pct: 5 });
  assert.equal(pctState(30000, 90000).kind, 'down');
  assert.ok(Math.abs(pctState(30000, 90000).pct + 66.6667) < 0.001);
  assert.equal(pctState(100, 0).kind, 'none');
  // under 0.05 % counts as the same price
  assert.equal(pctState(100000, 100000).kind, 'same');
  assert.equal(pctState(100040, 100000).kind, 'same');
  assert.equal(pctState(100050, 100000).kind, 'up');
  assert.equal(pctState(99950, 100000).kind, 'down');
});

test('the reference is the nearest column to the left that has a price', () => {
  assert.equal(referencePrice([60000, 63000, 65000], 2), 63000);
  assert.equal(referencePrice([60000, 0, 65000], 2), 60000);
  assert.equal(referencePrice([60000, '', '65,000'], 2), 60000);
  assert.equal(referencePrice([0, 0, 65000], 2), 0);
  assert.equal(referencePrice([60000], 0), 0);
});

test('totals: sum of the lines, average per set', () => {
  const items = [{ price_total: 600000 }, { price_total: '100,000' }, { price_total: '' }, { price_total: 250000.5 }];
  assert.equal(itemsTotal(items), 950000.5);
  assert.equal(itemsTotal([]), 0);
  assert.equal(itemsTotal(null), 0);
  assert.equal(perSet(950000, 10), 95000);
  assert.equal(perSet(950000, ''), 950000);
  assert.equal(perSet(950000, 0), 950000);
  // 2567: 2,000,000 for 20 sets against 2566: 950,000 for 10 sets → +5.26 % per set, not +110 %
  assert.ok(Math.abs(pctChange(perSet(2000000, 20), perSet(950000, 10)) - 5.2632) < 0.001);
});

test('does the breakdown add up to the sale amount', () => {
  const lines = [{ price_total: 500000 }, { price_total: 330000 }];
  assert.deepEqual(contractCheck({ sale_total: 830000, status: 'ได้งาน' }, lines), { k: 'ok', why: 'match', sum: 830000, diff: 0 });
  assert.deepEqual(contractCheck({ sale_total: 830000.4, status: 'ได้งาน' }, lines).k, 'ok');   // under 1 baht
  assert.deepEqual(contractCheck({ sale_total: 840000, status: 'ได้งาน' }, lines), { k: 'bad', why: 'short', sum: 830000, diff: -10000 });
  assert.deepEqual(contractCheck({ sale_total: 820000, status: 'ส่งมอบแล้ว' }, lines), { k: 'bad', why: 'over', sum: 830000, diff: 10000 });
  assert.deepEqual(contractCheck({ sale_total: 840000 }, []), { k: 'none', why: 'no_items', sum: 0, diff: -840000 });
  // a plan or a quotation without a sale amount is "not priced yet", a won job without one is wrong
  assert.equal(contractCheck({ sale_total: '', status: 'แผนราคา' }, lines).why, 'no_sale');
  assert.equal(contractCheck({ sale_total: '', status: 'เสนอราคา' }, lines).k, 'none');
  assert.equal(contractCheck({ sale_total: '', status: 'ได้งาน' }, lines).why, 'over');
});

test('a suggested price is rounded to 10 baht from 1,000 baht up', () => {
  assert.equal(roundPrice(66154.4), 66150);
  assert.equal(roundPrice(66155), 66160);
  assert.equal(roundPrice(999.994), 999.99);
  assert.equal(roundPrice(12.345), 12.35);
});

/* ------------------------------------------------------------------ rows */
test('timestamps: sheet text ↔ database', () => {
  assert.equal(stampToIso('2569-01-10 09:00:00'), '2026-01-10T09:00:00+07:00');
  assert.equal(stampToIso('2026-1-5 9:07'), '2026-01-05T09:07:00+07:00');
  assert.equal(stampToIso('2569-12-06'), '2026-12-06T00:00:00+07:00');
  assert.equal(stampToIso('26 เม.ย. 65'), '');
  assert.equal(stampToIso(''), '');
  assert.equal(stampToIso('2569-13-40 09:00:00'), '');
  assert.equal(stamp('2026-01-10T02:00:00Z'), '2569-01-10 09:00:00');
  assert.equal(stamp('2026-12-31T18:30:05+00:00'), '2570-01-01 01:30:05');
  assert.equal(stamp(null), '');
  assert.equal(stamp(stampToIso('2569-01-10 09:00:00')), '2569-01-10 09:00:00');
});

test('numbers for the database', () => {
  assert.equal(cleanNumber('1,200.50'), 1200.5);
  assert.equal(cleanNumber(' 8 '), 8);
  assert.equal(cleanNumber(''), null);
  assert.equal(cleanNumber(null), null);
  assert.equal(cleanNumber('50 เมตร'), null);
  assert.equal(cleanNumber('-3'), -3);
  assert.equal(cleanNumber(NaN), null);
  assert.equal(cleanNumber(0), 0);
});

test('page rows ↔ database rows', () => {
  const db = { id: 'IT00001', contract_id: 'C0001', seq: 2, item_group: 'อุปกรณ์', catalog_code: 'I001', name: 'TEST หัววัด', spec: null, unit: 'ชุด',
    qty: '8', cost_unit: null, price_unit: 65000, price_total: '520000.00', note: '' };
  const page = fromDb('Items', db);
  assert.deepEqual(page, { id: 'IT00001', contract_id: 'C0001', group: 'อุปกรณ์', catalog_code: 'I001', name: 'TEST หัววัด', spec: '', unit: 'ชุด', note: '',
    seq: 2, qty: 8, cost_unit: '', price_unit: 65000, price_total: 520000 });
  // a view-only account gets no cost_unit from the database: the page sees a blank
  const { cost_unit: _c, ...noCost } = db;
  assert.equal(fromDb('Items', noCost).cost_unit, '');
  assert.deepEqual(toDb('Items', { group: 'ก', name: 'TEST', qty: '1,000', price_unit: '', price_total: 'abc', extra: 1, _row: 5 }),
    { item_group: 'ก', name: 'TEST', qty: 1000, price_unit: null, price_total: null });
  // only the keys that were sent: a missing key stays as it is in the database
  assert.deepEqual(toDb('Contracts', { id: 'C0001', note: null }), { id: 'C0001', note: '' });
  assert.ok(!('created_at' in toDb('Contracts', { id: 'C0001', created_at: '2569-01-10 09:00:00', updated_by: 'x' })));
  assert.equal(fromDb('Catalog', { code: 'I001', active: false }).active, 'N');
  assert.equal(fromDb('Catalog', { code: 'I001', active: true }).active, 'Y');
  assert.equal(toDb('Catalog', { active: 'N' }).active, false);
  assert.equal(toDb('Catalog', { active: '' }).active, true);
  assert.deepEqual(toDb('Lists', { type: 'product', value: 'PT', label: 'TEST', group: 'SEBA', sort: '3' }), { type: 'product', value: 'PT', label: 'TEST', list_group: 'SEBA', sort: 3 });
  assert.equal(fromDb('Contracts', { id: 'C0001', sale_total: null, updated_at: '2026-01-10T02:00:00Z', updated_by: 'TEST' }).updated_at, '2569-01-10 09:00:00');
  assert.equal(fromDb('Serials', { id: 'SN00001', lat: '13.5' }).lat, '13.5');
  assert.equal(TABLES.Serials.text.length + TABLES.Serials.number.length, 26);
});

test('roles and the menu right', () => {
  assert.equal(pageRole('admin'), 'admin');
  assert.equal(pageRole('manager'), 'admin');
  assert.equal(pageRole('staff'), 'editor');
  assert.equal(pageRole('viewer'), 'viewer');
  assert.equal(pageRole(undefined), 'viewer');
  assert.equal(IMAGE_FUNCTION, 'erp-price-image');
  assert.equal(isDriveId('1AbCdEfGhIjKlMnOpQrStUvWxYz012345'), true);
  assert.equal(isDriveId('catalog/I001.jpg'), false);
  assert.equal(isDriveId(''), false);
  const staff = { role: 'staff', active: true, menu_groups: null, menu_hidden: null };
  assert.equal(routeAllowed(staff, PRICE_ROUTE), true);
  assert.equal(routeAllowed(staff, PRICE_ROUTE + '/contract/C0001'), true);
  assert.equal(routeAllowed({ ...staff, menu_hidden: [PRICE_ROUTE] }, PRICE_ROUTE), false);
  assert.equal(routeAllowed({ ...staff, menu_hidden: [PRICE_ROUTE] }, PRICE_ROUTE + '/compare/PT'), false);
  assert.equal(routeAllowed({ ...staff, menu_groups: ['finance'] }, PRICE_ROUTE), false);
  // its own main menu, right after the quotation group; the right still comes from the quotation group
  const keys = buildMenu(staff).map((g) => g.key);
  assert.equal(keys[keys.indexOf('quotation') + 1], 'price');
  assert.ok(buildMenu(staff).find((g) => g.key === 'price').items.some((i) => i.route === PRICE_ROUTE));
  assert.ok(!buildMenu(staff).find((g) => g.key === 'quotation').items.some((i) => i.route === PRICE_ROUTE));
  assert.ok(!buildMenu({ ...staff, menu_hidden: [PRICE_ROUTE] }).some((g) => (g.items || []).some((i) => i.route === PRICE_ROUTE)));
  assert.ok(!buildMenu({ ...staff, menu_groups: ['finance'] }).some((g) => g.key === 'price'));
  assert.ok(buildMenu({ ...staff, menu_groups: ['quotation'] }).some((g) => g.key === 'price'));
  assert.ok(menuCatalog().find((g) => g.key === 'quotation').items.some((i) => i.route === PRICE_ROUTE));
});

/* ------------------------------------------------------------------ the adapter (a Supabase double) */
const DRIVE_A = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345', DRIVE_B = '1ZyXwVuTsRqPoNmLkJiHgFeDcBa987654';
const tick = () => new Promise((r) => setTimeout(r, 5));
function fakeCaches() {
  const kept = new Map();
  return { kept, async open(name) { return {
    async match(key) { return kept.has(name + '|' + key) ? new Response(kept.get(name + '|' + key)) : undefined; },
    async put(key, res) { kept.set(name + '|' + key, await res.blob()); },
    async delete(key) { return kept.delete(name + '|' + key); },
  }; } };
}
function fakeSupabase({ rpc = {}, rows = {}, fn = null } = {}) {
  const calls = [];
  const sb = {
    calls,
    async rpc(fn, args) { calls.push(['rpc', fn, args]); if (!rpc[fn]) return { data: null, error: { message: 'no ' + fn } }; return { data: rpc[fn](args), error: null }; },
    from(table) {
      const q = { table, op: 'select', filters: [] };
      const done = () => { calls.push(['table', table, q.op, q.body, q.filters, q.opts]); return { data: q.op === 'select' ? (rows[table] || null) : null, error: null }; };
      const chain = {
        select() { return chain; }, upsert(body, opts) { q.op = 'upsert'; q.body = body; q.opts = opts; return chain; },
        update(body) { q.op = 'update'; q.body = body; return chain; }, delete() { q.op = 'delete'; return chain; },
        eq(k, v) { q.filters.push([k, v]); return chain; }, maybeSingle() { return Promise.resolve(done()); },
        then(resolve, reject) { return Promise.resolve(done()).then(resolve, reject); },
      };
      return chain;
    },
    functions: { async invoke(name, { body }) {
      calls.push(['fn', name, body]);
      const out = fn ? await fn(body) : { error: 'no function' };
      if (out && out.error) return { data: null, error: { message: 'non-2xx', context: { json: async () => out.error } } };
      return { data: out, error: null };
    } },
  };
  return sb;
}

test('adapter: bootstrap gives the page the sheet shape', async () => {
  const sb = fakeSupabase({ rpc: { erp_price_bootstrap: () => ({
    contracts: [{ id: 'C0001', brand: 'TEST', qty: 10, sale_total: 950000, created_at: '2026-01-10T02:00:00Z', updated_at: '2026-01-10T02:00:00Z', updated_by: 'TEST' }],
    items: [{ id: 'IT00001', contract_id: 'C0001', seq: 1, item_group: 'ก', name: 'TEST', price_total: 950000 }],
    serials: [], catalog: [{ code: 'I001', name: 'TEST', active: true, image: DRIVE_A }, { code: 'I002', name: 'TEST 2', active: false, image: '' }],
    lists: [{ type: 'product', value: 'PT', label: 'TEST', list_group: 'SEBA', sort: 1 }], write: true }) } });
  const api = createPriceApi(sb, { cacheStore: null });
  const res = await api.call('bootstrap');
  assert.equal(res.write, true);
  assert.deepEqual(Object.keys(res.tables), ['Contracts', 'Items', 'Serials', 'Catalog', 'Lists', 'Users']);
  assert.equal(res.tables.Contracts[0].updated_at, '2569-01-10 09:00:00');
  assert.equal(res.tables.Items[0].group, 'ก');
  assert.equal(res.tables.Lists[0].group, 'SEBA');
  assert.equal(res.tables.Catalog[0].image, DRIVE_A);
  assert.equal(res.tables.Catalog[1].active, 'N');
  // no picture is fetched until a screen asks for it
  assert.ok(!sb.calls.some((c) => c[0] === 'fn'));
});

test('adapter: saving a job sends database columns and returns page rows', async () => {
  const sb = fakeSupabase({ rpc: { erp_price_save_contract: (a) => ({ contract: { ...a.p_contract, id: a.p_contract.id || 'C0007', updated_at: '2026-01-10T02:00:00Z' },
    items: (a.p_items || []).map((it, i) => ({ ...it, id: 'IT0010' + i, contract_id: 'C0007', seq: i + 1 })) }) } });
  const api = createPriceApi(sb);
  const res = await api.call('saveContract', { contract: { brand: 'TEST', qty: '10', sale_total: '1,000', created_at: '2569-01-10 09:00:00' },
    items: [{ group: 'ก', name: 'TEST', qty: 10, price_unit: '100', price_total: 1000, _row: 3 }] });
  const sent = sb.calls[0][2];
  assert.deepEqual(sent.p_contract, { id: '', brand: 'TEST', qty: 10, sale_total: 1000 });
  assert.deepEqual(sent.p_items, [{ item_group: 'ก', name: 'TEST', qty: 10, price_unit: 100, price_total: 1000 }]);
  assert.equal(res.contract.id, 'C0007');
  assert.equal(res.items[0].group, 'ก');
  assert.equal(res.items[0].id, 'IT00100');
  // header only: the lines are left alone
  await api.call('saveContract', { contract: { id: 'C0007', note: 'x' } });
  assert.equal(sb.calls[1][2].p_items, null);
});

test('adapter: a save carries the time the page last saw; a save over a newer save of another person is refused in Thai', async () => {
  let clock = 0;
  const sb = fakeSupabase({ rpc: {
    erp_price_bootstrap: () => ({ contracts: [{ id: 'C0001', updated_at: '2026-01-10T02:00:00.123456+00:00' }], items: [], serials: [], catalog: [], lists: [], write: true }),
    erp_price_save_contract: (a) => ({ contract: { ...a.p_contract, id: a.p_contract.id || 'C0002', updated_at: 'T' + ++clock }, items: [] }),
    erp_price_delete_contract: () => null } });
  const api = createPriceApi(sb);
  const expected = () => sb.calls.filter((c) => c[1] === 'erp_price_save_contract').at(-1)[2].p_expected;
  await assert.rejects(api.call('saveContract', {contract:{id:'C0001',note:'x'}}), /โหลดหน้าใหม่/);
  await api.call('bootstrap');
  await api.call('saveContract', { contract: { id: 'C0001', note: 'x' } });
  assert.equal(expected(), '2026-01-10T02:00:00.123456+00:00');
  await api.call('saveContract', { contract: { id: 'C0001', note: 'y' } });
  assert.equal(expected(), 'T1');   // the time its own last save returned
  await api.call('saveContract', { contract: { brand: 'TEST' } });
  assert.equal(expected(), null);   // a new job
  await api.call('saveContract', { contract: { id: 'C0002', note: 'z' } });
  assert.equal(expected(), 'T3');
  await api.call('deleteContract', { id: 'C0002' });
  await assert.rejects(api.call('saveContract', {contract:{id:'C0002',note:'z'}}), /โหลดหน้าใหม่/);
  sb.rpc = async () => ({ data: null, error: { message: 'changed_elsewhere', hint: 'saved by TEST ผู้จัดการ' } });
  await assert.rejects(api.call('saveContract', { contract: { id: 'C0001', note: 'late' } }), /ถูกบันทึกโดย TEST ผู้จัดการไปก่อนแล้ว.*โหลดหน้าใหม่/);
});

test('adapter: lists, catalog, lines in place, deletes', async () => {
  const sb = fakeSupabase({ rpc: { erp_price_save_catalog: (a) => a.p_rows.map((r, i) => ({ active: true, ...r, code: r.code || 'I10' + i })), erp_price_delete_catalog: () => null,
    erp_price_delete_contract: () => null, erp_price_save_serials: (a) => a.p_rows.map((r, i) => ({ ...r, id: 'SN0000' + i, contract_id: a.p_contract_id, seq: i + 1 })) } });
  const api = createPriceApi(sb, { autoSku: (name) => 'SKU-' + name });
  await api.call('saveRows', { table: 'Lists', rows: [{ type: 'product', value: 'PT', label: 'TEST', group: 'SEBA', sort: '' }] });
  assert.deepEqual(sb.calls[0].slice(1, 4), ['erp_price_lists', 'upsert', [{ label: 'TEST', list_group: 'SEBA', type: 'product', value: 'PT', sort: 0 }]]);
  assert.deepEqual(sb.calls[0][5], { onConflict: 'type,value' });
  let res = await api.call('saveRows', { table: 'Catalog', rows: [{ code: '', name: 'ก', brand: '' }, { code: 'I001', sku: '', name: 'ข' }, { code: 'I002', sku: 'HAS', name: 'ค' }, { code: 'I003', image: '' }] });
  assert.deepEqual(sb.calls[1][2].p_rows.map((r) => r.sku), ['SKU-ก', 'SKU-ข', 'HAS', undefined]);
  assert.equal(res.rows[0].code, 'I100');
  await api.call('saveRows', { table: 'Items', rows: [{ id: 'IT00001', catalog_code: 'I009', name: 'TEST' }] });
  assert.deepEqual(sb.calls[2].slice(1, 5), ['erp_price_items', 'update', { catalog_code: 'I009', name: 'TEST' }, [['id', 'IT00001']]]);
  await assert.rejects(api.call('saveRows', { table: 'Items', rows: [{ name: 'no id' }] }));
  await assert.rejects(api.call('saveRows', { table: 'Users', rows: [{ name: 'x' }] }), /ไม่ได้ใช้ใน ERP/);
  await api.call('deleteRow', { table: 'Lists', key: { type: 'product', value: 'PT' } });
  assert.deepEqual(sb.calls.at(-1).slice(1, 5), ['erp_price_lists', 'delete', undefined, [['type', 'product'], ['value', 'PT']]]);
  await api.call('deleteRow', { table: 'Catalog', key: 'I001' });
  assert.deepEqual(sb.calls.at(-1), ['rpc', 'erp_price_delete_catalog', { p_code: 'I001' }]);
  await api.call('deleteContract', { id: 'C0001' });
  assert.deepEqual(sb.calls.at(-1), ['rpc', 'erp_price_delete_contract', { p_id: 'C0001' }]);
  res = await api.call('saveSerials', { contract_id: 'C0001', rows: [{ model: 'TEST', lat: 13.5 }] });
  assert.deepEqual(sb.calls.at(-1)[2], { p_contract_id: 'C0001', p_rows: [{ model: 'TEST', lat: '13.5' }] });
  assert.equal(res.rows[0].id, 'SN00000');
  // the old sign-in and user actions are gone
  for (const action of ['login', 'changePin', 'saveUser']) await assert.rejects(api.call(action, {}), /ไม่ได้ใช้ใน ERP/);
  assert.deepEqual(await api.call('ping'), {});
});

test('adapter: a picture is a Drive file shown through the ERP function, loaded once and kept in the browser', async () => {
  const arrived = [];
  const caches = fakeCaches();
  const sb = fakeSupabase({ fn: (body) => (body.id === DRIVE_B ? { error: { code: 'not_readable', message: 'เปิดรูปไม่ได้' } } : new Blob(['JPEG:' + body.id])) });
  const api = createPriceApi(sb, { onImage: (id, url) => arrived.push([id, url]), cacheStore: caches, makeUrl: (blob) => 'blob:test/' + blob.size });
  assert.equal(api.imageUrl(''), '');
  assert.equal(api.imageUrl('catalog/I001.jpg'), '');   // not a Drive id
  assert.equal(api.imageUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  // first ask: a placeholder that names the file, and one call to the function however often the screen redraws
  assert.equal(api.imageUrl(DRIVE_A), IMAGE_PLACEHOLDER + '#' + DRIVE_A);
  assert.equal(api.imageUrl(DRIVE_A), IMAGE_PLACEHOLDER + '#' + DRIVE_A);
  assert.equal(api.imageUrl(DRIVE_B), IMAGE_PLACEHOLDER + '#' + DRIVE_B);
  await tick(); await tick();
  assert.deepEqual(sb.calls.filter((c) => c[0] === 'fn'), [['fn', IMAGE_FUNCTION, { action: 'view', id: DRIVE_A }], ['fn', IMAGE_FUNCTION, { action: 'view', id: DRIVE_B }]]);
  assert.deepEqual(arrived.sort((a, b) => (a[0] < b[0] ? -1 : 1)), [[DRIVE_A,'blob:test/' + (5 + DRIVE_A.length)], [DRIVE_B, '']]);
  assert.equal(api.imageUrl(DRIVE_A), 'blob:test/' + (5 + DRIVE_A.length));
  assert.equal(api.imageUrl(DRIVE_B), '');   // cannot be opened: the page offers to add a picture
  assert.equal(caches.kept.size, 1);
  // a new visit (new adapter, same browser): the picture comes from the browser's store, the server is not asked
  const sb2 = fakeSupabase({ fn: () => { throw new Error('should not be called'); } });
  const again = [];
  const api2 = createPriceApi(sb2, { onImage: (id, url) => again.push([id, url]), cacheStore: caches, makeUrl: (blob) => 'blob:again/' + blob.size });
  api2.imageUrl(DRIVE_A);
  await tick(); await tick();
  assert.deepEqual(again, [[DRIVE_A, 'blob:again/' + (5 + DRIVE_A.length)]]);
  assert.equal(sb2.calls.length, 0);
  // a picture that could not be opened is tried again after the data is loaded again
  sb.rpc = async () => ({ data: { contracts: [], items: [], serials: [], catalog: [], lists: [], write: true }, error: null });
  await api.call('bootstrap');
  assert.equal(api.imageUrl(DRIVE_B), IMAGE_PLACEHOLDER + '#' + DRIVE_B);
  assert.equal(api.imageUrl(DRIVE_A), 'blob:test/' + (5 + DRIVE_A.length));
  await tick();
});

test('adapter: many pictures are fetched a few at a time', async () => {
  let open = 0, most = 0;
  const sb = fakeSupabase({ fn: async () => { open++; most = Math.max(most, open); await tick(); open--; return new Blob(['x']); } });
  const got = [];
  const api = createPriceApi(sb, { onImage: (id) => got.push(id), cacheStore: null, makeUrl: () => 'blob:x' });
  const ids = Array.from({ length: 11 }, (_, i) => 'DRIVEFILEID' + String(i).padStart(3, '0'));
  ids.forEach((id) => api.imageUrl(id));
  for (let i = 0; i < 12 && got.length < ids.length; i++) await tick();
  assert.equal(got.length, 11);
  assert.equal(most, 4);
});

test('adapter: add, replace and remove a picture go through the function', async () => {
  const caches = fakeCaches();
  const sb = fakeSupabase({ rows: { erp_price_catalog: { image: DRIVE_A } },
    fn: (body) => (body.action === 'upload' ? { ok: true, code: body.code, image: DRIVE_B } : body.action === 'remove' ? { ok: true, code: body.code, image: '' } : new Blob(['x'])) });
  const api = createPriceApi(sb, { cacheStore: caches, makeUrl: () => 'blob:x' });
  const data = Buffer.from('TESTJPEG').toString('base64');
  const res = await api.call('uploadImage', { code: 'I001', data, mime: 'image/jpeg', name: 'TEST' });
  assert.deepEqual(res, { code: 'I001', image: DRIVE_B });
  assert.deepEqual(sb.calls.at(-1), ['fn', IMAGE_FUNCTION, { action: 'upload', code: 'I001', data, mime: 'image/jpeg' }]);
  // nothing is written to the table or to Storage by the browser
  assert.ok(!sb.calls.some((c) => c[0] === 'rpc' || (c[0] === 'table' && c[2] !== 'select')));
  assert.equal(sb.storage, undefined);
  api.imageUrl(DRIVE_A); await tick(); await tick();
  assert.equal(caches.kept.size, 1);
  const gone = await api.call('removeImage', { code: 'I001' });
  assert.deepEqual(gone, { code: 'I001', image: '' });
  assert.deepEqual(sb.calls.at(-1), ['fn', IMAGE_FUNCTION, { action: 'remove', code: 'I001' }]);
  assert.equal(caches.kept.size, 0);   // the removed picture is no longer kept in the browser
  // what the function says (Thai) is what the page shows
  const refuse = fakeSupabase({ fn: () => ({ error: { code: 'no_folder', message: 'ยังไม่ได้ตั้งโฟลเดอร์เก็บรูป' } }) });
  await assert.rejects(createPriceApi(refuse, { cacheStore: null }).call('uploadImage', { code: 'I001', data }), /ยังไม่ได้ตั้งโฟลเดอร์เก็บรูป/);
  const down = fakeSupabase({ fn: () => ({ error: null }) });
  down.functions.invoke = async () => ({ data: null, error: { message: 'Failed to send' } });
  await assert.rejects(createPriceApi(down, { cacheStore: null }).call('uploadImage', { code: 'I001', data }), /ติดต่อระบบรูปภาพไม่ได้/);
  // a picture key in a catalog row is not sent as a write of its own: the row function ignores it (migration 0026)
});

test('adapter: a database error reaches the page as a message', async () => {
  const sb = fakeSupabase();
  const api = createPriceApi(sb, { explain: (e) => 'อ่านไม่ได้: ' + e.message });
  await assert.rejects(api.call('bootstrap'), /อ่านไม่ได้: no erp_price_bootstrap/);
});

/* ------------------------------------------------------------------ the importer */
const workbook = () => ({
  Contracts: [
    ['id', 'brand', 'product', 'fiscal_year', 'company', 'agency', 'contract_no', 'contract_ref', 'description', 'cable_length', 'qty', 'budget_unit', 'budget_total', 'sale_unit', 'sale_total', 'status', 'note', 'created_at', 'updated_at', 'updated_by', 'contract_date'],
    ['C0001', 'TEST-B', 'PT', '2566', 'SEI', "TEST หน่วยงาน 'ก'", '10/2566', '', 'TEST งาน', '50 เมตร', '10', '100,000', '1,000,000.50', '95,000', '950,000', 'ส่งมอบแล้ว', '', '2566-01-10 09:00:00', '2566-02-01 10:30:00', 'TEST', '5 ม.ค. 66'],
    ['C0002', 'TEST-B', 'PT', '', '', 'TEST หน่วยงาน ข', '', '', '', '', '', '', '', '', '2,000,000', '', '', '', '', '', ''],
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['', 'TEST no id', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ],
  Items: [
    ['id', 'contract_id', 'seq', 'group', 'catalog_code', 'name', 'spec', 'unit', 'qty', 'cost_unit', 'price_unit', 'price_total', 'note'],
    ['IT00001', 'C0001', '1', 'ก', 'I001', 'TEST หัววัด', 'TEST / A', 'ชุด', '10', '44,000', '60,000', '600,000', ''],
    ['IT00002', 'C0001', '2', '', 'I002', 'TEST สาย', '', 'ชุด', '10', '', '35,000', '350,000', ''],
    ['IT00003', 'C0002', '1', '', 'I001', 'TEST หัววัด', '', 'ชุด', '20', '', 'ราคาพิเศษ', '1,250,000.25', ''],
    ['IT00004', 'C0099', '1', '', '', 'TEST orphan', '', '', '', '', '', '5', ''],
  ],
  Serials: [
    ['id', 'contract_id', 'seq', 'model', 'serial_logger', 'serial_sensor', 'station_no', 'well_no', 'zone', 'east', 'north', 'lat', 'lng', 'location', 'subdistrict', 'district', 'province', 'drill_date', 'drill_depth', 'dev_depth', 'screen_len', 'well_size', 'pipe_type', 'wl_after', 'wl_now', 'note'],
    ['SN00001', 'C0001', '1', 'TEST-M', 'L-1', 'S-1', '', 'W1', '47', '650000', '1500000', 13.5, 100.5, 'TEST ที่ตั้ง', '', '', '', '26 เม.ย. 65', '120 ม.', '', '', '', '', '', '', ''],
  ],
  Catalog: [
    ['code', 'sku', 'name', 'brand', 'unit', 'category', 'default_price', 'active', 'note', 'image'],
    ['I001', 'TEST-1', 'TEST หัววัด', 'TEST-B', 'ชุด', 'อุปกรณ์', '60,000', 'Y', '', '1AbCdEfGhIjKlMnOpQrStUvWxYz012345'],
    ['I002', 'TEST-2', 'TEST สาย', '', 'ชุด', 'อุปกรณ์', '', 'N', '', 'https://drive.test/file/d/1ZyXwVuTsRqPoNmLkJiHgFeDcBa987654/view'],
    ['I003', '', 'TEST ไม่มีรูป', '', '', '', '', '', '', ''],
    ['I004', '', 'TEST รูปแปลก', '', '', '', '', '', '', 'รูป.jpg'],
  ],
  Lists: [
    ['type', 'value', 'label', 'group', 'sort'],
    ['product', 'PT', 'TEST PT', 'TEST-B', '1'],
    ['status', 'ได้งาน', '', '', ''],
    ['status', 'ได้งาน', 'ซ้ำ', '', ''],
    ['roworder', 'PT', '["I001","I002"]', '', ''],
  ],
  Log: [
    ['ts', 'user', 'action', 'table', 'ref', 'detail'],
    ['2566-01-10 09:00:00', 'TEST', 'save', 'Contracts', 'C0001', 'TEST'],
    ['เมื่อวาน', 'TEST', 'save', 'Items', 'C0001', ''],
  ],
  Users: [['name', 'pin', 'role'], ['TEST', '0000', 'admin']],
});

test('importer: counts, sums and what was skipped', () => {
  const { report, images } = buildImport(workbook());
  assert.deepEqual(report.counts, { Contracts: 2, Items: 3, Serials: 1, Catalog: 4, Lists: 3, Log: 2, pictures: 2 });
  assert.deepEqual(report.sums, { budget_total: 1000000.5, sale_total: 2950000, price_total: 2200000.25 });
  assert.deepEqual(images, [{ code: 'I001', driveId: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345' }, { code: 'I002', driveId: '1ZyXwVuTsRqPoNmLkJiHgFeDcBa987654' }]);
  const skipped = report.skipped.join('\n');
  assert.match(skipped, /Contracts row 5: no id/);
  assert.match(skipped, /Items row 4: price_unit is not a number/);
  assert.match(skipped, /Items row 5: job C0099 is not in Contracts/);
  assert.match(skipped, /Catalog row 5: picture cell is no Drive file id, imported without a picture/);
  assert.match(skipped, /Lists row 4: second row with the same key/);
  assert.match(skipped, /Log: 1 row\(s\) without a readable time/);
  assert.equal(report.skipped.length, 6);
  const text = reportText(report);
  assert.match(text, /Contracts 2 · Items 3 · Serials 1 · Catalog 4 · Lists 3 · Log 2 · pictures 2/);
  assert.match(text, /budget_total 1,000,000\.50 · Contracts\.sale_total 2,950,000\.00 · Items\.price_total 2,200,000\.25/);
});

test('importer: the SQL is one re-runnable transaction keyed by the old ids', () => {
  const { sql } = buildImport(workbook());
  assert.ok(sql.includes('begin;') && sql.trimEnd().endsWith('commit;'));
  assert.equal((sql.match(/^insert into/gm) || []).length, 8);
  assert.equal((sql.match(/on conflict/g) || []).length, 8);
  assert.match(sql, /insert into public\.erp_price_contracts \([^)]*created_at, updated_at, updated_by\) values\n  \('C0001', 'TEST-B', 'PT', '2566', 'SEI', 'TEST หน่วยงาน ''ก''', '10\/2566'/);
  assert.match(sql, /'5 ม\.ค\. 66', 10, 100000, 1000000\.5, 95000, 950000, '2023-01-10T09:00:00\+07:00'::timestamptz, '2023-02-01T10:30:00\+07:00'::timestamptz, 'TEST'\)/);
  // a job without times keeps the time the table gives it; blank numbers are null
  assert.match(sql, /\('C0002', 'TEST-B', 'PT', '', '', 'TEST หน่วยงาน ข', '', '', '', '', '', '', '', null, null, null, null, 2000000, ''\)/);
  assert.match(sql, /on conflict \(id\) do update set brand = excluded\.brand/);
  // lines and serials of the imported jobs that are not in the workbook go away
  assert.match(sql, /delete from public\.erp_price_items where contract_id in \('C0001', 'C0002'\)\n  and id not in \('IT00001', 'IT00002', 'IT00003'\);/);
  assert.match(sql, /delete from public\.erp_price_serials where contract_id in \('C0001', 'C0002'\)\n  and id not in \('SN00001'\);/);
  assert.match(sql, /\('IT00003', 'C0002', '', 'I001', 'TEST หัววัด', '', 'ชุด', '', 1, 20, null, null, 1250000\.25\)/);
  assert.ok(!sql.includes('IT00004') && !sql.includes('TEST orphan'));
  assert.match(sql, /'SN00001', 'C0001', 'TEST-M', 'L-1', 'S-1', '', 'W1', '47', '650000', '1500000', '13\.5', '100\.5'/);
  // pictures: the Drive file id of the sheet is the picture; a Drive address is cut down to its id
  const catalog = sql.slice(sql.indexOf('insert into public.erp_price_catalog'), sql.indexOf('insert into public.erp_price_lists'));
  assert.match(catalog, /\('I001', 'TEST-1', 'TEST หัววัด', 'TEST-B', 'ชุด', 'อุปกรณ์', '', '1AbCdEfGhIjKlMnOpQrStUvWxYz012345', 60000, true\)/);
  assert.match(catalog, /\('I002', 'TEST-2', 'TEST สาย', '', 'ชุด', 'อุปกรณ์', '', '1ZyXwVuTsRqPoNmLkJiHgFeDcBa987654', null, false\)/);
  assert.match(catalog, /\('I004', '', 'TEST รูปแปลก', '', '', '', '', '', null, true\)/);
  assert.ok(!sql.includes('drive.test') && !sql.includes('รูป.jpg'));
  assert.match(catalog, /on conflict \(code\) do update set sku = excluded\.sku/);
  // an item that already has a picture in the ERP keeps it when the file is run again
  assert.ok(!/image = excluded\.image/.test(catalog));
  assert.match(catalog, /image = case when erp_price_catalog\.image = '' then excluded\.image else erp_price_catalog\.image end;/);
  assert.match(sql, /on conflict \(type, value\) do update set label = excluded\.label, list_group = excluded\.list_group, sort = excluded\.sort/);
  assert.match(sql, /\(2, '2023-01-10T09:00:00\+07:00'::timestamptz, 'TEST', 'save', 'Contracts', 'C0001', 'TEST'\)\non conflict \(sheet_row\) do nothing/);
  // the old PIN sheet is never imported
  assert.ok(!sql.includes("'0000'") && !/erp_users|pin/i.test(sql));
  assert.equal(buildImport(workbook()).sql, sql);
});

test('importer: stops on a missing sheet or an id of another shape', () => {
  const noItems = workbook(); delete noItems.Items;
  assert.throws(() => buildImport(noItems), /sheet missing: Items/);
  const badId = workbook(); badId.Contracts[1][0] = 'JOB-1';
  assert.throws(() => buildImport(badId), /Contracts: 1 id\(s\) do not look like/);
  const badLine = workbook(); badLine.Items[1][0] = '17';
  assert.throws(() => buildImport(badLine), /Items: 1 id/);
  assert.throws(() => sheetRows({ Lists: 'x' }, 'Lists'), /expected rows/);
  assert.equal(sheetRows({}, 'Log'), null);
  const noLog = workbook(); delete noLog.Log; delete noLog.Users;
  assert.equal(buildImport(noLog).report.counts.Log, 0);
});

test('importer: Drive file ids', () => {
  assert.equal(driveId('1AbCdEfGhIjKlMnOpQrStUvWxYz012345'), '1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
  assert.equal(driveId('https://drive.test/uc?export=view&id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345'), '1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
  assert.equal(driveId('https://drive.test/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view'), '1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
  assert.equal(driveId(''), '');
  assert.equal(driveId('รูป.jpg'), '');
});

/* ------------------------------------------------------------------ the page itself */
test('the page talks only to the ERP', () => {
  const page = fs.readFileSync(new URL('../price-breakdown.html', import.meta.url), 'utf8');
  for (const word of ['script.google.com', 'docs.google.com', 'drive.google.com', 'Apps Script', 'Google Sheet', 'changePin', "api('login'"]) assert.ok(!page.includes(word), word);
  assert.ok(page.includes('window.ERP_PRICE'));
  // the only outside addresses: the ERP's fonts and the two picture converters (HEIC, TIFF) loaded when such a file is picked
  const hosts = [...new Set(page.match(/https?:\/\/[A-Za-z0-9.-]+/g) || [])].sort();
  assert.deepEqual(hosts, ['http://www.w3.org', 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com', 'https://fonts.gstatic.com']);
  assert.ok(!/\bfetch\(|XMLHttpRequest|sendBeacon/.test(page));
  // pictures: no Storage bucket, no Google address in the page; the adapter talks to the ERP function only
  const adapter = fs.readFileSync(new URL('./price-api.js', import.meta.url), 'utf8');
  assert.ok(!/\.storage\b|googleapis|drive\.google/.test(adapter));
  assert.ok(page.includes('IMAGE_PLACEHOLDER'));
  const mod = fs.readFileSync(new URL('./modules/price.js', import.meta.url), 'utf8');
  assert.ok(mod.includes('price-breakdown.html'));
});

test('editing contract line text keeps its shared SKU, history and zero price', async () => {
  const other = { catalog_code: 'I001', name: 'Original', spec: 'Brand / model', qty: 2, price_unit: 0, price_total: 0 };
  const line = { ...other };
  assert.ok(editItemText(line, 'name', 'Alias'));
  assert.ok(editItemText(line, 'spec', ''));
  assert.equal(editItemText(line, 'name', '  '), false);
  assert.equal(editItemText(line, 'catalog_code', 'I002'), false);
  const sb = fakeSupabase({ rpc: { erp_price_save_contract: ({ p_contract, p_items }) => ({ contract: p_contract, items: p_items }) } });
  const api = createPriceApi(sb);
  const saved = await api.call('saveContract', { contract: { id: 'C0001', _priceVersion:{id:'C0001',at:'v1'} }, items: [line] });
  for (const [field, value] of Object.entries({ ...other, name: 'Alias', spec: '' })) {
    assert.equal(saved.items[0][field], value);
  }
  assert.deepEqual([other.name, other.spec], ['Original', 'Brand / model']);
  assert.equal(sb.calls.length, 1);
});

test('shared headers group all jobs by exact key and edit all lines in one RPC', async () => {
  const items = [
    { id: 'IT00001', contract_id: 'C0001', catalog_code: 'K', name: 'Original', spec: 'X' },
    { id: 'IT00002', contract_id: 'C0002', catalog_code: 'K', name: 'Alias', spec: 'Y' },
    { id: 'IT00003', contract_id: 'C0002', catalog_code: 'K', name: 'Alias', spec: 'Z' },
    { id: 'IT00004', contract_id: 'C0001', catalog_code: '', name: 'Alias' },
    { id: 'IT00005', contract_id: 'C0003', catalog_code: '', name: 'Alias' },
  ];
  const groups = priceRowGroups(items);
  assert.deepEqual([...groups.keys()], ['K', 'n:Alias']);
  assert.equal(groups.get('K').jobs.size, 2);
  assert.equal(groups.get('n:Alias').items.length, 2);
  const sb = fakeSupabase({ rpc: { erp_price_edit_row_details: () => ({ C0001: 'v1', C0002: 'v2' }) } });
  await createPriceApi(sb).call('editRowText', { items: groups.get('K').items, patch: { spec: '' } });
  assert.equal(sb.calls.length, 1);
  assert.deepEqual(sb.calls[0][2], { p_code: 'K', p_old_name: 'Original', p_patch: { spec: '' },
    p_expected: { IT00001: { name: 'Original', spec: 'X' }, IT00002: { name: 'Alias', spec: 'Y' },
      IT00003: { name: 'Alias', spec: 'Z' } } });
});

test('one-job move checks both full groups, freezes the preview, and shares the merge RPC', async () => {
  const a = { id:'IT00001', contract_id:'C0001', catalog_code:'', name:'Wrong', spec:'', price_total:'' };
  const b = { ...a, id:'IT00002', contract_id:'C0002', price_total:0 };
  const dest = { ...a, id:'IT00003', contract_id:'C0003', catalog_code:'K', name:'Right', price_total:9 };
  const args = mergeRowRequest('n:Wrong',[a,b],dest,[dest],'C0002');
  a.name = 'Later';
  assert.deepEqual(args.p_expected,{ IT00001:['C0001','','Wrong','',null], IT00002:['C0002','','Wrong','',0],
    IT00003:['C0003','K','Right','',9] });
  const sb = fakeSupabase({rpc:{erp_price_merge_rows:()=>73,erp_price_undo_merge:()=>null}});
  const api = createPriceApi(sb);
  const receipt = await api.call('mergeRows',args);
  await api.call('undoMerge',{receipt});
  assert.deepEqual(sb.calls.map(c=>c.slice(1)),[['erp_price_merge_rows',args],['erp_price_undo_merge',{p_receipt:73}]]);
  assert.equal(args.p_job,'C0002');
  assert.equal(args.p_target_id,'IT00003');
});

test('merge list puts a similar SKU first and greys a job that already has both rows', () => {
  assert.equal(skuFamily('GPS-200'), 'GPS');
  assert.equal(skuFamily('gps200'), skuFamily('GPS-100'));
  assert.ok(nameLikeness('เครื่องรับสัญญาณ', 'เครื่องรับสัญญาณภาคสนาม') > nameLikeness('เครื่องรับสัญญาณ', 'สายไฟ'));
  const yearOf = id => ({ A: '2566', B: '2567', C: '2568' }[id]);
  assert.deepEqual(mergeClashYears(
    [{ contract_id: 'A' }, { contract_id: 'B' }], new Set(['B']), yearOf), ['2567']);
  assert.deepEqual(mergeClashYears(
    [{ contract_id: 'A' }, { contract_id: 'A' }], new Set(), yearOf), ['2566']);
  assert.deepEqual(mergeClashYears(
    [{ contract_id: 'C' }], new Set(['A']), yearOf), []);
  const ranked = rankMergeTargets({ name: 'เครื่องรับสัญญาณ', sku: 'GPS100' }, [
    { name: 'สายไฟ', sku: 'CAB9', blocked: false },
    { name: 'เครื่องรับสัญญาณรุ่นซ้ำ', sku: 'GPS300', blocked: true },
    { name: 'ปากกา', sku: 'PEN1', blocked: false },
    { name: 'เครื่องรับสัญญาณภาคสนาม', sku: 'GPS200', blocked: false },
  ]);
  assert.deepEqual(ranked.map(row => row.name), [
    'เครื่องรับสัญญาณภาคสนาม', 'ปากกา', 'สายไฟ', 'เครื่องรับสัญญาณรุ่นซ้ำ']);
});

test('shared rename returns the matching master and job stamps; a stale draft keeps its original stamp after refresh', async () => {
  let version = 'v1';
  const sb = fakeSupabase({ rpc: {
    erp_price_bootstrap: () => ({ contracts: [{ id: 'C0001', updated_at: version }] }),
    erp_price_edit_row_text: () => ({ C0001: 'v2', _catalogCode: 'I001' }),
    erp_price_save_contract: () => ({ contract: { id: 'C0001', updated_at: version } }),
  } });
  const api = createPriceApi(sb);
  const original = (await api.call('bootstrap')).tables.Contracts[0];
  const result = await api.call('editRowText', { items: [{ id:'IT1', name:'Old' }], patch:{ name:'New' } });
  assert.deepEqual(result, { catalogCode:'I001', versions:{ C0001:'v2' } });
  version = 'v3';
  await api.call('bootstrap');
  await api.call('saveContract', { contract:original });
  assert.equal(sb.calls.at(-1)[2].p_expected, 'v1');
});

test('catalog search and table, CSV and print labels preserve local job names', () => {
  const cells = { A:{name:'Master'}, B:{name:'Local'}, C:{name:'Local'} };
  const cols = [{id:'A', fiscal_year:'2566'}, {id:'B', fiscal_year:'2567'}, {id:'C',contract_no:'JOB',fiscal_year:'2568'}];
  assert.deepEqual(jobNames({name:'Master',cells}, cols), ['ปี 2567: Local','ปี 2568: Local']);
  assert.deepEqual(catalogAliases(Object.values(cells).map(it => ({it})), 'Master'), ['Local']);
});

test('mixed SKU uses an in-use master or the newest job, even with hidden or reordered columns', () => {
  const contracts = new Map(['A','B','C'].map((id,index) => [id,{id,fiscal_year:2566+index}]));
  const items = ['First','Middle','Last'].map((name,index) =>
    ({name, contract_id:[...contracts.keys()][index], catalog_code:'QA35'}));
  const identity = rowIdentity({items}, 'Middle', contracts);
  assert.equal(identity.name,'Middle');
  assert.deepEqual(identity.names,['Last','Middle','First']);
  assert.deepEqual(identity.labels,['Last · ปี 2568','Middle · ปี 2567','First · ปี 2566']);
  assert.equal(rowIdentity({items:[...items].reverse()}, 'Unused', contracts).name,'Last');
});

test('editing a price in the same tab after a mixed-row rename keeps the name and sends the new job version', async () => {
  const items = ['Alpha','Beta','Gamma'].map((name,i) =>
    ({id:'IT'+i, contract_id:'C'+i, catalog_code:'K', name, spec:'', price_unit:10}));
  const jobs = items.map(it => ({id:it.contract_id, updated_at:'v1'}));
  const api = createPriceApi(fakeSupabase({rpc:{
    erp_price_bootstrap: () => ({contracts:jobs, items, catalog:[{code:'K',name:'Alpha'}]}),
    erp_price_edit_row_text: ({p_expected}) => {
      assert.deepEqual(Object.values(p_expected).map(it => it.name), ['Alpha','Beta','Gamma']);
      return {_catalogCode:'K',C0:'v2',C1:'v2',C2:'v2'};
    },
    erp_price_save_contract: ({p_expected,p_items,p_contract}) => {
      assert.equal(p_expected,'v2');
      assert.equal(p_items[0].name,'Unified');
      assert.equal(p_items[0].price_unit,25);
      return {contract:p_contract,items:p_items};
    }
  }}));
  const {tables} = await api.call('bootstrap');
  const edits = {C1:{items:[{...tables.Items[1]}]}};
  const patch = {name:'Unified'};
  const saved = await api.call('editRowText',{items:tables.Items,patch});
  applyRowText(tables, edits, tables.Items, patch, saved);
  assert.equal(tables.Catalog[0].name,'Unified');
  assert.ok(tables.Items.every(it => it.name==='Unified' && it.price_unit===10));
  edits.C1.items[0].price_unit=25;
  await api.call('saveContract',{contract:tables.Contracts[1],items:edits.C1.items});
});

test('saving a job renames matching lines in one transaction, including duplicates; changing SKU does not rename its master', async () => {
  const original = ['A','A','B'].map((contract_id,i) => ({id:'IT'+i,contract_id,catalog_code:'SKU',name:'Old',price_unit:10+i}));
  const draft = original.slice(0,2).map(it => ({...it}));
  draft[1].name = 'New';
  const renames = contractRowRenames('A', draft, original);
  assert.equal(renames.length,1);
  assert.deepEqual(contractRowRenames('',draft,original),[]);
  assert.deepEqual(contractRowRenames('B',draft,original),[]);
  assert.deepEqual(contractRowRenames('A',[{...draft[1],catalog_code:'Other'}],original),[]);
  const api = createPriceApi(fakeSupabase({rpc:{
    erp_price_save_contract_rename: ({p_items,p_contract,p_renames,p_expected}) => {
      assert.deepEqual(p_items.map(it => [it.name,it.price_unit]),[['New',10],['New',11]]);
      assert.deepEqual(Object.keys(p_renames[0].expected),['IT0','IT1','IT2']);
      assert.equal(p_expected,'v1');
      return {contract:p_contract,items:p_items,renames:[{_catalogCode:'SKU',A:'v2',B:'v2'}]};
    }
  }}));
  const saved = await api.call('saveContract',{contract:{id:'A',_priceVersion:{id:'A',at:'v1'}},items:draft,renames});
  assert.equal(saved.renames[0].versions.B,'v2');
});

test('brand and model round trip plain text, empty parts and delimiters inside the model', () => {
  for (const [input,brand,model] of [
    ['Plain text','Plain text',''],[' A | B/2 ','A','B/2'],['/ Model','','Model'],['','','']
  ]) {
    assert.deepEqual(splitItemSpec(input),[brand,model]);
    assert.deepEqual(splitItemSpec(joinItemSpec(brand,model)),[brand,model]);
  }
  assert.throws(()=>joinItemSpec('A/B','C'));
});

test('contract spec changes update every matching item and just the catalog brand', () => {
  const items = ['','A / B','plain'].map((spec,i)=>({id:'i'+i, contract_id:'c'+i,name:'Item',catalog_code:'SKU',spec,qty:2,price_total:30,note:'keep'}));
  const jobs=items.map(it=>({id:it.contract_id})).concat({id:'missing'});
  const db={Contracts:jobs, Catalog:[{code:'SKU',brand:'A',name:'Item'}]};
  const [op]=contractRowRenames('c1',[{...items[1],spec:'/ Model'}],items);
  assert.deepEqual(op.patch,{spec:'/ Model'});
  applyRowText(db,{},op.items,op.patch,{catalogCode:'SKU',versions:{c0:'v2',c1:'v2',c2:'v2'}});
  assert.equal(db.Catalog[0].brand,'');
  assert.ok(items.every(it=>it.spec==='/ Model'&&it.qty===2&&it.price_total===30&&it.note==='keep'));
  assert.equal(jobs[3]._priceVersion,undefined);
});

test('name-only edits stay within the product and reserved-looking SKU codes are separate', () => {
  const jobs=[{id:'a',product:'A'},{id:'b',product:'B'}];
  const items=['','', 'n:Wire','s:n:Wire'].map((code,i)=>({id:String(i),contract_id:i===1?'b':'a',catalog_code:code,name:'Wire'}));
  const groups=priceRowGroups(items,jobs,'A');
  assert.deepEqual([...groups.keys()],['n:Wire','s:n:Wire','s:s:n:Wire']);
  assert.deepEqual(groups.get('n:Wire').items,[items[0]]);
  assert.deepEqual(contractRowRenames('a',[{...items[0],name:'Cord'}],items,jobs)[0].items,[items[0]]);
});
test('editing one spec component preserves the other component of every linked line', () => {
  const items=['One / A','Two / B'].map((spec,i)=>({id:String(i),spec,contract_id:'j'+i}));
  const db={Items:items,Contracts:[],Catalog:[{code:'SKU',brand:'One'}]};
  const saved={catalogCode:'SKU',versions:{}};
  applyRowText(db,{},items,{brand:'New'},saved);
  assert.deepEqual(items.map(i=>i.spec),['New / A','New / B']);
  applyRowText(db,{},items,{model:''},saved);
  assert.equal(db.Catalog[0].brand,'New');
  assert.deepEqual(items.map(i=>i.spec),['New','New']);
});
