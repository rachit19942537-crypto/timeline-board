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
function axisText(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return fmt.num(n / 1e6, a >= 1e7 ? 0 : 1) + ' ล.';
  if (a >= 1e4) return fmt.num(n / 1e3, 0) + ' พ.';
  return fmt.num(n, a >= 100 ? 0 : 1);
}
function smoothD(pts) {
  if (pts.length < 2) return '';
  let d = 'M ' + pts[0].x.toFixed(2) + ' ' + pts[0].y.toFixed(2);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ' C ' + [c1x, c1y, c2x, c2y, p2.x, p2.y].map((n) => n.toFixed(2)).join(' ');
  }
  return d;
}
let sparkSeq = 0;
function quiet(text) {
  return h('div', { class: 'insb-empty', role: 'status' },
    svg('svg', { class: 'insb-quiet', viewBox: '0 0 80 24', 'aria-hidden': 'true' }, [
      svg('path', { d: 'M2 16 C 16 16 20 7 32 7 S 48 18 58 12 70 6 78 8', fill: 'none' }),
    ]),
    h('p', null, text));
}
export function bizFace(kit) {
  const face = {
    hero(spec) {
      if (typeof kit.heroKpi === 'function') return kit.heroKpi(spec);
      return h('article', { class: 'insb-hero' },
        h('span', { class: 'insb-k' }, spec.label),
        h('strong', null, spec.value == null ? '—' : spec.value),
        h('small', null, spec.sub || '\u00a0'),
        spec.trend != null ? face.trend(spec.trend) : h('span', { class: 'insb-trend flat' }, '\u00a0'),
        spec.spark ? face.spark(spec.spark, spec.label) : h('span', { class: 'insb-spark insb-spark-gap' }));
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
      const pts = nums.map((v, i) => ({
        x: (i / (nums.length - 1)) * 120,
        y: max === min ? 16 : 30 - ((v - min) / (max - min)) * 26,
      }));
      const line = smoothD(pts);
      const area = line + ' L ' + pts[pts.length - 1].x.toFixed(2) + ' 32 L ' + pts[0].x.toFixed(2) + ' 32 Z';
      const id = 'insb-sg-' + (++sparkSeq);
      return svg('svg', { class: 'insb-spark', viewBox: '0 0 120 32', role: 'img', 'aria-label': label || 'แนวโน้ม' }, [
        svg('defs', null, [
          svg('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' }, [
            svg('stop', { offset: '0', 'stop-color': 'var(--viz-blue)', 'stop-opacity': '0.35' }),
            svg('stop', { offset: '1', 'stop-color': 'var(--viz-blue)', 'stop-opacity': '0' }),
          ]),
        ]),
        svg('path', { d: area, fill: 'url(#' + id + ')' }),
        svg('path', { d: line, class: 'insb-spark-line', fill: 'none' }),
      ]);
    },
    heat(cells, opts = {}) {
      if (typeof kit.heatmap === 'function') return kit.heatmap(cells, opts);
      const years = [...new Set((cells || []).map((c) => c.year))];
      const finite = (cells || []).filter((c) => Number.isFinite(c.value));
      if (!years.length || !finite.length) return quiet('ยังไม่มีเดือนที่มียอดให้เทียบ');
      const max = Math.max(1, ...finite.map((c) => Math.abs(c.value)));
      const yearSum = new Map();
      for (const cell of finite) if (cell.value > 0) yearSum.set(cell.year, (yearSum.get(cell.year) || 0) + cell.value);
      const wrap = h('div', { class: 'insb-heat-wrap' });
      const grid = h('div', { class: 'insb-heat', role: 'group', 'aria-label': opts.label || 'ตารางเดือน' });
      grid.style.gridTemplateColumns = '2.4rem repeat(' + years.length + ', 1.7rem)';
      const tip = h('div', { class: 'insb-tip', hidden: true, role: 'tooltip' });
      const buttons = [];
      const close = () => {
        if (wrap.contains(document.activeElement)) return;
        wrap.classList.remove('is-on');
        tip.hidden = true;
      };
      const open = (cell, y, month, value) => {
        wrap.classList.add('is-on');
        buttons.forEach((el) => el.classList.toggle('is-hot', el === cell));
        const prev = (cells || []).find((c) => c.year === y - 1 && c.month === month);
        const sum = yearSum.get(y) || 0;
        const share = value > 0 && sum > 0 ? (value / sum) * 100 : null;
        const vs = value != null && prev && Number.isFinite(prev.value) && prev.value !== 0
          ? ((value - prev.value) / Math.abs(prev.value)) * 100 : null;
        tip.replaceChildren(
          h('b', null, y + ' ' + BILL_MONTHS[month - 1]),
          h('span', null, value == null ? 'ไม่มีบิล' : fmt.money(value) + ' ' + (opts.unit || 'บาท')),
          share != null ? h('span', null, 'สัดส่วนในปี ' + fmt.num(share, 1) + '%') : null,
          vs != null ? h('span', null, 'เทียบเดือนเดียวกันปีก่อน ' + (vs > 0 ? '▲ +' : vs < 0 ? '▼ ' : '') + fmt.num(vs, 1) + '%') : h('span', null, 'ไม่มีเดือนเดียวกันปีก่อน'));
        tip.hidden = false;
        const box = wrap.getBoundingClientRect();
        const r = cell.getBoundingClientRect();
        tip.style.left = Math.max(0, Math.min(r.left - box.left, box.width - 168)) + 'px';
        tip.style.top = (r.bottom - box.top + 4) + 'px';
      };
      grid.append(h('span', null, ''));
      for (const y of years) grid.append(h('span', { class: 'insb-heat-year' }, String(y).slice(-2)));
      for (let month = 1; month <= 12; month++) {
        grid.append(h('span', { class: 'insb-heat-month' }, BILL_MONTHS[month - 1]));
        for (const y of years) {
          const hit = (cells || []).find((c) => c.year === y && c.month === month);
          const value = hit ? hit.value : null;
          const cell = h('button', { type: 'button', class: 'insb-cell' + (value == null ? ' empty' : value < 0 ? ' neg' : ''), 'aria-label': y + ' ' + BILL_MONTHS[month - 1] });
          if (value != null) cell.style.setProperty('--ink', Math.max(0.16, Math.min(1, Math.abs(value) / max)).toFixed(3));
          cell.addEventListener('pointerenter', () => open(cell, y, month, value));
          cell.addEventListener('focus', () => open(cell, y, month, value));
          cell.addEventListener('blur', () => setTimeout(close, 0));
          cell.addEventListener('keydown', (e) => {
            const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? years.length : e.key === 'ArrowUp' ? -years.length : 0;
            if (!step) return;
            e.preventDefault();
            const next = buttons[buttons.indexOf(cell) + step];
            if (next) next.focus();
          });
          buttons.push(cell);
          grid.append(cell);
        }
      }
      wrap.addEventListener('pointerleave', close);
      wrap.append(grid, tip);
      return wrap;
    },
    combo(rows, opts = {}) {
      if (typeof kit.comboChart === 'function') return kit.comboChart(rows, opts);
      const list = rows || [];
      const band = scaleOf(list.flatMap((r) => [r.value, r.line]));
      if (!band) return quiet('ยังไม่มีตัวเลขสำหรับกราฟนี้');
      const yOf = (v) => 100 - ((v - band.min) / (band.max - band.min)) * 100;
      const wide = String(Math.max(list.length, 1));
      const plot = h('div', { class: 'insb-combo', role: 'group', 'aria-label': opts.label || 'กราฟ' });
      const gutter = h('div', { class: 'insb-y', 'aria-hidden': 'true' });
      for (let i = 0; i < 4; i++) {
        const value = band.min + ((band.max - band.min) * i) / 3;
        const tick = h('span', null, axisText(value));
        tick.style.top = yOf(value) + '%';
        gutter.append(tick);
      }
      const stage = h('div', { class: 'insb-combo-stage' });
      const bars = h('div', { class: 'insb-combo-bars' });
      const names = h('div', { class: 'insb-combo-names' });
      stage.style.setProperty('--n', wide);
      bars.style.setProperty('--n', wide);
      names.style.setProperty('--n', wide);
      const sum = list.reduce((s, r) => s + (Number.isFinite(r.value) && r.value > 0 ? r.value : 0), 0);
      let peak = -1, peakVal = -Infinity, latest = -1;
      list.forEach((row, i) => {
        if (!Number.isFinite(row.value)) return;
        latest = i;
        if (row.value > peakVal) { peakVal = row.value; peak = i; }
      });
      const cols = [];
      const dots = [];
      list.forEach((row, i) => {
        const col = h('button', {
          type: 'button',
          class: 'insb-combo-col' + (i === peak ? ' is-peak' : '') + (i === latest ? ' is-latest' : ''),
          'aria-label': row.label,
        });
        if (Number.isFinite(row.value)) {
          const top = Math.min(yOf(0), yOf(row.value));
          const height = Math.max(Math.abs(yOf(row.value) - yOf(0)), 1.5);
          const bar = h('i');
          bar.style.animationDelay = Math.min(i * 18, 200) + 'ms';
          bar.style.bottom = (100 - top - height) + '%';
          bar.style.height = height + '%';
          col.append(bar);
        }
        bars.append(col);
        cols.push(col);
        names.append(h('small', null, row.label));
        if (Number.isFinite(row.line)) {
          const dot = h('i', { class: 'insb-dot' });
          dot.style.left = (((i + 0.5) / list.length) * 100) + '%';
          dot.style.top = yOf(row.line) + '%';
          dots[i] = dot;
          stage.append(dot);
        }
      });
      const groups = [];
      let cur = [];
      list.forEach((row, i) => {
        if (!Number.isFinite(row.line)) { if (cur.length) groups.push(cur); cur = []; return; }
        cur.push({ x: ((i + 0.5) / list.length) * 100, y: yOf(row.line) });
      });
      if (cur.length) groups.push(cur);
      const zero = yOf(0);
      const barVals = list.map((r) => r.value).filter((v) => Number.isFinite(v));
      const avg = barVals.length ? barVals.reduce((s, v) => s + v, 0) / barVals.length : null;
      const avgY = avg == null ? null : yOf(avg);
      const gid = 'insb-cg-' + (++sparkSeq);
      const board = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, [
        svg('defs', null, [
          svg('linearGradient', { id: gid, x1: '0', y1: '0', x2: '0', y2: '1' }, [
            svg('stop', { offset: '0', 'stop-color': 'var(--viz-warning)', 'stop-opacity': '0.28' }),
            svg('stop', { offset: '1', 'stop-color': 'var(--viz-warning)', 'stop-opacity': '0' }),
          ]),
        ]),
        ...[0, 1, 2, 3].map((i) => svg('line', { x1: 0, x2: 100, y1: yOf(band.min + ((band.max - band.min) * i) / 3), y2: yOf(band.min + ((band.max - band.min) * i) / 3), class: 'insb-grid' })),
        svg('line', { x1: 0, x2: 100, y1: zero, y2: zero, class: 'insb-zero' }),
        avgY == null ? null : svg('line', { x1: 0, x2: 100, y1: avgY, y2: avgY, class: 'insb-avg' }),
        ...groups.filter((g) => g.length > 1).map((g) => svg('path', { d: smoothD(g) + ' L ' + g[g.length - 1].x.toFixed(2) + ' ' + zero.toFixed(2) + ' L ' + g[0].x.toFixed(2) + ' ' + zero.toFixed(2) + ' Z', class: 'insb-area', fill: 'url(#' + gid + ')' })),
        ...groups.filter((g) => g.length > 1).map((g) => svg('path', { d: smoothD(g), class: 'insb-line' })),
      ]);
      if (avgY != null) {
        const lab = h('span', { class: 'insb-avg-label' }, 'เฉลี่ย');
        lab.style.top = avgY + '%';
        stage.append(lab);
      }
      const guide = h('i', { class: 'insb-guide', hidden: true });
      stage.append(board, bars, guide);
      const scroll = h('div', { class: 'insb-scroll' }, stage, names);
      const tip = h('div', { class: 'insb-tip', hidden: true, role: 'tooltip' });
      const show = (i) => {
        plot.classList.add('is-on');
        cols.forEach((c, j) => c.classList.toggle('is-hot', j === i));
        dots.forEach((d, j) => { if (d) d.classList.toggle('is-hot', j === i); });
        const row = list[i];
        const share = Number.isFinite(row.value) && row.value > 0 && sum > 0 ? (row.value / sum) * 100 : null;
        const prev = Number.isFinite(row.value) && Number.isFinite(row.line) && row.line !== 0 ? ((row.value - row.line) / Math.abs(row.line)) * 100 : null;
        tip.replaceChildren(
          h('b', null, row.label),
          h('span', null, (opts.barLabel || 'ยอด') + ' ' + (Number.isFinite(row.value) ? fmt.money(row.value) + ' ' + (opts.unit || 'บาท') : 'ไม่มี')),
          Number.isFinite(row.line) ? h('span', null, (opts.lineLabel || 'งวดก่อน') + ' ' + fmt.money(row.line)) : null,
          share != null ? h('span', null, 'สัดส่วน ' + fmt.num(share, 1) + '%') : null,
          prev != null ? h('span', null, 'เทียบงวดก่อน ' + (prev > 0 ? '▲ +' : prev < 0 ? '▼ ' : '') + fmt.num(prev, 1) + '%') : h('span', null, 'ไม่มีงวดก่อนให้เทียบ'));
        tip.hidden = false;
        const box = plot.getBoundingClientRect();
        const r = cols[i].getBoundingClientRect();
        const width = Math.min(210, Math.max(120, box.width - 8));
        tip.style.width = width + 'px';
        tip.style.left = Math.max(4, Math.min(r.left - box.left + r.width / 2 - width / 2, box.width - width - 4)) + 'px';
        tip.style.top = Math.max(0, r.top - box.top) + 'px';
        guide.hidden = false;
        const stageBox = stage.getBoundingClientRect();
        guide.style.left = (r.left - stageBox.left + r.width / 2) + 'px';
      };
      const hide = () => {
        if (plot.contains(document.activeElement)) return;
        plot.classList.remove('is-on');
        tip.hidden = true;
        guide.hidden = true;
      };
      cols.forEach((col, i) => {
        col.addEventListener('pointerenter', () => show(i));
        col.addEventListener('focus', () => show(i));
        col.addEventListener('blur', () => setTimeout(hide, 0));
        col.addEventListener('keydown', (e) => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          e.preventDefault();
          cols[e.key === 'ArrowRight' ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1)].focus();
        });
      });
      plot.addEventListener('pointerleave', hide);
      plot.append(gutter, scroll, tip, h('p', { class: 'insb-key' }, (opts.barLabel || 'แท่ง') + ' เป็นแท่ง · ' + (opts.lineLabel || 'เส้น') + ' เป็นเส้น · เส้นประคือค่าเฉลี่ยของแท่ง'));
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
    ? quiet('ข้อมูลยังไม่พอ จะไม่บอกยอด 12 เดือนข้างหน้า เพราะยังไม่มีช่วงที่ครบทุกเดือนของปี รายการที่ไม่มีปีหรือเดือนถูกพักไว้ ' + fmt.num(full.leftOut) + ' รายการ')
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
    kit.section('12 เดือนข้างหน้า', tale, next ? h('div', { class: 'insb-forecast' }, h('p', { class: 'insb-forecast-tag' }, 'พยากรณ์'), kit.forecastChart(full.forecast.series, full.forecast.months)) : null),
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
      })), { unit: 'วัน', label: 'ค่ากลางของวันที่รอรับเงิน', ranked: false, hi: false, short: (v) => fmt.num(v, 1), full: (v) => fmt.num(v, 1) + ' วัน' }) : quiet('ข้อมูลยังไม่พอ จะไม่แสดงแนวโน้มวันรับเงิน เพราะยังไม่มีปีที่ครบ 10 บิล'),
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
