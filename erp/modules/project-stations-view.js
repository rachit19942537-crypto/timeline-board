// Station strips: draws what erp/project-stations.js worked out. Read-only: nothing here changes a status.
import { h, icon, fmt } from '../core.js';
import { STATIONS } from '../project-stations.js';

function ensureStyles() {
  if (document.getElementById('erp-stations-css')) return;
  document.head.appendChild(h('link', { id: 'erp-stations-css', rel: 'stylesheet', href: 'erp/modules/project-stations.css' }));
}

const STATE_WORD = { done: 'ผ่านแล้ว', current: 'ตอนนี้อยู่ที่นี่', next: 'ยังไม่ถึง', skipped: 'ข้าม (ไม่มีรายการของขั้นนี้)' };
// what makes each station count as passed, in the words of the screens
export const STATION_RULE = {
  quote: 'ผ่านเมื่อใบเสนอราคาที่ผูกกับโครงการถูกส่งให้ลูกค้าแล้ว',
  won: 'ผ่านเมื่อใบเสนอราคามีสถานะ “ได้รับงาน” หรือโครงการมีสถานะ “กำลังดำเนินการ”',
  order: 'ผ่านเมื่อมีใบสั่งซื้อของโครงการที่ออกเอกสารแล้วอย่างน้อย 1 ใบ',
  receive: 'ผ่านเมื่อใบสั่งซื้อที่ออกแล้วทุกใบมีสถานะ “รับของครบแล้ว”',
  deliver: 'ผ่านเมื่องวดงานทุกงวดถูกบันทึกว่าส่งมอบแล้ว',
  invoice: 'ผ่านเมื่อออกใบแจ้งหนี้แล้ว และงวดงานทุกงวดถูกวางบิล',
  paid: 'ผ่านเมื่อใบแจ้งหนี้ที่ออกแล้วทุกใบชำระครบ',
  closed: 'ผ่านเมื่อเปลี่ยนสถานะโครงการเป็น “เสร็จสิ้น”',
};

// the same for a purchase order (poStations)
export const PO_STATION_RULE = {
  draft: 'ทุกใบสั่งซื้อเริ่มจากฉบับร่าง',
  issued: 'ผ่านเมื่อกด “ออกใบสั่งซื้อ”',
  sent: 'ผ่านเมื่อกด “ส่งผู้ขายแล้ว”',
  shipping: 'ผ่านเมื่อรายการขนส่งนำเข้าของใบนี้เข้าศุลกากรหรือถึงปลายทางแล้ว',
  customs: 'ผ่านเมื่อรายการขนส่งนำเข้าของใบนี้ถึงปลายทางแล้ว',
  received: 'ผ่านเมื่อบันทึกรับของครบ',
};

// The colour of each station (tokens in project-stations.css). A job goes once round the colour wheel; a purchase
// order follows the colours its status badges already use (draft grey, issued blue, sent amber, received green).
const STATION_TONE = {
  quote: 'violet', won: 'pink', order: 'orange', receive: 'gold', deliver: 'green', invoice: 'teal', paid: 'sky', closed: 'blue',
  draft: 'slate', issued: 'blue', sent: 'orange', shipping: 'sky', customs: 'gold', received: 'green',
};
const tone = (station) => (station ? `var(--s-${STATION_TONE[station.key] || 'teal'})` : '');
// the inline custom properties of station i: its own colour and those of its neighbours (for the gradient of the line)
const toneStyle = (list, i) => `--i:${i};--c:${tone(list[i])};--p:${tone(list[i - 1] || list[i])};--nx:${tone(list[i + 1] || list[i])}`;

