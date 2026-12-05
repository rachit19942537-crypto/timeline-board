// Hand-worked cases for erp/home-data.js (the words of the overview page). Run: node erp/home-data.test.mjs
import { makePeriod, cashStory } from './exec-data.js';
import { thaiDate, periodWords, netAnswer, payables, barMoney, splitSay, followLine, followOrder, workflowTotals, workflowReceivables } from './home-data.js';
import { poBaht } from './report-values.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); } };

const TODAY = '2026-12-05';
const month = makePeriod('month', TODAY), year = makePeriod('year', TODAY), last = makePeriod('lastyear', TODAY), pick = makePeriod('pick', TODAY, 2023);

// ---------- dates and the period in words
eq('thaiDate', [thaiDate('2026-12-05'), thaiDate('2026-01-31', false), thaiDate('2024-02-29')], ['5 ธ.ค. 2569', '31 ม.ค.', '29 ก.พ. 2567']);
eq('period: this month', periodWords(month, TODAY), { range: 'ตั้งแต่ 1 ธ.ค. ถึง 31 ธ.ค. 2569', versus: 'เทียบกับเดือนก่อน' });
eq('period: this year ends today', periodWords(year, TODAY), { range: 'ตั้งแต่ 1 ม.ค. ถึง 5 ธ.ค. 2569 (วันนี้)', versus: 'เทียบกับช่วงเดียวกันของปีก่อน' });
eq('period: last year', periodWords(last, TODAY), { range: 'ตั้งแต่ 1 ม.ค. ถึง 31 ธ.ค. 2568', versus: 'เทียบกับปี 2567' });
eq('period: picked year', periodWords(pick, TODAY), { range: 'ตั้งแต่ 1 ม.ค. ถึง 31 ธ.ค. 2566', versus: 'เทียบกับปี 2565' });
eq('period: month that ends today', periodWords(makePeriod('month', '2026-11-30'), '2026-11-30').range, 'ตั้งแต่ 1 พ.ย. ถึง 30 พ.ย. 2569 (วันนี้)');

// ---------- what is left = money in − money out
const received = [{ d: '2026-12-01', v: 1000.10 }, { d: '2026-12-03', v: 2000.20 }, { d: '2026-11-10', v: 500 }, { d: '2025-12-02', v: 99 }];
const spent = [{ d: '2026-12-02', v: 1200.05 }, { d: '2026-11-20', v: 800 }];
eq('net: more in than out', netAnswer(received, spent, month),
  { baht: 1800.25, any: true, tone: 'ok', say: 'เงินเข้ามากกว่าเงินออก', before: 'เดือนก่อนติดลบ 300 บาท' });
eq('net: same difference as cashStory', netAnswer(received, spent, month).baht, cashStory([], received, spent, month).diff);
eq('net: same difference as cashStory (year)', netAnswer(received, spent, year).baht, cashStory([], received, spent, year).diff);
eq('net: more out than in', netAnswer([{ d: '2026-12-01', v: 100 }], [{ d: '2026-12-01', v: 350.5 }], month),
  { baht: -250.5, any: true, tone: 'warn', say: 'เงินออกมากกว่าเงินเข้า — ควรติดตาม', before: 'เดือนก่อนไม่มีเงินเข้าหรือเงินออก' });
eq('net: equal', netAnswer([{ d: '2026-12-01', v: 100 }], [{ d: '2026-12-04', v: 100 }], month).say, 'เงินเข้าเท่ากับเงินออก');
eq('net: nothing yet', netAnswer([], [], month), { baht: 0, any: false, tone: '', say: 'ยังไม่มีเงินเข้าหรือเงินออกในช่วงนี้', before: 'เดือนก่อนไม่มีเงินเข้าหรือเงินออก' });
eq('net: the year before, with a space after the year', netAnswer([{ d: '2024-03-01', v: 2500000 }], [{ d: '2024-04-01', v: 500000 }], last).before, 'ปี 2567 เหลือ 2 ล้านบาท');
eq('net: satang do not drift', netAnswer([{ d: '2026-12-01', v: 0.1 }, { d: '2026-12-01', v: 0.2 }], [{ d: '2026-12-01', v: 0.3 }], month).baht, 0);

// ---------- what we still owe
eq('payables: amount + VAT', payables([{ amount: 1000, vat_amount: 70 }, { amount: '250.50', vat_amount: null }, { amount: 0.1, vat_amount: 0.2 }]), { baht: 1320.8, count: 3 });
eq('payables: nothing', payables([]), { baht: 0, count: 0 });

// ---------- bar labels and titles
eq('barMoney', [barMoney(0), barMoney(36310), barMoney(999999.6), barMoney(1000000), barMoney(12440000), barMoney(-2500000), barMoney(850000.49)],
  ['0', '36,310', '1,000,000', '1 ล้าน', '12.4 ล้าน', '-2.5 ล้าน', '850,000']);
