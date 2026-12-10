import { cardPeek } from '../card-peek.js';
// Station strips: draws what erp/project-stations.js worked out. Read-only: nothing here changes a status.
import { h, icon, fmt, fxOn } from '../core.js';
import { MILESTONES_ON } from '../features.js';
import { STATIONS } from '../project-stations.js';

// The last status the user just set, so the strip and the badge can play one short move. Display only.
const FLOW_MOVE_MS = 1800;
const flowMoves = new Map();
const STOP_KEYS = new Set(['on_hold', 'cancelled', 'lost', 'not_joined']);

/** Remember a status change so the next draw can slide a dot and flip the chip. Does not write anything. */
export function rememberFlowMove(id, fromKey, toKey) {
  if (!id || !toKey || fromKey === toKey) return;
  flowMoves.set(id, { fromKey, toKey, at: Date.now() });
}

/** The fresh move for this project, or null once the short effect has had its time. */
export function flowMove(id) {
  const move = id ? flowMoves.get(id) : null;
  if (!move) return null;
  if (Date.now() - move.at > FLOW_MOVE_MS) { flowMoves.delete(id); return null; }
  return move;
}

function stationIndex(key) {
  return STATIONS.findIndex((s) => s.key === key);
}

// One traveling dot, from the first reached station to the current one (or across one status change).
function sparkLane(className, at, extra = '') {
  return h('div', { class: className + extra, 'aria-hidden': 'true', style: `--at:${at}` },
    h('span', { class: 'pst-spark-run' }, h('i')));
}

function ensureStyles() {
  if (document.getElementById('erp-stations-css')) return;
  document.head.appendChild(h('link', { id: 'erp-stations-css', rel: 'stylesheet', href: 'erp/modules/project-stations.css' }));
}

