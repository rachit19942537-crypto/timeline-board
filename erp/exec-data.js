// Executive view on the home page: periods, sums, comparisons and the Thai sentences, as pure functions.
// No DOM and no database: rows go in as plain objects ({ d: 'YYYY-MM-DD', v: baht, … }), plain objects come out,
// so every number and every sentence can be checked against hand-made cases (normal, sparse, extreme) with Node.
// Calendar years in the Buddhist era; money is summed in satang (integers) and shown in baht.

export const MONTH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const ymd = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10); // month and day may overflow
const be = (y) => y + 543;
const nf0 = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const one = (n) => nf1.format(n).replace(/\.0$/, ''); // one decimal, without a trailing .0
export const count = (n) => nf0.format(n);
export const decimal = one;
export const satang = (v) => Math.round((Number(v) || 0) * 100);
const sp = (s) => (/\d$/.test(s) ? s + ' ' : s); // 'ปี 2568' + ' ' before the next Thai word, 'เดือนนี้' as it is

/** 12,400,000 → '12.4 ล้านบาท'; 850,000 → '850,000 บาท'. Words a reader says aloud, not a table figure. */
export function plainMoney(baht) {
  const n = Number(baht) || 0;
  if (Math.abs(n) >= 1e6) return one(n / 1e6) + ' ล้านบาท';
  return nf0.format(n) + ' บาท';
}

/**
 * The period the reader chose, and the one it is compared with.
 * kind: 'month' (this month vs last month) | 'year' (this year to date vs the same days last year)
 *     | 'lastyear' (last year vs the year before) | 'pick' (a chosen calendar year, CE number in pickYear).
 * → { kind, year, short, lead, label, from, to, prevFrom, prevTo, prevPhrase } with to/prevTo exclusive; lead starts a sentence.
 */
export function makePeriod(kind, today, pickYear) {
  const [y, m, d] = today.split('-').map(Number);
  if (kind === 'month') {
    return {
      kind, year: y, short: 'เดือนนี้', lead: 'เดือนนี้', label: `เดือนนี้ (${MONTH_SHORT[m - 1]} ${be(y)})`,
      from: ymd(y, m, 1), to: ymd(y, m + 1, 1), prevFrom: ymd(y, m - 1, 1), prevTo: ymd(y, m, 1), prevPhrase: 'เดือนก่อน',
    };
  }
  const year = kind === 'lastyear' ? y - 1 : kind === 'pick' && Number.isInteger(pickYear) && pickYear <= y ? pickYear : y;
  if (year === y) {
    return {
      kind, year, short: 'ปีนี้', lead: 'ปีนี้', label: `ปีนี้ (${be(y)} ถึงวันนี้)`,
      from: ymd(y, 1, 1), to: ymd(y, m, d + 1), prevFrom: ymd(y - 1, 1, 1), prevTo: ymd(y - 1, m, d + 1), prevPhrase: 'ช่วงเดียวกันของปีก่อน',
    };
  }
  return {
    kind, year, short: `ปี ${be(year)}`, lead: `ปี ${be(year)} `, label: `ปี ${be(year)}`,
    from: ymd(year, 1, 1), to: ymd(year + 1, 1, 1), prevFrom: ymd(year - 1, 1, 1), prevTo: ymd(year, 1, 1), prevPhrase: `ปี ${be(year - 1)}`,
  };
}

/** Sum of v (baht) and number of rows dated in [from, to). */
export function sumRange(rows, from, to) {
  let s = 0, n = 0;
  for (const r of rows) if (r.d && r.d >= from && r.d < to) { s += satang(r.v); n++; }
  return { baht: s / 100, count: n };
}

/**
 * This period against the one before, in words. mode 'income': more is good; 'expense': more is a warning.
 * → { dir: 'up' | 'down' | 'flat' | 'new' | 'none', text, word, tone: 'ok' | 'warn' | '' }
 */
