// Overseas order tracker ("ติดตามสั่งของต่างประเทศ", table erp_import_jobs, migration 0041): the rules of the page.
// Pure functions only (no DOM, no network), so node can test them: erp/import-tracking.test.mjs.
// The importer (supabase/import/import_tracking_import.mjs) reads the same list of steps from here.
import { poBaht } from './report-values.js';

/** The 11 fixed steps of an overseas order, in the owner's own words. Never renumber: the number is stored. */
export const STEPS = [
  { no: 1, name: 'รับคำขอจากกลุ่ม Quo', hint: 'รับคำขอจากกลุ่ม Quo ในบริษัท' },
  { no: 2, name: 'ขอใบเสนอราคา', hint: 'ขอและติดตามใบเสนอราคาจากผู้ผลิต รวมขณะรอเราพิจารณา' },
  { no: 3, name: 'ขอหนังสือตัวแทน', hint: 'ขอหนังสือตัวแทนจากผู้ผลิต' },
  { no: 4, name: 'สั่งซื้อ (ออก PO)', hint: 'ออกและส่ง PO ให้ผู้ผลิต' },
  { no: 5, name: 'ชำระมัดจำ (Deposit)', hint: 'โอนมัดจำก่อนผู้ผลิตสั่งผลิต' },
  { no: 6, name: 'ผู้ผลิตดำเนินการ', hint: 'ผู้ผลิตยืนยันสินค้าหรือเตรียมพร้อมส่ง' },
  { no: 7, name: 'Follow Up', hint: 'ตามสถานะหลังผู้ผลิตดำเนินการ' },
  { no: 8, name: 'ชำระส่วนที่เหลือ (Balance)', hint: 'ชำระยอดคงเหลือก่อนจัดส่ง' },
  { no: 9, name: 'จัดส่งสินค้า', hint: 'ผู้ผลิตจัดส่งสินค้า' },
  { no: 10, name: 'ของถึงไทย / ติดต่อ Shipping', hint: 'ของถึงไทย ต้องติดต่อชิปปิ้งออกของ' },
  { no: 11, name: 'ของถึงบริษัท', hint: 'ของถึงบริษัท งานเสร็จ' },
];
export const LAST_STEP = STEPS.length;
export const UNCONFIRMED = 'ยังไม่ยืนยัน';
export const CANCELLED = 'ยกเลิก';

const text = (value) => String(value ?? '').trim();
const ymd = (value) => { const s = text(value).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; };

export const stepName = (no) => STEPS[Number(no) - 1]?.name || '';
/** '9 จัดส่งสินค้า': the way the sheet writes the current step. */
export const stepLabel = (no) => (stepName(no) ? `${Number(no)} ${stepName(no)}` : '');
/** Column that holds the date a job passed step `no`. */
export const stepDateKey = (no) => `step${Number(no)}_date`;
export const stepDate = (row, no) => ymd(row?.[stepDateKey(no)]);

/**
 * Where a job stands. kind: 'step' (step 1-11), 'unconfirmed' (nobody confirmed the step: never guessed)
 * or 'cancelled'. done = arrived at the company (step 11). closed = done or cancelled: hidden by default.
 */
export function jobStatus(row) {
  const step = Number(row?.step) >= 1 && Number(row?.step) <= LAST_STEP ? Number(row.step) : null;
  if (row?.state === 'cancelled') {
    const reason = text(row.cancel_reason);
    return { kind: 'cancelled', key: 'cancelled', step, label: CANCELLED, detail: reason, tone: 'red', done: false, closed: true };
  }
  if (row?.state === 'unconfirmed' || !step) {
    return { kind: 'unconfirmed', key: 'unconfirmed', step: null, label: UNCONFIRMED, detail: '', tone: 'amber', done: false, closed: false };
  }
  const done = step === LAST_STEP;
  return { kind: 'step', key: String(step), step, label: stepLabel(step), detail: STEPS[step - 1].hint, tone: done ? 'green' : 'blue', done, closed: done };
}

/**
 * The 11 steps of one job for the dot strip and the timeline. mark:
 *   'done'    passed, with its date
 *   'current' the step the job is at now
 *   'skipped' an earlier step without a date: the sheet skips steps, this is not an error
 *   'todo'    not reached yet (or, for a job without a confirmed step, not recorded)
 * A later step that carries a date (the job was moved back) stays 'done': the date is a fact.
 */
export function progress(row) {
  const status = jobStatus(row);
  const at = status.kind === 'step' ? status.step : status.kind === 'cancelled' ? status.step : null;
  return STEPS.map((s) => {
    const date = stepDate(row, s.no);
    let mark;
    if (status.kind === 'step' && s.no === at) mark = 'current';
    else if (date) mark = 'done';
    else if (at && s.no < at) mark = 'skipped';
    else if (status.kind === 'cancelled' && at && s.no === at) mark = 'skipped';
    else mark = 'todo';
    return { ...s, date, mark };
  });
}

/**
 * Counts for the summary above the timeline, from the same marks as progress().
 *   passed  steps that carry a date (the finished last step counts as passed)
 *   skipped earlier steps without a date (the step a cancelled job stopped at is not one of them)
 *   left    steps not reached yet
 */
export function progressCount(row) {
  const status = jobStatus(row);
  const marks = progress(row);
  const count = (mark) => marks.filter((m) => m.mark === mark).length;
  const stop = status.kind === 'cancelled' && status.step && !stepDate(row, status.step) ? 1 : 0;
  return {
    kind: status.kind, step: status.step, total: LAST_STEP, done: status.done,
    passed: count('done') + (status.done ? 1 : 0), skipped: count('skipped') - stop, left: count('todo'),
  };
}

