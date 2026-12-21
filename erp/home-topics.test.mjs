import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { homePeriod, salesTopic } from './home-topic-data.js';
import { readPoint, periodCompare, periodSpans } from './modules/home-chart-focus.js';

// Keep browser-only chart registration and the database client out of this test.
const hook = registerHooks({
  resolve(name, ctx, next) {
    if (ctx.parentURL?.endsWith('/modules/home-topics.js') &&
        ['../core.js', '../charts.js', '../card-peek.js', '../overview-period.js', './home-cash-trend.js'].includes(name)) {
      const code = 'export const h=null,dbError=null,cardPeek=null,periodRoute=null,cashTrend=null,' +
        'barTips=null,exactRow=null,columnChart=null,ringChart=null;';
      return { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true };
    }
    return next(name, ctx);
  },
});
const { quotationMonths } = await import('./modules/home-topics.js').finally(() => hook.deregister());

function months(today, entries) {
  const rows = entries.map(([month, v]) => ({ d: '2026-' + month + '-01', v, status: 'won', name: 'TEST' }));
  return quotationMonths(salesTopic(rows, homePeriod('year', today), today));
}

test('monthly table and tooltip show the same exact known sum, coverage and missing count', () => {
  const rows = months('2026-12-21', [['10', 235000.5], ['10', null], ['11', 1000000], ['12', 1234567.89]]);
  assert.deepEqual(rows[9].cells, ['ต.ค.', '235,000.50 บาท', 'ทราบยอด 1 จาก 2 ใบ (ยังขาด 1 ใบ)']);
  assert.deepEqual(rows.filter(r => r.incomplete), [rows[9]]);
  for (const row of rows) assert.equal(row.text, row.cells.join(' · '));
  const points = rows.map(r => readPoint(r.text, r.incomplete));
  const compare = end => periodCompare(points, periodSpans(12, end, 1, 'prev'), 'บาท');
  assert.equal(compare(11).difference, '234,567.89 บาท');
  assert.equal(compare(11).relative, '23.46% ของช่วงฐาน');
  assert.equal(compare(9).difference, null);
  assert.equal(compare(10).relative, null);
  assert.equal(points[9].why, 'บางใบยังไม่ระบุยอด');
});

test('zero is a known price while unpriced and future months are not zero', () => {
  const rows = months('2026-10-21', [['08', 0], ['09', null], ['10', 0], ['10', null], ['10', null]]);
  assert.deepEqual(rows[7].cells, ['ส.ค.', '0.00 บาท', '1 ใบ']);
  assert.deepEqual(rows[8].cells, ['ก.ย.', 'ไม่ระบุยอด', '1 ใบ']);
  assert.deepEqual(rows[9].cells, ['ต.ค.', '0.00 บาท', 'ทราบยอด 1 จาก 3 ใบ (ยังขาด 2 ใบ)']);
  assert.deepEqual(rows[10].cells, ['พ.ย.', 'ยังไม่ถึงเดือนนี้', '0 ใบ']);
  assert.deepEqual(rows.filter(r => r.incomplete), [rows[9]]);
  assert.deepEqual(rows.slice(7, 11).map(r => readPoint(r.text, r.incomplete).value), [0, null, null, null]);
});
