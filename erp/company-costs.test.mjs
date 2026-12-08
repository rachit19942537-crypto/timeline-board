import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalMonth, normalYear, satang, prepare, makeSQL } from '../tools/import-company-costs.mjs';
import { costSummary, companySpend, previousMonthChange, csvCell } from './company-cost-data.js';
import { createTools } from '../supabase/functions/erp-chat/tools.js';

test('BE years, June, empty cells, zero and signed satang', () => {
  for (const year of ['69', '69.00', '2569', 2026]) assert.equal(normalYear(year), 2569);
  assert.equal(normalYear('xx'), null);
  assert.equal(normalMonth('June'), 6);
  assert.equal(normalMonth('06-Jun'), 6);
  assert.equal(normalMonth('ม.ค.'), 1);
  assert.equal(normalMonth('13'), null);
  assert.equal(satang('1,234.56'), 123456);
  assert.equal(satang('-0.09'), -9);
  assert.equal(satang('0.00'), 0);
  for (const v of ['', null, '1,2.3', '123.456', 'bad']) assert.equal(satang(v), null);
  assert.equal(csvCell('=1+1'), '"\'=1+1"');
  assert.equal(csvCell(-1), '-1');
});
const fixture =
  process.env.ERP_COSTS_MASKED_FOLDER ||
  fileURLToPath(new URL('../../../ref/legacy-dashboards/expenses/', import.meta.url));
test(
  'masked source reconciles all months and companies, separates annual data and retains side records',
  { skip: !fs.existsSync(fixture) },
  () => {
    const data = prepare(fixture);
    assert.deepEqual(data.report.output, { monthly: 2127, annual_donations: 7, reference: 14 });
    for (const s of Object.values(data.report.sheets))
      assert.equal(s.rows_read, s.rows_imported + s.rows_skipped);
    assert.equal(new Set(data.entries.map((r) => r.source_key)).size, 2127);
    for (const r of data.entries) {
      assert.equal(r.company_code, r.company_code.trim());
      assert.ok(r.month >= 1 && r.month <= 12);
      assert.ok(r.category_code !== 'donations');
    }
    assert.deepEqual(
      new Set(data.entries.map((r) => r.company_code)),
      new Set(['SEI', 'BDS', 'SH', 'SWE', 'PCM', 'MKP', 'SCN']),
    );
    assert.ok(data.entries.some((r) => r.category_code === 'ai' && r.item === 'NGrok'));
    assert.equal(data.report.totals.donations['2569'].SEI.satang, 15226865);
    assert.equal(makeSQL(data), makeSQL(prepare(fixture)));
    assert.match(makeSQL(data), /not current_row.edited_in_erp/);
  },
);
const entries = [
  {
    id: '1',
    category_code: 'salary',
    year_be: 2569,
    month: 5,
    company_code: 'SEI',
    item: 'salary',
    amount: 100,
    deleted_at: null,
  },
  {
    id: '2',
    category_code: 'tax',
    year_be: 2569,
    month: 5,
    company_code: 'SEI',
    item: 'tax',
    amount: 45.39,
    deleted_at: null,
  },
  {
    id: '3',
    category_code: 'tax',
    year_be: 2568,
    month: 5,
    company_code: 'SEI',
    item: 'tax',
    amount: 20,
    deleted_at: null,
  },
  {
    id: '4',
    category_code: 'tax',
    year_be: 2569,
    month: 5,
    company_code: 'SEI',
    item: 'trash',
    amount: 999,
    deleted_at: '2026-01-01',
  },
];
const categories = [
  { code: 'tax', name: 'ภาษี', group_code: 'finance' },
  { code: 'salary', name: 'เงินเดือน', group_code: 'people' },
  { code: 'donations', name: 'บริจาค', group_code: 'social' },
];
const gifts = [{ id: 'g1', year_be: 2569, company_code: 'SEI', general: 10, education: 5, deleted_at: null }];
test('visibility-filtered summaries exclude annual donations from monthly amounts and distinguish blank months', () => {
  const s = costSummary(
    entries.filter((r) => r.category_code !== 'salary'),
    gifts,
    categories,
    [{ code: 'finance' }, { code: 'social' }],
    2569,
    'SEI',
  );
  assert.equal(s.total, 4539);
  assert.equal(s.previous, 2000);
  assert.equal(s.months[4], 4539);
  assert.equal(s.months[1], null);
  assert.equal(s.byGroup[1].donated, 1500);
  assert.equal(s.byGroup[1].current, 0);
  assert.equal(s.spent, 6039);
  assert.equal(s.priorSpent, 2000);
});
test('bot totals and salary search follow visible categories, year and menu permission', async () => {
  const user = { role: 'viewer', active: true, menu_groups: ['finance'] };
  const factory = (visible, profile = user) =>
    createTools({
      user: profile,
      today: '2026-12-05',
      read: async (table, cols, filter) => {
        let rows = [
          ...{ erp_cost_categories: visible, erp_cost_entries: entries, erp_cost_donations: gifts }[table],
        ];
        const q = {
          eq(k, v) {
            rows = rows.filter((r) => r[k] === v);
            return q;
          },
          in(k, vs) {
            rows = rows.filter((r) => vs.includes(r[k]));
            return q;
          },
          is(k, v) {
            return q.eq(k, v);
          },
        };
        filter(q);
        return rows;
      },
    });
  const limited = factory(categories.filter((c) => c.code !== 'salary'));
  assert.equal((await limited.run('search_company_costs', { category: 'salary' })).matched, 0);
  assert.equal((await limited.run('company_cost_summary', {})).total_baht, 45.39);
  assert.equal((await limited.run('company_cost_summary', {})).annual_donated_baht, 15);
  assert.equal((await factory(categories).run('search_company_costs', { category: 'เงินเดือน' })).matched, 1);
  assert.equal((await factory(categories).run('company_cost_summary', {})).total_baht, 145.39);
  await assert.rejects(
    factory(categories, { ...user, menu_hidden: ['finance/company-costs'] }).run('search_company_costs', {}),
    /not_allowed/,
  );
});