export function compare(cur, prev, prevPhrase, mode = 'income') {
  const income = mode === 'income';
  if (!cur && !prev) return { dir: 'none', text: 'ยังไม่มียอดให้เทียบ', word: '', tone: '' };
  // money coming in that starts is good news (green arrow); money going out that starts is only a fact (no arrow, no colour)
  if (!prev) return income ? { dir: 'new', text: `${sp(prevPhrase)}ไม่มียอด`, word: 'เริ่มมียอด', tone: 'ok' }
    : { dir: 'none', text: `${sp(prevPhrase)}ไม่มีรายจ่าย`, word: 'เริ่มมีรายจ่าย', tone: '' };
  const ratio = cur / prev;
  const pct = Math.round(Math.abs(ratio - 1) * 100);
  if (pct < 1) return { dir: 'flat', text: `ใกล้เคียงกับ${prevPhrase}`, word: 'ทรงตัว', tone: '' };
  const up = cur > prev;
  // 'ลดลง 100%' would read as "nothing left" while there still is an amount
  const text = up && ratio >= 3 ? `เพิ่มขึ้นเป็น ${one(ratio)} เท่าของ${prevPhrase}`
    : !up && pct >= 100 && cur > 0 ? `ลดลงมากกว่า 99% จาก${prevPhrase}`
    : `${up ? 'เพิ่มขึ้น' : 'ลดลง'} ${nf0.format(pct)}% จาก${prevPhrase}`;
  if (income) return { dir: up ? 'up' : 'down', text, word: up ? 'ดีขึ้น' : 'ลดลง', tone: up ? 'ok' : 'warn' };
  return { dir: up ? 'up' : 'down', text: 'จ่าย' + text, word: up ? 'ต้องติดตาม' : 'จ่ายน้อยลง', tone: up ? 'warn' : 'ok' };
}

/** One unit for a whole chart, chosen from its largest value. text(baht) → the label on a bar. */
export function chartUnit(maxBaht) {
  const tiny = (v, limit) => v !== 0 && Math.abs(v) < limit;
  if (maxBaht >= 1e6) return { label: 'ล้านบาท', text: (v) => (v === 0 ? '0' : tiny(v, 5e4) ? 'น้อยกว่า 0.1' : one(v / 1e6)) };
  if (maxBaht >= 1e4) return { label: 'พันบาท', text: (v) => (v === 0 ? '0' : tiny(v, 50) ? 'น้อยกว่า 0.1' : one(v / 1e3)) };
  return { label: 'บาท', text: (v) => nf0.format(v) };
}

/** The 12 months a period shows: the last 12 months for 'month', the calendar year otherwise. hi = the month to highlight (-1: none). */
export function monthKeys(period, today) {
  const [y, m] = today.split('-').map(Number);
  const keys = [];
  if (period.kind === 'month') for (let i = 11; i >= 0; i--) keys.push(ymd(y, m - i, 1).slice(0, 7));
  else for (let i = 1; i <= 12; i++) keys.push(ymd(period.year, i, 1).slice(0, 7));
  const twoYears = keys[0].slice(0, 4) !== keys[11].slice(0, 4);
  const labels = keys.map((k) => MONTH_SHORT[Number(k.slice(5)) - 1] + (twoYears ? ' ' + String(be(Number(k.slice(0, 4)))).slice(-2) : ''));
  const hi = keys.indexOf(today.slice(0, 7));
  return { keys, labels, hi, future: keys.map((k) => k > today.slice(0, 7)) };
}

/** Baht and row count per month key. */
export function monthSeries(rows, keys) {
  const sums = keys.map(() => 0), counts = keys.map(() => 0);
  const at = new Map(keys.map((k, i) => [k, i]));
  for (const r of rows) {
    const i = r.d ? at.get(r.d.slice(0, 7)) : undefined;
    if (i !== undefined) { sums[i] += satang(r.v); counts[i]++; }
  }
  return { values: sums.map((s) => s / 100), counts };
}

/** Say it when one value dwarfs the rest, or stands alone: the reader must not think the others are zero. */
export function scaleNote(values, labels, noun = 'เดือน') {
  const live = values.map((v, i) => [Math.abs(v), i]).filter(([v]) => v > 0).sort((a, b) => b[0] - a[0]);
  if (!live.length) return '';
  if (live.length === 1) return values.length > 1 ? `มียอดเฉพาะ${noun} ${labels[live[0][1]]}` : '';
  if (live[0][0] >= live[1][0] * 8) return `${noun} ${labels[live[0][1]]} สูงกว่า${noun}อื่นมาก แท่งอื่นจึงดูสั้น ให้อ่านตัวเลขที่กำกับแต่ละแท่ง`;
  return '';
}

