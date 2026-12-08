// Hand-computed cases for erp/exec-data.js (normal, sparse, extreme). Run: node erp/exec-data.test.mjs
// Every expected number and sentence here was worked out by hand; add a case whenever a rule in exec-data.js changes.
import * as X from './exec-data.js';
const TODAY = '2026-12-05';
let pass = 0, fail = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); } };
const P = (k, y) => X.makePeriod(k, TODAY, y);

for(const amounts of [[0],[100,-100]]){
  const story=X.quoteStory(amounts.map(v=>({d:'2026-12-30',v})),P('month'),TODAY);
  eq('zero net is still activity, including later dates in this month',
    [story.empty,story.cur.count,story.cur.baht,story.labels.length],[false,amounts.length,0,12]);
}

// periods
eq('month period', [P('month').from, P('month').to, P('month').prevFrom, P('month').prevTo], ['2026-12-01', '2027-01-01', '2026-11-01', '2026-12-01']);
eq('year period', [P('year').from, P('year').to, P('year').prevFrom, P('year').prevTo], ['2026-01-01', '2026-12-06', '2025-01-01', '2025-12-06']);
eq('lastyear period', [P('lastyear').from, P('lastyear').to, P('lastyear').prevFrom, P('lastyear').prevTo, P('lastyear').label], ['2025-01-01', '2026-01-01', '2024-01-01', '2025-01-01', 'ปี 2568']);
eq('pick 2024', [P('pick', 2024).from, P('pick', 2024).to, P('pick', 2024).prevPhrase], ['2024-01-01', '2025-01-01', 'ปี 2566']);
eq('january month', [X.makePeriod('month', '2027-01-10').prevFrom, X.makePeriod('month', '2027-01-10').prevTo], ['2026-12-01', '2027-01-01']);
eq('plainMoney', [X.plainMoney(12400000), X.plainMoney(850000), X.plainMoney(0), X.plainMoney(900000099.99), X.plainMoney(1049999), X.plainMoney(-1250000)], ['12.4 ล้านบาท', '850,000 บาท', '0 บาท', '900 ล้านบาท', '1 ล้านบาท', '-1.3 ล้านบาท']);

