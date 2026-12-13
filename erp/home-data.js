// Overview page (erp/modules/home.js): the words around the numbers, as pure functions.
// Sums and comparisons stay in erp/exec-data.js. This file only adds what the overview says in plain Thai:
// the period in words, "what is left", what we still owe, and one follow-up line.
// No DOM and no database, so every sentence can be checked with Node: node erp/home-data.test.mjs
import { MONTH_SHORT, plainMoney, count, decimal, satang, sumRange } from './exec-data.js';
import { amount, dateKey, documentDate, poBaht } from './report-values.js';
import { jobStatus, isOverdue, STEPS, LAST_STEP } from './import-tracking.js';
import { poStations, projectStage, projectYear, stageRoute, customerOf, STAGE_GROUPS, PROJECT_STAGES, STATIONS } from './project-stations.js';
import { visibleFlowKey, flowChoiceLabel } from './project-status.js';

const money2 = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const be = (y) => y + 543;
const dayBefore = (ymd) => new Date(Date.parse(ymd) - 86400000).toISOString().slice(0, 10);
const sp = (s) => (/\d$/.test(s) ? s + ' ' : s); // 'ปี 2568' needs a space before the next Thai word

/** '2026-12-05' → '5 ธ.ค. 2569' (withYear false: '5 ธ.ค.'). */
export function thaiDate(ymd, withYear = true) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]}${withYear ? ' ' + be(y) : ''}`;
}

/**
 * The chosen period in words. period comes from makePeriod() (to is exclusive).
 * → { range: 'ตั้งแต่ 1 ธ.ค. ถึง 31 ธ.ค. 2569', versus: 'เทียบกับเดือนก่อน' }
 */
export function periodWords(period, today) {
  const last = dayBefore(period.to);
  const sameYear = period.from.slice(0, 4) === last.slice(0, 4);
  return {
    range: `ตั้งแต่ ${thaiDate(period.from, !sameYear)} ถึง ${thaiDate(last)}${last === today ? ' (วันนี้)' : ''}`,
    versus: 'เทียบกับ' + period.prevPhrase,
  };
}

/**
 * What is left in the period: money received minus money paid out (the same difference as cashStory().diff),
 * with the period before as a plain fact. received / spent: [{ d, v }].
 * → { baht, any, tone: 'ok' | 'warn' | '', say, before }
 */
export function netAnswer(received, spent, period) {
  const net = (from, to) => {
    const a = sumRange(received, from, to), b = sumRange(spent, from, to);
    return { baht: (satang(a.baht) - satang(b.baht)) / 100, any: a.count + b.count > 0 };
  };
  const cur = net(period.from, period.to), prev = net(period.prevFrom, period.prevTo);
  let say, tone = '';
  if (!cur.any) say = 'ยังไม่มีเงินเข้าหรือเงินออกในช่วงนี้';
  else if (cur.baht > 0) { say = 'เงินเข้ามากกว่าเงินออก'; tone = 'ok'; }
  else if (cur.baht < 0) { say = 'เงินออกมากกว่าเงินเข้า — ควรติดตาม'; tone = 'warn'; }
  else say = 'เงินเข้าเท่ากับเงินออก';
  const before = !prev.any ? `${sp(period.prevPhrase)}ไม่มีเงินเข้าหรือเงินออก`
    : prev.baht < 0 ? `${sp(period.prevPhrase)}ติดลบ ${plainMoney(-prev.baht)}`
    : `${sp(period.prevPhrase)}เหลือ ${plainMoney(prev.baht)}`;
  return { baht: cur.baht, any: cur.any, tone, say, before };
}

/**
 * What we still owe: recorded expenses that are not paid yet, VAT included
 * (the same sum as the "ค้างจ่าย" card on the expenses page). rows: [{ amount, vat_amount }].
 */
export function payables(rows) {
  let s = 0, n = 0;
  for (const r of rows) { s += satang(r.amount) + satang(r.vat_amount); n++; }
  return { baht: s / 100, count: n };
}

/** The label on a bar: the amount to the baht, in millions from one million up ('1.2 ล้าน'). No unit to look up elsewhere. */
export const barMoney = (v) => (Math.abs(v) >= 1e6 ? decimal(v / 1e6) + ' ล้าน' : count(Math.round(v)));

/** 'a · b · c' → ['a', 'b · c']: the first clause is the conclusion (a chart title), the rest is the detail under it. */
export function splitSay(say) {
  const i = String(say || '').indexOf(' · ');
  return i < 0 ? [say || '', ''] : [say.slice(0, i), say.slice(i + 3)];
}

/**
 * One follow-up line in words.
 * items: [{ late: boolean, baht?: number }] — only what needs attention (late, or due soon).
 * words: { late: 'ลูกค้าจ่ายช้ากว่ากำหนด', soon: 'ใบแจ้งหนี้ครบกำหนดจ่ายใน 7 วัน', unit: 'ใบ', money?: true, calm?: true }
 *   late / soon start the sentence; money adds the total; calm marks a line that is only "waiting" when nothing is late.
 * cut: the list was cut at the read limit, so the count is a minimum ('200+').
 * → { count, late, tone: 'danger' | 'warn' | 'info' | '', text, sub }   (count 0 → tone '' and no text)
 */
export function followLine(items, words, cut = false) {
  const n = items.length, lateItems = items.filter((r) => r.late), late = lateItems.length;
  if (!n) return { count: 0, late: 0, tone: '', text: '', sub: '' };
  const plus = cut ? '+' : '';
  const total = (list) => (words.money ? ` รวม ${plainMoney(list.reduce((s, r) => s + satang(r.baht), 0) / 100)}` : '');
  if (late) {
    const rest = n - late;
    return {
      count: n, late, tone: 'danger',
      text: `${words.late} ${count(late)}${rest ? '' : plus} ${words.unit}${total(lateItems)}`,
      sub: rest ? `และ${words.soon} อีก ${count(rest)}${plus} ${words.unit}` : '',
    };
  }
  return { count: n, late: 0, tone: words.calm ? 'info' : 'warn', text: `${words.soon} ${count(n)}${plus} ${words.unit}${total(items)}`, sub: '' };
}

const TONE_RANK = { danger: 0, warn: 1, info: 2 };
/** Lines in reading order: overdue first, then due soon, then waiting; the order they were defined in decides ties. */
export function followOrder(lines) {
  return lines.map((l, i) => [l, i]).sort((a, b) => (TONE_RANK[a[0].tone] ?? 9) - (TONE_RANK[b[0].tone] ?? 9) || a[1] - b[1]).map(([l]) => l);
}

/** Count every pending record, and sum only the rows that have a known value in baht. */
export function workflowTotals(rows, amountOf) {
  let cents = 0;
  let valued = 0;
  for (const row of rows) {
    const value = amount(amountOf(row));
    if (value === null) continue;
    cents += satang(value);
    valued++;
  }
  return { count: rows.length, baht: valued ? cents / 100 : null, valued };
}

/** Issued or part-paid invoices with a positive balance, matching the receivables list. */
export function workflowReceivables(rows) {
  const balances = rows.map((row) => satang(row.total) - satang(row.paid_amount)).filter((cents) => cents > 0);
  return workflowTotals(balances, (cents) => cents / 100);
}

const exactMoney = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Convert a plain date or an ISO timestamp into a 'YYYY-MM-DD' date in Bangkok (UTC+7), or '' when absent. */
export function bangkokDate(value) {
  const plain = dateKey(value);
  if (plain) return plain;
  const ms = Date.parse(String(value ?? ''));
  return Number.isFinite(ms) ? new Date(ms + 7 * 3600000).toISOString().slice(0, 10) : '';
}

function daysDiff(fromYmd, toYmd) {
  const a = Date.parse(fromYmd + 'T00:00:00Z'), b = Date.parse(toYmd + 'T00:00:00Z');
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86400000) : 0;
}

/** Format a foreign PO total in its own currency (whole numbers for integer JPY/KRW). */
export function formatForeignMoney(value, currency) {
  const n = amount(value);
  if (n === null) return '';
  const cur = String(currency || 'THB').trim().toUpperCase() || 'THB';
  if ((cur === 'JPY' || cur === 'KRW') && Number.isInteger(n)) return `${Math.round(n).toLocaleString('en-US')} ${cur}`;
  return `${exactMoney(n)} ${cur}`;
}

const FLOW_TONE = {
  quote: 'gray', won: 'green', closed: 'green', on_hold: 'amber', cancelled: 'red', lost: 'red', not_joined: 'gray',
};
const PROJECT_RANK = { active: 0, planning: 1, on_hold: 2 };
const flowFace = (row) => {
  const key = visibleFlowKey(row);
  return { key, label: key === 'closed' ? 'ปิดงาน' : (flowChoiceLabel(key) || key), tone: FLOW_TONE[key] || 'blue' };
};

/**
 * Card 1 ("สถานะโครงการ"): main count = running projects (planning + active) that are already won, sorted closest end_date first.
 * Paused (on_hold) projects are returned separately in `onHoldRows` so non-closed rows stay visible without inflating the running count.
 */
export function projectStatusOverview(rows, today) {
  const counts = { active: 0, planning: 0, onHold: 0, done: 0, cancelled: 0, notWon: 0 };
  const running = [], onHold = [];
  for (const r of rows || []) {
    const st = r?.status;
    // the owner (2026-12-10): this card is about jobs we already have; a job not submitted yet or still waiting
    // for the result is only counted aside
    if ((st === 'active' || st === 'planning') && projectStage(r).group === 'pipeline') { counts.notWon++; continue; }
    if (st === 'active') { counts.active++; running.push(r); }
    else if (st === 'planning') { counts.planning++; running.push(r); }
    else if (st === 'on_hold') { counts.onHold++; onHold.push(r); }
    else if (st === 'done') counts.done++;
    else if (st === 'cancelled') counts.cancelled++;
  }
  const decorate = (r) => {
    const st = r?.status;
    const face = flowFace(r);
    const end = dateKey(r?.end_date) || '';
    let dueText = '', late = false, soon = false;
    if (end) {
      const diff = daysDiff(today, end);
      if (diff < 0) { dueText = `เลยกำหนด ${count(-diff)} วัน`; late = true; }
      else if (diff === 0) { dueText = 'ครบกำหนดวันนี้'; soon = true; }
      else { dueText = `อีก ${count(diff)} วัน`; soon = diff <= 14; }
    }
    return {
      row: r, end, dueText, late, soon,
      statusKey: st === 'on_hold' ? 'on_hold' : face.key, statusLabel: face.label, statusTone: face.tone, sortStatus: st,
      baht: amount(r?.contract_value),
    };
  };
  const byDue = (a, b) => {
    if (Boolean(a.end) !== Boolean(b.end)) return a.end ? -1 : 1;
    if (a.end !== b.end) return a.end.localeCompare(b.end);
    const ra = PROJECT_RANK[a.sortStatus] ?? 9, rb = PROJECT_RANK[b.sortStatus] ?? 9;
    if (ra !== rb) return ra - rb;
    return String(a.row?.job_no || a.row?.code || '').localeCompare(String(b.row?.job_no || b.row?.code || ''), 'th', { numeric: true });
  };
  const runningRows = running.map(decorate).sort(byDue);
  const onHoldRows = onHold.map(decorate).sort(byDue);
  const runningTotals = workflowTotals(running, (r) => r?.contract_value);
  const flowOrder = STATIONS.map((s) => s.key);
  const runTally = new Map();
  for (const r of running) runTally.set(flowFace(r).key, (runTally.get(flowFace(r).key) || 0) + 1);
  const pills = [
    ...flowOrder.filter((k) => runTally.get(k)).map((k) => ({
      key: k, label: k === 'closed' ? 'ปิดงาน' : flowChoiceLabel(k), count: runTally.get(k), tone: FLOW_TONE[k] || 'blue',
    })),
    ...(counts.onHold ? [{ key: 'on_hold', label: 'พักไว้', count: counts.onHold, tone: 'amber' }] : []),
    ...(counts.done ? [{ key: 'done', label: 'ปิดงาน', count: counts.done, tone: 'green' }] : []),
    ...(counts.cancelled ? [{ key: 'cancelled', label: 'ยกเลิก', count: counts.cancelled, tone: 'red' }] : []),
  ];
  const say = !runningRows.length
    ? (counts.onHold ? `ไม่มีโครงการกำลังเดิน · พักไว้ ${count(counts.onHold)} โครงการ` : 'ตอนนี้ไม่มีโครงการที่กำลังเดิน')
    : flowOrder.filter((k) => runTally.get(k)).map((k) => `${k === 'closed' ? 'ปิดงาน' : flowChoiceLabel(k)} ${count(runTally.get(k))}`).join(' · ');
  const note = [
    runningTotals.baht != null ? (runningTotals.valued < runningRows.length ? 'มูลค่าที่ทราบ ' : 'มูลค่าสัญญา ') + plainMoney(runningTotals.baht) : '',
    counts.onHold ? `พักไว้ ${count(counts.onHold)}` : '',
    counts.notWon ? `ไม่นับ ${count(counts.notWon)} งานที่ยังไม่ได้งาน` : '',
  ].filter(Boolean).join(' · ');
  return { count: runningRows.length, unit: 'โครงการ', say, note, counts, pills, runningTotals, runningRows, onHoldRows };
}

/**
 * Card 2 ("ใบเสนอราคาที่ต้องทำ"): main count = waiting quotation requests + draft quotations,
 * matching the "เสนอราคา" station of home-workflow.js.
 */
export function todoQuotesOverview({ requests = [], drafts = [], showRequests = true, showDrafts = true, today }) {
  const reqInput = showRequests ? requests : [];
  const draftInput = showDrafts ? drafts : [];
  const requestRows = reqInput.map((r) => {
    const askedOn = bangkokDate(r?.sheet_received_at);
    const waitDays = askedOn && askedOn <= today ? daysDiff(askedOn, today) : 0;
    const waitText = !askedOn ? '' : waitDays === 0 ? 'วันนี้' : `รอ ${count(waitDays)} วัน`;
    const dueKey = dateKey(r?.due) || '';
    const dueRaw = String(r?.due || '').trim();
    const dueLate = Boolean(dueKey && dueKey < today);
    const requester = String(r?.contact || '').trim();
    const channel = String(r?.channel || '').trim();
    return { row: r, askedOn, waitDays, waitText, dueKey, dueRaw, dueLate, requester, channel };
  }).sort((a, b) => (a.askedOn || '9999').localeCompare(b.askedOn || '9999')
    || (a.dueKey || '9999').localeCompare(b.dueKey || '9999')
    || (Number(a.row?.sheet_row) || Infinity) - (Number(b.row?.sheet_row) || Infinity)
    || String(a.row?.id || '').localeCompare(String(b.row?.id || ''), 'th', { numeric: true }));

  const draftRows = draftInput.map((r) => ({
    row: r,
    docDate: documentDate(r) || bangkokDate(r?.created_at) || '',
    baht: amount(r?.total),
  })).sort((a, b) => (a.docDate || '9999').localeCompare(b.docDate || '9999')
    || String(a.row?.doc_no || '').localeCompare(String(b.row?.doc_no || ''), 'th', { numeric: true }));

  const draftTotals = workflowTotals(draftInput, (r) => r?.total);
  const totalCount = requestRows.length + draftRows.length;
  let say;
  if (!totalCount) say = 'ตอนนี้ไม่มีคำขอหรือใบเสนอราคาฉบับร่างค้างทำ';
  else if (showRequests && showDrafts) say = `คำขอรอทำ ${count(requestRows.length)} · ฉบับร่าง ${count(draftRows.length)} ใบ`;
  else if (showRequests) say = `คำขอใบเสนอราคารอทำ ${count(requestRows.length)} รายการ`;
  else say = `ใบเสนอราคาฉบับร่าง ${count(draftRows.length)} ใบ`;
  const note = showDrafts && draftTotals.baht != null
    ? (draftTotals.valued < draftRows.length ? 'ร่างรวมที่ทราบ ' : 'มูลค่าร่างรวม ') + exactMoney(draftTotals.baht) + ' บาท'
    : requestRows.length && requestRows[0].waitDays > 0 ? `รอนานสุด ${count(requestRows[0].waitDays)} วัน` : '';
  return { count: totalCount, unit: 'รายการ', say, note, requestRows, draftRows, draftTotals };
}

const PO_STATUS_LABEL = {
  draft: 'ฉบับร่าง',
  issued: 'ออกแล้ว · รอส่งผู้ขาย',
  sent: 'ส่งผู้ขายแล้ว · รอของ',
  ordered: 'สั่งซื้อแล้ว · รอของ',
  partial: 'รับของบางส่วน',
  received: 'รับของครบแล้ว',
  cancelled: 'ยกเลิก',
};
const SHIP_STATUS_LABEL = {
  booked: 'จองขนส่งแล้ว',
  in_transit: 'ระหว่างทาง',
  customs: 'ศุลกากร',
  arrived: 'ถึงปลายทางแล้ว',
  delivered: 'ส่งมอบแล้ว',
};

/**
 * Card 3 ("สถานะของต่างประเทศ"): main count = import POs waiting for goods (selectPurchaseOrderList('import-receive')),
 * matching "รอรับต่างประเทศ" in home-workflow.js, sorted oldest order date first.
 */
export function importOrdersOverview({ waiting = [], drafts = [], shipmentsByPo = new Map(), today }) {
  const getShips = (id) => (shipmentsByPo instanceof Map ? shipmentsByPo.get(id) : shipmentsByPo?.[id]) || [];
  const waitingTotals = workflowTotals(waiting, poBaht);
  const draftTotals = workflowTotals(drafts || [], poBaht);
  const rows = waiting.map((r) => {
    const ships = (r.shipments || getShips(r?.id)).filter((s) => s?.status !== 'cancelled');
    const st = poStations({ order: { ...r, purchase_type: 'import' }, shipments: ships, today });
    const activeShip = ships.find((s) => !['arrived', 'delivered'].includes(s.status)) || ships[0] || null;
    const docDate = dateKey(r?.doc_date) || '';
    const shipEta = dateKey(activeShip?.eta) || '';
    const expectedDate = dateKey(r?.expected_date) || shipEta || '';
    const late = Boolean(expectedDate && expectedDate < today);
    const lateDays = late ? daysDiff(expectedDate, today) : 0;
    const currency = String(r?.currency || 'THB').trim().toUpperCase() || 'THB';
    const foreignText = currency === 'THB' ? '' : formatForeignMoney(r?.total, currency);
    const baht = poBaht(r);
    const shipLabel = activeShip ? (SHIP_STATUS_LABEL[activeShip.status] || activeShip.status || '') : '';
    let stageText = st.currentName, stageTone = 'blue';
    if (st.currentKey === 'sent') { stageText = 'รอส่งผู้ขาย'; stageTone = 'gray'; }
    else if (st.currentKey === 'shipping') { stageText = shipLabel ? `ขนส่ง · ${shipLabel}` : 'รอข้อมูลขนส่ง'; stageTone = 'blue'; }
    else if (st.currentKey === 'customs') { stageText = 'ศุลกากร'; stageTone = 'amber'; }
    else if (st.currentKey === 'received') { stageText = r?.status === 'partial' ? 'รับบางส่วน · รอที่เหลือ' : 'ถึงแล้ว · รอตรวจรับ'; stageTone = 'amber'; }
    return {
      row: r, docDate, expectedDate, late, lateDays,
      currency, foreignText, baht,
      stageKey: st.currentKey, stageName: st.currentName, stageText, stageTone,
      statusLabel: PO_STATUS_LABEL[r?.status] || r?.status || '',
      shipRef: activeShip?.ref_no || '', shipLabel,
    };
  }).sort((a, b) => (a.docDate || '9999').localeCompare(b.docDate || '9999')
    || (a.expectedDate || '9999').localeCompare(b.expectedDate || '9999')
    || String(a.row?.doc_no || '').localeCompare(String(b.row?.doc_no || ''), 'th', { numeric: true }));

  const say = !rows.length
    ? 'ตอนนี้ไม่มีใบสั่งซื้อต่างประเทศที่รอรับของ'
    : waitingTotals.baht != null
      ? (waitingTotals.valued < rows.length ? 'รอรับของ · รวมที่ทราบ ' : 'รอรับของรวม ') + exactMoney(waitingTotals.baht) + ' บาท'
      : 'รอรับของ · ยังไม่ระบุอัตราแลกเปลี่ยน';
  const note = drafts == null ? '' : drafts.length
    ? `ฉบับร่างอีก ${count(drafts.length)} ใบ` + (draftTotals.baht != null ? ` (${plainMoney(draftTotals.baht)})` : '')
    : 'ไม่มีฉบับร่างค้าง';
  return { count: rows.length, unit: 'ใบ', say, note, rows, waitingTotals, draftCount: drafts?.length ?? null, draftTotals };
}

/**
 * Card 3 when the account sees "ติดตามสั่งของต่างประเทศ": the same jobs as that page (erp_import_jobs).
 * Main count = jobs still open (not arrived at the company, not cancelled), the number the page shows as "ทั้งหมด".
 * Phases: asking for prices (steps 1-3), ordered and paying (4-8), on the way (9-10).
 */
export function importJobsOverview({ jobs = [], today }) {
  const c = { open: 0, asking: 0, ordered: 0, shipping: 0, unconfirmed: 0, overdue: 0, arrived: 0, cancelled: 0 };
  for (const row of jobs || []) {
    const st = jobStatus(row);
    if (st.kind === 'cancelled') { c.cancelled++; continue; }
    if (st.done) { c.arrived++; continue; }
    c.open++;
    if (st.kind === 'unconfirmed') c.unconfirmed++;
    else if (st.step <= 3) c.asking++;
    else if (st.step <= 8) c.ordered++;
    else c.shipping++;
    if (isOverdue(row, today)) c.overdue++;
  }
  const say = !c.open ? 'ตอนนี้ไม่มีงานสั่งของต่างประเทศที่ค้างอยู่' : [
    c.asking ? `ขอราคา ${count(c.asking)}` : '',
    c.ordered ? `สั่งซื้อแล้ว ${count(c.ordered)}` : '',
    c.shipping ? `กำลังส่ง/ถึงไทย ${count(c.shipping)}` : '',
    c.unconfirmed ? `ยังไม่ยืนยันขั้น ${count(c.unconfirmed)}` : '',
  ].filter(Boolean).join(' · ');
  const note = [
    c.overdue ? `เลยวันนัดถัดไป ${count(c.overdue)} งาน` : '',
    c.arrived ? `ของถึงบริษัทแล้ว ${count(c.arrived)} งาน` : '',
  ].filter(Boolean).join(' · ') || (c.open ? 'ไม่มีงานที่เลยวันนัด' : '');
  return { count: c.open, unit: 'งาน', say, note, counts: c };
}

/**
 * Open jobs of the overseas tracker for the home dialog: not cancelled, not yet at the company.
 * Past appointments first, then the jobs nearest to arriving (highest step), then the earliest appointment.
 */
export function importJobRows({ jobs = [], today }) {
  const rows = [];
  for (const row of jobs || []) {
    const st = jobStatus(row);
    if (st.closed) continue;
    const nextDate = dateKey(row?.next_date) || '';
    const late = isOverdue(row, today);
    rows.push({
      row, status: st, nextDate, late,
      lateDays: late ? Math.round((Date.parse(today) - Date.parse(nextDate)) / 86400000) : 0,
      phase: st.kind === 'unconfirmed' ? 'unconfirmed' : st.step <= 3 ? 'asking' : st.step <= 8 ? 'ordered' : 'shipping',
    });
  }
  return rows.sort((a, b) => (b.late - a.late) || ((b.status.step || 0) - (a.status.step || 0))
    || (a.nextDate || '9999').localeCompare(b.nextDate || '9999')
    || String(a.row?.product ?? '').localeCompare(String(b.row?.product ?? ''), 'th', { numeric: true }));
}

/** Jobs already ordered whose goods are not at the company yet (steps 4-10): the "waiting for overseas goods" tile. */
export function importIncomingCount(jobs) {
  let n = 0;
  for (const row of jobs || []) {
    const st = jobStatus(row);
    if (st.kind === 'step' && !st.done && st.step >= 4) n++;
  }
  return n;
}

/* ---------------------------------------------------------------- the dialog of one "การไหลของงาน" tile */
const peekText = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'th', { numeric: true });
const peekDate = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || peekText(a.code || a.title, b.code || b.title);
const said = (...parts) => parts.map((x) => String(x ?? '').trim()).filter(Boolean).join(' · ');
const ageDays = (ymd, today) => (ymd && ymd <= today ? daysDiff(ymd, today) : null);
const ageWords = (days) => (days == null ? '' : days === 0 ? 'วันนี้' : `ค้างมา ${count(days)} วัน`);
function dueWords(ymd, today, lateWord = 'เลยกำหนด', none = '') {
  if (!ymd) return { text: none, late: false, days: null };
  const days = daysDiff(today, ymd);
  if (days < 0) return { text: `${lateWord} ${count(-days)} วัน`, late: true, days };
  return { text: days === 0 ? 'ครบกำหนดวันนี้' : `อีก ${count(days)} วัน`, late: false, days };
}
const oldest = (items, unit) => {
  const ages = items.map((x) => x.days).filter((d) => d != null);
  const max = ages.length ? Math.max(...ages) : null;
  return [['เก่าสุด', max == null ? '—' : ageWords(max)], ['ค้างเกิน 30 วัน', `${count(ages.filter((d) => d > 30).length)} ${unit}`]];
};
const sumOf = (items) => {
  let cents = 0, valued = 0;
  for (const x of items) if (x.baht != null) { cents += satang(x.baht); valued++; }
  return valued ? exactMoney(cents / 100) + ' บาท' : '';
};
const tallyLine = (label, items, unit, money) => [label, said(`${count(items.length)} ${unit}`, money && items.length ? sumOf(items) : '')];

const PEEK_KINDS = {
  // quotation requests nobody has answered yet: the longest wait first (the order of todoQuotesOverview)
  requests(rows, { today }) {
    const items = todoQuotesOverview({ requests: rows, showDrafts: false, today }).requestRows.map((x) => ({
      id: x.row.id, title: String(x.row.product || '').trim() || '—', party: String(x.row.customer || '').trim() || '—',
      baht: null, date: x.askedOn, when: said(x.waitText, x.dueRaw ? 'กำหนด ' + x.dueRaw : ''), late: x.dueLate, days: x.askedOn ? x.waitDays : null,
    }));
    const waits = items.map((x) => x.days).filter((d) => d != null);
    return { items, heading: 'ค้างนานแค่ไหน', lines: [
      ['รอนานสุด', waits.length ? `${count(Math.max(...waits))} วัน` : '—'],
      ['เลยกำหนดที่ขอไว้', `${count(items.filter((x) => x.late).length)} รายการ`],
      ['ไม่ทราบวันที่ขอ', `${count(items.length - waits.length)} รายการ`]] };
  },
  drafts(rows, { today, unit, partyOf }) {
    const items = rows.map((r) => {
      const date = documentDate(r) || bangkokDate(r?.created_at) || '', days = ageDays(date, today);
      return { id: r.id, title: r.doc_no || 'ยังไม่มีเลขที่', code: r.doc_no || '', party: partyOf(r) || '—', note: String(r.title || '').trim(),
        baht: amount(r?.total), date, when: ageWords(days), late: false, days };
    }).sort(peekDate);
    return { items, heading: 'ค้างนานแค่ไหน', lines: [...oldest(items, unit), ['ยังไม่ใส่ยอด', `${count(items.filter((x) => x.baht == null).length)} ${unit}`]] };
  },
  projects(rows, { today, money, won }) {
    const items = rows.map((r) => {
      const date = dateKey(r?.end_date) || '', due = dueWords(date, today, 'เลยวันสิ้นสุด', 'ไม่ระบุวันสิ้นสุด');
      return { id: r.id, title: String(r.name || '').trim() || '—', code: r.job_no ? 'งาน ' + r.job_no : r.code || '',
        party: r.customer?.name || r.dept_name || '—', baht: amount(r?.contract_value), date, when: due.text, late: due.late, face: flowFace(r).label };
    }).sort(peekDate);
    const tail = [tallyLine('เลยวันสิ้นสุด', items.filter((x) => x.late), 'โครงการ', money), ['ไม่ระบุวันสิ้นสุด', `${count(items.filter((x) => !x.date).length)} โครงการ`]];
    if (won) {
      const top = items.filter((x) => x.baht != null).sort((a, b) => b.baht - a.baht)[0];
      return { items, heading: 'ควรรู้', lines: [...tail, ...(money ? [['มูลค่าสูงสุด', top ? said(top.title, exactMoney(top.baht) + ' บาท') : '—']] : [])] };
    }
    const faces = dialogGroups(items, (x) => x.face);
    return { items, heading: 'แยกตามสถานะ', lines: [...[...faces].map(([face, list]) => tallyLine(face || '—', list, 'โครงการ', money)), ...tail] };
  },
  // draft purchase orders, split by the currency they are written in
  poDrafts(rows, { today, money }) {
    const items = rows.map((r) => poItem(r, today, documentDate(r) || '', null));
    items.sort(peekDate);
    return { items, heading: 'แยกตามสกุลเงิน', lines: currencyLines(rows, money) };
  },
  // purchase orders whose goods have not all arrived: past the expected day first
  poWaiting(rows, { today }) {
    const items = rows.map((r) => poItem(r, today, dateKey(r?.expected_date) || '', 'เลยกำหนดรับ')).sort(peekDate);
    const by = dialogGroups(rows, (r) => r.status);
    return { items, heading: 'แยกตามสถานะ', lines: [
      ...Object.keys(PO_STATUS_LABEL).filter((k) => by.has(k)).map((k) => [PO_STATUS_LABEL[k], `${count(by.get(k).length)} ใบ`]),
      ['เลยกำหนดรับของ', `${count(items.filter((x) => x.late).length)} ใบ`],
      ['ไม่กำหนดวันรับของ', `${count(items.filter((x) => !x.date).length)} ใบ`]] };
  },
  // the tracker's jobs already ordered (steps 4-10), the same jobs importIncomingCount() counts
  importJobs(rows, { today }) {
    const items = importJobRows({ jobs: rows, today }).filter((x) => x.status.kind === 'step' && x.status.step >= 4).map((x) => ({
      id: x.row.id, title: String(x.row.product || '').trim() || '—', code: x.row.ref_no || (x.row.job_no ? 'งาน ' + x.row.job_no : ''),
      party: String(x.row.maker || '').trim() || '—', baht: null, date: x.nextDate, step: x.status.step,
      note: `ขั้น ${x.status.step}/${LAST_STEP} ${STEPS[x.status.step - 1].name}`,
      when: x.late ? `เลยวันนัด ${count(x.lateDays)} วัน` : dueWords(x.nextDate, today, '', 'ไม่มีวันนัดถัดไป').text.replace('ครบกำหนดวันนี้', 'นัดวันนี้'), late: x.late,
    }));
    const by = dialogGroups(items, (x) => x.step);
    return { items, heading: 'แยกตามขั้น', lines: [
      ...STEPS.filter((s) => by.has(s.no)).map((s) => [`ขั้น ${s.no} ${s.name}`, `${count(by.get(s.no).length)} งาน`]),
      ['เลยวันนัดถัดไป', `${count(items.filter((x) => x.late).length)} งาน`]] };
  },
  milestones(rows, { today, money }) {
    const items = rows.map((r) => {
      const date = dateKey(r?.due_date) || '', due = dueWords(date, today, 'เลยกำหนดส่งมอบ', 'ไม่กำหนดวันส่งมอบ');
      return { id: r.id, projectId: r.project_id, title: said(r.seq != null ? 'งวดที่ ' + r.seq : '', r.title) || '—', party: said(r.project?.code, r.project?.name) || '—',
        baht: amount(r?.amount), date, when: due.text, late: due.late, days: due.days };
    }).sort(peekDate);
    return { items, heading: 'กำหนดส่งมอบ', lines: [
      tallyLine('เลยกำหนดส่งมอบ', items.filter((x) => x.late), 'งวด', money),
      tallyLine('ต้องส่งมอบใน 14 วัน', items.filter((x) => !x.late && x.days != null && x.days <= 14), 'งวด', money),
      ['ไม่กำหนดวันส่งมอบ', `${count(items.filter((x) => !x.date).length)} งวด`]] };
  },
  // bank guarantees not returned yet: the letters past their end date first, then the ones ending soonest
  guarantees(rows, { today, money }) {
    const items = rows.map((r) => {
      const date = dateKey(r?.end_date) || '', due = dueWords(date, today, 'เลยกำหนดรับคืน', 'ไม่ระบุวันสิ้นสุด');
      return { id: r.id, title: String(r.subject || '').trim() || r.letter_no || '—', code: r.letter_no || '', party: r.company_code || '—',
        baht: amount(r?.guarantee_amount), date, when: due.text, late: due.late, days: due.days };
    }).sort(peekDate);
    const soon = (x) => !x.late && x.days != null && x.days <= 90;
    return { items, heading: 'แยกตามวันสิ้นสุด', lines: [
      tallyLine('เลยกำหนดรับคืน', items.filter((x) => x.late), 'ฉบับ', money),
      tallyLine('ครบกำหนดใน 90 วัน', items.filter(soon), 'ฉบับ', money),
      tallyLine('ยังไม่ถึงกำหนด', items.filter((x) => x.days != null && x.days > 90), 'ฉบับ', money),
      tallyLine('ไม่ระบุวันสิ้นสุด', items.filter((x) => !x.date), 'ฉบับ', money)] };
  },
  // payment register: the jobs workflowReceivables() counts (a balance above zero), the largest balance first
  receivables(rows, { money }) {
    const items = rows.map((r) => {
      const left = satang(r.total) - satang(r.paid_amount), part = satang(r.paid_amount) > 0;
      return { id: r.id, projectId: r.project_id || null, title: String(r.item || '').trim() || '—', code: r.job_no ? 'งาน ' + r.job_no : '',
        party: String(r.agency || r.division || '').trim() || '—', baht: left / 100, date: '', when: part ? 'รับบางส่วนแล้ว' : 'ยังไม่ได้รับเงิน', late: false, part };
    }).filter((x) => x.baht > 0).sort((a, b) => b.baht - a.baht || peekText(a.code || a.title, b.code || b.title));
    const top = items[0];
    return { items, heading: 'ควรรู้', lines: [
      ...(money ? [['ค้างมากสุด', top ? said(top.title, exactMoney(top.baht) + ' บาท') : '—']] : []),
      tallyLine('ยังไม่ได้รับเงินเลย', items.filter((x) => !x.part), 'งาน', money),
      tallyLine('รับบางส่วนแล้ว', items.filter((x) => x.part), 'งาน', money)] };
  },
};

function poItem(r, today, date, lateWord) {
  const currency = String(r?.currency || 'THB').trim().toUpperCase() || 'THB';
  const due = lateWord ? dueWords(date, today, lateWord, 'ไม่กำหนดวันรับของ') : null, days = lateWord ? null : ageDays(date, today);
  return { id: r.id, title: r.doc_no || 'ยังไม่มีเลขที่', code: r.doc_no || '', party: r.supplier?.name || String(r.vendor_name || '').trim() || '—',
    baht: poBaht(r), foreign: currency === 'THB' ? '' : formatForeignMoney(r?.total, currency),
    date, when: due ? due.text : ageWords(days), late: due ? due.late : false, days };
}

function currencyLines(rows, money) {
  const by = dialogGroups(rows, (r) => String(r?.currency || 'THB').trim().toUpperCase() || 'THB');
  return [...by].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([currency, list]) => {
    const known = list.map((r) => amount(r?.total)).filter((v) => v !== null);
    const sum = known.reduce((s, v) => s + satang(v), 0) / 100;
    return [currency === 'THB' ? 'บาท (THB)' : currency, said(`${count(list.length)} ใบ`, money && known.length ? formatForeignMoney(sum, currency) : '',
      money && known.length < list.length ? `ไม่ทราบยอด ${count(list.length - known.length)} ใบ` : '')];
  });
}

/**
 * The rows and the split a workflow tile shows when it is opened. kind: a key of PEEK_KINDS; rows: what the tile's own
 * selector returned, with the fields to show. options: { today, money, limit, … }. money false (the tile shows no sum)
 * keeps every amount out of the answer.
 * → { count, items: [{ id, title, code, party, note, baht, foreign, date, when, late }], more, heading, lines: [[label, text]] }
 *   items: the first `limit` to look at (oldest or overdue first); more: how many are left out.
 */
export function workflowPeek(kind, rows, { limit = 8, ...options } = {}) {
  const made = PEEK_KINDS[kind](rows || [], options);
  const items = options.money === false ? made.items.map((x) => ({ ...x, baht: null, foreign: '' })) : made.items;
  return { count: items.length, items: items.slice(0, limit), more: Math.max(0, items.length - limit), heading: made.heading, lines: made.lines };
}

/** The top of that dialog, from the tile's own answer: the sum it shows and how many rows that sum leaves out. */
export function workflowPeekFacts(summary, { unit, amountLabel } = {}) {
  if (!summary || summary.baht == null) return [];
  const missing = summary.count - summary.valued;
  return [[missing > 0 ? 'รวมที่ทราบ' : amountLabel || 'รวม', exactMoney(summary.baht) + ' บาท'],
    ...(missing > 0 ? [['ไม่ทราบยอด (ไม่รวม)', `${count(missing)} ${unit}`]] : [])];
}

// Empty elapsed months are zero; a future month has no observation or comparison.
export function quoteChartMonths(story) {
  const observed=story.values.map((value,i)=>story.future[i]?null:value);
  const peak=Math.max(0,...observed);
  return observed.map((value,i)=>{
    const prior=observed[i-1];
    return {label:story.labels[i],net:value,count:story.counts[i],peak:value>0 && value===peak,
      change:value==null || prior==null || prior===0?null:(value-prior)/Math.abs(prior)*100};
  });
}

/* ---------------------------------------------------------------- "กราฟสรุป": projects by fiscal year and stage */
const STAGE_COLUMN = { pipeline: 'ยังไม่ได้งาน', won: 'รอส่ง/รอเก็บเงิน', paid: 'รับเงินแล้ว', closed: 'ปิดงานแล้ว' };
const yearWord = (year) => (year == null ? 'ไม่ระบุปีงบ' : `ปีงบ ${year}`);

/** The two-digit fiscal year a calendar day falls in (Thai fiscal year: October to September). '2026-12-10' → 70. */
export function fiscalYearOf(ymd) {
  const [y, m] = String(ymd || '').split('-').map(Number);
  return y && m ? (y + 543 + (m >= 10 ? 1 : 0)) % 100 : null;
}

/**
 * The project chart of the overview. rows: erp_projects { status, bid_result, sheet_stage, fiscal_year,
 * fiscal_year_label, contract_value }. The amount is contract_value as stored: for a job of the "งานงบ" sheet that is
 * the winning price, else the budget total (the import's rule), so it is called "มูลค่าสัญญา/งบประมาณ".
 * Jobs that were lost, not joined or cancelled are left out of every sum and only counted (stopped).
 * focusYear: the fiscal year the sentence is about (the period chosen on the page); when no project has that year,
 * the year with the most projects is used instead.
 * → { empty, count, baht, stopped, unvalued, years: [{ year, label, count, baht, groups: { pipeline: { count, baht }, … } }],
 *     columns: [{ key, year, group, label, sub, net, count, peak, description, route }], focus, say }
 *   route: where the project list shows the same projects (stageRoute()).
 */
export function projectSummary(rows, { focusYear = null } = {}) {
  const byYear = new Map();
  let stopped = 0, unvalued = 0, total = 0, sum = 0;
  for (const r of rows || []) {
    const at = projectStage(r);
    if (at.group === 'stopped') { stopped += 1; continue; }
    const year = projectYear(r), baht = amount(r?.contract_value) ?? 0;
    if (!baht) unvalued += 1;
    const y = byYear.get(year) || byYear.set(year, { year, label: yearWord(year), count: 0, satang: 0, groups: {} }).get(year);
    const g = y.groups[at.group] || (y.groups[at.group] = { count: 0, satang: 0 });
    y.count += 1; g.count += 1; total += 1;
    y.satang += satang(baht); g.satang += satang(baht); sum += satang(baht);
  }
  const years = [...byYear.values()].sort((a, b) => (a.year == null) - (b.year == null) || a.year - b.year)
    .map((y) => ({ year: y.year, label: y.label, count: y.count, baht: y.satang / 100,
      groups: Object.fromEntries(Object.entries(y.groups).map(([k, g]) => [k, { count: g.count, baht: g.satang / 100 }])) }));
  const columns = years.flatMap((y) => STAGE_GROUPS.filter((g) => y.groups[g.key]).map((g) => {
    const cell = y.groups[g.key];
    return { key: `${y.year ?? 'none'}-${g.key}`, year: y.year, group: g.key, label: STAGE_COLUMN[g.key], sub: `${y.label} · ${count(cell.count)} งาน`,
      net: cell.baht, count: cell.count, peak: false,
      description: `${y.label} · ${g.label} (${g.hint}) · ${count(cell.count)} โครงการ · ${money2(cell.baht)} บาท`,
      route: stageRoute({ year: y.year ?? 'none', group: g.key }) };
  }));
  const top = Math.max(0, ...columns.map((c) => c.net));
  for (const c of columns) c.peak = top > 0 && c.net === top;
  const focus = years.find((y) => y.year != null && y.year === focusYear)
    || [...years].sort((a, b) => b.count - a.count || (b.year ?? 0) - (a.year ?? 0))[0] || null;
  const part = (key, word) => (focus?.groups[key] ? `${word} ${plainMoney(focus.groups[key].baht)} (${count(focus.groups[key].count)} โครงการ)` : '');
  const say = !focus ? 'ยังไม่มีโครงการ'
    : [`${focus.label} มี ${count(focus.count)} โครงการ มูลค่า ${plainMoney(focus.baht)}`.replace(/^ไม่ระบุปีงบ มี/, "โครงการที่ไม่ระบุปีงบมี"),
      part('paid', 'รับเงินแล้ว') || 'ยังไม่มีงานที่รับเงินแล้ว', part('won', 'ได้งานแล้วรอส่งหรือรอเก็บเงิน'), part('pipeline', 'ยังไม่ได้งาน'),
      part('closed', 'ปิดงานแล้ว')].filter(Boolean).join(' · ');
  const more = [years.length > 1 ? `รวมทุกปีงบ ${count(total)} โครงการ ${plainMoney(sum / 100)}` : '',
    stopped ? `ไม่นับงานที่ไม่ได้หรือยกเลิก ${count(stopped)} โครงการ` : '',
    unvalued ? `มี ${count(unvalued)} โครงการที่ยังไม่ระบุมูลค่า` : ''].filter(Boolean).join(' · ');
  return { empty: !total, count: total, baht: sum / 100, stopped, unvalued, years, columns, focus, say, more };
}

/**
 * The stage donut beside it: projects per stage of PROJECT_STAGES (all years, as of today), in the order of the work.
 * → { pills: [{ key, label, count, baht, group, route }], say, empty }   pills hold only stages that have projects.
 */
export function projectStageOverview(rows) {
  const tally = new Map();
  for (const r of rows || []) {
    const at = projectStage(r);
    const t = tally.get(at.key) || tally.set(at.key, { count: 0, satang: 0 }).get(at.key);
    t.count += 1; t.satang += satang(amount(r?.contract_value) ?? 0);
  }
  const pills = PROJECT_STAGES.filter((s) => tally.has(s.key)).map((s) => ({ key: s.key, label: s.label, group: s.group,
    count: tally.get(s.key).count, baht: tally.get(s.key).satang / 100, route: stageRoute({ stage: s.key }) }));
  const live = pills.filter((p) => p.group !== 'stopped');
  const most = [...live].sort((a, b) => b.count - a.count)[0];
  const n = live.reduce((s, p) => s + p.count, 0);
  const say = !most ? 'ยังไม่มีโครงการ'
    : `${most.label}มากที่สุด ${count(most.count)} จาก ${count(n)} โครงการ` + (live.length > 1 ? ' · ' + live.filter((p) => p !== most).map((p) => `${p.label} ${count(p.count)}`).join(' · ') : '');
  return { pills, say, empty: !pills.length };
}

/**
 * The project chart of the overview, per customer. rows: erp_projects { status, bid_result, sheet_stage, fiscal_year,
 * fiscal_year_label, contract_value, customer_id, customer: { name }, dept_code, dept_name }. Who the customer is:
 * customerOf() (linked customer, else department, else division, else "ไม่ระบุลูกค้า"). Amount and exclusions are those
 * of projectSummary(): contract_value as stored; jobs lost, not joined or cancelled are in no sum.
 * focusYear: the fiscal year counted (the period chosen on the page). allYears: count every year instead. When no
 * project has the focus year, every year is counted and fellBack says so.
 * → { empty, allYears, fellBack, year, yearLabel, customers, count, baht, say, note, more,
 *     bars: [{ key, kind, label, baht, count, groups: { pipeline, won, done: { count, baht } }, sub, description, route }] }
 *   bars: the `top` customers by value, then "อื่น ๆ (n ราย)" (kind 'others') and last the jobs without a customer.
 *   route: the project list with the same projects (stageRoute()); "อื่น ๆ" opens the year only.
 */
export function projectCustomerSummary(rows, { focusYear = null, allYears = false, top = 10 } = {}) {
  const live = (rows || []).filter((r) => projectStage(r).group !== 'stopped');
  const stopped = (rows || []).length - live.length;
  const ofYear = live.filter((r) => projectYear(r) === focusYear && focusYear != null);
  const fellBack = !allYears && !ofYear.length && live.length > 0;
  const all = allYears || fellBack;
  const used = all ? live : ofYear;
  const year = all ? null : focusYear, yearLabel = all ? 'ทุกปีงบ' : yearWord(focusYear);
  const SPLIT = { pipeline: 'pipeline', won: 'won', paid: 'done', closed: 'done' };
  const blank = () => ({ count: 0, satang: 0, groups: { pipeline: { count: 0, satang: 0 }, won: { count: 0, satang: 0 }, done: { count: 0, satang: 0 } } });
  const add = (t, r) => {
    const s = satang(amount(r?.contract_value) ?? 0), g = t.groups[SPLIT[projectStage(r).group] || 'won'];
    t.count += 1; t.satang += s; g.count += 1; g.satang += s;
  };
  const by = new Map(), sum = blank();
  for (const r of used) {
    const who = customerOf(r), id = who.kind + ':' + who.key;
    const t = by.get(id) || by.set(id, { who, ...blank() }).get(id);
    if (who.kind === 'customer' && who.label !== 'ลูกค้า (ไม่มีชื่อ)') t.who = who; // keep a row that carries the name
    add(t, r); add(sum, r);
  }
  const WORDS = [['pipeline', 'ยังไม่ได้งาน'], ['won', 'ได้งาน รอส่ง/รอเก็บเงิน'], ['done', 'รับเงินแล้ว/ปิดงาน']];
  const SHORT = { pipeline: 'ยังไม่ได้', won: 'ได้งาน', done: 'รับเงิน/ปิด' };
  const ONE = { pipeline: 'ยังไม่ได้งาน', won: 'ได้งานแล้ว', done: 'รับเงิน/ปิดงานแล้ว' };
  const bar = (t, key, kind, label, route) => {
    const groups = Object.fromEntries(Object.entries(t.groups).map(([k, g]) => [k, { count: g.count, baht: g.satang / 100 }]));
    const parts = WORDS.filter(([k]) => groups[k].count);
    return { key, kind, label, baht: t.satang / 100, count: t.count, groups, route,
      sub: `${count(t.count)} งาน` + (parts.length > 1 ? ' · ' + parts.map(([k]) => `${SHORT[k]} ${count(groups[k].count)}`).join(' · ') : parts.length ? ' · ' + ONE[parts[0][0]] : ''),
      description: `${label} · ${yearLabel} · ${count(t.count)} โครงการ · ${money2(t.satang / 100)} บาท · `
        + parts.map(([k, word]) => `${word} ${money2(groups[k].baht)} บาท (${count(groups[k].count)})`).join(' · ') };
  };
  const ranked = [...by.values()].sort((a, b) => b.satang - a.satang || b.count - a.count || a.who.label.localeCompare(b.who.label, 'th'));
  const named = ranked.filter((t) => t.who.kind !== 'none'), nobody = ranked.find((t) => t.who.kind === 'none');
  const bars = named.slice(0, top).map((t) => bar(t, t.who.kind + ':' + t.who.key, t.who.kind, t.who.label, stageRoute({ year, who: t.who, live: true })));
  const rest = named.slice(top);
  if (rest.length) {
    const t = blank();
    for (const x of rest) { t.count += x.count; t.satang += x.satang; for (const k of Object.keys(t.groups)) { t.groups[k].count += x.groups[k].count; t.groups[k].satang += x.groups[k].satang; } }
    bars.push(bar(t, 'others', 'others', `อื่น ๆ (${count(rest.length)} ราย)`, stageRoute({ year })));
  }
  if (nobody) bars.push(bar(nobody, 'none:', 'none', nobody.who.label, stageRoute({ year, who: nobody.who, live: true })));
  const first = named[0];
  const say = !used.length ? 'ยังไม่มีโครงการ'
    : (first ? `${yearLabel} ลูกค้ามูลค่าสูงสุดคือ ${first.who.label} ${plainMoney(first.satang / 100)} (${count(first.count)} โครงการ)` : `${yearLabel} ยังไม่มีโครงการที่ระบุลูกค้า`)
      + ` · รวม ${count(named.length)} ราย ${count(sum.count)} โครงการ ${plainMoney(sum.satang / 100)}`;
  const note = fellBack ? `${yearWord(focusYear)} ยังไม่มีโครงการ จึงแสดงทุกปีงบ` : '';
  const more = [stopped ? `ไม่นับงานที่ไม่ได้หรือยกเลิก ${count(stopped)} โครงการ (ทุกปีงบ)` : '',
    nobody ? `มี ${count(nobody.count)} โครงการที่ไม่ระบุลูกค้า อยู่แท่งท้ายสุด` : ''].filter(Boolean).join(' · ');
  return { empty: !live.length, allYears: all, fellBack, year, yearLabel, customers: named.length, count: sum.count, baht: sum.satang / 100, say, note, more, bars };
}

// Keep each group's rows in the same order as the full (already sorted) list.
export function dialogGroups(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}
