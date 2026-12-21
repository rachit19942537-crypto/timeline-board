import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStep, timeAxis, readAmount, periodSpans, periodCompare, chartCards, readPoint } from './modules/home-chart-focus.js';

test('a time axis is an unbroken run of months or years', () => {
  assert.deepEqual(parseStep('ม.ค.'), { kind: 'month', m: 0, y: null });
  assert.deepEqual(parseStep('ธ.ค. 68'), { kind: 'month', m: 11, y: 68 });
  assert.deepEqual(parseStep('2568'), { kind: 'year', y: 2568 });
  assert.equal(parseStep('มี.ค.').m, 2);
  assert.equal(parseStep('ลูกค้า ก'), null);
  assert.equal(parseStep('ม.ค. ปีนี้'), null);
  assert.equal(timeAxis(['พ.ย. 67', 'ธ.ค. 67', 'ม.ค. 68', 'ก.พ. 68']), 'month');
  assert.equal(timeAxis(['พ.ย.', 'ธ.ค.', 'ม.ค.']), 'month');
  assert.equal(timeAxis(['2566', '2567', '2568']), 'year');
  assert.equal(timeAxis(['ม.ค.', 'มี.ค.']), null);
  assert.equal(timeAxis(['ธ.ค. 67', 'ม.ค. 67']), null);
  assert.equal(timeAxis(['2566', '2568']), null);
  assert.equal(timeAxis(['ม.ค.']), null);
  assert.equal(timeAxis(['วางบิลลูกค้า', 'รับเงินแล้ว']), null);
});

test('figures come from the exact text of a bar', () => {
  assert.deepEqual(readAmount(['1,234,567.89 บาท', '12 ใบ']), { value: 1234567.89, unit: 'บาท', rough: false });
  assert.deepEqual(readAmount(['-250.50 บาท']), { value: -250.5, unit: 'บาท', rough: false });
  assert.deepEqual(readAmount(['\u2212250 บาท']), { value: -250, unit: 'บาท', rough: false });
  assert.deepEqual(readAmount(['1.2 ล้านบาท', '3 ใบ']), { value: 1200000, unit: 'บาท', rough: true });
  assert.deepEqual(readAmount(['0 บาท']), { value: 0, unit: 'บาท', rough: false });
  assert.deepEqual(readAmount(['ยังไม่ถึงเดือนนี้', '0 ใบ']), { value: null, unit: '', rough: false });
  assert.deepEqual(readAmount(['12 ใบ', '1,000 บาท']), { value: 12, unit: 'ใบ', rough: false });
  assert.deepEqual(readAmount(['ไม่ระบุยอด']), { value: null, unit: '', rough: false });
});

test('spans stay inside the chart', () => {
  assert.deepEqual(periodSpans(12, 11, 3, 'prev'), { base: [6, 8], now: [9, 11] });
  assert.deepEqual(periodSpans(12, 11, 1, 'prev'), { base: [10, 10], now: [11, 11] });
  assert.deepEqual(periodSpans(24, 23, 3, 'year'), { base: [9, 11], now: [21, 23] });
  assert.equal(periodSpans(12, 4, 3, 'prev'), null);
  assert.equal(periodSpans(12, 11, 3, 'year'), null);
  assert.equal(periodSpans(12, 12, 1, 'prev'), null);
  assert.equal(periodSpans(24, 13, 3, 'year'), null);
});

test('totals, difference and the base are stated for zero and negative bases', () => {
  const points = [0, 0, 0, 100.1, 200.2, 0.3, -500, -100, 250, null, 1200000, 50].map(value => ({ value, rough: value === 1200000 }));
  const zero = periodCompare(points, { base: [0, 2], now: [3, 5] }, 'บาท');
  assert.equal(zero.base.sum, 0);
  assert.equal(zero.now.sum, 300.6);
  assert.equal(zero.sign, 1);
  assert.equal(zero.complete, true);
  assert.equal(zero.missing, 0);
  assert.equal(zero.direction, 'มากกว่า');
  assert.equal(zero.difference, '300.60 บาท');
  assert.match(zero.relative, /ฐานเป็นศูนย์/);
  const negative = periodCompare(points, { base: [6, 6], now: [7, 7] }, 'บาท');
  assert.equal(negative.sign, 1);
  assert.equal(negative.difference, '400.00 บาท');
  assert.equal(negative.relative, '80% ของค่าสัมบูรณ์ของช่วงฐาน');
  assert.deepEqual(negative.amounts, ['-500.00 บาท', '-100.00 บาท']);
  const drop = periodCompare(points, { base: [8, 8], now: [7, 7] }, 'บาท');
  assert.equal(drop.sign, -1);
  assert.equal(drop.direction, 'น้อยกว่า');
  assert.equal(drop.relative, '140% ของช่วงฐาน');
  const same = periodCompare(points, { base: [0, 0], now: [1, 1] }, 'บาท');
  assert.equal(same.sign, 0);
  assert.equal(same.direction, 'เท่ากัน');
  const counts = periodCompare([{ value: 3 }, { value: 5 }], { base: [0, 0], now: [1, 1] }, 'ใบ');
  assert.equal(counts.difference, '2 ใบ');
  assert.equal(counts.rough, false);
});