// ---------- NORMAL
const qN = [{ d: '2026-12-01', v: 5000000 }, { d: '2026-12-03', v: 7400000 }, { d: '2026-11-10', v: 10500000 }, { d: '2026-03-15', v: 2000000 }, { d: '2025-12-20', v: 1000000 }];
let s = X.quoteStory(qN, P('month'), TODAY);
eq('normal quote month say', s.say, 'เดือนนี้เสนอราคาไป 12.4 ล้านบาท จาก 2 ใบ · เพิ่มขึ้น 18% จากเดือนก่อน');
eq('normal quote month values', [s.values[11], s.values[10], s.values[2], s.values[0], s.hi, s.note, s.labels[0], s.labels[11]], [12400000, 10500000, 2000000, 0, 11, '', 'ม.ค.', 'ธ.ค.']);
s = X.quoteStory(qN, P('year'), TODAY);
eq('normal quote year say', s.say, 'ปีนี้เสนอราคาไป 24.9 ล้านบาท จาก 4 ใบ · ช่วงเดียวกันของปีก่อนไม่มียอด · เดือนที่มากที่สุดคือ ธ.ค. (12.4 ล้านบาท)');
s = X.quoteStory(qN, P('lastyear'), TODAY);
eq('normal quote lastyear say', s.say, 'ปี 2568 เสนอราคาไป 1 ล้านบาท จาก 1 ใบ · ปี 2567 ไม่มียอด');
eq('normal quote lastyear note', s.note, 'มียอดเฉพาะเดือน ธ.ค.');
const invN = [{ due: '2026-12-20', out: 1000000 }, { due: '2026-11-20', out: 500000 }, { due: '2026-08-01', out: 1200000 }, { due: null, out: 300 }, { due: '2026-01-01', out: 0 }];
let a = X.agingStory(invN, TODAY);
eq('normal aging say', a.say, 'ลูกค้าค้างจ่ายรวม 2.7 ล้านบาท จาก 4 ใบ · ค้างเกิน 90 วัน 1 ใบ รวม 1.2 ล้านบาท — ควรติดตาม');
eq('normal aging values', [a.values, a.counts, a.hi, a.tone, a.total], [[1000000, 500000, 0, 0, 1200000, 300], [1, 1, 0, 0, 1, 1], 4, 'danger', 2700300]);
a = X.agingStory([{ due: '2026-12-05', out: 1 }, { due: '2026-12-04', out: 2 }, { due: '2026-11-05', out: 4 }, { due: '2026-11-04', out: 8 }, { due: '2026-09-06', out: 16 }, { due: '2026-09-05', out: 32 }], TODAY);
eq('aging boundaries', a.values, [1, 6, 8, 16, 32, 0]);
let c = X.cashStory([{ d: '2026-12-02', v: 1070000 }], [{ d: '2026-12-03', v: 800000 }, { d: '2026-11-15', v: 400000 }], [{ d: '2026-12-04', v: 250000 }], P('month'));
eq('normal cash say', c.say, 'เดือนนี้รับเงินแล้ว 800,000 บาท จ่ายค่าใช้จ่าย 250,000 บาท · เงินเข้ามากกว่าเงินออก 550,000 บาท');
eq('normal cash cmp', [c.cmpRec.text, c.cmpRec.word, c.cmpExp.text, c.cmpExp.word, c.cmpInv.text, c.values], ['เพิ่มขึ้น 100% จากเดือนก่อน', 'ดีขึ้น', 'เดือนก่อนไม่มีรายจ่าย', 'เริ่มมีรายจ่าย', 'เดือนก่อนไม่มียอด', [1070000, 800000, 250000]]);
c = X.cashStory([], [{ d: '2026-12-03', v: 100000 }], [{ d: '2026-12-04', v: 350000 }], P('month'));
eq('cash negative say', [c.say, c.tone], ['เดือนนี้รับเงินแล้ว 100,000 บาท จ่ายค่าใช้จ่าย 350,000 บาท · เงินออกมากกว่าเงินเข้า 250,000 บาท — ควรติดตาม', 'warn']);
let p = X.poStory([{ status: 'issued', baht: 2641405.28, due: '2026-12-25' }, { status: 'sent', baht: 212998.94, due: '2026-12-01' }, { status: 'partial', baht: null, due: null }, { status: 'received', baht: 5, due: '2026-01-01' }], TODAY);
eq('normal po say', p.say, 'มีใบสั่งซื้อรอรับของ 3 ใบ รวมประมาณ 2.9 ล้านบาท (ไม่รวม 1 ใบที่ไม่มีอัตราแลกเปลี่ยน) · เลยกำหนดรับของแล้ว 1 ใบ — ควรติดตาม');
eq('normal po values', [p.values, p.baht, p.late], [[1, 1, 1], 2854404.22, 1]);
const jobs = [{ d: '2026-02-01', name: 'A', net: 500000 }, { d: '2026-06-01', name: 'B', net: 1500000 }, { d: '2026-07-01', name: 'C', net: -200000 }, { d: '2025-07-01', name: 'D', net: 9 }, { d: '2026-08-01', name: 'E', net: 100000 }, { d: '2026-08-02', name: 'F', net: 90000 }, { d: '2026-08-03', name: 'G', net: 80000 }];
let j = X.jobStory(jobs, P('year'));
eq('normal jobs say', j.say, 'ปีนี้มี 6 งาน กำไรรวม 2.1 ล้านบาท · กำไรมากที่สุดคือ “B” 1.5 ล้านบาท · ขาดทุน 1 งาน — ควรติดตาม');
eq('normal jobs shown', [j.labels, j.values, j.more, j.total], [['B', 'A', 'E', 'F', 'C'], [1500000, 500000, 100000, 90000, -200000], 'แสดง 5 งาน จากทั้งหมด 6 งาน', 2070000]);

