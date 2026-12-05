// Hand-worked cases for erp/bids-data.js and tools/import-bids.mjs. Run: node erp/bids-data.test.mjs
// The sheet below is invented (same layout and the same traps as the real one). The masked copy of the real
// sheet is not kept in this repository (every file here is served by the web site); when it is on this computer
// the last block checks it too: node erp/bids-data.test.mjs <path to bidding-masked.csv>   (or BIDS_CSV=<path>)
import { existsSync, readFileSync } from 'node:fs';
import { tidy, norm, num, splitYear, yearLabel, deriveResult, parseCsv, rowsToBids, assignKeys, yearOptions, deptOptions, filterBids, summarise, millions, toCsv } from './bids-data.js';
import { readSheet, toSql, toReport, sourceRef } from '../tools/import-bids.mjs';

let pass = 0, fail = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); } };

// ---------- text and numbers
eq('tidy and norm', [tidy('  งาน   ทดสอบ \t1 '), norm(' Rid '), norm('dgr'), norm(null)], ['งาน ทดสอบ 1', 'RID', 'DGR', '']);
eq('num', [num('27,714,982.94'), num(' 83 '), num('฿1,200'), num(''), num('-'), num('n/a'), num(12.5), num('0')], [27714982.94, 83, 1200, null, null, null, 12.5, 0]);
eq('splitYear', [splitYear('70'), splitYear('70 / งบกองทุน 69 '), splitYear('งบกองทุน 69'), splitYear('  '), splitYear('71-งบกลาง')],
  [{ label: '70', year: 70, source: '' }, { label: '70 / งบกองทุน 69', year: 70, source: 'งบกองทุน 69' }, { label: 'งบกองทุน 69', year: 69, source: 'งบกองทุน 69' },
    { label: '', year: null, source: '' }, { label: '71-งบกลาง', year: 71, source: 'งบกลาง' }]);
eq('yearLabel', [yearLabel('70'), yearLabel('70 / งบกองทุน 69'), yearLabel(''), yearLabel(null)], ['ปีงบ 70', '70 / งบกองทุน 69', 'ไม่ระบุปีงบ', 'ไม่ระบุปีงบ']);
eq('millions', [millions(27714982.94), millions(0), millions(1500000, 1)], ['27.71', '0.00', '1.5']);

// ---------- result for us
const OURS = ['SEI', 'BDS', 'SH', 'SWE', 'บริษัท ตัวอย่าง จำกัด'];
eq('deriveResult', [deriveResult('swe', '', OURS), deriveResult(' Bds ', 'SEI', OURS), deriveResult('ACME', 'sh', OURS), deriveResult('ACME', 'OTHER', OURS),
  deriveResult('', '', OURS), deriveResult('บริษัท  ตัวอย่าง จำกัด', '', OURS), deriveResult('QTN', '', OURS)],
  ['won', 'won', 'lost', 'not_joined', 'not_joined', 'won', 'not_joined']);

// ---------- CSV reader
eq('csv: quotes, commas, doubled quotes, line break in a field, CRLF, BOM',
  parseCsv('﻿a,"b,1","say ""hi"""\r\n"two\nlines",,x\n'), [['a', 'b,1', 'say "hi"'], ['two\nlines', '', 'x']]);
eq('csv: last line without a line break; empty text', [parseCsv('a,b\n1,2'), parseCsv('')], [[['a', 'b'], ['1', '2']], []]);

// ---------- the sheet
const SHEET = '﻿ปีงบประมาณ,กรม,งาน,จำนวน,สินค้า,ราคาต่อหน่วย,ราคารวม,บริษัทชนะ,คู่เทียบ\r\n'
  + '70 / งบกองทุน 69 ,DGR ,งานเจาะบ่อ ก,2,,"1,000,000.50","2,000,001.00",swe,ACME\r\n'
  + '70,Rid,งานสำรวจ ข,83,เครื่องวัด,"120,098.26","10,808,843.35",ACME,BDS\r\n'
  + '70,RID,งานสำรวจ ข,1,เครื่องวัด,"500.00","500.00",ACME,\r\n'
  + ',,,,,,,,\r\n'
  + '71,มหาลัย,งานจัดซื้อ ค,1,กล้อง,"184,766.55","184,766.55",,\r\n'
  + ',DMR,,,,,,OTHER CO,\r\n'
  + ',,,5,ของ,10,50,ACME,\r\n';
