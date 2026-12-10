// Where a job is, as stations on one line (like the strip above a skytrain door).
// Pure: no DOM and no network. Every station is derived from rows that already exist; nothing here changes a status.
// Tests: node erp/project-stations.test.mjs
import { MILESTONES_ON } from './features.js';

/** What the deliver station says while it is the current step and milestones are switched off. */
export const DELIVER_WAITING = 'งานรอส่งมอบ ขั้นถัดไปคือออกใบแจ้งหนี้';

/** '2026-12-10' → 'ส่งมอบแล้ว 10 ธ.ค. 2569'. Empty or unreadable → ''. */
export function deliverPhrase(value) {
  const text = thaiDate(value);
  return text ? `ส่งมอบแล้ว ${text}` : '';
}

const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** '2026-12-03' or a timestamp → '3 ธ.ค. 2569'. Empty or unreadable → ''. */
export function thaiDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''));
  if (!m) return '';
  return `${Number(m[3])} ${TH_MONTH[Number(m[2]) - 1]} ${Number(m[1]) + 543}`;
}
const ymd = (value) => (/^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? '')) || [])[1] || '';
function daysBetween(from, to) {
  const a = Date.parse(ymd(from) + 'T00:00:00Z'), b = Date.parse(ymd(to) + 'T00:00:00Z');
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86400000) : 0;
}
const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const byDate = (key) => (a, b) => String(a[key] || '9999').localeCompare(String(b[key] || '9999'));
const since = (label, date) => (thaiDate(date) ? ` · ${label} ${thaiDate(date)}` : '');
const more = (n, unit) => (n > 1 ? ` และอีก ${n - 1} ${unit}` : '');

// ---------------------------------------------------------------- job (project)
export const STATIONS = [
  { key: 'quote', name: 'เสนอราคา' },
  { key: 'won', name: 'ได้รับงาน' },
  { key: 'order', name: 'สั่งซื้อ/นำเข้า' },
  { key: 'receive', name: 'รับของ' },
  { key: 'deliver', name: 'ส่งมอบงาน' },
  { key: 'invoice', name: 'วางบิล' },
  { key: 'paid', name: 'รับเงินครบ' },
  { key: 'closed', name: 'ปิดงาน' },
];
const HOLD = { on_hold: 'พักไว้', cancelled: 'ยกเลิก' };
// a job that was offered or tendered and did not come to us (project.bid_result): it ends at the first station
const NOT_WON = { lost: 'ไม่ได้งาน', not_joined: 'ไม่ได้เข้าร่วม' };
// the same words as the status badges of the document screens
const QUOTE_LABEL = { draft: 'ฉบับร่าง', ready: 'เสร็จเรียบร้อย', sent: 'ส่งแล้ว', sent_line: 'ส่งลูกค้าแล้ว', won: 'ได้รับงาน', lost: 'ไม่ได้งาน', cancelled: 'ยกเลิก' };
const PO_LABEL = { draft: 'ฉบับร่าง', issued: 'ออกแล้ว · รอส่งผู้ขาย', sent: 'ส่งผู้ขายแล้ว · รอของ', ordered: 'สั่งซื้อแล้ว · รอของ', partial: 'รับของบางส่วน', received: 'รับของครบแล้ว', cancelled: 'ยกเลิก' };
const SHIP_LABEL = { booked: 'จองขนส่งแล้ว', in_transit: 'กำลังขนส่ง', customs: 'อยู่ระหว่างพิธีการศุลกากร', arrived: 'ถึงปลายทางแล้ว', delivered: 'ส่งมอบแล้ว', cancelled: 'ยกเลิก' };
const MS_LABEL = { pending: 'รอส่งมอบ', delivered: 'ส่งมอบแล้ว', invoiced: 'วางบิลแล้ว', paid: 'รับเงินแล้ว' };
const INV_LABEL = { draft: 'ฉบับร่าง', issued: 'ออกใบแจ้งหนี้', partial: 'ชำระบางส่วน', paid: 'ชำระแล้ว', void: 'ยกเลิก' };
const shipDoc = (s) => ({ kind: 'shipment', id: s.id, no: s.ref_no, date: s.arrived_date || s.eta || s.etd, status: SHIP_LABEL[s.status] || s.status });

// Where a job imported from the "งานงบ" sheet stands according to that sheet (erp_projects.sheet_stage, migration
// 0038). The work was done outside the ERP, so no document proves it: the stations listed here count as passed
// "ตามชีตงานงบ", and a station in between that has nothing recorded is skipped. Documents of the ERP count on top.
export const SHEET_STAGE = {
  not_submitted: { label: 'ยังไม่ยื่น', done: [] },
  to_submit: { label: 'รอยื่นงาน', done: [] },
  awaiting_result: { label: 'รอประกาศผล', done: ['quote'] },
  awaiting_delivery: { label: 'รอส่งของ', done: ['quote', 'won'] },
  delivered: { label: 'ส่งของแล้ว', done: ['quote', 'won', 'deliver'] },
  paid: { label: 'รับเงินแล้ว', done: ['quote', 'won', 'deliver', 'invoice', 'paid'] },
};

const PO_OPEN = ['issued', 'sent', 'ordered', 'partial'];        // ordered from the vendor, goods not all in
const PO_PLACED = [...PO_OPEN, 'received'];
const INV_ISSUED = ['issued', 'partial', 'paid'];

