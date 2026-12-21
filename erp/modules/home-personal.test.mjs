import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanLayout, layoutStorageKey, moveWork, personalCharts } from './home-personal-data.js';

test('layout data tolerates missing, invalid, duplicate and unknown entries', () => {
  assert.deepEqual(cleanLayout(null), { order: ['projects', 'todoQuotes', 'importOrders'], hidden: [] });
  assert.deepEqual(cleanLayout({ order: ['importOrders', 'removed', 'importOrders'], hidden: ['cash-trend', false, 'cash-trend'] }),
    { order: ['importOrders', 'projects', 'todoQuotes'], hidden: ['cash-trend'] });
});

test('reordering visible work preserves the restricted card slot', () => {
  const order = ['projects', 'todoQuotes', 'importOrders'];
  assert.deepEqual(moveWork(order, ['projects', 'importOrders'], 'importOrders', 'projects'),
    ['importOrders', 'todoQuotes', 'projects']);
  assert.equal(moveWork(order, ['projects', 'importOrders'], 'projects', 'todoQuotes'), order);
  assert.deepEqual(moveWork(order, order, 'projects', 'importOrders'), ['todoQuotes', 'importOrders', 'projects']);
});

test('the settings offer charts only for their original menu permissions', () => {
  const show = { projects: true, invoices: true, receipts: true, expenses: false, purchase: true };
  assert.deepEqual(personalCharts(show, () => false).map(([key]) => key),
    ['project-customers', 'project-status', 'purchase-stages']);
  assert.deepEqual(personalCharts({...show, expenses: true}, route => route === 'finance/receipts').map(([key]) => key),
    ['project-customers', 'project-status', 'cash-trend', 'invoice-aging', 'purchase-stages']);
});

test('storage keys are isolated by ERP user ID', () => {
  assert.equal(layoutStorageKey(null), null);
  assert.equal(layoutStorageKey(''), null);
  assert.equal(layoutStorageKey(0), 'erp-home-layout-v1:0');
  assert.notEqual(layoutStorageKey('staff/a'), layoutStorageKey('staff%2Fa'));
  assert.notEqual(layoutStorageKey('a'), layoutStorageKey('b'));
});
