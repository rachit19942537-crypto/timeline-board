// Hand-worked cases for supabase/import/budget_jobs_import.mjs. Run: node supabase/import/budget_jobs_import.test.mjs
// Fictional rows only (fixtures/budget-jobs: the two header rows and the section / stop-row shapes of the real tabs).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TABS, STATUS, num, norm, deptNorm, coNorm, statusOf, yearOf, parseDeadline, parseCSV, detectLayout, gridToRows,
  budgetSource, fiscalYear, subjectKey, jobKey, sourceRef, toProjects, readFolder, dryRun, toSql,
} from './budget_jobs_import.mjs';

let pass = 0, fail = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); } };
const yes = (name, value) => eq(name, Boolean(value), true);
const here = fileURLToPath(new URL('.', import.meta.url));
const folder = join(here, 'fixtures', 'budget-jobs');
const grid = (tab) => parseCSV(readFileSync(join(folder, `tab${tab}.csv`), 'utf8'));
const tally = (list, keyOf) => list.reduce((o, r) => ({ ...o, [keyOf(r)]: (o[keyOf(r)] || 0) + 1 }), {});

/* ---------------------------------------------------------------- small rules of the dashboard */
eq('num plain', [num('1,234.50'), num(' 12 '), num('-3'), num(''), num('1 ชุด'), num('0.2%'), num(null)], [1234.5, 12, -3, null, null, null, null]);
eq('norm', norm('  a \n b\t c '), 'a b c');
eq('deptNorm', [deptNorm(''), deptNorm('-'), deptNorm('เอกชน'), deptNorm('บ.เอกชน'), deptNorm('บ. เอกชน'), deptNorm('rid'), deptNorm('hydro dept.'), deptNorm('กรม ก')],
  ['ไม่ระบุ', 'ไม่ระบุ', 'บ.เอกชน', 'บ.เอกชน', 'บ.เอกชน', 'RID', 'Hydro DEPT.', 'กรม ก']);
eq('coNorm', coNorm(' sei '), 'SEI');
eq('statusOf', ['ยังไม่ยื่น 1,000', 'งบกองทุน (ยังไม่ยื่น)', 'งบเอกชน', 'รอยื่นงาน', 'รอประกาศผล', 'รอส่งของ เซ็นสัญญาแล้ว', 'เซ็นสัญญาแล้ว', 'ส่งของเรียบร้อย', 'ส่งของแล้ว รอรับเงิน', 'รับเงินแล้ว', 'อะไรก็ไม่รู้', ''].map(statusOf),
  [0, 0, 0, 1, 2, 3, 3, 4, 4, 5, -1, -1]);
eq('yearOf', [yearOf('งบ 69'), yearOf('68'), yearOf(''), yearOf('ปี 2569')], ['69', '68', '', '25']);
eq('deadline', ['งาน ก (หมดสญ. 23 ธค 69)', '(หมด 10 กย 69)', '(หมดสญ 3 พค 2569)', '(หมดสญ. 28 พฤษภาคม 2569)', '(หมดสัญญา 1 พ.ย. 70)', '(หมดสญ. 5 มค 70)', 'หมดสญ. 31 กพ 69', 'ไม่มีวัน', '(หมดสญ. 3 xx 69)'].map(parseDeadline),
  ['2026-12-23', '2026-09-10', '2026-05-03', '2026-05-28', '2027-11-01', '2027-01-05', '2026-03-03', null, null]);
eq('csv', parseCSV('a,"b,1","c ""x"""\r\n1,,\n"two\nlines",z'), [['a', 'b,1', 'c "x"'], ['1', '', ''], ['two\nlines', 'z']]);

