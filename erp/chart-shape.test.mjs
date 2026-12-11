import assert from 'node:assert/strict';
import { foldRanked, shares, ringArcs, columnHeights, OTHER } from './chart-shape.js';

const rows = (values) => values.map((value, i) => ({ label: 'r' + i, value }));

// ranking: high to low, eight columns, the rest merged as the last one
{
  const { shown, other, cut } = foldRanked(rows([5, 40, 10, 30, 20, 1, 2, 3, 4, 6, 7, 8]));
  assert.deepEqual(shown.map((r) => r.value), [40, 30, 20, 10, 8, 7, 6, 5]);
  assert.equal(other.label, OTHER);
  assert.equal(other.value, 10);
  assert.equal(other.count, 4);
  assert.equal(cut, 4);
  assert.deepEqual(other.rows.map((r) => r.value), [4, 3, 2, 1]);
}
// the narrow limit: five columns and the remainder
{
  const { shown, other } = foldRanked(rows([9, 8, 7, 6, 5, 4, 3, 2, 1]), 5);
  assert.equal(shown.length, 5);
  assert.equal(other.value, 10);
  assert.equal(other.count, 4);
}
// up to the limit nothing is merged, and one row over the limit is shown as itself
assert.equal(foldRanked(rows([1, 2, 3, 4, 5, 6, 7, 8])).other, null);
assert.equal(foldRanked(rows([1, 2, 3, 4, 5, 6, 7, 8, 9])).shown.length, 9);
assert.equal(foldRanked(rows([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).shown.length, 8);
// nothing is lost: the columns and the remainder add up to the total, to the satang
{
  const values = [0.1, 0.2, 1234567.89, 99.99, 5, 6, 7, 8, 9, 10, 11.11, 12];
  const { shown, other } = foldRanked(rows(values));
  const cents = (list) => list.reduce((sum, v) => sum + Math.round(v * 100), 0);
  assert.equal(cents([...shown.map((r) => r.value), other.value]), cents(values));
}
// ties keep the given order
assert.deepEqual(foldRanked([{ label: 'a', value: 1 }, { label: 'b', value: 1 }]).shown.map((r) => r.label), ['a', 'b']);
// a remainder that the caller already made stays last and takes the cut rows in
{
  const { shown, other } = foldRanked([{ label: 'เหลือ', value: 100, other: true, count: 7 }, ...rows([1, 2, 3, 4, 5, 6, 7])], 5);
  assert.deepEqual(shown.map((r) => r.value), [7, 6, 5, 4, 3]);
  assert.equal(other.label, 'เหลือ');
  assert.equal(other.value, 103);
  assert.equal(other.count, 9);
  const whole = foldRanked([{ label: 'เหลือ', value: 100, other: true }, ...rows([1, 2])]);
  assert.equal(whole.other.value, 100);
  assert.equal(whole.shown.length, 2);
}
// rates cannot be added up: cut without a remainder
{
  const { shown, other, cut } = foldRanked(rows([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 8, { merge: false });
  assert.equal(shown.length, 8);
  assert.equal(other, null);
  assert.equal(cut, 2);
}
// negative and missing values rank below zero and keep their sign
{
  const { shown } = foldRanked([{ label: 'loss', value: -5 }, { label: 'none', value: null }, { label: 'gain', value: 3 }]);
  assert.deepEqual(shown.map((r) => r.label), ['gain', 'none', 'loss']);
}
assert.deepEqual(foldRanked([]), { shown: [], other: null, cut: 0 });

// shares add up to exactly 100
const total = (list) => Math.round(list.reduce((a, b) => a + b, 0) * 10) / 10;
for (const values of [[1, 1, 1], [1, 2, 3, 4, 5, 6], [7, 1, 1, 1], [0.01, 99.99], [3, 0, 3, 0, 3, 1], [123456789.12, 1], [5]]) {
  assert.equal(total(shares(values)), 100, values.join());
}
assert.deepEqual(shares([1, 1, 1]), [33.4, 33.3, 33.3]);
assert.deepEqual(shares([1, 3]), [25, 75]);
assert.deepEqual(shares([0, 0]), [0, 0]);
assert.deepEqual(shares([]), []);
assert.deepEqual(shares([-5, 5]), [0, 100]);

// ring: a part under 3% is still 3 wide, the ring still closes, a part of zero has no arc
{
  const arcs = ringArcs([1000, 1, 0, 10]);
  assert.equal(arcs[1].size, 3);
  assert.equal(arcs[3].size, 3);
  assert.equal(arcs[2].size, 0);
  assert.ok(Math.abs(arcs.reduce((sum, a) => sum + a.size, 0) - 100) < 1e-9);
  assert.equal(arcs[0].start, 0);
  assert.ok(Math.abs(arcs[3].start - (arcs[0].size + arcs[1].size)) < 1e-9);
}
assert.deepEqual(ringArcs([5]), [{ start: 0, size: 100 }]);
assert.deepEqual(ringArcs([0, 0]), [{ start: 0, size: 0 }, { start: 0, size: 0 }]);
assert.ok(Math.abs(ringArcs([1, 1, 1, 1]).reduce((sum, a) => sum + a.size, 0) - 100) < 1e-9);

// columns: one zero line, the smallest column keeps a visible height, zero has none
{
  const h = columnHeights([300000000, 1, 0]);
  assert.equal(h[0].size, 100);
  assert.equal(h[1].size, 2.5);
  assert.equal(h[2].size, 0);
  assert.equal(h[0].bottom, 0);
}
{
  const h = columnHeights([75, -25]);
  assert.equal(h[0].zero, 25);
  assert.deepEqual([h[0].size, h[0].bottom], [75, 25]);
  assert.deepEqual([h[1].size, h[1].bottom], [25, 0]);
}
assert.deepEqual(columnHeights([0, 0]).map((c) => c.size), [0, 0]);
assert.equal(columnHeights([-10])[0].size, 100);
console.log('chart-shape: ok');
