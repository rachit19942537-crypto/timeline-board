// Hand-worked cases for erp/insights-biz-data.js. Run: node erp/insights-biz-data.test.mjs
import { salesPack, profitPack, receivablePack, guaranteePack, importPack, yearOf, beYear, WIN_RATE_REASON, DOUBLE_COUNT_RULE, MIN_STEP_SAMPLES } from './insights-biz-data.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a === b) pass++;
  else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); }
};

eq('year', [yearOf('2570'), yearOf('70'), yearOf('กองทุน 70'), yearOf(''), beYear(70), beYear(2570)], [70, 70, 70, null, 2570, 2570]);

const contracts = [
  { id: 'C1', fiscal_year: '2568', status: 'ได้งาน', sale_total: 1000, agency: 'กรมน้ำ', brand: 'seba', product: 'Dipper', contract_no: 'J1' },
  { id: 'C2', fiscal_year: '2569', status: 'ส่งมอบแล้ว', sale_total: 400.5, agency: 'กรมน้ำ', product: 'X' },
  { id: 'C3', fiscal_year: '2569', status: 'เสนอราคา', sale_total: 999, agency: 'กรมน้ำ' },
  { id: 'C4', fiscal_year: '2569', status: 'ได้งาน', sale_total: null, agency: 'กรมน้ำ' },
  { id: 'C5', fiscal_year: '2570', status: 'ได้งาน', sale_total: 200, agency: 'กรมใหม่', deleted_at: 'x' },
  { id: 'C6', fiscal_year: '2570', status: 'ได้งาน', sale_total: 200, agency: 'RID', product: 'Hanna meter', contract_no: 'JOB9' },
];
const projects = [
  { id: 'P1', fiscal_year: 71, contract_value: 1000, sheet_stage: 'not_submitted', status: 'planning', name: 'รอเสนอ' },
  { id: 'P2', fiscal_year: 70, contract_value: 500, sheet_stage: 'delivered', status: 'planning', bid_result: 'won', name: 'ส่งแล้ว' },
  { id: 'P3', fiscal_year: 70, contract_value: 800, sheet_stage: 'paid', status: 'planning', name: 'รับเงินแล้ว' },
  { id: 'P4', fiscal_year: 70, contract_value: 900, bid_result: 'lost', status: 'cancelled', name: 'ไม่ได้' },
  { id: 'P5', fiscal_year: 70, contract_value: 999, job_no: 'JOB9', name: 'งานคู่', status: 'active', bid_result: 'won' },
];
const sales = salesPack(contracts, projects, { asOf: '2026-12' });
eq('win rate stays unknown', [sales.winRate, sales.winRateReason, sales.rule], [null, WIN_RATE_REASON, DOUBLE_COUNT_RULE]);
eq('won sales ignore quotes, blanks, deleted rows and projects', [sales.wonCount, sales.missingSale, sales.quoteCount, sales.wonTotal, sales.wonByYear], [
  3, 1, 1, 1600.5,
  [{ key: 68, label: 'ปีงบ 68', total: 1000, count: 1 }, { key: 69, label: 'ปีงบ 69', total: 400.5, count: 1 }, { key: 70, label: 'ปีงบ 70', total: 200, count: 1 }],
]);
eq('a matched project is not added onto the contract', [sales.overlap.pairs, sales.wonByYear.find((r) => r.key === 70).total], [[{ contractId: 'C6', projectId: 'P5', how: 'key' }], 200]);
eq('stopped buyer missed the newest year', sales.stopped, [{ agency: 'กรมน้ำ', lastYear: 69, be: 2569, total: 400.5, count: 1 }]);
eq('work in hand skips paid and lost', [sales.inHandCount, sales.inHandTotal, sales.inHandByStage.map((r) => [r.key, r.total])], [3, 2499, [['not_submitted', 1000], ['delivered', 500], ['in_progress', 999]]]);
eq('scenarios are value times the assumed chance', [sales.scenarios.low.total, sales.scenarios.mid.total, sales.scenarios.high.total], [1199.3, 1599.15, 1949.05]);
const custom = salesPack(contracts, projects, { asOf: '2026-12', overrides: { not_submitted: 0.5 } });
eq('a stage slider replaces only that stage', custom.scenarios.mid.total, 1799.15);

