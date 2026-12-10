// Rules of the overseas order tracker (erp/import-tracking.js). Run: node erp/import-tracking.test.mjs
// Fictional rows only.
import {
  STEPS, LAST_STEP, UNCONFIRMED, CANCELLED, stepName, stepLabel, stepDateKey, stepDate, jobStatus, progress, progressCount, lastUpdate,
  isOverdue, isPastContract, noteLines, chipCounts, filterJobs, sortJobs, liveOrders, jobCost, costTotal, poMentions,
} from './import-tracking.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); } };
const yes = (name, value) => eq(name, Boolean(value), true);

/* ---------------------------------------------------------------- steps */
eq('11 steps numbered in order', [STEPS.length, LAST_STEP, STEPS.map((s) => s.no).join()], [11, 11, '1,2,3,4,5,6,7,8,9,10,11']);
eq('names of the sheet', [stepLabel(1), stepLabel(4), stepLabel(10), stepLabel(11), stepLabel(12), stepName(0)],
  ['1 รับคำขอจากกลุ่ม Quo', '4 สั่งซื้อ (ออก PO)', '10 ของถึงไทย / ติดต่อ Shipping', '11 ของถึงบริษัท', '', '']);
eq('date column', [stepDateKey(1), stepDateKey(11), stepDate({ step3_date: '2026-01-05T00:00:00' }, 3), stepDate({}, 3), stepDate({ step3_date: 'x' }, 3)], ['step1_date', 'step11_date', '2026-01-05', '', '']);

/* ---------------------------------------------------------------- where a job stands */
const at9 = { state: 'active', step: 9, step2_date: '2026-01-05', step4_date: '2026-01-20', step5_date: '2026-01-22', step6_date: '2026-02-10', step8_date: '2026-02-20', step9_date: '2026-02-25' };
eq('status step', (({ kind, key, step, label, tone, done, closed }) => [kind, key, step, label, tone, done, closed])(jobStatus(at9)), ['step', '9', 9, '9 จัดส่งสินค้า', 'blue', false, false]);
eq('status done', (({ kind, key, tone, done, closed }) => [kind, key, tone, done, closed])(jobStatus({ state: 'active', step: 11 })), ['step', '11', 'green', true, true]);
eq('status unconfirmed', (({ kind, key, step, label, closed }) => [kind, key, step, label, closed])(jobStatus({ state: 'unconfirmed', step: null })), ['unconfirmed', 'unconfirmed', null, UNCONFIRMED, false]);
eq('status cancelled keeps its reason and step', (({ kind, key, step, label, detail, closed, done }) => [kind, key, step, label, detail, closed, done])(jobStatus({ state: 'cancelled', step: 4, cancel_reason: ' ไม่มีของ ' })),
  ['cancelled', 'cancelled', 4, CANCELLED, 'ไม่มีของ', true, false]);
// a step outside 1-11 is never shown as a step
eq('status bad step', [jobStatus({ state: 'active', step: 12 }).kind, jobStatus({ state: 'active', step: 0 }).kind, jobStatus({}).kind, jobStatus(null).kind], ['unconfirmed', 'unconfirmed', 'unconfirmed', 'unconfirmed']);

eq('progress: skipped steps are skipped, not errors', progress(at9).map((s) => s.mark),
  ['skipped', 'done', 'skipped', 'done', 'done', 'done', 'skipped', 'done', 'current', 'todo', 'todo']);
eq('progress: dates', progress(at9).map((s) => s.date).filter(Boolean).length, 6);
eq('progress: moved back keeps later dates', progress({ state: 'active', step: 5, step5_date: '2026-01-01', step8_date: '2026-02-01' }).map((s) => s.mark).join(),
  'skipped,skipped,skipped,skipped,current,todo,todo,done,todo,todo,todo');
eq('progress: unconfirmed shows only what has a date', progress({ state: 'unconfirmed', step2_date: '2026-01-01' }).map((s) => s.mark).join(),
  'todo,done,todo,todo,todo,todo,todo,todo,todo,todo,todo');
eq('progress: cancelled has no current step', progress({ state: 'cancelled', step: 3, step2_date: '2026-01-01' }).map((s) => s.mark).join(),
  'skipped,done,skipped,todo,todo,todo,todo,todo,todo,todo,todo');
eq('progress count: passed, skipped and left add up with the current step',
  [progressCount(at9).passed, progressCount(at9).skipped, progressCount(at9).left, progressCount(at9).total], [5, 3, 2, 11]);
eq('progress count: a later date of a job moved back counts as passed',
  progressCount({ state: 'active', step: 5, step5_date: '2026-01-01', step8_date: '2026-02-01' }), { kind: 'step', step: 5, total: 11, done: false, passed: 1, skipped: 4, left: 5 });