/* ---------------------------------------------------------------- the two tabs */
eq('layout 69', detectLayout(grid('69')), { win: 14, co: 16, rival: 17, lead: 18, fineRate: 19, finePerDay: 20, job: 21, quo: {} });
eq('layout 70', detectLayout(grid('70')), { win: -1, co: 14, rival: 15, lead: 16, fineRate: 18, finePerDay: 19, job: 17, quo: { SEI: 21, SWE: 22, BDS: 23, SH: 24 } });
const r69 = gridToRows(grid('69'), { tab: '69' }), r70 = gridToRows(grid('70'), { tab: '70' });
eq('rows 69', r69.length, 12);
eq('rows 70', r70.length, 8);
eq('status 69', tally(r69, (r) => r.status), { 'ยังไม่ยื่น': 3, 'รอส่งของ': 3, 'ส่งของแล้ว': 3, 'รับเงินแล้ว': 3 });
eq('status 70', tally(r70, (r) => r.status), { 'ยังไม่ยื่น': 6, 'รอประกาศผล': 2 });
eq('sections 70', [...new Set(r70.map((r) => r.section))], ['งบกองทุน (ยังไม่ยื่น)', 'งบปี 70 bidding (ยังไม่ยื่น)', 'งบเอกชน', 'รอประกาศผล']);
const a = r69[3], b = r70[0];
eq('row 69/4', [a.sheetRow, a.no, a.runner, a.budgetYear, a.year, a.dept, a.division, a.subject, a.qty, a.qtyN, a.unit, a.budget, a.win, a.amount, a.co, a.rival, a.lead, a.fineRate, a.finePerDay, a.fineDay, a.job, a.status, a.statusIdx, a.deadline],
  [9, '4', 'RN4', 'งบ 69', '69', 'กรมตัวอย่าง ข', 'กองตัวอย่าง 4', 'งานตัวอย่าง 4', '5', 5, 4000, 20000, 19800, 19800, 'SEI', '', null, '0.2%', '400', 400, '', 'รอส่งของ', 3, null]);
eq('row 70/1', [b.win, b.amount, b.co, b.lead, b.job, b.quo, b.deadline, b.brand, b.model, b.key],
  [null, 2000, 'SWE', 61, 'SE69001', { SEI: 'QT-EX-1' }, '2026-12-11', 'BrandX', '', '70|งบกองทุน (ยังไม่ยื่น)|กรมตัวอย่าง ข|กองตัวอย่าง 1|งานตัวอย่าง 1 (หมดสญ. 11 ธค 69)#1']);
eq('private dept', r69[1].dept, 'บ.เอกชน');

// the shapes the real tabs add: very wide rows, blank and subtotal rows inside a section, the other stop rows
const head = grid('70').slice(0, 2);
const wide = (cells) => [...cells, ...Array(190 - cells.length).fill('')];
const job = (n, extra = {}) => { const g = wide(['' + n, 'RN', '', 'งบ 70', 'กรม ก', 'กอง ' + n, 'งาน ' + n, '', '1', '', '', '100', '100', '', 'SEI']); for (const [k, v] of Object.entries(extra)) g[k] = v; return g; };
const stops = (stop) => gridToRows([...head.map(wide), wide(['', '', '', '', '', '', 'รอยื่นงาน']), job(1), wide([]), wide(['', '', '', '', '', '', '', '', '', '', '', '', '100']),
  job(2), job(2), wide(['', '', '', '', '', '', 'หมวดที่ไม่รู้จัก']), job(3), stop, job(4)], { tab: '70' });