/** Day of the last change: a change made in the ERP wins over the date written in the sheet. */
export function lastUpdate(row) {
  const erp = row?.updated_by ? ymdLocal(row.updated_at) : '';
  const sheet = ymd(row?.sheet_updated);
  if (erp && sheet) return erp > sheet ? erp : sheet;
  return erp || sheet || ymdLocal(row?.updated_at) || ymdLocal(row?.created_at);
}
// timestamps are stored in UTC; the day the user means is the day in Thailand (UTC+7)
function ymdLocal(value) {
  const s = text(value);
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t + 7 * 3600 * 1000).toISOString().slice(0, 10) : '';
}

/** The next appointment has passed and the job is still open. */
export function isOverdue(row, today) {
  const next = ymd(row?.next_date);
  return Boolean(next && today && next < today && !jobStatus(row).closed);
}

/** The contract delivery date has passed and the goods are not at the company yet. */
export function isPastContract(row, today) {
  const due = ymd(row?.contract_due);
  return Boolean(due && today && due < today && !jobStatus(row).closed);
}

/** A long note of the sheet: " | " separates entries; one entry per line on screen. */
export function noteLines(note) {
  return String(note ?? '').split(/\s*\|\s*|\r?\n/).map((s) => s.trim()).filter(Boolean);
}

/** Counts for the chips at the top: every step, not confirmed, cancelled, all, and what the default view shows. */
export function chipCounts(rows) {
  const out = { all: 0, open: 0, unconfirmed: 0, cancelled: 0 };
  for (const s of STEPS) out[s.no] = 0;
  for (const row of rows || []) {
    const status = jobStatus(row);
    out.all++;
    out[status.key]++;
    if (!status.closed) out.open++;
  }
  return out;
}

export const SEARCH_KEYS = ['product', 'maker', 'ref_no', 'job_no', 'tracking'];

/**
 * The rows the list shows. chip: '' (all) | '1'…'11' | 'unconfirmed' | 'cancelled'.
 * Finished (step 11) and cancelled jobs are hidden unless showClosed, or the chip asks for exactly them.
 */
export function filterJobs(rows, { chip = '', showClosed = false, q = '' } = {}) {
  const term = text(q).toLowerCase();
  return (rows || []).filter((row) => {
    const status = jobStatus(row);
    if (chip && status.key !== String(chip)) return false;
    if (!chip && !showClosed && status.closed) return false;
    return !term || SEARCH_KEYS.some((key) => text(row[key]).toLowerCase().includes(term));
  });
}

/** Newest change first; equal days keep the product names in order. */
export function sortJobs(rows) {
  return [...(rows || [])].sort((a, b) => {
    const x = lastUpdate(a), y = lastUpdate(b);
    if (x !== y) return x < y ? 1 : -1;
    return text(a.product).localeCompare(text(b.product), 'th', { numeric: true });
  });
}

/** Purchase orders that count for the cost: not in the trash, not cancelled. */
export function liveOrders(orders) {
  return (orders || []).filter((o) => o && !o.deleted_at && o.status !== 'cancelled');
}

/**
 * Cost of a job = its linked purchase orders added up in baht (poBaht: the rule of the purchase pages).
 * → { count, baht, unknown: [order…], state }
 *   state 'none'    no purchase order linked (or none that counts)
 *         'ok'      every order has a baht value
 *         'partial' some orders have no exchange rate: baht is the sum of the others
 *         'unknown' no order has a baht value: baht is null, never shown as 0
 */
export function jobCost(orders) {
  const live = liveOrders(orders);
  const unknown = [];
  let cents = 0, known = 0;
  for (const order of live) {
    const baht = poBaht(order);
    if (baht === null) unknown.push(order);
    else { cents += Math.round(baht * 100); known++; }
  }
  const state = !live.length ? 'none' : !unknown.length ? 'ok' : known ? 'partial' : 'unknown';
  return { count: live.length, baht: known ? cents / 100 : null, unknown, state };
}

/** Total of the cost column for the rows on screen. jobs = with a baht value, noRate = jobs with an order left out. */
export function costTotal(rows, ordersOf) {
  let cents = 0, jobs = 0, noRate = 0, noOrder = 0;
  for (const row of rows || []) {
    const cost = jobCost(ordersOf(row));
    if (cost.state === 'none') { noOrder++; continue; }
    if (cost.baht !== null) { cents += Math.round(cost.baht * 100); jobs++; }
    if (cost.unknown.length) noRate++;
  }
  return { baht: cents / 100, jobs, noRate, noOrder };
}

/**
 * Purchase-order numbers written in a note as "PO <doc no>" ("PO X2026-01 | …"). Only the importer uses it, and
 * only to link an order whose number matches exactly; nothing else is read out of a note.
 */
export function poMentions(note) {
  const found = [];
  const re = /(?:^|[^A-Za-z0-9])PO(?:\s*(?:No\.?|#|:))?\s+([A-Za-z0-9][A-Za-z0-9._/-]*)/gi;
  for (const m of String(note ?? '').matchAll(re)) {
    const no = m[1].replace(/[.,;:)\]/-]+$/, '');
    if (/\d/.test(no) && !found.includes(no)) found.push(no);
  }
  return found;
}
