import { cardPeek } from './card-peek.js';
// Lightweight charts. Specs use categories and series in the same order.
// Every card reads without a legend lesson: a sentence computed from the data on top, one stated unit,
// and the value written on or beside the bars. One-series charts ('horizontal', 'donut') are plain HTML bars
// (the .hbars styles of core.css); months and multi-series charts stay SVG with the total above each column.
import { barSurface } from './chart-depth.js';
import { chartShade, chartTheme, coloursFor, seriesColour } from './chart-palette.js';
import { chartUnit, plainMoney, count, decimal, scaleNote } from './exec-data.js';
const NS = 'http://www.w3.org/2000/svg';
let patternSerial = 0;
const style = document.createElement('link');
style.rel = 'stylesheet';
style.href = new URL('./charts.css', import.meta.url).href;
document.head.append(style);

function element(name, text, cls) {
  const node = document.createElement(name);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function svg(name, attrs, text) {
  const n = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) n.setAttribute(key, value);
  if (text != null) n.textContent = text;
  return n;
}
const number = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 });
const money = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const numeric = (value) => typeof value === 'number' && Number.isFinite(value);
const format = (value, unit) => (numeric(value) ? (unit === 'บาท' ? money : number).format(value) : '—');
function axis(value) {
  const size = Math.abs(value);
  if (size >= 1e6) return number.format(value / 1e6) + ' ล้าน';
  if (size >= 1e3) return number.format(value / 1e3) + ' พัน';
  return number.format(value);
}
// Status colours (spec.colors) and company identity colours are supplied only by the charts that use them.
const tokens = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--dim'];
// custom: colour tokens per label (spec.colors), e.g. a status donut that follows the status badge colours.
function colors(host, custom) {
  const css = getComputedStyle(host);
  const read = (key) => css.getPropertyValue(key).trim();
  const series = tokens.map(read);
  return {
    series: Array.isArray(custom) ? custom.map((key, i) => (key && read(key)) || series[i % series.length]) : series,
    grid: read('--border'),
    axis: read('--dim'),
    ink: read('--text'),
    panel: read('--panel'),
  };
}
function extent(values, stacked) {
  let bottom = 0,
    top = 0;
  for (const row of values) {
    const points = row.filter(numeric);
    bottom = Math.min(
      bottom,
      stacked ? points.reduce((s, v) => s + Math.min(0, v), 0) : Math.min(0, ...points),
    );
    top = Math.max(top, stacked ? points.reduce((s, v) => s + Math.max(0, v), 0) : Math.max(0, ...points));
  }
  const raw = (top - bottom || 1) / 4,
    magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((v) => v >= raw / magnitude) || 10) * magnitude;
  return {
    lo: Math.floor(bottom / step) * step,
    hi: Math.ceil((top || (bottom ? 0 : 1)) / step) * step,
    step,
  };
}
// Lines differ by dash as well as by colour, in the chart and in its key.
const DASHES = ['', '7 4', '2 4', '12 3 2 3'];
function legend(host, labels, palette, series, lines = false) {
  const list = element('ul', null, 'chart-key');
  labels.forEach((label, i) => {
    if (label == null) return;
    const li = element('li');
    let mark;
    if (lines) {
      mark = svg('svg', { viewBox: '0 0 26 8', width: 26, height: 8, class: 'chart-line-key' });
      mark.append(svg('line', { x1: 1, y1: 4, x2: 25, y2: 4, stroke: palette[i % palette.length], 'stroke-width': 2.5, 'stroke-dasharray': DASHES[i % DASHES.length] }));
    } else {
      mark = element('i');
      mark.style.backgroundColor = palette[i % palette.length];
      if (series[i]?.pattern === 'stripe') mark.className = 'chart-striped-key';
    }
    mark.setAttribute('aria-hidden', 'true');
    li.append(mark, document.createTextNode(label));
    list.append(li);
  });
  host.append(list);
}
function table(spec) {
  const t = element('table', null, 'chart-data-table');
  t.createCaption().textContent = spec.title + (spec.unit ? ' (' + spec.unit + ')' : '');
  const row = t.createTHead().insertRow();
  for (const name of ['รายการ', ...spec.series.map((s) => s.name)]) {
    const th = element('th', name);
    th.scope = 'col';
    row.append(th);
  }
  const body = t.createTBody();
  spec.labels.forEach((label, i) => {
    const r = body.insertRow(),
      th = element('th', label);
    th.scope = 'row';
    r.append(th);
    spec.series.forEach((s) => {
      r.insertCell().textContent = format(s.values[i], spec.unit);
    });
  });
  const reader = element('div', null, 'chart-data-hidden');
  reader.append(t);
  return reader;
}
const sum = (list) => list.reduce((s, v) => s + (numeric(v) ? v : 0), 0);
const single = (spec) => spec.series.length === 1 && (spec.type === 'horizontal' || spec.type === 'donut');
/** A value in words: '1.2 ล้านบาท', '12 ใบ', '8.5%'. */
function worded(value, unit) {
  if (unit === 'บาท') return (value < 0 ? '−' : '') + plainMoney(Math.abs(value));
  if (unit === '%') return decimal(value) + '%';
  return count(value) + (unit ? ' ' + unit : '');
}
const same = (a, b) => Math.round(a * 100) === Math.round(b * 100);
const listed = (names) => (names.length < 3 ? names.join(' และ ') : names.slice(0, -1).join(', ') + ' และ ' + names.at(-1));
/** 'มากที่สุดคือ A (5 ใบ)'. When several labels share that value no winner is named: they are said to be equal. */
function extreme(word, live, value, labels, unit) {
  const at = live.filter(([v]) => same(v, value)).map(([, i]) => labels[i]), text = worded(value, unit);
  if (at.length === 1) return `${word}คือ ${at[0]} (${text})`;
  if (at.length === live.length) return `ทุกรายการเท่ากัน (รายการละ ${text})`;
  return `${word}เท่ากัน ${at.length} รายการ${at.length <= 3 ? ': ' + listed(at) : ''} (รายการละ ${text})`;
}
/** The conclusion under the title, from the numbers of the chart (spec.say replaces it). */
export function summary(spec) {
  if (spec.say) return spec.say;
  const { labels, series, unit = '', type } = spec;
  const totals = labels.map((_, i) => sum(series.map((s) => s.values[i])));
  const live = totals.map((v, i) => [v, i]).filter(([, i]) => series.some((s) => numeric(s.values[i])));
  if (!live.length) return '';
  const top = live.reduce((a, b) => (b[0] > a[0] ? b : a)), low = live.reduce((a, b) => (b[0] < a[0] ? b : a));
  if (unit === '%') {
    if (live.length < 2) return `${labels[top[1]]} ${worded(top[0], unit)}`;
    if (same(top[0], low[0])) return `ทุกรายการเท่ากัน (รายการละ ${worded(top[0], unit)})`;
    return extreme('สูงสุด', live, top[0], labels, unit) + ' · ' + extreme('ต่ำสุด', live, low[0], labels, unit);
  }
  // a series already called “…รวม” is not followed by a second “รวม”
  if (type === 'grouped' && series.length > 1)
    return series.map((s) => `${s.name}${s.name.includes('รวม') ? '' : ' รวม'} ${worded(sum(s.values), unit)}`).join(' · ');
  let text = `รวม ${worded(sum(totals), unit)}`;
  if (live.filter(([v]) => v !== 0).length > 1 && top[0] > 0) text += ' · ' + extreme('มากที่สุด', live, top[0], labels, unit);
  return text;
}
/** Marks a bar row whose full value is shown by barTips(). */
export function exactRow(row, text) {
  row.dataset.exact = text;
  row.tabIndex = 0;
  row.setAttribute('aria-label', text);
  return row;
}
/** Rows marked by exactRow() show their full value on hover, on tap and on keyboard focus (Esc hides it). */
export function barTips(wrap) {
  const tip = element('div', null, 'chart-tip');
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  wrap.classList.add('chart-tips');
  wrap.append(tip);
  const hide = () => {
    tip.hidden = true;
  };
  const show = (row) => {
    if (!row || !wrap.contains(row)) return;
    tip.textContent = row.dataset.exact;
    tip.hidden = false;
    const b = row.getBoundingClientRect(), p = wrap.getBoundingClientRect();
    const above = b.top - p.top - tip.offsetHeight - 4;
    const x = Math.max(0, Math.min(p.width - tip.offsetWidth, b.left - p.left + b.width / 2 - tip.offsetWidth / 2));
    const y = above >= 0 ? above : b.bottom - p.top + 4;
    if (wrap.closest('.ht-section,.ov-charts,.bid-chart')) {
      tip.style.left = tip.style.top = '0';
      tip.style.transform = 'translate('+x+'px,'+y+'px)';
    } else {
      tip.style.left = x+'px';
      tip.style.top = y+'px';
    }
  };
  const at = (ev) => show(ev.target.closest?.('[data-exact]'));
  wrap.addEventListener('focusin', at);
  wrap.addEventListener('pointerover', at);
  wrap.addEventListener('click', at);
  wrap.addEventListener('focusout', hide);
  wrap.addEventListener('pointerleave', () => {
    const focused = wrap.querySelector('[data-exact]:focus');
    if (focused) show(focused);
    else hide();
  });
  wrap.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') hide();
  });
  return wrap;
}
/** One series as plain bars: name, bar, value. A 'donut' spec becomes bars too, with each part's share. */
function plainBars(spec) {
  const { labels, unit = '' } = spec, values = spec.series[0].values, parts = spec.type === 'donut';
  const keep = labels.map((_, i) => i).filter((i) => numeric(values[i]) && (!parts || values[i] > 0));
  const itemInks = spec.colors ? null : coloursFor(labels, chartTheme());
  const max = Math.max(...keep.map((i) => Math.abs(values[i])), 0) || 1, total = sum(keep.map((i) => values[i]));
  const scale = unit === 'บาท' ? chartUnit(max) : null;
  const text = (v) => (scale ? (v < 0 ? '−' : '') + scale.text(Math.abs(v)) : worded(v, unit));
  const lead = keep.reduce((a, i) => (a < 0 || values[i] > values[a] ? i : a), -1);
  const top = keep.filter((i) => same(values[i], values[lead])).length === 1 ? lead : -1; // a tie has no leader
  const wrap = element('div', null, 'chart-plain');
  if (scale) wrap.append(element('div', 'หน่วย: ' + scale.label, 'exec-unit'));
  const list = element('div', null, 'hbars');
  list.setAttribute('role', 'list');
  for (const i of keep) {
    const v = values[i], row = element('div', null, 'hbar' + (v < 0 ? ' neg' : '') + (!spec.colors && i === top && keep.length > 1 ? ' hi' : ''));
    row.setAttribute('role', 'listitem');
    const track = element('span', null, 'hbar-track'), fill = element('i');
    track.setAttribute('aria-hidden', 'true');
    fill.style.width = (v ? Math.max((Math.abs(v) / max) * 100, 1.5) : 0).toFixed(2) + '%';
    if (spec.colors?.[i]) fill.style.background = 'var(' + spec.colors[i] + ')';
    else if (!(v < 0)) {
      const ink = itemInks[i];
      row.style.setProperty('--series', ink);
      fill.style.background = 'linear-gradient(90deg,' + ink + ',' + chartShade(ink, '#ffffff', chartTheme() === 'dark' ? 0.18 : 0.28) + ')';
    }
    track.append(fill);
    const val = element('span', text(v), 'hbar-val');
    if (parts && total > 0) val.append(element('small', count(Math.round((v / total) * 100)) + '%'));
    else if (spec.notes?.[i]) val.append(element('small', spec.notes[i]));
    row.append(element('span', labels[i], 'hbar-name'), track, val);
    // the bar shows a rounded amount: the full one (with satang) opens from the row
    if (scale && v) exactRow(row, labels[i] + ' · ' + format(v, unit) + ' ' + unit);
    list.append(row);
  }
  wrap.append(list);
  if (scale) barTips(wrap);
  return wrap;
}
function labelCompanySeries(canvas, ends, series, palette, right, top, bottom) {
  const gap = 15;
  const labels = [...ends].map(([index, point]) => ({ index, ...point })).sort((a,b) => a.y - b.y);
  labels.forEach((label,i) => {
    label.position = Math.max(label.y, i ? labels[i-1].position + gap : top + 5);
  });
  for (let i = labels.length - 1; i >= 0; i--) {
    labels[i].position = Math.min(labels[i].position, i === labels.length - 1 ? bottom : labels[i+1].position - gap);
  }
  for (const {index,x,y,position} of labels) {
    const {name,companyColour} = series[index];
    canvas.append(
      svg('path', { d: `M ${x} ${y} L ${right + 2} ${position} h 4`, fill: 'none', stroke: companyColour.colour, 'stroke-width': 1.5, 'aria-hidden': 'true' }),
      svg('text', { x: right + 9, y: position + 4, fill: palette.ink, 'font-size': 12, 'font-weight': 700, class: 'chart-company-label' }, name),
    );
  }
}

