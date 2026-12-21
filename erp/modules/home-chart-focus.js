// A home chart can fill the screen without leaving the page: the card itself moves to the browser's top
// layer, so its drill-down bars, links and "compare 2 bars" keep working. On a chart with a time axis the
// expanded view adds a period comparison. It reads only what the card already shows: no new query.
import { comparison } from '../chart-compare.js';

const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** One step of a time axis: a short Thai month with an optional year, or a four-digit year. */
export function parseStep(label) {
  const text = String(label ?? '').trim();
  if (/^(19|20|25|26)\d{2}$/.test(text)) return { kind: 'year', y: Number(text) };
  const at = MONTHS.findIndex(name => text === name || text.startsWith(name + ' '));
  if (at < 0) return null;
  const rest = text.slice(MONTHS[at].length).trim();
  if (rest && !/^\d{2}(\d{2})?$/.test(rest)) return null;
  return { kind: 'month', m: at, y: rest ? Number(rest) : null };
}

/** 'month' or 'year' when the labels are one unbroken run of months or years, else null. */
export function timeAxis(labels) {
  const steps = labels.map(parseStep);
  if (steps.length < 2 || steps.some(step => !step || step.kind !== steps[0].kind)) return null;
  for (let i = 1; i < steps.length; i++) {
    const a = steps[i - 1], b = steps[i];
    if (a.kind === 'year' ? b.y !== a.y + 1 : b.m !== (a.m + 1) % 12) return null;
    if (a.kind === 'month' && a.y != null && b.y != null && b.y !== a.y + (b.m === 0 ? 1 : 0)) return null;
  }
  return steps[0].kind;
}

/** The figure in the first part after a bar's label; a later part (a count of papers) is never the amount.
 * Millions were rounded for display: rough. */
export function readAmount(parts) {
  for (const part of parts.slice(0, 1)) {
    const found = /^([-\u2212]?)\s*(\d[\d,]*(?:\.\d+)?)\s*(.*)$/.exec(String(part).trim());
    if (!found) continue;
    const number = Number(found[2].replace(/,/g, '')) * (found[1] ? -1 : 1);
    const unit = found[3].trim();
    if (unit === 'ล้านบาท') return { value: number * 1e6, unit: 'บาท', rough: true };
    return { value: number, unit, rough: false };
  }
  return { value: null, unit: '', rough: false };
}

/** One bar of a time chart, from its exact text "label · amount · …". A bar marked incomplete (some papers of
 * that step have no price yet) shows only the part that is known: for a period comparison it is a gap with a
 * reason, even though its text holds a figure. The bar and its text are not changed. */
export function readPoint(exact, incomplete = false) {
  const [label, ...rest] = String(exact ?? '').split(' · ');
  const amount = readAmount(rest), said = String(rest[0] ?? '').trim();
  if (incomplete) return { label, value: null, unit: amount.unit, rough: false, why: 'บางใบยังไม่ระบุยอด' };
  return { label, ...amount, why: amount.value == null && said.length <= 24 ? said : '' };
}

/** Index ranges [from, to] of the compared span and its base, or null when the chart does not reach back that far. */
export function periodSpans(count, end, length, mode) {
  const from = end - length + 1;
  const back = mode === 'year' ? 12 : length;
  if (!(length > 0) || end >= count || from - back < 0) return null;
  return { base: [from - back, end - back], now: [from, end] };
}

/** Totals of both spans and their difference. A step without a figure (not stated, or a month still to come)
 * is not zero: its span is incomplete, and then no total of that span, difference or percent is stated.
 * A real 0 is a figure and compares as usual. `gaps` lists the steps without a figure. */
export function periodCompare(points, spans, unit) {
  const baht = unit === 'บาท';
  const total = ([from, to]) => {
    let sum = 0, rough = false;
    const gaps = [];
    for (let i = from; i <= to; i++) {
      const point = points[i];
      if (point.value == null) { gaps.push(i); continue; }
      sum += baht ? Math.round(point.value * 100) : point.value;
      rough ||= Boolean(point.rough);
    }
    return { from, to, sum: baht ? sum / 100 : sum, missing: gaps.length, gaps, rough };
  };
  const base = total(spans.base), now = total(spans.now);
  const said = comparison(base.sum, now.sum, unit);
  const missing = base.missing + now.missing, rough = base.rough || now.rough;
  if (missing) {
    return {
      base, now, complete: false, missing, rough, direction: null, difference: null, relative: null, sign: null,
      amounts: [base.missing ? null : said.amounts[0], now.missing ? null : said.amounts[1]],
    };
  }
  return {
    base, now, complete: true, missing, rough, amounts: said.amounts, direction: said.direction,
    difference: said.difference, relative: said.relative.replace('ฐานแรก', 'ช่วงฐาน'),
    sign: Math.sign(now.sum - base.sum),
  };
}

