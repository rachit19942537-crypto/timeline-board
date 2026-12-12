import { h, sb, fmt } from '../core.js';
import { columnChart, ringChart } from '../chart-columns.js';
import { salesPack, readPages, shareTop, SCENARIOS, chanceFor, yearLabel, billedSalesPack, BILL_MONTHS } from '../insights-biz-data.js';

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

const NS = 'http://www.w3.org/2000/svg';
function svg(name, attrs, kids) {
  const el = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, String(v));
  for (const kid of kids || []) if (kid) el.append(kid);
  return el;
}
function scaleOf(values) {
  const nums = values.filter((v) => Number.isFinite(v));
  if (!nums.length) return null;
  const min = Math.min(0, ...nums);
  const max = Math.max(0, ...nums);
  return { min, max: max === min ? min + 1 : max };
}
export function bizFace(kit) {
  const face = {
    hero(spec) {
      if (typeof kit.heroKpi === 'function') return kit.heroKpi(spec);
      return h('article', { class: 'insb-hero' },
        h('span', null, spec.label),
        h('strong', null, spec.value == null ? '—' : spec.value),
        spec.sub ? h('small', null, spec.sub) : null,
        spec.trend != null ? face.trend(spec.trend) : null,
        spec.spark ? face.spark(spec.spark, spec.label) : null);
    },
    trend(pct) {
      if (typeof kit.trend === 'function') return kit.trend(pct);
      if (pct == null || !Number.isFinite(Number(pct))) return h('span', { class: 'insb-trend' }, 'ไม่มีปีก่อนให้เทียบ');
      const n = Number(pct);
      const tone = n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
      return h('span', { class: 'insb-trend ' + tone }, (n > 0 ? '▲ +' : n < 0 ? '▼ ' : '') + fmt.num(n, 2) + '%');
    },
    spark(values, label) {
      if (typeof kit.sparkline === 'function') return kit.sparkline(values, { label });
      const nums = (values || []).filter((v) => Number.isFinite(v));
      if (nums.length < 2) return null;
      const min = Math.min(...nums), max = Math.max(...nums);
      const pts = nums.map((v, i) => {
        const x = (i / (nums.length - 1)) * 120;
        const y = max === min ? 16 : 30 - ((v - min) / (max - min)) * 26;
        return x.toFixed(1) + ',' + y.toFixed(1);
      }).join(' ');
      const node = svg('svg', { class: 'insb-spark', viewBox: '0 0 120 32', role: 'img', 'aria-label': label || 'แนวโน้ม' }, [
        svg('polyline', { points: pts, fill: 'none' }),
      ]);
      return node;
    },
    heat(cells, opts = {}) {
      if (typeof kit.heatmap === 'function') return kit.heatmap(cells, opts);
      const years = [...new Set((cells || []).map((c) => c.year))];
      const abs = (cells || []).map((c) => c.value).filter((v) => Number.isFinite(v)).map(Math.abs);
      const max = Math.max(1, ...abs);
      const wrap = h('div', { class: 'insb-heat-wrap' });
      const grid = h('div', { class: 'insb-heat', role: 'img', 'aria-label': opts.label || 'ตารางเดือน' });
      grid.style.gridTemplateColumns = '2.4rem repeat(' + years.length + ', 1.7rem)';
      grid.append(h('span', null, ''));
      for (const y of years) grid.append(h('span', { class: 'insb-heat-year' }, String(y).slice(-2)));
      for (let month = 1; month <= 12; month++) {
        grid.append(h('span', { class: 'insb-heat-month' }, BILL_MONTHS[month - 1]));
        for (const y of years) {
          const hit = (cells || []).find((c) => c.year === y && c.month === month);
          const value = hit ? hit.value : null;
          const cell = h('span', { class: 'insb-cell' + (value == null ? ' empty' : value < 0 ? ' neg' : '') });
          if (value != null) {
            const ink = Math.max(0.16, Math.min(1, Math.abs(value) / max));
            cell.style.setProperty('--ink', ink.toFixed(3));
            cell.title = y + ' ' + BILL_MONTHS[month - 1] + ' ' + fmt.money(value) + ' ' + (opts.unit || '');
          }
          grid.append(cell);
        }
      }
      wrap.append(grid);
      return wrap;
    },
    combo(rows, opts = {}) {
      if (typeof kit.comboChart === 'function') return kit.comboChart(rows, opts);
      const list = rows || [];
      const band = scaleOf(list.flatMap((r) => [r.value, r.line]));
      if (!band) return h('p', { role: 'status' }, 'ยังไม่มีตัวเลขสำหรับกราฟนี้');
      const plot = h('div', { class: 'insb-combo', role: 'img', 'aria-label': opts.label || 'กราฟ' });
      const span = band.max - band.min;
      const yOf = (v) => 100 - ((v - band.min) / span) * 100;
      const wide = String(Math.max(list.length, 1));
      const stage = h('div', { class: 'insb-combo-stage' });
      const bars = h('div', { class: 'insb-combo-bars' });
      const names = h('div', { class: 'insb-combo-names' });
      stage.style.setProperty('--n', wide);
      bars.style.setProperty('--n', wide);
      names.style.setProperty('--n', wide);
      list.forEach((row) => {
        const col = h('div', { class: 'insb-combo-col' });
        if (Number.isFinite(row.value)) {
          const top = Math.min(yOf(0), yOf(row.value));
          const height = Math.max(Math.abs(yOf(row.value) - yOf(0)), 1.5);
          const bar = h('i', { title: (opts.barLabel || 'แท่ง') + ' ' + row.label + ' ' + fmt.money(row.value) });
          bar.style.bottom = (100 - top - height) + '%';
          bar.style.height = height + '%';
          col.append(bar);
        }
        bars.append(col);
        names.append(h('small', null, row.label));
      });
      const linePts = list.map((row, i) => Number.isFinite(row.line) ? ((i + 0.5) / list.length) * 100 + ',' + yOf(row.line) : null).filter(Boolean).join(' ');
      const zero = yOf(0);
      const board = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, [
        svg('line', { x1: 0, x2: 100, y1: zero, y2: zero, class: 'insb-zero' }),
        linePts ? svg('polyline', { points: linePts, class: 'insb-line' }) : null,
      ]);
      stage.append(bars, board);
      plot.append(stage, names, h('p', { class: 'insb-key' }, (opts.barLabel || 'แท่ง') + ' เป็นแท่ง · ' + (opts.lineLabel || 'เส้น') + ' เป็นเส้น'));
      return plot;
    },
  };
  return face;
}