const flat = [];
for (let year = 2022; year <= 2024; year++) {
  for (let month = 1; month <= 12; month++) {
    flat.push({ id: 'F' + year + month, fiscal_year: '', status: 'ได้งาน', sale_total: 100, contract_date: `${year}-${String(month).padStart(2, '0')}-01` });
  }
}
const outlook = salesPack(flat, [], { asOf: '2025-01' });
eq('three flat years forecast the same month', [outlook.forecast.confidence, outlook.forecast.months.map((m) => m.mid), outlook.forecast.yearly], [
  'good', Array(12).fill(100), { year: 2026, low: 1200, mid: 1200, high: 1200 },
]);
const gappy = flat.filter((r) => r.contract_date !== '2024-12-01');
eq('a missing month drops that year from the forecast', salesPack(gappy, [], { asOf: '2025-01' }).forecast.confidence, 'low');

const reports = [
  { id: 'A', job_name: 'เอ', customer: 'ก', product: 'Hanna', fiscal_year: '2570', sales: 1000, net: 200 },
  { id: 'B', job_name: 'บี', customer: 'ก', product: 'Hanna', fiscal_year: '2570', sales: 100, net: 5 },
  { id: 'C', job_name: 'ซี', customer: 'ก', product: 'Hanna', fiscal_year: '2570', sales: 0, net: 10 },
  { id: 'D', job_name: 'งานเปิด', customer: 'ข', product: 'X', fiscal_year: '71', sales: 200, net: 40 },
  { id: 'E', job_name: 'ไม่มีคู่', customer: 'ค', product: 'X', fiscal_year: '70', sales: 100, net: 50 },
];
const jobs = [{ id: 'J', name: 'งานเปิด', fiscal_year: 71, sheet_stage: 'not_submitted', status: 'planning' }];
const profit = profitPack(reports, jobs, {});
eq('margin and the default 10 percent line', [profit.planned, profit.below.map((r) => [r.name, r.margin]), profit.byProduct.find((r) => r.key === 'Hanna').margin], [305, [['บี', 5]], 18.64]);
eq('planned profit of matched open work uses the same chances', [profit.labelNote.includes('ไม่ใช่กำไรจากใบแจ้งหนี้'), profit.matched, profit.unmatchedNet, profit.scenarios.mid.total], [true, 1, 265, 12]);

const income = [
  { id: '1', fiscal_year: 2568, company_id: 1, agency: 'ก', item: 'หนึ่ง', total: 1000, received: 250, status: 'ยังไม่ครบ' },
  { id: '2', fiscal_year: 2568, company_id: 1, agency: 'ก', item: 'สอง', total: 100, received: 100, status: 'ครบแล้ว' },
  { id: '3', fiscal_year: 2569, company_id: 2, agency: 'ข', item: 'สาม', total: 400, received: 0, status: 'ยังไม่ได้รับเงิน' },
  { id: '4', fiscal_year: 2569, company_id: 2, agency: 'ข', item: 'สี่', total: null, received: 0, status: 'ยังไม่ได้รับเงิน' },
];
const payments = [
  { received_on: '2026-01-02', amount: 10 },
  { received_on: null, amount: 5 },
  { received_on: '2026-02-02', amount: 9, deleted_at: 'x' },
];
const due = receivablePack(income, payments, [{ id: 1, code: 'SEI' }, { id: 2, code: 'BDS' }]);
eq('outstanding skips settled jobs and undated payments', [due.outstanding, due.collected, due.datedPayments, due.timing, due.unknownTotal, due.byCompany.map((r) => [r.key, r.total]), due.biggest.map((r) => r.name)], [
  1150, 23.33, 1, null, 1, [['SEI', 750], ['BDS', 400]], ['หนึ่ง', 'สาม'],
]);
eq('no days-to-pay sentence names the dated count', due.timingReason, 'ข้อมูลยังไม่พอ จะไม่เดาว่าจะได้เงินในกี่วัน เพราะวันที่รับเงินมีบันทึก 1 รายการ');