/* ------------------------------------------------------------------ shapes for the redesigned screens */
import {
  yearComparison, lastMonthWithData, monthlyTotals, monthStats, costChartRows, shares, categoryTotals, donationTotals,
} from './company-cost-data.js';
import { ICON_PATHS, TONES, groupIcon, groupTone, categoryIcon, DEFAULT_ICON, DEFAULT_TONE } from './company-cost-icons.js';

const row = (category_code, year_be, month, amount, company_code = 'SEI', more = {}) => ({ category_code, year_be, month, amount, company_code, ...more });
test('year comparison uses only categories recorded in both years and the same months', () => {
  const rows = [
    row('tax', 2569, 1, '100.10'), row('tax', 2569, 2, '50.05'), row('tax', 2569, 11, '9.00'),
    row('tax', 2568, 1, '80.00'), row('tax', 2568, 2, '20.15'), row('tax', 2568, 12, '999.99'),
    row('ai', 2569, 1, '40.00'),                       // new this year: nothing to compare with
    row('flights', 2568, 2, '70.00'),                  // only last year
    row('tax', 2569, 1, '5.00', 'BDS'), row('tax', 2568, 1, '1.00', 'BDS'),
    row('tax', 2569, 1, '777.00', 'SEI', { deleted_at: '2026-01-01' }),
  ];
  const all = yearComparison(rows, 2569);              // whole years, every company
  assert.deepEqual([all.comparable, all.categories, all.onlyCurrent, all.onlyPrior, all.complete], [true, ['tax'], ['ai'], ['flights'], false]);
  assert.deepEqual([all.current, all.prior, all.diff], [16415, 110114, -93699]);
  const sameMonths = yearComparison(rows, 2569, 'SEI', 2);   // January and February of one company
  assert.deepEqual([sameMonths.current, sameMonths.prior, sameMonths.diff, sameMonths.percent, sameMonths.throughMonth], [15015, 10015, 5000, 49.9, 2]);
  const none = yearComparison(rows, 2567);
  assert.deepEqual([none.comparable, none.current, none.prior, none.percent], [false, 0, 0, null]);
  assert.equal(yearComparison([row('tax', 2569, 1, '5'), row('tax', 2568, 1, '0')], 2569).percent, null);
  assert.equal(yearComparison([row('tax', 2569, 1, '5'), row('tax', 2568, 1, '5')], 2569).complete, true);
  assert.equal(lastMonthWithData(rows, 2569), 11);
  assert.equal(lastMonthWithData(rows, 2569, 'BDS'), 1);
  assert.equal(lastMonthWithData(rows, 2566), 0);
});
test('monthly sums, the peak month and the average of the months that have entries', () => {
  const months = monthlyTotals([row('tax', 2569, 1, '10.10'), row('ai', 2569, 1, '0.05'), row('tax', 2569, 3, '30'), row('tax', 2569, 4, '30'), row('tax', 2569, 5, '0')]);
  assert.deepEqual(months, [1015, null, 3000, 3000, 0, null, null, null, null, null, null, null]);
  assert.deepEqual(monthStats(months), { filled: 4, total: 7015, average: 1754, peak: 3000, peakIndex: 2 });
  assert.deepEqual(monthStats(Array(12).fill(null)), { filled: 0, total: 0, average: 0, peak: null, peakIndex: -1 });
  assert.deepEqual(monthStats([null, -500, null]), { filled: 1, total: -500, average: -500, peak: -500, peakIndex: 1 });
});
test('shares are of the positive whole, largest first, and add up within rounding', () => {
  const list = shares([{ code: 'a', amount: 2500 }, { code: 'b', amount: 7500 }, { code: 'c', amount: 0 }, { code: 'd', amount: -100 }]);
  assert.deepEqual(list.map((p) => [p.code, p.amount, p.share]), [['b', 7500, 75], ['a', 2500, 25], ['c', 0, 0], ['d', -100, 0]]);
  assert.deepEqual(shares([{ n: 1 }, { n: 2 }], (p) => p.n * 100).map((p) => p.share), [66.7, 33.3]);
  assert.deepEqual(shares([{ amount: 0 }]).map((p) => p.share), [0]);
  const totals = categoryTotals([row('tax', 2569, 1, '10.10'), row('tax', 2569, 2, '0.20'), row('ai', 2569, 1, '5')]);
  assert.deepEqual([...totals], [['tax', { amount: 1030, count: 2 }], ['ai', { amount: 500, count: 1 }]]);
});
test('donation totals keep a missing estimate apart from zero', () => {
  const gifts = [
    { estimate: '1000', general: '300.50', education: '100', reported_remaining: '599.50' },
    { estimate: null, general: '50', education: null, reported_remaining: null },
  ];
  assert.deepEqual(donationTotals(gifts), { estimate: 100000, general: 35050, education: 10000, used: 45050, left: 59950, reportedRemaining: 59950, rows: 2 });
  assert.deepEqual(donationTotals([gifts[1]]), { estimate: null, general: 5000, education: 0, used: 5000, left: null, reportedRemaining: null, rows: 1 });
  assert.deepEqual(donationTotals([]), { estimate: null, general: 0, education: 0, used: 0, left: null, reportedRemaining: null, rows: 0 });
});
test('every seeded group and category has its own picture; later ones get the neutral one', () => {
  const groups = ['people', 'finance', 'travel', 'office', 'social'];
  const cats = ['salary', 'training', 'tax', 'accounting', 'petty-cash', 'transport', 'shipping', 'flights', 'utilities', 'ai', 'subscriptions', 'donations'];
  const used = [...groups.map(groupIcon), ...cats.map(categoryIcon)];
  assert.equal(new Set(used).size, 17);                               // nothing shares a picture
  for (const name of [...used, DEFAULT_ICON]) assert.match(ICON_PATHS[name], /^<(path|rect|circle|ellipse)/, name);
  assert.ok(!used.includes(DEFAULT_ICON));
  assert.equal(new Set(groups.map(groupTone)).size, 5);
  for (const g of groups) assert.ok(TONES.includes(groupTone(g)));
  assert.deepEqual([groupIcon('x-new'), groupTone('x-new'), categoryIcon('9d3c0a1e-new')], [DEFAULT_ICON, DEFAULT_TONE, DEFAULT_ICON]);
  assert.ok(TONES.includes(DEFAULT_TONE));
  for (const markup of Object.values(ICON_PATHS)) assert.doesNotMatch(markup, /fill=|<script|on\w+=/);
});