const STATE_WORD = { done: 'ผ่านแล้ว', current: 'ตอนนี้อยู่ที่นี่', next: 'ยังไม่ถึง', skipped: 'ข้าม (ไม่มีรายการของขั้นนี้)' };
// what makes each station count as passed, in the words of the screens
export const STATION_RULE = {
  quote: 'ผ่านเมื่อใบเสนอราคาที่ผูกกับโครงการถูกส่งให้ลูกค้าแล้ว หรือบันทึกผลการเสนองานของโครงการเป็น “ได้รับงาน”',
  won: 'ผ่านเมื่อใบเสนอราคาเป็น “ได้รับงาน” หรือเลือกขั้น “ได้รับงาน”',
  order: 'ผ่านเมื่อมีใบสั่งซื้อของโครงการที่ออกเอกสารแล้วอย่างน้อย 1 ใบ',
  receive: 'ผ่านเมื่อใบสั่งซื้อที่ออกแล้วทุกใบมีสถานะ “รับของครบแล้ว”',
  deliver: MILESTONES_ON
    ? 'ผ่านเมื่องวดงานทุกงวดถูกบันทึกว่าส่งมอบแล้ว'
    : 'ผ่านเมื่อกด “ส่งมอบแล้ว” และบันทึกวันส่งมอบ ถ้ายังไม่กด แต่ออกใบแจ้งหนี้แล้ว ขั้นนี้ถูกข้าม',
  invoice: MILESTONES_ON
    ? 'ผ่านเมื่อออกใบแจ้งหนี้แล้ว และงวดงานทุกงวดถูกวางบิล'
    : 'ผ่านเมื่อออกใบแจ้งหนี้แล้ว',
  paid: 'ผ่านเมื่อใบแจ้งหนี้ที่ออกแล้วทุกใบชำระครบ',
  closed: 'ผ่านเมื่อเลือกขั้น “ปิดงาน”',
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

// the same for a guarantee letter (guaranteeStations): the words of the status rules in erp/guarantee-rules.js
export const LG_STATION_RULE = {
  lg_wait: 'อยู่ที่นี่เมื่อยังไม่ได้บันทึกทั้งวันที่เริ่มค้ำและวันที่สิ้นสุดค้ำ (สถานะ “ยังไม่ออกหนังสือ”)',
  lg_active: 'อยู่ที่นี่เมื่อเหลือมากกว่า 90 วันก่อนวันที่สิ้นสุดค้ำ (สถานะ “ปกติ”) หรือมีวันที่เริ่มค้ำแต่ไม่ได้ระบุวันที่สิ้นสุดค้ำ',
  lg_soon: 'อยู่ที่นี่เมื่อเหลือไม่เกิน 90 วันก่อนวันที่สิ้นสุดค้ำ (สถานะ “ใกล้ครบ ≤90 วัน”)',
  lg_due: 'อยู่ที่นี่เมื่อเลยวันที่สิ้นสุดค้ำแล้วและยังไม่ได้บันทึกว่าคืน (สถานะ “เลยกำหนด” · เกิน 365 วันเป็น “หมดอายุเกิน 1 ปี”)',
  lg_back: 'ผ่านเมื่อกด “คืนหนังสือค้ำแล้ว” และบันทึกวันที่คืน',
};

// The colour of each station (tokens in project-stations.css). A job goes once round the colour wheel; a purchase
// order follows the colours its status badges already use (draft grey, issued blue, sent amber, received green).
const STATION_TONE = {
  quote: 'violet', won: 'pink', order: 'orange', receive: 'gold', deliver: 'green', invoice: 'teal', paid: 'sky', closed: 'blue',
  draft: 'slate', issued: 'blue', sent: 'orange', shipping: 'sky', customs: 'gold', received: 'green',
  // a guarantee letter follows its status badges too (waiting grey, in force blue, near the end amber, returned green)
  lg_wait: 'slate', lg_active: 'blue', lg_soon: 'gold', lg_due: 'pink', lg_back: 'green',
};
// A job that was offered and not won (projectStations: hold 'lost' / 'not_joined') ends at its first station. It is
// drawn as an ending, not as a pause: a cross on that station, the badge colour below, the rest of the line dashed.
const ENDED = { lost: 'red', not_joined: 'gray' };
// the short red note on the current station and in list rows
const lateWord = (late) => late.short || `ช้า ${late.days} วัน`;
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
 * The full strip. result: projectStations(), poStations() or guaranteeStations().
 * opts: { title, href(doc) → '#/…' | function | null, rules, docWord and empty: the words for what a station lists }.
 * Each station is a button; it opens a small box with the documents of that station.
 */
export function stationStrip(result, { title = 'สถานะงาน', href, rules = STATION_RULE, compactHead = false, docWord = 'เอกสาร', empty = 'ยังไม่มีเอกสารของขั้นนี้', just = null } = {}) {
  ensureStyles();
  const total = result.total;
  const move = just && (Date.now() - (just.at || 0) <= FLOW_MOVE_MS) ? just : null;
  // a job that is on hold or cancelled is not "here now": it stopped here; a job that was not won ended here
  const ended = ENDED[result.hold] ? result.hold : '';
  const hereWord = ended ? 'จบที่นี่' : result.hold ? 'หยุดที่นี่' : STATE_WORD.current;
  const word = (s) => {
    const state = s && typeof s === 'object' ? s.state : s;
    if (s && s.byManual && state === 'done') return 'ตั้งเอง';
    return state === 'current' ? hereWord : ended && state === 'next' ? 'ไม่ได้ไปต่อ' : STATE_WORD[state];
  };
  const reachedTo = result.current < 0 ? (result.hold ? -1 : total - 1) : result.current;
  const fromI = move ? stationIndex(move.fromKey) : -1;
  const toI = move && !STOP_KEYS.has(move.toKey) ? (result.current < 0 ? total - 1 : result.current) : -1;
  const landI = move ? (STOP_KEYS.has(move.toKey) ? result.current : toI) : -1;
  let open = null;
  const close = () => { if (!open) return; open.pop.hidden = true; open.btn.setAttribute('aria-expanded', 'false'); open = null; document.removeEventListener('click', away, true); };
  const away = (e) => { if (open && !open.li.contains(e.target)) close(); };

  const items = result.stations.map((s, i) => {
    const isCurrent = s.state === 'current';
    const pop = h('div', { class: 'pst-pop' + (i >= total / 2 ? ' end' : ''), id: `pst-pop-${s.key}-${Math.random().toString(36).slice(2, 7)}`, hidden: true },
      h('div', { class: 'pst-pop-head' }, h('b', null, `${s.n}. ${s.name}`), h('span', { class: 'pst-pop-state ' + s.state }, word(s))),
      s.docs.length ? h('ul', { class: 'pst-docs' }, s.docs.map((d) => docLine(d, href))) : h('p', { class: 'pst-pop-none' }, empty),
      rules?.[s.key] ? h('p', { class: 'pst-pop-rule' }, rules[s.key]) : null);
    const btn = h('button', { type: 'button', class: 'pst-btn', 'aria-expanded': 'false', 'aria-controls': pop.id,
      onclick: () => { const mine = open?.btn === btn; close(); if (mine) return; pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); open = { btn, pop, li }; setTimeout(() => document.addEventListener('click', away, true)); },
      onkeydown: (e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(); btn.focus(); } } },
      isCurrent ? h('span', { class: 'pst-here', 'aria-hidden': 'true' }, hereWord) : null,
      h('span', { class: 'pst-dot', 'aria-hidden': 'true' }, s.state === 'done' ? icon('check', 'pst-tick') : ended && isCurrent ? icon('close') : null),
      h('span', { class: 'pst-name' }, s.name, s.note ? h('small', { class: 'pst-note' }, s.note) : null),
      isCurrent && result.late ? h('span', { class: 'pst-late' }, lateWord(result.late)) : null,
      h('span', { class: 'sr-only' }, ` ขั้นที่ ${s.n} จาก ${total} · ${word(s)}${s.note ? ` · ${s.note}` : ''}${s.docs.length ? ` · ${docWord} ${s.docs.length} รายการ` : ''}`));
    cardPeek(btn,()=>({title:s.name,value:word(s),detail:rules?.[s.key] || s.note || title,
      facts:[['ขั้นตอน',s.n+' / '+total],[docWord,s.docs.length+' รายการ']],
      rows:s.docs.map(d=>[d.no || d.label || d.title || docWord,[d.title,d.date].filter(Boolean).join(' · ')]), original:true,actionLabel:'ดูรายละเอียดขั้นนี้'
    }));
    const li = h('li', { class: `pst-st ${s.state}${s.started ? ' started' : ''}${i <= reachedTo && i > 0 ? ' reached' : ''}${i === landI ? ' pst-land' : ''}`, style: toneStyle(result.stations, i), 'aria-current': isCurrent ? 'step' : null }, btn, pop);
    li.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { close(); btn.focus(); } });
    return li;
  });

  const head = h('div', { class: 'pst-head' },
    compactHead ? h('b', { class: 'pst-title' }, title) : h('h3', { class: 'pst-title' }, title),
    h('span', { class: 'pst-where' }, result.label),
    result.hold ? h('span', { class: 'badge ' + (ENDED[result.hold] || (result.hold === 'cancelled' ? 'red' : 'amber')) }, result.holdLabel)
      : result.flag ? h('span', { class: 'badge ' + result.flag.tone }, result.flag.label) : null);
  const wait = result.waiting || result.late
    ? h('p', { class: 'pst-wait' }, h('span', { class: 'pst-wait-ico', 'aria-hidden': 'true' }, icon(ended ? 'close' : result.hold ? 'alert' : 'clock')), h('span', null, result.waiting),
      result.late ? h('span', { class: 'pst-late' }, result.late.text) : null)
    : null;
  const line = h('ol', { class: 'pst-line', role: 'list', style: `--n:${total}` }, items);
  const flowing = !result.hold && !ended && reachedTo > 0;
  const span = fromI >= 0 && toI >= 0 ? Math.abs(toI - fromI) : 0;
  const travel = span > 0 ? sparkLane('pst-travel-lane', 0, toI < fromI ? ' back' : '') : null;
  if (travel) {
    const left = Math.min(fromI, toI);
    travel.style.setProperty('--fx-a', String(left));
    travel.style.setProperty('--fx-span', String(span));
  }
  const lanes = [
    flowing ? sparkLane('pst-spark-lane', reachedTo) : null,
    travel,
  ];
  const shift = !move ? '' : move.toKey === 'closed' ? ' pst-celebrate' : STOP_KEYS.has(move.toKey) ? ' pst-halt' : span > 0 ? ' pst-travel' : '';
  const box = h('section', { class: 'pst' + (result.hold ? ' hold' : '') + (ended ? ' ended ended-' + ended : '') + shift, 'aria-label': `${title}: ${result.label}`, style: result.current >= 0 ? `--cur:${tone(result.stations[result.current])}` : null }, head, h('div', { class: 'pst-scroll', style: `--n:${total}` }, ...lanes, line), wait);
  // on a narrow screen the strip stands upright, so nothing needs to be scrolled into view
  return box;
}