const s = stops(wide(['', '', '', '', '', '', '', 'H = สูง']));
eq('wide rows', s.map((r) => [r.subject, r.status, r.statusIdx, r.key.split('#')[1]]), [['งาน 1', 'รอยื่นงาน', 1, '1'], ['งาน 2', 'รอยื่นงาน', 1, '1'], ['งาน 2', 'รอยื่นงาน', 1, '2'], ['งาน 3', 'อื่น ๆ', 6, '1']]);
eq('stop: update price', stops(wide(['', 'Update Price 1/1'])).length, 4);
eq('stop: link', stops(wide(['', '', '', 'https://example.invalid'])).length, 4);
eq('stop: year total', stops(wide(['รวม 70 ทั้งปี'])).length, 4);
eq('no stop', stops(wide([])).length, 5);
// a row with a department but no subject is a job; a heading needs an empty year cell
eq('dept only', gridToRows([...head, job(1, { 6: '' })], { tab: '70' }).length, 1);
eq('heading with year is a job', gridToRows([...head, wide(['', '', '', 'งบ 70', '', '', 'ข้อความ'])], { tab: '70' }).length, 1);

/* ---------------------------------------------------------------- job → project */
eq('budget source', ['งบกองทุน (ยังไม่ยื่น)', 'งบปี 70 bidding (ยังไม่ยื่น)', 'ใบสั่งซื้อ (ยังไม่ยื่น)', 'งบเอกชน', 'รอประกาศผล', ''].map(budgetSource), ['งบกองทุน', 'Bidding', 'ใบสั่ง', 'งบเอกชน', '', '']);
const fy = (budgetYear, tab = '69', o) => fiscalYear({ budgetYear, year: yearOf(budgetYear), tab }, o);
eq('fiscal year', [fy('งบ 69'), fy(''), fy('68'), fy('งบ 68'), fy('ปี 2569'), fy('งบ 68', '69', { fromTab: true }), fy('', '70')], ['69', '69', '68', '68', '69', '69', '70']);
eq('subject key', [subjectKey('งาน ก (หมดสญ. 23 ธค 69)'), subjectKey('งาน ก  (หมด 1 มค 70) ระยะ 2'), subjectKey('งาน ก (ระยะ 2)')], ['งาน ก', 'งาน ก ระยะ 2', 'งาน ก (ระยะ 2)']);
eq('job key', [jobKey(' se 69001 '), jobKey(null)], ['SE69001', '']);
yes('source ref', /^budget-jobs:69:[0-9a-f]{20}$/.test(sourceRef('69', 'x')));

const sheet = readFolder(folder);
const P = sheet.projects;
eq('projects', [P.length, sheet.missing, sheet.listed], [20, [], { 69: 12, 70: 8 }]);
eq('refs unique', new Set(P.map((p) => p.source_ref)).size, 20);
eq('stages', tally(P, (p) => `${p.status}/${p.bid_result}/${p.stage}`),
  { 'planning/null/not_submitted': 9, 'active/won/awaiting_delivery': 3, 'active/won/delivered': 3, 'done/won/paid': 3, 'planning/null/awaiting_result': 2 });
eq('project 69/4', { ...P[3], note: P[3].note.split('\n') }, {
  seq: 4, tab: '69', sheetStatus: 'รอส่งของ', statusIdx: 3, source_ref: sourceRef('69', '69|กรมตัวอย่าง ข|กองตัวอย่าง 4|งานตัวอย่าง 4'),
  name: 'งานตัวอย่าง 4', company: 'SEI', status: 'active', bid_result: 'won', stage: 'awaiting_delivery',
  contract_value: '19800.00', end_date: null, fiscal_year_label: '69', budget_source: '', dept_code: 'กรมตัวอย่าง ข', dept_name: 'กองตัวอย่าง 4', product: '',
  quantity: '5', unit_price: '4000', runner_up: '', job_no: '',
  note: ['ที่มา: ชีตงานงบ 69 · สถานะในชีต: รอส่งของ', 'งบประมาณรวม: 20,000', 'ราคาที่ชนะ: 19,800.00', 'Field Runner: RN4', 'อัตราค่าปรับ: 0.2%', 'ค่าปรับวันละ: 400'],
});
eq('project 69/3', [P[2].contract_value, P[2].end_date, P[2].product, P[2].runner_up, P[2].job_no], ['12000', '2026-12-13', 'BrandX M-3', 'SEI', 'SE69003']);
eq('project 70/1', [P[12].fiscal_year_label, P[12].budget_source, P[12].job_no, P[12].note.split('\n').slice(-2)],
  ['70 / งบกองทุน', 'งบกองทุน', '', ['เลขที่ใบเสนอราคา: SEI QT-EX-1', 'JOB ตามชีต: SE69001 (เลขนี้อยู่กับอีกรายการหนึ่งของชีต จึงไม่ได้ผูกกับรายการนี้)']]);
