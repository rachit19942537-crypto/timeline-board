// Vertical columns and ring charts, drawn the same way on every page (the shapes are computed in chart-shape.js).
// A ranking: high to low, eight columns and "อื่น ๆ" (five and "อื่น ๆ" on a narrow screen), the short value on top,
// the name under the column in at most two lines; the full name and the full amount open from the column.
// Fixed ranges (ageing, months, steps) keep their given order. A share of a whole with up to six groups is a ring
// with its total in the middle and one key row per group (colour, name, value, percent).
import { compareColumns } from './chart-compare.js';
import { reliefRing } from './chart-depth.js';
import { chartTheme, coloursFor } from './chart-palette.js';
import { foldRanked, shares, ringArcs, columnHeights, RANK_LIMIT, RANK_LIMIT_NARROW, RING_GROUPS } from './chart-shape.js';
import { chartUnit, count, decimal } from './exec-data.js';

let paintId = 0;
const NS = 'http://www.w3.org/2000/svg';
const sheet = new URL('./chart-columns.css', import.meta.url).href;
if (typeof document !== 'undefined' && !document.querySelector('link[href="' + sheet + '"]')) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = sheet;
  document.head.append(link);
}
function node(name, cls, text) {
  const n = document.createElement(name);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
const money = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const numeric = (v) => typeof v === 'number' && Number.isFinite(v);
const minus = (v) => (v < 0 ? '−' : '');
// The reporting pages supply these tokens. Other charts keep their existing palette.
const reportInk = (index, fallback) => 'var(--viz-s' + (1 + index % 7) + ',' + fallback + ')';
const TONES = { good: 'var(--viz-positive,var(--success))', warn: 'var(--viz-warning,var(--warning))', late: 'var(--viz-negative,var(--danger))', neg: 'var(--viz-negative,var(--danger))', muted: 'var(--dim)' };

/** Marks a column or row whose full value is shown by barTips(). */
export function exactRow(row, text) {
  row.dataset.exact = text;
  row.tabIndex = 0;
  row.setAttribute('aria-label', text);
  return row;
}
/** Marks made by exactRow() show their full value on hover, on tap and on keyboard focus (Esc hides it). */
export function barTips(wrap) {
  const tip = node('div', 'chart-tip');
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  wrap.classList.add('chart-tips');
  wrap.append(tip);
  const hide = () => {
    tip.hidden = true;
  };
  const show = (row) => {
    if (!row || !wrap.contains(row) || wrap.classList.contains('is-comparing')) return;
    const [heading, ...lines] = (row.dataset.tip || row.dataset.exact).split(' · ');
    if (!wrap.closest('.insights,.sh-report')) tip.textContent = row.dataset.exact;
    else tip.replaceChildren(node('strong', '', heading), ...lines.map(line => node('span', '', line)));
    tip.hidden = false;
    const b = row.getBoundingClientRect(), p = wrap.getBoundingClientRect();
    if (wrap.classList.contains('ht-month-chart')) {
      // Monthly hit targets span the plot. Keep wrapped text above the month
      // labels and table toggle, even when the chart resizes with the tip open.
      const center = 100 * (b.left - p.left + b.width / 2) / (p.width || 1);
      tip.style.top = '4px';
      tip.style.left = '0';
      tip.style.transform = `translateX(clamp(0px, ${center}cqw - 50%, 100cqw - 100%))`;
      return;
    }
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

/** How a unit is written: `label` once above the chart, `short` on a column, `full` in the tip and for a screen reader. */
export function valueWords(unit = '', max = 0) {
  if (unit === 'บาท') {
    const scale = chartUnit(max);
    return {
      label: 'หน่วย: ' + scale.label,
      short: (v) => minus(v) + scale.text(Math.abs(v)).replace('น้อยกว่า ', '<'),
      full: (v) => money.format(v) + ' บาท',
    };
  }
  if (unit === '%') return { label: '', short: (v) => decimal(v) + '%', full: (v) => decimal(v) + '%' };
  return { label: unit ? 'หน่วย: ' + unit : '', short: (v) => count(v), full: (v) => count(v) + (unit ? ' ' + unit : '') };
}

// A link, a button or a plain mark: one tab stop each, Enter and Space act like a click.
function mark(row, cls, text) {
  const link = row.href && !row.open, el = node(link ? 'a' : 'div', cls);
  if (link) el.href = row.href;
  else if (row.open) {
    el.setAttribute('role', 'button');
    el.addEventListener('click', row.open);
    el.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      row.open(ev);
    });
  } else el.setAttribute('role', 'img');
  exactRow(el, text + (row.open || link ? ' · ' + (row.hint || 'กดเพื่อดูรายการ') : ''));
  el.dataset.exact = text;
  if (row.key != null) el.dataset.k = row.key;
  return el;
}

const same = (a, b) => a === b || (a.other || b.other ? Boolean(a.other && b.other) && a.value === b.value && a.count === b.count
  : a.key != null && a.key === b.key);

/**
 * Vertical columns. rows: { label, value, colour?, tone?, note?, detail?, exact?, href?, open?, hint?, key?, other?, parts? }
 * (note stands under the name, detail is said only in the tip).
 * parts ([{ value, cls }]) stack inside one column. options: ranked (sort and fold), limit, narrow, merge,
 * unit, short(v), full(v), unitLabel, label (name of the chart for a screen reader), hi (false: no leader; true: the
 * first column leads also without a ranking), compact (a low plot), narrowRows (the rows of a narrow screen when the
 * page folds its own list: matched to `rows` by key),
 * of (what a list that is already a top list was taken from, such as "ผู้ขาย 120 ราย": written under the columns).
 */
export function columnChart(rows, options = {}) {
  const { ranked = false, limit = RANK_LIMIT, narrow = RANK_LIMIT_NARROW, merge = true, unit = '', label = '' } = options;
  const live = rows.filter((row) => numeric(row.value)), own = options.narrowRows?.filter((row) => numeric(row.value));
  const wrap = node('div', 'vchart');
  if (!live.length) {
    wrap.append(node('p', 'chart-state', 'ยังไม่มีข้อมูลสำหรับกราฟนี้'));
    return wrap;
  }
  const wide = ranked ? foldRanked(live, limit, { merge }) : { shown: live, other: null, cut: 0 };
  const small = own ? { shown: own, other: null, cut: 0 } : ranked ? foldRanked(live, narrow, { merge }) : wide;
  const wideRows = [...wide.shown, ...(wide.other ? [wide.other] : [])];
  const smallRows = [...small.shown, ...(small.other ? [small.other] : [])];
  const words = valueWords(unit, Math.max(...wideRows.map((r) => Math.abs(r.value)), 0));
  const short = options.short || words.short, full = options.full || words.full;
  const unitLabel = options.unitLabel ?? words.label;
  if (unitLabel) wrap.append(node('div', 'exec-unit', unitLabel));
  const inks = coloursFor(live.map((r) => String(r.key ?? r.label)), chartTheme());
  const inkOf = new Map(live.map((r, i) => [r.key ?? r.label, reportInk(i, inks[i])]));
  const wideHeights = columnHeights(wideRows.map((r) => r.value)), smallHeights = columnHeights(smallRows.map((r) => r.value));
  const leader = (ranked ? options.hi !== false : options.hi === true) && wide.shown.length > 1 && !wide.shown[0].other
    && wide.shown[0].value > 0 && wide.shown[0].value > wide.shown[1].value ? wide.shown[0] : null;
  const sumPositive = live.every(r=>r.value>=0) ? live.reduce((sum,r)=>sum+r.value,0) : 0;
  const list = node('div', 'vcols' + (options.compact ? ' compact' : ''));
  list.setAttribute('role', 'group');
  if (label) list.setAttribute('aria-label', label);
  const signed = wideRows.some((r) => r.value < 0);
  if (signed) list.classList.add('vcols-signed');
  // without a ranking nothing is cut: more than six columns stand in two rows on a narrow screen
  list.style.setProperty('--nw', wideRows.length);
  list.style.setProperty('--nn', !ranked && smallRows.length > 6 ? Math.ceil(smallRows.length / 2) : smallRows.length);
  list.style.setProperty('--zw', wideHeights[0].zero.toFixed(2));
  list.style.setProperty('--zn', smallHeights[0].zero.toFixed(2));
  const annual = !ranked && live.every(r => /^(19|20|25|26)\d{2}$/.test(String(r.label))) &&
    new Set(live.map(r => Number(r.label))).size === live.length;
  const years = annual ? new Map(live.map(r => [Number(r.label), r.value])) : null;
  const latest = annual ? Math.max(...years.keys()) : null;
  const peak = Math.max(...live.map(r => r.value));
  const column = (row, wideAt, smallAt, at) => {
    const v = row.value, other = Boolean(row.other);
    const said = row.exact || [row.label + (other && row.count ? ` (${count(row.count)} รายการ)` : ''), full(v), options.share && sumPositive ? decimal(v*100/sumPositive)+'%' : '', Number.isFinite(row.count) && !row.other ? count(row.count)+' รายการ' : '', row.note, row.detail].filter(Boolean).join(' · ');
    const col = mark(row, 'vcol' + (row === leader || (leader && same(row, leader)) ? ' hi' : '') + (v < 0 ? ' neg' : '') + (other ? ' vcol-other' : '') + (row.tone ? ' ' + row.tone : ''), said);
    if (v === peak && !other) col.classList.add('chart-peak');
    if (annual && Number(row.label) === latest) col.classList.add('vcol-latest-year');
    const previous = years?.get(Number(row.label) - 1);
    col.dataset.tip = [said, !options.share && sumPositive && unit !== '%' ?
      'สัดส่วน ' + decimal(v * 100 / sumPositive) + '%' : '', numeric(previous) ?
      'ปีก่อน ' + full(previous) + ' (' + (v >= previous ? '+' : '') + full(v - previous) + ')' : ''].filter(Boolean).join(' · ');
    if (wideAt < 0) col.classList.add('vcol-narrow-only');
    else if (smallAt < 0) col.classList.add('vcol-wide-only');
    const colour = other ? '' : row.colour || TONES[row.tone] || (v < 0 ? TONES.neg : inkOf.get(row.key ?? row.label));
    if (colour) col.style.setProperty('--series', colour);
    col.style.setProperty('--i', Math.min(at, 11));
    const w = wideHeights[wideAt] || smallHeights[smallAt], n = smallHeights[smallAt] || wideHeights[wideAt];
    for (const [key, value] of [['--bw', w.bottom], ['--hw', w.size], ['--bn', n.bottom], ['--hn', n.size]]) col.style.setProperty(key, value.toFixed(2));
    const plot = node('span', 'vcol-plot');
    plot.setAttribute('aria-hidden', 'true');
    plot.append(node('b', 'vcol-val', row.text ?? short(v)));
    const origin = !other && options.previousHeights?.get(row.key);
    if (origin) {
      col.classList.add('vcol-rescale');
      col.style.setProperty('--from-height', origin.height + 'px');
      col.style.setProperty('--from-bottom', origin.bottom + 'px');
    }
    if (v || origin?.height) {
      const bar = node('i', 'vcol-bar');
      if (!v) bar.classList.add('vcol-to-zero');
      for (const part of row.parts || []) {
        if (!(part.value > 0)) continue;
        const piece = node('span', part.cls);
        piece.style.flexGrow = part.value;
        bar.append(piece);
      }
      if (bar.childElementCount) bar.classList.add('vcol-stack');
      plot.append(bar);
    }
    col.append(plot, node('span', 'vcol-name', row.label));
    if (row.note) col.append(node('small', 'vcol-note', row.note));
    return col;
  };
  // one element per column; a column that exists at one width only is hidden at the other. A remainder is the same
  // column at both widths only when it holds the same rows.
  const placed = wideRows.map((row, i) => ({ row, w: i, n: smallRows.findIndex((r) => same(r, row)), at: i }));
  smallRows.forEach((row, j) => {
    if (placed.some((p) => p.n === j)) return;
    const before = placed.filter((p) => p.n >= 0 && p.n < j && p.w >= 0).map((p) => p.w);
    placed.push({ row, w: -1, n: j, at: (before.length ? Math.max(...before) : -1) + 0.5 + j / 1000 });
  });
  placed.sort((a, b) => a.at - b.at).forEach((p) => list.append(column(p.row, p.w, p.n, p.w >= 0 ? p.w : p.n)));
  // Axis ticks and the average use the scale of the bars actually drawn at this width.
  function axis(data, mode) {
    const values = data.map(r => r.value), low = Math.min(0, ...values), high = Math.max(0, ...values);
    const axis = node('div', 'chart-axis axis-' + mode);
    axis.style.display = 'none';
    axis.setAttribute('aria-hidden', 'true');
    for (const fraction of high === low ? [0] : [0, 0.5, 1]) {
      const tick = node('span', 'chart-tick', short(low + fraction * (high - low)));
      tick.style.bottom = fraction * 100 + '%';
      axis.append(tick);
    }
    if (values.length > 1 && high > low) {
      const avg = values.reduce((a,b) => a+b, 0) / values.length;
      const rule = node('span', 'chart-average', 'เฉลี่ย');
      rule.title = 'เฉลี่ย ' + full(avg);
      rule.style.bottom = (avg - low) / (high - low) * 100 + '%';
      axis.append(rule);
    }
    return axis;
  }
  list.style.setProperty('--small-bars', smallRows.length);
  const scroll = node('div', 'chart-track-scroll'), frame = node('div', 'chart-frame');
  frame.append(axis(wideRows, 'wide'), axis(smallRows, 'small'), list);
  scroll.append(frame);
  wrap.append(scroll);
  if (live.length === 1) {
    const note = node('small', 'chart-single', 'มีข้อมูล 1 รายการ');
    note.style.display = 'none';
    wrap.append(note);
  }
  if (!merge) {
    // the count differs on a narrow screen, so each width has its own sentence
    const from = options.of || count(live.length) + ' รายการ';
    const said = (fold) => (fold.cut || options.of ? `แสดง ${count(fold.shown.length)} อันดับแรกจาก${from}` : '');
    const a = said(wide), b = said(small);
    if (a) wrap.append(node('p', 'chart-note' + (a === b ? '' : ' vcol-wide-only'), a));
    if (b && a !== b) wrap.append(node('p', 'chart-note vcol-narrow-only', b));
  }
  // Purchase reports sometimes plot a placeholder at zero for a missing
  // exchange rate or missing amount. Never compare that as real money.
  const missing = unit === 'บาท' && live.some(r => r.value === 0 &&
    (r.text === 'ไม่มีอัตรา' || r.exact?.startsWith(r.label + ' · ไม่มียอด · ')));
  if (unit && !missing && wideRows.length > 1 && smallRows.length > 1) {
    compareColumns(wrap, list, placed.map(p => p.row), unit);
  }
  return barTips(wrap);
}

/**
 * A ring: each group's share of the whole, the total in the middle and one key row per group beside it (below it on a
 * narrow card). rows: { label, value, colour?, href?, open?, hint?, exact?, key? }. More than six groups do not fit a
 * ring: they are drawn as ranked columns. options: unit, full(v), short(v), total (text in the middle), totalLabel, label.
 */
export function ringChart(rows, options = {}) {
  const { unit = '', label = '' } = options;
  const live = rows.filter((row) => numeric(row.value) && row.value > 0);
  if (live.length > RING_GROUPS) {
    // the words of a legend row are too long to stand on a column: the columns use their own short form
    const { short: legendWords, total: middle, totalLabel, ...rest } = options;
    return columnChart(live, { ...rest, ranked: true });
  }
  const wrap = node('div', 'vchart');
  if (!live.length) {
    wrap.append(node('p', 'chart-state', 'ยังไม่มีข้อมูลสำหรับกราฟนี้'));
    return wrap;
  }
  const values = live.map((r) => r.value), total = values.reduce((a, b) => a + b, 0);
  const words = valueWords(unit, total), full = options.full || words.full;
  const short = options.short || (unit === 'บาท' ? (v) => words.short(v) : full);
  const percent = shares(values), arcs = ringArcs(values, 0);
  const inks = coloursFor(live.map((r) => String(r.key ?? r.label)), chartTheme());
  const ring = document.createElementNS(NS, 'svg');
  ring.setAttribute('viewBox', '0 0 120 120');
  ring.setAttribute('aria-hidden', 'true');
  const paints = document.createElementNS(NS,'defs');
  ring.append(paints);
  const key = node('ul', 'vdonut-key');
  if (label) key.setAttribute('aria-label', label);
  const middle = node('div', 'vdonut-total');
  const totalText = options.total ?? (unit === 'บาท' ? words.short(total) : count(total));
  const totalUnit = options.totalLabel ?? (unit === 'บาท' ? words.label.replace('หน่วย: ', '') : unit || 'รวม');
  const centerValue = node('b', '', totalText), centerLabel = node('small', '', totalUnit);
  middle.append(centerValue, centerLabel);
  const paper = middle.cloneNode(true);
  paper.className = 'vdonut-total vdonut-paper';
  const detail = node('div', 'vdonut-detail');
  detail.setAttribute('aria-hidden', 'true');
  const pairs = [];
  let current = null;
  function highlight(index) {
    if (current === index) return;
    current = index;
    pairs.forEach(({ slice, item, surface }, i) => {
      for (const el of [slice, item, surface]) el.classList.toggle('on', i === index);
    });
    const pair = pairs[index];
    centerValue.textContent = pair ? (unit === 'บาท' ? words.short(pair.value) : count(pair.value)) : totalText;
    centerLabel.textContent = pair ? (unit === 'บาท' ? words.label.replace('หน่วย: ', '') : unit) + ' · ' + pair.share : totalUnit;
    detail.textContent = pair ? pair.said : '';
    middle.classList.toggle('is-preview', !!pair);
  }
  live.forEach((row, i) => {
    const colour = row.colour || reportInk(i, inks[i]), share = decimal(percent[i]) + '%';
    const said = row.exact || [row.label, full(row.value), share, Number.isFinite(row.count) ? count(row.count)+' รายการ' : ''].filter(Boolean).join(' · ');
    const gap = live.length > 1 ? Math.min(1.8, arcs[i].size * 0.08) : 0;
    const slice = document.createElementNS(NS, 'circle');
    for (const [name, value] of Object.entries({ cx: 60, cy: 60, r: 46, pathLength: 100, fill: 'none', stroke: colour, 'stroke-width': 17,
      'stroke-dasharray': (arcs[i].size - gap) + ' ' + (100 - arcs[i].size + gap), transform: 'rotate(' + (-90 + arcs[i].start * 3.6) + ' 60 60)' }))
      slice.setAttribute(name, value);
    if (live.length > 1 && arcs[i].size - gap > 6) {
      // A round cap extends half a stroke at each end. Compensate in pathLength units.
      const cap = 100 * 17 / (2 * Math.PI * 46), length = arcs[i].size - gap - cap;
      slice.setAttribute('stroke-linecap', 'round');
      slice.setAttribute('stroke-dasharray', length + ' ' + (100 - length));
      slice.setAttribute('transform', 'rotate(' + (-90 + (arcs[i].start + cap / 2) * 3.6) + ' 60 60)');
    }
    const gradient = document.createElementNS(NS,'linearGradient');
    gradient.id='erp-ring-paint-'+(++paintId);
    gradient.setAttribute('x2','0%');
    gradient.setAttribute('y2','100%');
    for(const [offset,ink] of [['0%', 'color-mix(in srgb,'+colour+' var(--viz-ring-weight,75%),white)'],['100%',colour]]) {
      const stop=document.createElementNS(NS,'stop');
      stop.setAttribute('offset',offset);
      stop.setAttribute('stop-color',ink);
      gradient.append(stop);
    }
    paints.append(gradient);
    slice.style.setProperty('--ring-paint','url(#'+gradient.id+')');
    slice.dataset.exact = said;
    slice.style.setProperty('--arc-length', String(arcs[i].size-gap));
    const item = mark(row, 'vdonut-row', said), swatch = node('i');
    swatch.style.background = colour;
    swatch.setAttribute('aria-hidden', 'true');
    item.append(swatch, node('span', 'vdonut-name', row.label), node('b', null, short(row.value)), node('small', null, share));
    // The hit arc stays fixed as its painted face lifts. Moving the hit target
    // itself makes a pointer near the inner edge flicker between two slices.
    const surface = document.createElementNS(NS, 'g');
    surface.setAttribute('class', 'ring-surface');
    surface.setAttribute('pointer-events', 'none');
    const angle = (arcs[i].start + arcs[i].size / 2) * Math.PI / 50;
    surface.style.setProperty('--lift-x', (live.length === 1 ? 0 : Math.sin(angle) * 4) + 'px');
    surface.style.setProperty('--lift-y', (live.length === 1 ? -3 : -Math.cos(angle) * 4 - 1) + 'px');
    const paint = slice.cloneNode(false);
    paint.removeAttribute('data-exact');
    surface.append(paint);
    slice.setAttribute('class', 'ring-hit');
    // Let the enclosing preview recognise the click, but keep actual keyboard
    // focus on the accessible legend, never inside the aria-hidden drawing.
    slice.setAttribute('role', 'button');
    pairs.push({ slice, item, surface, value: row.value, share, said });
    for (const el of [slice, item]) {
      el.addEventListener('pointerenter', e => {
        if (e.pointerType !== 'touch') highlight(i);
      });
      el.addEventListener('pointerleave', e => {
        if (e.pointerType !== 'touch' && current === i) highlight(null);
      });
    }
    item.addEventListener('focus', () => highlight(i));
    item.addEventListener('blur', () => { if (current === i) highlight(null); });
    item.addEventListener('click', () => {
      item.focus({ preventScroll: true });
      highlight(i);
    }, true);
    if (row.open || row.href) slice.style.cursor = 'pointer';
    slice.addEventListener('click', () => item.click());
    ring.append(surface, slice);
    const li = node('li');
    li.append(item);
    key.append(li);
  });

  const face = node('div', 'vdonut-ring');
  face.append(reliefRing(ring), middle, paper);
  const body = node('div', 'vdonut');
  body.append(face, key);
  wrap.append(body, detail);
  wrap.classList.add('chart-tips');
  wrap.addEventListener('keydown', e => {
    if (e.key === 'Escape') highlight(null);
  });
  return wrap;
}