/** The chart cards in a node that take an expand button. A loading skeleton (.ht-skel-card) is not a chart yet:
 * it is hidden from assistive technology and is replaced by the real card, which is then found here. */
export function chartCards(node) {
  const cards = node.matches(CARDS) ? [node] : [...node.querySelectorAll(CARDS)];
  return cards.filter(card => !card.matches(SKELETON));
}

const NS = 'http://www.w3.org/2000/svg';
const INNER = 'a[href],button,input,textarea,select,summary,label,[role="button"],[role="tab"],[tabindex],details,erp-chart-graphic';
const CARDS = '.ov-chart,.ht-block';
const SKELETON = '.ht-skel-card';
const LENGTHS = { month: [1, 3, 6, 12], year: [1, 2, 3, 5] };
const NOUN = { month: 'เดือน', year: 'ปี' };

function part(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

function glyph(paths) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', paths);
  svg.append(path);
  return svg;
}
const GROW = 'M12 3h5v5M17 3l-6 6M8 17H3v-5M3 17l6-6';
const SHRINK = 'M16 9h-5V4M11 9l6-6M4 11h5v5M9 11l-6 6';

function choice(label, options, value) {
  const select = part('select');
  for (const [key, text] of options) {
    const option = part('option', '', text);
    option.value = key;
    select.append(option);
  }
  select.value = String(value);
  const wrap = part('label', 'chart-focus-field');
  wrap.append(part('span', '', label), select);
  return [wrap, select];
}

/** The first drawing in the card whose bars run along a time axis. */
function timeChart(card) {
  for (const list of card.querySelectorAll('.ht-months,.vcols')) {
    const bars = [...list.children].filter(bar => bar.dataset.exact &&
      (list.matches('.ht-months') || (bar.matches('.vcol') && bar.getClientRects().length)));
    const points = bars.map(bar => ({ bar, ...readPoint(bar.dataset.exact, bar.dataset.incomplete === 'true') }));
    const axis = timeAxis(points.map(point => point.label));
    const unit = points.find(point => point.value != null)?.unit;
    if (!axis || unit == null || unit === '%') continue;
    if (points.some(point => point.value != null && point.unit !== unit)) continue;
    return { list, points, axis, unit, host: list.closest('.vchart,.ht-month-chart') || list };
  }
  return null;
}

