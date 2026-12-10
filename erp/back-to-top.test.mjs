import test from 'node:test';
import assert from 'node:assert/strict';
import { pastFirstScreen } from './back-to-top.js';

test('the return button uses the active viewport height', () => {
  assert.equal(pastFirstScreen(391, 390), true);
  for (const top of [-5, 0, 389, 390]) assert.equal(pastFirstScreen(top, 390), false);
  assert.equal(pastFirstScreen(500, 0), false);
});
