// Run with node erp/alert-center-preview.mjs, then open http://127.0.0.1:5293.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const allowed = new Set([
  'alert-center.js', 'alert-center.css', 'core.css', 'chart-depth.css', 'modules/home-follow.js', 'card-peek.js',
  'nav.js', 'insights-tabs.js', 'features.js', 'exec-data.js', 'home-data.js', 'report-values.js',
  'import-tracking.js', 'project-stations.js', 'project-status.js', 'bids-data.js',
]);
const mock = String.raw`
export const calls = [], fail = new Set(), aborted = [];
export let held = false;
export function hold(value = true) { held = value; }
const invoice = (id, due_date, paid_amount = 0) => ({
  id, due_date, total: 100, paid_amount, doc_no: 'TEST-' + id, customer: { name: '<ลูกค้าจำลอง>' },
});
const data = {
  erp_invoices: [
    invoice('late', '2026-12-20'), invoice('today', '2026-12-21'),
    invoice('soon', '2026-12-28'), invoice('soon', '2026-12-28'), invoice('paid', '2026-12-21', 100),
  ],
  erp_purchase_orders: [
    { id: 'po', expected_date: '2026-12-22', purchase_type: 'domestic', doc_no: 'TEST-PO' },
    { id: 'future', expected_date: '2027-01-21' }, { id: 'undated' },
  ],
  erp_shipments: [{ id: 'ship', ref_no: 'TEST-SHIP', eta: '2026-12-21T18:30:00Z' }],
  erp_guarantees: Array.from({ length: 200 }, (_, i) => ({ id: i, subject: 'ทดสอบ ' + i, end_date: '2026-12-30' })),
};
export const sb = {
  from(table) {
    calls.push(table);
    return {
      select() { return this; }, in() { return this; }, lte() { return this; },
      order() { return this; }, limit() { return this; }, is() { return this; },
      eq() { return this; }, neq() { return this; },
      abortSignal(signal) {
        if (held) return new Promise(resolve => signal.addEventListener('abort', () => {
          aborted.push(table); resolve({ error: true });
        }, { once: true }));
        return Promise.resolve(fail.has(table) ? { error: true } : { data: data[table] || [] });
      },
    };
  },
};
export function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'hidden') node.hidden = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child != null && child !== false) node.append(child);
  }
  return node;
}
export const fmt = {
  today: () => '2026-12-21', date: s => s, num: String, money: String,
  dateTime: s => new Date(s).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }),
};
export const openModal = () => {}, peekMotion = () => {}, icon = () => {}, dbError = String, statusBadge = String;
`;

