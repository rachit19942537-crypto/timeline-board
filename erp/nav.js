// ERP Survey — the one place that defines the menu.
// Groups, labels, routes, role rules and per-user menu visibility.
// Modules do not describe the menu any more: add or move an entry here, nowhere else.
import { tabs as insightsTabs } from './insights-tabs.js';
import { MILESTONES_ON } from './features.js';

/* ============================================================ menu groups (stable keys) */
/**
 * Main menu groups in display order. `key` is stored per user in erp_users.menu_groups:
 * never rename or reuse a key once released. Labels may change freely.
 */
export const NAV_GROUPS = [
  { key: 'home', label: 'ภาพรวม' },
  { key: 'timeline', label: 'Timeline งาน' },
  { key: 'quotation', label: 'ใบเสนอราคา', landing: 'quotation/quotes' },
  // its own main menu (the owner asked on 2026-12-06); accounts keep the right through the quotation group
  { key: 'price', label: 'แตกราคา', permissionGroup: 'quotation' },
  { key: 'purchase', label: 'สั่งซื้อในประเทศ' },
  { key: 'purchase-import', label: 'สั่งซื้อต่างประเทศ', permissionGroup: 'purchase' },
  { key: 'projects', label: 'โครงการ' },
  { key: 'finance', label: 'การเงิน' },
  { key: 'insights', label: 'วิเคราะห์และพยากรณ์' },
  { key: 'cost', label: 'คิดต้นทุนนำเข้า' },
  { key: 'master', label: 'ข้อมูลหลัก' },
  { key: 'settings', label: 'ตั้งค่า' },
  { key: 'help', label: 'คู่มือ' },
];

// Migration 0009 did not let the group selector hide these two entries.
const LEGACY_VISIBLE_GROUPS = ['home', 'help'];

const GROUP_ICON = {
  home: 'home', timeline: 'calendar', quotation: 'quote', price: 'chart', purchase: 'cart', 'purchase-import': 'truck', projects: 'folder',
  finance: 'money', insights: 'chart', cost: 'calculator', master: 'database', settings: 'settings', help: 'help',
};