// ---------- SPARSE
s = X.quoteStory([{ d: '2026-12-02', v: 15000 }], P('month'), TODAY);
eq('sparse quote say', [s.say, s.note, s.empty], ['เดือนนี้เสนอราคาไป 15,000 บาท จาก 1 ใบ · เดือนก่อนไม่มียอด', 'มียอดเฉพาะเดือน ธ.ค.', false]);
s = X.quoteStory([], P('month'), TODAY);
eq('empty quote', [s.say, s.empty, s.note], ['เดือนนี้ยังไม่มีใบเสนอราคา', true, '']);
s = X.quoteStory([{ d: '2026-11-02', v: 15000 }], P('month'), TODAY);
eq('sparse quote none this month', s.say, 'เดือนนี้ยังไม่มีใบเสนอราคา (เดือนก่อน 15,000 บาท)');
eq('empty aging', X.agingStory([], TODAY).say, 'ตอนนี้ไม่มีลูกค้าค้างจ่าย');
eq('sparse aging', X.agingStory([{ due: '2026-12-30', out: 1070 }], TODAY).say, 'ลูกค้าค้างจ่ายรวม 1,070 บาท จาก 1 ใบ · ยังไม่มีใบที่เกินกำหนด');
eq('sparse aging late', X.agingStory([{ due: '2026-12-04', out: 1070 }, { due: '2026-12-04', out: 1070 }], TODAY).say, 'ลูกค้าค้างจ่ายรวม 2,140 บาท จาก 2 ใบ · เกินกำหนดแล้ว 2 ใบ รวม 2,140 บาท — ควรติดตาม');
eq('empty cash', X.cashStory([], [], [], P('year')).say, 'ปีนี้ยังไม่มีการวางบิล รับเงิน หรือค่าใช้จ่าย');
p = X.poStory([{ status: 'issued', baht: 53500, due: '2026-12-01', type: 'domestic' }, { status: 'issued', baht: 36380, due: '2026-12-20', type: 'import' }, { status: 'sent', baht: 214, due: null, type: 'domestic' }], TODAY);
eq('po split', [p.say, p.subs, p.labels], ['มีใบสั่งซื้อรอรับของ 3 ใบ (ในประเทศ 2 ใบ · ต่างประเทศ 1 ใบ) รวมประมาณ 90,094 บาท · เลยกำหนดรับของแล้ว 1 ใบ — ควรติดตาม', ['ในประเทศ 1 · ต่างประเทศ 1', 'ในประเทศ 1', ''], ['ออกแล้ว · รอส่งผู้ขาย', 'ส่งผู้ขายแล้ว · รอของ', 'รับของบางส่วน']]);
eq('empty po', X.poStory([], TODAY).say, 'ตอนนี้ไม่มีใบสั่งซื้อที่รอรับของ');
eq('sparse po', X.poStory([{ status: 'ordered', baht: 5999.97 * 35.5, due: null }], TODAY).say, 'มีใบสั่งซื้อรอรับของ 1 ใบ รวมประมาณ 212,999 บาท · ยังไม่มีใบที่เลยกำหนดรับของ');
eq('empty jobs', X.jobStory([], P('pick', 2024)).say, 'ปี 2567 ยังไม่มีงานที่บันทึกต้นทุน');
eq('one losing job', X.jobStory([{ d: '2026-05-05', name: '', net: -1234567 }], P('year')).say, 'ปีนี้มี 1 งาน ขาดทุนรวม 1.2 ล้านบาท · ขาดทุน 1 งาน — ควรติดตาม');

