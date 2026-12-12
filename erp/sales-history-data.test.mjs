import assert from 'node:assert/strict';
import test from 'node:test';
import { matches, registerTotals, partsDate } from './sales-history-data.js';
test('filtered rows stay visible while totals can exclude intercompany, preserve nulls and round after summing', () => {
  const rows = [
    { office: 'TEST-X', bill_year_be: 2569, amount_net: '1.0049' },
    { office: 'TEST-X', bill_year_be: 2569, amount_net: '1.0049' },
    { office: 'TEST-X', bill_year_be: 2569, amount_net: '-2', intercompany: true },
    { job_no: 'TEST-Y', bill_year_be: 2568 },
  ];
  const set = rows.filter((r) => matches(r, { search: 'test-x', bill_year_be: '2569' }));
  assert.equal(set.length, 3);
  assert.deepEqual(registerTotals(set, true), {
    count: 2,
    totals: { amount_before_vat: null, amount_total: null, amount_net: '2.0098' },
  });
  assert.equal(registerTotals(set, false).totals.amount_net, '0.0098');
  assert.equal(partsDate(29, 2, 2566), null);
});

test('numeric totals retain digits beyond JavaScript number precision', () => {
  assert.equal(
    registerTotals([{ amount_net: '9999999999999999.012345' }, { amount_net: '0.000001' }], false).totals
      .amount_net,
    '9999999999999999.012346',
  );
});

import { classify, productRanking, similarBrand, missingBrand, unclassified } from './sales-history-data.js';
test('a mixed bill takes the first priority, manual fields win separately, brands fold and follow aliases', () => {
  const rules = [
    { id: 'b', dimension: 'group', label: 'ดิน', priority: 20, keywords: ['เจาะ'] },
    { id: 'a', dimension: 'group', label: 'บาดาล', priority: 10, keywords: ['หลุมเจาะ'] },
    { id: 'c', dimension: 'workKind', label: 'ซ่อม', priority: 1, keywords: ['ซ่อม'] },
    { id: 'd', dimension: 'group', label: 'ทะเล', priority: 0, keywords: ['rov'] },
  ];
  const aliases = [
    { alias: ' test-one ', canonical: 'TEST-Two' },
    { alias: 'test-two', canonical: 'Test-Three' },
  ];
  const row = { item: 'TEST-ซ่อมหลุมเจาะ approved', brand: ' TEST-One ' };
  assert.deepEqual(classify(row, rules, aliases), {
    group: 'บาดาล',
    workKind: 'ซ่อม',
    brand: 'TEST-THREE',
    manual: { group: false, workKind: false },
  });
  const result = classify({ ...row, model: 'TEST-ROV 2', work_kind_override: 'ทดสอบ' }, rules, aliases);
  assert.equal(result.group, 'ทะเล');
  assert.equal(result.manual.workKind, true);
  assert.equal(result.workKind, 'ทดสอบ');
  assert.equal(classify({}, rules, aliases).brand, missingBrand);
  assert.equal(classify({}, rules, aliases).group, unclassified);
});
test('signed and incomplete bills retain their count and exact monetary sum across product groups', () => {
  const rows = [
    ['TEST-A', '3.093'],
    ['TEST-A', '-1.004'],
    ['TEST-B', null],
  ].map(([group, amount_before_vat]) => ({ product: { group }, amount_before_vat }));
  const ranked = productRanking(rows, 'group');
  assert.deepEqual(
    ranked.map((g) => [g.label, g.count, g.amount, g.average]),
    [
      ['TEST-A', 2, '2.089', '1.04'],
      ['TEST-B', 1, null, null],
    ],
  );
  assert.equal(similarBrand('TEST-Alpha', 'TEST-Alpa'), true);
  assert.equal(similarBrand('TEST-Alpha', 'TEST-Beta'), false);
});

test('displayed product shares add to 100 including signed sales; zero net is undefined', () => {
  const totals = (values) =>
    productRanking(
      values.map((v, i) => ({ product: { group: 'TEST-' + i }, amount_before_vat: v })),
      'group',
    ).map((r) => r.share);
  assert.deepEqual(totals(['1', '1', '1']), [33.34, 33.33, 33.33]);
  assert.deepEqual(totals(['12', '-2']), [120, -20]);
  assert.deepEqual(totals(['1', '-1']), [null, null]);
});
