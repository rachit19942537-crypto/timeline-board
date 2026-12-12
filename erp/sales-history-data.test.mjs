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
