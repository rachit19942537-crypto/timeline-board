#!/usr/bin/env node
// Overseas order tracking sheet (one tab saved as CSV) → public.erp_import_jobs (migration 0041), the list of the
// page "ติดตามสั่งของต่างประเทศ".
//
//   node supabase/import/import_tracking_import.mjs <file.csv> --dry-run
//   node supabase/import/import_tracking_import.mjs <file.csv> --sql-out <file.sql>
//
// <file.csv> is the tab exported as CSV, unchanged: one header row (the 23 columns of HEADER below, in that order),
// then one row per job.
//
// It never connects to a database and never fetches the sheet. --dry-run prints counts only (no names, no text).
// --sql-out writes one SQL file, the only place row values are written: run it yourself (SQL editor or psql) and
// never commit it — every file of this repository is served by the web site.
//
// Reading a row (every row with any text goes in; nothing is dropped or merged):
//   step        "<1-11> <name>" → that step · "ยังไม่ยืนยัน" → not confirmed (no step is guessed) ·
//               "ยกเลิก (<reason>)" → cancelled with the reason · anything else → not confirmed, and the note keeps
//               the text ("ขั้นตอนตามชีต: …").
//   dates       YYYY-MM-DD as written · a spreadsheet serial (5 digits, days since 1899-12-30) is converted ·
//               any other text → no date, and the note keeps the text ("<column> ตามชีต: …").
//   amounts     none. Nothing is read out of a note into a number: the cost of a job is its linked purchase orders.
//
// What the SQL does (one transaction as service_role, safe to run again):
//   1. add      a job not in the ERP yet, found by source_ref = "import-tracking:<sha1 of ref|maker|product>".
//   2. update   a job already there, only while nobody changed it in the ERP (updated_by is null) and only when
//               the sheet differs. updated_by is set by the database the moment a person edits the job, moves its
//               step, or links / unlinks a purchase order; from then on the job is left alone and counted.
//   3. link     "PO <doc no>" in a note links the job to that purchase order only when exactly one live order
//               (not in the trash, not cancelled) has that number and the order is not linked to a job yet.
//               A number not found or found more than once links nothing. Jobs changed by a person are skipped.
//   4. report   the last statement returns counts only.
// A job that is no longer in the sheet stays as it is.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STEPS, UNCONFIRMED, CANCELLED, poMentions } from '../../erp/import-tracking.js';
import { parseCSV, norm } from './budget_jobs_import.mjs';

export const HEADER = ['เลข Quo/Invoice', 'ผู้ผลิต', 'สินค้า', 'เลข Job', 'ขั้นตอนปัจจุบัน',
  ...STEPS.map((s) => `วันที่ผ่านขั้น ${s.no}`),
  'ถัดไปต้องทำ', 'ผู้รับผิดชอบ', 'วันนัดถัดไป', 'กำหนดส่งตามสัญญา', 'Tracking/AWB', 'หมายเหตุ', 'อัปเดตล่าสุด'];
export const NO_PRODUCT = '(ไม่ระบุสินค้า)';
const COL = { ref: 0, maker: 1, product: 2, job: 3, step: 4, firstDate: 5, next: 16, owner: 17, nextDate: 18, due: 19, tracking: 20, note: 21, updated: 22 };

/** Cell of "ขั้นตอนปัจจุบัน" → { state, step, reason, unknown } (unknown = the text when it is none of the known forms). */
export function parseStep(cell) {
  const text = norm(cell);
  const numbered = text.match(/^(\d{1,2})(?:\D|$)/);
  if (numbered && Number(numbered[1]) >= 1 && Number(numbered[1]) <= STEPS.length) return { state: 'active', step: Number(numbered[1]), reason: '', unknown: '' };
  if (text === UNCONFIRMED) return { state: 'unconfirmed', step: null, reason: '', unknown: '' };
  if (text.startsWith(CANCELLED)) {
    const rest = norm(text.slice(CANCELLED.length));
    const inner = rest.match(/^\((.*)\)$/);
    return { state: 'cancelled', step: null, reason: norm(inner ? inner[1] : rest), unknown: '' };
  }
  return { state: 'unconfirmed', step: null, reason: '', unknown: text };
}

