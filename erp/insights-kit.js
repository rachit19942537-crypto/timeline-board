import { h, fmt } from './core.js';
import { barTips } from './chart-columns.js';
const labels = { good: 'ข้อมูลพอ', low: 'ข้อมูลน้อย', none: 'ข้อมูลยังไม่พอ' };
const finite = Number.isFinite;
const number = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 });
const motionOff = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('fx-off');
const shown = new Set();
const keyFor = (label) => location.hash.split('?')[0] + '|' + label;
const reveals = new Map();
const onEntry = new WeakMap();
const observer =
  typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
        for (const { target, isIntersecting } of entries)
          if (isIntersecting || !target.isConnected) {
            observer.unobserve(target);
            const key = reveals.get(target);
            if (isIntersecting && onEntry.has(target)) onEntry.get(target)();
            else if (isIntersecting && !shown.has(key) && !motionOff()) {
              target.classList.add('viz-enter');
              setTimeout(() => target.classList.remove('viz-enter'), 900);
            }
            if (isIntersecting) shown.add(key);
            reveals.delete(target);
          }
      })
    : null;
function observeEntry(element, key, callback) {
  if (!observer || motionOff() || shown.has(key)) return;
  if (callback) onEntry.set(element, callback);
  requestAnimationFrame(() => {
    for (const old of reveals.keys()) if (!old.isConnected) {
      observer.unobserve(old);
      reveals.delete(old);
    }
    if (element.isConnected) {
      reveals.set(element, key);
      observer.observe(element);
    }
  });
}
export function section(title, ...content) {
  const section = h('section', { class: 'ins-section' }, h('h2', null, title), ...content);
  observeEntry(section, keyFor(title));
  return section;
}
export const empty = (text = 'ยังไม่มีข้อมูลในช่วงนี้') => h('p', { class: 'ins-empty', role: 'status' }, text);
export const skeleton = () =>
  h('div', { class: 'ins-skeleton', role: 'status' }, h('span', {}, 'กำลังอ่านข้อมูล'), h('i'), h('i'));