// a job number goes to the row furthest along: tab 70 "รอประกาศผล" (SE69007) loses to tab 69 "ส่งของแล้ว"
eq('shared job', [sheet.count.sharedJob, P.filter((p) => p.job_no).map((p) => p.tab + ':' + p.job_no)], [4, ['69:SE69001', '69:SE69003', '69:SE69005', '69:SE69007', '69:SE69009', '69:SE69011']]);
eq('counts', sheet.count, { repeatedKeys: 0, noName: 0, noAmount: 0, badQuantity: 0, badUnitPrice: 0, badJob: 0, sharedJob: 4, unknownStatus: 0, noCompany: 0 });

// the key survives a move to another section, a changed amount and an added contract end; a retyped subject is a new job
const moved = (edit) => toProjects(gridToRows(edit(grid('69')), { tab: '69' })).projects;
const refOf = (list, name) => list.find((p) => p.name.startsWith(name))?.source_ref;
const g2 = moved((g) => { const at = g.findIndex((r) => r[6] === 'งานตัวอย่าง 2'); const [row] = g.splice(at, 1); row[6] = 'งานตัวอย่าง 2 (หมดสญ. 5 มค 70)'; row[12] = '6,500'; g.splice(g.findIndex((r) => r[6] === 'รับเงินแล้ว') + 1, 0, row); return g; });
eq('same key after move', [refOf(g2, 'งานตัวอย่าง 2'), g2.find((p) => p.name.startsWith('งานตัวอย่าง 2')).status], [P[1].source_ref, 'done']);
eq('new key when retyped', refOf(moved((g) => { g.find((r) => r[6] === 'งานตัวอย่าง 2')[6] = 'งานตัวอย่าง 2 ระยะที่ 2'; return g; }), 'งานตัวอย่าง 2') === P[1].source_ref, false);

// what cannot be taken as written is still imported; the note keeps the text of the sheet
const odd = toProjects(gridToRows([...head, wide(['', '', '', '', '', '', 'หมวดแปลก']),
  job(1, { 3: '', 8: '1 ชุด', 11: 'ตามจริง', 12: '', 14: '', 17: 'SE69001, SE69002' }), job(1), job(1), job(2, { 17: 'se 69001' }), job(3, { 17: 'SE69001', 9: 'Brand', 10: ' M  1 ' })], { tab: '70' }));
eq('odd counts', odd.count, { repeatedKeys: 2, noName: 0, noAmount: 1, badQuantity: 1, badUnitPrice: 1, badJob: 1, sharedJob: 1, unknownStatus: 5, noCompany: 1 });
const o = odd.projects[0];
eq('odd row', [o.status, o.bid_result, o.stage, o.contract_value, o.quantity, o.unit_price, o.job_no, o.fiscal_year_label, o.company, o.note.split('\n')],
  ['planning', null, null, '0', null, null, '', '70', '', ['ที่มา: ชีตงานงบ 70 · สถานะในชีต: อื่น ๆ (หมวด “หมวดแปลก”)', 'มูลค่าสัญญา: ชีตไม่มีจำนวนเงิน จึงลงเป็น 0', 'จำนวนตามชีต: 1 ชุด', 'ราคาต่อหน่วยตามชีต: ตามจริง', 'Field Runner: RN', 'JOB ตามชีต: SE69001, SE69002 (รูปแบบไม่ตรงกับเลขจ๊อบของระบบ จึงไม่ได้ผูก)']]);