const poDoc = (o) => ({ kind: 'po', id: o.id, no: o.doc_no, date: o.doc_date, amount: o.total, currency: o.currency || 'THB', status: PO_LABEL[o.status] || o.status });
const invDoc = (i) => ({ kind: 'invoice', id: i.id, no: i.doc_no, date: i.doc_date, amount: i.total, currency: 'THB', status: INV_LABEL[i.status] || i.status });
const msDoc = (m) => ({ kind: 'milestone', id: m.id, no: `งวดที่ ${m.seq}`, title: m.title || '', date: m.delivered_date || m.due_date, amount: m.amount, currency: 'THB', status: MS_LABEL[m.status] || m.status });

/**
 * The stations of one job.
 * project: { status, start_date, end_date, created_at, bid_result, winner, sheet_stage }  — status is the backbone (done = closed,
 *   on_hold / cancelled = stopped). bid_result is the outcome of the offer or tender when it is recorded on the job:
 *   'won' proves the first two stations; 'lost' / 'not_joined' end the job at "เสนอราคา" with the state ไม่ได้งาน /
 *   ไม่ได้เข้าร่วม (hold = 'lost' | 'not_joined'), whatever else is recorded. sheet_stage (SHEET_STAGE above) is what the
 *   "งานงบ" sheet says about an imported job: its stations are done without documents (station.bySheet = true).
 * quotation: the linked quotation or null · orders: purchase orders of the job (not in the trash)
 * shipments: shipments of those orders · milestones · invoices · receipts (of those invoices) · today: 'YYYY-MM-DD'
 * milestonesOn: defaults to MILESTONES_ON. When false, milestone rows are ignored (the job has no milestones).
 *   project.delivered_on (a date, or empty) proves deliver and the station note is deliverPhrase. With no date,
 *   deliver is skipped once a later station is proved (an issued invoice still counts). While deliver is current,
 *   the waiting line is DELIVER_WAITING. The invoice station then depends on invoices only.
 *
 * A station is "done" only when the rows prove it. A station with nothing recorded is "skipped" when the job has
 * provably gone further (for example no purchase order but the work was delivered); otherwise it is still ahead.
 * The current station is the first one that is neither done nor skipped.
 */
