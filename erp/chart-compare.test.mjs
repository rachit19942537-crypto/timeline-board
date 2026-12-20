import test from 'node:test';
import assert from 'node:assert/strict';
import { comparison } from './chart-compare.js';

test('full amounts, not rounded column labels, determine the difference', () => {
  const data = comparison(1250123.45, 990000.12, 'บาท');
  assert.deepEqual(data.amounts, ['1,250,123.45 บาท', '990,000.12 บาท']);
  assert.equal(data.direction, 'น้อยกว่า');
  assert.equal(data.difference, '260,123.33 บาท');
  assert.equal(data.relative, '20.81% ของฐานแรก');
  assert.equal(comparison(990000.12, 1250123.45, 'บาท').relative, '26.28% ของฐานแรก');
});

test('one satang apart, equal and zero baselines', () => {
  const tiny = comparison(1000000, 1000000.01, 'บาท');
  assert.equal(tiny.difference, '0.01 บาท');
  assert.equal(tiny.relative, 'น้อยกว่า 0.01% ของฐานแรก');
  assert.equal(comparison(2, 2, 'ใบ').direction, 'เท่ากัน');
  for (const n of [0, 92, -500.25]) {
    assert.equal(comparison(0, n, 'บาท').relative, 'ฐานเป็นศูนย์ จึงคำนวณเปอร์เซ็นต์ไม่ได้');
  }
});

test('negative baselines use magnitude, preserving direction through zero', () => {
  const loss = comparison(-500.25, -200.10, 'บาท');
  assert.equal(loss.direction, 'มากกว่า');
  assert.equal(loss.difference, '300.15 บาท');
  assert.equal(loss.relative, '60% ของค่าสัมบูรณ์ของฐานแรก');
  assert.equal(comparison(-60, 30, 'บาท').relative, '150% ของค่าสัมบูรณ์ของฐานแรก');
  assert.equal(comparison(50, -25, 'บาท').direction, 'น้อยกว่า');
});

test('points differ from relative percentages and counts keep their units', () => {
  const rate = comparison(20, 25, '%');
  assert.equal(rate.difference, '5 จุดเปอร์เซ็นต์');
  assert.equal(rate.relative, '25% ของฐานแรก');
  assert.equal(comparison(23, 8, 'งาน').difference, '15 งาน');
});