/* ------------------------------------------------------------------ the five stories */

/** Quotation value per month. rows: [{ d, v }] (drafts, cancelled and deleted documents already left out). */
export function quoteStory(rows, period, today) {
  const mk = monthKeys(period, today);
  const series = monthSeries(period.kind === 'month' ? rows : rows.filter(r => r.d >= period.from && r.d < period.to), mk.keys);
  const cur = sumRange(rows, period.from, period.to), prev = sumRange(rows, period.prevFrom, period.prevTo);
  const cmp = compare(cur.baht, prev.baht, period.prevPhrase);
  let say;
  if (!cur.count) say = `${period.lead}ยังไม่มีใบเสนอราคา` + (prev.count ? ` (${period.prevPhrase} ${plainMoney(prev.baht)})` : '');
  else {
    say = `${period.lead}เสนอราคาไป ${plainMoney(cur.baht)} จาก ${count(cur.count)} ใบ`;
    if (cmp.dir !== 'none') say += ` · ${cmp.text}`;
  }
  let best = -1;
  series.values.forEach((v, i) => { if (v > 0 && (best < 0 || v > series.values[best])) best = i; });
  if (period.kind !== 'month' && best >= 0 && series.values.filter(v => v > 0).length > 1) {
    const top = series.values.filter(v => v === series.values[best]).length;
    say += top > 1 ? ` · ยอดสูงสุดเท่ากัน ${count(top)} เดือน เดือนละ ${plainMoney(series.values[best])}`
      : ` · เดือนที่มากที่สุดคือ ${mk.labels[best]} (${plainMoney(series.values[best])})`;
    if (top > 1) best = -1;
  }
  return {
    labels: mk.labels, values: series.values, counts: series.counts, future: mk.future,
    hi: period.kind === 'month' ? mk.hi : best, cur, prev, cmp, say,
    note: scaleNote(series.values, mk.labels), empty: series.counts.every((count) => count === 0),
  };
}

const AGE_LABELS = ['ยังไม่ถึงกำหนด', 'เกิน 1–30 วัน', 'เกิน 31–60 วัน', 'เกิน 61–90 วัน', 'เกิน 90 วัน', 'ไม่กำหนดวันครบ'];
export function agingIndex(days) {
  if (days == null || !Number.isFinite(days)) return 5;
  return days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4;
}
const dayAge = (today, due) => Math.floor((Date.parse(today) - Date.parse(due)) / 86400000);

/** Who owes us and for how long. rows: unpaid invoices [{ due: 'YYYY-MM-DD' | null, out: baht still owed }]. */
export function agingStory(rows, today) {
  const sums = AGE_LABELS.map(() => 0), counts = AGE_LABELS.map(() => 0);
  for (const r of rows) {
    const out = satang(r.out);
    if (out <= 0) continue;
    const i = agingIndex(r.due ? dayAge(today, r.due) : null);
    sums[i] += out; counts[i]++;
  }
  const values = sums.map((s) => s / 100);
  const total = sums.reduce((a, b) => a + b, 0) / 100, n = counts.reduce((a, b) => a + b, 0);
  const lateSum = (sums[1] + sums[2] + sums[3] + sums[4]) / 100, lateN = counts[1] + counts[2] + counts[3] + counts[4];
  let say, tone = '';
  if (!n) say = 'ตอนนี้ไม่มีลูกค้าค้างจ่าย';
  else {
    say = `ลูกค้าค้างจ่ายรวม ${plainMoney(total)} จาก ${count(n)} ใบ`;
    if (counts[4]) { say += ` · ค้างเกิน 90 วัน ${count(counts[4])} ใบ รวม ${plainMoney(values[4])} — ควรติดตาม`; tone = 'danger'; }
    else if (lateN) { say += ` · เกินกำหนดแล้ว ${count(lateN)} ใบ รวม ${plainMoney(lateSum)} — ควรติดตาม`; tone = 'warn'; }
    else say += ' · ยังไม่มีใบที่เกินกำหนด';
  }
  let hi = -1;
  for (let i = 4; i >= 1; i--) if (counts[i]) { hi = i; break; }
  return { labels: AGE_LABELS, values, counts, total, n, lateSum, lateN, hi, tone, say, note: scaleNote(values, AGE_LABELS.map((l) => `“${l}”`), 'ช่วง'), empty: !n };
}