/* ============================================================ menu entries */
// route = '<module id>/<page id>'. need = permission for can() ('write' | 'delete' | 'admin'); empty = every role.
// right = the route of another entry whose tick this entry follows: the two pages are one right, the rights dialog
//   shows one tick for both (under rightLabel of that other entry), and hiding it hides both.
// A group with one entry is drawn as a single link.
const MENU = {
  home: [{ route: 'home/dashboard', label: 'ภาพรวม' }],
  timeline: [{ route: 'timeline/board', label: 'Timeline งาน' }],
  quotation: [
    { route: 'quotation/requests', label: 'คำขอใบเสนอราคา' },
    { route: 'quotation/create', label: 'สร้างใบเสนอราคา', need: 'write' },
    { route: 'quotation/drafts', label: 'ฉบับร่าง' },
    { route: 'quotation/quotes', label: 'ใบเสนอราคาทั้งหมด' },
    { route: 'quotation/legacy', label: 'ข้อมูลเก่า' },
    { route: 'quotation/trash', label: 'ถังขยะ' },
    { route: 'quotation/settings', label: 'ตั้งค่าใบเสนอราคา' },
  ],
  // the price breakdown of a sale (old "ระบบแตกราคา"): one right for the page, its tables and its pictures (migration 0024)
  price: [{ route: 'price/breakdown', label: 'แตกราคา' }],
  purchase: [
    { route: 'quotation-purchase/history-overview', label: 'ภาพรวมประวัติการจัดซื้อ', right: 'quotation-purchase/history' },
    { route: 'quotation-purchase/create', label: 'สร้างใบสั่งซื้อ', need: 'write' },
    { route: 'quotation-purchase/domestic', label: 'ใบสั่งซื้อในประเทศ' },
    { route: 'quotation-purchase/domestic-receive', label: 'รอรับของ', right: 'quotation-purchase/receive' },
    { route: 'quotation-purchase/history', label: 'ประวัติการสั่งซื้อ', rightLabel: 'ประวัติการสั่งซื้อ (ภาพรวมและทะเบียน)' },    // moved here from "ตั้งค่า" (the owner asked on 2026-12-10): same place as the quotation menu keeps its own two
    { route: 'quotation-purchase/trash', label: 'ถังขยะ' },
    { route: 'quotation-purchase/settings', label: 'ตั้งค่าใบสั่งซื้อ' },
  ],
  'purchase-import': [
    { route: 'purchase/tracking', label: 'ติดตามสั่งของต่างประเทศ' },
    { route: 'quotation-purchase/import-history-overview', label: 'ภาพรวมประวัติการจัดซื้อ', right: 'quotation-purchase/history', also: ['quotation-purchase/history-overview'] },
    { route: 'quotation-purchase/import-create', label: 'สร้างใบสั่งซื้อ', right: 'quotation-purchase/create', need: 'write' },
    { route: 'quotation-purchase/import', label: 'ใบสั่งซื้อต่างประเทศ' },
    { route: 'quotation-purchase/import-receive', label: 'รอรับของ', right: 'quotation-purchase/receive' },
    { route: 'quotation-purchase/import-history', label: 'ประวัติการสั่งซื้อ', right: 'quotation-purchase/history' },
    { route: 'purchase/shipments', label: 'การขนส่งนำเข้า' },
    { route: 'purchase/simulate', label: 'จำลองค่าขนส่ง' },
  ],
  projects: [
    { route: 'projects/list', label: 'รายการโครงการ' },
    { route: 'projects/analysis', label: 'ภาพรวมโครงการ' },
    { route: 'projects/milestones', label: 'งวดงานและส่งมอบ' },
  ],
  finance: [
    { route: 'finance/invoices', label: 'ใบแจ้งหนี้' },
    { route: 'finance/income-register', label: 'ทะเบียนรับเงินตามงาน' },
    { route: 'finance/sales-history', label: 'ยอดขายย้อนหลัง' },
    { route: 'finance/expenses', label: 'ค่าใช้จ่าย' },
    { route: 'finance/company-costs', label: 'ค่าใช้จ่ายบริษัท' },
    { route: 'finance/profit', label: 'รายงานกำไร' },
    { route: 'finance/guarantees', label: 'หนังสือค้ำประกัน (LG)' },
  ],
  insights: [{ route: 'insights/overview', label: 'วิเคราะห์และพยากรณ์' }],
  cost: [{ route: 'cost/calc', label: 'คิดต้นทุนนำเข้า' }],
  master: [
    { route: 'sales/customers', label: 'ลูกค้า' },
    { route: 'sales/products', label: 'สินค้าและบริการ' },
    { route: 'purchase/suppliers', label: 'ผู้ขาย' },
    { route: 'quotation/company', label: 'บริษัท' },
  ],
  settings: [
    { route: 'admin/users', label: 'ผู้ใช้ระบบ' },
    { route: 'admin/access-log', label: 'ประวัติการเข้าใช้งาน', need: 'admin' },
    { route: 'admin/doc-types', label: 'หมวดเอกสาร', need: 'admin' },
    { route: 'admin/backup', label: 'สำรองข้อมูล', need: 'admin' },
  ],
  help: [{ route: 'help/guide', label: 'คู่มือ' }],
};

