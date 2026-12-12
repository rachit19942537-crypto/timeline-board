import { h, sb, fmt } from '../core.js';
import { columnChart } from '../chart-columns.js';
import { profitPack, readPages, DEFAULT_MARGIN } from '../insights-biz-data.js';

export const meta = { key: 'profit', label: 'กำไร', needs: ['finance/profit'] };
const REPORTS = 'id,job_name,customer,fiscal_year,product,sales,total_cost,net';
const PROJECTS = 'id,name,job_no,status,bid_result,sheet_stage,fiscal_year,fiscal_year_label';

function sheet() {
  const href = new URL('./insights-biz.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + href + '"]')) document.head.append(h('link', { rel: 'stylesheet', href }));
}
const money = (n) => fmt.money(n) + ' บาท';
const level = (years) => (years >= 3 ? 'good' : years ? 'low' : 'none');
const cols = (rows, label) => columnChart(rows.map((r) => ({
  key: String(r.key), label: r.label, value: r.total,
  note: r.margin == null ? fmt.num(r.count) + ' งาน' : 'อัตรากำไร ' + fmt.num(r.margin, 2) + '%',
})), { unit: 'บาท', label, hi: false });

async function read(ctx) {
  const reports = await readPages(() => sb.from('erp_cost_reports').select(REPORTS).order('id'), ctx.signal);
  let projects = [];
  if (ctx.allowed('projects/analysis')) {
    try { projects = await readPages(() => sb.from('erp_projects').select(PROJECTS).order('id'), ctx.signal); }
    catch { projects = await readPages(() => sb.from('erp_projects').select(PROJECTS.replace(',sheet_stage', '')).order('id'), ctx.signal); }
  }
  return { reports, projects };
}

export async function summary(ctx) {
  const { reports, projects } = await read(ctx);
  const pack = profitPack(reports, projects, {});
  return { label: 'กำไรตามแผน', value: money(pack.planned), confidence: level(pack.years), count: pack.count, from: pack.from, to: pack.to };
}

export async function mount(host, ctx) {
  sheet();
  const { kit } = ctx;
  try {
    const loaded = await read(ctx);
    if (ctx.signal.aborted) return { stop() {} };
    let line = DEFAULT_MARGIN;
    const paint = () => {
      const pack = profitPack(loaded.reports, loaded.projects, { line });
      host.replaceChildren(h('div', { class: 'ins-biz' },
        h('p', null, pack.labelNote),
        h('div', { class: 'ins-kpis' }, kit.kpi('กำไรตามแผนรวม', money(pack.planned)), kit.kpi('งานที่ต่ำกว่าเส้น', fmt.num(pack.below.length) + ' งาน')),
        kit.badge(level(pack.years), pack.count, pack.from, pack.to),
        kit.section('อัตรากำไรตามสินค้า', pack.byProduct.length ? cols(pack.byProduct, 'กำไรตามสินค้า') : kit.empty()),
        kit.section('อัตรากำไรตามลูกค้า', pack.byCustomer.length ? cols(pack.byCustomer, 'กำไรตามลูกค้า') : kit.empty()),
        kit.section('อัตรากำไรตามปี', pack.byYear.length ? cols(pack.byYear, 'กำไรตามปีงบ') : kit.empty()),
        kit.section('งานที่ต่ำกว่าเส้นกำไร',
          h('label', null, 'เส้นกำไร (%) ', h('input', { type: 'number', min: '0', max: '100', step: '1', value: String(line), 'aria-label': 'เส้นกำไรเป็นเปอร์เซ็นต์',
            onchange: (e) => { const n = Number(e.target.value); if (Number.isFinite(n)) { line = Math.min(100, Math.max(0, n)); paint(); } } })),
          pack.below.length ? h('ul', { class: 'ins-list' }, pack.below.slice(0, 12).map((r) => h('li', null, h('span', null, r.name), h('span', null, fmt.num(r.margin, 2) + '% · ' + money(r.total))))) : h('p', null, 'ไม่มีงานที่ต่ำกว่าเส้นนี้')),
        kit.section('กำไรที่คาดจากงานในมือ',
          h('p', null, 'จับคู่ใบคิดราคากับโครงการที่ยังเปิดอยู่ได้ ' + fmt.num(pack.matched) + ' งาน'),
          h('p', null, 'ต่ำ ' + money(pack.scenarios.low.total) + ' · กลาง ' + money(pack.scenarios.mid.total) + ' · สูง ' + money(pack.scenarios.high.total)),
          h('p', null, 'ใบที่จับคู่ไม่ได้ รวมกำไรตามแผน ' + money(pack.unmatchedNet) + ' ไม่ถูกคูณด้วยโอกาส')),
        kit.method('อัตรากำไรคือกำไรหารยอดขาย เฉพาะใบที่มียอดขาย เส้นเริ่มที่ ' + DEFAULT_MARGIN + '% กำไรที่คาดใช้โอกาสชุดเดียวกับหน้ายอดขาย และเฉพาะใบที่ชื่อตรงกับโครงการปีเดียวกัน')));
    };
    paint();
  } catch {
    host.replaceChildren(kit.empty('อ่านกำไรตามแผนไม่สำเร็จ'));
  }
  return { stop() {} };
}