eq('progress count: finished counts the last step', [progressCount({ state: 'active', step: 11, step11_date: '2026-03-01' }).passed, progressCount({ state: 'active', step: 11 }).done], [1, true]);
eq('progress count: unconfirmed has no step, only dates', progressCount({ state: 'unconfirmed', step2_date: '2026-01-01' }), { kind: 'unconfirmed', step: null, total: 11, done: false, passed: 1, skipped: 0, left: 10 });
eq('progress count: the step a cancelled job stopped at is not a skipped step',
  [progressCount({ state: 'cancelled', step: 3, step2_date: '2026-01-01' }).skipped, progressCount({ state: 'cancelled', step: 3, step3_date: '2026-01-01' }).skipped, progressCount({ state: 'cancelled' }).skipped], [1, 2, 0]);
eq('progress: finished', progress({ state: 'active', step: 11, step11_date: '2026-03-01' }).at(-1).mark, 'current');

/* ---------------------------------------------------------------- dates */
eq('last update: the sheet date of an untouched import', lastUpdate({ sheet_updated: '2026-02-25', updated_at: '2026-06-01T03:00:00Z', updated_by: null }), '2026-02-25');
eq('last update: a later change in the ERP wins', lastUpdate({ sheet_updated: '2026-02-25', updated_at: '2026-06-01T03:00:00Z', updated_by: 'u1' }), '2026-06-01');
eq('last update: Thailand day', lastUpdate({ updated_at: '2026-06-01T18:30:00Z', updated_by: 'u1' }), '2026-06-02');
eq('last update: an older ERP change does not hide the sheet date', lastUpdate({ sheet_updated: '2026-07-01', updated_at: '2026-06-01T03:00:00Z', updated_by: 'u1' }), '2026-07-01');
eq('last update: typed in the ERP, never edited', lastUpdate({ created_at: '2026-05-05T02:00:00Z', updated_at: '2026-05-05T02:00:00Z' }), '2026-05-05');
eq('last update: nothing', lastUpdate({}), '');
eq('overdue', [isOverdue({ state: 'active', step: 4, next_date: '2026-03-01' }, '2026-03-02'), isOverdue({ state: 'active', step: 4, next_date: '2026-03-02' }, '2026-03-02'),
  isOverdue({ state: 'active', step: 11, next_date: '2026-03-01' }, '2026-03-02'), isOverdue({ state: 'cancelled', step: 4, next_date: '2026-03-01' }, '2026-03-02'),
  isOverdue({ state: 'unconfirmed', next_date: '2026-03-01' }, '2026-03-02'), isOverdue({ state: 'active', step: 4 }, '2026-03-02')], [true, false, false, false, true, false]);
eq('past contract', [isPastContract({ state: 'active', step: 9, contract_due: '2026-03-01' }, '2026-03-02'), isPastContract({ state: 'active', step: 11, contract_due: '2026-03-01' }, '2026-03-02')], [true, false]);
eq('note lines', noteLines('PO X2026-01 | มัดจำ USD 1000 ชำระแล้ว |  | รอของ\nบรรทัดใหม่'), ['PO X2026-01', 'มัดจำ USD 1000 ชำระแล้ว', 'รอของ', 'บรรทัดใหม่']);
eq('note lines empty', [noteLines(''), noteLines(null)], [[], []]);

