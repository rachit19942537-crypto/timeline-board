import { h, sb, fmt } from '../core.js';
import { columnChart, ringChart } from '../chart-columns.js';
import { receivablePack, readPages, shareTop } from '../insights-biz-data.js';
import { bizFace } from './insights-sales.js';

export const meta = { key: 'receivable', label: 'เงินค้างรับ', needs: ['finance/income-register'] };
const JOBS = 'id,fiscal_label,fiscal_year,company_id,agency,item,job_no,total,received,status,deleted_at';
const PAYMENTS = 'id,received_on,amount,deleted_at';

function sheet() {
  const href = new URL('./insights-biz.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + href + '"]')) document.head.append(h('link', { rel: 'stylesheet', href }));
}
const money = (n) => fmt.money(n) + ' บาท';
const cols = (rows, label, ranked = false) => columnChart(rows.map((r) => ({
  key: String(r.key), label: r.label, value: r.total, note: fmt.num(r.count) + ' งาน',
})), { unit: 'บาท', label, ranked, hi: false });

async function read(ctx) {
  const jobs = await readPages(() => sb.from('erp_income_jobs').select(JOBS).is('deleted_at', null).order('id'), ctx.signal);
  let payments = [];
  let paymentNote = '';
  try { payments = await readPages(() => sb.from('erp_income_payments').select(PAYMENTS).is('deleted_at', null).order('id'), ctx.signal); }
  catch { paymentNote = 'อ่านรายการรับเงินไม่ได้'; }
  let companies = [];
  try {
    const { data, error } = await sb.from('erp_company').select('id,code').order('id');
    if (error) throw error;
    companies = data || [];
  } catch { companies = []; }
  return { jobs, payments, companies, paymentNote };
}

export async function summary(ctx) {
  const { jobs, payments, companies } = await read(ctx);
  const pack = receivablePack(jobs, payments, companies);
  const confidence = pack.datedPayments >= 30 ? 'good' : pack.datedPayments >= 10 ? 'low' : 'none';
  return { label: 'เงินค้างรับตอนนี้', value: money(pack.outstanding), confidence, count: pack.count, from: pack.from, to: pack.to };
}

export async function mount(host, ctx) {
  sheet();
  const { kit } = ctx;
  try {
    const loaded = await read(ctx);
    if (ctx.signal.aborted) return { stop() {} };
    const pack = receivablePack(loaded.jobs, loaded.payments, loaded.companies);
    const confidence = pack.datedPayments >= 30 ? 'good' : pack.datedPayments >= 10 ? 'low' : 'none';
    const face = bizFace(kit);
    host.replaceChildren(h('div', { class: 'ins-biz' },
      h('p', { class: 'insb-lede' }, 'งานที่ยังเก็บไม่ครบ เอาราคาทั้งหมดลบยอดที่รับแล้ว'),
      h('div', { class: 'insb-hero-grid' },
        face.hero({ label: 'เงินค้างรับ', value: money(pack.outstanding), spark: pack.byYear.map((r) => r.total) }),
        face.hero({ label: 'เก็บได้แล้ว', value: pack.collected == null ? '—' : fmt.num(pack.collected, 2) + '%', sub: 'จากงานที่ใส่ราคาไว้' }),
        face.hero({ label: 'งานที่ยังไม่ครบ', value: fmt.num(pack.openCount) + ' งาน' })),
      kit.badge(confidence, pack.count, pack.from, pack.to),
      h('p', { role: 'status' }, loaded.paymentNote || pack.timingReason),
      kit.section('ค้างรับตามปีงบ', pack.byYear.length ? cols(pack.byYear, 'เงินค้างรับตามปีงบ') : kit.empty('ยังไม่มียอดค้างรับตามปี')),
      kit.section('ค้างรับตามบริษัท', pack.byCompany.length ? ringChart(shareTop(pack.byCompany).map((r) => ({ key: r.key, label: r.label, value: r.total })), { unit: 'บาท', label: 'เงินค้างรับตามบริษัท' }) : kit.empty('ยังไม่มียอดค้างรับตามบริษัท')),
      kit.section('ค้างรับตามหน่วยงาน', pack.byAgency.length ? cols(pack.byAgency, 'เงินค้างรับตามหน่วยงาน', true) : kit.empty('ยังไม่มียอดค้างรับตามหน่วยงาน')),
      kit.section('งานที่ค้างมากสุด', pack.biggest.length ? h('ul', { class: 'ins-list' }, pack.biggest.map((r) => h('li', null, h('span', null, r.name), h('span', null, money(r.total))))) : kit.empty('ยังไม่มีงานที่มียอดค้าง')),
      pack.unknownTotal ? h('p', null, 'มี ' + fmt.num(pack.unknownTotal) + ' งานที่ไม่ได้ใส่ราคาทั้งหมด จึงไม่นำไปรวม') : null,
      kit.method('เงินค้างรับคืองานที่สถานะยังไม่ใช่ครบแล้ว เอาราคาทั้งหมดลบยอดที่รับแล้ว จะไม่เดาจำนวนวัน เพราะวันที่รับเงินยังไม่พอ')));
  } catch {
    host.replaceChildren(kit.empty('อ่านเงินค้างรับไม่สำเร็จ'));
  }
  return { stop() {} };
}