const parsed = rowsToBids(parseCsv(SHEET));
eq('sheet: rows kept and skipped', [parsed.bids.length, parsed.skipped], [5, [{ line: 1, why: 'header' }, { line: 5, why: 'empty' }, { line: 8, why: 'no department and no job' }]]);
eq('sheet: first row', parsed.bids[0], { line: 2, yearLabel: '70 / งบกองทุน 69', year: 70, budgetSource: 'งบกองทุน 69', dept: 'DGR', job: 'งานเจาะบ่อ ก', product: '',
  quantity: 2, unitPrice: 1000000.5, total: 2000001, winner: 'SWE', runnerUp: 'ACME' });
eq('sheet: the total is kept as written, "Rid" = "RID"', [parsed.bids[1].dept, parsed.bids[1].total, parsed.bids[1].quantity * parsed.bids[1].unitPrice === parsed.bids[1].total], ['RID', 10808843.35, false]);
eq('sheet: a row with a department only is kept', [parsed.bids[4].dept, parsed.bids[4].job, parsed.bids[4].total, parsed.bids[4].yearLabel, parsed.bids[4].year], ['DMR', '', 0, '', null]);
eq('sheet: without a header the old fixed order is used', rowsToBids([['70', 'dgr', 'งาน', '1', 'x', '5', '5', 'a', 'b'], ['70', 'dgr', 'งานจริง', '1', 'x', '5', '5', 'a', 'b']]).bids.map((b) => [b.dept, b.job, b.winner, b.runnerUp]), [['DGR', 'งานจริง', 'A', 'B']]);
eq('sheet: a header in another order is followed', rowsToBids([['งาน', 'กรม', 'ราคารวม'], ['งานหนึ่ง', 'dgr', '1,500']]).bids.map((b) => [b.dept, b.job, b.total, b.yearLabel]), [['DGR', 'งานหนึ่ง', 1500, '']]);

// ---------- stable keys
const repeated = assignKeys(parsed.bids);
eq('keys', [parsed.bids.map((b) => b.key), repeated], [['70 / งบกองทุน 69|DGR|งานเจาะบ่อ ก|', '70|RID|งานสำรวจ ข|เครื่องวัด', '70|RID|งานสำรวจ ข|เครื่องวัด#2', '71|มหาลัย|งานจัดซื้อ ค|กล้อง', '|DMR||'], ['70|RID|งานสำรวจ ข|เครื่องวัด']]);
eq('sourceRef is stable and short', [sourceRef('70|RID|งานสำรวจ ข|เครื่องวัด'), sourceRef('70|RID|งานสำรวจ ข|เครื่องวัด') === sourceRef('70|RID|งานสำรวจ ข|เครื่องวัด#2')], ['sheet:' + sourceRef('70|RID|งานสำรวจ ข|เครื่องวัด').slice(6), false]);
eq('sourceRef format', /^sheet:[0-9a-f]{20}$/.test(sourceRef('x')), true);