/** Dots only, with the name of the current station: for a table row or a card. */
export function miniStrip(result, { just = null } = {}) {
  ensureStyles();
  const reachedTo = result.current < 0 ? (result.hold ? -1 : result.total - 1) : result.current;
  const moved = just && just.fromKey !== just.toKey;
  return h('span', { class: 'pst-mini' + (result.hold ? ' hold' : '') + (ENDED[result.hold] ? ' ended ended-' + result.hold : '') + (moved ? ' pst-mini-land' : ''), title: result.waiting || result.label },
    h('span', { class: 'pst-mini-dots', 'aria-hidden': 'true' }, result.stations.map((s, i) => h('i', { class: s.state + (i <= reachedTo && i > 0 ? ' reached' : ''), style: toneStyle(result.stations, i) }))),
    h('span', { class: 'pst-mini-text' },
      h('span', { class: 'sr-only' }, result.label),
      // no station to name when the line is finished or the document was cancelled: the status badge beside it says so
      result.current < 0 ? null : h('b', { 'aria-hidden': 'true' }, result.currentName),
      result.current < 0 && result.hold ? null : h('small', { 'aria-hidden': 'true' }, result.current < 0 ? `ครบ ${result.total} ขั้น` : `${ENDED[result.hold] ? 'จบที่ขั้น' : 'ขั้น'} ${result.current + 1}/${result.total}`),
      result.late ? h('span', { class: 'pst-late' }, lateWord(result.late)) : null));
}