const today = new Date(2026, 11, 12);
const guarantees = guaranteePack([
  { id: 'g1', company_code: 'SEI', subject: 'TEST-INSB-A', guarantee_amount: 1000, start_date: '2026-10-01', end_date: '2027-06-15', returned: false, bank: 'กสิกร', pool_code: 'P1' },
  { id: 'g2', company_code: 'SEI', subject: 'TEST-INSB-B', guarantee_amount: 300, start_date: '2025-01-01', end_date: '2026-01-01', returned: false, bank: 'กสิกร', pool_code: 'P1' },
  { id: 'g3', company_code: 'SEI', subject: 'TEST-INSB-C', guarantee_amount: 999, start_date: '2026-01-01', end_date: '2027-01-01', returned: true, bank: 'กสิกร' },
  { id: 'g4', company_code: 'SEI', subject: 'TEST-INSB-D', guarantee_amount: 50, start_date: '2026-10-01', end_date: null, returned: false, bank: 'กสิกร' },
], [
  { id: 'L', fiscal_year: 2570, bank: 'กสิกร', branch: '', owner_code: 'SEI', pool_codes: ['P1'], collateral: false, limit_amount: 5000, reported_left: 2000 },
], today);
eq('open letters, overdue, no end date, and the pool after 24 months', [
  guarantees.openCount, guarantees.openAmount, guarantees.overdue.map((r) => r.subject), guarantees.noEnd.map((r) => r.subject),
  guarantees.schedule.find((m) => m.label.startsWith('มิ.ย.')), guarantees.pools[0],
], [
  1, 1000, ['TEST-INSB-B'], ['TEST-INSB-D'],
  { label: 'มิ.ย. 70', count: 1, total: 1000, month: '2027-06' },
  { id: 'L', bank: 'กสิกร', branch: '', name: 'กสิกร', limit: 5000, used: 3000, left: 2000, openAmount: 1000, freeing: 1000, usedAfter: 2000 },
]);

const imports = [];
for (let i = 0; i < 10; i++) {
  imports.push({ id: 's' + i, product: 'ของ ' + i, state: 'active', step: 2, step1_date: '2026-01-01', step2_date: '2026-01-11', step_changed_at: '2026-01-01T00:00:00Z', contract_due: '2026-12-20' });
}
imports.push({ id: 'late', product: 'เลยกำหนด', state: 'active', step: 2, step_changed_at: '2026-06-01T00:00:00Z', contract_due: '2026-12-01' });
imports.push({ id: 'cx', product: 'ยกเลิก', state: 'cancelled', step: 4, cancel_reason: 'หยุด' });
imports.push({ id: 'uq', product: 'ยังไม่ยืนยัน', state: 'unconfirmed', step: null });
const track = importPack(imports, '2026-12-12');
eq('lead time needs 10 jobs and then stands on its own', [track.lead.find((s) => s.step === 2), track.leadReady, track.minSamples, track.perStep.find((s) => s.step === 2).count, track.unconfirmed, track.cancelled], [
  { step: 2, label: '2 ขอใบเสนอราคา', samples: 10, median: 10, enough: true }, false, MIN_STEP_SAMPLES, 11, 1, 1,
]);
eq('stuck days and a due date, with no arrival while later steps are thin', [track.stuck[0].days, track.dueLate.length, track.dueSoon[0].due, track.arrivalFor(imports[0])], [345, 1, '2026-12-20', null]);

if (fail) { console.log(fail + ' failed, ' + pass + ' passed'); process.exit(1); }
console.log(pass + ' passed');
