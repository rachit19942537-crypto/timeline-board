// Hand-worked cases for erp/bids-data.js and tools/import-bids.mjs. Run: node erp/bids-data.test.mjs
// The sheet below is invented (same layout and the same traps as the real one). The masked copy of the real
// sheet is not kept in this repository (every file here is served by the web site); when it is on this computer
// the last block checks it too: node erp/bids-data.test.mjs <path to bidding-masked.csv>   (or BIDS_CSV=<path>)
import { existsSync, readFileSync } from 'node:fs';
import { tidy, norm, num, splitYear, yearLabel, deriveResult, parseCsv, rowsToBids, assignKeys, yearOptions, deptOptions, filterBids, fyOf, fyLabel, fyOptions, budgetType, typeOptions, brandNorm, summarise, millions, toCsv,
  RESULTS, RESULT_LABEL, jobResult, projectJob, projectJobs } from './bids-data.js';
import { readSheet, toSql, toReport, sourceRef, IMPORT_NOTE } from '../tools/import-bids.mjs';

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
// the SQL writes projects (migration 0017): a temporary table of the sheet, one update of untouched projects, one insert of new jobs
const body = sql.replace(/^--.*$/gm, '');
eq('import: SQL shape', [(sql.match(/^  \('sheet:/gm) || []).length, /^begin;$/m.test(sql), /^commit;$/m.test(sql),
  body.includes('create temporary table erp_import_jobs') && body.includes(') on commit drop;'),
  body.includes("where p.source_ref = v.source_ref and p.updated_by is null and p.status in ('planning', 'cancelled')"),
  body.includes('where not exists (select 1 from public.erp_projects p where p.source_ref = v.source_ref)'),
  /\b(delete|truncate|drop)\b/i.test(body.replace(') on commit drop;', ''))], [5, true, true, true, true, true, false]);
eq('import: writes projects only, never the old table', [(body.match(/insert into public\.(\w+)/g) || []), (body.match(/update public\.(\w+)/g) || []), /insert into public\.erp_bids|update public\.erp_bids/.test(body)],
  [['insert into public.erp_projects'], ['update public.erp_projects'], false]);
eq('import: a new job gets a number, a company, an outcome and the note about VAT', [body.includes('select public.erp_issue_project_code(),'),
  body.includes('coalesce(public.erp_bid_company(v.winner), public.erp_bid_company(v.runner_up), 1),'),
  body.includes("case when public.erp_bid_company(v.winner) is not null then 'won' when public.erp_bid_company(v.runner_up) is not null then 'lost' else 'not_joined' end,"),
  body.includes("case when public.erp_bid_company(v.winner) is not null then 'planning' else 'cancelled' end,"),
  body.includes(IMPORT_NOTE) && IMPORT_NOTE.includes('ยังไม่ทราบว่ารวมภาษีมูลค่าเพิ่มหรือไม่'), /\* *(1\.07|107)|\/ *(1\.07|107)/.test(body)], [true, true, true, true, true, false]);
eq('import: a later run corrects figures only, never company, outcome, status or name', (() => {
  const set = body.slice(body.indexOf('update public.erp_projects p set'), body.indexOf('from erp_import_jobs v'));
  return [/contract_value = v\.total/.test(set), /quantity = v\.quantity/.test(set), /\b(?<![.\w])(company_id|bid_result|status|name|code)\s*=/.test(set)];
})(), [true, true, false]);
eq('import: values', sql.includes(`'70 / งบกองทุน 69', 'งบกองทุน 69', 'DGR', 'งานเจาะบ่อ ก', '', 2, 1000000.5, 2000001, 'SWE', 'ACME', 1)`) && sql.includes(`'', '', 'DMR', '', '', null, null, 0, 'OTHER CO', '', 5)`), true);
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

// ---------- the screens: one fiscal year whatever the text, the kind of budget, the brand
const FY_ROWS = [
  { fiscal_year: 70, fiscal_year_label: '70 / งบกองทุน', budget_source: 'งบกองทุน', product: 'Dipper PT 30 m', total: 100, result: 'won' },
  { fiscal_year: 2570, fiscal_year_label: '2570', budget_source: '', product: 'SEBA KLL-Q', total: 50, result: 'won' },
  { fiscal_year_label: '70 / Bidding', product: 'geovita cam', total: 30, result: 'pending' },
  { fiscal_year_label: 'ปี 2569 / ใบสั่ง', product: '', total: 20, result: 'pending' },
  { fiscal_year_label: '69 / งบเอกชน', budget_source: 'งบเอกชน', product: 'Trimble R12', total: 10, result: 'won' },
  { fiscal_year_label: '', budget_source: 'เงินบริจาค', product: 'เครื่องวัดน้ำ รุ่น ก', total: 5, result: 'won' },
];
eq('fyOf: 70, 2570 and a label are one year', FY_ROWS.map(fyOf), [70, 70, 70, 69, 69, null]);
eq('fyLabel', [fyLabel(70), fyLabel(null), fyLabel('')], ['ปีงบ 70', 'ไม่ระบุปีงบ', 'ไม่ระบุปีงบ']);
eq('fyOptions: one entry per year, newest first, no year last', fyOptions(FY_ROWS), [{ value: 70, label: 'ปีงบ 70', count: 3 }, { value: 69, label: 'ปีงบ 69', count: 2 }, { value: 'none', label: 'ไม่ระบุปีงบ', count: 1 }]);
eq('budgetType', FY_ROWS.map(budgetType), ['งบกองทุน', 'ไม่ระบุ', 'Bidding', 'ใบสั่ง', 'งบเอกชน', 'เงินบริจาค']);
eq('budgetType: the old sheet text and the importer field name', [budgetType({ fiscal_year_label: '70 / งบกองทุน 69' }), budgetType({ budgetSource: 'e-bidding' }), budgetType({}), budgetType(null)], ['งบกองทุน', 'Bidding', 'ไม่ระบุ', 'ไม่ระบุ']);
eq('typeOptions: the order of the sheet, other texts, then not stated', typeOptions(FY_ROWS).map((o) => [o.value, o.count]), [['งบกองทุน', 1], ['Bidding', 1], ['ใบสั่ง', 1], ['งบเอกชน', 1], ['เงินบริจาค', 1], ['ไม่ระบุ', 1]]);
eq('filter by year and kind', [filterBids(FY_ROWS, { fy: 70 }).length, filterBids(FY_ROWS, { fy: '69' }).length, filterBids(FY_ROWS, { fy: 'none' }).length, filterBids(FY_ROWS, { type: 'งบกองทุน' }).length,
  filterBids(FY_ROWS, { fy: 70, type: 'Bidding' }).length, filterBids(FY_ROWS, { fy: 69, type: 'Bidding' }).length, filterBids(FY_ROWS, { type: 'ไม่ระบุ' }).length], [3, 2, 1, 1, 1, 0, 1]);
eq('brandNorm', ['Dipper PT', 'seba kll', 'P-Tec', 'Geovita', 'trimble r12', 'เครื่องวัดน้ำ รุ่น ก', '', null, 'ZX300', 'CG-6 Autograv'].map(brandNorm),
  ['SEBA', 'SEBA', 'SEBA', 'Geovista', 'Trimble', 'เครื่องวัดน้ำ', 'ไม่ระบุ', 'ไม่ระบุ', 'ZX Lidar', 'Scintrex CG-6']);
const ss = summarise(FY_ROWS);
eq('summary: by fiscal year', ss.byFy, [{ key: 70, count: 3, total: 180 }, { key: 69, count: 2, total: 30 }, { key: '', count: 1, total: 5 }]);
eq('summary: by brand, not stated last', ss.byBrand, [{ key: 'SEBA', count: 2, total: 150 }, { key: 'Geovista', count: 1, total: 30 }, { key: 'Trimble', count: 1, total: 10 }, { key: 'เครื่องวัดน้ำ', count: 1, total: 5 }, { key: 'ไม่ระบุ', count: 1, total: 20 }]);
eq('summary: no lost job recorded', [ss.noLost, ss.winRate, summarise(DB).noLost, summarise([]).noLost, summarise([{ result: 'pending' }]).noLost], [true, 1, false, false, false]);

// ---------- a project read as a bidding job (erp_projects with the fields of migration 0017)
eq('result words', [RESULTS.map((x) => x.label), RESULT_LABEL.pending], [['ได้รับงาน', 'ไม่ได้งาน', 'ไม่ได้เข้าร่วม'], 'รอผล']);
eq('jobResult: the recorded outcome wins', [jobResult({ bid_result: 'won', status: 'planning' }), jobResult({ bid_result: 'lost', status: 'cancelled' }), jobResult({ bid_result: 'not_joined', status: 'cancelled' })], ['won', 'lost', 'not_joined']);
eq('jobResult: nothing recorded', [jobResult({ status: 'active' }), jobResult({ status: 'done' }), jobResult({ status: 'planning' }), jobResult({ status: 'on_hold' }), jobResult({ status: 'planning' }, 'won'),
  jobResult({ status: 'planning' }, 'sent'), jobResult({ status: 'cancelled' }), jobResult({ status: 'cancelled' }, 'won'), jobResult({}), jobResult({ bid_result: 'maybe', status: 'active' })],
['won', 'won', 'pending', 'pending', 'won', 'pending', null, null, 'pending', 'won']);
const PROJECTS = [
  { id: 'p1', code: 'PJ-2026-0001', name: ' งานเจาะบ่อ  ก ', status: 'planning', company_id: 4, contract_value: '2000001.00', fiscal_year_label: '70 / งบกองทุน 69', budget_source: 'งบกองทุน 69', dept_code: 'dgr', product: 'บ่อ', quantity: '2.00', unit_price: '1000000.50', bid_result: 'won', winner: '', runner_up: 'acme', note: 'n' },
  { id: 'p2', code: 'PJ-2026-0002', name: 'งานที่ไม่ได้', status: 'cancelled', company_id: 1, contract_value: 500000, fiscal_year_label: '70', dept_code: 'RID', product: '', bid_result: 'lost', winner: 'Acme', runner_up: 'SEI' },
  { id: 'p3', code: 'PJ-2026-0003', name: 'งานที่ไม่ได้ร่วม', status: 'cancelled', company_id: 1, contract_value: 300.3, fiscal_year_label: '71', dept_code: 'RID', bid_result: 'not_joined', winner: 'ACME' },
  { id: 'p4', code: 'PJ-2026-0004', name: 'โครงการธรรมดา', status: 'active', company_id: 2, contract_value: 100000, fiscal_year_label: '', dept_code: '', bid_result: null },
  { id: 'p5', code: 'PJ-2026-0005', name: 'โครงการที่ยังไม่รู้ผล', status: 'planning', company_id: 3, contract_value: null, bid_result: null },
  { id: 'p6', code: 'PJ-2026-0006', name: 'โครงการที่ยกเลิกเอง', status: 'cancelled', company_id: 1, contract_value: 999, bid_result: null },
];
const CODE = { 1: 'SEI', 2: 'BDS', 3: 'SH', 4: 'SWE' };
const jobs = projectJobs(PROJECTS, { companyCode: (p) => CODE[p.company_id] });
eq('projectJob: the row of a won job', projectJob(PROJECTS[0], { companyCode: 'swe' }), { id: 'p1', code: 'PJ-2026-0001', status: 'planning', company_id: 4, company: 'SWE',
  fiscal_year_label: '70 / งบกองทุน 69', budget_source: 'งบกองทุน 69', fy: 70, budget_type: 'งบกองทุน', brand: 'บ่อ', stage: 'in_progress', dept_code: 'DGR', dept_name: '', job_title: 'งานเจาะบ่อ ก', product: 'บ่อ', quantity: 2, unit_price: 1000000.5, total: 2000001,
  winner: 'SWE', runner_up: 'ACME', result: 'won', bid_date: null, note: 'n' });
eq('projectJobs: a job cancelled by hand is left out; winner is our code when the job is ours', jobs.map((j) => [j.code.slice(-1), j.result, j.winner, j.total]),
  [['1', 'won', 'SWE', 2000001], ['2', 'lost', 'ACME', 500000], ['3', 'not_joined', 'ACME', 300.3], ['4', 'won', 'BDS', 100000], ['5', 'pending', '', 0]]);
const ps = summarise(jobs);
eq('projects: summary with a pending job', [ps.count, ps.total, ps.results, ps.joined, ps.winRate, ps.byWinner.map((g) => [g.key, g.count])],
  [5, 2600301.3, { won: { count: 2, total: 2100001 }, lost: { count: 1, total: 500000 }, not_joined: { count: 1, total: 300.3 }, pending: { count: 1, total: 0 } }, 3, 2 / 3,
    [['SWE', 1], ['ACME', 2], ['BDS', 1], ['ไม่ระบุผู้ชนะ', 1]]]);
eq('projects: filters', [filterBids(jobs, { company: 'swe' }).length, filterBids(jobs, { company: 'SEI' }).length, filterBids(jobs, { search: 'pj-2026-0004' }).length, filterBids(jobs, { dept: '' }).length,
  filterBids(jobs, { year: '70' }).length, yearOptions(jobs).map((y) => y.value), deptOptions(jobs).map((d) => d.value)], [1, 2, 1, 2, 1, ['71', '70', '70 / งบกองทุน 69', ''], ['', 'DGR', 'RID']]);
eq('projects: CSV has the project number and reads back', (() => {
  const text = toCsv(jobs.slice(0, 2));
  return [text.split('\r\n')[0].split(',').pop(), text.split('\r\n')[1].split(',').pop(), text.includes(',ไม่ได้งาน,'), rowsToBids(parseCsv(text)).bids.map((b) => [b.dept, b.job, b.total, b.winner])];
})(), ['เลขที่โครงการ', 'PJ-2026-0001', true, [['DGR', 'งานเจาะบ่อ ก', 2000001, 'SWE'], ['RID', 'งานที่ไม่ได้', 500000, 'ACME']]]);

// ---------- CSV out, and back in
const csv = toCsv([{ fiscal_year_label: '70 / งบกองทุน 69', dept_code: 'DGR', job_title: 'งาน "พิเศษ", ชุด 1', quantity: 2, product: 'กล้อง', unit_price: 1500.5, total: 3001, winner: 'SWE', runner_up: '', result: 'won', note: null }]);
eq('csv out', csv, '\uFEFFปีงบประมาณ,กรม,งาน,จำนวน,สินค้า,ราคาต่อหน่วย,ราคารวม,บริษัทชนะ,คู่เทียบ,ผลของเรา,หมายเหตุ\r\n70 / งบกองทุน 69,DGR,"งาน ""พิเศษ"", ชุด 1",2,กล้อง,1500.5,3001,SWE,,ได้รับงาน,\r\n');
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