/** Cash expenses include input VAT and belong to the payment date, even across accounting years. */
export function paidExpenseRows(expenses, describe = () => ({})) {
  return expenses.filter(r => r.paid && r.paid_date)
    .map(r => ({ ...describe(r), d: r.paid_date, v: (satang(r.amount) + satang(r.vat_amount)) / 100 }));
}

export function monthlyFinance(year, invoices, receipts, bookedExpenses, paidExpenses) {
  const months = Array.from({ length: 12 }, (_, i) => ({
    ym: `${year}-${String(i + 1).padStart(2, '0')}`, invoiced: 0, received: 0, wht: 0, expenses: 0, cashIn: 0, cashOut: 0, net: 0,
  }));
  const byMonth = new Map(months.map(m => [m.ym, m]));
  function add(date, field, amount) {
    const m = byMonth.get(date?.slice(0, 7));
    if (m) m[field] += satang(amount);
  }
  for (const r of invoices) add(r.doc_date, 'invoiced', r.subtotal);
  for (const r of receipts) {
    add(r.doc_date, 'cashIn', r.amount);
    add(r.doc_date, 'wht', r.wht_amount);
  }
  for (const r of bookedExpenses) add(r.doc_date, 'expenses', r.amount);
  for (const r of paidExpenseRows(paidExpenses)) add(r.d, 'cashOut', r.v);
  for (const m of months) {
    m.received = m.cashIn + m.wht;
    m.net = m.cashIn - m.cashOut;
    for (const field of ['invoiced', 'received', 'wht', 'expenses', 'cashIn', 'cashOut', 'net']) m[field] /= 100;
  }
  return months;
}

/** Money in and out in the period. Each rows list: [{ d, v }]. Expenses are paid cash outflows (including VAT). */
export function cashStory(invoiced, received, spent, period) {
  const inv = sumRange(invoiced, period.from, period.to), rec = sumRange(received, period.from, period.to), exp = sumRange(spent, period.from, period.to);
  const prevRec = sumRange(received, period.prevFrom, period.prevTo), prevExp = sumRange(spent, period.prevFrom, period.prevTo), prevInv = sumRange(invoiced, period.prevFrom, period.prevTo);
  const labels = ['วางบิลลูกค้า', 'รับเงินแล้ว', 'จ่ายค่าใช้จ่าย'], values = [inv.baht, rec.baht, exp.baht];
  const diff = Math.round((rec.baht - exp.baht) * 100) / 100;
  let say, tone = '';
  if (!inv.count && !rec.count && !exp.count) say = `${period.lead}ยังไม่มีการวางบิล รับเงิน หรือค่าใช้จ่าย`;
  else {
    say = `${period.lead}รับเงินแล้ว ${plainMoney(rec.baht)} จ่ายค่าใช้จ่าย ${plainMoney(exp.baht)}`;
    if (diff > 0) say += ` · เงินเข้ามากกว่าเงินออก ${plainMoney(diff)}`;
    else if (diff < 0) { say += ` · เงินออกมากกว่าเงินเข้า ${plainMoney(-diff)} — ควรติดตาม`; tone = 'warn'; }
    else say += ' · เงินเข้าเท่ากับเงินออก';
  }
  return {
    labels, values, counts: [inv.count, rec.count, exp.count], inv, rec, exp, diff, tone, say,
    cmpInv: compare(inv.baht, prevInv.baht, period.prevPhrase), cmpRec: compare(rec.baht, prevRec.baht, period.prevPhrase),
    cmpExp: compare(exp.baht, prevExp.baht, period.prevPhrase, 'expense'),
    hi: 1, note: scaleNote(values, labels.map((l) => `“${l}”`), 'รายการ'), empty: !inv.count && !rec.count && !exp.count,
  };
}

const PO_GROUPS = [['ออกแล้ว · รอส่งผู้ขาย', ['issued']], ['ส่งผู้ขายแล้ว · รอของ', ['sent', 'ordered']], ['รับของบางส่วน', ['partial']]];
const PO_TYPES = [['domestic', 'ในประเทศ'], ['import', 'ต่างประเทศ']];

// 'ในประเทศ 2 ใบ · ต่างประเทศ 1 ใบ' — only the types that occur
const typeText = (t, unit) => PO_TYPES.filter(([k]) => t[k]).map(([k, label]) => `${label} ${count(t[k])}${unit}`).join(' · ');

