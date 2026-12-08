// Home: the overview. One reading order, top to bottom:
//   1. the period, then the big answers in plain Thai      (erp/modules/home-exec.js)
//   2. "การไหลของงาน": links and current queues at each stage (erp/modules/home-workflow.js)
//   3. "ต้องติดตามวันนี้": one line in words per kind of work  (erp/modules/home-follow.js)
//   4. at most two charts whose title is the conclusion      (erp/modules/home-exec.js)
//   5. "ดูรายละเอียดเพิ่ม": links to the module pages, and everything else folded away (drawn on first open)
// - Every block loads on its own: one failing query shows its own error and never breaks the page.
// - Home only shows shortcuts and blocks that point to a visible menu.
// - Soft-deleted quotations and purchase orders are left out; amounts come from `total` (imported old quotations have no subtotal).
import { user, h, icon, fmt, pageHeader } from '../core.js';
import { routeAllowed } from '../nav.js';
import { staffName } from '../access-log.js';
import { mountExec, hasExecMenu } from './home-exec.js';
import { mountFollow } from './home-follow.js';
import { mountWorkflow } from './home-workflow.js';

function mount(el, ctx) {
  const style=new URL('./home-overview.css',import.meta.url).href;
  if(!document.querySelector('link[href="'+style+'"]'))document.head.append(h('link',{rel:'stylesheet',href:style}));
  const u = user();
  const visible = (path) => routeAllowed(u, path);
  const today = fmt.today();
  let alive = true;
  let chartCleanup = null;

  const actions = [];
  if (visible('quotation/create')) actions.push({ label: 'สร้างใบเสนอราคา', icon: 'plus', primary: true, onClick: () => ctx.navigate('quotation/create') });
  for (const [page,label] of [['create','สร้างใบสั่งซื้อในประเทศ'],['import-create','สร้างใบสั่งซื้อต่างประเทศ']])
    if (visible('quotation-purchase/'+page)) actions.push({ label, icon:'plus', onClick:() => ctx.navigate('quotation-purchase/'+page) });
  pageHeader(el, { title: `สวัสดี คุณ ${staffName(u)}`, subtitle: `ภาพรวมงาน ณ วันที่ ${fmt.date(today)}`, actions });

  /* --- 1. the period and the big answers */
  const exec = mountExec({ today, visible });
  if (exec.top) el.append(exec.top);

  const workflow = mountWorkflow(el, visible);

  /* --- 3. to follow up today */
  const follow = mountFollow(el, { today, visible });

  /* --- 4. the charts */
  if (exec.charts) el.append(exec.charts);

  /* --- 5. everything else stays one click away: module pages, and the detailed cards and charts folded below */
  const more = [
    ['quotation/quotes', 'ใบเสนอราคาทั้งหมด'], ['quotation-purchase/domestic', 'ใบสั่งซื้อในประเทศ'], ['quotation-purchase/import', 'ใบสั่งซื้อต่างประเทศ'],
    ['quotation-purchase/history-overview', 'ประวัติจัดซื้อในประเทศ'], ['quotation-purchase/import-history-overview', 'ประวัติจัดซื้อต่างประเทศ'],
    ['finance/invoices', 'ใบแจ้งหนี้'], ['finance/profit', 'รายงานกำไร'], ['cost/history', 'ประวัติการคิดต้นทุน'],
  ].filter(([to]) => visible(to));
  // the receivables chart of charts-home.js is not asked for: the detail card "ลูกค้าค้างจ่ายนานแค่ไหน" shows the same sums
  const chartParts = {
    quotation: visible('quotation/quotes'),
    purchase: visible('quotation-purchase/list'),   // the current orders of both lists (the page "ภาพรวมจัดซื้อ" was removed)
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
  if (!workflow.shown && !follow.shown && !more.length && !hasFold && !hasExecMenu(visible)) {
    el.append(h('div', { class: 'card empty' }, h('div', { class: 'big' }, icon('home')),
      h('div', { class: 't' }, 'ยังไม่มีข้อมูลสรุปสำหรับบัญชีนี้'), h('div', null, 'เลือกเมนูหลักเพื่อเริ่มทำงาน')));
  }

  return () => {
    alive = false;
    exec.stop();
    follow.stop();
    workflow.stop();
    if (chartCleanup) { try { chartCleanup(); } catch (e) { console.error(e); } }
  };
}

export default {
  id: 'home',
  title: 'ภาพรวม',
  pages: [{ id: 'dashboard', title: 'ภาพรวม', mount }],
};
