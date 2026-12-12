import assert from 'node:assert/strict';
import test from 'node:test';
import {
  comparePeriods,
  drillPath,
  lostCustomers,
  seasonality,
  summaryFacts,
  summarySentences,
  topCustomers,
} from './sales-insights-data.js';

const bill = (id, year, month, agency, group, amount, extra = {}) => ({
  id,
  bill_year_be: year,
  bill_month: month,
  dept: agency,
  office: 'สำนักงานทดสอบ',
  company_code: 'TEST-CO',
  product_group_override: group,
  amount_before_vat: amount,
  ...extra,
});
const periods = { a: [2567, 2567], b: [2568, 2569] };
const sum = (items, key) => items.reduce((total, item) => total + (item[key] ?? 0), 0);
const cents = (value) => Math.round(value * 100);

test('comparison reconciles both inclusive periods and uses signed before-VAT amounts', () => {
  const rows = [
    bill('a', 2567, 1, 'Alpha', 'ก', '6.9'),
    bill('b', 2567, 2, ' alpha ', 'ข', '3.1'),
    bill('c', 2568, 1, 'ALPHA', 'ก', '10.1'),
    bill('d', 2569, 1, 'Beta', 'ค', '-4.2', { status: 'ใบลดหนี้' }),
    bill('e', 2569, 1, '', 'ง', '100', { intercompany: true }),
    bill('f', 2566, 1, 'Beta', 'ก', '100'),
  ];
  const options = { ...periods, excludeInternal: true };
  const result = comparePeriods(rows, { ...options, dimension: 'group' });
  assert.deepEqual([result.a, result.b, result.diff, result.pct], [10, 5.9, -4.1, -41]);
  assert.deepEqual(result.items.map(({ status }) => status), ['new', 'up', 'gone']);
  for (const key of ['a', 'b', 'diff']) assert.equal(cents(sum(result.items, key)), cents(result[key]));
  const agencies = comparePeriods(rows, { ...options, dimension: 'agency' });
  assert.deepEqual(agencies.items.find(({ label }) => label === 'ALPHA'), {
    label: 'ALPHA', a: 10, b: 10.1, diff: 0.1, pct: 1, status: 'up',
  });
  assert.equal(comparePeriods(rows, { ...periods, dimension: 'company' }).b, 105.9);
});

test('comparison preserves unknown amounts and handles a zero or negative base', () => {
  const options = { ...periods, dimension: 'agency' };
  const base = bill('a', 2567, 1, 'TEST', 'ก', '0');
  const later = bill('b', 2569, 1, 'test', 'ก', '5');
  assert.equal(comparePeriods([base, later], options).pct, null);
  assert.equal(comparePeriods([{ ...base, amount_before_vat: '-10' }, later], options).pct, 150);
  assert.deepEqual(
    comparePeriods([{ ...base, amount_before_vat: null }, later], options).items,
    [{ label: 'test', a: null, b: 5, diff: null, pct: null, status: 'flat' }],
  );
  assert.deepEqual(comparePeriods([], options), { a: 0, b: 0, diff: 0, pct: null, items: [] });
});

test('customer ranking folds names, retains the tail and blank agency, and reconciles shares', () => {
  const rows = [
    bill('a', 2567, 1, 'Alpha', 'ก', '6'),
    bill('b', 2568, 1, ' alpha ', 'ข', '-2'),
    bill('c', 2568, 1, 'Beta', 'ก', '3'),
    bill('d', 2568, 1, 'Gamma', 'ก', '2'),
    bill('e', 2568, 1, ' ', 'ก', '10'),
    bill('f', 2568, 1, null, 'ก', null),
    bill('g', null, null, 'Alpha', 'ก', '2'),
  ];
  const result = topCustomers(rows, { limit: 1 });
  assert.deepEqual(result, [
    { label: 'Alpha', amount: 6, share: 28.57, bills: 3, firstYear: 2567, lastYear: 2568, topGroup: 'ก',
      years: [{ year: 2567, amount: 6 }, { year: 2568, amount: -2 }, { year: null, amount: 2 }] },
    { label: 'อื่น ๆ', amount: 5, share: 23.81, bills: 2, firstYear: 2568, lastYear: 2568, topGroup: 'ก',
      years: [{ year: 2568, amount: 5 }] },
    { label: 'ไม่ระบุหน่วยงาน', amount: 10, share: 47.62, bills: 2, firstYear: 2568, lastYear: 2568, topGroup: 'ก',
      years: [{ year: 2568, amount: 10 }] },
  ]);
  assert.equal(sum(result, 'amount'), 21);
  assert.equal(sum(result, 'bills'), rows.length);
  assert.equal(sum(result.map((entry) => ({ cents: cents(entry.share) })), 'cents'), 10000);
  for (const entry of result) assert.equal(sum(entry.years, 'amount'), entry.amount);
  const zeroNet = topCustomers([rows[0], { ...rows[2], amount_before_vat: '-6' }]);
  assert.deepEqual(zeroNet.map((entry) => entry.share), [null, null]);
});

