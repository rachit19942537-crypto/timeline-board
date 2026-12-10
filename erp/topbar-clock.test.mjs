import assert from 'node:assert/strict';
import { clockParts, elapsedText, validStart } from './topbar-clock.js';

// 2026-12-10 07:05:09 UTC = 14:05:09 in Thailand, whatever the machine's own zone is.
const t = Date.UTC(2026, 11, 10, 7, 5, 9);
const c = clockParts(t);
assert.equal(c.time, '14:05:09');
assert.match(c.date, /10/);
assert.match(c.date, /2569/);
assert.match(c.date, /ธ\.ค\./);
// Late evening UTC is already the next day in Thailand.
assert.match(clockParts(Date.UTC(2026, 11, 10, 18, 0, 0)).date, /11/);
assert.equal(clockParts(Date.UTC(2026, 11, 10, 17, 0, 0)).time, '00:00:00');

assert.equal(elapsedText(0, 0), '0:00:00');
assert.equal(elapsedText(1000, 62_000), '0:01:01');
assert.equal(elapsedText(0, 3_600_000 * 25 + 5000), '25:00:05');
assert.equal(elapsedText(5000, 1000), '0:00:00');

assert.equal(validStart('1000', 2000), 1000);
assert.equal(validStart(null, 2000), null);
assert.equal(validStart('abc', 2000), null);
assert.equal(validStart('3000', 2000), null);
console.log('topbar-clock ok');