const pad = (n) => String(n).padStart(2, '0');
/** A date cell → { date: 'YYYY-MM-DD' | null, kind: 'empty' | 'iso' | 'serial' | 'bad', text }. */
export function parseDate(cell) {
  const text = norm(cell);
  if (!text) return { date: null, kind: 'empty', text };
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const d = new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
    const real = d.getUTCFullYear() === +iso[1] && d.getUTCMonth() === +iso[2] - 1 && d.getUTCDate() === +iso[3] && +iso[1] >= 1990 && +iso[1] <= 2100;
    return real ? { date: text, kind: 'iso', text } : { date: null, kind: 'bad', text };
  }
  if (/^\d{5}$/.test(text)) { // spreadsheet serial: whole days since 1899-12-30
    const d = new Date(Date.UTC(1899, 11, 30) + Number(text) * 86400000);
    const year = d.getUTCFullYear();
    if (year >= 1990 && year <= 2100) return { date: `${year}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, kind: 'serial', text };
  }
  return { date: null, kind: 'bad', text };
}

/** Key of a job: the three cells that name it. Two rows of the sheet never share them. */
export function sourceRef(ref, maker, product) {
  return 'import-tracking:' + createHash('sha1').update([ref, maker, product].map(norm).join('|'), 'utf8').digest('hex');
}

/** CSV text → { header: [wrong column numbers], listed, jobs, count }. */
export function readSheet(text) {
  const grid = parseCSV(String(text ?? '').replace(/^﻿/, ''));
  const head = (grid[0] || []).map(norm);
  const header = HEADER.map((name, i) => (head[i] === name ? 0 : i + 1)).filter(Boolean);
  const count = { unknownStep: 0, noProduct: 0, serialDates: 0, badDates: 0, repeatedKeys: 0, mentions: 0 };
  const jobs = [], seen = new Map();
  if (header.length) return { header, listed: 0, jobs, count };
  for (const cells of grid.slice(1)) {
    const cell = (i) => norm(cells[i]);
    if (!cells.some((c) => norm(c))) continue;
    const extra = []; // what the sheet says that no column can hold: kept at the end of the note
    const step = parseStep(cells[COL.step]);
    if (step.unknown || !cell(COL.step)) { count.unknownStep++; extra.push('ขั้นตอนตามชีต: ' + (step.unknown || '(ว่าง)')); }
    const date = (i) => {
      const d = parseDate(cells[i]);
      if (d.kind === 'serial') count.serialDates++;
      if (d.kind === 'bad') { count.badDates++; extra.push(`${HEADER[i]} ตามชีต: ${d.text}`); }
      return d.date;
    };
    const stepDates = STEPS.map((s, i) => date(COL.firstDate + i));
    const next_date = date(COL.nextDate), contract_due = date(COL.due), sheet_updated = date(COL.updated);
    let product = cell(COL.product);
    if (!product) { count.noProduct++; product = NO_PRODUCT; }
    const note = [String(cells[COL.note] ?? '').trim(), ...extra].filter(Boolean).join(' | ');
    let source_ref = sourceRef(cells[COL.ref], cells[COL.maker], cells[COL.product]);
    const times = (seen.get(source_ref) || 0) + 1;
    seen.set(source_ref, times);
    if (times > 1) { count.repeatedKeys++; source_ref += ':' + times; }
    const mentions = poMentions(cells[COL.note]);
    count.mentions += mentions.length;
    jobs.push({ seq: jobs.length + 1, source_ref, ref_no: cell(COL.ref), maker: cell(COL.maker), product, job_no: cell(COL.job),
      state: step.state, step: step.step, cancel_reason: step.reason, stepDates, next_action: String(cells[COL.next] ?? '').trim(),
      owner_name: cell(COL.owner), next_date, contract_due, tracking: cell(COL.tracking), note, sheet_updated, mentions });
  }
  return { header, listed: jobs.length, jobs, count };
}

/* ============================================================ dry run: counts only */

export function dryRun(sheet) {
  const { jobs, count, header, listed } = sheet;
  if (header.length) return `header: column(s) ${header.join(', ')} are not the expected ones (${HEADER.length} columns, see HEADER in the script)\nlisted: 0\nplanned: 0\n`;
  const at = (key) => jobs.filter((j) => (j.state === 'active' ? String(j.step) : j.state) === key).length;
  return [
    `listed: ${listed}`,
    `planned: ${jobs.length}`,
    `invalid: ${count.unknownStep + count.noProduct}`,
    `serial dates converted: ${count.serialDates}`,
    `bad dates (kept as text in the note, no date stored): ${count.badDates}`,
    `cancelled: ${at('cancelled')}`,
    `unconfirmed: ${at('unconfirmed')}`,
    'per step:', ...STEPS.map((s) => `    ${s.no}: ${at(String(s.no))}`),
    'filled:',
    `    quotation / invoice number: ${jobs.filter((j) => j.ref_no).length}`,
    `    maker: ${jobs.filter((j) => j.maker).length}`,
    `    job number: ${jobs.filter((j) => j.job_no).length}`,
    `    next appointment: ${jobs.filter((j) => j.next_date).length}`,
    `    contract due date: ${jobs.filter((j) => j.contract_due).length}`,
    `    tracking: ${jobs.filter((j) => j.tracking).length}`,
    `    last update: ${jobs.filter((j) => j.sheet_updated).length}`,
    'to look at (a row is still imported):',
    `    step not one of the known forms (imported as not confirmed): ${count.unknownStep}`,
    `    no product (imported as "${NO_PRODUCT}"): ${count.noProduct}`,
    `    same number, maker and product more than once (each is its own job): ${count.repeatedKeys}`,
    `purchase-order numbers written in notes (linked by the SQL only on an exact single match): ${count.mentions}`,
  ].join('\n') + '\n';
}

/* ============================================================ SQL */

const sqlText = (value) => (value == null ? 'null' : "'" + String(value).replace(/\u0000/g, '').replace(/'/g, "''") + "'");
const STEP_DATES = STEPS.map((s) => `step${s.no}_date`);
const SHEET_COLUMNS = ['ref_no', 'maker', 'product', 'job_no', 'state', 'step', 'cancel_reason', ...STEP_DATES,
  'next_action', 'owner_name', 'next_date', 'contract_due', 'tracking', 'note', 'sheet_updated'];

/** The SQL file. One transaction; safe to run again. */
export function toSql(sheet) {
  const { jobs, header } = sheet;
  if (header.length) throw new Error('header: column(s) ' + header.join(', ') + ' are not the expected ones');
  if (!jobs.length) throw new Error('no jobs found');
  const values = jobs.map((j) => '  (' + [j.seq, sqlText(j.source_ref), sqlText(j.ref_no), sqlText(j.maker), sqlText(j.product), sqlText(j.job_no),
    sqlText(j.state), j.step ?? 'null', sqlText(j.cancel_reason), ...j.stepDates.map(sqlText), sqlText(j.next_action), sqlText(j.owner_name),
    sqlText(j.next_date), sqlText(j.contract_due), sqlText(j.tracking), sqlText(j.note), sqlText(j.sheet_updated)].join(', ') + ')');
  const mentions = jobs.flatMap((j) => j.mentions.map((no) => `  (${sqlText(j.source_ref)}, ${sqlText(no)})`));
  const pv = (prefix) => SHEET_COLUMNS.map((c) => `${prefix}.${c}`).join(', ');
  return `-- Jobs of the overseas order tracking sheet for public.erp_import_jobs. Generated by supabase/import/import_tracking_import.mjs.
-- ${jobs.length} jobs. Needs migration 0041. One transaction, safe to run again; it works as service_role.
-- A job a person changed in the ERP (updated_by set) is left alone. The last statement returns counts only.
begin;
drop table if exists pg_temp.erp_it_report;
create temporary table erp_it_report (ord integer, what text, n integer, detail text);
grant select, insert on erp_it_report to service_role;
set local role service_role;
lock table public.erp_import_jobs in share row exclusive mode;

create temporary table erp_it (
  seq integer primary key, source_ref text not null unique, ref_no text not null, maker text not null, product text not null, job_no text not null,
  state text not null, step smallint, cancel_reason text not null,
  ${STEP_DATES.map((c) => c + ' date').join(', ')},
  next_action text not null, owner_name text not null, next_date date, contract_due date, tracking text not null, note text not null, sheet_updated date
) on commit drop;
insert into erp_it (seq, source_ref, ${SHEET_COLUMNS.join(', ')}) values
${values.join(',\n')};

-- ------------------------------------------------------------------ 1. jobs
insert into erp_it_report select 3, 'changed in the ERP by a person: left alone', count(*), null
  from public.erp_import_jobs j join erp_it v on v.source_ref = j.source_ref where j.updated_by is not null;

with changed as (
  update public.erp_import_jobs j set (${SHEET_COLUMNS.join(', ')}) = (${pv('v')})
  from erp_it v
  where j.source_ref = v.source_ref and j.updated_by is null and j.deleted_at is null
    and (${pv('j')}) is distinct from (${pv('v')})
  returning 1)
insert into erp_it_report select 2, 'jobs updated from the sheet', count(*), null from changed;

with made as (
  insert into public.erp_import_jobs (source_ref, ${SHEET_COLUMNS.join(', ')})
  select v.source_ref, ${pv('v')} from (select * from erp_it order by seq) v
  where not exists (select 1 from public.erp_import_jobs j where j.source_ref = v.source_ref)
  returning 1)
insert into erp_it_report select 1, 'jobs added', count(*), null from made;

-- ------------------------------------------------------------------ 2. purchase orders named in a note ("PO <doc no>")
create temporary table erp_it_po (source_ref text not null, doc_no text not null) on commit drop;
${mentions.length ? `insert into erp_it_po (source_ref, doc_no) values\n${mentions.join(',\n')};` : '-- (no note names a purchase order)'}
-- hits = live orders with exactly that number; a job changed by a person is not looked at
create temporary table erp_it_match on commit drop as
  select j.id as job_id, min(v.seq) as seq, m.doc_no, count(o.id) as hits, (array_agg(o.id))[1] as po_id
  from erp_it_po m
  join erp_it v on v.source_ref = m.source_ref
  join public.erp_import_jobs j on j.source_ref = m.source_ref and j.updated_by is null and j.deleted_at is null
  left join public.erp_purchase_orders o on o.deleted_at is null and o.status <> 'cancelled' and upper(btrim(o.doc_no)) = upper(m.doc_no)
  group by j.id, m.doc_no;
with made as (
  insert into public.erp_import_job_pos (job_id, po_id)
  select distinct on (m.po_id) m.job_id, m.po_id from erp_it_match m
  where m.hits = 1 and not exists (select 1 from public.erp_import_job_pos l where l.po_id = m.po_id)
  order by m.po_id, m.seq
  returning 1)
insert into erp_it_report select 4, 'purchase orders linked now (number in the note = exactly one live order)', count(*), null from made;
insert into erp_it_report select 5, 'purchase orders linked to their job (now or before)', count(*), null
  from erp_it_match m where m.hits = 1 and exists (select 1 from public.erp_import_job_pos l where l.po_id = m.po_id and l.job_id = m.job_id);
insert into erp_it_report select 6, 'PO number in a note, no such purchase order: not linked', count(*), null from erp_it_match where hits = 0;
insert into erp_it_report select 7, 'PO number in a note, more than one purchase order has it: not linked', count(*), null from erp_it_match where hits > 1;
insert into erp_it_report select 8, 'PO number in a note, order already belongs to another job: not linked', count(*), null
  from erp_it_match m where m.hits = 1 and exists (select 1 from public.erp_import_job_pos l where l.po_id = m.po_id and l.job_id <> m.job_id);

insert into erp_it_report select 0, 'jobs of this import now', count(*), 'jobs in the sheet: ${jobs.length}'
  from public.erp_import_jobs where source_ref like 'import-tracking:%';
commit;

select what, n, detail from erp_it_report order by ord;
`;
}

/* ============================================================ command line */

function main(argv) {
  const args = argv.slice(2);
  const take = (name) => { const at = args.indexOf(name); if (at < 0) return false; args.splice(at, 1); return true; };
  const dry = take('--dry-run');
  const at = args.indexOf('--sql-out');
  const out = at >= 0 ? args.splice(at, 2)[1] : null;
  if (args.length !== 1 || args[0].startsWith('--') || dry === Boolean(out) || (at >= 0 && !out)) {
    console.error('Usage: node supabase/import/import_tracking_import.mjs <file.csv> (--dry-run | --sql-out <file.sql>)');
    return 2;
  }
  let text;
  try { text = readFileSync(resolve(args[0]), 'utf8'); } catch { console.error('File not found: nothing written.'); return 1; }
  const sheet = readSheet(text);
  process.stdout.write(dryRun(sheet));
  if (sheet.header.length || !sheet.jobs.length) {
    console.error(sheet.header.length ? 'The header row is not the expected one: nothing written.' : 'No jobs found: nothing written.');
    return 1;
  }
  if (out) {
    writeFileSync(resolve(out), toSql(sheet), 'utf8');
    console.log('SQL written: ' + resolve(out) + ' (row values are in that file only; do not commit it)');
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv);