// ---------- EXTREME
const qX = [{ d: '2026-12-01', v: 899999999.99 }, { d: '2026-12-02', v: 100 }, { d: '2026-11-11', v: 250000 }, { d: '2026-10-11', v: 100 }];
s = X.quoteStory(qX, P('month'), TODAY);
eq('extreme quote say', s.say, 'เดือนนี้เสนอราคาไป 900 ล้านบาท จาก 2 ใบ · เพิ่มขึ้นเป็น 3,600 เท่าของเดือนก่อน');
eq('extreme quote note', s.note, 'เดือน ธ.ค. สูงกว่าเดือนอื่นมาก แท่งอื่นจึงดูสั้น ให้อ่านตัวเลขที่กำกับแต่ละแท่ง');
eq('extreme sum exact', s.cur.baht, 900000099.99);
const u = X.chartUnit(Math.max(...s.values));
eq('extreme unit labels', [u.label, u.text(900000099.99), u.text(250000), u.text(100), u.text(0)], ['ล้านบาท', '900', '0.3', 'น้อยกว่า 0.1', '0']);
eq('unit thousand', [X.chartUnit(850000).label, X.chartUnit(850000).text(850000), X.chartUnit(850000).text(1234), X.chartUnit(850000).text(20)], ['พันบาท', '850', '1.2', 'น้อยกว่า 0.1']);
eq('unit baht', [X.chartUnit(9999).label, X.chartUnit(9999).text(1234.56)], ['บาท', '1,235']);
eq('compare down', X.compare(50, 100, 'เดือนก่อน'), { dir: 'down', text: 'ลดลง 50% จากเดือนก่อน', word: 'ลดลง', tone: 'warn' });
eq('compare flat', X.compare(1004, 1000, 'เดือนก่อน').text, 'ใกล้เคียงกับเดือนก่อน');
eq('compare to zero', X.compare(0, 100, 'ปี 2567').text, 'ลดลง 100% จากปี 2567');
// money going out: arrow, colour and word tell one story
eq('compare expense up', X.compare(150, 100, 'เดือนก่อน', 'expense'), { dir: 'up', text: 'จ่ายเพิ่มขึ้น 50% จากเดือนก่อน', word: 'ต้องติดตาม', tone: 'warn' });
eq('compare expense starts', X.compare(150, 0, 'เดือนก่อน', 'expense'), { dir: 'none', text: 'เดือนก่อนไม่มีรายจ่าย', word: 'เริ่มมีรายจ่าย', tone: '' });
eq('compare expense down', X.compare(50, 100, 'เดือนก่อน', 'expense'), { dir: 'down', text: 'จ่ายลดลง 50% จากเดือนก่อน', word: 'จ่ายน้อยลง', tone: 'ok' });
a = X.agingStory([{ due: '2020-01-01', out: 899999999.99 }, { due: '2026-12-30', out: 100 }], TODAY);
eq('extreme aging', [a.say, a.note], ['ลูกค้าค้างจ่ายรวม 900 ล้านบาท จาก 2 ใบ · ค้างเกิน 90 วัน 1 ใบ รวม 900 ล้านบาท — ควรติดตาม', 'ช่วง “เกิน 90 วัน” สูงกว่าช่วงอื่นมาก แท่งอื่นจึงดูสั้น ให้อ่านตัวเลขที่กำกับแต่ละแท่ง']);
// 500 documents of 0.10 baht: float sums would drift, satang sums do not
eq('satang sum', X.sumRange(Array.from({ length: 500 }, () => ({ d: '2026-12-01', v: 0.1 })), '2026-12-01', '2027-01-01'), { baht: 50, count: 500 });
eq('compare nearly gone', X.compare(286309.83, 900450000, 'เดือนก่อน').text, 'ลดลงมากกว่า 99% จากเดือนก่อน');
// the three scenarios checked on the dev database (TEST-SW2 quotations), computed by hand from the list page
const base = [321, 2686.89, 2686.89, 321, 27286.07, 321.09, 2686.89].map((v) => ({ d: '2026-12-04', v }));
const big = [...base, { d: '2026-10-15', v: 100 }, { d: '2026-11-10', v: 900000000 }, { d: '2026-11-20', v: 450000 }, { d: '2026-09-09', v: 1200000 }, { d: '2026-12-03', v: 250000 }, { d: '2025-11-18', v: 600000 }];
let q = X.quoteStory(big, P('month'), TODAY);
eq('db extreme month', [q.say, q.note], ['เดือนนี้เสนอราคาไป 286,310 บาท จาก 8 ใบ · ลดลงมากกว่า 99% จากเดือนก่อน', 'เดือน พ.ย. สูงกว่าเดือนอื่นมาก แท่งอื่นจึงดูสั้น ให้อ่านตัวเลขที่กำกับแต่ละแท่ง']);
q = X.quoteStory(big, P('year'), TODAY);
eq('db extreme year', q.say, 'ปีนี้เสนอราคาไป 901.9 ล้านบาท จาก 12 ใบ · เพิ่มขึ้นเป็น 1,503.2 เท่าของช่วงเดียวกันของปีก่อน · เดือนที่มากที่สุดคือ พ.ย. (900.5 ล้านบาท)');
const mid = big.filter((r) => r.v !== 100 && r.v !== 900000000);
q = X.quoteStory(mid, P('month'), TODAY);
eq('db normal month', [q.say, q.note], ['เดือนนี้เสนอราคาไป 286,310 บาท จาก 8 ใบ · ลดลง 36% จากเดือนก่อน', '']);
q = X.quoteStory(mid, P('year'), TODAY);
eq('db normal year', q.say, 'ปีนี้เสนอราคาไป 1.9 ล้านบาท จาก 10 ใบ · เพิ่มขึ้นเป็น 3.2 เท่าของช่วงเดียวกันของปีก่อน · เดือนที่มากที่สุดคือ ก.ย. (1.2 ล้านบาท)');
// Acceptance: cash dates may be in another month or year from the expense document.
const booked = [
  { doc_date: '2026-12-01', amount: 200, vat_amount: 14, paid: false },
  { doc_date: '2026-12-04', amount: 123.45, vat_amount: 0, paid: false },
  { doc_date: '2026-11-28', amount: 100, vat_amount: 7, paid: true, paid_date: '2026-12-04' },
];
const receiptRows = [{ doc_date: '2026-12-02', amount: 27258.13, wht_amount: 774.03 }];
const dec = X.monthlyFinance(2026, [{ doc_date: '2026-12-04', subtotal: 29041.08 }], receiptRows, booked, booked)[11];
eq('December accounting and cash are separate', dec, { ym: '2026-12', invoiced: 29041.08, received: 28032.16,
  wht: 774.03, expenses: 323.45, cashIn: 27258.13, cashOut: 107, net: 27151.13 });