function billedBlock(kit, full, view, note, year, onYear) {
  if (!full) return kit.empty(BILLED_NOTE[note] || BILLED_NOTE.missing);
  const face = bizFace(kit);
  const story = view.story;
  const strong = story.season.filter((r) => r.index != null && r.index >= 110).map((r) => r.label);
  const next = full.story.next12;
  const tale = !next
    ? h('p', { role: 'status' }, 'ข้อมูลยังไม่พอ จะไม่บอกยอด 12 เดือนข้างหน้า เพราะยังไม่มีช่วงที่ครบทุกเดือนของปี รายการที่ไม่มีปีหรือเดือนถูกพักไว้ ' + fmt.num(full.leftOut) + ' รายการ')
    : h('p', null, (full.forecast.confidence === 'good' ? 'ข้อมูลพอ จึงใช้ฤดูกาลของบิลจริง' : 'ข้อมูลยังน้อย จึงเป็นแนวโน้มคร่าว ๆ') + ' อีก 12 เดือน น่าจะมียอดก่อนภาษีประมาณ ' + money(next.mid) + ' ช่วงต่ำ ' + money(next.low) + ' สูง ' + money(next.high));
  const thinPay = full.payTrend.filter((r) => !r.enough && r.count);
  const readyPay = full.payTrend.filter((r) => r.enough);
  return h('div', { class: 'ins-billed' },
    h('p', { class: 'insb-lede' }, 'ยอดก่อนภาษีมูลค่าเพิ่ม จากบิลที่วางจริง ไม่รวมบิลที่ขายระหว่างบริษัทในเครือ และไม่เอามาบวกกับยอดสัญญา'),
    h('div', { class: 'insb-hero-grid' },
      face.hero({ label: 'ก่อนภาษีปี ' + full.thisYear, value: money(full.thisTotal), sub: 'เทียบกับปี ' + full.lastYear, trend: full.changePct, spark: full.byYear.map((r) => r.total) }),
      face.hero({ label: 'ก่อนภาษีปี ' + full.lastYear, value: money(full.lastTotal), sub: fmt.num(full.lastBills) + ' บิล' }),
      face.hero({ label: 'บิลปีนี้', value: fmt.num(full.thisBills) + ' บิล', sub: full.story.avgBill == null ? 'ยังไม่มีบิลที่มียอด' : 'เฉลี่ยบิลละ ' + money(full.story.avgBill) }),
      face.hero({ label: 'ปีที่สูงสุด', value: full.story.bestYear ? String(full.story.bestYear.year) : '—', sub: full.story.bestYear ? money(full.story.bestYear.total) : '' }),
      face.hero({ label: 'เดือนที่สูงสุด', value: full.story.bestMonth ? full.story.bestMonth.label + ' ' + String(full.story.bestMonth.year).slice(-2) : '—', sub: full.story.bestMonth ? money(full.story.bestMonth.total) : '' })),
    kit.badge(full.forecast.confidence, full.usedRows, full.from, full.to),
    kit.section('ยอดวางบิลแต่ละปี', full.byYear.length ? billCols(full.byYear, 'ยอดวางบิลแต่ละปีปฏิทิน') : kit.empty('ยังไม่มีบิลที่ระบุปี')),
    kit.section('12 เดือนข้างหน้า', tale, next ? kit.forecastChart(full.forecast.series, full.forecast.months) : null),
    h('div', { class: 'insb-stage', dataset: { year: String(year) } },
      h('label', { class: 'ins-year' }, 'เลือกปีที่จะเทียบ', h('select', { 'aria-label': 'เลือกปีของยอดวางบิล', onchange: (e) => onYear(e.target.value) },
        h('option', { value: 'all', selected: year === 'all' }, 'ปีล่าสุดที่มีบิล'),
        ...full.years.map((y) => h('option', { value: String(y), selected: String(y) === year }, String(y))))),
      kit.section('เทียบรายเดือน ' + (story.compareYear || '') + ' กับ ' + (story.comparePrev || ''),
        face.combo(story.yoy.map((r) => ({ label: r.label, value: r.current, line: r.previous })), {
          label: 'เทียบยอดรายเดือน', barLabel: 'ปี ' + story.compareYear, lineLabel: 'ปี ' + story.comparePrev, unit: 'บาท', lineUnit: 'บาท',
        })),
      kit.section('สะสมตั้งแต่ต้นปี',
        face.combo(story.cumulative.map((r) => ({ label: r.label, value: r.current, line: r.previous })), {
          label: 'ยอดสะสม', barLabel: 'สะสมปี ' + story.compareYear, lineLabel: 'สะสมปี ' + story.comparePrev, unit: 'บาท', lineUnit: 'บาท',
        }),
        h('p', null, 'เดือนที่ไม่มีบิลไม่ถูกนับเป็นศูนย์ เส้นสะสมคงยอดเดือนล่าสุดที่มีบิล')),
      kit.section('ตามบริษัท', view.byCompany.length ? shareOrCols(view.byCompany, 'ยอดวางบิลตามบริษัท') : kit.empty()),
      kit.section('ตามหน่วยงาน', view.byDept.length ? billCols(view.byDept, 'ยอดวางบิลตามหน่วยงาน') : kit.empty()),
      kit.section('ตามยี่ห้อ', view.byBrand.length ? shareOrCols(view.byBrand, 'ยอดวางบิลตามยี่ห้อ') : kit.empty()),
      kit.section('ตามวิธีซื้อ', view.byMethod.length ? shareOrCols(view.byMethod, 'ยอดวางบิลตามวิธีซื้อ') : kit.empty()),
      kit.section('ตามประเภทการซื้อ', view.byKind.length ? shareOrCols(view.byKind, 'ยอดวางบิลตามประเภท') : kit.empty())),
    kit.section('เดือนที่มักขายดี',
      face.heat(full.story.heat, { label: 'ยอดก่อนภาษีแต่ละเดือนของแต่ละปี', unit: 'บาท' }),
      h('p', null, strong.length ? 'เดือนที่สูงกว่าค่าเฉลี่ยของตัวเอง: ' + strong.join(' ') : 'ยังไม่เห็นเดือนที่สูงกว่าปกติชัด ๆ')),
    kit.section('ความเร็วในการรับเงิน',
      readyPay.length ? face.spark(full.story.paySpark, 'ค่ากลางของวันที่รอรับเงิน') : null,
      readyPay.length ? columnChart(readyPay.map((r) => ({
        key: String(r.year), label: String(r.year), value: r.median, note: fmt.num(r.count) + ' บิล',
      })), { unit: 'วัน', label: 'ค่ากลางของวันที่รอรับเงิน', ranked: false, hi: false, short: (v) => fmt.num(v, 1), full: (v) => fmt.num(v, 1) + ' วัน' }) : h('p', { role: 'status' }, 'ข้อมูลยังไม่พอ จะไม่แสดงแนวโน้มวันรับเงิน เพราะยังไม่มีปีที่ครบ 10 บิล'),
      thinPay.length ? h('p', { role: 'status' }, 'ข้อมูลยังไม่พอในปี ' + thinPay.map((r) => r.year + ' (' + fmt.num(r.count) + ' บิล)').join(', ')) : null),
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
        h('section', { class: 'insb-source' }, h('h2', null, 'ยอดขายจากสัญญาและงานในมือ'), h('p', { class: 'insb-lede' }, 'คนละแหล่งกับยอดวางบิลด้านบน ห้ามนำสองยอดมาบวกกัน'),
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
        kit.method(pack.rule + ' สัญญาที่ไม่ได้ใส่ยอดขาย ' + fmt.num(pack.missingSale) + ' รายการ ไม่ถูกเดาจากงบประมาณ งานที่ตรงกับสัญญา ' + fmt.num(pack.overlap.pairs.length) + ' งาน ไม่ถูกนับซ้ำ'))));
    };
    paint();
  } catch {
    host.replaceChildren(kit.empty('อ่านยอดขายไม่สำเร็จ'));
  }
  return { stop };
}
