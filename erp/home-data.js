// Overview page (erp/modules/home.js): the words around the numbers, as pure functions.
// Sums and comparisons stay in erp/exec-data.js. This file only adds what the overview says in plain Thai:
// the period in words, "what is left", what we still owe, and one follow-up line.
// No DOM and no database, so every sentence can be checked with Node: node erp/home-data.test.mjs
import { MONTH_SHORT, plainMoney, count, decimal, satang, sumRange } from './exec-data.js';
import { amount } from './report-values.js';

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