/* ---------------------------------------------------------------- chips, filter, sort */
const rows = [
  { id: 'a', product: 'Depth probe', maker: 'Acme Sensors Ltd', ref_no: 'INV 900001', job_no: 'JS99001', tracking: 'DHL 1234567890', state: 'active', step: 9, sheet_updated: '2026-02-25' },
  { id: 'b', product: 'Flow meter', maker: 'Blue River GmbH', state: 'active', step: 2, sheet_updated: '2026-02-08' },
  { id: 'c', product: 'Cable set', state: 'cancelled', step: null, cancel_reason: 'ไม่มีของ', sheet_updated: '2026-02-02' },
  { id: 'd', product: 'Battery pack', maker: 'Acme Sensors Ltd', state: 'active', step: 11, sheet_updated: '2025-11-28' },
  { id: 'e', product: 'Laser level', state: 'unconfirmed', step: null, sheet_updated: '2026-01-15' },
  { id: 'f', product: 'Antenna', maker: 'Harbor Tech Ltd', state: 'active', step: 2, sheet_updated: '2026-02-08' },
];
const counts = chipCounts(rows);
eq('chip counts', [counts.all, counts.open, counts.unconfirmed, counts.cancelled, counts[2], counts[9], counts[11], counts[1]], [6, 4, 1, 1, 2, 1, 1, 0]);
eq('chip counts add up', counts.unconfirmed + counts.cancelled + STEPS.reduce((n, s) => n + counts[s.no], 0), counts.all);
const ids = (list) => list.map((r) => r.id).join('');
eq('default view hides finished and cancelled', ids(filterJobs(rows)), 'abef');
eq('show closed', ids(filterJobs(rows, { showClosed: true })), 'abcdef');
eq('chip of a step', ids(filterJobs(rows, { chip: '2' })), 'bf');
eq('chip of finished / cancelled shows them without the switch', [ids(filterJobs(rows, { chip: '11' })), ids(filterJobs(rows, { chip: 'cancelled' })), ids(filterJobs(rows, { chip: 'unconfirmed' }))], ['d', 'c', 'e']);
eq('search', [ids(filterJobs(rows, { q: 'acme' })), ids(filterJobs(rows, { q: 'ACME', showClosed: true })), ids(filterJobs(rows, { q: '900001' })), ids(filterJobs(rows, { q: 'js99' })),
  ids(filterJobs(rows, { q: '1234567' })), ids(filterJobs(rows, { q: ' flow ' })), ids(filterJobs(rows, { q: 'ไม่มีของ', showClosed: true }))], ['a', 'ad', 'a', 'a', 'a', 'b', '']);
eq('sort: newest change first, then product', ids(sortJobs(rows)), 'afbced');
yes('sort does not change the list given', ids(rows) === 'abcdef');

/* ---------------------------------------------------------------- cost = the linked purchase orders */
const thb = { id: 1, status: 'ordered', currency: 'THB', exchange_rate: 1, total: 1500.5 };
const usd = { id: 2, status: 'ordered', currency: 'USD', exchange_rate: 35, total: 1000 };
const noRate = { id: 3, status: 'ordered', currency: 'EUR', exchange_rate: null, total: 200 };
const cancelled = { id: 4, status: 'cancelled', currency: 'THB', exchange_rate: 1, total: 999 };
const trashed = { id: 5, status: 'ordered', currency: 'THB', exchange_rate: 1, total: 999, deleted_at: '2026-01-01T00:00:00Z' };
eq('live orders', liveOrders([thb, cancelled, trashed, null]).map((o) => o.id), [1]);
eq('cost none', (({ count, baht, state }) => [count, baht, state])(jobCost([])), [0, null, 'none']);
eq('cost: cancelled and trashed orders do not count', (({ count, baht, state }) => [count, baht, state])(jobCost([cancelled, trashed])), [0, null, 'none']);
eq('cost ok', (({ count, baht, state }) => [count, baht, state])(jobCost([thb, usd, cancelled])), [2, 36500.5, 'ok']);
eq('cost partial: the order without a rate is named, not counted as 0', (({ count, baht, state, unknown }) => [count, baht, state, unknown.map((o) => o.id)])(jobCost([thb, noRate])), [2, 1500.5, 'partial', [3]]);
eq('cost unknown: never 0', (({ count, baht, state }) => [count, baht, state])(jobCost([noRate])), [1, null, 'unknown']);
eq('cost cents', jobCost([{ ...thb, total: 0.1 }, { ...thb, total: 0.2 }]).baht, 0.3);
const orders = { a: [thb, usd], b: [], c: [noRate], d: [thb, noRate], e: undefined, f: [cancelled] };
eq('total of the rows shown', costTotal(rows, (r) => orders[r.id]), { baht: 38001, jobs: 2, noRate: 2, noOrder: 3 });
eq('total of nothing', costTotal([], () => []), { baht: 0, jobs: 0, noRate: 0, noOrder: 0 });

/* ---------------------------------------------------------------- "PO <doc no>" in a note (importer only) */
eq('po mentions', poMentions('PO X2026-01 | มัดจำ USD 1000 ชำระแล้ว'), ['X2026-01']);
eq('po mentions: several, once each', poMentions('PO X2025-07 | PO X2025-08, po x2025-07 | PO: SEI-PO-2026/004. | PO No. 12/2569)'), ['X2025-07', 'X2025-08', 'x2025-07', 'SEI-PO-2026/004', '12/2569']);
eq('po mentions: words and amounts are not numbers of an order', [poMentions('ออก PO แล้ว | PO เดียวกับงานก่อน | PO pending'), poMentions('มัดจำ USD 1000 | SPO 123 | DEPO 55'), poMentions(''), poMentions(null)], [[], [], [], []]);

console.log(`import-tracking: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