test('a missing figure is not zero: no difference or percent, but a real 0 compares', () => {
  const points = [250, null, 1200000, 50, 0, 0, 80].map(value => ({ value, rough: value === 1200000 }));
  const gaps = periodCompare(points, { base: [0, 1], now: [2, 3] }, 'บาท');
  assert.equal(gaps.complete, false);
  assert.equal(gaps.missing, 1);
  assert.deepEqual(gaps.base.gaps, [1]);
  assert.deepEqual(gaps.now.gaps, []);
  assert.deepEqual([gaps.difference, gaps.relative, gaps.direction, gaps.sign], [null, null, null, null]);
  assert.deepEqual(gaps.amounts, [null, '1,200,050.00 บาท']);
  const late = periodCompare(points, { base: [3, 3], now: [1, 1] }, 'บาท');
  assert.equal(late.complete, false);
  assert.deepEqual(late.now.gaps, [1]);
  assert.deepEqual(late.amounts, ['50.00 บาท', null]);
  assert.equal(late.difference, null);
  const both = periodCompare([{ value: null }, { value: null }], { base: [0, 0], now: [1, 1] }, 'บาท');
  assert.equal(both.missing, 2);
  assert.deepEqual(both.amounts, [null, null]);
  const zeros = periodCompare(points, { base: [4, 5], now: [6, 6] }, 'บาท');
  assert.equal(zeros.complete, true);
  assert.equal(zeros.difference, '80.00 บาท');
  assert.match(zeros.relative, /ฐานเป็นศูนย์/);
  const flat = periodCompare(points, { base: [4, 4], now: [5, 5] }, 'บาท');
  assert.equal(flat.complete, true);
  assert.equal(flat.sign, 0);
});

test('a loading skeleton card gets no expand button, at first or when added later', () => {
  const fake = (classes, kids = []) => ({
    classes, kids,
    matches(list) { return list.split(',').some(one => one.trim().split('.').filter(Boolean).every(name => classes.includes(name))); },
    querySelectorAll(list) { return kids.flatMap(kid => [...(kid.matches(list) ? [kid] : []), ...kid.querySelectorAll(list)]); },
  });
  const chart = fake(['card', 'exec-card', 'ov-chart']), topic = fake(['card', 'ht-block']);
  const loading = fake(['card', 'ht-block', 'ht-skel-card']);
  const root = fake(['home-dashboard'], [fake(['ov-chart-grid'], [chart]), fake(['ht-grid'], [loading, topic])]);
  assert.deepEqual(chartCards(root), [chart, topic]);
  assert.deepEqual(chartCards(loading), []);
  assert.deepEqual(chartCards(fake(['ht-grid'], [loading])), []);
  assert.deepEqual(chartCards(topic), [topic]);
});

test('a bar marked incomplete is a gap of the comparison, though its text holds a figure', () => {
  assert.deepEqual(readPoint('พ.ย. · 640,000 บาท · 3 ใบ'), { label: 'พ.ย.', value: 640000, unit: 'บาท', rough: false, why: '' });
  assert.deepEqual(readPoint('พ.ย. · 640,000 บาท · 3 ใบ', true),
    { label: 'พ.ย.', value: null, unit: 'บาท', rough: false, why: 'บางใบยังไม่ระบุยอด' });
  assert.deepEqual(readPoint('ธ.ค. · 1.2 ล้านบาท · 5 ใบ', true),
    { label: 'ธ.ค.', value: null, unit: 'บาท', rough: false, why: 'บางใบยังไม่ระบุยอด' });
  assert.deepEqual(readPoint('ต.ค. · ไม่ระบุยอด · 2 ใบ'), { label: 'ต.ค.', value: null, unit: '', rough: false, why: 'ไม่ระบุยอด' });
  assert.deepEqual(readPoint('ก.ย. · 0 บาท · 0 ใบ'), { label: 'ก.ย.', value: 0, unit: 'บาท', rough: false, why: '' });
  const points = ['ก.ย. · 0 บาท · 0 ใบ', 'ต.ค. · 250,000 บาท · 1 ใบ', 'พ.ย. · 640,000 บาท · 3 ใบ', 'ธ.ค. · 90,000 บาท · 1 ใบ']
    .map((exact, i) => readPoint(exact, i === 2));
  const part = periodCompare(points, { base: [0, 1], now: [2, 3] }, 'บาท');
  assert.equal(part.complete, false);
  assert.deepEqual(part.now.gaps, [2]);
  assert.deepEqual([part.difference, part.relative, part.sign], [null, null, null]);
  assert.deepEqual(part.amounts, ['250,000.00 บาท', null]);
  assert.equal(points[2].why, 'บางใบยังไม่ระบุยอด');
  const clear = periodCompare(points, { base: [0, 0], now: [1, 1] }, 'บาท');
  assert.equal(clear.complete, true);
  assert.equal(clear.difference, '250,000.00 บาท');
});
