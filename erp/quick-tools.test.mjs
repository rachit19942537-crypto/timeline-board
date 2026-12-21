import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMenu, routeAllowed } from './nav.js';
import { destination, visitPath, quickStore } from './quick-tools-data.js';

const invoice = 'finance/invoices';
const id = 'a0000000-1234-4321-9222-aabbccdd1122';
const doc = invoice + '/' + id;
const home = 'home/dashboard';
const user = () => ({ role: 'staff', menu_hidden: [] });
const resolver = profile => path => destination(path, buildMenu(profile, () => true), key => routeAllowed(profile, key));
function memory() {
  const values = new Map();
  return () => ({ getItem: k => values.get(k), setItem: (k,v) => values.set(k,v) });
}

test('only menu pages and safe read-only document IDs round-trip', () => {
  const resolve = resolver(user());
  assert.equal(resolve(home).path, home);
  for (const base of ['projects/list','purchase/orders','sales/quotations','finance/guarantees',invoice]) {
    assert.ok(resolve(base + '/' + id).selector);
  }
  for (const bad of [null, 8, {}, 'insights/overview', 'admin/pin', 'quotation/create',
    'quotation-purchase/import-create','quotation-purchase/create','unknown/page',home + '/' + id,
    invoice + '/new', invoice + '/?token=test', doc + '/edit', doc + '#save', 'javascript:void(0)']) {
    assert.equal(resolve(bad), null);
  }
  assert.equal(visitPath(invoice, [id, 'edit']), null);
  assert.equal(visitPath(invoice, ['new', id]), null);
  assert.equal(visitPath(invoice, [id, 'f=private']), doc);
  assert.equal(visitPath('projects/list', ['filter','customer','private']), 'projects/list');
  assert.equal(visitPath('quotation/quotes', ['year','2026']), 'quotation/quotes');
});

test('permissions rechecked for open and stored pages and hidden drafts', () => {
  const profile = user();
  const resolve = resolver(profile);
  const store = quickStore('a', resolve, memory());
  store.toggle(doc);
  store.visit(doc);
  profile.menu_hidden = [invoice, 'quotation/drafts'];
  assert.equal(resolve(doc), null);
  assert.equal(resolve('sales/quotations/' + id), null);
  assert.deepEqual(store.read(), { favorites: [], recent: [] });
});

test('account isolation, deduplication and clearing history independently of favorites', () => {
  const storage = memory(), resolve = resolver(user());
  const a = quickStore('a', resolve, storage), b = quickStore('b', resolve, storage);
  a.visit(doc); a.visit(home); a.visit(doc); a.toggle(doc);
  assert.deepEqual(JSON.parse(storage().getItem(a.key)), { favorites: [doc], recent: [doc,home] });
  assert.deepEqual(b.read(), { favorites: [], recent: [] });
  b.visit(home);
  a.clear();
  assert.deepEqual(a.read(), { favorites: [doc], recent: [] });
  assert.deepEqual(b.read().recent, [home]);
  a.toggle(doc);
  assert.deepEqual(a.read().favorites, []);
});

test('corrupt storage, invalid routes and excessive history', () => {
  const storage = memory(), store = quickStore('a', resolver(user()), storage);
  storage().setItem(store.key,'{');
  assert.deepEqual(store.read().recent, []);
  storage().setItem(store.key,JSON.stringify({recent: [doc, doc, 3, invoice + '/new'], favorites: 'bad'}));
  assert.deepEqual(store.read(), { favorites: [], recent: [doc] });
  for (let i=0; i<17; i++) store.visit(invoice + '/' + id.slice(0,-2) + String(i).padStart(2,'0'));
  assert.equal(store.read().recent.length, 15);
  assert.ok(store.read().recent[0].endsWith('16'));
});

test('blocked browser storage falls back to shell memory', () => {
  const store = quickStore('a', resolver(user()), () => { throw Error('blocked'); });
  store.visit(doc);
  store.toggle(home);
  assert.ok(store.temporary);
  assert.deepEqual(store.read(), { favorites: [home], recent: [doc] });
  store.clear();
  assert.deepEqual(store.read().recent, []);
});