test('lost customers count active calendar years, recent bills, and signed lifetime amounts', () => {
  const rows = [
    bill('a', 2565, 1, 'Alpha', 'ก', '100'),
    bill('b', 2567, 1, ' alpha ', 'ก', '-30'),
    bill('c', 2567, 1, 'ALPHA', 'ก', null),
    bill('d', 2570, 1, 'Alpha', 'ก', '40'),
    bill('e', 2568, 1, 'Beta', 'ก', '100'),
    bill('f', 2566, 1, 'Beta', 'ก', '200'),
    bill('g', 2566, 1, 'Beta', 'ก', '100'),
    ...Array.from({ length: 3 }, (_, i) => bill('single-' + i, 2567, 1, 'One year', 'ก', '15')),
  ];
  const result = lostCustomers(rows, { currentYear: 2569 });
  assert.deepEqual(result, [
    { label: 'Alpha', lastYear: 2567, yearsSilent: 2, lifetimeAmount: 70, bills: 3, avgPerActiveYear: 35 },
  ]);
  assert.equal(result[0].avgPerActiveYear * 2, result[0].lifetimeAmount);
  assert.deepEqual(lostCustomers(rows, { currentYear: 2569, minBills: 4 }), []);
});

test('seasonality reconciles months, filters dimensions, and counts unusable dates', () => {
  const rows = [
    bill('a', 2567, 1, 'Alpha', 'ก', '80'),
    bill('b', 2568, 1, ' ALPHA ', 'ก', '-20'),
    bill('c', 2568, 2, 'Alpha', 'ก', '60'),
    bill('d', 2568, null, 'Alpha', 'ก', '500'),
    bill('e', null, 2, 'Alpha', 'ก', '500'),
    bill('f', 2568, 13, 'Alpha', 'ก', '500'),
    bill('g', 2568, 2, 'Beta', 'ก', '500'),
  ];
  const result = seasonality(rows, { dimension: 'agency', value: 'alpha' });
  assert.equal(result.months.length, 12);
  assert.equal(result.skipped, 3);
  assert.equal(result.total, 120);
  assert.equal(sum(result.months, 'total'), result.total);
  assert.equal(sum(result.months, 'avg'), 60);
  assert.equal(sum(result.months, 'index'), 12);
  assert.deepEqual(result.months[0], { month: 1, total: 60, avg: 30, index: 6, yearsWithData: 2 });
  assert.deepEqual(result.months[1], { month: 2, total: 60, avg: 30, index: 6, yearsWithData: 1 });
  assert.equal(result.confidence, 'low');

  const full = Array.from({ length: 24 }, (_, i) => bill('b' + i, 2567 + i % 3, 1 + i % 12, '', 'ก', '1'));
  assert.equal(seasonality(full, { dimension: 'agency', value: 'ไม่ระบุหน่วยงาน' }).confidence, 'ok');
  assert.equal(seasonality(full.slice(1)).confidence, 'low');
  assert.equal(seasonality([bill('zero', 2569, 1, '', '', '0')]).months[0].index, null);
  assert.equal(seasonality([bill('unknown', 2569, 1, '', '', null)]).months[0].total, null);
});

