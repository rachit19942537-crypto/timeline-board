// Home: the overview. One reading order, top to bottom:
//   1. the period, then the big answers in plain Thai      (erp/modules/home-exec.js)
//   2. "ต้องติดตามวันนี้": one line in words per kind of work  (erp/modules/home-follow.js — other modules add a line there)
//   3. at most two charts whose title is the conclusion      (erp/modules/home-exec.js)
//   4. "ดูรายละเอียดเพิ่ม": links to the module pages, and everything else folded away (drawn on first open)
// - Every block loads on its own: one failing query shows its own error and never breaks the page.
// - Home only shows shortcuts and blocks that point to a visible menu.
// - Soft-deleted quotations and purchase orders are left out; amounts come from `total` (imported old quotations have no subtotal).
import { user, h, icon, fmt, pageHeader } from '../core.js';
import { routeAllowed } from '../nav.js';
import { mountExec, hasExecMenu } from './home-exec.js';
import { mountFollow } from './home-follow.js';

function mount(el, ctx) {
  const u = user();
  const visible = (path) => routeAllowed(u, path);
  const today = fmt.today();
  let alive = true;
  let chartCleanup = null;

  const actions = [];
  if (visible('quotation/create')) actions.push({ label: 'สร้างใบเสนอราคา', icon: 'plus', primary: true, onClick: () => ctx.navigate('quotation/create') });
  if (visible('quotation-purchase/create')) actions.push({ label: 'สร้างใบสั่งซื้อ', icon: 'plus', onClick: () => ctx.navigate('quotation-purchase/create') });
  pageHeader(el, { title: `สวัสดี คุณ ${u.name}`, subtitle: `ภาพรวมงาน ณ วันที่ ${fmt.date(today)}`, actions });

  /* --- 1. the period and the big answers */
  const exec = mountExec({ today, visible });
  if (exec.top) el.append(exec.top);

  /* --- 2. to follow up today */
  const follow = mountFollow(el, { today, visible });

  /* --- 3. the charts */
  if (exec.charts) el.append(exec.charts);

  /* --- 4. everything else stays one click away: module pages, and the detailed cards and charts folded below */
  const more = [
    ['quotation/dashboard', 'ภาพรวมใบเสนอราคา'], ['quotation-purchase/dashboard', 'ภาพรวมจัดซื้อ'],
    ['finance/invoices', 'ใบแจ้งหนี้'], ['finance/profit', 'รายงานกำไร'], ['cost/history', 'ประวัติการคิดต้นทุน'],
  ].filter(([to]) => visible(to));
  // the receivables chart of charts-home.js is not asked for: the detail card "ลูกค้าค้างจ่ายนานแค่ไหน" shows the same sums
  const chartParts = {
    quotation: visible('quotation/quotes'),
    purchase: visible('quotation-purchase/dashboard'),
    cost: visible('cost/history'),
  };
  const showCharts = Object.values(chartParts).some(Boolean);
  const hasFold = showCharts || exec.detailTopics.length > 0;
  const foldTopics = [...exec.detailTopics, chartParts.quotation && 'สถานะใบเสนอราคา', chartParts.quotation && 'ลูกค้ารายใหญ่',
    chartParts.purchase && 'สถานะใบสั่งซื้อ', chartParts.cost && 'ต้นทุนนำเข้า'].filter(Boolean);
  if (more.length || hasFold) {
    const cards = h('div', { class: 'ov-detail' });
    const host = h('div', { class: 'home-charts' });
    const fold = h('details', { class: 'exec-more ov-more' },
      h('summary', null, h('span', { class: 'ov-more-title' }, icon('chart'), 'กราฟและตัวเลขแบบละเอียด'),
        h('span', { class: 'ov-more-note' }, foldTopics.join(' · ')),
        h('span', { class: 'ov-more-open' }, icon('chevron-down'))),
      cards, host);
    let asked = false;
    fold.addEventListener('toggle', () => {
      if (!fold.open || asked) return;
      asked = true;
      exec.showDetail(cards);
      if (!showCharts) return;
      host.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' })));
      const unavailable = () => host.replaceChildren(h('p', { class: 'alert info', role: 'status' }, 'โหลดกราฟไม่สำเร็จ กรุณาเปิดหน้านี้อีกครั้ง'));
      import('./charts-home.js').then(async (mod) => {
        if (!alive) return;
        host.replaceChildren();
        const ret = await mod.render(host, { navigate: ctx.navigate, params: [], today, parts: chartParts });
        if (typeof ret === 'function') { if (alive) chartCleanup = ret; else ret(); }
      }).catch((e) => { console.warn('home: charts', e); if (alive) unavailable(); });
    });
    el.append(h('div', { class: 'section-head' }, h('h3', null, 'ดูรายละเอียดเพิ่ม'), h('span', { class: 'note' }, 'เปิดหน้าของแต่ละงาน หรือกางกราฟแบบละเอียดด้านล่าง')),
      h('div', { class: 'exec-links' }, more.map(([to, label]) => h('a', { class: 'btn subtle small', href: '#/' + to }, label, icon('arrow', 'sm')))),
      ...(hasFold ? [fold] : []));
  }

  // Every block above belongs to a hidden menu group: say so instead of leaving an empty page.
  if (!follow.shown && !more.length && !hasFold && !hasExecMenu(visible)) {
    el.append(h('div', { class: 'card empty' }, h('div', { class: 'big' }, icon('home')),
      h('div', { class: 't' }, 'ยังไม่มีข้อมูลสรุปสำหรับบัญชีนี้'), h('div', null, 'เลือกเมนูหลักเพื่อเริ่มทำงาน')));
  }

  return () => {
    alive = false;
    exec.stop();
    follow.stop();
    if (chartCleanup) { try { chartCleanup(); } catch (e) { console.error(e); } }
  };
}

export default {
  id: 'home',
  title: 'ภาพรวม',
  pages: [{ id: 'dashboard', title: 'ภาพรวม', mount }],
};