eq('repeated key', [odd.projects[1].source_ref === odd.projects[2].source_ref, odd.projects[2].source_ref === sourceRef('70', '70|กรม ก|กอง 1|งาน 1#3')], [false, true]);
eq('job on a tie: the first', [odd.projects[3].job_no, odd.projects[4].job_no, odd.projects[4].product], ['SE69001', '', 'Brand M 1']);

/* ---------------------------------------------------------------- dry run and SQL */
const report = dryRun(sheet);
yes('dry run counts', report.includes('listed: 20\nplanned: 20\ninvalid: 0\nmissing: 0\nskipped: 0\n') && report.includes('    69 รับเงินแล้ว: 3') && report.includes('    SEI: 5'));
eq('dry run has no names or amounts', ['งานตัวอย่าง', 'กรมตัวอย่าง', 'กองตัวอย่าง', 'BrandX', 'RN1', 'SE69', 'QT-EX', '19,800', '2,000', '2000'].filter((word) => report.includes(word)), []);
const sql = toSql(sheet);
yes('sql one transaction', sql.split('\nbegin;').length === 2 && sql.split('\ncommit;').length === 2);
yes('sql guard before any delete', sql.indexOf('raise exception') > 0 && sql.indexOf('raise exception') < sql.indexOf('delete from'));
eq('sql rows', sql.split('\n').filter((l) => /^  \(\d+, 'budget-jobs:/.test(l)).length, 20);
yes('sql quotes', toSql({ ...sheet, projects: [{ ...P[0], name: "it's" }] }).includes("'it''s'"));
yes('keep edited', !sql.includes('updated_by is null') && toSql(sheet, { keepEdited: true }).includes('p.updated_by is null'));
for (const [name, bad] of [['missing tab', { ...sheet, missing: ['tab70.csv'] }], ['no jobs', { ...sheet, projects: [] }]]) {
  let thrown = ''; try { toSql(bad); } catch (e) { thrown = e.message; }
  yes('sql refuses: ' + name, thrown);
}

// command line: exactly one of --dry-run / --sql-out; a missing tab writes nothing
const tmp = mkdtempSync(join(tmpdir(), 'bj-test-'));
try {
  const cli = (...args) => spawnSync(process.execPath, [join(here, 'budget_jobs_import.mjs'), ...args], { encoding: 'utf8' });
  eq('cli dry run', [cli(folder, '--dry-run').status, cli(folder, '--dry-run').stdout], [0, report]);
  const out = join(tmp, 'out.sql');
  const made = cli(folder, '--sql-out', out);
  eq('cli sql', [made.status, readFileSync(out, 'utf8')], [0, sql]);
  eq('cli usage', [cli(folder).status, cli(folder, '--dry-run', '--sql-out', out).status, cli('--dry-run').status, cli(folder, '--sql-out').status], [2, 2, 2, 2]);
  writeFileSync(join(tmp, 'tab69.csv'), readFileSync(join(folder, 'tab69.csv')));
  const half = cli(tmp, '--sql-out', join(tmp, 'half.sql'));
  eq('cli missing tab', [half.status, existsSync(join(tmp, 'half.sql')), half.stdout.includes('missing: 1 (tab70.csv)')], [1, false, true]);
  eq('year from tab', toProjects(gridToRows([...head, job(1, { 3: 'งบ 68' })], { tab: '70' }), { yearFromTab: true }).projects[0].fiscal_year_label, '70');
  eq('year of the cell', toProjects(gridToRows([...head, job(1, { 3: 'งบ 68' })], { tab: '70' })).projects[0].fiscal_year_label, '68');
} finally { rmSync(tmp, { recursive: true, force: true }); }

eq('tabs', TABS.map((t) => t.file), ['tab69.csv', 'tab70.csv', 'tab71.csv']);
eq('six states', STATUS.length, 6);
console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