export function projectStations({ project, quotation = null, orders = [], shipments = [], milestones = [], invoices = [], receipts = [], today, milestonesOn = MILESTONES_ON }) {
  const status = project?.status || 'planning';
  const bid = project?.bid_result || '';
  const notWon = NOT_WON[bid] ? bid : null;
  const hold = notWon || (HOLD[status] ? status : null);
  const pos = orders.filter((o) => o.status !== 'cancelled').sort(byDate('doc_date'));
  const placed = pos.filter((o) => PO_PLACED.includes(o.status));
  const waitingPos = pos.filter((o) => PO_OPEN.includes(o.status));
  const draftPos = pos.filter((o) => o.status === 'draft');
  const useMs = milestonesOn === true;
  const ms = (useMs ? milestones : []).slice().sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0));
  const deliveredOn = useMs ? '' : ymd(project?.delivered_on);
  const pendingMs = ms.filter((m) => m.status === 'pending');
  const toBill = ms.filter((m) => m.status === 'delivered');
  const inv = invoices.filter((i) => i.status !== 'void').sort(byDate('doc_date'));
  const issued = inv.filter((i) => INV_ISSUED.includes(i.status));
  const draftInv = inv.filter((i) => i.status === 'draft');
  const unpaid = issued.filter((i) => i.status !== 'paid').sort(byDate('due_date'));
  const tiedToMilestone = issued.some((i) => i.milestone_id);
  const q = quotation;
  const ships = shipments.filter((s) => s.status !== 'cancelled');
  const sheet = SHEET_STAGE[project?.sheet_stage] || null;

  const quoteDocs = q ? [{ kind: 'quotation', id: q.id, no: q.doc_no, date: q.doc_date, amount: q.total, currency: 'THB', status: QUOTE_LABEL[q.status] || q.status }] : [];
  const invoiceDone = issued.length > 0 && (!useMs || ms.length === 0 || !tiedToMilestone || ms.every((m) => m.status === 'invoiced' || m.status === 'paid'));
  const facts = {
    quote: { done: bid === 'won' || (Boolean(q) && ['sent', 'sent_line', 'won', 'lost'].includes(q.status)), seen: Boolean(q),
      docs: quoteDocs },
    won: { done: bid === 'won' || q?.status === 'won' || status === 'active' || status === 'done', seen: false, docs: quoteDocs },
    order: { done: placed.length > 0, seen: pos.length > 0, docs: pos.map(poDoc) },
    receive: { done: placed.length > 0 && waitingPos.length === 0, seen: placed.length > 0,
      docs: [...placed.map(poDoc), ...ships.map(shipDoc)] },
    deliver: {
      done: (ms.length > 0 && pendingMs.length === 0) || Boolean(deliveredOn),
      seen: ms.length > 0 || Boolean(deliveredOn),
      docs: [
        ...(deliveredOn ? [{ kind: 'delivery', no: 'ส่งมอบแล้ว', date: deliveredOn, status: 'บันทึกวันส่งมอบบนโครงการ' }] : []),
        ...ms.map(msDoc),
      ],
    },
    invoice: { done: invoiceDone, seen: inv.length > 0, docs: inv.map(invDoc) },
    paid: { done: invoiceDone && unpaid.length === 0, seen: issued.length > 0,
      docs: [...issued.map((i) => ({ ...invDoc(i), paid: i.paid_amount })), ...receipts.map((r) => ({ kind: 'receipt', id: r.id, no: r.doc_no, date: r.doc_date, amount: r.amount, currency: 'THB', status: 'รับชำระ' }))] },
    closed: { done: status === 'done', seen: false, docs: [] },
  };

  // what only the sheet proves: the station is done, and its box says where that comes from
  const bySheet = (key) => Boolean(sheet) && !notWon && !facts[key].done && sheet.done.includes(key);
  const sheetKeys = STATIONS.map((s) => s.key).filter(bySheet);
  for (const key of sheetKeys) {
    facts[key].done = true;
    facts[key].docs = [...facts[key].docs, { kind: 'sheet', no: `ตามชีตงานงบ: ${sheet.label}`, status: 'นำเข้าจากชีต ไม่มีเอกสารของขั้นนี้ในระบบ' }];
  }
  // Where the documents (and the sheet) put the job, ignoring status and bid_result.
  // manual_stage null keeps the station the facts above already give, so existing jobs do not move.
  const paperDone = {
    quote: (Boolean(q) && ['sent', 'sent_line', 'won', 'lost'].includes(q.status)) || Boolean(sheet?.done.includes('quote')),
    won: q?.status === 'won' || Boolean(sheet?.done.includes('won')),
    order: placed.length > 0 || Boolean(sheet?.done.includes('order')),
    receive: (placed.length > 0 && waitingPos.length === 0) || Boolean(sheet?.done.includes('receive')),
    deliver: ((ms.length > 0 && pendingMs.length === 0) || Boolean(deliveredOn)) || Boolean(sheet?.done.includes('deliver')),
    invoice: invoiceDone || Boolean(sheet?.done.includes('invoice')),
    paid: (invoiceDone && unpaid.length === 0) || Boolean(sheet?.done.includes('paid')),
    closed: false,
  };
  const paperLast = STATIONS.reduce((at, s, i) => (paperDone[s.key] ? i : at), -1);
  let paperAt = STATIONS.length;
  for (let i = 0; i < STATIONS.length; i++) {
    const key = STATIONS[i].key;
    if (paperDone[key]) continue;
    if (!facts[key].seen && i < paperLast) continue;
    paperAt = i;
    break;
  }
  const manualAt = STATIONS.findIndex((s) => s.key === project?.manual_stage);
  const manualMark = new Set();
  if (manualAt >= 0 && !notWon && !hold) {
    facts.quote.done = paperDone.quote;
    facts.won.done = paperDone.won;
    // status "done" must not jump past a hand-set step that is still before ปิดงาน
    if (manualAt < STATIONS.length - 1) facts.closed.done = false;
    const target = Math.max(paperAt, manualAt);
    for (let i = 0; i < target && i < STATIONS.length; i++) {
      const key = STATIONS[i].key;
      if (!facts[key].done) manualMark.add(key);
      facts[key].done = true;
    }
  }
  const lastDone = STATIONS.reduce((at, s, i) => (facts[s.key].done ? i : at), -1);
  const stations = STATIONS.map((s, i) => {
    const f = facts[s.key];
    if (notWon) return { key: s.key, name: s.name, n: i + 1, docs: f.docs, started: false, state: 'next' };
    return { key: s.key, name: s.name, n: i + 1, docs: f.docs, started: !f.done && f.seen,
      state: f.done ? 'done' : !f.seen && i < lastDone ? 'skipped' : 'next',
      ...(sheetKeys.includes(s.key) ? { bySheet: true } : {}),
      ...(manualMark.has(s.key) ? { byManual: true } : {}) };
  });
  const phrase = deliverPhrase(deliveredOn);
  if (phrase) {
    const deliver = stations.find((s) => s.key === 'deliver');
    if (deliver?.state === 'done') deliver.note = phrase;
  }
  const current = stations.findIndex((s) => s.state === 'next');
  if (current >= 0) stations[current].state = 'current';
  const at = current >= 0 ? stations[current] : null;

  // what the current station is waiting for, and since when
  let waiting = '', late = null;
  const lateFrom = (date, what) => { const d = date && date < today ? daysBetween(date, today) : 0; if (d > 0) late = { days: d, text: `${what} ${d} วัน` }; };
  if (at?.key === 'quote') {
    if (!q) waiting = 'ยังไม่ได้ผูกใบเสนอราคากับโครงการนี้' + since('เปิดโครงการเมื่อ', project?.created_at);
    else if (q.status === 'draft') waiting = `ใบเสนอราคา ${q.doc_no} ยังเป็นฉบับร่าง` + since('ลงวันที่', q.doc_date);
    else if (q.status === 'ready') waiting = `ใบเสนอราคา ${q.doc_no} ทำเสร็จแล้ว รอส่งลูกค้า` + since('ลงวันที่', q.doc_date);
    else waiting = `ใบเสนอราคา ${q.doc_no} ถูกยกเลิก ยังไม่มีใบที่เสนอลูกค้า`;
  } else if (at?.key === 'won') {
    if (q?.status === 'lost') waiting = `ใบเสนอราคา ${q.doc_no} บันทึกว่าไม่ได้งาน และโครงการยังไม่เริ่ม`;
    else if (q) { waiting = `รอลูกค้าตอบรับใบเสนอราคา ${q.doc_no}` + since('เสนอเมื่อ', q.doc_date); lateFrom(q.valid_until, 'เลยวันยืนราคา'); }
    else waiting = 'รอยืนยันว่าได้รับงาน';
  } else if (at?.key === 'order') {
    if (draftPos.length) waiting = `ใบสั่งซื้อ ${draftPos[0].doc_no}${more(draftPos.length, 'ใบ')} ยังเป็นฉบับร่าง รอออกเอกสาร` + since('ลงวันที่', draftPos[0].doc_date);
    else waiting = 'ยังไม่มีใบสั่งซื้อของโครงการนี้' + since('เริ่มงานเมื่อ', project?.start_date);
  } else if (at?.key === 'receive') {
    const o = waitingPos[0];
    const ship = ships.find((s) => s.po_id === o.id && !['arrived', 'delivered'].includes(s.status));
    waiting = `รอรับของจาก PO ${o.doc_no}${o.status === 'partial' ? ' (รับแล้วบางส่วน)' : ''}${more(waitingPos.length, 'ใบ')}` + since('สั่งเมื่อ', o.doc_date)
      + (ship ? ` · รายการขนส่ง ${ship.ref_no} ${SHIP_LABEL[ship.status] || ''}${thaiDate(ship.eta) ? ' ถึงประมาณ ' + thaiDate(ship.eta) : ''}` : '');
    lateFrom(waitingPos.map((p) => ymd(p.expected_date)).filter(Boolean).sort()[0], 'เลยกำหนดรับของ');
  } else if (at?.key === 'deliver') {
    if (!useMs) waiting = DELIVER_WAITING;
    else if (!ms.length) waiting = 'ยังไม่มีงวดงาน เพิ่มงวดงานเพื่อบันทึกการส่งมอบ';
    else {
      const m = pendingMs[0];
      waiting = `รอส่งมอบงวดที่ ${m.seq}${m.title ? ': ' + m.title : ''}${pendingMs.length > 1 ? ` (เหลือ ${pendingMs.length} งวด)` : ''}` + since('กำหนดส่ง', m.due_date);
      lateFrom(pendingMs.map((p) => ymd(p.due_date)).filter(Boolean).sort()[0], 'เลยกำหนดส่งมอบ');
    }
  } else if (at?.key === 'invoice') {
    if (toBill.length) waiting = `ส่งมอบงวดที่ ${toBill[0].seq} แล้ว รอวางบิล${more(toBill.length, 'งวด')}` + since('ส่งมอบเมื่อ', toBill[0].delivered_date);
    else if (draftInv.length) waiting = `ใบแจ้งหนี้ ${draftInv[0].doc_no} ยังเป็นฉบับร่าง รอออกเอกสาร` + since('ลงวันที่', draftInv[0].doc_date);
    else waiting = 'ยังไม่ได้ออกใบแจ้งหนี้';
  } else if (at?.key === 'paid') {
    const i = unpaid[0];
    if (!i) waiting = 'ใบแจ้งหนี้ที่ออกแล้วชำระครบ รอวางบิลส่วนที่เหลือ';
    else {
      waiting = `รอรับเงินตามใบแจ้งหนี้ ${i.doc_no}${more(unpaid.length, 'ใบ')} · ค้าง ${money(Number(i.total || 0) - Number(i.paid_amount || 0))} บาท`
        + (thaiDate(i.due_date) ? since('ครบกำหนด', i.due_date) : since('ออกเมื่อ', i.doc_date));
      lateFrom(unpaid.map((u) => ymd(u.due_date)).filter(Boolean).sort()[0], 'เกินกำหนดชำระ');
    }
  } else if (at?.key === 'closed') {
    const last = receipts.map((r) => ymd(r.doc_date)).filter(Boolean).sort().pop();
    waiting = 'รับเงินครบแล้ว รอปิดงาน (เลือกขั้น “ปิดงาน”)' + since('รับเงินล่าสุดเมื่อ', last);
  }
  if (hold) late = null;
  // an imported job: say what the sheet says first, then what the ERP is waiting for
  if (sheet && !notWon) waiting = `ตามชีตงานงบ: ${sheet.label}` + (waiting ? ' · ' + waiting : '');

  const total = STATIONS.length;
  const where = at ? `ขั้นที่ ${at.n} จาก ${total}: ${at.name}` : 'ครบทุกขั้น: ปิดงาน';
  const holdLabel = hold ? NOT_WON[hold] || HOLD[hold] : '';
  const winner = String(project?.winner || '').trim();
  const stopped = notWon
    ? (notWon === 'lost' ? 'เสนอราคาแล้วแต่ไม่ได้งานนี้' : 'ไม่ได้เข้าร่วมเสนอราคางานนี้') + (winner ? ` · ผู้ได้งาน: ${winner}` : '') + ' · งานจบที่ขั้น “เสนอราคา”'
    : hold ? `โครงการ${HOLD[hold]}${at ? ' · ค้างอยู่ที่ขั้น “' + at.name + '”' : ''}` + (sheet ? ` · ตามชีตงานงบ: ${sheet.label}` : '') : '';
  return {
    stations, current, currentKey: at?.key || 'finished', currentName: at ? at.name : 'ปิดงาน', total,
    waiting: hold ? stopped : waiting,
    late, hold, holdLabel,
    sheetLabel: sheet && !notWon ? sheet.label : '', // the state of the "งานงบ" sheet, for a short tag in lists
    paperKey: paperAt >= STATIONS.length ? 'finished' : STATIONS[paperAt].key,
    label: hold ? `${holdLabel} · ${at ? (notWon ? 'จบที่' : 'หยุดที่') + where : where}` : where,
  };
}

