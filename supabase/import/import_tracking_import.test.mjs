// Hand-worked cases for supabase/import/import_tracking_import.mjs. Run: node supabase/import/import_tracking_import.test.mjs
// Fictional rows only (fixtures/import-tracking/tracking.csv: the header and the row shapes of the real tab).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEADER, NO_PRODUCT, parseStep, parseDate, sourceRef, readSheet, dryRun, toSql } from './import_tracking_import.mjs';

let pass = 0, fail = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); } };
const yes = (name, value) => eq(name, Boolean(value), true);
const here = fileURLToPath(new URL('.', import.meta.url));
const file = join(here, 'fixtures', 'import-tracking', 'tracking.csv');
const csv = readFileSync(file, 'utf8');

/* ---------------------------------------------------------------- cells */
eq('header', [HEADER.length, HEADER[4], HEADER[5], HEADER[15], HEADER[16], HEADER[22]], [23, 'ขั้นตอนปัจจุบัน', 'วันที่ผ่านขั้น 1', 'วันที่ผ่านขั้น 11', 'ถัดไปต้องทำ', 'อัปเดตล่าสุด']);
eq('step numbered', parseStep('9 จัดส่งสินค้า'), { state: 'active', step: 9, reason: '', unknown: '' });
eq('step 10 and 11', [parseStep('10 ของถึงไทย / ติดต่อ Shipping').step, parseStep(' 11  ของถึงบริษัท ').step, parseStep('1').step], [10, 11, 1]);
eq('step unconfirmed', parseStep('ยังไม่ยืนยัน'), { state: 'unconfirmed', step: null, reason: '', unknown: '' });
eq('step cancelled', parseStep('ยกเลิก (ผู้ผลิตไม่มีสินค้านี้)'), { state: 'cancelled', step: null, reason: 'ผู้ผลิตไม่มีสินค้านี้', unknown: '' });
eq('step cancelled bare', [parseStep('ยกเลิก').reason, parseStep('ยกเลิก ลูกค้าเปลี่ยนใจ').reason, parseStep('ยกเลิก').state], ['', 'ลูกค้าเปลี่ยนใจ', 'cancelled']);
// a step is never guessed: 0, 12 and free text are "not confirmed" and the text is kept
eq('step unknown', [parseStep('รอของ'), parseStep('12 อะไรสักอย่าง'), parseStep('0'), parseStep('')].map((s) => [s.state, s.step, s.unknown]),
  [['unconfirmed', null, 'รอของ'], ['unconfirmed', null, '12 อะไรสักอย่าง'], ['unconfirmed', null, '0'], ['unconfirmed', null, '']]);
eq('date iso', parseDate(' 2026-02-25 '), { date: '2026-02-25', kind: 'iso', text: '2026-02-25' });
eq('date serial', [parseDate('46054'), parseDate('46353')].map((d) => [d.date, d.kind]), [['2026-02-01', 'serial'], ['2026-11-27', 'serial']]);
eq('date empty', parseDate(''), { date: null, kind: 'empty', text: '' });
eq('date bad', ['เร็วๆ นี้', '2026-02-30', '25/02/2026', '4605', '460540', '99999', '2026-13-01'].map((t) => { const d = parseDate(t); return [d.date, d.kind]; }),
  Array(7).fill([null, 'bad']));
yes('key is stable and ignores spacing', sourceRef(' INV  900001', 'Acme Sensors Ltd ', 'Depth probe 100 m x2') === sourceRef('INV 900001', 'Acme Sensors Ltd', 'Depth probe 100 m x2'));
yes('key format', /^import-tracking:[0-9a-f]{40}$/.test(sourceRef('', '', 'Cable set')));
yes('key differs per cell', new Set([sourceRef('a', '', 'p'), sourceRef('', 'a', 'p'), sourceRef('', '', 'a p'), sourceRef('a', 'b', 'p')]).size === 4);