/** Purchase orders still waiting for goods. rows: [{ status, baht: number | null, due: 'YYYY-MM-DD' | null, type?: 'domestic' | 'import' }] (not deleted). */
export function poStory(rows, today) {
  const counts = PO_GROUPS.map(() => 0), byType = PO_GROUPS.map(() => ({}));
  const types = {};
  let sum = 0, n = 0, late = 0, unknown = 0;
  for (const r of rows) {
    const i = PO_GROUPS.findIndex(([, st]) => st.includes(r.status));
    if (i < 0) continue;
    counts[i]++; n++;
    if (r.type) { types[r.type] = (types[r.type] || 0) + 1; byType[i][r.type] = (byType[i][r.type] || 0) + 1; }
    if (r.baht == null) unknown++; else sum += satang(r.baht);
    if (r.due && r.due < today) late++;
  }
  let say, tone = '';
  if (!n) say = 'ตอนนี้ไม่มีใบสั่งซื้อที่รอรับของ';
  else {
    const split = typeText(types, ' ใบ');
    say = `มีใบสั่งซื้อรอรับของ ${count(n)} ใบ${split ? ` (${split})` : ''} รวมประมาณ ${plainMoney(sum / 100)}`;
    if (unknown) say += ` (ไม่รวม ${count(unknown)} ใบที่ไม่มีอัตราแลกเปลี่ยน)`;
    if (late) { say += ` · เลยกำหนดรับของแล้ว ${count(late)} ใบ — ควรติดตาม`; tone = 'warn'; }
    else say += ' · ยังไม่มีใบที่เลยกำหนดรับของ';
  }
  return { labels: PO_GROUPS.map(([l]) => l), values: counts, subs: byType.map((t) => typeText(t, '')), types, n, baht: sum / 100, late, unknown, tone, say, hi: -1, empty: !n };
}

/** Profit of each costed job in the period. rows: [{ d, name, net: baht }]. Shows the five best; the worst loss is never hidden. */
export function jobStory(rows, period, max = 5) {
  const list = rows.filter((r) => r.d && r.d >= period.from && r.d < period.to && Number.isFinite(Number(r.net)))
    .map((r) => ({ name: (r.name || '').trim() || 'ไม่ระบุชื่องาน', net: satang(r.net) / 100 }))
    .sort((a, b) => b.net - a.net || a.name.localeCompare(b.name, 'th'));
  const total = list.reduce((s, r) => s + satang(r.net), 0) / 100;
  const losses = list.filter((r) => r.net < 0).length;
  const shown = list.slice(0, max);
  if (list.length > max && losses && !shown.includes(list[list.length - 1])) shown[max - 1] = list[list.length - 1];
  const gains = shown.filter((r) => r.net > 0); // a loss is short by nature: only compare the profitable jobs with each other
  let say, tone = '';
  if (!list.length) say = `${period.lead}ยังไม่มีงานที่บันทึกต้นทุน`;
  else {
    say = `${period.lead}มี ${count(list.length)} งาน ${total >= 0 ? 'กำไรรวม ' + plainMoney(total) : 'ขาดทุนรวม ' + plainMoney(-total)}`;
    if (list[0].net > 0) {
      const top = list.filter(r => r.net === list[0].net).length;
      say += top > 1 ? ` · กำไรสูงสุดเท่ากัน ${count(top)} งาน งานละ ${plainMoney(list[0].net)}`
        : ` · กำไรมากที่สุดคือ “${list[0].name}” ${plainMoney(list[0].net)}`;
    }
    if (losses) { say += ` · ขาดทุน ${count(losses)} งาน — ควรติดตาม`; tone = 'warn'; }
  }
  return {
    labels: shown.map((r) => r.name), values: shown.map((r) => r.net), n: list.length, total, losses, tone, say,
    more: list.length > shown.length ? `แสดง ${count(shown.length)} งาน จากทั้งหมด ${count(list.length)} งาน` : '',
    hi: shown.length && shown[0].net > 0 && list[1]?.net !== list[0].net ? 0 : -1, note: gains.length > 1 ? scaleNote(gains.map((r) => r.net), gains.map((r) => `“${r.name}”`), 'งาน') : '', empty: !list.length,
  };
}
