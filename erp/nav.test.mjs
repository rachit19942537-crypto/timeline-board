import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMenu, menuCatalog, menuItemEnabled, routeAllowed } from './nav.js';
import { allowedTools, createTools } from '../supabase/functions/erp-chat/tools.js';

const staff = { role: 'staff', active: true, menu_groups: null, menu_hidden: null };
const fallback = { ...staff, menu_groups: ['finance'], menu_hidden: undefined };

test('existing 0009 group choices still allow home, help and PIN', () => {
  assert.deepEqual(buildMenu(fallback).map(({ key }) => key), ['home', 'finance', 'help']);
  assert.equal(routeAllowed(fallback, 'admin/pin'), true);
  assert.equal(routeAllowed(fallback, 'projects/list/123'), false);
});

test('hidden entries are absent from the sidebar and blocked at detail URLs', () => {
  const profile = { ...staff, menu_hidden: ['finance/invoices', 'home/dashboard', 'help/guide'] };
  const menu = buildMenu(profile);
  assert.deepEqual(menu.find(({ key }) => key === 'finance').items.map(({ route }) => route),
    ['finance/receipts', 'finance/expenses', 'finance/profit', 'finance/guarantees']);
  assert.ok(!menu.some(({ key }) => ['home', 'help'].includes(key)));
  assert.equal(routeAllowed(profile, '#/finance/invoices/123/edit'), false);
  assert.equal(routeAllowed(profile, '#/finance/receipts/history'), true);
  assert.equal(routeAllowed(profile, 'finance/guarantees'), true); // new menu in an enabled group
  assert.equal(routeAllowed({ ...staff, menu_hidden: ['finance/guarantees'] }, '#/finance/guarantees/analysis'), false);
  assert.equal(routeAllowed(fallback, 'projects/bids'), false); // new menu in a disabled group
});

test('old links inherit permission from every menu they combine', () => {
  const profile = { ...staff, menu_hidden: ['quotation/quotes', 'quotation-purchase/import', 'sales/products', 'cost/calc'] };
  assert.equal(routeAllowed(profile, 'sales/quotations/123'), false);
  assert.equal(routeAllowed(profile, 'quotation-purchase/domestic'), true);
  assert.equal(routeAllowed(profile, 'quotation-purchase/list'), false);
  assert.equal(routeAllowed(profile, 'purchase/orders/123'), false);
  assert.equal(routeAllowed(profile, 'quotation/library'), false);
  assert.equal(routeAllowed(profile, 'cost/history'), false);
});

test('admin bypasses preferences and viewer ticks never confer a role permission', () => {
  const everyRoute = menuCatalog().flatMap(({ items }) => items.map(({ route }) => route));
  const admin = { role: 'admin', menu_groups: [], menu_hidden: everyRoute };
  assert.deepEqual(buildMenu(admin).flatMap(({ items }) => items.map(({ route }) => route)), everyRoute);
  const viewer = { ...staff, role: 'viewer' };
  assert.equal(menuItemEnabled(viewer, 'quotation/create'), true);
  assert.equal(routeAllowed(viewer, 'quotation/create'), false);
  assert.equal(routeAllowed(staff, 'quotation/create'), true);
  assert.equal(routeAllowed(staff, 'admin/backup'), false);
});

test('chat tools and cross-domain counts honor hidden submenus', async () => {
  const profile = { ...staff, menu_hidden: ['quotation/drafts', 'quotation-purchase/import', 'finance/receipts', 'finance/expenses', 'projects/list', 'sales/customers'] };
  const tools = allowedTools(profile).map(({ name }) => name);
  for (const name of ['search_quotations', 'search_purchase_orders', 'search_receipts', 'receivables_aging',
    'search_expenses', 'search_projects', 'lookup_customers']) assert.ok(!tools.includes(name), name);
  for (const name of ['quotation_totals', 'purchase_totals', 'search_invoices', 'lookup_suppliers', 'document_counts'])
    assert.ok(tools.includes(name), name);
  const queried = [];
  const reader = { count: async (table) => { queried.push(table); return 2; } };
  const runtime = createTools({ user: profile, today: '2026-12-05', read: reader });
  assert.deepEqual((await runtime.run('document_counts', {})).counts, { finance: 2 });
  assert.deepEqual(queried, ['erp_invoices']);
  await assert.rejects(runtime.run('search_receipts', {}), /not_allowed/);
});
