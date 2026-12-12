import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readSheet, toSql } from './sales_history_import.mjs';
const header = Array(32).fill(null);
const row = (row, fields) => ({ row, c: Object.assign([...header], fields) });
test('preserve duplicate and sparse rows, exact decimals, multiline text and credit notes', () => {
  const base = row(2, {
    0: 'TEST-SEI',
    1: 'ซื้อขาย ระหว่างกัน',
    4: "TEST-O'Brien\nเครื่อง",
    8: '56.0',
    9: '-',
    10: '6542.056075',
    13: '-98.5',
    15: '29.0',
    16: '2.0',
    17: '67.0',
    24: 'SEI69/040201',
    25: '000654.0',
    26: 'e-bidding',
    31: 'ซื้อใหม่',
  });
  const input = { header, rows: [base, { ...base, row: 9 }, row(10, { 29: 'TEST-sparse' }), row(11, {})] };
  const s = readSheet(input);
  assert.deepEqual(s.counts, { listed: 4, planned: 3, invalid: 0, skipped: 1 });
  const [r, copy] = s.rows;
  assert.equal(r.legacy_key.slice(0, -1), copy.legacy_key.slice(0, -1));
  assert.match(copy.legacy_key, /#2$/);
  assert.deepEqual(readSheet(input).rows, s.rows);
  assert.deepEqual(
    [r.bill_year_be, r.bill_date, r.invoice_no, r.receipt_no, r.purchase_method, r.contract_no, r.intercompany],
    [2567, '2024-02-29', 'SEI69/040201', '000654', 'e-bidding', null, true],
  );
  assert.deepEqual(
    [r.qty, r.item, r.amount_before_vat, r.wht, r.amount_net],
    ['56.0', base.c[4], '6542.056075', '-98.5', null],
  );
  assert.match(toSql(s), /on conflict \(legacy_key\) do nothing/i);
});
test('date parts preferred, incomplete and impossible dates remain unknown unless there is an explicit serial', () => {
  const s = readSheet({
    header,
    rows: [
      row(2, { 15: '360', 16: '0', 17: '56.0', 24: '4.0', 26: '45807.0', 27: '45807.0' }),
      row(3, { 15: '31', 16: '4', 17: '69', 18: '1', 19: '12', 20: '68', 27: '45807.0' }),
      row(4, { 16: ' ', 17: '68' }),
      row(5, { 4: 'TEST-undated' }),
    ],
  });
  const [a, b, c, d] = s.rows;
  assert.deepEqual(
    [a.bill_day, a.bill_month, a.bill_year_be, a.bill_date, a.received_date, a.purchase_method, a.invoice_no],
    [360, 0, 2556, '2025-05-30', '2025-05-30', null, null],
  );
  assert.deepEqual(
    [b.bill_date, b.received_date, c.bill_year_be, c.bill_date, d.bill_year_be],
    [null, '2025-12-01', 2568, null, null],
  );
});
test('CLI dry run reveals only counts, SQL is offline and refuses incomplete imports or existing output', () => {
  const dir = mkdtempSync(join(tmpdir(), 'TEST-sales-history-')),
    src = join(dir, 'sheet.json'),
    out = join(dir, 'out.sql');
  const run = (...args) =>
    spawnSync(process.execPath, ['supabase/import/sales_history_import.mjs', src, ...args], { encoding: 'utf8' });
  try {
    writeFileSync(src, JSON.stringify({ header, rows: [row(2, { 4: 'TEST-private' })] }));
    const dry = run('--dry-run');
    assert.equal(dry.status, 0);
    assert.deepEqual(JSON.parse(dry.stdout), { listed: 1, planned: 1, invalid: 0, skipped: 0 });
    assert.equal(run('--sql-out', out).status, 0);
    assert.equal(run('--sql-out', out).status, 1);
    assert.match(readFileSync(out, 'utf8'), /TEST-private/);
    writeFileSync(src, JSON.stringify({ header, rows: [row(2, { 8: 'bad' })] }));
    assert.equal(run('--dry-run').status, 1);
    assert.equal(run('--sql-out', join(dir, 'bad.sql')).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