// Pages that left the menu. They still open by URL and from links inside pages (old bookmarks keep working).
// group = the menu group they belong to (null = always allowed); under = the menu entry to highlight while they are open.
const OFF_MENU = {
  ...Object.fromEntries(insightsTabs.map(({key,label}) => ['insights/' + key, {group:'insights',under:'insights/overview',label}])),
  'quotation-purchase/receive': { group: 'purchase', under: 'quotation-purchase/domestic-receive', label: 'รอรับของทุกประเภท' },
  'quotation/dashboard': { group: 'quotation', under: 'quotation/quotes', label: 'ใบเสนอราคาทั้งหมด' },
  'sales/quotations': { group: 'quotation', under: 'quotation/quotes', label: 'ใบเสนอราคา (รายการเดิม)' },
  // "ภาพรวมจัดซื้อ" was removed; its address redirects to the overview of the purchase history (quotation-purchase.js)
  'quotation-purchase/dashboard': { group: 'purchase', under: 'quotation-purchase/history-overview', label: 'ภาพรวมประวัติการจัดซื้อ' },
  'quotation-purchase/list': { group: 'purchase', under: 'quotation-purchase/domestic', also: ['quotation-purchase/import'], label: 'ใบสั่งซื้อทั้งหมด' },
  'purchase/orders': { group: 'purchase', under: 'quotation-purchase/domestic', also: ['quotation-purchase/import'], label: 'ใบสั่งซื้อ (รายการเดิม)' },
  'quotation/library': { group: 'master', under: 'sales/customers', also: ['sales/products'], label: 'ลูกค้าและสินค้า (ในใบเสนอราคา)' },
  'quotation-purchase/vendors': { group: 'master', under: 'purchase/suppliers', label: 'ผู้ขาย (ในใบสั่งซื้อ)' },
  'admin/company': { group: 'master', under: 'quotation/company', label: 'บริษัท' },
  // A bidding job is a project (migration 0017): the two bidding pages only redirect. The old key bids/analysis
  // may still be in erp_users.menu_hidden: it no longer hides anything by itself (the migration gave every account
  // that had it the new key projects/analysis as well, which is the one the rights dialog ticks from now on).
  'bids/analysis': { group: 'projects', under: 'projects/analysis', label: 'ภาพรวมโครงการ' },
  'bids/list': { group: 'projects', under: 'projects/list', label: 'รายการโครงการ' },
  // "รับชำระเงิน" and the register of payments per job are one thing for the owner (2026-12-06): one menu entry, the register.
  // The invoice-based page still opens from links inside pages and by its old address.
  'finance/receipts': { group: 'finance', under: 'finance/income-register', label: 'รับชำระเงินตามใบแจ้งหนี้' },
  'cost/history': { group: 'cost', under: 'cost/calc', label: 'ประวัติการคิดต้นทุน' },
  'admin/pin': { group: null, under: '', label: 'เปลี่ยน PIN' },
};

// Fallback for a route that is listed nowhere above (a page added to a module later): group by module id.
const MODULE_GROUP = {
  home: 'home', timeline: 'timeline', quotation: 'quotation', sales: 'quotation', price: 'price',
  'quotation-purchase': 'purchase', purchase: 'purchase', projects: 'projects', bids: 'projects', finance: 'finance',
  cost: 'cost', admin: 'settings', help: 'help',
};

/** Menu rows the signed-in user can be offered. The milestones row stays in MENU so one flip brings it back. */
function shownMenu(key) {
  const items = MENU[key] || [];
  return MILESTONES_ON ? items : items.filter((item) => item.route !== 'projects/milestones');
}

const GROUP_BY_KEY = new Map(NAV_GROUPS.map((g) => [g.key, g]));
const ENTRY_BY_ROUTE = new Map();
for (const g of NAV_GROUPS) for (const item of MENU[g.key] || []) ENTRY_BY_ROUTE.set(item.route, { ...item, group: g.key });

/** The route the "change PIN" entry of the user menu opens (always allowed). */
export const PIN_ROUTE = 'admin/pin';

/* ============================================================ per-user menu visibility */
const CAN = {
  write: ['admin', 'manager', 'staff'],
  delete: ['admin', 'manager'],
  admin: ['admin'],
};

export function roleCan(profile, action) {
  return (CAN[action] || []).includes(profile?.role);
}

/**
 * The ticks of the permission editor: one per menu right, with its stable route key.
 * An entry that follows another entry's right (`right`) has no tick of its own.
 */
export function menuCatalog() {
  // Both sidebars use the original purchase grant. Keep one editable set of stored rights.
  return NAV_GROUPS.filter(g => !g.permissionGroup && g.key !== 'insights').map((g) => {
    const purchase = g.key === 'purchase';
    const entries = purchase ? [...shownMenu('purchase'), ...shownMenu('purchase-import'),
      { route: 'quotation-purchase/receive', label: 'รอรับของ (ทั้งสองประเภท)' }]
      : [...shownMenu(g.key), ...NAV_GROUPS.filter(x => x.permissionGroup === g.key).flatMap(x => shownMenu(x.key))];
    const items = entries.filter(item => !item.right)
      .map(({ rightLabel, ...item }) => rightLabel ? { ...item, label: rightLabel } : item);
    return { ...g, label: purchase ? 'สั่งซื้อในประเทศและต่างประเทศ' : g.label, items };
  });
}