/**
 * Jobs per station for a list of results: { quote: 2, …, finished: 1, on_hold: 0, cancelled: 1 }. Stopped jobs are
 * counted apart; jobs that were not won add the keys lost / not_joined only when there are such jobs.
 */
export function stationCounts(results) {
  const out = Object.fromEntries([...STATIONS.map((s) => [s.key, 0]), ['finished', 0], ['on_hold', 0], ['cancelled', 0]]);
  for (const r of results) { const key = r.hold || r.currentKey; out[key] = (out[key] || 0) + 1; }
  return out;
}

// ---------------------------------------------------------------- purchase order
/**
 * The stations of one purchase order, from its own status and (import orders) its shipments.
 * Domestic: ร่าง → ออกใบสั่งซื้อ → ส่งผู้ขาย → รับของครบ. Import adds ขนส่ง and ศุลกากร before รับของครบ.
 * As for a job, the current station is the step the order is waiting at: a draft waits at ออกใบสั่งซื้อ,
 * an issued order at ส่งผู้ขาย, a sent one at รับของครบ (or at ขนส่ง / ศุลกากร for an import).
 */
export function poStations({ order, shipments = [], today }) {
  const st = order?.status || 'draft';
  const cancelled = st === 'cancelled';
  const isImport = order?.purchase_type === 'import';
  const ships = shipments.filter((s) => s.status !== 'cancelled').sort(byDate('etd'));
  const reached = (list) => ships.some((s) => list.includes(s.status));
  const received = st === 'received';
  const facts = [
    { key: 'draft', name: 'ร่าง', done: true, seen: true },   // every order starts as a draft, so this one is always behind it
    { key: 'issued', name: 'ออกใบสั่งซื้อ', done: PO_PLACED.includes(st), seen: false },
    { key: 'sent', name: 'ส่งผู้ขาย', done: ['sent', 'ordered', 'partial', 'received'].includes(st), seen: false },
    ...(isImport ? [
      { key: 'shipping', name: 'ขนส่ง', done: reached(['customs', 'arrived', 'delivered']), seen: ships.length > 0 },
      { key: 'customs', name: 'ศุลกากร', done: reached(['arrived', 'delivered']), seen: reached(['customs']) },
    ] : []),
    { key: 'received', name: 'รับของครบ', done: received, seen: st === 'partial' },
  ];
  const lastDone = facts.reduce((at, f, i) => (f.done ? i : at), -1);
  const stations = facts.map((f, i) => ({ key: f.key, name: f.name, n: i + 1, docs: f.key === 'shipping' || f.key === 'customs' ? ships.map(shipDoc) : [], started: !f.done && f.seen,
    state: f.done ? 'done' : !f.seen && i < lastDone ? 'skipped' : 'next' }));
  // a cancelled order does not say how far it got: no station is marked as the current one
  const current = cancelled ? -1 : stations.findIndex((s) => s.state === 'next');
  if (current >= 0) stations[current].state = 'current';
  const at = current >= 0 ? stations[current] : null;
  const ship = ships.find((s) => !['arrived', 'delivered'].includes(s.status)) || ships[0];
  let waiting = '', late = null;
  if (at?.key === 'issued') waiting = 'ยังเป็นฉบับร่าง รอออกใบสั่งซื้อ' + since('ลงวันที่', order?.doc_date);
  else if (at?.key === 'sent') waiting = 'ออกใบสั่งซื้อแล้ว รอส่งให้ผู้ขาย' + since('ลงวันที่', order?.doc_date);
  else if (at?.key === 'shipping') waiting = ship ? `รายการขนส่ง ${ship.ref_no} ${SHIP_LABEL[ship.status] || ''}` + since('ถึงประมาณ', ship.eta) : 'ส่งผู้ขายแล้ว ยังไม่มีรายการขนส่ง' + since('สั่งเมื่อ', order?.doc_date);
  else if (at?.key === 'customs') waiting = ship ? `รายการขนส่ง ${ship.ref_no} ${SHIP_LABEL.customs}` + since('ถึงประมาณ', ship.eta) : 'รอผ่านพิธีการศุลกากร';
  else if (at?.key === 'received') waiting = (st === 'partial' ? 'รับของแล้วบางส่วน รอส่วนที่เหลือ' : 'รอรับของจากผู้ขาย') + since('สั่งเมื่อ', order?.doc_date) + since('กำหนดรับ', order?.expected_date);
  if (!cancelled && at && PO_OPEN.includes(st)) {
    const due = ymd(order?.expected_date);
    const d = due && due < today ? daysBetween(due, today) : 0;
    if (d > 0) late = { days: d, text: `เลยกำหนดรับของ ${d} วัน` };
  }
  const total = stations.length;
  const where = at ? `ขั้นที่ ${at.n} จาก ${total}: ${at.name}` : 'ครบทุกขั้น: รับของครบแล้ว';
  return {
    stations, current, currentKey: cancelled ? 'cancelled' : at?.key || 'finished', currentName: cancelled ? 'ยกเลิก' : at ? at.name : 'รับของครบแล้ว', total,
    waiting: cancelled ? 'ใบสั่งซื้อนี้ถูกยกเลิก' : waiting, late, hold: cancelled ? 'cancelled' : null, holdLabel: cancelled ? 'ยกเลิก' : '',
    label: cancelled ? 'ใบสั่งซื้อถูกยกเลิก' : where,
  };
}