function chartPicture(host, spec, width) {
  const { labels, series, type, unit = '' } = spec;
  const palette = colors(host, series.length > 1 ? spec.colors : null),
    horizontal = type === 'horizontal',
    spark = type === 'sparkline',
    donut = type === 'donut';
  const height = spark ? 48 : horizontal ? Math.max(228, labels.length * 22 + 38) : 220;
  const canvas = svg('svg', {
    viewBox: '0 0 ' + width + ' ' + height,
    width: '100%',
    height,
    role: 'group',
    'aria-label': spec.title,
  });
  const plot = element('div', null, 'chart-plot');
  const tip = element('div', null, 'chart-tip');
  tip.hidden = true;
  const mark = (node, i, j) => {
    const value = series[j].values[i];
    const valueText = format(value, unit) + (unit ? ' ' + unit : '');
    const description = [labels[i], series[j].name, valueText].join(' · ');
    node.dataset.point = i + '-' + j;
    node.setAttribute('tabindex', '0');
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', description);
    const show = () => {
      tip.textContent = description;
      tip.hidden = false;
      const b = node.getBoundingClientRect(),
        p = plot.getBoundingClientRect();
      tip.style.left =
        Math.max(
          0,
          Math.min(p.width - tip.offsetWidth, b.left - p.left + b.width / 2 - tip.offsetWidth / 2),
        ) + 'px';
      tip.style.top = Math.max(0, b.top - p.top - tip.offsetHeight - 4) + 'px';
    };
    node.addEventListener('focus', show);
    node.addEventListener('pointerenter', show);
    node.addEventListener('click', show);
    const hide = () => {
      tip.hidden = true;
    };
    node.addEventListener('blur', hide);
    node.addEventListener('pointerleave', () => {
      if (document.activeElement !== node) hide();
    });
    node.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') hide();
    });
    canvas.append(node);
  };
  const companyChart = series.some(s => s.companyColour);
  const companyEnds = new Map();
  const theme = chartTheme();
  const statusPaint = Array.isArray(spec.colors);
  const itemInks = !statusPaint && series.length === 1 && !series[0].companyColour && !['line', 'area', 'sparkline', 'donut'].includes(type)
    ? coloursFor(labels, theme) : null;
  const seriesInks = series.map((s, i) => s.companyColour?.colour || (statusPaint ? palette.series[i % palette.series.length] : seriesColour(s.name || String(i), theme)));
  const color = (i) => itemInks ? itemInks[i] : statusPaint ? palette.series[i % palette.series.length] : seriesInks[Math.min(i, seriesInks.length - 1)];
  const paintOf = (i, j) => itemInks ? itemInks[i] : seriesInks[j];
  // Local SVG paint servers need unique IDs when several cards are on the page.
  function areaWash(ink) {
    const defs = svg('defs', {});
    const id = 'chart-wash-' + (++patternSerial);
    const ramp = svg('linearGradient', {id, x2:'0%', y2:'100%'});
    ramp.append(svg('stop', {offset:'0%', 'stop-color':ink, 'stop-opacity':.25}),
      svg('stop', {offset:'100%', 'stop-color':ink, 'stop-opacity':.015}));
    defs.append(ramp);
    canvas.prepend(defs);
    return 'url(#' + id + ')';
  }
  const barFills = series.map((s, i) => {
    if (donut || ['line','area','sparkline'].includes(type)) return color(i);
    if (s.pattern !== 'stripe') return barSurface(canvas,color(i),horizontal);
    const id = 'chart-stripe-' + (++patternSerial);
    const defs = svg('defs', {});
    const pattern = svg('pattern', {id, width: 6, height: 6, patternUnits: 'userSpaceOnUse'});
    pattern.append(svg('rect', {width: 6, height: 6, fill: color(i)}),
      svg('path', {d: 'M-1 1L1 -1 M0 6L6 0 M5 7L7 5', stroke: palette.panel, 'stroke-width': 1.5}));
    defs.append(pattern);
    canvas.append(defs);
    return 'url(#' + id + ')';
  });
  const text = (x, y, label, anchor = 'middle', cls = '') =>
    canvas.append(svg('text', { x, y, 'text-anchor': anchor, fill: palette.axis, class: cls }, label));
  const line = (x1, y1, x2, y2) =>
    canvas.append(svg('line', { x1, y1, x2, y2, stroke: palette.grid, 'stroke-width': 1 }));
  if (donut) {
    const values = series[0].values,
      sum = values.reduce((s, v) => s + (v > 0 ? v : 0), 0);
    const cx = width / 2,
      cy = height / 2,
      radius = Math.min(81, width / 3);
    canvas.append(
      svg('circle', { cx, cy, r: radius, fill: 'none', stroke: palette.grid, 'stroke-width': 24 }),
    );
    let angle = -Math.PI / 2;
    values.forEach((v, i) => {
      if (!(v > 0)) return;
      const arc = (2 * Math.PI * v) / sum,
        end = angle + arc;
      if (v === sum)
        mark(svg('circle', { cx, cy, r: radius, fill: 'none', stroke: color(i), 'stroke-width': 24 }), i, 0);
      else {
        const pt = (a) => [cx + radius * Math.cos(a), cy + radius * Math.sin(a)].join(' ');
        mark(
          svg('path', {
            d:
              'M ' +
              pt(angle) +
              ' A ' +
              radius +
              ' ' +
              radius +
              ' 0 ' +
              (arc > Math.PI ? 1 : 0) +
              ' 1 ' +
              pt(end),
            fill: 'none',
            stroke: color(i),
            'stroke-width': 24,
          }),
          i,
          0,
        );
      }
      angle = end;
    });
    text(cx, cy + 1, axis(sum), 'middle', 'chart-total');
    text(cx, cy + 23, unit || 'รวม');
  } else {
    const rows = labels.map((_, i) => series.map((s) => s.values[i]));
    const { lo, hi, step } = extent(rows, type === 'stacked');
    // one unit for the whole chart, named above it; the ticks and the labels are then short plain numbers
    const scale = unit === 'บาท' ? chartUnit(Math.max(Math.abs(lo), Math.abs(hi))) : null;
    const short = (v) => (scale ? (v < 0 ? '−' : '') + scale.text(Math.abs(v)) : axis(v));
    if (!spark && (scale || unit)) host.append(element('div', 'หน่วย: ' + (scale ? scale.label : unit), 'exec-unit'));
    const left = spark ? 8 : horizontal ? Math.min(155, width * 0.34) : Math.min(56, width / 5);
    const right = width - (companyChart ? 43 : horizontal ? 28 : 12),
      top = spark ? 14 : 24,
      bottom = height - (spark ? 12 : 32);
    const pos = (v) =>
      horizontal
        ? left + ((v - lo) / (hi - lo)) * (right - left)
        : bottom - ((v - lo) / (hi - lo)) * (bottom - top);
    const band = (horizontal ? bottom - top : right - left) / labels.length;
    const middle = (i) => (horizontal ? top : left) + band * (i + 0.5);
    if (!spark) {
      for (let i = 0; i <= Math.round((hi - lo) / step); i++) {
        const v = lo + i * step,
          p = pos(v);
        if (horizontal) {
          line(p, top, p, bottom);
          text(p, bottom + 19, short(v));
        } else {
          line(left, p, right, p);
          text(left - 7, p + 4, short(v), 'end');
        }
      }
      const stride = Math.max(1, Math.ceil(48 / band));
      labels.forEach((s, i) => {
        if (horizontal) {
          const n = Math.max(6, Math.floor((left - 10) / 7));
          text(left - 8, middle(i) + 4, s.length > n ? s.slice(0, n - 1) + '…' : s, 'end');
        } else if (i % stride === 0) text(middle(i), bottom + 20, s);
      });
    }
    if (['line', 'area', 'sparkline'].includes(type)) {
      series.forEach((s, j) => {
        const wash = areaWash(color(j));
        let points = [];
        const draw = () => {
          if (!points.length) return;
          const d = 'M ' + points.map(([x, y]) => x + ' ' + y).join(' L ');
          canvas.append(
              svg('path', {
                d: d + ' L ' + points.at(-1)[0] + ' ' + pos(0) + ' L ' + points[0][0] + ' ' + pos(0) + ' Z',
                fill: type==='area' ? color(j) : 'none',
                opacity: type==='area' ? .14 : 1,
                class:'chart-wash',style:'--chart-wash:'+wash,'pointer-events':'none',
              }),
            );
          canvas.append(
            svg('path', {
              d,
              fill: 'none',
              stroke: color(j),
              'stroke-width': 2.5,
              class:'chart-lit-line', 'stroke-linejoin': 'round',
              'stroke-dasharray': DASHES[j % DASHES.length],
            }),
          );
          points = [];
        };
        s.values.forEach((v, i) => {
          if (numeric(v)) {
            points.push([middle(i), pos(v)]);
            if (s.companyColour && v !== 0) companyEnds.set(j, {x: middle(i), y: pos(v)});
          }
          else draw();
        });
        draw();
      });
      series.forEach((s, j) =>
        s.values.forEach((v, i) => {
          if (numeric(v))
            mark(
              svg('circle', {
                cx: middle(i),
                cy: pos(v),
                r: 4,
                fill: color(j),
                stroke: palette.panel,
                'stroke-width': 1.5,
              }),
              i,
              j,
            );
        }),
      );
    } else {
      rows.forEach((row, i) => {
        let up = 0,
          down = 0;
        row.forEach((v, j) => {
          if (!numeric(v)) return;
          const stack = type === 'stacked',
            start = stack ? (v < 0 ? down : up) : 0;
          if (stack) {
            if (v < 0) down += v;
            else up += v;
          }
          // one or two categories must not become a slab: a column group is at most 64 px wide
          const group = Math.min(band * 0.72, horizontal ? 36 : 64);
          const thickness = group / (stack ? 1 : series.length);
          const offset = middle(i) - group / 2 + (stack ? 0 : j * thickness);
          const p = Math.min(pos(start), pos(start + v)),
            length = Math.abs(pos(start) - pos(start + v));
          // a value far below the largest one still gets a visible sliver
          const hit = v === 0 ? 3 : Math.max(length, 2);
          const attrs = horizontal
            ? { x: p, y: offset, width: hit, height: thickness }
            : { x: offset, y: p, width: thickness, height: hit };
          mark(
            svg('rect', {
              ...attrs,
              fill: v === 0 ? 'transparent' : (series[j].pattern==='stripe' && !itemInks ? barFills[j] : barSurface(canvas, paintOf(i, j), horizontal)),
              ...(v!==0 ? {class:'chart-solid','style':'--chart-paint:'+barSurface(canvas, paintOf(i, j), horizontal)} : {}),
              ...(v !== 0 && series[j].companyColour ? { stroke: palette.axis, 'stroke-width': .6 } : {}),
              rx: Math.min(2, thickness / 3),
            }),
            i,
            j,
          );
          if (v !== 0 && series[j].companyColour) companyEnds.set(j, {x: offset + thickness / 2, y: p + hit / 2});
        });
      });
      // the value above each column (stacks: the total); where columns are narrow only every n-th and always the largest
      if (!horizontal && (type === 'stacked' || series.length === 1)) {
        const totals = rows.map((row) => sum(row));
        const best = totals.indexOf(Math.max(...totals)), every = Math.max(1, Math.ceil(34 / band));
        totals.forEach((v, i) => {
          if (!(v > 0) || (i !== best && (i % every !== 0 || Math.abs(i - best) < every))) return;
          text(middle(i), pos(v) - 5, short(v).replace('น้อยกว่า ', '<'), 'middle', 'chart-value' + (i === best ? ' chart-value-top' : ''));
        });
      }
    }
    if (companyChart) labelCompanySeries(canvas, companyEnds, series, palette, right, top, bottom);
  }
  plot.append(canvas, tip);
  host.append(plot);
  if (!spark)
    legend(
      host,
      donut
        ? labels.map((s, i) =>
            series[0].values[i] > 0 ? s + ' · ' + format(series[0].values[i], unit) : null,
          )
        : itemInks ? labels : series.map((s) => s.name),
      itemInks ? itemInks : companyChart ? series.map((_, i) => color(i)) : statusPaint ? palette.series : seriesInks,
      donut ? [] : series,
      type === 'line' || type === 'area',
    );
}

