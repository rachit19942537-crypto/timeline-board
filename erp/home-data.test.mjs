// Hand-worked cases for erp/home-data.js (the words of the overview page). Run: node erp/home-data.test.mjs
import { makePeriod, cashStory } from './exec-data.js';
import {
  quoteChartMonths, thaiDate, periodWords, netAnswer, payables, barMoney, splitSay, followLine, followOrder,
  workflowTotals, workflowReceivables, bangkokDate, formatForeignMoney,
  projectStatusOverview, todoQuotesOverview, importOrdersOverview,
} from './home-data.js';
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

// ---------- overview status cards (projects, quotation work to do, import POs)
eq('bangkokDate: plain ISO, Thai date and UTC+7 rollover', [
  bangkokDate('2026-12-06'),
  bangkokDate('2026-12-06T20:30:00Z'), // 03:30 next day in Bangkok
  bangkokDate(''),
], ['2026-12-06', '2026-12-07', '']);

eq('formatForeignMoney: integer JPY/KRW stay whole, USD/EUR keep two decimals', [
  formatForeignMoney('4793278', 'JPY'),
  formatForeignMoney('1528', 'EUR'),
  formatForeignMoney(null, 'USD'),
], ['4,793,278 JPY', '1,528.00 EUR', '']);

const projOverview = projectStatusOverview([
  { code: 'PJ-3', status: 'planning', contract_value: 200000, end_date: null },
  { code: 'PJ-1', job_no: 'JW69904', status: 'active', contract_value: '500000', end_date: '2026-12-08' },
  { code: 'PJ-2', status: 'active', contract_value: 300000, end_date: '2026-12-01' },
  { code: 'PJ-H', status: 'on_hold', contract_value: 150000, end_date: '2026-12-20' },
  { code: 'PJ-D', status: 'done', contract_value: 900000, end_date: '2026-10-01' },
  { code: 'PJ-C', status: 'cancelled', bid_result: 'lost', contract_value: 400000 },
], '2026-12-07');
eq('projects card: counts only planning + active, sorts closest end_date first (undated last)', {
  count: projOverview.count,
  say: projOverview.say,
  note: projOverview.note,
  order: projOverview.runningRows.map((x) => [x.row.code, x.dueText, x.late]),
  hold: projOverview.onHoldRows.map((x) => x.row.code),
  baht: projOverview.runningTotals.baht,
}, {
  count: 3,
  say: 'กำลังดำเนินการ 2 · วางแผน 1',
  note: 'มูลค่าสัญญา 1 ล้านบาท · พักไว้ 1',
  order: [['PJ-2', 'เลยกำหนด 6 วัน', true], ['PJ-1', 'อีก 1 วัน', false], ['PJ-3', '', false]],
  hold: ['PJ-H'],
  baht: 1000000,
});
eq('projects card: empty running state mentions paused projects if any', [
  projectStatusOverview([], '2026-12-07').say,
  projectStatusOverview([{ code: 'PJ-H', status: 'on_hold' }], '2026-12-07').say,
], ['ตอนนี้ไม่มีโครงการที่กำลังเดิน', 'ไม่มีโครงการกำลังเดิน · พักไว้ 1 โครงการ']);

const quoteTodo = todoQuotesOverview({
  requests: [
    { id: 'REQ-2', customer: 'ลูกค้า ข', product: 'กล้องสำรวจ', due: '2026-12-10', updated_at: '2026-12-06T01:00:00Z' },
    { id: 'REQ-1', customer: 'ลูกค้า ก', product: 'GNSS', contact: 'คุณสมศรี', due: '2026-12-05', sheet_received_at: '2026-12-03T02:00:00Z' },
  ],
  drafts: [
    { id: 'D-2', doc_no: 'QTN69-002', doc_date: '2026-12-05', total: '2000.50' },
    { id: 'D-1', doc_no: 'QTN69-001', doc_date: '2026-12-01', total: '1000.25' },
  ],
  today: '2026-12-07',
});
eq('todoQuotes card: requests + drafts equal workflow sum, oldest first with waiting days', {
  count: quoteTodo.count,
  say: quoteTodo.say,
  note: quoteTodo.note,
  reqs: quoteTodo.requestRows.map((x) => [x.row.id, x.askedOn, x.waitDays, x.waitText, x.dueLate, x.requester]),
  drafts: quoteTodo.draftRows.map((x) => x.row.id),
  draftBaht: quoteTodo.draftTotals.baht,
}, {
  count: 4,
  say: 'คำขอรอทำ 2 · ฉบับร่าง 2 ใบ',
  note: 'มูลค่าร่างรวม 3,000.75 บาท',
  reqs: [
    ['REQ-1', '2026-12-03', 4, 'รอ 4 วัน', true, 'คุณสมศรี'],
    ['REQ-2', '', 0, '', false, ''],
  ],
  drafts: ['D-1', 'D-2'],
  draftBaht: 3000.75,
});
eq('todoQuotes card: respects per-route visibility and empty state', [
  todoQuotesOverview({ requests: [{ id: 'R1' }], drafts: [{ id: 'D1', total: 100 }], showDrafts: false, today: '2026-12-07' }).count,
  todoQuotesOverview({ requests: [], drafts: [], today: '2026-12-07' }).say,
], [1, 'ตอนนี้ไม่มีคำขอหรือใบเสนอราคาฉบับร่างค้างทำ']);

const importOv = importOrdersOverview({
  waiting: [
    { id: 'p2', doc_no: 'PO-040', doc_date: '2026-11-19', expected_date: '2026-12-10', status: 'issued', total: '1000', currency: 'EUR', exchange_rate: '38.2' },
    { id: 'p1', doc_no: 'PO-002', doc_date: '2026-10-13', expected_date: '2026-11-03', status: 'partial', total: '100000', currency: 'JPY', exchange_rate: '0.238' },
  ],
  drafts: [{ id: 'd1', total: '500', currency: 'USD', exchange_rate: '35.4' }],
  shipmentsByPo: new Map([['p1', [{ id: 's1', ref_no: 'SH-1', status: 'customs', eta: '2026-12-03' }]]]),
  today: '2026-12-07',
});
eq('importOrders card: waiting count and poBaht match workflow, oldest order first, drafts kept separate', {
  count: importOv.count,
  baht: importOv.waitingTotals.baht,
  draftCount: importOv.draftCount,
  say: importOv.say,
  note: importOv.note,
  rows: importOv.rows.map((x) => [x.row.doc_no, x.stageText, x.foreignText, x.baht, x.late, x.lateDays]),
}, {
  count: 2,
  baht: 62000,
  draftCount: 1,
  say: 'รอรับของรวม 62,000.00 บาท',
  note: 'ฉบับร่างอีก 1 ใบ (17,700 บาท)',
  rows: [
    ['PO-002', 'ศุลกากร', '100,000 JPY', 23800, true, 34],
    ['PO-040', 'รอส่งผู้ขาย', '1,000.00 EUR', 38200, false, 0],
  ],
});
eq('importOrders card: empty waiting state still reports drafts',
  importOrdersOverview({ waiting: [], drafts: [], today: '2026-12-07' }).say,
  'ตอนนี้ไม่มีใบสั่งซื้อต่างประเทศที่รอรับของ');

eq('quotation chart keeps zero, excludes future months and highlights tied peaks',
  quoteChartMonths({values:[0,80,80,40,0],future:[false,false,false,false,true],counts:[0,1,2,1,0],labels:[1,2,3,4,5]}).map(r=>[r.net,r.change,r.peak]),
  [[0,null,false],[80,null,true],[80,0,true],[40,-50,false],[null,null,false]]);

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