// ---------------------------------------------------------------- guarantee letter (LG)
export const LG_STATIONS = [
  { key: 'lg_wait', name: 'รอออกหนังสือ' },
  { key: 'lg_active', name: 'ออกแล้ว ยังมีผล' },
  { key: 'lg_soon', name: 'ใกล้ครบกำหนด' },
  { key: 'lg_due', name: 'ครบกำหนด รอรับคืน' },
  { key: 'lg_back', name: 'คืนแล้ว' },
];
// the station a letter stands at, for each status of classify() in erp/guarantee-rules.js ('done' has passed them all)
const LG_AT = { pend: 0, ok: 1, na: 1, warn: 2, late: 3, old: 3 };
const dayCount = (n) => Number(n).toLocaleString('en-US');
function shiftDays(date, by) {
  const t = Date.parse(ymd(date) + 'T00:00:00Z');
  return Number.isFinite(t) ? new Date(t + by * 86400000).toISOString().slice(0, 10) : '';
}

/**
 * The stations of one guarantee letter: รอออกหนังสือ → ออกแล้ว ยังมีผล → ใกล้ครบกำหนด → ครบกำหนด รอรับคืน → คืนแล้ว.
 * Nothing is decided here: `status` and `days` are the answer of classify() in erp/guarantee-rules.js for that letter
 * (pend, ok, na, warn, late, old, done · days = end date − today), and this only says which station that status is.
 *   pend → รอออกหนังสือ · ok → ออกแล้ว ยังมีผล · warn (90 days or fewer) → ใกล้ครบกำหนด · late and old → ครบกำหนด รอรับคืน,
 *   with the days overdue as the red "late" note · done → every station passed.
 *   na (issued, no end date) stays at ออกแล้ว ยังมีผล with the flag "ไม่ระบุวันสิ้นสุด": no date can move it on, and it is
 *   counted apart (bucket 'no_end') because the register does not count it as a letter in force either.
 * A letter returned before it came due did not stand at ใกล้ครบกำหนด / ครบกำหนด รอรับคืน: those are "skipped".
 * start, end, returnedDate: 'YYYY-MM-DD' or empty · today: 'YYYY-MM-DD'. `bucket` is the key to count and filter by.
 */
