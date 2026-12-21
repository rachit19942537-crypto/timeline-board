import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMenu, menuCatalog, menuItemEnabled, routeAllowed, orderListRoute, routeInfo } from './nav.js';
import { MILESTONES_ON } from './features.js';
import { allowedTools, createTools } from '../supabase/functions/erp-chat/tools.js';

const staff = { role: 'staff', active: true, menu_groups: null, menu_hidden: null };
const fallback = { ...staff, menu_groups: ['finance'], menu_hidden: undefined };

test('PO details point to the loaded order type without changing the shared route grant', () => {
  for (const [type, group, label] of [
    ['import', 'purchase-import', 'สั่งซื้อต่างประเทศ'],
    ['domestic', 'purchase', 'สั่งซื้อในประเทศ'],
  ]) {
    const list = orderListRoute(type);
    assert.equal(list, 'quotation-purchase/' + type);
    const info = routeInfo(list);
    assert.equal(info.group, group);
    assert.equal(info.groupLabel, label);
    assert.equal(info.under, list);
    assert.equal(routeAllowed({ ...staff, menu_hidden: [list] }, 'purchase/orders/123'), false);
  }
  for (const type of [undefined, null, '', 'other']) assert.equal(orderListRoute(type), '');
  assert.equal(routeInfo('purchase/orders').under, 'quotation-purchase/domestic');
});

test('existing 0009 group choices still allow home, help and PIN', () => {
  assert.deepEqual(buildMenu(fallback).map(({ key }) => key), ['home', 'finance', 'insights', 'help']);
  assert.equal(routeAllowed(fallback, 'admin/pin'), true);
  assert.equal(routeAllowed(fallback, 'projects/list/123'), false);
});