function docLine(doc, href) {
  const link = href?.(doc);
  const name = [doc.no, doc.title].filter(Boolean).join(' · ');
  const amount = doc.amount == null || doc.amount === '' ? '' : `${fmt.money(doc.amount)} ${doc.currency === 'THB' || !doc.currency ? 'บาท' : doc.currency}`;
  return h('li', null,
    typeof link === 'string' ? h('a', { class: 'pst-doc-no', href: link }, name) : typeof link === 'function' ? h('button', { type: 'button', class: 'pst-doc-no link', onclick: link }, name) : h('span', { class: 'pst-doc-no' }, name),
    h('span', { class: 'pst-doc-meta' }, [doc.date ? fmt.date(doc.date) : '', amount, doc.status].filter(Boolean).join(' · ')));
}

/**
 * The full strip. result: projectStations() or poStations(). opts: { title, href(doc) → '#/…' | function | null, rules }.
 * Each station is a button; it opens a small box with the documents of that station.
 */
export function stationStrip(result, { title = 'สถานะงาน', href, rules = STATION_RULE, compactHead = false } = {}) {
  ensureStyles();
  const total = result.total;
  // a job that is on hold or cancelled is not "here now": it stopped here
  const hereWord = result.hold ? 'หยุดที่นี่' : STATE_WORD.current;
  const word = (state) => (state === 'current' ? hereWord : STATE_WORD[state]);
  const reachedTo = result.current < 0 ? (result.hold ? -1 : total - 1) : result.current;
  let open = null;
  const close = () => { if (!open) return; open.pop.hidden = true; open.btn.setAttribute('aria-expanded', 'false'); open = null; document.removeEventListener('click', away, true); };
  const away = (e) => { if (open && !open.li.contains(e.target)) close(); };

  const items = result.stations.map((s, i) => {
    const isCurrent = s.state === 'current';
    const pop = h('div', { class: 'pst-pop' + (i >= total / 2 ? ' end' : ''), id: `pst-pop-${s.key}-${Math.random().toString(36).slice(2, 7)}`, hidden: true },
      h('div', { class: 'pst-pop-head' }, h('b', null, `${s.n}. ${s.name}`), h('span', { class: 'pst-pop-state ' + s.state }, word(s.state))),
      s.docs.length ? h('ul', { class: 'pst-docs' }, s.docs.map((d) => docLine(d, href))) : h('p', { class: 'pst-pop-none' }, 'ยังไม่มีเอกสารของขั้นนี้'),
      rules?.[s.key] ? h('p', { class: 'pst-pop-rule' }, rules[s.key]) : null);
    const btn = h('button', { type: 'button', class: 'pst-btn', 'aria-expanded': 'false', 'aria-controls': pop.id,
      onclick: () => { const mine = open?.btn === btn; close(); if (mine) return; pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); open = { btn, pop, li }; setTimeout(() => document.addEventListener('click', away, true)); },
      onkeydown: (e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(); btn.focus(); } } },
      isCurrent ? h('span', { class: 'pst-here', 'aria-hidden': 'true' }, hereWord) : null,
      h('span', { class: 'pst-dot', 'aria-hidden': 'true' }, s.state === 'done' ? icon('check') : null),
      h('span', { class: 'pst-name' }, s.name),
      isCurrent && result.late ? h('span', { class: 'pst-late' }, `ช้า ${result.late.days} วัน`) : null,
      h('span', { class: 'sr-only' }, ` ขั้นที่ ${s.n} จาก ${total} · ${word(s.state)}${s.docs.length ? ` · เอกสาร ${s.docs.length} รายการ` : ''}`));
    const li = h('li', { class: `pst-st ${s.state}${s.started ? ' started' : ''}${i <= reachedTo && i > 0 ? ' reached' : ''}`, style: toneStyle(result.stations, i), 'aria-current': isCurrent ? 'step' : null }, btn, pop);
    li.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { close(); btn.focus(); } });
    return li;
  });

  const head = h('div', { class: 'pst-head' },
    compactHead ? h('b', { class: 'pst-title' }, title) : h('h3', { class: 'pst-title' }, title),
    h('span', { class: 'pst-where' }, result.label),
    result.hold ? h('span', { class: 'badge ' + (result.hold === 'cancelled' ? 'red' : 'amber') }, result.holdLabel) : null);
  const wait = result.waiting || result.late
    ? h('p', { class: 'pst-wait' }, h('span', { class: 'pst-wait-ico', 'aria-hidden': 'true' }, icon(result.hold ? 'alert' : 'clock')), h('span', null, result.waiting),
      result.late ? h('span', { class: 'pst-late' }, result.late.text) : null)
    : null;
  const line = h('ol', { class: 'pst-line', role: 'list', style: `--n:${total}` }, items);
  const box = h('section', { class: 'pst' + (result.hold ? ' hold' : ''), 'aria-label': `${title}: ${result.label}`, style: result.current >= 0 ? `--cur:${tone(result.stations[result.current])}` : null }, head, h('div', { class: 'pst-scroll' }, line), wait);
  // on a narrow screen the strip stands upright, so nothing needs to be scrolled into view
  return box;
}