export function guaranteeStations({ status, days = null, start = '', end = '', returnedDate = '', today = '' } = {}) {
  const returned = status === 'done';
  const at = returned ? LG_STATIONS.length : LG_AT[status] ?? 0;
  // how far from its end date the letter was when it went back (the day it was returned, or today when that is not recorded)
  const left = returned && ymd(end) ? daysBetween(ymd(returnedDate) || today, end) : null;
  const passed = [true, true, left != null && left <= 90, left != null && left < 0, true];
  const docs = [
    [],
    ymd(start) ? [{ kind: 'date', no: 'วันที่เริ่มค้ำ', date: ymd(start) }] : [],
    ymd(end) ? [{ kind: 'date', no: 'เริ่มนับ 90 วันก่อนครบกำหนด', date: shiftDays(end, -90) }] : [],
    ymd(end) ? [{ kind: 'date', no: 'วันที่สิ้นสุดค้ำ', date: ymd(end) }] : [],
    returned ? [{ kind: 'date', no: 'วันที่คืนหนังสือค้ำ', date: ymd(returnedDate), status: ymd(returnedDate) ? '' : 'ไม่ได้บันทึกวันที่คืน' }] : [],
  ];
  const stations = LG_STATIONS.map((s, i) => ({ key: s.key, name: s.name, n: i + 1, docs: docs[i], started: false,
    state: returned ? (passed[i] ? 'done' : 'skipped') : i < at ? 'done' : i === at ? 'current' : 'next' }));
  const current = returned ? -1 : at;
  const here = current >= 0 ? stations[current] : null;
  const over = status === 'late' || status === 'old' ? Math.max(0, -Number(days || 0)) : 0;
  let waiting = '', late = null, flag = null;
  if (status === 'ok') waiting = 'หนังสือยังมีผล' + since('ครบกำหนด', end) + (days != null ? ` (อีก ${dayCount(days)} วัน)` : '');
  else if (status === 'na') {
    waiting = 'ออกหนังสือแล้ว แต่ไม่ได้ระบุวันที่สิ้นสุดค้ำ จึงยังนับวันครบกำหนดไม่ได้' + since('เริ่มค้ำเมื่อ', start);
    flag = { label: 'ไม่ระบุวันสิ้นสุด', tone: 'amber' };
  } else if (status === 'warn') waiting = (Number(days) > 0 ? `จะครบกำหนดในอีก ${dayCount(days)} วัน` : 'ครบกำหนดวันนี้') + since('ครบกำหนด', end) + ' · เตรียมรับคืนหนังสือ';
  else if (status === 'late' || status === 'old') {
    waiting = 'ครบกำหนดแล้ว ยังไม่ได้บันทึกว่ารับคืนหนังสือ' + since('ครบกำหนดเมื่อ', end);
    if (over > 0) late = { days: over, text: `${status === 'old' ? 'หมดอายุเกิน 1 ปี · ' : ''}เลยกำหนด ${dayCount(over)} วัน`, short: `เลย ${dayCount(over)} วัน` };
    if (status === 'old') flag = { label: 'หมดอายุเกิน 1 ปี', tone: 'red' };
  } else if (!returned) waiting = 'ยังไม่ได้บันทึกวันที่เริ่มค้ำและวันที่สิ้นสุดค้ำ · รอออกหนังสือ';
  const total = LG_STATIONS.length;
  return {
    stations, current, currentKey: here?.key || 'finished', currentName: here ? here.name : 'คืนแล้ว', total,
    waiting, late, hold: null, holdLabel: '', flag,
    bucket: returned ? 'lg_back' : status === 'na' ? 'no_end' : here.key,
    label: here ? `ขั้นที่ ${here.n} จาก ${total}: ${here.name}` : 'ครบทุกขั้น: คืนแล้ว',
  };
}