// A custom element frees observers even when an existing ERP page replaces its entire DOM.
class ChartGraphic extends HTMLElement {
  connectedCallback() {
    this.size = new ResizeObserver(() => this.schedule());
    this.size.observe(this);
    this.theme = new MutationObserver(() => this.schedule(true));
    this.theme.observe(this.closest('[data-theme]') || document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    this.width = null;
    this.draw();
  }
  disconnectedCallback() {
    this.size?.disconnect();
    this.theme?.disconnect();
    cancelAnimationFrame(this.frame);
  }
  schedule(force = false) {
    if (force) this.width = null;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }
  draw() {
    const width = this.clientWidth;
    if (!width || !this.spec || width === this.width || !this.isConnected) return;
    this.width = width;
    const focused = this.contains(document.activeElement) ? document.activeElement.dataset.point : null;
    this.replaceChildren();
    chartPicture(this, this.spec, width);
    if (focused) this.querySelector('[data-point="' + focused + '"]')?.focus({ preventScroll: true });
  }
}
if (!customElements.get('erp-chart-graphic')) customElements.define('erp-chart-graphic', ChartGraphic);

export function chartCard(host, title, caption = '') {
  const card = element('section', null, 'card chart-card pad-0');
  const head = element('header', null, 'card-head');
  head.append(element('h3', title));
  const box = element('div', null, 'chart-box');
  box.setAttribute('aria-busy', 'true');
  if (caption) head.append(element('p', caption, 'chart-caption'));
  box.append(element('p', 'กำลังโหลดข้อมูล…', 'chart-state'));
  card.append(head, box);
  let current;
  cardPeek(card, () => ({
    title, value:current?.labels?.length ? summary(current) || title : 'ยังไม่มีข้อมูลสำหรับกราฟนี้',
    detail:caption, rows:(current?.labels || []).map((label,i) => [label,current.series.map(series =>
      series.name+' '+format(series.values[i],current.unit)).join(' · ')])
  }), true);
  host.append(card);
  return (spec) => {
    current = undefined;
    const project = host.classList.contains('bid-chart');
    const previous = project ? new Map([...box.querySelectorAll('.hbar')].map(row=>[
      row.querySelector('.hbar-name').textContent, parseFloat(row.querySelector('.hbar-track i').style.width)
    ])) : null;
    box.replaceChildren();
    box.setAttribute('aria-busy', 'false');
    card.classList.remove('chart-card-empty');
    if (!spec?.labels?.length || !spec.series?.some((s) => s.values.some(numeric))) {
      card.classList.add('chart-card-empty');
      // Say what is missing and when the picture will appear, not just that the card is empty.
      const state = element('p', 'ยังไม่มีข้อมูลสำหรับกราฟนี้', 'chart-state');
      state.append(element('span', 'เมื่อมีรายการในช่วงที่เลือก กราฟจะแสดงที่นี่'));
      box.append(state);
      return;
    }
    const full = { ...spec, title };
    current = full;
    const say = summary(full);
    if (say && spec.type !== 'sparkline') box.append(element('p', say, 'chart-say'));
    if (single(spec)) {
      const bars = plainBars(full);
      if (previous) for (const row of bars.querySelectorAll('.hbar')) {
        const fill=row.querySelector('.hbar-track i'), width=parseFloat(fill.style.width);
        fill.style.setProperty('--bar-from',String(width ? (previous.get(row.querySelector('.hbar-name').textContent)||0)/width : 0));
      }
      box.append(bars);
      const note = scaleNote(spec.series[0].values.map((v) => (numeric(v) ? v : 0)), spec.labels.map((l) => `“${l}”`), 'รายการ');
      if (note && spec.unit !== '%') box.append(element('p', note, 'chart-note'));
      return;
    }
    const graphic = element('erp-chart-graphic');
    if (spec.type === 'sparkline') {
      const last = spec.series[0].values.findLast(numeric);
      box.append(
        element('strong', format(last, spec.unit) + (spec.unit ? ' ' + spec.unit : ''), 'chart-latest'),
      );
    }
    graphic.spec = full;
    box.append(graphic, table(full));
  };
}