export const method = (text) => h('details', { class: 'ins-method' }, h('summary', {}, 'วิธีคิด'), h('p', {}, text));
export function badge(level = 'none', count = 0, from = null, to = null) {
  return h(
    'div',
    { class: 'ins-confidence', 'data-level': level },
    h('b', {}, labels[level] || labels.none),
    h('small', {}, 'ใช้ข้อมูล ' + fmt.num(count) + ' รายการ' + (from ? ' ปี ' + from + ' ถึง ' + (to || from) : '')),
  );
}
function svg(tag, attrs = {}, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}
// Horizontal control tangents keep a smoothed segment within its two observed values.
function curveTo(x0, y0, x1, y1) {
  const mid = (x0 + x1) / 2;
  return ' C' + [mid, y0, mid, y1, x1, y1].join(' ');
}
export function sparkline(values, opts = {}) {
  const series = Array.isArray(values) ? values : [],
    nums = series.filter(finite);
  const root = svg('svg', {
    viewBox: '0 0 120 34',
    class: 'viz-spark',
    role: 'img',
    'aria-label': opts.label || 'แนวโน้มตามลำดับเวลา',
  });
  if (!nums.length) return root;
  const min = Math.min(...nums),
    max = Math.max(...nums);
  let d = '', previous;
  series.forEach((v, i) => {
    if (!finite(v)) { previous = null; return; }
    const x = 2 + 116 * i / Math.max(1, series.length - 1);
    const y = max === min ? 17 : 30 - 26 * (v - min) / (max - min);
    d += previous ? curveTo(...previous, x, y) : ' M' + x + ' ' + y;
    previous = [x, y];
  });
  root.append(
    svg('path', {
      d,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2.4,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
  );
  return root;
}
export function trend(pct) {
  if (!finite(pct)) return h('span', { class: 'viz-trend' }, '—');
  return h(
    'span',
    {
      'aria-label': (pct > 0 ? 'เพิ่มขึ้น ' : pct < 0 ? 'ลดลง ' : 'คงที่ ') + number.format(Math.abs(pct)) + ' เปอร์เซ็นต์',
      class: 'viz-trend ' + (pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat'),
    },
    (pct > 0 ? '↑ ' : pct < 0 ? '↓ ' : '→ ') + number.format(Math.abs(pct)) + '%',
  );
}
export function heroKpi({ label, value, sub, trend: change, spark }) {
  const visual = h('strong', {}, value),
    card = h(
      'div',
      { class: 'ins-kpi' },
      h('span', { class: 'viz-klabel' }, label),
      visual,
      sub != null ? h('small', {}, sub) : null,
      finite(change) ? trend(change) : null,
      spark?.length ? sparkline(spark, { label: 'แนวโน้ม ' + label }) : null,
    );
  const match = String(value ?? '').match(/^(-?[\d,]+(?:\.\d+)?)(.*)$/),
    key = keyFor('kpi:' + label);
  if (
    match &&
    !shown.has(key) &&
    !motionOff() &&
    Math.abs(Number(match[1].replaceAll(',', ''))) <= Number.MAX_SAFE_INTEGER
  ) {
    const startCount = () => {
      if (shown.has(key) || motionOff()) return;
      shown.add(key);
      const total = Number(match[1].replaceAll(',', '')),
        digits = match[1].split('.')[1]?.length || 0;
      const counter = new Intl.NumberFormat('th-TH', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
      const ghost = h('span', { 'aria-hidden': 'true', class: 'viz-count' });
      visual.append(ghost);
      const start = performance.now();
      function frame(now) {
        const t = Math.min(1, (now - start) / 500);
        if (t >= 1 || !card.isConnected || motionOff() || document.hidden) {
          ghost.remove();
          visual.classList.remove('counting');
          return;
        }
        visual.classList.add('counting');
        ghost.textContent = counter.format(total * (1 - (1 - t) ** 3)) + match[2];
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    };
    if (observer) observeEntry(card, key, startCount);
  }
  return card;
}
export const kpi = (label, value) => heroKpi({ label, value });
const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
// One tab stop per dense plot. Arrow keys inspect neighbouring values without trapping Tab.
function keyboardPlot(host, selector, columns = 1) {
  const marks = [...host.querySelectorAll(selector)];
  marks.forEach((mark, i) => mark.setAttribute('tabindex', i === 0 ? '0' : '-1'));
  host.addEventListener('focusin', (event) => {
    if (!marks.includes(event.target)) return;
    for (const mark of marks) mark.setAttribute('tabindex', mark === event.target ? '0' : '-1');
  });
  host.addEventListener('keydown', (event) => {
    const i = marks.indexOf(event.target);
    if (i < 0) return;
    const offsets = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      ArrowDown: columns,
      Home: -i,
      End: marks.length - 1 - i,
    };
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    const next = marks[Math.min(marks.length - 1, Math.max(0, i + offsets[event.key]))];
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}
export function heatmap(rows, opts = {}) {
  const cells = new Map(),
    years = new Set();
  let max = 0;
  for (const r of rows) {
    if (!Number.isInteger(r.month) || r.month < 1 || r.month > 12 || !finite(r.value)) continue;
    years.add(r.year);
    const key = r.year + '-' + r.month;
    cells.set(key, (cells.get(key) || 0) + r.value);
  }
  if (!years.size) return empty();
  for (const v of cells.values()) max = Math.max(max, Math.abs(v));
  const grid = h(
    'div',
    { class: 'viz-heat', role: 'group', 'aria-label': opts.label || 'ยอดรายเดือนแยกตามปี' },
    h('small', {}, 'ปี'),
    months.map((m) => h('small', {}, m)),
  );
  for (const year of [...years].sort((a, b) => a - b)) {
    grid.append(h('b', {}, year));
    months.forEach((m, i) => {
      const v = cells.get(year + '-' + (i + 1)),
        text = m + ' ' + year + ' · ' + (finite(v) ? number.format(v) + ' ' + (opts.unit || '') : 'ไม่มีข้อมูล');
      grid.append(
        h(
          'span',
          {
            class: 'viz-cell' + (finite(v) ? (v < 0 ? ' neg' : ' known') : ''),
            style: '--intensity:' + (max && finite(v) ? Math.round(18 + (80 * Math.abs(v)) / max) : 18) + '%',
            tabindex: finite(v) ? 0 : null,
            'data-exact': text,
            role: 'img',
            'aria-label': text,
          },
          finite(v) ? (v < 0 ? '−' : v === 0 ? '0' : '') : '·',
        ),
      );
    });
  }
  keyboardPlot(grid, '.viz-cell[tabindex]', 12);
  return barTips(
    h(
      'div',
      { class: 'viz-heatbox' },
      h('div', { class: 'viz-scroll' }, grid),
      h('div', { class: 'heat-scale' }, h('small', {}, 'น้อย'), h('i', { 'aria-hidden': 'true' }),
        h('small', {}, 'มาก'), h('small', {}, '· จุดหมายถึงไม่มีข้อมูล')),
    ),
  );
}
let serial = 0;
function chart(rows, opts, forecast) {
  if (!rows.length) return empty();
  const w = Math.max(520, rows.length * 45 + 96),
    height = 210,
    L = 49,
    R = w - 49,
    T = 30,
    B = 172,
    step = (R - L) / rows.length,
    x = (i) => L + (i + 0.5) * step;
  const scale = (values) => {
    const low = Math.min(0, ...values.filter(finite)),
      hi = Math.max(0, ...values.filter(finite));
    return { y: (v) => B - ((v - low) / (hi - low || 1)) * (B - T), low, hi };
  };
  const bars = scale(rows.flatMap((r) => [r.value, r.low, r.high])),
    line = scale(rows.map((r) => r.line));
  const id = 'viz-' + ++serial,
    canvas = svg('svg', {
      viewBox: '0 0 ' + w + ' ' + height,
      role: 'group',
      'aria-label': opts.label || 'กราฟรายเดือน',
      class: 'viz-canvas',
      style: 'min-width:' + Math.max(w, 330) + 'px',
    });
  const defs = svg('defs'),
    grad = svg('linearGradient', { id: id + 'g', x2: '0%', y2: '100%' }),
    pattern = svg('pattern', { id: id + 'p', patternUnits: 'userSpaceOnUse', width: 7, height: 7 });
  grad.append(
    svg('stop', { offset: 0, 'stop-color': 'var(--viz-light)' }),
    svg('stop', { offset: 1, 'stop-color': 'var(--viz-blue)' }),
  );
  pattern.append(
    svg('rect', { width: 7, height: 7, fill: 'var(--viz-pale)' }),
    svg('path', {
      d: 'M-2 2L2 -2 M0 7L7 0 M5 9L9 5',
      stroke: 'var(--viz-blue)',
      'stroke-width': 2,
      class: 'viz-hatch',
    }),
  );
  defs.append(grad, pattern);
  canvas.append(defs);
  const ticks = {
    format: (v) =>
      Math.abs(v) >= 1e6
        ? fmt.num(v / 1e6, 1) + ' ล้าน'
        : Math.abs(v) >= 1e3
          ? fmt.num(v / 1e3, 1) + ' พัน'
          : number.format(v),
  };
  for (const p of [0, 0.5, 1]) {
    let y = B - p * (B - T);
    canvas.append(
      svg('line', { x1: L, x2: R, y1: y, y2: y, class: 'viz-gridline' }),
      svg('text', { x: L - 5, y: y + 4, 'text-anchor': 'end' }, ticks.format(bars.low + p * (bars.hi - bars.low))),
    );
    if (!forecast)
      canvas.append(svg('text', { x: R + 4, y: y + 4 }, ticks.format(line.low + p * (line.hi - line.low))));
  }
  const first = rows.findIndex((r) => r.est);
  if (first >= 0) {
    const future = rows.slice(first),
      start = x(first) - step / 2;
    const edges = (field) =>
      future.flatMap((r, i) => [
        [x(first + i) - step / 2, bars.y(r[field])],
        [x(first + i) + step / 2, bars.y(r[field])],
      ]);
    canvas.append(
      svg('polygon', {
        points: [...edges('high'), ...edges('low').reverse()].map((p) => p.join(',')).join(' '),
        class: 'viz-band',
      }),
      svg('line', { x1: start, x2: start, y1: T, y2: B, class: 'viz-now' }),
      svg('text', { x: start + 4, y: 16, class: 'viz-now-label' }, 'จากวันนี้ · ประมาณการ'),
    );
  }
  const areaPaint = svg('linearGradient', { id: id + 'a', x2: '0%', y2: '100%' });
  for (const [offset, opacity] of [[0, .19], [1, .015]])
    areaPaint.append(svg('stop', { offset, 'stop-color': 'var(--viz-gold)', 'stop-opacity': opacity }));
  defs.append(areaPaint);
  const actual = rows.filter(r => !r.est && finite(r.value));
  if (actual.length > 1 && bars.hi > bars.low) {
    const avg = actual.reduce((sum,r) => sum + r.value, 0) / actual.length;
    const y = bars.y(avg);
    canvas.append(svg('line', { x1:L, x2:R, y1:y, y2:y, class:'viz-mean' }),
      svg('text', { x:L + 3, y:y - 4 }, 'เฉลี่ย'));
  }
  const historical = new Map(actual.map(r => [String(r.exactLabel || r.label), r.value]));
  const sum = actual.every(r => r.value >= 0) ? actual.reduce((n,r) => n + r.value, 0) : 0;
  const segments = [];
  let segment;
  const descriptions = [];
  rows.forEach((r, i) => {
    const name = r.label,
      y = bars.y(r.value || 0),
      zero = bars.y(0),
      v = r.value;
    const tip = [
      r.exactLabel || name,
      finite(v)
        ? (r.est ? 'ประมาณการ ' : opts.barLabel + ' ') +
          (r.est ? fmt.num(Math.round(v)) : number.format(v)) +
          ' ' +
          opts.unit
        : null,
      r.est ? 'ช่วง ' + fmt.num(Math.round(r.low)) + ' ถึง ' + fmt.num(Math.round(r.high)) : null,
      finite(r.line) ? opts.lineLabel + ' ' + number.format(r.line) + ' ' + opts.lineUnit : null,
    ]
      .filter(Boolean)
      .join(' · ');
    descriptions.push(tip);
    const g = svg('g', {
      class: 'viz-mark',
      style: '--step:' + Math.min(i, 12),
      tabindex: 0,
      role: 'img',
      'aria-label': tip,
      'data-exact': tip,
    });
    const period = String(r.exactLabel || name).match(/^(\d{4})(-\d{2})?$/);
    const prior = period && historical.get(String(Number(period[1])-1) + (period[2] || ''));
    g.dataset.tip = [tip, !r.est && sum > 0 && finite(v) && opts.unit !== '%'
      ? 'สัดส่วนของยอดจริง ' + number.format(v * 100 / sum) + '%' : '',
      finite(prior) ? 'ปีก่อน ' + number.format(prior) + ' ' + opts.unit : ''].filter(Boolean).join(' · ');
    g.append(
      svg('rect', { x: x(i) - step / 2, y: T, width: step, height: B - T, fill: 'transparent' }),
      svg('line', { x1: x(i), x2: x(i), y1: T, y2: B, class: 'viz-guide' }),
    );
    if (finite(v))
      g.append(
        svg('rect', {
          x: x(i) - step * 0.28,
          y: Math.min(y, zero),
          width: step * 0.56,
          height: Math.abs(y - zero),
          rx: 3,
          fill: 'url(#' + id + (r.est ? 'p' : 'g') + ')',
          class: 'viz-bar ' + (r.est ? 'estimated' : 'actual'),
        }),
      );
    if (r.est)
      g.append(svg('line', { x1: x(i), x2: x(i), y1: bars.y(r.low), y2: bars.y(r.high), class: 'viz-whisker' }));
    if (finite(r.line)) {
      if (!segment) { segment = []; segments.push(segment); }
      const point = [x(i), line.y(r.line)];
      segment.push(point);
      g.append(svg('circle', { cx:point[0], cy:point[1], r:4, class:'viz-point' }));
    } else segment = null;
    g.append(svg('text', { x: x(i), y: B + 20, 'text-anchor': 'middle' }, name));
    canvas.append(g);
  });
  for (const points of segments) {
    const [start] = points, last = points.at(-1);
    let path = 'M' + start.join(' ');
    for (let i = 1; i < points.length; i++) {
      path += curveTo(...points[i - 1], ...points[i]);
    }
    const layer = svg('g', { class: 'viz-line', 'pointer-events':'none' });
    layer.append(svg('path', { d:path+' L'+last[0]+' '+line.y(0)+' L'+start[0]+' '+line.y(0)+'Z',
      class:'viz-area', fill:'url(#'+id+'a)' }), svg('path', { d:path, pathLength:1, fill:'none', class:'viz-curve' }));
    if (points.length === 1) layer.append(svg('circle', { cx:start[0], cy:start[1], r:3 }));
    canvas.append(layer);
  }
  keyboardPlot(canvas, '.viz-mark');
  const wrap = h('div', { class: 'viz-chart' + (rows.length > 28 ? ' viz-long' : '') });
  const legends = h('div', { class: 'viz-legend' });
  function chip(text, cls) {
    const b = h(
      'button',
      {
        type: 'button',
        'aria-pressed': 'true',
        class: 'viz-chip ' + cls,
        onclick: () => {
          const muted = wrap.classList.toggle('mute-' + cls);
          b.setAttribute('aria-pressed', String(!muted));
        },
      },
      text,
    );
    legends.append(b);
  }
  chip(opts.barLabel + (opts.unit ? ' · ' + opts.unit : ''), 'actual');
  if (first >= 0) chip('ประมาณการ · ช่วงต่ำถึงสูง', 'estimated');
  if (!forecast) chip(opts.lineLabel + (opts.lineUnit ? ' · ' + opts.lineUnit : ''), 'line');
  wrap.append(
    legends,
    h('div', { class: 'viz-scroll', tabindex: 0, 'aria-label': 'เลื่อนดูกราฟตามช่วงเวลา' }, canvas),
    h(
      'details',
      {},
      h('summary', {}, forecast ? 'ดูตัวเลขรายเดือน' : 'ดูตัวเลขในกราฟ'),
      descriptions.map((text) => h('p', {}, text)),
    ),
  );
  return barTips(wrap);
}
export function comboChart(rows, opts = {}) {
  return chart(
    rows,
    { label: 'กราฟเปรียบเทียบ', barLabel: 'ยอด', lineLabel: 'จำนวน', unit: 'บาท', lineUnit: 'รายการ', ...opts },
    false,
  );
}
export function forecastChart(past, future) {
  const rows = [
    ...past.map((r) => ({ ...r, est: false })),
    ...future.map((r) => ({ ...r, value: r.mid, est: true })),
  ].map((r) => ({
    ...r,
    exactLabel: r.month,
    label: r.month.slice(5) + '/' + String(Number(r.month.slice(0, 4)) + 543).slice(-2),
  }));
  return chart(rows, { label: 'กราฟยอดรายเดือน', barLabel: 'ยอดจริง', unit: 'บาท' }, true);
}