/** Letters per station: { lg_wait: 1, lg_active: 4, lg_soon: 2, lg_due: 3, lg_back: 9, no_end: 1 }. Every letter is counted once. */
export function guaranteeCounts(results) {
  const out = Object.fromEntries([...LG_STATIONS.map((s) => [s.key, 0]), ['no_end', 0]]);
  for (const r of results) out[r.bucket] += 1;
  return out;
}

// ---------------------------------------------------------------- where a job stands, in the words of the "งานงบ" sheet
// One stage per project, for summaries (the overview's project chart, the filter of the project list). A job imported
// from the sheet keeps the state of the sheet (sheet_stage). A project made in the ERP has no such state: it gets the
// nearest honest one from its status and outcome, and is never counted as "รับเงินแล้ว" (only the sheet says that).
export const STAGE_GROUPS = [
  { key: 'pipeline', label: 'ยังไม่ได้งาน', hint: 'ยังไม่ยื่น · รอยื่นงาน · รอประกาศผล' },
  { key: 'won', label: 'ได้งาน รอส่ง/รอเก็บเงิน', hint: 'รอส่งของ · ส่งของแล้ว' },
  { key: 'paid', label: 'รับเงินแล้ว', hint: 'รับเงินแล้วตามชีตงานงบ' },
  { key: 'closed', label: 'ปิดงานแล้ว', hint: 'โครงการที่ปิดงานในระบบ ไม่มีสถานะจากชีต' },
];
export const PROJECT_STAGES = [
  { key: 'not_submitted', label: 'ยังไม่ยื่น', group: 'pipeline' },
  { key: 'to_submit', label: 'รอยื่นงาน', group: 'pipeline' },
  { key: 'awaiting_result', label: 'รอประกาศผล', group: 'pipeline' },
  { key: 'pending', label: 'รอผล', group: 'pipeline' },                 // ERP project, no outcome yet
  { key: 'awaiting_delivery', label: 'รอส่งของ', group: 'won' },
  { key: 'delivered', label: 'ส่งของแล้ว', group: 'won' },
  { key: 'in_progress', label: 'ได้งานแล้ว', group: 'won' },            // ERP project that was won or is running
  { key: 'paid', label: 'รับเงินแล้ว', group: 'paid' },
  { key: 'closed', label: 'ปิดงานแล้ว', group: 'closed' },              // ERP project marked done
  { key: 'stopped', label: 'ไม่ได้งาน/ยกเลิก', group: 'stopped' },       // lost, not joined or cancelled: outside every sum
];
const STAGE_BY_KEY = Object.fromEntries(PROJECT_STAGES.map((s) => [s.key, s]));
/** project: { status, bid_result, sheet_stage } → one entry of PROJECT_STAGES. */
export function projectStage(project) {
  const status = project?.status || 'planning', bid = project?.bid_result || '';
  if (NOT_WON[bid] || status === 'cancelled') return STAGE_BY_KEY.stopped;
  if (SHEET_STAGE[project?.sheet_stage]) return STAGE_BY_KEY[project.sheet_stage];
  if (status === 'done') return STAGE_BY_KEY.closed;
  if (bid === 'won' || status === 'active') return STAGE_BY_KEY.in_progress;
  return STAGE_BY_KEY.pending;
}
/**
 * The two-digit fiscal year of a project (fiscal_year, else the first number of its label); null when it has none.
 * A year typed in full is the same year: 2570 = 70.
 */
export function projectYear(project) {
  const short = (n) => (n >= 2400 && n <= 2699 ? n % 100 : n);
  const n = Number(project?.fiscal_year);
  if (Number.isInteger(n) && n > 0) return short(n);
  const m = String(project?.fiscal_year_label ?? '').match(/\d+/);
  return m ? short(Number(m[0])) : null;
}
const tidyText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
export const NO_CUSTOMER = 'ไม่ระบุลูกค้า';
/**
 * Who a job is for, for summaries per customer: the customer linked to the project; without one the department of
 * the job (dept_code, "กรม", upper case as the department filter of the project list reads it); without that the
 * division (dept_name, "กอง/สำนัก"); else nobody. project.customer = { name } when the caller joined the customer.
 * → { kind: 'customer' | 'dept' | 'division' | 'none', key, label }   kind + key identify the customer.
 */
export function customerOf(project) {
  if (project?.customer_id != null && project.customer_id !== '') {
    return { kind: 'customer', key: String(project.customer_id), label: tidyText(project.customer?.name) || 'ลูกค้า (ไม่มีชื่อ)' };
  }
  const dept = tidyText(project?.dept_code).toUpperCase();
  if (dept) return { kind: 'dept', key: dept, label: dept };
  const division = tidyText(project?.dept_name);
  if (division) return { kind: 'division', key: division, label: division };
  return { kind: 'none', key: '', label: NO_CUSTOMER };
}
/**
 * The address of the project list narrowed the way a summary counted: year (number, or 'none' for jobs without a
 * year), group (STAGE_GROUPS key) or stage (PROJECT_STAGES key), who (a customerOf() result) and live (true: without
 * the jobs that were lost, not joined or cancelled). → 'projects/list/filter/year=69/group=paid'
 */
export function stageRoute({ year = null, group = '', stage = '', who = null, live = false } = {}) {
  const parts = [year != null && year !== '' ? `year=${year}` : '', group ? `group=${group}` : '', stage ? `stage=${stage}` : '',
    who ? `who=${who.kind}:${encodeURIComponent(who.key)}` : '', live ? 'live=1' : ''].filter(Boolean);
  return 'projects/list' + (parts.length ? '/filter/' + parts.join('/') : '');
}
/**
 * ['filter', 'year=69', 'group=paid'] (route params) → { year, group, stage, who, live, test(project), label } or null.
 * customerName(id): the name of a linked customer, for the label of a filter by customer.
 */