function periodTools(chart) {
  const { points, axis, unit } = chart;
  const noun = NOUN[axis];
  const tools = part('div', 'chart-focus-period');
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', 'เทียบช่วงเวลา');
  let last = points.length - 1;
  while (last > 0 && points[last].value == null) last--;
  const lengths = LENGTHS[axis].filter(n => n * 2 <= points.length);
  if (!lengths.length) return null;
  const yearly = axis === 'month' && points.length > 12;
  const [lengthField, length] = choice('ช่วงยาว', lengths.map(n => [n, n + ' ' + noun]),
    lengths.includes(3) && last >= 5 ? 3 : lengths[0]);
  const [endField, end] = choice('สิ้นสุดที่', points.map((point, i) => [i, point.label]), last);
  const [modeField, mode] = choice('เทียบกับ', [['prev', 'ช่วงก่อนหน้า'],
    ...(yearly ? [['year', 'ช่วงเดียวกันของปีก่อน']] : []), ['off', 'ไม่เทียบ']], 'prev');
  const result = part('div', 'chart-focus-result');
  result.setAttribute('role', 'status');
  result.setAttribute('aria-atomic', 'true');
  const fields = part('div', 'chart-focus-fields');
  fields.append(lengthField, endField, modeField);
  tools.append(part('strong', 'chart-focus-period-title', 'เทียบช่วงเวลา'), fields, result);
  const range = ([from, to]) => from === to ? points[from].label : points[from].label + ' ถึง ' + points[to].label;
  function clear() {
    for (const { bar } of points) { delete bar.dataset.span; delete bar.dataset.spanTag; }
    chart.list.classList.remove('chart-focus-spans');
  }
  function line(cls, tag, name, amount) {
    const row = part('div', 'chart-focus-line ' + cls);
    row.append(part('span', 'chart-focus-tag', tag), part('span', 'chart-focus-range', name), part('strong', '', amount));
    return row;
  }
  function draw() {
    clear();
    result.replaceChildren();
    const off = mode.value === 'off';
    length.disabled = end.disabled = off;
    if (off) { result.textContent = 'ปิดการเทียบช่วงเวลาอยู่'; return; }
    const spans = periodSpans(points.length, Number(end.value), Number(length.value), mode.value);
    if (!spans) {
      result.textContent = 'กราฟนี้ย้อนหลังไม่ถึงช่วงฐานที่เลือก ลองลดความยาวช่วงหรือเลื่อนเดือนสิ้นสุด';
      return;
    }
    const data = periodCompare(points, spans, unit);
    chart.list.classList.add('chart-focus-spans');
    for (const [key, tag] of [['base', 'ฐาน'], ['now', 'เทียบ']]) {
      const [from, to] = spans[key];
      for (let i = from; i <= to; i++) points[i].bar.dataset.span = key;
      points[from].bar.dataset.spanTag = tag;
    }
    const delta = part('div', 'chart-focus-delta ' + (data.sign > 0 ? 'up' : data.sign < 0 ? 'down' : 'same'));
    const notes = [];
    if (data.complete) {
      delta.append(part('span', 'chart-focus-arrow', data.sign > 0 ? '▲' : data.sign < 0 ? '▼' : '='),
        part('strong', '', data.sign ? 'ช่วงเทียบ' + data.direction + 'ช่วงฐาน ' + data.difference : 'เท่ากับช่วงฐาน'),
        part('span', '', data.relative));
      if (data.rough) notes.push('ยอดระดับล้านอ่านจากตัวเลขที่ปัดแล้วบนกราฟ ผลต่างจึงเป็นค่าประมาณ');
    } else {
      // a figure that is missing is not zero: say which span lacks which step, and state no difference
      const lacks = [['ช่วงฐาน', data.base], ['ช่วงเทียบ', data.now]].filter(([, span]) => span.missing)
        .map(([name, span]) => name + 'ไม่มียอดของ ' + span.gaps.map(i =>
          points[i].label + (points[i].why ? ' (' + points[i].why + ')' : '')).join(', '));
      delta.append(part('strong', '', 'ข้อมูลไม่ครบ จึงยังไม่บอกผลต่างและเปอร์เซ็นต์'), part('span', '', lacks.join(' · ')));
      notes.push('ลองเลื่อน' + noun + 'สิ้นสุดหรือลดความยาวช่วงให้พ้น' + noun + 'ที่ไม่มียอด');
    }
    result.append(line('base', 'ฐาน', range(spans.base), data.amounts[0] ?? 'ข้อมูลไม่ครบ'),
      line('now', 'เทียบ', range(spans.now), data.amounts[1] ?? 'ข้อมูลไม่ครบ'), delta);
    if (notes.length) result.append(part('small', 'chart-focus-note', notes.join(' · ')));
  }
  for (const select of [length, end, mode]) select.addEventListener('change', draw);
  draw();
  return { node: tools, clear };
}

