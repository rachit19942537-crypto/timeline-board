import test from 'node:test';
import assert from 'node:assert/strict';
import { customerFilter } from './modules/sales-customer-filter.js';
import { ringArcs } from './chart-shape.js';

test('register drill-down keeps original department values and includes remaining and unnamed buckets', () => {
  const ranked = Array.from({ length: 10 }, (_, i) => ({ label: 'TEST-' + i })).concat([
    { label: 'อื่น ๆ' },
    { label: 'ไม่ระบุหน่วยงาน' },
  ]);
  const rows = ['TEST-0', ' test-0 ', 'TEST-1', 'TEST-X', 'TEST-Y', null, ' '].map((dept) => ({ dept }));
  assert.deepEqual(customerFilter(rows, ranked, 0).agencies, ['TEST-0', ' test-0 ']);
  assert.deepEqual(customerFilter(rows, ranked, 10).agencies, ['TEST-X', 'TEST-Y']);
  assert.deepEqual(customerFilter(rows, ranked, 11).agencies, ['', ' ']);
});
test('proportional ring geometry does not inflate small company shares', () => {
  const arcs = ringArcs([988, 10, 2], 0);
  assert.deepEqual(
    arcs.map((a) => a.size),
    [98.8, 1, 0.2],
  );
});