function groupEnabled(profile, key) {
  return !key || profile.role === 'admin' || !Array.isArray(profile.menu_groups) ||
    profile.menu_groups.includes(key) || LEGACY_VISIBLE_GROUPS.includes(key);
}

/** Visibility preference alone, so ticks can be retained if the account's role changes. */
export function menuItemEnabled(profile, route) {
  if (!profile) return false;
  if (route.startsWith('insights/')) {
    const key = route.split('/')[1];
    return insightsTabs.some(tab => (key === 'overview' || tab.key === key) && tab.needs.every(source => routeAllowed(profile, source)));
  }
  const { group, under } = routeInfo(route);
  if (profile.role === 'admin' || !group) return true;
  // A moved menu may keep the group key under which accounts originally granted it.
  if (!groupEnabled(profile, ENTRY_BY_ROUTE.get(route)?.permissionGroup || GROUP_BY_KEY.get(group)?.permissionGroup || group)) return false;
  const hidden = profile.menu_hidden || [];
  const keys = [route, under, ...(OFF_MENU[route]?.also || ENTRY_BY_ROUTE.get(route)?.also || [])];
  // a page that shares another entry's right is hidden with it (also when reached through an old address)
  for (const key of [route, under]) if (ENTRY_BY_ROUTE.get(key)?.right) keys.push(ENTRY_BY_ROUTE.get(key).right);
  return keys.every((key) => !hidden.includes(key));
}

/** Turn a short hash or a detail URL into its stable menu page key. */
export function menuPageKey(path) {
  return String(path || '').replace(/^#?\/*/, '').split('/').slice(0, 2).join('/');
}

/* ============================================================ route lookups */
/**
 * What the shell needs to know about a route ('module/page').
 * → { route, group, groupLabel, label, under, inMenu, need }
 */
export function routeInfo(route) {
  const entry = ENTRY_BY_ROUTE.get(route);
  if (entry) {
    return { route, group: entry.group, groupLabel: GROUP_BY_KEY.get(entry.group).label, label: entry.label, under: route, inMenu: true, need: entry.need || '' };
  }
  const off = OFF_MENU[route];
  if (off) {
    return { route, group: off.group, groupLabel: off.group ? GROUP_BY_KEY.get(off.group).label : '', label: off.label, under: off.under, inMenu: false, need: '' };
  }
  const group = MODULE_GROUP[String(route || '').split('/')[0]] || null;
  return { route, group, groupLabel: group ? GROUP_BY_KEY.get(group).label : '', label: '', under: '', inMenu: false, need: '' };
}

/** May the signed-in user open this route? (menu group visibility + the role rule of the menu entry) */
export function routeAllowed(profile, path) {
  const route = menuPageKey(path);
  // The old address only redirects to the project list, so it follows that page's right.
  if (!MILESTONES_ON && route === 'projects/milestones') return routeAllowed(profile, 'projects/list');
  const info = routeInfo(route);
  return (!info.need || roleCan(profile, info.need)) && menuItemEnabled(profile, route);
}

/**
 * The menu for the signed-in user.
 * hasPage(route) tells whether the loaded modules offer that page to this user (module missing or page hidden → false).
 * → [{ key, label, icon, single, items: [{ route, label }] }]
 */
export function buildMenu(profile, hasPage = () => true) {
  const out = [];
  for (const g of NAV_GROUPS) {
    const all = shownMenu(g.key);
    const items = all.filter((item) => routeAllowed(profile, item.route) && hasPage(item.route)).map((item) => ({ route: item.route, label: item.label }));
    if (!items.length) continue;
    const landing = g.landing ? items.find(({ route }) => route === g.landing) || items[0] : undefined;
    out.push({ key: g.key, label: g.label, icon: GROUP_ICON[g.key] || 'dot', single: all.length === 1, items, landing });
  }
  return out;
}

/** Every route the menu or the off-menu list knows (for checks and docs). */
export function knownRoutes() { return [...ENTRY_BY_ROUTE.keys(), ...Object.keys(OFF_MENU)]; }

// Display and return link only. Access checks still use the shared purchase/orders route.
export function orderListRoute(type) {
  if (type === 'import') return 'quotation-purchase/import';
  if (type === 'domestic') return 'quotation-purchase/domestic';
  return '';
}
