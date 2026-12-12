import { h, sb, fmt } from '../core.js';
import { columnChart, ringChart } from '../chart-columns.js';
import { salesPack, readPages, shareTop, SCENARIOS, chanceFor, yearLabel, billedSalesPack } from '../insights-biz-data.js';

export const meta = { key: 'sales', label: 'ยอดขายและงานในมือ', needs: ['projects/analysis'] };
const PROJECTS = 'id,code,name,job_no,status,bid_result,sheet_stage,fiscal_year,fiscal_year_label,contract_value,product,dept_code,dept_name';
const CONTRACTS = 'id,brand,product,fiscal_year,agency,contract_no,contract_ref,sale_total,status,contract_date,deleted_at';
const HISTORY = 'id,company_code,dept,brand,amount_before_vat,bill_month,bill_year_be,purchase_method,purchase_kind,days_to_pay,intercompany,deleted_at';
const BILLED_NOTE = {
  rights: 'ไม่มีสิทธิ์อ่านประวัติการวางบิล จึงยังไม่แสดงยอดขายจากการวางบิล',
  empty: 'ยังไม่มีประวัติการวางบิล',
  missing: 'ยังอ่านประวัติการวางบิลไม่ได้',
};

function sheet() {
  const href = new URL('./insights-biz.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + href + '"]')) document.head.append(h('link', { rel: 'stylesheet', href }));
}
const money = (n) => fmt.money(n) + ' บาท';
const cols = (rows, label, ranked = false) => columnChart(rows.map((r) => ({
  key: String(r.key), label: r.label, value: r.total, note: fmt.num(r.count) + ' รายการ',
})), { unit: 'บาท', label, ranked, hi: false });
const ring = (rows, label) => ringChart(shareTop(rows).map((r) => ({ key: String(r.key), label: r.label, value: r.total })), { unit: 'บาท', label });
const billCols = (rows, label, ranked = false) => columnChart((rows || []).map((r) => ({
  key: String(r.key), label: r.label, value: r.total, note: fmt.num(r.count) + ' บิล', other: r.key === 'other',
})), { unit: 'บาท', label, ranked, hi: false });
function shareOrCols(rows, label) {
  const live = (rows || []).filter((r) => r.total !== 0);
  if (live.length && live.length <= 6 && live.every((r) => r.total > 0)) return ring(live, label);
  return billCols(live.length ? live : rows, label, (rows || []).length > 8);
}

async function readBilled(ctx) {
  if (!ctx.allowed('finance/sales-history')) return { rows: null, note: 'rights' };
  try {
    const rows = await readPages(() => sb.from('erp_sales_history').select(HISTORY).order('id'), ctx.signal);
    return rows.length ? { rows, note: '' } : { rows: null, note: 'empty' };
  } catch {
    return { rows: null, note: 'missing' };
  }
}

function billedBlock(kit, full, view, note, year, onYear) {
  if (!full) return kit.empty(BILLED_NOTE[note] || BILLED_NOTE.missing);
  const change = full.changePct == null ? 'ไม่มีปีก่อนให้เทียบ' : (full.changePct > 0 ? '+' : '') + fmt.num(full.changePct, 2) + '%';
  const cast = full.forecast.confidence === 'none'
    ? h('p', { role: 'status' }, 'ข้อมูลยังไม่พอ จะไม่พยากรณ์รายเดือน เพราะรายการที่มีทั้งปีและเดือนมี ' + fmt.num(full.usedRows) + ' รายการ และยังไม่ครบทุกเดือนของปี')
    : kit.forecastChart(full.forecast.series, full.forecast.months);
  const thinPay = view.pay.filter((r) => !r.enough);
  const readyPay = view.pay.filter((r) => r.enough);
  const payBody = !view.pay.length
    ? h('p', { role: 'status' }, 'ข้อมูลยังไม่พอ จะไม่เดาว่าเก็บเงินได้ในกี่วัน เพราะยังไม่มีจำนวนวันที่บันทึกไว้')
    : h('div', null,
      readyPay.length ? columnChart(readyPay.map((r) => ({
        key: String(r.year), label: String(r.year), value: r.median, note: fmt.num(r.count) + ' บิล',
      })), { unit: 'วัน', label: 'ค่ากลางของวันที่รอรับเงิน', ranked: false, hi: false, short: (v) => fmt.num(v, 1), full: (v) => fmt.num(v, 1) + ' วัน' }) : null,
      thinPay.length ? h('p', { role: 'status' }, 'ข้อมูลยังไม่พอในปี ' + thinPay.map((r) => r.year + ' (' + fmt.num(r.count) + ' บิล)').join(', ') + ' เพราะยังไม่ถึง 10 บิล จึงยังไม่แสดงค่ากลาง') : null);
  return h('div', { class: 'ins-billed' },
    h('p', null, 'ยอดก่อนภาษีมูลค่าเพิ่ม และไม่รวมบิลที่ขายระหว่างบริษัทในเครือเดียวกัน'),
    h('div', { class: 'ins-kpis' },
      kit.kpi('ก่อนภาษีปี ' + full.thisYear, money(full.thisTotal)),
      kit.kpi('ก่อนภาษีปี ' + full.lastYear, money(full.lastTotal)),
      kit.kpi('เปลี่ยนจากปีก่อน', change),
      kit.kpi('จำนวนบิลปีนี้', fmt.num(full.thisBills) + ' บิล')),
    kit.badge(full.forecast.confidence, full.usedRows, full.from, full.to),
    kit.section('ยอดวางบิลแต่ละปี', full.byYear.length ? billCols(full.byYear, 'ยอดวางบิลแต่ละปีปฏิทิน') : kit.empty('ยังไม่มีบิลที่ระบุปี')),
    kit.section('พยากรณ์จากบิลรายเดือน', cast, h('p', null, 'ไม่ได้ใช้ ' + fmt.num(full.leftOut) + ' รายการ เพราะไม่มีปีหรือเดือนที่วางบิล')),
    h('label', { class: 'ins-year' }, 'ดูแยกตามปี', h('select', { 'aria-label': 'เลือกปีของยอดวางบิล', onchange: (e) => onYear(e.target.value) },
      h('option', { value: 'all', selected: year === 'all' }, 'ทุกปี'),
      ...full.years.map((y) => h('option', { value: String(y), selected: String(y) === year }, String(y))))),
    kit.section('ตามบริษัท', view.byCompany.length ? shareOrCols(view.byCompany, 'ยอดวางบิลตามบริษัท') : kit.empty()),
    kit.section('ตามหน่วยงาน', view.byDept.length ? billCols(view.byDept, 'ยอดวางบิลตามหน่วยงาน') : kit.empty()),
    kit.section('ตามยี่ห้อ', view.byBrand.length ? shareOrCols(view.byBrand, 'ยอดวางบิลตามยี่ห้อ') : kit.empty()),
    kit.section('ตามวิธีซื้อ', view.byMethod.length ? shareOrCols(view.byMethod, 'ยอดวางบิลตามวิธีซื้อ') : kit.empty()),
    kit.section('ตามประเภทการซื้อ', view.byKind.length ? shareOrCols(view.byKind, 'ยอดวางบิลตามประเภท') : kit.empty()),
    kit.section('กี่วันถึงได้เงิน', payBody),
    kit.method(full.yearNote + ' ' + full.rule + ' บิลขายระหว่างบริษัทในเครือ ' + fmt.num(full.intercompany) + ' รายการไม่ถูกนับ บิลที่ไม่ได้ใส่ยอดก่อนภาษี ' + fmt.num(full.missingAmount) + ' รายการถูกนับเป็นจำนวนบิล แต่ไม่ถูกเดาเป็นเงิน'));
}

async function read(ctx) {
  let projects;
  try { projects = await readPages(() => sb.from('erp_projects').select(PROJECTS).order('id'), ctx.signal); }
  catch { projects = await readPages(() => sb.from('erp_projects').select(PROJECTS.replace(',sheet_stage', '')).order('id'), ctx.signal); }
  if (!ctx.allowed('price/breakdown')) return { projects, contracts: [], note: 'ไม่มีสิทธิ์อ่านสัญญาแตกราคา จึงยังไม่มียอดขายย้อนหลัง' };
  try {
    const contracts = await readPages(() => sb.from('erp_price_contracts').select(CONTRACTS).is('deleted_at', null).order('id'), ctx.signal);
    return { projects, contracts, note: '' };
  } catch {
    return { projects, contracts: [], note: 'อ่านสัญญาแตกราคาไม่ได้ จึงแสดงเฉพาะงานในมือ' };
  }
}

export async function summary(ctx) {
  const billed = await readBilled(ctx);
  if (billed.rows) {
    const pack = billedSalesPack(billed.rows, { today: ctx.today, asOf: ctx.today.slice(0, 7) });
    const row = pack.byYear.find((r) => r.key === pack.latest);
    if (row) return {
      label: 'ยอดวางบิลปี ' + pack.latest,
      value: money(row.total),
      confidence: pack.forecast.confidence,
      count: row.count,
      from: pack.from, to: pack.to,
    };
  }
  const { projects, contracts } = await read(ctx);
  const pack = salesPack(contracts, projects, { asOf: ctx.today.slice(0, 7) });
  const latest = [...pack.wonByYear].reverse().find((r) => r.key !== 'none');
  return {
    label: latest ? 'ยอดขาย' + latest.label : 'งานในมือ',
    value: money(latest ? latest.total : pack.inHandTotal),
    confidence: pack.forecast.confidence,
    count: latest ? pack.wonCount : pack.inHandCount,
    from: pack.from, to: pack.to,
  };
}

export async function mount(host, ctx) {
  sheet();
  const { kit } = ctx;
  let stop = () => {};
  try {
    const loaded = await read(ctx);
    const billed = await readBilled(ctx);
    if (ctx.signal.aborted) return { stop };
    let scenario = 'mid';
    let billYear = 'all';
    const overrides = {};
    const paint = () => {
      const base = salesPack(loaded.contracts, loaded.projects, { asOf: ctx.today.slice(0, 7) });
      const pack = salesPack(loaded.contracts, loaded.projects, { asOf: ctx.today.slice(0, 7), overrides });
      const live = pack.scenarios[scenario];
      const stages = [];
      for (const row of pack.open) if (!stages.some((s) => s.stage === row.stage)) stages.push(row);
      const figure = h('strong', { id: 'sales-live' }, money(live.total));
      const sliders = h('div', { class: 'ins-sliders' },
        h('label', null, 'ชุดสมมติฐาน', h('select', { 'aria-label': 'ชุดสมมติฐาน ต่ำ กลาง หรือสูง', onchange: (e) => {
          scenario = e.target.value;
          for (const key of Object.keys(overrides)) delete overrides[key];
          paint();
        } }, Object.values(SCENARIOS).map((s) => h('option', { value: s.key, selected: s.key === scenario }, s.label)))),
        ...stages.map((row) => {
          const chance = chanceFor(row.bucket, scenario, row.stage, overrides);
          return h('label', null, row.stageLabel + ' ' + Math.round(chance * 100) + '%',
            h('input', { type: 'range', min: '0', max: '100', step: '5', value: String(Math.round(chance * 100)), id: 'chance-' + row.stage, 'aria-label': 'โอกาสของขั้น ' + row.stageLabel,
              oninput: (e) => {
                overrides[row.stage] = Number(e.target.value) / 100;
                figure.textContent = money(salesPack(loaded.contracts, loaded.projects, { asOf: ctx.today.slice(0, 7), overrides }).scenarios[scenario].total);
              },
              onchange: () => paint() }));
        }));
      const forecastNote = pack.forecast.confidence === 'none'
        ? h('p', { role: 'status' }, 'ข้อมูลยังไม่พอ จะไม่พยากรณ์ยอดขายรายเดือน เพราะวันในสัญญาที่อ่านได้มี ' + fmt.num(pack.forecast.dated) + ' เดือน และยังไม่ครบทุกเดือนของปี')
        : kit.forecastChart(pack.forecast.series, pack.forecast.months);
      const full = billed.rows ? billedSalesPack(billed.rows, { today: ctx.today, asOf: ctx.today.slice(0, 7) }) : null;
      const view = full && billYear !== 'all' ? billedSalesPack(billed.rows, { today: ctx.today, asOf: ctx.today.slice(0, 7), year: Number(billYear) }) : full;
      host.replaceChildren(h('div', { class: 'ins-biz' },
        kit.section('ยอดขายจริงจากการวางบิล', billedBlock(kit, full, view, billed.note, billYear, (value) => { billYear = value; paint(); })),
        h('h2', null, 'ยอดขายจากสัญญาและงานในมือ'),
        loaded.note ? h('p', { role: 'status' }, loaded.note) : null,
        h('div', { class: 'ins-kpis' }, kit.kpi('ยอดขายจากสัญญา', money(pack.wonTotal)), kit.kpi('งานในมือ', money(pack.inHandTotal)), kit.kpi('มูลค่าที่คาดจากงานในมือ', figure)),
        kit.badge(pack.forecast.confidence, pack.wonCount, pack.from, pack.to),
        kit.section('ยอดขายแต่ละปีงบ', pack.wonByYear.length ? cols(pack.wonByYear, 'ยอดขายแต่ละปีงบ') : kit.empty('ยังไม่มียอดขายจากสัญญา')),
        kit.section('สัดส่วนตามยี่ห้อ', pack.byBrand.length ? ring(pack.byBrand, 'ยอดขายตามยี่ห้อ') : kit.empty()),
        kit.section('สัดส่วนตามหน่วยงาน', pack.byAgency.length ? ring(pack.byAgency, 'ยอดขายตามหน่วยงาน') : kit.empty()),
        kit.section('สินค้า', pack.byProduct.length ? cols(pack.byProduct, 'ยอดขายตามสินค้า', true) : kit.empty()),
        kit.section('ลูกค้าที่หยุดซื้อ', pack.stopped.length ? h('ul', { class: 'ins-list' }, pack.stopped.slice(0, 8).map((r) => h('li', null, h('span', null, r.agency), h('span', null, yearLabel(r.lastYear) + ' · ' + money(r.total))))) : h('p', null, 'ยังไม่เห็นหน่วยงานที่หายไปจากปีล่าสุด')),
        kit.section('งานในมือตามปี', pack.inHandByYear.length ? cols(pack.inHandByYear, 'งานในมือตามปีงบ') : kit.empty()),
        kit.section('งานในมือตามขั้น', pack.inHandByStage.length ? cols(pack.inHandByStage, 'งานในมือตามขั้น') : kit.empty()),
        kit.section('มูลค่าที่คาด ถ้าโอกาสเป็นไปตามสมมติฐาน',
          h('p', null, 'ต่ำ ' + money(base.scenarios.low.total) + ' · กลาง ' + money(base.scenarios.mid.total) + ' · สูง ' + money(base.scenarios.high.total)),
          sliders,
          h('p', null, pack.winRateReason)),
        kit.section('พยากรณ์ยอดขายจากประวัติสัญญา', forecastNote, pack.forecast.outliers?.length ? h('p', null, 'มีปีที่ผิดปกติ ' + pack.forecast.outliers.length + ' ปี ระบบไม่ใช้ปีนั้นเป็นฐานคนเดียว') : null),
        kit.method(pack.rule + ' สัญญาที่ไม่ได้ใส่ยอดขาย ' + fmt.num(pack.missingSale) + ' รายการ ไม่ถูกเดาจากงบประมาณ งานที่ตรงกับสัญญา ' + fmt.num(pack.overlap.pairs.length) + ' งาน ไม่ถูกนับซ้ำ')));
    };
    paint();
  } catch {
    host.replaceChildren(kit.empty('อ่านยอดขายไม่สำเร็จ'));
  }
  return { stop };
}