test('chart companies reconcile visible monthly costs and permitted annual donations to satang',()=>{
  const rows=[{company_code:'A',amount:1.25},{company_code:'B',amount:-0.05}];
  const gifts=[{company_code:'B',general:0.11,education:0.1},{company_code:'C',general:3,education:0}];
  assert.deepEqual(companySpend(rows,gifts).map(p=>[p.key,p.amount]),[['C',300],['A',125],['B',16]]);
  assert.equal(companySpend(rows,[]).reduce((sum,p)=>sum+p.amount,0),120);
  const months=[null,0,500,400,-50,0];
  assert.deepEqual(months.map((_,i)=>previousMonthChange(months,i)),[null,null,null,-20,-112.5,100]);
});

test('eight ranked costs plus remainder reconcile with the card including signed corrections',()=>{
  for(const last of [1,-10]){
    const source=shares([21,20,19,18,17,16,15,14,13,last].map(amount=>({amount})));
    const result=costChartRows(source);
    assert.deepEqual(result.slice(0,8),source.slice(0,8));
    assert.deepEqual(result.at(-1),{remainder:true,key:null,name:'อื่น ๆ (2 รายการ)',amount:13+last});
    assert.equal(result.reduce((s,p)=>s+p.amount,0),source.reduce((s,p)=>s+p.amount,0));
  }
});