const JOB_CHIPS = [['finished', 'ปิดงาน', 'ok'], ['on_hold', 'พักไว้', 'warn'], ['cancelled', 'ยกเลิก', 'bad']];
/** The chips of the job line; the two for jobs that were not won are added only when the list has such jobs. */
export function jobChips(counts = {}) {
  return [...JOB_CHIPS, ...(counts.lost ? [['lost', 'ไม่ได้งาน', 'bad']] : []), ...(counts.not_joined ? [['not_joined', 'ไม่ได้เข้าร่วม', 'off']] : [])];
}
/**
 * Jobs per station as the same line, used as a filter. counts: stationCounts(); selected: station key or '';
 * onPick(key) is called with '' when the same station is pressed again.
 * Another kind of document passes its own line: stations, title, hint, label, unit (the word counted),
 * chips ([key, label, tone] for what is counted apart from the stations) and fit (a short line: every station
 * stays on a phone screen instead of scrolling sideways).
 */
function countUp(el, n) {
  el.textContent = String(n);
  if (!fxOn() || n < 2) return;
  const dur = 560;
  const t0 = performance.now();
  el.textContent = '0';
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    el.textContent = String(Math.round(n * (1 - (1 - p) ** 3)));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

export function stationCountLine(counts, { selected = '', onPick, total = 0, stations = STATIONS, title = 'งานอยู่ที่สถานีไหน',
  hint = 'แตะสถานีเพื่อดูเฉพาะงานที่อยู่ที่นั่น', label = 'จำนวนงานในแต่ละสถานี', unit = 'งาน', chips = JOB_CHIPS, fit = false, rowsFor = () => [] } = {}) {
  ensureStyles();
  const pick = (key) => onPick?.(selected === key ? '' : key);
  const chip = (key, text, tone = '') => {
    const n = key ? counts[key] || 0 : total;
    return cardPeek(h('button',{type:'button',class:'pst-chip'+(tone?' '+tone:''),'aria-pressed':String(selected===key)},
      text,h('b',null,String(n))),()=>({title:text,value:n+' '+unit,detail:label,rows:rowsFor(key),onAll:()=>pick(key)}));
  };
  const busiest = Math.max(0, ...stations.map((s) => counts[s.key] || 0));
  return h('section', { class: 'pst pst-count' + (fit ? ' pst-fit' : ''), 'aria-label': label },
    h('div', { class: 'pst-head' }, h('h3', { class: 'pst-title' }, title), h('span', { class: 'pst-where' }, hint)),
    h('div', { class: 'pst-scroll' }, h('ol', { class: 'pst-line', role: 'list', style: `--n:${stations.length}` }, stations.map((s, i) => {
      const n = counts[s.key] || 0;
      const hot = n >= 3 && busiest > 0 && n / busiest >= 0.66;
      const dot = h('span', { class: 'pst-dot', 'aria-hidden': 'true' }, String(n));
      countUp(dot, n);
      return h('li', { class: `pst-st ${n ? 'has' : 'none'}${i > 0 ? ' reached' : ''}${hot ? ' heat' : ''}`, style: toneStyle(stations, i) + `;--heat:${busiest ? (n / busiest).toFixed(2) : 0}` },
        cardPeek(h('button', { type: 'button', class: 'pst-btn', 'aria-pressed': String(selected === s.key) },
          dot, h('span', { class: 'pst-name' }, s.name), h('span', { class: 'sr-only' }, ` ${n} ${unit}`)),()=>({title:s.name,value:n+' '+unit,detail:label,rows:rowsFor(s.key),onAll:()=>pick(s.key)})));
    }))),
    h('div', { class: 'pst-chips' }, chip('', 'ทั้งหมด'), chips.map(([key, text, kind]) => chip(key, text, kind))));
}