// ---------- importer
const sheet = readSheet(SHEET);
const sql = toSql(sheet, { source: 'test.csv' });
eq('import: counts and total', [sheet.rowCount, sheet.bids.length, sheet.summary.total], [8, 5, 12994110.9]);
eq('import: a price change keeps the key, another job does not', (() => {
  const a = readSheet(SHEET).bids, b = readSheet(SHEET.replace('"184,766.55","184,766.55",,', '"190,000.00","190,000.00",SEI,')).bids, c = readSheet(SHEET.replace('งานจัดซื้อ ค', 'งานจัดซื้อ ง')).bids;
  return [a[3].sourceRef === b[3].sourceRef, b[3].total, a[3].sourceRef === c[3].sourceRef, a[0].sourceRef === c[0].sourceRef];
})(), [true, 190000, false, true]);
eq('import: the same file gives the same SQL', toSql(readSheet(SHEET), { source: 'test.csv' }) === sql, true);
eq('import: SQL shape', [(sql.match(/^  \('sheet:/gm) || []).length, /^begin;$/m.test(sql), /^commit;$/m.test(sql), sql.includes('on conflict (source_ref) do update set'),
  sql.includes('where public.erp_bids.updated_by is null and public.erp_bids.deleted_at is null'), /\b(delete|truncate|drop)\b/i.test(sql.replace(/^--.*$/gm, ''))], [5, true, true, true, true, false]);
eq('import: values', sql.includes(`'70 / งบกองทุน 69', 'งบกองทุน 69', 'DGR', 'งานเจาะบ่อ ก', '', 2, 1000000.5, 2000001, 'SWE', 'ACME')`) && sql.includes(`'', '', 'DMR', '', '', null, null, 0, 'OTHER CO', '')`), true);
eq('import: a quote in the text is doubled', toSql(readSheet("ปีงบประมาณ,กรม,งาน\n70,DGR,งาน 'พิเศษ'\n")).includes("'งาน ''พิเศษ'''"), true);
eq('import: an empty sheet writes no statement', /insert/i.test(toSql(readSheet('ปีงบประมาณ,กรม,งาน\n'))), false);
eq('import: warnings', sheet.warnings, ['ไม่มีปีงบประมาณ: 1 แถว (บรรทัด 7)', 'ไม่มีชื่องาน: 1 แถว (บรรทัด 7)', 'ไม่มีบริษัทชนะ: 1 แถว (บรรทัด 6)', 'ราคารวมเป็น 0 หรือว่าง: 1 แถว (บรรทัด 7)',
  'ราคารวมไม่เท่ากับ จำนวน × ราคาต่อหน่วย (นำเข้าตามราคารวมที่บันทึกไว้): 1 แถว (บรรทัด 3)', 'แถวซ้ำ (ปีงบ กรม งาน สินค้า เหมือนกัน) นำเข้าแยกเป็นรายการที่ 2, 3 ตามลำดับในชีต: 1 แถว (บรรทัด 4)']);
const report = toReport(sheet, { source: 'test.csv' });
eq('report', [report.includes('**นำเข้า 5 รายการ · มูลค่ารวม 12,994,110.90 บาท**'), report.includes('| RID | 2 | 10,809,343.35 |'), report.includes('| ปีงบ 70 | 2 | 10,809,343.35 |'),
  report.includes('| 70 / งบกองทุน 69 | 1 | 2,000,001.00 |'), report.includes('| ไม่ระบุปีงบ | 1 | 0.00 |'), report.includes('| ACME | 2 | 10,809,343.35 |'), report.includes('| ไม่ระบุผู้ชนะ | 1 | 184,766.55 |'),
  report.includes('หัวตาราง 1 · บรรทัดว่าง 1 · ข้าม 1 (บรรทัด 8')], [true, true, true, true, true, true, true, true]);

// ---------- analysis (rows as the screens read them from the database)
const DB = [
  { fiscal_year_label: '70', dept_code: 'DGR', job_title: 'งาน ก', product: 'กล้อง', total: 3000000, winner: 'SWE', runner_up: 'ACME', result: 'won' },
  { fiscal_year_label: '70', dept_code: 'DGR', job_title: 'งาน ข', product: 'กล้อง', total: 1000000, winner: 'ACME', runner_up: 'BDS', result: 'lost' },
  { fiscal_year_label: '70 / งบกองทุน 69', dept_code: 'RID', job_title: 'งาน ค', product: 'โดรน', total: 6000000, winner: 'ACME', runner_up: '', result: 'not_joined' },
  { fiscal_year_label: '71', dept_code: 'RID', job_title: 'งาน ง', product: '', total: 500000, winner: 'BDS', runner_up: '', result: 'won' },
  { fiscal_year_label: '', dept_code: '', job_title: 'งาน จ', product: 'โดรน', total: 250000.25, winner: '', runner_up: '', result: 'not_joined' },
];
eq('year options: newest first, whole text, no year last', yearOptions(DB), [{ value: '71', label: 'ปีงบ 71', count: 1 }, { value: '70', label: 'ปีงบ 70', count: 2 },
  { value: '70 / งบกองทุน 69', label: '70 / งบกองทุน 69', count: 1 }, { value: '', label: 'ไม่ระบุปีงบ', count: 1 }]);
eq('dept options', deptOptions(DB), [{ value: '', label: 'ไม่ระบุกรม', count: 1 }, { value: 'DGR', label: 'DGR', count: 2 }, { value: 'RID', label: 'RID', count: 2 }]);
eq('filter', [filterBids(DB, { year: '70' }).length, filterBids(DB, { year: '70 / งบกองทุน 69' }).length, filterBids(DB, { year: '' }).length, filterBids(DB, { dept: 'rid' }).length,
  filterBids(DB, { year: '70', dept: 'RID' }).length, filterBids(DB, { search: 'โดรน' }).length, filterBids(DB, { search: 'acme' }).length, filterBids(DB, {}).length], [2, 1, 1, 2, 0, 2, 3, 5]);
const s = summarise(DB);
eq('summary: totals', [s.count, s.total, s.joined, s.winRate, Math.round(s.valueRate * 1000) / 1000], [5, 10750000.25, 3, 2 / 3, 0.778]);
eq('summary: results', s.results, { won: { count: 2, total: 3500000 }, lost: { count: 1, total: 1000000 }, not_joined: { count: 2, total: 6250000.25 } });
eq('summary: by department, largest first', s.byDept, [{ key: 'RID', count: 2, total: 6500000 }, { key: 'DGR', count: 2, total: 4000000 }, { key: 'ไม่ระบุกรม', count: 1, total: 250000.25 }]);
eq('summary: by winner', s.byWinner, [{ key: 'ACME', count: 2, total: 7000000 }, { key: 'SWE', count: 1, total: 3000000 }, { key: 'BDS', count: 1, total: 500000 }, { key: 'ไม่ระบุผู้ชนะ', count: 1, total: 250000.25 }]);
eq('summary: by product, rows without a product left out', s.byProduct, [{ key: 'โดรน', count: 2, total: 6250000.25 }, { key: 'กล้อง', count: 2, total: 4000000 }]);
eq('summary: by year, newest first', s.byYear.map((g) => [g.key, g.count]), [['71', 1], ['70', 2], ['70 / งบกองทุน 69', 1], ['', 1]]);
eq('summary: nothing joined', [summarise([]).winRate, summarise([]).valueRate, summarise([{ total: 5, result: 'not_joined' }]).winRate, summarise([{ total: '7.5' }]).results.not_joined], [null, null, null, { count: 1, total: 7.5 }]);

// ---------- CSV out, and back in
const csv = toCsv([{ fiscal_year_label: '70 / งบกองทุน 69', dept_code: 'DGR', job_title: 'งาน "พิเศษ", ชุด 1', quantity: 2, product: 'กล้อง', unit_price: 1500.5, total: 3001, winner: 'SWE', runner_up: '', result: 'won', note: null }]);
eq('csv out', csv, '\uFEFFปีงบประมาณ,กรม,งาน,จำนวน,สินค้า,ราคาต่อหน่วย,ราคารวม,บริษัทชนะ,คู่เทียบ,ผลของเรา,หมายเหตุ\r\n70 / งบกองทุน 69,DGR,"งาน ""พิเศษ"", ชุด 1",2,กล้อง,1500.5,3001,SWE,,เราชนะ,\r\n');
eq('csv out reads back', rowsToBids(parseCsv(csv)).bids.map((b) => [b.yearLabel, b.dept, b.job, b.quantity, b.unitPrice, b.total, b.winner]), [['70 / งบกองทุน 69', 'DGR', 'งาน "พิเศษ", ชุด 1', 2, 1500.5, 3001, 'SWE']]);

// ---------- the masked copy of the real sheet, when it is on this computer
const maskedPath = process.argv[2] || process.env.BIDS_CSV || new URL('../../../ref/legacy-dashboards/bidding-masked.csv', import.meta.url);
if (existsSync(maskedPath)) {
  const masked = readSheet(readFileSync(maskedPath, 'utf8'));
  eq('masked: rows, skipped, total', [masked.rowCount, masked.bids.length, masked.skipped.map((x) => x.why), masked.summary.total], [25, 23, ['header', 'empty'], 132583502.79]);
  eq('masked: years', masked.summary.byYear.map((g) => [g.key, g.count, g.total]), [['71', 7, 29988178.93], ['70', 11, 40744720.26], ['70 / งบกองทุน 69', 5, 61850603.6]]);
  eq('masked: departments ("DGR " and "Rid" are folded)', masked.summary.byDept.map((g) => [g.key, g.count]), [['DGR', 11], ['HYDRO', 4], ['DEDE', 3], ['RID', 2], ['DMR', 2], ['มหาลัย', 1]]);
  eq('masked: winners', masked.summary.byWinner.map((g) => [g.key, g.count]), [['บริษัททดสอบ 1', 15], ['บริษัททดสอบ 2', 2], ['บริษัททดสอบ 3', 2], ['บริษัททดสอบ 4', 4]]);
  eq('masked: keys are unique', [new Set(masked.bids.map((b) => b.sourceRef)).size, masked.repeated], [23, []]);
  eq('masked: the SQL has every row once', (toSql(masked).match(/^  \('sheet:/gm) || []).length, 23);
  console.log('masked sheet: checked');
} else console.log('masked sheet: not on this computer, skipped');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
