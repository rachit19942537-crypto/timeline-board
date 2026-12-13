// Hand-worked cases for erp/home-data.js (the words of the overview page). Run: node erp/home-data.test.mjs
import { makePeriod, cashStory } from './exec-data.js';
import {
  dialogGroups, quoteChartMonths, thaiDate, periodWords, netAnswer, payables, barMoney, splitSay, followLine, followOrder,
  workflowTotals, workflowReceivables, bangkokDate, formatForeignMoney,
  projectStatusOverview, todoQuotesOverview, importOrdersOverview, importJobsOverview, projectSummary, projectStageOverview, fiscalYearOf, projectCustomerSummary,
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
  { code: 'PJ-3', status: 'planning', bid_result: 'won', contract_value: 200000, end_date: null },
  { code: 'PJ-N', status: 'planning', sheet_stage: 'not_submitted', contract_value: 700000 },
  { code: 'PJ-W', status: 'planning', contract_value: 800000 },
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
  say: 'ได้รับงาน 3',
  note: 'มูลค่าสัญญา 1 ล้านบาท · พักไว้ 1 · ไม่นับ 2 งานที่ยังไม่ได้งาน',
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

{
  const ov = importJobsOverview({ today: '2026-12-10', jobs: [
    { step: 1 }, { step: 2, next_date: '2026-12-01' }, { step: 3 },
    { step: 4 }, { step: 8, next_date: '2026-12-20' },
    { step: 10 },
    { state: 'unconfirmed' },
    { step: 11, next_date: '2026-01-01' },
    { step: 5, state: 'cancelled', next_date: '2026-01-01' },
  ] });
  eq('importJobs card: open jobs by phase, arrived and cancelled left out, overdue only for open jobs',
    [ov.count, ov.unit, ov.say, ov.note],
    [7, 'งาน', 'ขอราคา 3 · สั่งซื้อแล้ว 2 · กำลังส่ง/ถึงไทย 1 · ยังไม่ยืนยันขั้น 1', 'เลยวันนัดถัดไป 1 งาน · ของถึงบริษัทแล้ว 1 งาน']);
  eq('importJobs card: nothing open', importJobsOverview({ jobs: [{ step: 11 }], today: '2026-12-10' }).say, 'ตอนนี้ไม่มีงานสั่งของต่างประเทศที่ค้างอยู่');
  eq('importJobs card: open jobs and none past the next date',
    importJobsOverview({ jobs: [{ step: 1, next_date: '2026-12-20' }], today: '2026-12-10' }).note,
    'ไม่มีงานที่เลยวันนัด');
}

eq('quotation chart keeps zero, excludes future months and highlights tied peaks',
  quoteChartMonths({values:[0,80,80,40,0],future:[false,false,false,false,true],counts:[0,1,2,1,0],labels:[1,2,3,4,5]}).map(r=>[r.net,r.change,r.peak]),
  [[0,null,false],[80,null,true],[80,0,true],[40,-50,false],[null,null,false]]);

// ---------- "กราฟสรุป": projects by fiscal year and stage (fictional rows)
const PJ = (status, bid, sheet, year, value, more = {}) => ({ status, bid_result: bid, sheet_stage: sheet, fiscal_year: year, contract_value: value, ...more });
const pjRows = [
  PJ('done', 'won', 'paid', 69, 1500000), PJ('done', 'won', 'paid', 69, '2500000.50'), PJ('active', 'won', 'delivered', 69, 400000), PJ('active', 'won', 'awaiting_delivery', 69, 100000.25),
  PJ('planning', null, 'not_submitted', 69, 300000), PJ('planning', null, 'awaiting_result', 70, 1200000), PJ('planning', null, 'not_submitted', 70, 0),
  PJ('done', 'won', 'paid', 68, 90000), PJ('cancelled', 'lost', null, 69, 999999), PJ('planning', 'won', null, null, 50000), PJ('done', null, null, null, 70000),
];
const ps = projectSummary(pjRows, { focusYear: 69 });
eq('project summary: totals leave out stopped jobs', [ps.empty, ps.count, ps.baht, ps.stopped, ps.unvalued], [false, 10, 6210000.75, 1, 1]);
eq('project summary: years', ps.years.map((y) => [y.label, y.count, y.baht, Object.entries(y.groups).map(([k, g]) => `${k}:${g.count}:${g.baht}`).join(',')]), [
  ['ปีงบ 68', 1, 90000, 'paid:1:90000'], ['ปีงบ 69', 5, 4800000.75, 'paid:2:4000000.5,won:2:500000.25,pipeline:1:300000'],
  ['ปีงบ 70', 2, 1200000, 'pipeline:2:1200000'], ['ไม่ระบุปีงบ', 2, 120000, 'won:1:50000,closed:1:70000']]);
eq('project summary: columns', ps.columns.map((c) => [c.key, c.label, c.sub, c.net, c.peak, c.route]), [
  ['68-paid', 'รับเงินแล้ว', 'ปีงบ 68 · 1 งาน', 90000, false, 'projects/list/filter/year=68/group=paid'],
  ['69-pipeline', 'ยังไม่ได้งาน', 'ปีงบ 69 · 1 งาน', 300000, false, 'projects/list/filter/year=69/group=pipeline'],
  ['69-won', 'รอส่ง/รอเก็บเงิน', 'ปีงบ 69 · 2 งาน', 500000.25, false, 'projects/list/filter/year=69/group=won'],
  ['69-paid', 'รับเงินแล้ว', 'ปีงบ 69 · 2 งาน', 4000000.5, true, 'projects/list/filter/year=69/group=paid'],
  ['70-pipeline', 'ยังไม่ได้งาน', 'ปีงบ 70 · 2 งาน', 1200000, false, 'projects/list/filter/year=70/group=pipeline'],
  ['none-won', 'รอส่ง/รอเก็บเงิน', 'ไม่ระบุปีงบ · 1 งาน', 50000, false, 'projects/list/filter/year=none/group=won'],
  ['none-closed', 'ปิดงานแล้ว', 'ไม่ระบุปีงบ · 1 งาน', 70000, false, 'projects/list/filter/year=none/group=closed']]);
eq('project summary: a column says what it is', ps.columns[3].description, 'ปีงบ 69 · รับเงินแล้ว (รับเงินแล้วตามชีตงานงบ) · 2 โครงการ · 4,000,000.50 บาท');
eq('project summary: sentence of the chosen year', [ps.say, ps.more], [
  'ปีงบ 69 มี 5 โครงการ มูลค่า 4.8 ล้านบาท · รับเงินแล้ว 4 ล้านบาท (2 โครงการ) · ได้งานแล้วรอส่งหรือรอเก็บเงิน 500,000 บาท (2 โครงการ) · ยังไม่ได้งาน 300,000 บาท (1 โครงการ)',
  'รวมทุกปีงบ 10 โครงการ 6.2 ล้านบาท · ไม่นับงานที่ไม่ได้หรือยกเลิก 1 โครงการ · มี 1 โครงการที่ยังไม่ระบุมูลค่า']);
eq('project summary: a year without paid jobs', projectSummary(pjRows, { focusYear: 70 }).say, 'ปีงบ 70 มี 2 โครงการ มูลค่า 1.2 ล้านบาท · ยังไม่มีงานที่รับเงินแล้ว · ยังไม่ได้งาน 1.2 ล้านบาท (2 โครงการ)');
eq('project summary: a year nobody has → the year with most projects', [projectSummary(pjRows, { focusYear: 71 }).focus.year, projectSummary(pjRows).focus.year], [69, 69]);
eq('project summary: nothing is "paid" unless the sheet says so', projectSummary([PJ('done', 'won', null, 69, 100), PJ('done', null, null, 69, 50)]).years[0].groups, { closed: { count: 2, baht: 150 } });
eq('project summary: the 23 old bidding rows (planning + won, no stage)', (() => { const s = projectSummary(Array.from({ length: 23 }, (_, i) => PJ('planning', 'won', undefined, i % 2 ? 69 : 70, 1000000))); return [s.count, s.say, s.columns.map((c) => c.key)]; })(),
  [23, 'ปีงบ 70 มี 12 โครงการ มูลค่า 12 ล้านบาท · ยังไม่มีงานที่รับเงินแล้ว · ได้งานแล้วรอส่งหรือรอเก็บเงิน 12 ล้านบาท (12 โครงการ)', ['69-won', '70-won']]);
eq('project summary: no year at all', projectSummary([PJ('active', null, null, null, 2000000)]).say, 'โครงการที่ไม่ระบุปีงบมี 1 โครงการ มูลค่า 2 ล้านบาท · ยังไม่มีงานที่รับเงินแล้ว · ได้งานแล้วรอส่งหรือรอเก็บเงิน 2 ล้านบาท (1 โครงการ)');
eq('project summary: empty', [projectSummary([]).empty, projectSummary([]).say, projectSummary(null).columns, projectSummary([PJ('cancelled', 'lost', null, 69, 5)]).empty], [true, 'ยังไม่มีโครงการ', [], true]);
eq('fiscal year of a day', [fiscalYearOf('2026-12-10'), fiscalYearOf('2026-09-30'), fiscalYearOf('2026-10-01'), fiscalYearOf('2025-12-31'), fiscalYearOf('')], [70, 69, 70, 69, null]);
const pso = projectStageOverview(pjRows);
eq('stage donut: stages that have projects, in working order', pso.pills.map((p) => [p.key, p.count, p.baht, p.route]), [
  ['not_submitted', 2, 300000, 'projects/list/filter/stage=not_submitted'], ['awaiting_result', 1, 1200000, 'projects/list/filter/stage=awaiting_result'],
  ['awaiting_delivery', 1, 100000.25, 'projects/list/filter/stage=awaiting_delivery'], ['delivered', 1, 400000, 'projects/list/filter/stage=delivered'],
  ['in_progress', 1, 50000, 'projects/list/filter/stage=in_progress'], ['paid', 3, 4090000.5, 'projects/list/filter/stage=paid'],
  ['closed', 1, 70000, 'projects/list/filter/stage=closed'], ['stopped', 1, 999999, 'projects/list/filter/stage=stopped']]);
eq('stage donut: sentence', [pso.say, pso.empty, projectStageOverview([]).say, projectStageOverview([]).empty], ['รับเงินแล้วมากที่สุด 3 จาก 10 โครงการ · ยังไม่ยื่น 2 · รอประกาศผล 1 · รอส่งของ 1 · ส่งของแล้ว 1 · ได้งานแล้ว 1 · ปิดงานแล้ว 1', false, 'ยังไม่มีโครงการ', true]);

// ---------- projects per customer (the first chart of the overview)
{
  const C = (more) => ({ status: 'active', bid_result: 'won', sheet_stage: 'awaiting_delivery', fiscal_year: 69, contract_value: 100, ...more });
  const rows = [
    C({ customer_id: 7, customer: { name: ' บริษัท  ก ' }, dept_code: 'rid', contract_value: 500 }),
    C({ customer_id: 7, customer: { name: 'บริษัท ก' }, status: 'done', sheet_stage: 'paid', contract_value: 250.5 }),
    C({ dept_code: ' rid ', contract_value: 300 }), C({ dept_code: 'RID', status: 'planning', bid_result: null, sheet_stage: 'awaiting_result', contract_value: 50 }),
    C({ dept_name: 'กองแผนงาน', contract_value: 40 }), C({ contract_value: 30 }), C({ contract_value: null, sheet_stage: null, status: 'done' }),
    C({ dept_code: 'DGR', fiscal_year: 70, contract_value: 900 }), C({ dept_code: 'RID', status: 'cancelled', bid_result: 'lost', contract_value: 9999 }),
    C({ dept_code: 'ABC', fiscal_year: 2569, contract_value: 20 }),
  ];
  const s = projectCustomerSummary(rows, { focusYear: 69 });
  eq('customers: bars of the year, by value, nobody last', s.bars.map((b) => [b.key, b.label, b.baht, b.count]),
    [['customer:7', 'บริษัท ก', 750.5, 2], ['dept:RID', 'RID', 350, 2], ['division:กองแผนงาน', 'กองแผนงาน', 40, 1], ['dept:ABC', 'ABC', 20, 1], ['none:', 'ไม่ระบุลูกค้า', 30, 2]]);
  eq('customers: totals and words', [s.empty, s.allYears, s.fellBack, s.yearLabel, s.customers, s.count, s.baht, s.say, s.note, s.more],
    [false, false, false, 'ปีงบ 69', 4, 8, 1190.5, 'ปีงบ 69 ลูกค้ามูลค่าสูงสุดคือ บริษัท ก 751 บาท (2 โครงการ) · รวม 4 ราย 8 โครงการ 1,191 บาท', '',
      'ไม่นับงานที่ไม่ได้หรือยกเลิก 1 โครงการ (ทุกปีงบ) · มี 2 โครงการที่ไม่ระบุลูกค้า อยู่แท่งท้ายสุด']);
  eq('customers: the split of a bar', [s.bars[0].groups, s.bars[0].sub, s.bars[1].sub, s.bars[2].sub, s.bars[1].description],
    [{ pipeline: { count: 0, baht: 0 }, won: { count: 1, baht: 500 }, done: { count: 1, baht: 250.5 } }, '2 งาน · ได้งาน 1 · รับเงิน/ปิด 1', '2 งาน · ยังไม่ได้ 1 · ได้งาน 1', '1 งาน · ได้งานแล้ว',
      'RID · ปีงบ 69 · 2 โครงการ · 350.00 บาท · ยังไม่ได้งาน 50.00 บาท (1) · ได้งาน รอส่ง/รอเก็บเงิน 300.00 บาท (1)']);
  eq('customers: routes', s.bars.map((b) => b.route), ['projects/list/filter/year=69/who=customer:7/live=1', 'projects/list/filter/year=69/who=dept:RID/live=1',
    'projects/list/filter/year=69/who=division:' + encodeURIComponent('กองแผนงาน') + '/live=1', 'projects/list/filter/year=69/who=dept:ABC/live=1', 'projects/list/filter/year=69/who=none:/live=1']);
  const t = projectCustomerSummary(rows, { focusYear: 69, top: 2 });
  eq('customers: the rest as one bar that opens the year', t.bars.map((b) => [b.key, b.label, b.baht, b.count, b.route]),
    [['customer:7', 'บริษัท ก', 750.5, 2, 'projects/list/filter/year=69/who=customer:7/live=1'], ['dept:RID', 'RID', 350, 2, 'projects/list/filter/year=69/who=dept:RID/live=1'],
      ['others', 'อื่น ๆ (2 ราย)', 60, 2, 'projects/list/filter/year=69'], ['none:', 'ไม่ระบุลูกค้า', 30, 2, 'projects/list/filter/year=69/who=none:/live=1']]);
  const a = projectCustomerSummary(rows, { focusYear: 69, allYears: true });
  eq('customers: every year', [a.yearLabel, a.count, a.bars[0].key, a.bars[0].route, a.say.split(' · ')[0]], ['ทุกปีงบ', 9, 'dept:DGR', 'projects/list/filter/who=dept:DGR/live=1', 'ทุกปีงบ ลูกค้ามูลค่าสูงสุดคือ DGR 900 บาท (1 โครงการ)']);
  const f = projectCustomerSummary(rows, { focusYear: 71 });
  eq('customers: a year without projects falls back to every year', [f.fellBack, f.allYears, f.yearLabel, f.count, f.note], [true, true, 'ทุกปีงบ', 9, 'ปีงบ 71 ยังไม่มีโครงการ จึงแสดงทุกปีงบ']);
  eq('customers: nothing', [projectCustomerSummary([]).empty, projectCustomerSummary([]).say, projectCustomerSummary([rows[8]], { focusYear: 69 }).empty], [true, 'ยังไม่มีโครงการ', true]);
}

{
  const { importJobRows, importIncomingCount } = await import('./home-data.js');
  const jobs = [
    { id: 1, product: 'ก', step: 2, state: 'open', next_date: '2026-12-20' },
    { id: 2, product: 'ข', step: 9, state: 'open', next_date: '2026-12-15' },
    { id: 3, product: 'ค', step: 5, state: 'open', next_date: '2026-12-01' },
    { id: 4, product: 'ง', step: 11, state: 'open' },
    { id: 5, product: 'จ', step: 6, state: 'cancelled' },
    { id: 6, product: 'ฉ', step: null, state: 'unconfirmed' },
    { id: 7, product: 'ช', step: 4, state: 'open' },
  ];
  const rows = importJobRows({ jobs, today: '2026-12-10' });
  eq('import job rows: open only, late first, then nearest to arriving', rows.map((x) => [x.row.id, x.phase, x.late, x.lateDays]),
    [[3, 'ordered', true, 9], [2, 'shipping', false, 0], [7, 'ordered', false, 0], [1, 'asking', false, 0], [6, 'unconfirmed', false, 0]]);
  eq('import incoming: ordered and not at the company', [importIncomingCount(jobs), importIncomingCount([]), importIncomingCount(null)], [3, 0, 0]);
}

{
  const rows = [{id:3, co:1}, {id:2, co:0}, {id:1, co:1}];
  const groups = dialogGroups(rows, row => row.co);
  eq('dialog: retain list order and keep rows without a company', [...groups], [[1,[rows[0],rows[2]]],[0,[rows[1]]]]);
  eq('dialog: no options for an empty list', dialogGroups([], row => row.co).size, 0);
}

{
  const { workflowPeek, workflowPeekFacts, workflowTotals, workflowReceivables, importIncomingCount } = await import('./home-data.js');
  const today = '2026-12-11';
  // the top of the dialog repeats the tile's own sum
  eq('peek facts: every row valued', workflowPeekFacts({ count: 2, baht: 1500, valued: 2 }, { unit: 'ใบ', amountLabel: 'วงเงินค้ำ' }), [['วงเงินค้ำ', '1,500.00 บาท']]);
  eq('peek facts: rows without a value are named', workflowPeekFacts({ count: 5, baht: 1500.5, valued: 3 }, { unit: 'ใบ' }),
    [['รวมที่ทราบ', '1,500.50 บาท'], ['ไม่ทราบยอด (ไม่รวม)', '2 ใบ']]);
  eq('peek facts: no sum on the tile, nothing to say', [workflowPeekFacts({ count: 3, note: 'x' }), workflowPeekFacts(undefined), workflowPeekFacts({ count: 0, baht: null, valued: 0 })], [[], [], []]);

  const drafts = Array.from({ length: 11 }, (_, i) => ({ id: i + 1, doc_no: 'TEST-Q' + String(i + 1).padStart(2, '0'), doc_date: '2026-12-' + String(11 - i).padStart(2, '0'),
    total: i === 3 ? null : 1000 * (i + 1), customer: { name: 'ลูกค้า ' + (i + 1) } }));
  drafts.push({ id: 12, doc_no: 'TEST-Q12', doc_date: '2026-10-01', total: 500, customer: null, customer_text: 'พิมพ์เอง' });
  const dv = workflowPeek('drafts', drafts, { today, unit: 'ใบ', money: true, partyOf: (r) => r.customer?.name || r.customer_text });
  eq('peek drafts: count is the tile count, oldest first, eight shown', [dv.count, workflowTotals(drafts, (r) => r.total).count, dv.items.length, dv.more, dv.items[0].title, dv.items[0].party, dv.items[0].when, dv.items[1].title],
    [12, 12, 8, 4, 'TEST-Q12', 'พิมพ์เอง', 'ค้างมา 71 วัน', 'TEST-Q11']);
  eq('peek drafts: split', dv.lines, [['เก่าสุด', 'ค้างมา 71 วัน'], ['ค้างเกิน 30 วัน', '1 ใบ'], ['ยังไม่ใส่ยอด', '1 ใบ']]);
  const hidden = workflowPeek('drafts', drafts, { today, unit: 'ใบ', money: false, partyOf: () => '' });
  eq('peek drafts: no sum on the tile, no amount on any row', [hidden.items.every((x) => x.baht === null), hidden.items[0].party], [true, '—']);
  eq('peek: nothing pending', [workflowPeek('drafts', [], { today, unit: 'ใบ', partyOf: () => '' }).count, workflowPeek('guarantees', null, { today }).items], [0, []]);

  const pos = [
    { id: 1, doc_no: 'TEST-PO1', doc_date: '2026-12-01', expected_date: '2026-12-20', status: 'sent', total: 100, currency: 'USD', exchange_rate: 35, supplier: { name: 'ผู้ขาย ก' } },
    { id: 2, doc_no: 'TEST-PO2', doc_date: '2026-11-01', expected_date: '2026-12-01', status: 'partial', total: 2000, currency: 'THB', vendor_name: 'ผู้ขาย ข' },
    { id: 3, doc_no: 'TEST-PO3', doc_date: '2026-12-05', expected_date: null, status: 'sent', total: null, currency: 'USD' },
    { id: 4, doc_no: 'TEST-PO4', doc_date: '2026-12-06', expected_date: '2026-12-11', status: 'issued', total: 5000, currency: 'JPY', exchange_rate: null },
  ];
  const pd = workflowPeek('poDrafts', pos, { today, money: true });
  eq('peek PO drafts: oldest first with baht and own currency', pd.items.map((x) => [x.title, x.party, x.baht, x.foreign, x.when]),
    [['TEST-PO2', 'ผู้ขาย ข', 2000, '', 'ค้างมา 40 วัน'], ['TEST-PO1', 'ผู้ขาย ก', 3500, '100.00 USD', 'ค้างมา 10 วัน'], ['TEST-PO3', '—', null, '', 'ค้างมา 6 วัน'], ['TEST-PO4', '—', null, '5,000 JPY', 'ค้างมา 5 วัน']]);
  eq('peek PO drafts: by currency', pd.lines, [['USD', '2 ใบ · 100.00 USD · ไม่ทราบยอด 1 ใบ'], ['JPY', '1 ใบ · 5,000 JPY'], ['บาท (THB)', '1 ใบ · 2,000.00 THB']]);
  eq('peek PO drafts: amounts stay out when the tile has no sum', workflowPeek('poDrafts', pos, { today, money: false }).lines, [['USD', '2 ใบ'], ['JPY', '1 ใบ'], ['บาท (THB)', '1 ใบ']]);
  const pw = workflowPeek('poWaiting', pos, { today, money: true });
  eq('peek PO waiting: past the expected day first, no date last', pw.items.map((x) => [x.title, x.when, x.late]),
    [['TEST-PO2', 'เลยกำหนดรับ 10 วัน', true], ['TEST-PO4', 'ครบกำหนดวันนี้', false], ['TEST-PO1', 'อีก 9 วัน', false], ['TEST-PO3', 'ไม่กำหนดวันรับของ', false]]);
  eq('peek PO waiting: by status', pw.lines, [['ออกแล้ว · รอส่งผู้ขาย', '1 ใบ'], ['ส่งผู้ขายแล้ว · รอของ', '2 ใบ'], ['รับของบางส่วน', '1 ใบ'], ['เลยกำหนดรับของ', '1 ใบ'], ['ไม่กำหนดวันรับของ', '1 ใบ']]);

  const jobs = [
    { id: 1, product: 'TEST ก', step: 2, state: 'open', next_date: '2026-12-20' },
    { id: 2, product: 'TEST ข', maker: 'ผู้ผลิต ข', ref_no: 'R-2', step: 9, state: 'open', next_date: '2026-12-15' },
    { id: 3, product: 'TEST ค', step: 5, state: 'open', next_date: '2026-12-01' },
    { id: 4, product: 'TEST ง', step: 11, state: 'open' },
    { id: 5, product: 'TEST จ', step: 6, state: 'cancelled' },
    { id: 6, product: 'TEST ฉ', step: null, state: 'unconfirmed' },
    { id: 7, product: 'TEST ช', step: 5, state: 'open' },
  ];
  const jv = workflowPeek('importJobs', jobs, { today, money: false });
  eq('peek import jobs: the jobs the tile counts, late first', [jv.count, importIncomingCount(jobs), ...jv.items.map((x) => [x.id, x.note, x.when, x.late, x.party, x.code])],
    [3, 3, [3, 'ขั้น 5/11 ชำระมัดจำ (Deposit)', 'เลยวันนัด 10 วัน', true, '—', ''], [2, 'ขั้น 9/11 จัดส่งสินค้า', 'อีก 4 วัน', false, 'ผู้ผลิต ข', 'R-2'], [7, 'ขั้น 5/11 ชำระมัดจำ (Deposit)', 'ไม่มีวันนัดถัดไป', false, '—', '']]);
  eq('peek import jobs: by step', jv.lines, [['ขั้น 5 ชำระมัดจำ (Deposit)', '2 งาน'], ['ขั้น 9 จัดส่งสินค้า', '1 งาน'], ['เลยวันนัดถัดไป', '1 งาน']]);

  const lg = [
    { id: 'a', subject: 'TEST LG ก', letter_no: 'L1', company_code: 'SEI', end_date: '2027-06-01', guarantee_amount: 1000 },
    { id: 'b', subject: 'TEST LG ข', end_date: '2026-11-30', guarantee_amount: 2500.5 },
    { id: 'c', subject: '', letter_no: 'L3', end_date: null, guarantee_amount: null },
    { id: 'd', subject: 'TEST LG ง', end_date: '2027-01-10', guarantee_amount: 400 },
  ];
  const gv = workflowPeek('guarantees', lg, { today, money: true });
  eq('peek LG: past the end date first, no date last', gv.items.map((x) => [x.id, x.title, x.when, x.late]),
    [['b', 'TEST LG ข', 'เลยกำหนดรับคืน 11 วัน', true], ['d', 'TEST LG ง', 'อีก 30 วัน', false], ['a', 'TEST LG ก', 'อีก 172 วัน', false], ['c', 'L3', 'ไม่ระบุวันสิ้นสุด', false]]);
  eq('peek LG: by end date', gv.lines, [['เลยกำหนดรับคืน', '1 ฉบับ · 2,500.50 บาท'], ['ครบกำหนดใน 90 วัน', '1 ฉบับ · 400.00 บาท'], ['ยังไม่ถึงกำหนด', '1 ฉบับ · 1,000.00 บาท'], ['ไม่ระบุวันสิ้นสุด', '1 ฉบับ']]);
  eq('peek LG: without money only counts', workflowPeek('guarantees', lg, { today, money: false }).lines.map((l) => l[1]), ['1 ฉบับ', '1 ฉบับ', '1 ฉบับ', '1 ฉบับ']);

  const income = [
    { id: 1, item: 'TEST งาน ก', job_no: '69-001', agency: 'หน่วยงาน ก', total: 1000, paid_amount: 1000 },
    { id: 2, item: 'TEST งาน ข', agency: '', division: 'กอง ข', total: 5000, paid_amount: 1000, project_id: 'p2' },
    { id: 3, item: 'TEST งาน ค', total: 9000, paid_amount: 0 },
    { id: 4, item: 'TEST งาน ง', total: 100, paid_amount: 250 },
  ];
  const rv = workflowPeek('receivables', income, { money: true });
  eq('peek receivables: the jobs the tile counts, largest balance first', [rv.count, workflowReceivables(income).count, ...rv.items.map((x) => [x.id, x.baht, x.when, x.party, x.projectId])],
    [2, 2, [3, 9000, 'ยังไม่ได้รับเงิน', '—', null], [2, 4000, 'รับบางส่วนแล้ว', 'กอง ข', 'p2']]);
  eq('peek receivables: split', rv.lines, [['ค้างมากสุด', 'TEST งาน ค · 9,000.00 บาท'], ['ยังไม่ได้รับเงินเลย', '1 งาน · 9,000.00 บาท'], ['รับบางส่วนแล้ว', '1 งาน · 4,000.00 บาท']]);

  const projects = [
    { id: 1, name: 'TEST โครงการ ก', job_no: '70-01', status: 'active', bid_result: 'won', contract_value: 100, end_date: '2026-12-01', customer: { name: 'ลูกค้า ก' } },
    { id: 2, name: 'TEST โครงการ ข', code: 'P-2', status: 'planning', bid_result: null, contract_value: null, end_date: null, dept_name: 'กอง ข' },
    { id: 3, name: 'TEST โครงการ ค', status: 'planning', bid_result: 'won', contract_value: 900, end_date: '2027-01-01' },
  ];
  const pv = workflowPeek('projects', projects, { today, money: true });
  eq('peek projects: nearest end date first', pv.items.map((x) => [x.id, x.code, x.party, x.when, x.late]),
    [[1, 'งาน 70-01', 'ลูกค้า ก', 'เลยวันสิ้นสุด 10 วัน', true], [3, '', '—', 'อีก 21 วัน', false], [2, 'P-2', 'กอง ข', 'ไม่ระบุวันสิ้นสุด', false]]);
  eq('peek projects: tail of the split', pv.lines.slice(-2), [['เลยวันสิ้นสุด', '1 โครงการ · 100.00 บาท'], ['ไม่ระบุวันสิ้นสุด', '1 โครงการ']]);
  eq('peek won projects: largest value', workflowPeek('projects', projects, { today, money: true, won: true }).lines.at(-1), ['มูลค่าสูงสุด', 'TEST โครงการ ค · 900.00 บาท']);

  const reqs = [
    { id: 'r1', product: 'TEST กล้อง', customer: 'ลูกค้า ก', sheet_received_at: '2026-12-09T03:00:00Z', due: '2026-12-05' },
    { id: 'r2', product: '', customer: '', sheet_received_at: '2026-11-11T03:00:00Z', due: '' },
    { id: 'r3', product: 'TEST ขาตั้ง', customer: 'ลูกค้า ค', sheet_received_at: null },
  ];
  const qv = workflowPeek('requests', reqs, { today, money: false });
  eq('peek requests: longest wait first', qv.items.map((x) => [x.id, x.title, x.party, x.when, x.late]),
    [['r2', '—', '—', 'รอ 30 วัน', false], ['r1', 'TEST กล้อง', 'ลูกค้า ก', 'รอ 2 วัน · กำหนด 2026-12-05', true], ['r3', 'TEST ขาตั้ง', 'ลูกค้า ค', '', false]]);
  eq('peek requests: split', qv.lines, [['รอนานสุด', '30 วัน'], ['เลยกำหนดที่ขอไว้', '1 รายการ'], ['ไม่ทราบวันที่ขอ', '1 รายการ']]);

  const ms = [{ id: 1, seq: 2, title: 'ส่งเครื่อง', due_date: '2026-12-20', amount: 300, project_id: 'p1', project: { code: 'P-1', name: 'TEST' } }, { id: 2, seq: 1, due_date: '2026-12-01', amount: 200, project_id: 'p1' }];
  const mv = workflowPeek('milestones', ms, { today, money: true });
  eq('peek milestones', [mv.items.map((x) => [x.title, x.party, x.when, x.projectId]), mv.lines],
    [[['งวดที่ 1', '—', 'เลยกำหนดส่งมอบ 10 วัน', 'p1'], ['งวดที่ 2 · ส่งเครื่อง', 'P-1 · TEST', 'อีก 9 วัน', 'p1']],
      [['เลยกำหนดส่งมอบ', '1 งวด · 200.00 บาท'], ['ต้องส่งมอบใน 14 วัน', '1 งวด · 300.00 บาท'], ['ไม่กำหนดวันส่งมอบ', '0 งวด']]]);
}

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