const fixture = String.raw`
import { mountAlerts } from './alert-center.js';
import { calls, fail, hold, aborted } from './core.js';
const bell = document.querySelector('#bell');
const badge = () => bell.querySelector('.erp-alert-badge');
const panel = () => document.querySelector('#erp-alert-panel');
const select = s => document.querySelector(s);
const next = () => new Promise(resolve => setTimeout(resolve, 0));
const invoiceRoutes = ['finance/invoices', 'finance/receipts'];
const purchaseRoutes = ['quotation-purchase/receive', 'quotation-purchase/domestic-receive', 'purchase/shipments'];
const guaranteeRoutes = ['finance/guarantees', 'finance/guarantees/follow'];
const fullAccess = [...invoiceRoutes, ...purchaseRoutes, ...guaranteeRoutes];
let session, routed;
function mount(routes) {
  session?.abort();
  calls.length = 0;
  session = new AbortController();
  mountAlerts({
    button: bell, signal: session.signal, visible: route => routes.includes(route),
    navigate: route => { routed = route; }, userId: 'fixture', menu: () => [],
  });
}
function check(condition, reason) {
  if (!condition) throw new Error(reason);
}
try {
  const opts = new URLSearchParams(location.search);
  if (opts.has('dark')) document.documentElement.dataset.theme = 'dark';
  if (opts.has('still')) document.documentElement.classList.add('fx-off');
  mount(['finance/invoices']);
  await next();
  check(calls.length === 0 && badge().hidden, 'An incomplete grant must not start a query');
  bell.click();
  check(panel().textContent.includes('ไม่มีแหล่ง'), 'No rights message');
  session.abort();
  check(!badge() && !panel() && !bell.hasAttribute('aria-expanded'), 'Abort removes the interface');

  mount(invoiceRoutes);
  await next();
  bell.click();
  check(calls.join() === 'erp_invoices' && badge().textContent === '3', 'Unique invoice count');
  check(document.querySelectorAll('.erp-alert-group li').length === 3, 'Three due groups');
  check(panel().textContent.includes('<ลูกค้าจำลอง>'), 'Literal data text');
  check(panel().textContent.includes('ไม่ระบุเวลา'), 'Date without invented time');
  select('#erp-alert-title').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  check(panel().hidden && document.activeElement === bell, 'Escape and focus restoration');
  bell.click();
  select('.erp-alert-group a').click();
  check(routed === 'finance/invoices/late' && panel().hidden && calls.length === 1, 'Open document and reuse cache');

  fail.add('erp_shipments');
  mount([...invoiceRoutes, ...purchaseRoutes]);
  await next();
  bell.click();
  check(badge().textContent === '4+' && panel().textContent.includes('โหลดไม่สำเร็จ'), 'Partial purchase data');
  fail.clear();
  select('#erp-alert-panel > button').click();
  await next();
  check(badge().textContent === '5' && calls.filter(t => t === 'erp_invoices').length === 1, 'Only failed source retried');
  check(panel().textContent.includes('01:30') && select('[href="#/purchase/shipments/ship"]'), 'Bangkok timestamp and shipment document');
  check(!select('[href="#/quotation-purchase/list/po"]'), 'No unauthorized PO document link');

  mount(guaranteeRoutes);
  await next();
  bell.click();
  check(badge().textContent === '200+' && select('.erp-alert-status').textContent.match(/200/g)?.length === 2, 'Read cap is explicit');
  check(document.querySelectorAll('.erp-alert-group li').length === 20, 'Bounded initial render');
  select('.erp-alert-more').click();
  check(document.querySelectorAll('.erp-alert-group li').length === 40, 'Additional rows remain reachable');

  hold();
  mount(fullAccess);
  session.abort();
  await next();
  check(aborted.length > 0 && !panel(), 'In-flight reads aborted and panel removed');
  hold(false);
  mount([...invoiceRoutes, ...purchaseRoutes]);
  await next();
  bell.click();
  document.querySelector('#checks').textContent = 'PASS permissions, counts, retry, dates, navigation, Escape, abort';
} catch (error) {
  document.querySelector('#checks').textContent = 'FAIL ' + error.message;
  throw error;
}
`;

const markup = `<!doctype html><html lang="th"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/erp/core.css">
<div class="topbar"><div class="t">ERP · ตัวอย่างศูนย์แจ้งเตือน</div><button type="button" id="bell" class="icon-btn" style="position:relative">🔔</button></div>
<p id="checks">Running mocks</p>
<script type="module" src="/erp/fixture.js"></script></html>`;

const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'");
  if (path === '/') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end(markup);
  }
  const name = path.replace(/^\/erp\//, '');
  if (name === 'fixture.js' || name === 'core.js') {
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    return res.end(name === 'fixture.js' ? fixture : mock);
  }
  if (!allowed.has(name)) return res.writeHead(404).end();
  res.setHeader('Content-Type', (name.endsWith('.css') ? 'text/css' : 'text/javascript') + '; charset=utf-8');
  res.end(await readFile(new URL('./' + name, import.meta.url)));
});
server.listen(5293, '127.0.0.1', () => console.log('Mock alert fixture listening on 5293'));
