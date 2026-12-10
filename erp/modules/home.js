// Home displays permitted work queues, project charts, and one company-figures topic at a time.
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


  const actions = [];
  if (visible('quotation/create')) actions.push({ label: 'สร้างใบเสนอราคา', icon: 'plus', primary: true, onClick: () => ctx.navigate('quotation/create') });
  for (const [page,label] of [['create','สร้างใบสั่งซื้อในประเทศ'],['import-create','สร้างใบสั่งซื้อต่างประเทศ']])
    if (visible('quotation-purchase/'+page)) actions.push({ label, icon:'plus', onClick:() => ctx.navigate('quotation-purchase/'+page) });
  pageHeader(el, { title: `สวัสดี คุณ ${staffName(u)}`, subtitle: `ภาพรวมงาน ณ วันที่ ${fmt.date(today)}`, actions });

  /* Current work and balances */
  const exec = mountExec({ today, visible });
  if (exec.top) el.append(exec.top);

  const workflow = mountWorkflow(el, visible);

  /* --- 3. to follow up today */
  const follow = mountFollow(el, { today, visible });

  /* --- 4. the charts */
  if (exec.charts) el.append(exec.charts);

  /* Company figures and shortcuts */
  const more = [
    ['quotation/quotes', 'ใบเสนอราคาทั้งหมด'], ['quotation-purchase/domestic', 'ใบสั่งซื้อในประเทศ'], ['quotation-purchase/import', 'ใบสั่งซื้อต่างประเทศ'],
    ['quotation-purchase/history-overview', 'ประวัติจัดซื้อในประเทศ'], ['quotation-purchase/import-history-overview', 'ประวัติจัดซื้อต่างประเทศ'],
    ['finance/invoices', 'ใบแจ้งหนี้'], ['finance/profit', 'รายงานกำไร'], ['cost/history', 'ประวัติการคิดต้นทุน'],
  ].filter(([to]) => visible(to));
  if (exec.topics) el.append(exec.topics);
  if (more.length) el.append(h('div', { class: 'section-head' }, h('h3', null, 'เปิดหน้ารายการ')),
    h('div', { class: 'exec-links' }, more.map(([to,label])=>h('a',{class:'btn subtle small',href:'#/'+to},label,icon('arrow','sm')))));

  // Every block above belongs to a hidden menu group: say so instead of leaving an empty page.
  if (!workflow.shown && !follow.shown && !more.length && !exec.topics && !hasExecMenu(visible)) {
    el.append(h('div', { class: 'card empty' }, h('div', { class: 'big' }, icon('home')),
      h('div', { class: 't' }, 'ยังไม่มีข้อมูลสรุปสำหรับบัญชีนี้'), h('div', null, 'เลือกเมนูหลักเพื่อเริ่มทำงาน')));
  }

  return () => {
    exec.stop();
    follow.stop();
    workflow.stop();
  };
}

export default {
  id: 'home',
  title: 'ภาพรวม',
  pages: [{ id: 'dashboard', title: 'ภาพรวม', mount }],
};
