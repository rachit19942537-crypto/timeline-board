import assert from 'node:assert/strict';
import test from 'node:test';
import { purchaseData, itemPrices, costOutlook, costGrowth } from './insights-data.js';
import { routeAllowed, buildMenu } from './nav.js';
const cost = (year_be, month, amount) => ({ year_be, month, amount });
test('TEST-INS-purchase counts missing dates, suspicious dates, and missing baht separately', () => {
  const rows = [
    { doc_date: null },
    { doc_date: '2001-01-01' },
    { doc_date: '2026-02-01', net: null, net_foreign: 10 },
    { doc_date: '2026-02-02', net: '100.25' },
  ];
  const r = purchaseData(rows, '2026-03-01');
  assert.deepEqual([r.missing, r.invalid, r.unknown, r.series[0].value], [1, 1, 1, 100.25]);
  const items = itemPrices(
    ['USD', 'EUR'].map((currency) => ({
      id: currency,
      doc_date: '2026-02-01',
      currency,
      lines: [['TEST-INS-A', 1, 'ชุด', 100, 100]],
    })),
  );
  assert.equal(items.length, 2);
});
test('TEST-INS-cost year-end includes partial current month only once', () => {
  const base = Array.from({ length: 12 }, (_, i) => cost(2568, i + 1, 100));
  const r = costOutlook([...base, cost(2569, 1, 100), cost(2569, 2, 40)], '2026-02-05');
  assert.deepEqual([r.actual, r.runRate, r.full], [140, 100, 1200]);
  assert.equal(costOutlook([cost(2569, 1, 50)], '2026-03-10').full, null);
  assert.deepEqual(costGrowth([...base, ...[1, 2, 3].map((m) => cost(2569, m, 150))], '2026-04-10'), {
    pct: 50,
    months: 3,
  });
});
test('TEST-INS-viewer without finance cannot open finance tabs even by URL', () => {
  const p = { role: 'viewer', menu_groups: ['projects'] };
  assert.equal(routeAllowed(p, 'insights/sales'), true);
  for (const tab of ['costs', 'profit', 'guarantees', 'receivable'])
    assert.equal(routeAllowed(p, 'insights/' + tab), false);
  assert.ok(!buildMenu({ ...p, menu_groups: [] }).some((g) => g.key === 'insights'));
});
