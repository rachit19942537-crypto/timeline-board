import { h, sb, fmt } from '../core.js';
import { columnChart } from '../chart-columns.js';
import { importPack, readPages, MIN_STEP_SAMPLES } from '../insights-biz-data.js';
import { bizFace } from './insights-sales.js';

export const meta = { key: 'import', label: 'ของต่างประเทศ', needs: ['purchase/tracking'] };
const FIELDS = 'id,product,state,step,cancel_reason,step_changed_at,contract_due,deleted_at,' +
  Array.from({ length: 11 }, (_, i) => 'step' + (i + 1) + '_date').join(',');

function sheet() {
  const href = new URL('./insights-biz.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + href + '"]')) document.head.append(h('link', { rel: 'stylesheet', href }));
}
const level = (pack) => (pack.leadReady ? 'good' : pack.lead.some((s) => s.enough) ? 'low' : 'none');

async function read(ctx) {
  const rows = await readPages(() => sb.from('erp_import_jobs').select(FIELDS).is('deleted_at', null).order('id'), ctx.signal);
  return importPack(rows, ctx.today);
}

export async function summary(ctx) {
  const pack = await read(ctx);
  const current = pack.perStep.reduce((best, row) => (row.count > best.count ? row : best), pack.perStep[0]);
  return { label: 'งานที่อยู่ขั้นนี้มากสุด', value: current ? current.label : '—', confidence: level(pack), count: pack.count, from: null, to: null };
}

export async function mount(host, ctx) {
  sheet();
  const { kit } = ctx;
  try {
    const pack = await read(ctx);
    if (ctx.signal.aborted) return { stop() {} };
    const thin = !pack.leadReady;
    const face = bizFace(kit);
    const busiest = pack.perStep.reduce((best, row) => (row.count > (best ? best.count : -1) ? row : best), null);
    host.replaceChildren(h('div', { class: 'ins-biz' },
      h('p', { class: 'insb-lede' }, 'คาดวันของถึงเมื่อทุกขั้นมีวันที่ครบอย่างน้อย ' + MIN_STEP_SAMPLES + ' งาน'),
      h('div', { class: 'insb-hero-grid' },
        face.hero({ label: 'งานทั้งหมด', value: fmt.num(pack.count) + ' งาน', sub: busiest && busiest.count ? 'มากสุดที่ ' + busiest.label : 'ยังไม่มีงานในขั้น', spark: pack.perStep.map((r) => r.count) }),
        face.hero({ label: 'ยังไม่ยืนยันขั้น', value: fmt.num(pack.unconfirmed) + ' งาน' }),
        face.hero({ label: 'ยกเลิก', value: fmt.num(pack.cancelled) + ' งาน' })),
      kit.badge(level(pack), pack.count, null, null),
      kit.section('จำนวนงานแต่ละขั้น', pack.perStep.some((r) => r.count) ? columnChart(pack.perStep.map((r) => ({ key: String(r.step), label: r.label, value: r.count })), { unit: 'งาน', label: 'จำนวนงานแต่ละขั้น', ranked: false, hi: false }) : kit.empty('ยังไม่มีงานในขั้น')),
      kit.section('งานที่ค้างขั้นนี้นานสุด', pack.stuck.length ? h('ul', { class: 'ins-list' }, pack.stuck.map((r) => h('li', null, h('span', null, r.product), h('span', null, r.label + (r.days == null ? ' · ไม่ทราบวัน' : ' · ' + fmt.num(r.days) + ' วัน'))))) : kit.empty('ยังไม่มีงานที่ค้างขั้นนาน')),
      kit.section('กำหนดส่งตามสัญญาที่กำลังจะถึง', pack.dueSoon.length ? h('ul', { class: 'ins-list' }, pack.dueSoon.map((r) => h('li', null, h('span', null, r.product), h('span', null, fmt.date(r.due))))) : h('p', null, 'ไม่มีกำหนดส่งที่ยังมาไม่ถึง')),
      pack.dueLate.length ? h('p', null, 'เลยกำหนดส่งแล้ว ' + fmt.num(pack.dueLate.length) + ' งาน') : null,
      kit.section('ระยะเวลาแต่ละขั้น',
        thin ? h('p', { role: 'status' }, 'ข้อมูลยังไม่พอ จะไม่คาดวันของถึง เมื่อขั้นไหนมีวันที่ครบทั้งสองฝั่งอย่างน้อย ' + MIN_STEP_SAMPLES + ' งาน ขั้นนั้นจะเริ่มใช้ได้เอง') : h('p', null, 'ครบทุกขั้นแล้ว จึงคาดวันของถึงจากค่ากลางของงานที่มีวันที่จริง'),
        h('ul', { class: 'ins-list' }, pack.lead.map((r) => h('li', null, h('span', null, r.label), h('span', null, r.enough ? 'ใช้ได้ · ' + fmt.num(r.median) + ' วัน จาก ' + fmt.num(r.samples) + ' งาน' : 'ยังไม่พอ · มี ' + fmt.num(r.samples) + ' งาน'))))),
      kit.method('นับเฉพาะงานที่ไม่ได้ลบ ระยะเวลาของขั้นคือวันของขั้นนั้นลบวันของขั้นก่อนหน้า ใช้เฉพาะคู่ที่มีทั้งสองวัน และไม่นับคู่ที่วันย้อนกลับ')));
  } catch {
    host.replaceChildren(kit.empty('อ่านงานของต่างประเทศไม่สำเร็จ'));
  }
  return { stop() {} };
}