/* ---------------------------------------------------------------- the fixture */
const sheet = readSheet(csv);
const by = (product) => sheet.jobs.find((j) => j.product === product);
eq('listed', [sheet.header, sheet.listed, sheet.jobs.length], [[], 12, 12]);
eq('count', sheet.count, { unknownStep: 1, noProduct: 0, serialDates: 2, badDates: 1, repeatedKeys: 0, mentions: 7 });
eq('keys unique', new Set(sheet.jobs.map((j) => j.source_ref)).size, 12);
eq('states', sheet.jobs.map((j) => (j.state === 'active' ? j.step : j.state)), [9, 2, 'cancelled', 1, 'unconfirmed', 11, 5, 10, 'unconfirmed', 4, 'cancelled', 8]);
const probe = by('Depth probe 100 m x2');
eq('row 1', [probe.ref_no, probe.maker, probe.job_no, probe.state, probe.step, probe.next_action, probe.owner_name, probe.next_date, probe.contract_due, probe.tracking, probe.note, probe.sheet_updated],
  ['INV 900001', 'Acme Sensors Ltd', 'JS99001', 'active', 9, 'รอเลข AWB จากผู้ผลิต', 'สมชาย', '2026-03-01', null, 'DHL 1234567890', 'PO X2026-01 | มัดจำ USD 1000 ชำระแล้ว', '2026-02-25']);
eq('row 1 dates (steps are skipped, not filled in)', probe.stepDates, [null, '2026-01-05', null, '2026-01-20', '2026-01-22', '2026-02-10', null, '2026-02-20', '2026-02-25', null, null]);
eq('row 1 mentions', probe.mentions, ['X2026-01']);
const cable = by('Cable set');
eq('cancelled row', [cable.state, cable.step, cable.cancel_reason, cable.stepDates[1], cable.ref_no, cable.maker, cable.note], ['cancelled', null, 'ผู้ผลิตไม่มีสินค้านี้', '2026-02-01', '', '', '']);
eq('cancelled without a reason', [by('Tripod set').state, by('Tripod set').cancel_reason], ['cancelled', '']);
eq('serial date in a step column', by('Mounting kit').stepDates[9], '2026-02-16');
const gnss = by('GNSS antenna GA-1');
eq('bad date: no date, text kept in the note', [gnss.next_date, gnss.note], [null, 'PO Z-404 | โอนแล้วรอสลิป | วันนัดถัดไป ตามชีต: เร็วๆ นี้']);
const ps = by('Pressure sensor PS-9');
eq('unknown step: not confirmed, text kept in the note', [ps.state, ps.step, ps.note], ['unconfirmed', null, 'ขั้นตอนตามชีต: รอของ']);
eq('comma in a cell', by('Data logger DL-3, 8 ch').mentions, ['X2026-01']);
eq('two orders in one note', by('Spare battery pack x10').mentions, ['X2025-07', 'X2025-08']);
// no amount of a note reaches a number: a job has no numeric column at all besides its step
yes('no number fields', sheet.jobs.every((j) => Object.entries(j).every(([k, v]) => typeof v !== 'number' || k === 'seq' || k === 'step')));

/* ---------------------------------------------------------------- odd sheets */
const head = HEADER.join(',');
const line = (cells) => { const r = Array(23).fill(''); for (const [i, v] of Object.entries(cells)) r[i] = v; return r.join(','); };
const odd = readSheet('﻿' + [head, line({ 2: 'P1', 4: '2 ขอใบเสนอราคา' }), Array(23).fill('').join(','), line({ 0: 'A', 4: '3 ขอหนังสือตัวแทน' }),
  line({ 2: 'P1', 4: '2 ขอใบเสนอราคา', 21: 'second row with the same key' }), line({ 2: 'P2' }), ''].join('\r\n'));
eq('BOM, blank rows skipped, every other row in', [odd.header, odd.listed], [[], 4]);
eq('no product', [odd.count.noProduct, odd.jobs[1].product, odd.jobs[1].ref_no], [1, NO_PRODUCT, 'A']);
eq('same key twice: two jobs', [odd.count.repeatedKeys, odd.jobs[2].source_ref === odd.jobs[0].source_ref + ':2'], [1, true]);
eq('empty step cell', [odd.jobs[3].state, odd.jobs[3].note, odd.count.unknownStep], ['unconfirmed', 'ขั้นตอนตามชีต: (ว่าง)', 1]);
const wrong = readSheet(head.replace('ผู้ผลิต', 'ผู้ขาย') + '\n' + line({ 2: 'P1' }));
eq('wrong header', [wrong.header, wrong.jobs.length], [[2], 0]);
let threw = '';
try { toSql(wrong); } catch (e) { threw = e.message; }
yes('wrong header: no SQL', threw.startsWith('header'));
threw = '';
try { toSql(readSheet(head + '\n')); } catch (e) { threw = e.message; }
eq('empty sheet: no SQL', threw, 'no jobs found');

