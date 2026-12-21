// Only known, addressable read views can retain an id. Match their successful
// detail render, since several mounts return before the request finishes.
const detailViews = new Map([
  ['projects/list', ['โครงการ', 'dl.kv']],
  ['sales/customers', ['ลูกค้า', 'dl.sales-detail-grid']],
  ['sales/products', ['สินค้าและบริการ', 'dl.sales-detail-grid']],
  ['purchase/suppliers', ['ผู้ขาย', '.purchase-section']],
  ['sales/quotations', ['ใบเสนอราคา', '.sales-quote-lines']],
  ['purchase/orders', ['ใบสั่งซื้อ', '.purchase-overview']],
  ['purchase/shipments', ['การขนส่งนำเข้า', '.purchase-overview']],
  ['purchase/tracking', ['ติดตามสั่งของต่างประเทศ', '.it-status']],
  ['finance/invoices', ['ใบแจ้งหนี้', 'dl.kv']],
  ['finance/guarantees', ['หนังสือค้ำประกัน', '.lg-details']],
  ['finance/income-register', ['ทะเบียนรับเงินตามงาน', 'a[href="#/finance/income-register"]']],
  ['finance/expenses', ['ค่าใช้จ่าย', 'tbody tr td .badge']],
  ['quotation-purchase/list', ['ใบสั่งซื้อ', 'dialog.qpo-dialog[open]']],
]);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const pageKey = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/;

// Labels come from the current menu, never document titles or storage.
export function destination(path, groups, visible) {
  if (typeof path !== 'string') return null;
  const parts = path.split('/');
  const base = parts.slice(0, 2).join('/');
  if (!pageKey.test(base) || base.startsWith('insights/') ||
      /(?:\/|-)(?:pin|new|create|save|edit|delete)$/.test(base) || !visible(base)) return null;
  if (parts.length === 3 && uuid.test(parts[2]) && detailViews.has(base)) {
    // The legacy detail URL doesn't tell a draft from an issued quotation.
    // Don't retain a shortcut if the user can't see both lists.
    if (base === 'sales/quotations' && (!visible('quotation/quotes') || !visible('quotation/drafts'))) return null;
    const [title, selector] = detailViews.get(base);
    return { path, title, selector, subtitle: 'เอกสาร · ' + parts[2].slice(-8) };
  }
  if (parts.length !== 2) return null;
  for (const group of groups) {
    const item = group.items.find(i => i.route === base);
    if (item) return { path, title: item.label, subtitle: item.label === group.label ? 'เมนูหลัก' : group.label, icon: group.icon };
  }
  return null;
}

// Never persist arbitrary hash parameters. A filtered list opens at its
// ordinary menu entry. Editor and action links aren't visits.
export function visitPath(base, params) {
  if (params.some(p => /^(new|edit|create|save|delete|copy|clone|issue|print)$/i.test(p))) return null;
  const id = params[0];
  if (detailViews.has(base) && uuid.test(id)) return base + '/' + id;
  return base;
}

export function quickStore(userId, resolve, storage = () => window.localStorage) {
  const key = 'erp:quick:v1:' + userId;
  const clean = values => Array.isArray(values) ? [...new Set(values)].filter(p => resolve(p)) : [];
  let fallback;
  function read() {
    let saved;
    try { saved = fallback || JSON.parse(storage().getItem(key)); } catch { /* malformed or blocked */ }
    return { favorites: clean(saved?.favorites), recent: clean(saved?.recent).slice(0, 15) };
  }
  function save(data) {
    try {
      storage().setItem(key, JSON.stringify(data));
      fallback = null;
    } catch { fallback = data; }
  }
  return {
    key, read,
    get temporary() { return !!fallback; },
    visit(path) {
      if (!resolve(path)) return;
      const data = read();
      data.recent = [path, ...data.recent.filter(p => p !== path)].slice(0, 15);
      save(data);
    },
    toggle(path) {
      if (!resolve(path)) return;
      const data = read();
      data.favorites = data.favorites.includes(path)
        ? data.favorites.filter(p => p !== path) : [path, ...data.favorites];
      save(data);
    },
    clear() { save({ favorites: read().favorites, recent: [] }); },
  };
}