export function stageFilter(params = [], { customerName = () => '' } = {}) {
  if (params[0] !== 'filter') return null;
  const plain = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
  const got = Object.fromEntries(params.slice(1).map((p) => { const at = String(p).indexOf('='); return at < 0 ? [] : [String(p).slice(0, at), plain(String(p).slice(at + 1))]; }).filter((kv) => kv.length === 2));
  const whoAt = String(got.who ?? '').indexOf(':');
  const whoKind = whoAt < 0 ? '' : got.who.slice(0, whoAt), whoKey = whoAt < 0 ? '' : plain(got.who.slice(whoAt + 1));
  const who = ['customer', 'dept', 'division'].includes(whoKind) && whoKey ? { kind: whoKind, key: whoKey } : whoKind === 'none' ? { kind: 'none', key: '' } : null;
  const live = got.live === '1';
  const year = got.year === 'none' ? 'none' : /^\d{1,4}$/.test(got.year || '') ? Number(got.year) : null;
  const group = STAGE_GROUPS.some((g) => g.key === got.group) || got.group === 'stopped' ? got.group : '';
  const stage = STAGE_BY_KEY[got.stage] ? got.stage : '';
  if (year == null && !group && !stage && !who && !live) return null;
  const whoWord = !who ? '' : who.kind === 'customer' ? 'ลูกค้า ' + (tidyText(customerName(who.key)) || 'ที่เลือก') : who.kind === 'none' ? NO_CUSTOMER : who.key;
  const words = [year === 'none' ? 'ไม่ระบุปีงบ' : year != null ? `ปีงบ ${year}` : '', whoWord,
    stage ? STAGE_BY_KEY[stage].label : group ? (STAGE_GROUPS.find((g) => g.key === group)?.label || STAGE_BY_KEY.stopped.label) : '',
    live ? 'ไม่รวมงานที่ไม่ได้/ยกเลิก' : ''].filter(Boolean);
  return {
    year, group, stage, who, live, label: words.join(' · '),
    test: (project) => {
      const at = projectStage(project), y = projectYear(project), c = who ? customerOf(project) : null;
      return (year == null || (year === 'none' ? y == null : y === year)) && (!group || at.group === group) && (!stage || at.key === stage)
        && (!who || (c.kind === who.kind && c.key === who.key)) && (!live || at.group !== 'stopped');
    },
  };
}

// ---------------------------------------------------------------- the project list and page, for a job of the sheet
const STAGE_TONE = { pipeline: 'amber', won: 'blue', paid: 'green' };
/**
 * The status badge of a job that came from the "งานงบ" sheet: the state of the sheet in the sheet's word
 * (["รอประกาศผล", "amber"]), not the ERP status the import had to give it ("วางแผน"). null for any other project and
 * for a job that was not won or was cancelled: those keep the badge of their status.
 */
export function sheetBadge(project) {
  if (!SHEET_STAGE[project?.sheet_stage]) return null;
  const at = projectStage(project);
  return at.group === 'stopped' ? null : [at.label, STAGE_TONE[at.group] || 'gray'];
}
/** A sheet job that is not won yet: its amount is the budget of the buyer, not a contract. */
export const budgetOnly = (project) => Boolean(SHEET_STAGE[project?.sheet_stage]) && projectStage(project).group === 'pipeline';
export const amountLabel = (project) => (budgetOnly(project) ? 'งบประมาณ' : 'มูลค่าสัญญา');

// open work first: not won yet, then waiting to deliver, then delivered (money still to collect), then finished
const STAGE_RANK = { not_submitted: 0, to_submit: 0, awaiting_result: 0, pending: 0, awaiting_delivery: 1, in_progress: 1, delivered: 2, paid: 3, closed: 3, stopped: 4 };
/** The default order of the project list: open work first; inside a group the order given (newest first) is kept. */
export function openFirst(projects) {
  return projects.map((p, i) => [STAGE_RANK[projectStage(p).key] ?? 4, i, p]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}
/** The stages that occur in the rows, in the order of PROJECT_STAGES, with their number of jobs: [{ value, label, count }]. */
export function stageOptions(projects) {
  const count = new Map();
  for (const p of projects) { const k = projectStage(p).key; count.set(k, (count.get(k) || 0) + 1); }
  return PROJECT_STAGES.filter((s) => count.has(s.key)).map((s) => ({ value: s.key, label: s.label, count: count.get(s.key) }));
}
/**
 * The two sums under the list: what we have (won, running, paid, closed) and the budgets of the jobs still waiting
 * for a result. Jobs that were lost, not joined or cancelled are in neither: { won, wonCount, waiting, waitingCount, stopped }.
 */
export function listTotals(projects) {
  const out = { won: 0, wonCount: 0, waiting: 0, waitingCount: 0, stopped: 0 };
  let won = 0, waiting = 0; // satang, so the sums do not drift
  for (const p of projects) {
    const satang = Math.round((Number(p?.contract_value) || 0) * 100);
    if (projectStage(p).group === 'stopped') out.stopped += 1;
    else if (budgetOnly(p)) { waiting += satang; out.waitingCount += 1; }
    else { won += satang; out.wonCount += 1; }
  }
  out.won = won / 100; out.waiting = waiting / 100;
  return out;
}
