import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseCSV,
  buildModel,
  parseThaiDate,
  iso,
  fiscalYear,
  classify,
  poolize,
  poolRows,
  brief,
  fromDB,
  releaseSchedule,
  amount,
  dataIssues,
  feeOf,
  ratioStats,
} from './guarantee-rules.js';
import { prepare, sqlFor } from '../tools/import-guarantees.mjs';
import { createTools, allowedTools } from '../supabase/functions/erp-chat/tools.js';
const now = parseThaiDate('2026-12-05');
const columns = [
  '',
  'ปี',
  'Title',
  'บริษัท',
  'ธนาคาร',
  'ใช้ร่วม',
  '',
  'หน่วยงาน',
  'เรื่อง',
  '',
  'จำนวนเงินค้ำ',
  'จำนวนเงินงาน',
  'วันที่เริ่มค้ำ',
  'วันที่สิ้นสุดค้ำ',
  'จำนวน(เดือน)',
  'หนังสือค้ำเลขที่',
  'หนังสือค้ำลงวันที่',
  'ค่าธรรมเนียมจากธนาคาร',
  'ค่าธรรมเนียมต่อเดือน',
  'คิด 2%',
  'สัญญาเลขที่',
  'สัญญาลงวันที่',
  'วันที่เริ่มทำงาน',
  'วันที่สิ้นสุดทำงาน',
  'ใบเสร็จเล่มที่',
  'ใบเสร็จเลขที่',
  'ใบเสร็จลงวันที่',
];
const row = (cells) => Object.assign(Array(27).fill(''), cells);
const csv = (rows) =>
  [columns, ...rows]
    .map((cols) => cols.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(','))
    .join('\r\n');
const sample = row({
  0: '9',
  1: '69',
  2: 'สัญญา',
  3: 'PC',
  4: 'KTB',
  5: 'A',
  6: 'QA',
  8: "งานทดสอบ 'ก'\nระยะที่ 2",
  10: '1,234.56',
  11: '24,691.20',
  12: '1 ต.ค. 69',
  13: '10 ม.ค. 70',
  15: 'TEST-LG',
});
const date = (s) => parseThaiDate(s);
test('Thai dates, valid leap dates, BY fiscal year and exact 0/90/365-day boundaries', () => {
  assert.equal(iso(date('30เมษ69')), '2026-04-30');
  assert.equal(iso(date('29/02/2567')), '2024-02-29');
  assert.equal(date('31 เม.ย. 69'), null);
  assert.equal(fiscalYear(date('30 ก.ย. 69')), '69');
  assert.equal(fiscalYear(date('1 ต.ค. 69')), '70');
  for (const [n, st] of [
    [-366, 'old'],
    [-365, 'late'],
    [-1, 'late'],
    [0, 'warn'],
    [90, 'warn'],
    [91, 'ok'],
  ]) {
    const end = new Date(now);
    end.setDate(end.getDate() + n);
    assert.equal(classify(now, end, false, now).st, st);
  }
  assert.equal(classify(null, null, false, now).st, 'pend');
  assert.equal(classify(now, null, false, now).st, 'na');
  assert.equal(classify(null, null, true, now).st, 'done');
});
test('importer distinguishes rows, multiline fields, amounts, preserved raw dates and repeated numbers', () => {
  const double = [...sample];
  double[8] = 'งานอีกชิ้น คืนแล้ว';
  double[13] = '31 เม.ย. 69';
  const input = csv([sample, double, row({ 3: 'บริษัทไม่มีเรื่อง' }), row({})]);
  const x = prepare(input, now);
  assert.equal(x.docs.length, 2);
  assert.equal(x.report.rowsSkipped, 2);
  assert.equal(x.docs[0].guarantee_amount, 1234.56);
  assert.equal(x.docs[1].returned, true);
  assert.equal(x.docs[1].end_date, null);
  assert.equal(x.docs[1].source_values.end_date, '31 เม.ย. 69');
  assert.equal(x.report.byCompany.PC.guaranteeSatang, 246912);
  assert.notEqual(x.docs[0].source_key, x.docs[1].source_key);
  assert.deepEqual(prepare(input, now), x);
  const sql = sqlFor(x);
  assert.match(sql, /on conflict \(source_key\)/);
  assert.match(sql, /not old.edited_in_erp/);
  assert.match(sql, /''ก''/);
  assert.doesNotMatch(sql, /\bdelete\s+from\b/i);
  assert.throws(() => prepare(input.replace('จำนวนเงินงาน', 'อื่น ๆ'), now));
});
test('pool blocks group member companies, preserve reported balances, exclude cash from credit, require confirmed year', () => {
  const header = row({ 6: 'วงเงินทั้งหมด', 8: '1579' });
  const input = csv([
    header,
    row({ 2: 'บางมด', 3: 'SEI', 4: 'KBank', 5: 'AA', 6: '10000', 10: '1500', 13: '6000' }),
    row({ 3: 'PC', 4: 'KBank', 5: 'BB', 10: '2500' }),
    row({ 3: 'PC', 4: 'เงินสด', 10: '30' }),
  ]);
  assert.equal(prepare(input, now).report.warnings[0].reason, 'limit_year_requires_confirmation');
  const { limits } = prepare(input, now, new Map([[2, 2570]]));
  assert.equal(limits.length, 2);
  assert.deepEqual(prepare(input.replace('1579', ''), now, new Map([[2, 2570]])).limits, limits);
  const [p] = poolRows(limits, 2570);
  assert.equal(p.used, 4000);
  assert.equal(p.left, 6000);
  assert.deepEqual(p.codes, ['AA', 'BB']);
  assert.equal(limits.filter((l) => l.collateral)[0].reported_used, 30);
});
const record = (id, amount, end, more = {}) =>
  fromDB(
    {
      id,
      company_code: 'PC',
      subject: 'ทดสอบ',
      pool_code: 'A',
      agency_code: 'QA',
      bank: 'KTB',
      guarantee_type: 'สัญญา',
      guarantee_amount: amount,
      monthly_fee: 10,
      job_value: amount * 20,
      letter_no: 'TEST-' + id,
      start_date: end ? '2025-10-01' : null,
      end_date: end,
      returned: false,
      ...more,
    },
    now,
  );