test('summary uses adjacent calendar years, category deltas, and Thai year-to-date wording', () => {
  const rows = [
    bill('a', 2567, 1, 'Alpha', 'ก', '30'),
    bill('b', 2568, 1, 'Alpha', 'ก', '2'),
    bill('c', 2568, 1, 'Beta', 'ข', '8'),
    bill('d', 2569, 1, 'Alpha', 'ก', '15'),
    bill('e', 2569, 1, 'Beta', 'ข', '5'),
    bill('f', 2570, 1, 'Beta', 'ข', '100'),
    bill('g', 2569, 1, 'Beta', 'ข', '500', { intercompany: true }),
  ];
  const facts = summaryFacts(rows, { currentYear: 2569, excludeInternal: true });
  assert.deepEqual(facts, {
    year: 2569, toDate: true, amount: 20, priorYear: 2568, priorAmount: 10, pct: 100,
    topGroup: { label: 'ก', amount: 15, share: 75 },
    topAgency: { label: 'Alpha', amount: 15 },
    recordYear: { year: 2567, amount: 30 },
    largestGain: { label: 'ก', diff: 13, pct: 650 },
    largestLoss: { label: 'ข', diff: -3, pct: -37.5 },
  });
  assert.equal(facts.topGroup.amount / facts.amount * 100, facts.topGroup.share);
  assert.equal(facts.amount - facts.priorAmount, facts.largestGain.diff + facts.largestLoss.diff);
  const sentences = summarySentences(facts);
  assert.equal(sentences.length, 4);
  assert.match(sentences[0], /ปี 2569 ถึงขณะนี้.*20 บาท.*100%/);
  assert.match(sentences[3], /ปี 2567.*30 บาท/);

  const singleYear = summaryFacts(rows.slice(3, 5), { currentYear: 2570 });
  assert.equal(singleYear.pct, null);
  assert.equal(singleYear.largestGain, null);
  assert.ok(summarySentences(singleYear).every((sentence) => !sentence.includes('ปีก่อน')));
  const gap = summaryFacts([rows[0], rows[3]], { currentYear: 2569 });
  assert.equal(gap.priorAmount, null);
  assert.equal(gap.pct, null);
  assert.deepEqual(summarySentences(summaryFacts([], { currentYear: 2569 })), []);
});

test('drill-down reuses rules and brand aliases and reconciles every parent and child', () => {
  const rows = Object.freeze([
    bill('a', 2569, 1, 'TEST', null, '10.25', { brand: '  Brand A ', item: 'Gauge' }),
    bill('b', 2569, 1, 'TEST', null, '-2.1', { brand: 'brand-X', item: 'Gauge' }),
    bill('c', 2569, 1, 'TEST', null, '1.85', { brand: '', item: 'Gauge' }),
    bill('d', 2569, 1, 'TEST', null, null, { brand: 'brand a', item: 'Other' }),
    bill('e', 2569, 1, 'TEST', null, '500', { item: 'Gauge', intercompany: true }),
  ].map(Object.freeze));
  const options = {
    rules: [
      { dimension: 'group', label: 'มาตรวัด', id: '1', priority: 1, keywords: ['gauge'] },
      { dimension: 'workKind', label: 'ขาย', id: '2', priority: 1, keywords: ['gauge'] },
    ],
    aliases: [{ alias: 'brand-X', canonical: 'Brand A' }],
    excludeInternal: true,
  };
  const root = drillPath(rows, options);
  assert.equal(root.level, 'group');
  assert.equal(root.total, 10);
  assert.equal(sum(root.items, 'value'), root.total);
  for (const { label: group, value } of root.items) {
    const brands = drillPath(rows, { ...options, group });
    assert.equal(brands.level, 'brand');
    assert.equal(brands.total, value);
    if (value !== null) assert.equal(sum(brands.items, 'value'), value);
    for (const { label, value } of brands.items) {
      const bills = drillPath(rows, { ...options, group, brand: label.toLowerCase() });
      assert.equal(bills.level, 'rows');
      assert.equal(bills.total, value);
      if (value !== null) assert.equal(sum(bills.items, 'amount'), value);
    }
  }
  const brand = drillPath(rows, { ...options, group: 'มาตรวัด', brand: 'brand a' });
  assert.deepEqual(brand.items.map((entry) => entry.id), ['a', 'b']);
  assert.equal(comparePeriods(rows, { ...options, ...periods, dimension: 'workKind' }).items[0].label, 'ขาย');
  assert.equal(seasonality(rows, { ...options, dimension: 'brand', value: 'brand a' }).total, brand.total);
});
