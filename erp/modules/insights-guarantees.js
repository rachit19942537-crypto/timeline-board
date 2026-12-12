import { h, sb, fmt } from '../core.js';
import { columnChart } from '../chart-columns.js';
import { guaranteePack, readPages } from '../insights-biz-data.js';
import { bizFace } from './insights-sales.js';

export const meta = { key: 'guarantees', label: 'หนังสือค้ำประกัน', needs: ['finance/guarantees'] };

function sheet() {
  const href = new URL('./insights-biz.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + href + '"]')) document.head.append(h('link', { rel: 'stylesheet', href }));
}
const money = (n) => fmt.money(n) + ' บาท';
const level = (n) => (n >= 30 ? 'good' : n >= 10 ? 'low' : 'none');

async function read(ctx) {
  const [rows, limits] = await Promise.all([
    readPages(() => sb.from('erp_guarantees').select('id,company_code,subject,guarantee_amount,start_date,end_date,returned,bank,pool_code,guarantee_type,deleted_at').is('deleted_at', null).order('id'), ctx.signal),
    readPages(() => sb.from('erp_guarantee_limits').select('id,fiscal_year,bank,branch,owner_code,pool_codes,members,collateral,limit_amount,reported_used,reported_left,deleted_at').is('deleted_at', null).order('id'), ctx.signal),
  ]);
  return guaranteePack(rows, limits, ctx.today);
}

export async function summary(ctx) {
  const pack = await read(ctx);
  return {
    label: 'เงินค้ำที่ยังมีผล', value: money(pack.openAmount), confidence: level(pack.datedOpen),
    count: pack.openCount, from: pack.limitYear, to: pack.limitYear,
  };
}

export async function mount(host, ctx) {
  sheet();
  const { kit } = ctx;
  try {
    const pack = await read(ctx);
    if (ctx.signal.aborted) return { stop() {} };
    const list = (rows) => rows.length ? h('ul', { class: 'ins-list' }, rows.slice(0, 8).map((r) => h('li', null, h('span', null, r.subject), h('span', null, money(r.amount || 0))))) : h('p', { role: 'status' }, 'ไม่มี');
    const face = bizFace(kit);
    host.replaceChildren(h('div', { class: 'ins-biz' },
      h('p', { class: 'insb-lede' }, 'หนังสือที่ยังไม่คืน และยังไม่เลยวันสิ้นสุด'),
      h('div', { class: 'insb-hero-grid' },
        face.hero({ label: 'ยังมีผล', value: money(pack.openAmount), sub: fmt.num(pack.openCount) + ' ฉบับ', spark: pack.schedule.map((m) => m.total) }),
        face.hero({ label: 'เลยกำหนด ยังไม่คืน', value: fmt.num(pack.overdue.length) + ' ฉบับ', sub: money(pack.overdueAmount) }),
        face.hero({ label: 'ไม่มีวันสิ้นสุด', value: fmt.num(pack.noEnd.length) + ' ฉบับ', sub: 'ยังไม่รู้ว่าวงเงินจะหลุดเมื่อไร' })),
      kit.badge(level(pack.datedOpen), pack.openCount, pack.limitYear, pack.limitYear),
      kit.section('วงเงินที่จะหลุดใน 24 เดือน', pack.schedule.some((m) => m.total) ? columnChart(pack.schedule.map((m) => ({ key: m.month, label: m.label, value: m.total, note: fmt.num(m.count) + ' ฉบับ' })), { unit: 'บาท', label: 'วงเงินที่จะหลุดแต่ละเดือน', ranked: false, hi: false }) : kit.empty('ยังไม่มีหนังสือที่มีผลและมีวันสิ้นสุดในช่วง 24 เดือน')),
      kit.section('วงเงินใช้ไปตอนนี้ และหลังหลุดใน 24 เดือน', pack.pools.length ? h('ul', { class: 'ins-list' }, pack.pools.map((p) => h('li', null, h('span', null, p.name), h('span', null, 'ใช้ ' + money(p.used) + ' → เหลือผูก ' + money(p.usedAfter))))) : kit.empty('ยังไม่มีวงเงินของปีนี้')),
      kit.section('เลยวันสิ้นสุด แต่ยังไม่บันทึกว่าคืน', list(pack.overdue), h('p', null, 'รวม ' + money(pack.overdueAmount))),
      kit.section('ไม่มีวันสิ้นสุด จึงยังไม่รู้ว่าวงเงินจะหลุดเมื่อไร', list(pack.noEnd)),
      kit.method('หนังสือที่ยังมีผลใช้กฎเดียวกับหน้าหนังสือค้ำประกัน คือยังไม่คืนและยังไม่เลยวันสิ้นสุด เดือนที่วงเงินหลุดมาจากวันสิ้นสุด ฉบับที่ไม่มีวันสิ้นสุดไม่ถูกใส่เข้ากราฟ')));
  } catch {
    host.replaceChildren(kit.empty('อ่านหนังสือค้ำประกันไม่สำเร็จ'));
  }
  return { stop() {} };
}