test('brief reconciles amounts and recommendation drilldowns; 3/6 months include Bangkok current month', () => {
  const rows = [
    record('a', 100, '2026-12-05'),
    record('b', 200, '2027-02-28'),
    record('c', 300, '2027-03-01'),
    record('d', 400, '2026-12-04'),
    record('e', 500, null),
    record('f', 600, '2026-12-04', { guarantee_type: 'ยื่นซอง' }),
    record('g', 700, '2025-09-30', { guarantee_type: 'ยื่นซอง' }),
    record('h', 800, '2026-12-31', { returned: true }),
  ];
  const p = { total: 2000, left: 100, used: 1900, codes: ['A'], bank: 'KTB', branch: '', members: [] };
  const x = brief(rows, [p], 2570, now);
  assert.equal(x.exposure, 600);
  assert.equal(x.feeMo, 30);
  assert.equal(x.rel3, 300);
  assert.equal(x.rel6, 600);
  assert.equal(amount(x.stuck), 1100);
  assert.equal(x.poolInfo[0].after, -400);
  assert.deepEqual(
    x.recommendations.find((r) => r.text.startsWith('เรียกคืน')).rows.map((r) => r.id),
    ['d', 'g'],
  );
  assert.deepEqual(
    x.recommendations.find((r) => r.text.includes('จะไม่พอ')).rows.map((r) => r.id),
    ['e'],
  );
  assert.equal(releaseSchedule(rows, 6, now).at(-1).cum, 600);
  assert.equal(ratioStats(x.active).median, 5);
  assert.ok(x.recommendations.every((r) => r.rows.every((s) => rows.includes(s))));
});
test('quality checks keep duplicate letters, invalid raw cells and distinguish estimates from recorded fees', () => {
  let a = record('a', null, '2027-01-01', {
    letter_no: 'same',
    job_value: 120000,
    monthly_fee: null,
    start_date: null,
    source_values: { start_date: '31 เม.ย. 69' },
  });
  let b = record('b', 12000, '2027-03-01', { letter_no: 'same', monthly_fee: null });
  const keys = dataIssues([a, b]).map((i) => i.key);
  for (const k of ['duplg', 'noamt', 'baddate']) assert.ok(keys.includes(k));
  assert.equal(feeOf(a).v, 10);
  assert.equal(feeOf(b).v, 20);
  assert.equal(brief([a, b], [], 2570, now).feeMo, 0);
});
test('chat tools enforce finance access and match the register total', async () => {
  const raw = record('a', 123.45, '2027-01-01').db,
    viewer = { role: 'viewer', active: true, menu_groups: ['finance'] };
  const read = async () => [raw];
  const bot = createTools({ user: viewer, today: iso(now), read });
  const x = await bot.run('guarantee_summary', {});
  assert.equal(x.active_baht, 123.45);
  assert.equal(x.due_within_90, 1);
  assert.equal((await bot.run('search_guarantees', { status: 'warn' })).rows[0].number, 'TEST-a');
  const hidden = createTools({ user: { ...viewer, menu_groups: ['projects'] }, today: iso(now), read });
  await assert.rejects(hidden.run('guarantee_summary', {}), /not_allowed/);
  const hiddenPage = createTools({ user: { ...viewer, menu_hidden: ['finance/guarantees'] }, today: iso(now), read });
  for (const name of ['search_guarantees', 'guarantee_summary']) {
    await assert.rejects(hiddenPage.run(name, {}), /not_allowed/);
  }
});
const file =
  process.env.LG_MASKED_FIXTURE || new URL('../../../ref/legacy-dashboards/lg-masked.csv', import.meta.url);
test(
  'masked owner layout: 154 letters, 106 skipped lines, six companies and reconciled to satang',
  { skip: !fs.existsSync(file) },
  () => {
    const input = fs.readFileSync(file, 'utf8');
    const { docs, report } = prepare(input, now);
    assert.equal(parseCSV(input).length, 261);
    assert.equal(docs.length, 154);
    assert.throws(() => prepare(input, now, new Map([[2, false]])), /ไม่ใช่หัวบล็อกวงเงิน/);
    assert.equal(report.rowsSkipped, 106);
    const totals = Object.values(report.byCompany);
    assert.equal(totals.length, 6);
    assert.equal(report.byCompany.SEI.guaranteeSatang, 924263874);
    assert.equal(
      Object.values(report.byStatus).reduce((n, g) => n + g.guaranteeSatang, 0),
      totals.reduce((n, g) => n + g.guaranteeSatang, 0),
    );
    const old = buildModel(parseCSV(input), now);
    assert.equal(old.recs.filter((r) => r.st === 'ok' || r.st === 'warn').length, 36);
    assert.equal(report.warnings.filter((w) => w.reason === 'limit_year_requires_confirmation').length, 4);
  },
);