let sheet;
function loadStyle() {
  sheet ??= new URL('./home-chart-focus.css', import.meta.url).href;
  if (document.querySelector('link[href="' + sheet + '"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = sheet;
  document.head.append(link);
}

/** Give every chart card of the home page an expand button. Returns the cleanup for leaving the page. */
export function chartFocus(root) {
  loadStyle();
  const life = new AbortController();
  let open = null;

  function equip(node) {
    if (node.nodeType !== 1) return;
    const cards = chartCards(node);
    for (const card of cards) {
      if (card.querySelector(':scope > .chart-focus-toggle')) continue;
      const button = part('button', 'chart-focus-toggle');
      button.type = 'button';
      button.append(glyph(GROW), part('span', 'chart-focus-text', 'ขยาย'));
      card.classList.add('chart-focus-card');
      card.append(button);
      label(card, button, false);
      button.addEventListener('click', event => {
        event.stopPropagation();
        if (open?.card === card) close();
        else show(card, button);
      });
    }
  }
  function label(card, button, expanded) {
    const name = card.querySelector('.ov-chart-topic,h4')?.textContent.trim() || 'กราฟ';
    button.setAttribute('aria-label', (expanded ? 'คืนขนาดกราฟ · ' : 'ขยายกราฟเต็มจอ · ') + name);
    button.setAttribute('aria-expanded', String(expanded));
    button.title = expanded ? 'คืนขนาด (Esc)' : 'ขยายเต็มจอ';
    button.querySelector('path').setAttribute('d', expanded ? SHRINK : GROW);
    button.querySelector('.chart-focus-text').textContent = expanded ? 'คืนขนาด' : 'ขยาย';
    return name;
  }

  function period() {
    if (!open || open.tools?.node.isConnected) return;
    open.tools?.clear();
    open.tools = null;
    const chart = timeChart(open.card);
    const tools = chart && periodTools(chart);
    if (!tools) return;
    chart.host.after(tools.node);
    open.tools = tools;
  }

  function show(card, button) {
    if (open) close(false);
    const page = card.closest('.page'), parent = card.parentElement;
    const session = new AbortController();
    open = {
      card, button, session, page, parent, tools: null,
      top: page?.scrollTop ?? 0, left: page?.scrollLeft ?? 0, winY: window.scrollY,
      floor: parent.style.minHeight, attrs: ['role', 'aria-modal', 'aria-label'].map(name => [name, card.getAttribute(name)]),
    };
    // The card leaves the flow: hold its row open so the page keeps its length and its scroll position.
    parent.style.minHeight = parent.getBoundingClientRect().height + 'px';
    const name = label(card, button, true);
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', name + ' แบบเต็มจอ');
    card.classList.add('is-chart-focus');
    if (card.showPopover) {
      card.setAttribute('popover', 'manual');
      card.showPopover();
    } else card.classList.add('chart-focus-fixed');
    card.scrollTop = 0;
    period();
    button.focus({ preventScroll: true });

    const { signal } = session;
    card.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      const stops = [...card.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]')]
        .filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
      if (!stops.length) return;
      const first = stops[0], last = stops[stops.length - 1];
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }, { signal });
    // Focus that lands on the covered page comes back; a dialog opened from the chart keeps its own focus.
    document.addEventListener('focusin', event => {
      if (card.contains(event.target) || event.target.closest?.('.modal-backdrop,[popover]:not(.is-chart-focus)')) return;
      button.focus({ preventScroll: true });
    }, { signal });
    for (const type of ['hashchange', 'popstate', 'pagehide']) window.addEventListener(type, () => close(false), { signal });
    // A list opened from a bar is an ordinary page dialog: raise it above the expanded chart.
    const raised = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || !node.matches('.modal-backdrop') || !node.showPopover) continue;
        node.classList.add('chart-focus-raised');
        node.setAttribute('popover', 'manual');
        try { node.showPopover(); } catch { node.removeAttribute('popover'); node.classList.remove('chart-focus-raised'); }
      }
    });
    raised.observe(document.body, { childList: true });
    signal.addEventListener('abort', () => raised.disconnect(), { once: true });
  }

  function close(restore = true) {
    if (!open) return;
    const { card, button, session, page, parent, tools, top, left, winY, floor, attrs } = open;
    open = null;
    session.abort();
    tools?.clear();
    tools?.node.remove();
    card.classList.remove('is-chart-focus', 'chart-focus-fixed');
    if (card.hasAttribute('popover')) {
      try { if (card.matches(':popover-open')) card.hidePopover(); } catch { /* already gone with the page */ }
      card.removeAttribute('popover');
    }
    for (const [name, value] of attrs) {
      if (value == null) card.removeAttribute(name);
      else card.setAttribute(name, value);
    }
    label(card, button, false);
    parent.style.minHeight = floor;
    if (!restore) return;
    if (page?.isConnected) { page.scrollTop = top; page.scrollLeft = left; }
    if (window.scrollY !== winY) window.scrollTo(window.scrollX, winY);
    if (button.isConnected) button.focus({ preventScroll: true });
  }

  // Inside the expanded card a click on plain space must not open the small summary dialog behind it.
  root.addEventListener('click', event => {
    if (!open || !open.card.contains(event.target)) return;
    const inner = event.target.closest(INNER);
    if (!inner || inner === open.card || !open.card.contains(inner)) event.stopPropagation();
  }, { capture: true, signal: life.signal });

  equip(root);
  const watch = new MutationObserver(records => {
    for (const record of records) record.addedNodes.forEach(equip);
    if (!open) return;
    if (!open.card.isConnected) close(false);
    else period();
  });
  watch.observe(root, { childList: true, subtree: true });

  return () => {
    close(false);
    life.abort();
    watch.disconnect();
  };
}