test('hidden entries are absent from the sidebar and blocked at detail URLs', () => {
  const profile = { ...staff, menu_hidden: ['finance/invoices', 'home/dashboard', 'help/guide'] };
  const menu = buildMenu(profile);
  assert.deepEqual(menu.find(({ key }) => key === 'finance').items.map(({ route }) => route),
    ['finance/income-register', 'finance/sales-history', 'finance/expenses', 'finance/company-costs', 'finance/profit', 'finance/guarantees']);
  assert.equal(routeAllowed({ ...staff, menu_hidden: ['finance/company-costs'] }, '#/finance/company-costs/entries'), false);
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

test('shared PO settings and trash live in the purchase menu and follow the purchase grant', () => {
  for (const [page,grant] of [['settings','purchase'],['trash','purchase']]) {
    const route='quotation-purchase/'+page;
    const profile={...staff,menu_groups:[grant]};
    const menu=buildMenu(profile);
    assert.deepEqual(menu.filter(g=>g.items.some(i=>i.route===route)).map(g=>g.key),['purchase']);
    assert.equal(routeAllowed({...profile,menu_hidden:[route]},route),false);
    assert.equal(routeAllowed({...staff,menu_groups:['settings']},route),false);
  }
});
test('purchase sidebar groups share saved grants, menu overrides and role rules', () => {
  for (const role of ['admin','manager','staff','viewer']) {
    const profile={...staff,role,menu_groups:['purchase']};
    const groups=buildMenu(profile).filter(g=>g.key.startsWith('purchase'));
    assert.deepEqual(groups.map(g=>g.key),['purchase','purchase-import']);
    assert.notEqual(groups[0].icon,groups[1].icon);
    for (const [shared,aliases] of [
      ['create',['create','import-create']],['receive',['domestic-receive','import-receive']],
      ['history',['history','import-history','history-overview','import-history-overview']],
      ['history-overview',['history-overview','import-history-overview']]
    ]) for (const page of aliases) {
      const route='quotation-purchase/'+page;
      assert.equal(routeAllowed(profile,route),role!=='viewer' || shared!=='create');
      assert.equal(routeAllowed({...profile,menu_hidden:['quotation-purchase/'+shared]},route),role==='admin');
    }
    if(role!=='admin') assert.ok(!buildMenu({...profile,menu_groups:['settings']}).some(g=>g.key.startsWith('purchase')));
  }
});

test('overseas order tracker opens the import menu and has its own tick in the purchase rights', () => {
  const route='purchase/tracking';
  const ticks=menuCatalog().filter(g=>g.items.some(i=>i.route===route));
  assert.deepEqual(ticks.map(g=>g.key),['purchase']);
  for (const role of ['admin','manager','staff','viewer']) {
    const profile={...staff,role,menu_groups:['purchase']};
    const group=buildMenu(profile).find(g=>g.key==='purchase-import');
    assert.equal(group.items[0].route,route);
    assert.equal(group.items[0].label,'ติดตามสั่งของต่างประเทศ');
    assert.equal(routeAllowed(profile,'#/'+route+'/some-id'),true);
    assert.equal(routeAllowed({...profile,menu_hidden:[route]},route),role==='admin');
    assert.equal(routeAllowed({...profile,menu_groups:['settings']},route),role==='admin');
  }
});

test('quotation landing prefers the list and the old dashboard honors both saved keys', () => {
  const list = 'quotation/quotes';
  const old = 'quotation/dashboard';
  const quote = (profile) => buildMenu(profile).find(({ key }) => key === 'quotation');
  assert.equal(quote(staff).landing.route, list);
  assert.equal(quote(staff).items.at(-1).route, 'quotation/settings');
  assert.equal(quote(staff).items.some(({ route }) => route === old), false);
  assert.equal(routeAllowed(staff, '#/' + old + '/year/2026'), true);
  const hiddenList = { ...staff, menu_hidden: [list] };
  assert.equal(quote(hiddenList).landing.route, 'quotation/requests');
  assert.equal(routeAllowed(hiddenList, old), false);
  assert.equal(routeAllowed(hiddenList, 'quotation/settings'), true);
  assert.equal(allowedTools(hiddenList).some(({ name }) => name === 'quotation_totals'), false);
  const hiddenDashboard = { ...staff, menu_hidden: [old] };
  assert.equal(routeAllowed(hiddenDashboard, old), false);
  assert.equal(routeAllowed(hiddenDashboard, list), true);
  assert.equal(allowedTools(hiddenDashboard).some(({ name }) => name === 'quotation_totals'), false);
});

test('admin bypasses preferences and viewer ticks never confer a role permission', () => {
  const everyRoute = menuCatalog().flatMap(({ items }) => items.map(({ route }) => route));
  const admin = { role: 'admin', menu_groups: [], menu_hidden: everyRoute };
  const adminRoutes=new Set(buildMenu(admin).flatMap(g=>g.items.map(i=>i.route)));
  for(const route of everyRoute) assert.ok(routeAllowed(admin,route));
  assert.ok(adminRoutes.has('quotation-purchase/import-history-overview'));
  assert.ok(adminRoutes.has('purchase/tracking'));
  assert.ok(!adminRoutes.has('quotation-purchase/receive')); // aggregate bookmark, one tick for both queues
  const viewer = { ...staff, role: 'viewer' };
  assert.equal(menuItemEnabled(viewer, 'quotation/create'), true);
  assert.equal(routeAllowed(viewer, 'quotation/create'), false);
  assert.equal(routeAllowed(staff, 'quotation/create'), true);
  assert.equal(routeAllowed(staff, 'admin/backup'), false);
});

test('chat tools and cross-domain counts honor hidden submenus', async () => {
  const profile = { ...staff, menu_hidden: ['quotation/drafts', 'quotation-purchase/import', 'finance/receipts', 'finance/income-register', 'finance/expenses', 'projects/list', 'sales/customers'] };
  const tools = allowedTools(profile).map(({ name }) => name);
  for (const name of ['search_quotations', 'search_purchase_orders', 'purchase_totals', 'search_receipts', 'receivables_aging',
    'search_expenses', 'search_projects', 'lookup_customers']) assert.ok(!tools.includes(name), name);
  for (const name of ['quotation_totals', 'search_invoices', 'lookup_suppliers', 'document_counts'])
    assert.ok(tools.includes(name), name);
  const queried = [];
  const reader = { count: async (table) => { queried.push(table); return 2; } };
  const runtime = createTools({ user: profile, today: '2026-12-05', read: reader });
  assert.deepEqual((await runtime.run('document_counts', {})).counts, { finance: 2 });
  assert.deepEqual(queried, ['erp_invoices']);
  await assert.rejects(runtime.run('search_receipts', {}), /not_allowed/);
});

test('one project module: no bidding entry, old bidding links follow the page they lead to', () => {
  const projectMenu = ['projects/list', 'projects/analysis', ...(MILESTONES_ON ? ['projects/milestones'] : [])];
  const items = (profile) => buildMenu(profile).find(({ key }) => key === 'projects')?.items.map(({ route }) => route);
  assert.deepEqual(items(staff), projectMenu);
  assert.deepEqual(items({ ...staff, menu_hidden: ['projects/analysis'] }), projectMenu.filter((route) => route !== 'projects/analysis'));
  // the redirects #/bids/... are allowed exactly when their target is
  assert.equal(routeAllowed({ ...staff, menu_hidden: ['projects/analysis'] }, 'bids/analysis'), false);
  assert.equal(routeAllowed({ ...staff, menu_hidden: ['projects/list'] }, 'bids/list/123'), false);
  assert.equal(routeAllowed({ ...staff, menu_hidden: ['projects/list'] }, 'bids/analysis'), true);
  assert.equal(routeAllowed(fallback, 'bids/analysis'), false); // projects group not granted
  // the old key alone no longer hides the page (migration 0017 gave such accounts the new key)
  assert.deepEqual(items({ ...staff, menu_hidden: ['bids/analysis'] }), projectMenu);
  if (!MILESTONES_ON) {
    assert.equal(routeAllowed(staff, 'projects/milestones'), routeAllowed(staff, 'projects/list'));
    assert.equal(routeAllowed({ ...staff, menu_hidden: ['projects/list'] }, 'projects/milestones'), false);
    assert.equal(menuCatalog().some((group) => group.items.some((item) => item.route === 'projects/milestones')), false);
  }
});
