import test from 'node:test';
import assert from 'node:assert/strict';
import { monthlySeries, monthKey, fiscalYear, forecast, confidence } from './forecast.js';
const year = (y, k) => Array.from({ length: 12 }, (_, i) => ({ month: monthKey(y, i + 1), value: k * (i + 1) }));
test('monthly amounts, local fiscal year and incomplete coverage', () => {
  assert.deepEqual(
    monthlySeries([
      { month: '2024-05', value: 1.1 },
      { month: '2024-05', value: 2.2 },
    ]),
    [{ month: '2024-05', value: 3.3, count: 2 }],
  );
  assert.equal(fiscalYear('2025-09'), 2568);
  assert.equal(fiscalYear('2025-10'), 2569);
  assert.equal(forecast(year(2025, 1).slice(1), '2026-01').yearly, null);
  assert.equal(confidence(year(2025, 1), '2026-01'), 'low');
});
test('seasonal mean and damped trend preserve observations; open month excluded', () => {
  const data = [...year(2023, 10), ...year(2024, 20), ...year(2025, 40), { month: '2026-01', value: 0 }];
  const f = forecast(data, '2026-01');
  assert.equal(f.confidence, 'good');
  assert.equal(f.months[0].month, '2026-02');
  assert.equal(f.months[0].low, 20);
  assert.equal(f.months[0].mid, ((20 + 40 + 80) / 3) * 1.25);
  assert.equal(f.months[0].high, 80);
  assert.equal(f.yearly.year, 2027);
  assert.ok(Math.abs(f.yearly.mid - ((78 * 70) / 3) * 1.25) < 1e-9);
  assert.ok(f.outliers.includes('2025-12'));
});
