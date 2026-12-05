import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalMonth, normalYear, satang, prepare, makeSQL } from '../tools/import-company-costs.mjs';
import { costSummary, csvCell } from './company-cost-data.js';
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