/* ---------------------------------------------------------------- dry run: counts only */
const dry = dryRun(sheet);
for (const want of ['listed: 12', 'planned: 12', 'invalid: 1', 'serial dates converted: 2', 'bad dates (kept as text in the note, no date stored): 1', 'cancelled: 2', 'unconfirmed: 2', '    9: 1', '    3: 0']) yes('dry run has ' + want, dry.split('\n').includes(want));
for (const job of sheet.jobs) {
  for (const value of [job.ref_no, job.maker, job.product === NO_PRODUCT ? '' : job.product, job.job_no, job.next_action, job.owner_name, job.tracking, job.cancel_reason, ...job.mentions].filter(Boolean)) {
    if (dry.includes(value)) { fail++; console.log('FAIL dry run shows a value of the sheet: ' + value); } else pass++;
  }
}
yes('dry run of a wrong header', dryRun(wrong).startsWith('header: column(s) 2 '));

/* ---------------------------------------------------------------- SQL text */
const sql = toSql(sheet);
yes('one transaction', sql.match(/^begin;$/gm)?.length === 1 && sql.match(/^commit;$/gm)?.length === 1 && sql.indexOf('begin;') < sql.indexOf('commit;'));
yes('works as service_role', sql.includes('set local role service_role;') && sql.indexOf('begin;') < sql.indexOf('set local role service_role;'));
yes('edited rows are left alone', sql.includes('j.updated_by is null'));
yes('never deletes', !/\bdelete\s+from\b/i.test(sql) && !/\btruncate\b/i.test(sql));
yes('only the two tables of 0041 are written', [...sql.matchAll(/(?:insert into|update)\s+(public\.\w+)/g)].every((m) => ['public.erp_import_jobs', 'public.erp_import_job_pos'].includes(m[1])));
yes('quotes are escaped', toSql(readSheet(head + '\n' + line({ 2: "it's", 4: '1 x' }))).includes("'it''s'"));
yes('report is counts only', sql.trimEnd().endsWith('select what, n, detail from erp_it_report order by ord;'));

/* ---------------------------------------------------------------- command line */
const script = join(here, 'import_tracking_import.mjs');
const tmp = mkdtempSync(join(tmpdir(), 'erp-it-'));
try {
  const runDry = spawnSync(process.execPath, [script, file, '--dry-run'], { encoding: 'utf8' });
  eq('cli dry run', [runDry.status, runDry.stdout], [0, dry]);
  const out = join(tmp, 'out.sql');
  const runSql = spawnSync(process.execPath, [script, file, '--sql-out', out], { encoding: 'utf8' });
  eq('cli sql', [runSql.status, existsSync(out) && readFileSync(out, 'utf8') === sql], [0, true]);
  eq('cli usage', [spawnSync(process.execPath, [script, file], { encoding: 'utf8' }).status, spawnSync(process.execPath, [script, file, '--dry-run', '--sql-out', out], { encoding: 'utf8' }).status,
    spawnSync(process.execPath, [script, '--dry-run'], { encoding: 'utf8' }).status], [2, 2, 2]);
  eq('cli missing file', spawnSync(process.execPath, [script, join(tmp, 'none.csv'), '--dry-run'], { encoding: 'utf8' }).status, 1);
  const bad = join(tmp, 'bad.csv'), badOut = join(tmp, 'bad.sql');
  writeFileSync(bad, 'a,b,c\n1,2,3\n', 'utf8');
  eq('cli wrong header writes nothing', [spawnSync(process.execPath, [script, bad, '--sql-out', badOut], { encoding: 'utf8' }).status, existsSync(badOut)], [1, false]);
} finally { rmSync(tmp, { recursive: true, force: true }); }

console.log(`import_tracking_import: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
