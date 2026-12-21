import { fmt, h } from './core.js';
import { FOLLOW_UPS } from './modules/home-follow.js';
import { menuPageKey } from './nav.js';

const SCHEDULE = {
  invoices: ['due_date', 7],
  orders: ['expected_date', 7],
  quotations: ['valid_until', 7],
  milestones: ['due_date', 14],
  shipments: ['eta', 7],
  guarantees: ['end_date', 90],
};
const GROUPS = [
  ['late', 'เลยกำหนด'],
  ['today', 'วันนี้'],
  ['soon', 'ใกล้ถึงกำหนด'],
];
const FETCH_MAX = 200; // Same cap as FOLLOW_UPS. A full batch may have more rows.
const PAGE_SIZE = 20;
const MAX_AGE = 5 * 60_000;
const bkkDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Bangkok' });
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const styleUrl = new URL('./alert-center.css', import.meta.url).href;
const daysAfter = (today, days) => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
const canRead = (def, visible) => def.need.every(route => visible(route));

function destination(def, raw, row, visible) {
  const preferred = def.key === 'shipments'
    ? 'purchase/shipments/' + encodeURIComponent(raw.id)
    : row.href?.replace(/^#\//, '');
  return [preferred, def.all].find(path => path && visible(menuPageKey(path)));
}

function collectRows(def, data, today, visible) {
  const [field, window] = SCHEDULE[def.key];
  const end = daysAfter(today, window);
  const seen = new Set();
  const rows = [];
  for (const raw of data) {
    const value = raw[field];
    if (raw.id == null || !value || seen.has(String(raw.id)) || (def.accept && !def.accept(raw))) continue;
    const hasTime = !dateOnly.test(value);
    const date = hasTime && !Number.isNaN(Date.parse(value)) ? bkkDate.format(new Date(value)) : value;
    if (!dateOnly.test(date) || date > end) continue;
    // FOLLOW_UPS formats calendar dates, so give it the Bangkok day even for a timed source.
    const row = def.row({ ...raw, [field]: date }, today, visible);
    seen.add(String(raw.id));
    rows.push({
      title: row.main, note: row.sub, path: destination(def, raw, row, visible),
      date, value, hasTime,
      group: date < today ? 'late' : date === today ? 'today' : 'soon',
    });
  }
  return rows;
}

async function readQueue(def, today, visible, signal) {
  try {
    let query = def.query(today);
    if (def.key === 'orders') query = query.lte('expected_date', daysAfter(today, SCHEDULE.orders[1]));
    const { data, error } = await query.abortSignal(AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
    if (error || !Array.isArray(data)) throw new Error('Queue unavailable');
    return { rows: collectRows(def, data, today, visible), cut: data.length >= FETCH_MAX };
  } catch {
    return { failed: true, rows: [] };
  }
}

/** Mount once per shell. Permission checks and the cache are scoped to this mount. */
export function mountAlerts({ button, signal, visible, navigate }) {
  if (signal.aborted) return;
  const doc = button.ownerDocument;
  const win = doc.defaultView;
  const defs = FOLLOW_UPS.filter(def => SCHEDULE[def.key]);
  const state = new Map();
  let pending = false;
  let loadedAt = 0;
  let loadedDay;
  let retryAt = 0;
  let retryTimer;

  if (!doc.querySelector('link[data-erp-alert-style]')) {
    doc.head.append(h('link', { rel: 'stylesheet', href: styleUrl, 'data-erp-alert-style': true }));
  }

  const badge = h('span', { class: 'erp-alert-badge', 'aria-hidden': 'true', hidden: true });
  const heading = h('h2', { id: 'erp-alert-title', tabindex: '-1' }, 'ศูนย์แจ้งเตือน');
  const report = h('p', { class: 'erp-alert-status', role: 'status' });
  const content = h('div', { class: 'erp-alert-content' });
  const closeButton = h('button', { type: 'button', class: 'btn small' }, 'ปิด');
  const retry = h('button', { type: 'button', class: 'btn small', hidden: true }, 'ลองใหม่');
  const panel = h('section', {
    id: 'erp-alert-panel', class: 'erp-alert-panel', role: 'dialog',
    'aria-labelledby': heading.id, hidden: true,
  }, h('header', null, heading, closeButton), report, retry, content);
  doc.body.append(panel);
  const attributes = ['aria-label', 'aria-expanded', 'aria-controls', 'aria-haspopup'];
  const original = attributes.map(name => [name, button.getAttribute(name)]);
  button.setAttribute('aria-controls', panel.id);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  button.append(badge);

  function position() {
    if (panel.hidden) return;
    const rect = button.getBoundingClientRect();
    const width = doc.documentElement.clientWidth;
    const top = Math.max(8, Math.round(rect.bottom + 8));
    panel.style.setProperty('--erp-alert-top', top + 'px');
    panel.style.setProperty('--erp-alert-right', Math.max(8, Math.round(width - rect.right)) + 'px');
  }

  function close(restore = false) {
    if (panel.hidden) return;
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (restore && button.isConnected) button.focus({ preventScroll: true });
  }

  function drawGroup(key, label, rows) {
    const list = h('ul');
    const items = h('section', { class: 'erp-alert-group', dataset: { group: key } },
      h('h3', null, label, ' ', h('span', null, fmt.num(rows.length))), list);
    const more = h('button', { type: 'button', class: 'btn small erp-alert-more' }, 'ดูเพิ่ม');
    let shown = 0;

    function addBatch(fromClick = false) {
      const batch = rows.slice(shown, shown + PAGE_SIZE).map(row => {
        const text = [h('strong', null, row.title || row.source),
          row.note && h('span', null, row.note), h('small', null, row.source)];
        const item = row.path && visible(menuPageKey(row.path))
          ? h('a', { href: '#/' + row.path, onclick: event => {
            if (!visible(menuPageKey(row.path))) {
              event.preventDefault();
              render();
              return;
            }
            if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            close();
            navigate(row.path);
          } }, text)
          : h('div', { class: 'erp-alert-unlinked', tabindex: '-1' }, text);
        const day = row.hasTime ? fmt.dateTime(row.value) + ' น.' : fmt.date(row.date) + ' · ไม่ระบุเวลา';
        return h('li', null, item, h('time', { datetime: row.value }, day));
      });
      list.append(...batch);
      shown += batch.length;
      if (fromClick) batch[0]?.firstElementChild.focus({ preventScroll: true });
      more.hidden = shown >= rows.length;
    }
    addBatch();
    more.addEventListener('click', () => addBatch(true));
    if (!more.hidden) items.append(more);
    return items;
  }

  function render() {
    const permitted = defs.filter(def => canRead(def, visible));
    const failed = permitted.filter(def => state.get(def.key)?.failed);
    const capped = permitted.filter(def => state.get(def.key)?.cut);
    const rows = permitted.flatMap(def => (state.get(def.key)?.rows || []).map(row => ({ ...row, source: def.name })));
    rows.sort((a, b) => a.date.localeCompare(b.date) || a.value.localeCompare(b.value));
    const incomplete = failed.length || capped.length;
    const count = fmt.num(rows.length);
    badge.hidden = !rows.length && !incomplete;
    badge.textContent = incomplete ? (rows.length ? count + '+' : '!') : count;
    const title = pending ? 'กำลังตรวจสอบงาน' : incomplete ? 'ข้อมูลบางส่วน' : 'รายการที่พบ';
    button.setAttribute('aria-label', 'แจ้งเตือน · ' + title + ' ' + count + ' รายการ');
    if (panel.hidden) return;

    const inContent = content.contains(doc.activeElement);
    if (inContent || (doc.activeElement === retry && (pending || !failed.length))) heading.focus({ preventScroll: true });
    const messages = [];
    if (pending) messages.push('กำลังตรวจสอบงาน…');
    if (!permitted.length) messages.push('ไม่มีแหล่งงานติดตามสำหรับสิทธิ์ของบัญชีนี้');
    if (failed.length) messages.push('โหลดไม่สำเร็จ: ' + failed.map(def => def.name).join('、'));
    if (capped.length) messages.push('อ่านได้สูงสุด ' + FETCH_MAX + ' รายการต่อแหล่ง: ' + capped.map(def => def.name).join('、'));
    if (!pending && permitted.length) {
      messages.unshift(incomplete ? 'พบแล้ว ' + count + ' รายการ · ข้อมูลอาจมีเพิ่มเติม' :
        rows.length ? 'พบ ' + count + ' รายการ' : 'ไม่มีงานเลยกำหนดหรือใกล้ถึงกำหนด');
    }
    report.textContent = messages.join(' · ');
    retry.hidden = !failed.length || pending;
    retry.disabled = pending || Date.now() < retryAt;
    content.replaceChildren(...GROUPS.map(([key, label]) => {
      const list = rows.filter(row => row.group === key);
      return list.length ? drawGroup(key, label, list) : null;
    }).filter(Boolean));
  }

  async function load(onlyFailed = false) {
    if (pending || signal.aborted || (onlyFailed && Date.now() < retryAt)) return;
    const today = fmt.today();
    if (today !== loadedDay) onlyFailed = false;
    const queues = defs.filter(def => canRead(def, visible) && (!onlyFailed || state.get(def.key)?.failed));
    loadedDay = today;
    if (!onlyFailed) {
      state.clear();
      loadedAt = Date.now();
    } else {
      retryAt = Date.now() + 3000;
      win.clearTimeout(retryTimer);
      retryTimer = win.setTimeout(() => { retry.disabled = pending; }, 3000);
    }
    pending = queues.length > 0;
    render();
    // Read at most three sources at once; check rights again just before each request.
    for (let start = 0; start < queues.length && !signal.aborted; start += 3) {
      await Promise.all(queues.slice(start, start + 3).map(async def => {
        if (!canRead(def, visible) || signal.aborted) return;
        const result = await readQueue(def, today, visible, signal);
        if (!signal.aborted && canRead(def, visible)) state.set(def.key, result);
      }));
    }
    pending = false;
    if (!signal.aborted) render();
  }

  closeButton.addEventListener('click', () => close(true), { signal });
  retry.addEventListener('click', () => load(true), { signal });
  button.addEventListener('click', () => {
    if (!panel.hidden) { close(true); return; }
    if (doc.querySelector('dialog[open], .modal-backdrop.show')) return;
    panel.hidden = false;
    panel.scrollTop = 0;
    button.setAttribute('aria-expanded', 'true');
    position();
    if (fmt.today() !== loadedDay || Date.now() - loadedAt >= MAX_AGE) load();
    else render();
    heading.focus({ preventScroll: true });
  }, { signal });

  const outside = event => {
    if (!panel.hidden && !button.contains(event.target) && !panel.contains(event.target)) close();
  };
  doc.addEventListener('pointerdown', outside, { capture: true, signal });
  doc.addEventListener('focusin', outside, { signal });
  doc.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || panel.hidden || (!panel.contains(event.target) && !button.contains(event.target))) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  }, { capture: true, signal });
  win.addEventListener('resize', position, { passive: true, signal });
  win.addEventListener('hashchange', () => close(), { signal });
  signal.addEventListener('abort', () => {
    win.clearTimeout(retryTimer);
    state.clear();
    panel.remove();
    badge.remove();
    for (const [name, value] of original) {
      if (value == null) button.removeAttribute(name);
      else button.setAttribute(name, value);
    }
  }, { once: true });
  load();
}
