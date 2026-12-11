import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageControls } from './pagination.js';

const status = {};
const controls = (page, pages) => pageControls(page, pages, status, (text, target, disabled) => ({
  text, target, disabled, setAttribute(name, value) { this[name] = value; },
}));

test('orders the four controls around the status with Thai accessible labels', () => {
  const items = controls(1, 5);
  assert.equal(items[2], status);
  assert.deepEqual(items.filter((item) => item !== status).map((item) => [item.target, item.text, item['aria-label']]), [
    [0, '« หน้าแรก', 'ไปหน้าแรก'],
    [0, '‹ ก่อนหน้า', 'ไปหน้าก่อนหน้า'],
    [2, 'ถัดไป ›', 'ไปหน้าถัดไป'],
    [4, 'หน้าสุดท้าย »', 'ไปหน้าสุดท้าย'],
  ]);
});

test('disables only the controls pointing past either boundary', () => {
  const disabled = (page, pages) => controls(page, pages).filter((item) => item !== status).map((item) => item.disabled);
  assert.deepEqual(disabled(0, 5), [true, true, false, false]);
  assert.deepEqual(disabled(1, 5), [false, false, false, false]);
  assert.deepEqual(disabled(4, 5), [false, false, true, true]);
  assert.deepEqual(disabled(0, 1), [true, true, true, true]);
});