eq('paid by payment date; no guessed date', X.paidExpenseRows([...booked, { paid: true, amount: 999 }]), [{ d: '2026-12-04', v: 107 }]);
eq('executive December net cash', X.cashStory([], [{ d: '2026-12-02', v: 27258.13 }], X.paidExpenseRows(booked), P('month')).diff, 27151.13);
eq('prior-year bill paid in January', X.monthlyFinance(2027, [], [], [], [{ doc_date: '2026-12-31', paid: true,
  paid_date: '2027-01-01', amount: 10, vat_amount: 0.7 }])[0].net, -10.7);
const future = [{d:'2026-01-01',v:128.40},{d:'2026-11-15',v:428},{d:TODAY,v:36566.63},{d:'2026-12-31',v:1000}];
const ytd = X.quoteStory(future, P('year'), TODAY);
eq('YTD excludes future December entries from bars, counts and sentence',
  [ytd.cur.baht, ytd.values[11], ytd.counts[11], ytd.say.includes('37,567')], [37123.03,36566.63,1,false]);
eq('whole month still includes month-end', X.quoteStory(future, P('month'), TODAY).cur.baht, 37566.63);
eq('undated debt is separate', X.agingStory([{due:null,out:2140}],TODAY).lateN,0);
const tiedJobs = X.jobStory(['A', 'B'].map(name => ({ d: TODAY, name, net: 40 })), P('month'));
eq('two equally profitable jobs', [tiedJobs.say.includes('เท่ากัน 2 งาน'), tiedJobs.hi], [true, -1]);
const tiedMonths = X.quoteStory([{ d: '2026-11-01', v: 100 }, { d: TODAY, v: 100 }], P('year'), TODAY);
eq('two equal months', [tiedMonths.say.includes('เท่ากัน 2 เดือน'), tiedMonths.hi], [true, -1]);
console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