/** Dots only, with the name of the current station: for a table row or a card. */
export function miniStrip(result) {
  ensureStyles();
  const reachedTo = result.current < 0 ? (result.hold ? -1 : result.total - 1) : result.current;
  return h('span', { class: 'pst-mini' + (result.hold ? ' hold' : ''), title: result.waiting || result.label },
    h('span', { class: 'pst-mini-dots', 'aria-hidden': 'true' }, result.stations.map((s, i) => h('i', { class: s.state + (i <= reachedTo && i > 0 ? ' reached' : ''), style: toneStyle(result.stations, i) }))),
    h('span', { class: 'pst-mini-text' },
      h('span', { class: 'sr-only' }, result.label),
      // no station to name when the line is finished or the document was cancelled: the status badge beside it says so
      result.current < 0 ? null : h('b', { 'aria-hidden': 'true' }, result.currentName),
      result.current < 0 && result.hold ? null : h('small', { 'aria-hidden': 'true' }, result.current < 0 ? `ครบ ${result.total} ขั้น` : `ขั้น ${result.current + 1}/${result.total}`),
      result.late ? h('span', { class: 'pst-late' }, `ช้า ${result.late.days} วัน`) : null));
}

/**
 * Jobs per station as the same line, used as a filter. counts: stationCounts(); selected: station key or '';
 * onPick(key) is called with '' when the same station is pressed again.
 */
export function stationCountLine(counts, { selected = '', onPick, total = 0 } = {}) {
  ensureStyles();
  const pick = (key) => onPick?.(selected === key ? '' : key);
  const chip = (key, label, tone = '') => h('button', { type: 'button', class: `pst-chip${tone ? ' ' + tone : ''}`, 'aria-pressed': String(selected === key), onclick: () => pick(key) }, label, h('b', null, String(key ? counts[key] || 0 : total)));
  return h('section', { class: 'pst pst-count', 'aria-label': 'จำนวนงานในแต่ละสถานี' },
    h('div', { class: 'pst-head' }, h('h3', { class: 'pst-title' }, 'งานอยู่ที่สถานีไหน'), h('span', { class: 'pst-where' }, 'แตะสถานีเพื่อดูเฉพาะงานที่อยู่ที่นั่น')),
    h('div', { class: 'pst-scroll' }, h('ol', { class: 'pst-line', role: 'list', style: `--n:${STATIONS.length}` }, STATIONS.map((s, i) => {
      const n = counts[s.key] || 0;
      return h('li', { class: `pst-st ${n ? 'has' : 'none'}${i > 0 ? ' reached' : ''}`, style: toneStyle(STATIONS, i) },
        h('button', { type: 'button', class: 'pst-btn', 'aria-pressed': String(selected === s.key), onclick: () => pick(s.key) },
          h('span', { class: 'pst-dot' }, String(n)), h('span', { class: 'pst-name' }, s.name), h('span', { class: 'sr-only' }, ` ${n} งาน`)));
    }))),
    h('div', { class: 'pst-chips' }, chip('', 'ทั้งหมด'), chip('finished', 'ปิดงานแล้ว', 'ok'), chip('on_hold', 'พักไว้', 'warn'), chip('cancelled', 'ยกเลิก', 'bad')));
}