eq('splitSay', [splitSay('ก · ข · ค'), splitSay('ก'), splitSay(''), splitSay(null)], [['ก', 'ข · ค'], ['ก', ''], ['', ''], ['', '']]);

// ---------- follow-up lines
const INV = { late: 'ลูกค้าจ่ายช้ากว่ากำหนด', soon: 'ใบแจ้งหนี้ครบกำหนดจ่ายใน 7 วัน', unit: 'ใบ', money: true };
const PO = { late: 'ใบสั่งซื้อเลยกำหนดรับของ', soon: 'ใบสั่งซื้อรอรับของ', unit: 'ใบ', calm: true };
eq('follow: nothing', followLine([], INV), { count: 0, late: 0, tone: '', text: '', sub: '' });
eq('follow: late and soon, money counts the late ones only',
  followLine([{ late: true, baht: 1070 }, { late: true, baht: 2140.5 }, { late: false, baht: 9999 }], INV),
  { count: 3, late: 2, tone: 'danger', text: 'ลูกค้าจ่ายช้ากว่ากำหนด 2 ใบ รวม 3,211 บาท', sub: 'และใบแจ้งหนี้ครบกำหนดจ่ายใน 7 วัน อีก 1 ใบ' });
eq('follow: only late', followLine([{ late: true, baht: 1500000 }], INV), { count: 1, late: 1, tone: 'danger', text: 'ลูกค้าจ่ายช้ากว่ากำหนด 1 ใบ รวม 1.5 ล้านบาท', sub: '' });
eq('follow: only soon', followLine([{ late: false, baht: 100 }, { late: false, baht: 200 }], INV),
  { count: 2, late: 0, tone: 'warn', text: 'ใบแจ้งหนี้ครบกำหนดจ่ายใน 7 วัน 2 ใบ รวม 300 บาท', sub: '' });
eq('follow: a calm line is information, not a warning', followLine([{ late: false }, { late: false }, { late: false }], PO),
  { count: 3, late: 0, tone: 'info', text: 'ใบสั่งซื้อรอรับของ 3 ใบ', sub: '' });
eq('follow: a calm line still turns red when late', followLine([{ late: true }, { late: false }], PO),
  { count: 2, late: 1, tone: 'danger', text: 'ใบสั่งซื้อเลยกำหนดรับของ 1 ใบ', sub: 'และใบสั่งซื้อรอรับของ อีก 1 ใบ' });
eq('follow: cut list, no late', followLine([{ late: false }, { late: false }], PO, true).text, 'ใบสั่งซื้อรอรับของ 2+ ใบ');
eq('follow: cut list, all late', followLine([{ late: true }, { late: true }], PO, true).text, 'ใบสั่งซื้อเลยกำหนดรับของ 2+ ใบ');
eq('follow: cut list, mixed (the plus goes to the part that was cut)', followLine([{ late: true }, { late: false }], PO, true),
  { count: 2, late: 1, tone: 'danger', text: 'ใบสั่งซื้อเลยกำหนดรับของ 1 ใบ', sub: 'และใบสั่งซื้อรอรับของ อีก 1+ ใบ' });
eq('followOrder: overdue, then due soon, then waiting; ties keep their order',
  followOrder([{ k: 'a', tone: 'info' }, { k: 'b', tone: 'warn' }, { k: 'c', tone: 'danger' }, { k: 'd', tone: 'warn' }, { k: 'e', tone: 'danger' }]).map((l) => l.k).join(''), 'cebda');

eq('workflow: exact satang and known zero count as valued', workflowTotals(['10.10', 0, 20.20], (x) => x),
  { count: 3, baht: 30.30, valued: 3 });
eq('workflow: no fabricated zero total for an empty or unpriced register',
  [workflowTotals([], (x) => x), workflowTotals([null, ''], (x) => x)],
  [{ count: 0, baht: null, valued: 0 }, { count: 2, baht: null, valued: 0 }]);
eq('workflow: import amounts use recorded rates while missing rates count without money',
  workflowTotals([{ total: '10.01', currency: 'USD', exchange_rate: '35.123456' },
    { total: 120, currency: 'USD', exchange_rate: null }, { total: '15.40', currency: 'THB' }], poBaht),
  { count: 3, baht: 366.99, valued: 2 });
eq('workflow: receivables count and sum only positive remaining balances',
  workflowReceivables([{ total: '120.10', paid_amount: '100.19' }, { total: 0.30, paid_amount: 0.10 },
    { total: 10, paid_amount: 10 }, { total: 9, paid_amount: 10 }]),
  { count: 2, baht: 20.11, valued: 2 });

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
