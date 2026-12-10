#!/usr/bin/env node
// "งานงบ" sheet (two tabs saved as CSV) → the projects of the ERP (public.erp_projects).
// The jobs of the sheet REPLACE the projects of the old bidding import; see "What the SQL does" below.
//
//   node supabase/import/budget_jobs_import.mjs <folder> --dry-run
//   node supabase/import/budget_jobs_import.mjs <folder> --sql-out <file.sql>
//
// <folder> holds tab69.csv and tab70.csv: each tab of the sheet exported as CSV, unchanged (two header rows first).
// Options: --year-from-tab   the fiscal year is the year of the tab even when the "งบประมาณ" cell says another year
//          --keep-edited     a later run leaves a project alone once a person changed it in the ERP (updated_by)
//
// It never connects to a database and never fetches the sheet. --dry-run prints counts only (no names, no amounts).
// --sql-out writes one SQL file, the only place row values are written: run it yourself (SQL editor or psql, as the
// owner of the tables) and never commit it — every file of this repository is served by the web site.
//
// Reading the sheet: gridToRows() below is a port of the old "งานงบ" dashboard, rule for rule (what a section
// heading is, where the table stops, which columns are found from the header). Do not "improve" it here: what the
// dashboard shows is what the import must bring in.
//
// What the SQL does (one transaction, safe to run again):
//   1. guard    the projects of the old bidding import (bid_id set, or source_ref "sheet:…") must not be in use:
//               a milestone, purchase order, invoice, expense, letter of guarantee, income-register row chosen by a
//               person, attached file, Drive folder, linked quotation or a job number on any of them raises an
//               exception and nothing is changed.
//   2. remove   every row of erp_bids (the copy of the old bidding sheet; no screen reads it since 0017), the
//               projects of the old bidding import, and projects of this import whose job left the sheet. Such a
//               project that has gained linked data is kept and reported instead.
//   3. upsert   one project per job, found again by source_ref = "budget-jobs:<tab>:<hash>". A job already there is
//               updated when the sheet differs (the sheet wins for the columns it fills; customer, quotation, manager,
//               start date and the Drive folder are never touched). The company of a project that already has
//               purchase orders, invoices or expenses is kept. A new job gets the next PJ number.
//   4. report   the last statement returns what was done.
//
// The key of a job is the tab, the department, the division and the subject without its "(หมดสญ. …)" note, so a job
// keeps its project when it moves to another section (status), when its amounts change and when the contract end
// date is added to its subject. A job whose subject, department or division is retyped becomes a new project.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ============================================================ the dashboard's own reading rules (port) */

// optional: a tab the folder may leave out; its projects already in the ERP are then left alone (not "left the sheet").
// defaultStatus: the state of rows that stand under no section heading (tab 71 is one flat list of jobs not bid yet).
export const TABS = [{ tab: '69', file: 'tab69.csv' }, { tab: '70', file: 'tab70.csv' },
  { tab: '71', file: 'tab71.csv', optional: true, defaultStatus: 'ยังไม่ยื่น' }];

// Standard states in working order; a section heading is matched against these, first match wins.
export const STATUS = [
  { key: 'ยังไม่ยื่น', re: /ยังไม่ยื่น|งบเอกชน/ },
  { key: 'รอยื่นงาน', re: /รอยื่น/ },
  { key: 'รอประกาศผล', re: /รอประกาศ/ },
  { key: 'รอส่งของ', re: /รอส่งของ|เซ็นสัญญา/ },
  { key: 'ส่งของแล้ว', re: /ส่งของเรียบร้อย|ส่งของแล้ว/ },
  { key: 'รับเงินแล้ว', re: /รับเงิน/ },
];
export const OTHER_STATUS = { key: 'อื่น ๆ' };

export const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
export function num(s) {
  const t = norm(s).replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return parseFloat(t);
}
export function deptNorm(s) {
  let d = norm(s);
  if (!d || d === '-') return 'ไม่ระบุ';
  if (/^(บ\.?\s*)?เอกชน$/.test(d)) return 'บ.เอกชน';
  if (/^[A-Za-z .]+$/.test(d)) d = d.toUpperCase().replace('HYDRO', 'Hydro');
  return d;
}
export const coNorm = (s) => norm(s).toUpperCase();
export function statusOf(section) {
  for (let i = 0; i < STATUS.length; i++) if (STATUS[i].re.test(section)) return i;
  return -1;
}
export function yearOf(s) { const m = norm(s).match(/\d{2}/); return m ? m[0] : ''; }

// The end of the contract written in the subject: "(หมดสญ. 23 ธค 69)", "(หมด 10 กย 69)", "(หมดสญ 3 พค 2569)",
// "(หมดสญ. 28 พฤษภาคม 2569)". Longer month prefixes are tried first.
const TH_MONTHS = [['มค', 1], ['มก', 1], ['กพ', 2], ['กุ', 2], ['มี', 3], ['เม', 4], ['พค', 5], ['พฤษ', 5], ['มิ', 6], ['กค', 7], ['กร', 7], ['สค', 8], ['สิ', 8], ['กย', 9], ['กั', 9], ['ตค', 10], ['ตุ', 10], ['พย', 11], ['พฤศ', 11], ['ธค', 12], ['ธั', 12]]
  .sort((a, b) => b[0].length - a[0].length);
const DEADLINE = /หมด(?:\s*สญ|\s*สัญญา)?\.?\s*(\d{1,2})\s*([ก-๙.]+?)\.?\s*(\d{2,4})(?!\d)/;
/** → 'YYYY-MM-DD' (Gregorian) or null. A day past the end of the month rolls over, as a JavaScript Date does. */
export function parseDeadline(text) {
  const m = norm(text).match(DEADLINE);
  if (!m) return null;
  const mon = m[2].replace(/\./g, '');
  let mm = 0; for (const [k, v] of TH_MONTHS) if (mon.startsWith(k)) { mm = v; break; }
  if (!mm) return null;
  let yy = parseInt(m[3], 10); if (yy < 100) yy += 2500; yy -= 543; // Buddhist → Gregorian year
  const d = new Date(Date.UTC(yy, mm - 1, parseInt(m[1], 10)));
  return Number.isNaN(d.getTime()) || yy < 1900 ? null : d.toISOString().slice(0, 10);
}

export function parseCSV(text) {
  const out = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); out.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur.length || row.length) { row.push(cur); out.push(row); }
  return out;
}

// Columns 0–12 are the same on both tabs; from 13 on they are found from the header (tab 70 has no winning price).
export function detectLayout(grid) {
  const head = (c) => [0, 1, 2].map((r) => norm((grid[r] || [])[c])).join(' ');
  const width = Math.max(...grid.slice(0, 3).map((r) => r.length));
  const L = { win: -1, co: -1, rival: -1, lead: -1, fineRate: -1, finePerDay: -1, job: -1, quo: {} };
  for (let c = 13; c < width; c++) {
    const h = head(c);
    if (L.win < 0 && /ราคาบริษัทที่ชนะ/.test(h)) L.win = c;
    else if (L.co < 0 && /บริษัท ชนะ|^ชนะ$/.test(h)) L.co = c;
    else if (L.rival < 0 && /คู่เทียบ/.test(h)) L.rival = c;
    else if (L.lead < 0 && /Lead|Time TOR/i.test(h)) L.lead = c;
    else if (L.fineRate < 0 && /อัตราค่าปรับ/.test(h)) L.fineRate = c;
    else if (L.finePerDay < 0 && /ค่าปรับ/.test(h)) L.finePerDay = c;
    else if (L.job < 0 && /JOB|Number/i.test(h)) L.job = c;
    else if (/^(SEI|SWE|BDS|SH)$/.test(norm(h))) L.quo[norm(h)] = c;
  }
  return L;
}

/** Sheet grid → jobs, exactly the rows the dashboard lists. meta: { tab }. Also keeps the raw text of the amounts. */
export function gridToRows(grid, meta) {
  const L = detectLayout(grid);
  const out = [];
  const seen = new Map();
  let section = '';
  for (let r = 2; r < grid.length; r++) { // rows 1–2 are the header
    const g = grid[r] || [];
    const cell = (c) => norm(g[c]);
    const all = g.map(norm);
    // stop rows: the summary table, links and the notes under the table
    if (all.some((v) => /^https?:\/\//.test(v)) ||
        all.some((v) => /^Update Price/i.test(v)) ||
        all.some((v) => /^รวม\s*\d{2}\s*ทั้งปี/.test(v)) ||
        /^H\s*=/.test(cell(7))) break;
    const subject = cell(6), dept = cell(4);
    const hasNums = num(g[11]) != null || num(g[12]) != null;
    // section heading: text in the Subject cell only, no department, year or prices
    if (subject && !dept && !cell(3) && !hasNums) { section = subject; continue; }
    if (!subject && !dept) continue; // empty row or subtotal row
    const si = !section && meta.defaultStatus ? STATUS.findIndex((x) => x.key === meta.defaultStatus) : statusOf(section);
    const st = si >= 0 ? STATUS[si] : OTHER_STATUS;
    const budget = num(g[12]);
    const win = L.win >= 0 ? num(g[L.win]) : null;
    const quo = {};
    for (const k in L.quo) { const v = cell(L.quo[k]); if (v) quo[k] = v; }
    const base = [meta.tab, section, dept, cell(5), subject].join('|');
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    out.push({
      tab: meta.tab, sheetRow: r + 1,
      no: cell(0), runner: cell(1), principal: cell(2), budgetYear: cell(3), year: yearOf(g[3]),
      dept: deptNorm(dept), division: cell(5), subject, priority: cell(7),
      qty: cell(8), qtyN: num(g[8]), brand: cell(9), model: cell(10),
      unit: num(g[11]), budget, win, amount: win ?? budget,
      co: coNorm(g[L.co]), rival: coNorm(g[L.rival]), lead: num(g[L.lead]),
      fineRate: cell(L.fineRate), finePerDay: cell(L.finePerDay), job: cell(L.job), quo,
      section, status: st.key, statusIdx: si >= 0 ? si : STATUS.length,
      deadline: parseDeadline(subject), fineDay: num(g[L.finePerDay]),
      key: base + '#' + n,
      // not in the dashboard: the cells as written, for amounts that must not pass through a float
      raw: { unit: cell(11), budget: cell(12), win: L.win >= 0 ? cell(L.win) : '', lead: cell(L.lead) },
    });
  }
  return out;
}

/* ============================================================ job → project */

// Where each state of the sheet puts the project: status and bid_result are what the screens of the ERP go by,
// stage is erp_projects.sheet_stage (migration 0038: the station sign shows it without inventing documents).
export const STAGE = {
  'ยังไม่ยื่น': { status: 'planning', bid_result: null, stage: 'not_submitted' },
  'รอยื่นงาน': { status: 'planning', bid_result: null, stage: 'to_submit' },
  'รอประกาศผล': { status: 'planning', bid_result: null, stage: 'awaiting_result' },
  'รอส่งของ': { status: 'active', bid_result: 'won', stage: 'awaiting_delivery' },
  'ส่งของแล้ว': { status: 'active', bid_result: 'won', stage: 'delivered' },
  'รับเงินแล้ว': { status: 'done', bid_result: 'won', stage: 'paid' },
  [OTHER_STATUS.key]: { status: 'planning', bid_result: null, stage: null },
};

// The kind of budget a section heading names → the text after the year ("70 / งบกองทุน").
const SOURCES = [[/งบกองทุน/, 'งบกองทุน'], [/bidding/i, 'Bidding'], [/ใบสั่ง/, 'ใบสั่ง'], [/เอกชน/, 'งบเอกชน']];
export const budgetSource = (section) => (SOURCES.find(([re]) => re.test(section)) || [null, ''])[1];

/** The two-digit fiscal year of a job: the "งบประมาณ" cell ("งบ 69", "68", "ปี 2569"), else the year of the tab. */
export function fiscalYear(row, { fromTab = false } = {}) {
  if (fromTab) return row.tab;
  const long = norm(row.budgetYear).match(/25(\d{2})(?!\d)/);
  return (long ? long[1] : row.year) || row.tab;
}

const MAX_14_2 = 999999999999.99;
/** '1,234.50' → '1234.50' (the digits as written) or null when it is not a plain number from 0 to the column limit. */
function amount(text, max = MAX_14_2) {
  const t = norm(text).replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  return Number(t) <= max ? t : null;
}

const JOB_FORMAT = /^[A-Z0-9][A-Z0-9._/-]{2,19}$/; // erp_projects_job_no_format (migration 0028)
export const jobKey = (v) => String(v ?? '').replace(/[\s ​]+/g, '').toUpperCase(); // public.erp_job_key()
const single = (v) => norm(v);
export const subjectKey = (subject) => norm(norm(subject).replace(/\(\s*หมด[^)]*\)/g, ' '));

export function sourceRef(tab, key) {
  return `budget-jobs:${tab}:` + createHash('sha1').update(key, 'utf8').digest('hex').slice(0, 20);
}

/**
 * Jobs of all tabs (in sheet order) → rows for erp_projects, plus the counts of what could not be taken as written.
 * Text is tidied the way the triggers of erp_projects tidy it, so a second run finds nothing to change.
 */
export function toProjects(rows, options = {}) {
  const seen = new Map();
  const count = { repeatedKeys: 0, noName: 0, noAmount: 0, badQuantity: 0, badUnitPrice: 0, badJob: 0, sharedJob: 0, unknownStatus: 0, noCompany: 0 };
  const projects = rows.map((row, i) => {
    const base = [row.tab, row.dept, row.division, subjectKey(row.subject)].join('|');
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    if (n > 1) count.repeatedKeys += 1;
    const where = STAGE[row.status] || STAGE[OTHER_STATUS.key];
    if (row.statusIdx >= STATUS.length) count.unknownStatus += 1;
    const yy = fiscalYear(row, { fromTab: options.yearFromTab });
    const source = budgetSource(row.section);
    const product = single([row.brand, row.model].filter(Boolean).join(' '));
    const dept = row.dept === 'ไม่ระบุ' ? '' : single(row.dept).toUpperCase();
    const name = row.subject || product || (dept ? 'งาน ' + dept : '');
    if (!name) count.noName += 1;
    const quantity = amount(row.qty), unitPrice = amount(row.raw.unit, 99999999999999.99);
    const winText = amount(row.raw.win), budgetText = amount(row.raw.budget);
    const value = winText ?? budgetText;
    if (value == null) count.noAmount += 1;
    if (row.qty && quantity == null) count.badQuantity += 1;
    if (row.raw.unit && unitPrice == null) count.badUnitPrice += 1;
    if (!row.co) count.noCompany += 1;
    const job = jobKey(row.job);
    const jobOk = job !== '' && JOB_FORMAT.test(job);
    if (job && !jobOk) count.badJob += 1;
    const quotes = Object.entries(row.quo).map(([co, no]) => `${co} ${no}`).join(' · ');
    const line = (label, value) => (value ? `${label}: ${value}` : null);
    return {
      seq: i + 1, tab: row.tab, sheetStatus: row.status, statusIdx: row.statusIdx,
      source_ref: sourceRef(row.tab, n > 1 ? `${base}#${n}` : base),
      name: name || 'งานจากชีตงานงบ ' + row.tab,
      company: row.co, status: where.status, bid_result: where.bid_result, stage: where.stage,
      contract_value: value ?? '0', end_date: row.deadline,
      fiscal_year_label: source ? `${yy} / ${source}` : yy, budget_source: source,
      dept_code: dept, dept_name: row.division, product,
      quantity, unit_price: unitPrice, runner_up: single(row.rival).toUpperCase(),
      job_no: jobOk ? job : '',
      // one fact per line, "label: value", only the lines the sheet fills
      note: [
        `ที่มา: ชีตงานงบ ${row.tab} · สถานะในชีต: ${row.status}` + (row.statusIdx >= STATUS.length && row.section ? ` (หมวด “${row.section}”)` : ''),
        line('งบประมาณรวม', row.raw.budget), winText != null ? line('ราคาที่ชนะ', row.raw.win) : null,
        value == null ? 'มูลค่าสัญญา: ชีตไม่มีจำนวนเงิน จึงลงเป็น 0' : null,
        row.qty && quantity == null ? line('จำนวนตามชีต', row.qty) : null,
        row.raw.unit && unitPrice == null ? line('ราคาต่อหน่วยตามชีต', row.raw.unit) : null,
        line('Field Runner', row.runner), line('Principal', row.principal), line('ระดับความสำคัญ', row.priority),
        line('Lead Time TOR', row.raw.lead), line('อัตราค่าปรับ', row.fineRate), line('ค่าปรับวันละ', row.finePerDay),
        line('เลขที่ใบเสนอราคา', quotes),
        job && !jobOk ? `JOB ตามชีต: ${row.job} (รูปแบบไม่ตรงกับเลขจ๊อบของระบบ จึงไม่ได้ผูก)` : null,
      ].filter(Boolean).join('\n'),
      _job: jobOk ? job : '', _jobText: row.job,
    };
  });
  // a job number belongs to one project (unique index of 0028): the job furthest along keeps it, the first on a tie
  const holder = new Map();
  for (const p of projects) {
    if (!p._job) continue;
    const at = holder.get(p._job);
    if (!at || p.statusIdx < STATUS.length && (at.statusIdx >= STATUS.length || p.statusIdx > at.statusIdx)) holder.set(p._job, p);
  }
  for (const p of projects) {
    if (p._job && holder.get(p._job) !== p) {
      count.sharedJob += 1;
      p.job_no = '';
      p.note += `\nJOB ตามชีต: ${p._jobText} (เลขนี้อยู่กับอีกรายการหนึ่งของชีต จึงไม่ได้ผูกกับรายการนี้)`;
    }
    delete p._job; delete p._jobText;
  }
  return { projects, count };
}

/** Folder → { rows, projects, count, missing }. read(path) returns the text of a file or null. */
export function readFolder(folder, options = {}, read = (path) => { try { return readFileSync(path, 'utf8'); } catch { return null; } }) {
  const rows = [], missing = [], listed = {}, absent = [];
  for (const t of TABS) {
    const text = read(join(folder, t.file));
    if (text == null) { (t.optional ? absent : missing).push(t.optional ? t.tab : t.file); continue; }
    const jobs = gridToRows(parseCSV(text.replace(/^﻿/, '')), { tab: t.tab, defaultStatus: t.defaultStatus });
    listed[t.tab] = jobs.length;
    rows.push(...jobs);
  }
  return { rows, missing, listed, absent, ...toProjects(rows, options) };
}

/* ============================================================ dry run: counts only */

export function dryRun(sheet) {
  const { projects, count, missing, listed } = sheet;
  const tally = (keyOf) => projects.reduce((map, p) => map.set(keyOf(p), (map.get(keyOf(p)) || 0) + 1), new Map());
  const lines = (map) => [...map].map(([k, n]) => `    ${k || '(ว่าง)'}: ${n}`);
  const invalid = count.noName + count.noAmount + count.badQuantity + count.badUnitPrice + count.badJob + count.unknownStatus + count.noCompany;
  const out = [
    `listed: ${Object.values(listed).reduce((a, b) => a + b, 0)}`,
    `planned: ${projects.length}`,
    `invalid: ${invalid}`,
    `missing: ${missing.length}` + (missing.length ? ` (${missing.join(', ')})` : ''),
    `skipped: ${Object.values(listed).reduce((a, b) => a + b, 0) - projects.length}`,
    'per tab:', ...TABS.map((t) => `    ${t.tab}: ${listed[t.tab] ?? (t.optional ? 'not in this folder (its projects stay as they are)' : 'file not found')}`),
    'per tab and status:',
    ...TABS.flatMap((t) => [...tally((p) => (p.tab === t.tab ? p.sheetStatus : null))].filter(([k]) => k).map(([k, n]) => `    ${t.tab} ${k}: ${n}`)),
    'per project status:', ...lines(tally((p) => `${p.status} / ${p.bid_result || 'no result'}`)),
    'per company:', ...lines(tally((p) => p.company)),
    'per fiscal year:', ...lines(tally((p) => p.fiscal_year_label)),
    'filled:',
    `    job number: ${projects.filter((p) => p.job_no).length}`,
    `    contract end date: ${projects.filter((p) => p.end_date).length}`,
    `    product: ${projects.filter((p) => p.product).length}`,
    `    rival: ${projects.filter((p) => p.runner_up).length}`,
    'to look at (a job is still imported; the note of the project says what the sheet has):',
    `    no subject: ${count.noName}`,
    `    no amount (contract value 0): ${count.noAmount}`,
    `    quantity not a number: ${count.badQuantity}`,
    `    unit price not a number: ${count.badUnitPrice}`,
    `    no company: ${count.noCompany}`,
    `    section without a known status: ${count.unknownStatus}`,
    `    job number not in the ERP format: ${count.badJob}`,
    `    job number shared with another row (kept by one): ${count.sharedJob}`,
    `    same department, division and subject more than once: ${count.repeatedKeys}`,
  ];
  return out.join('\n') + '\n';
}

/* ============================================================ SQL */

const sqlText = (value) => (value == null ? 'null' : "'" + String(value).replace(/\u0000/g, '').replace(/'/g, "''") + "'");
const sqlNum = (value) => (value == null ? 'null' : String(value));

// Everything that makes a project "in use". docs = rows whose company must match the project (0007).
const LINKS = `
select m.project_id, 'milestone' as what, false as docs from public.erp_milestones m
union all select o.project_id, 'purchase order', true from public.erp_purchase_orders o where o.project_id is not null
union all select i.project_id, 'invoice', true from public.erp_invoices i where i.project_id is not null
union all select e.project_id, 'expense', true from public.erp_expenses e where e.project_id is not null
union all select g.project_id, 'letter of guarantee', false from public.erp_guarantees g where g.project_id is not null
union all select j.project_id, 'income register row', false from public.erp_income_jobs j where j.project_id is not null and not j.project_linked_by_job
union all select f.owner_id, 'attached file', false from public.erp_files f where f.owner_type = 'project'
union all select p.id, 'drive folder', false from public.erp_projects p
  where exists (select 1 from public.erp_drive_folders d where d.folder_key = 'project:' || p.id or d.folder_key like 'type:' || p.id || ':%')
union all select p.id, 'drive folder', false from public.erp_projects p where coalesce(p.drive_folder_url, '') <> '' or coalesce(p.drive_folder_id, '') <> ''
union all select p.id, 'quotation', false from public.erp_projects p where p.quotation_id is not null`;

const SHEET_COLUMNS = ['name', 'status', 'bid_result', 'contract_value', 'end_date', 'note', 'fiscal_year_label', 'budget_source',
  'dept_code', 'dept_name', 'product', 'quantity', 'unit_price', 'runner_up', 'job_no'];

/** The SQL file. One transaction; safe to run again. */
export function toSql(sheet, { keepEdited = false } = {}) {
  const { projects, missing } = sheet;
  if (missing.length) throw new Error('missing ' + missing.join(', '));
  if (!projects.length) throw new Error('no jobs found');
  const values = projects.map((p) => '  (' + [
    p.seq, sqlText(p.source_ref), sqlText(p.tab), sqlText(p.stage), sqlText(p.name), sqlText(p.company), sqlText(p.status), sqlText(p.bid_result),
    sqlNum(p.contract_value), sqlText(p.end_date), sqlText(p.note), sqlText(p.fiscal_year_label), sqlText(p.budget_source),
    sqlText(p.dept_code), sqlText(p.dept_name), sqlText(p.product), sqlNum(p.quantity), sqlNum(p.unit_price), sqlText(p.runner_up), sqlText(p.job_no),
  ].join(', ') + ')');
  const pv = (prefix) => SHEET_COLUMNS.map((c) => `${prefix}.${c}`).join(', ');
  return `-- Jobs of the "งานงบ" sheet for public.erp_projects. Generated by supabase/import/budget_jobs_import.mjs.
-- ${projects.length} jobs (${TABS.map((t) => `tab ${t.tab}: ${sheet.listed[t.tab] ?? 'not in this run'}`).join(', ')}). Needs the migrations up to 0028; with 0038 the stage of the sheet is stored too.
-- One transaction, safe to run again. Run as the owner of the tables (SQL editor / psql); no role is switched.
-- It REPLACES the projects of the old bidding import and empties erp_bids. If one of those projects is in use
-- the first block raises an exception and nothing is changed. The last statement returns what was done.
begin;
lock table public.erp_projects in share row exclusive mode;
drop table if exists pg_temp.erp_bj_report;
create temporary table erp_bj_report (ord integer, what text, n integer, detail text);

create temporary table erp_bj (
  seq integer primary key, source_ref text not null unique, tab text not null, stage text, name text not null, company text not null,
  status text not null, bid_result text, contract_value numeric(14,2) not null, end_date date, note text not null,
  fiscal_year_label text not null, budget_source text not null, dept_code text not null, dept_name text not null, product text not null,
  quantity numeric(14,2), unit_price numeric(16,2), runner_up text not null, job_no text not null, company_id integer
) on commit drop;
insert into erp_bj (seq, source_ref, tab, stage, name, company, status, bid_result, contract_value, end_date, note,
  fiscal_year_label, budget_source, dept_code, dept_name, product, quantity, unit_price, runner_up, job_no) values
${values.join(',\n')};

-- the company of ours the sheet names; a name the ERP does not know goes to company 1 and the note says so
update erp_bj v set company_id = coalesce(public.erp_bid_company(v.company), 1),
  note = v.note || case when public.erp_bid_company(v.company) is null
    then E'\\nบริษัทตามชีต: ' || case when v.company = '' then '(ว่าง)' else v.company end || ' (ไม่พบในระบบ จึงลงเป็นบริษัทลำดับที่ 1)' else '' end;

create temporary table erp_bj_links on commit drop as ${LINKS};

-- ------------------------------------------------------------------ 1. guard: the old bidding import must be unused
create temporary table erp_bj_old on commit drop as
  select p.id, p.code, p.job_no from public.erp_projects p where p.bid_id is not null or p.source_ref like 'sheet:%';
do $$
declare v_used text; v_files integer;
begin
  select string_agg(t.code || ' (' || t.whats || ')', ', ' order by t.code) into v_used from (
    select o.code, string_agg(distinct l.what, ', ') as whats
    from erp_bj_old o join (select project_id, what from erp_bj_links
      union all select id, 'job number' from erp_bj_old where job_no <> '') l on l.project_id = o.id
    group by o.code) t;
  if v_used is not null then
    raise exception 'budget_jobs_import: projects of the old bidding import are in use; nothing was changed: %', v_used;
  end if;
  select count(*) into v_files from public.erp_files f where f.owner_type = 'bid';
  if v_files > 0 then
    raise exception 'budget_jobs_import: % file(s) are attached to rows of erp_bids; nothing was changed', v_files;
  end if;
end $$;

-- ------------------------------------------------------------------ 2. remove
-- projects of this import whose job is no longer in the sheet: gone when unused, kept and reported when in use
create temporary table erp_bj_left on commit drop as
  select p.id, p.code, (select string_agg(distinct l.what, ', ') from erp_bj_links l where l.project_id = p.id) as whats
  from public.erp_projects p
  where p.source_ref like 'budget-jobs:%' and not exists (select 1 from erp_bj v where v.source_ref = p.source_ref)${(sheet.absent || []).map((tab) => `
    and p.source_ref not like 'budget-jobs:${tab}:%'`).join('')};
insert into erp_bj_report select 6, 'left the sheet but in use: kept', count(*), string_agg(code || ' (' || whats || ')', ', ' order by code)
  from erp_bj_left where whats is not null;

with gone as (delete from public.erp_bids returning 1)
insert into erp_bj_report select 1, 'erp_bids rows removed', count(*), null from gone;
with gone as (delete from public.erp_projects p using erp_bj_old o where p.id = o.id returning 1)
insert into erp_bj_report select 2, 'projects of the old bidding import removed', count(*), null from gone;
with gone as (delete from public.erp_projects p using erp_bj_left o where p.id = o.id and o.whats is null returning 1)
insert into erp_bj_report select 5, 'left the sheet: removed', count(*), null from gone;

-- ------------------------------------------------------------------ 3. upsert
-- a job number is unique among projects: free the numbers that move, then give up a number another project holds
update public.erp_projects p set job_no = '' from erp_bj v
  where p.source_ref = v.source_ref and p.job_no <> '' and p.job_no <> v.job_no;
update erp_bj v set job_no = '',
  note = v.note || E'\\nJOB ตามชีต: ' || v.job_no || ' (เลขนี้ใช้กับโครงการ ' || p.code || ' อยู่แล้ว จึงไม่ได้ผูกกับรายการนี้)'
  from public.erp_projects p where v.job_no <> '' and p.job_no = v.job_no and p.source_ref is distinct from v.source_ref;
insert into erp_bj_report select 7, 'job number already used by another project: not linked', count(*), null
  from erp_bj v where v.note like '%เลขนี้ใช้กับโครงการ%';

${keepEdited ? `insert into erp_bj_report select 8, 'changed in the ERP by a person: left alone (--keep-edited)', count(*), string_agg(p.code, ', ' order by p.code)
  from public.erp_projects p join erp_bj v on v.source_ref = p.source_ref where p.updated_by is not null;
` : ''}with changed as (
  update public.erp_projects p set
    name = v.name, status = v.status, bid_result = v.bid_result, contract_value = v.contract_value, end_date = v.end_date, note = v.note,
    fiscal_year_label = v.fiscal_year_label, budget_source = v.budget_source, dept_code = v.dept_code, dept_name = v.dept_name,
    product = v.product, quantity = v.quantity, unit_price = v.unit_price, runner_up = v.runner_up, job_no = v.job_no, winner = '',
    -- purchase orders, invoices and expenses carry the company of their project (0007): with such rows it stays
    company_id = case when exists (select 1 from erp_bj_links l where l.project_id = p.id and l.docs) then p.company_id else v.company_id end
  from erp_bj v
  where p.source_ref = v.source_ref${keepEdited ? ' and p.updated_by is null' : ''}
    and (${pv('p')}, p.winner, p.company_id)
      is distinct from (${pv('v')}, '', case when exists (select 1 from erp_bj_links l where l.project_id = p.id and l.docs) then p.company_id else v.company_id end)
  returning 1)
insert into erp_bj_report select 4, 'projects updated from the sheet', count(*), null from changed;

-- new jobs in the order of the sheet; the list of the ERP shows the newest first, so the last tab comes on top
with made as (
  insert into public.erp_projects (code, ${SHEET_COLUMNS.join(', ')}, winner, company_id, source_ref, created_at)
  select public.erp_issue_project_code(), ${pv('v')}, '', v.company_id, v.source_ref, now() + v.seq * interval '1 millisecond'
  from (select * from erp_bj order by seq) v
  where not exists (select 1 from public.erp_projects p where p.source_ref = v.source_ref)
  returning 1)
insert into erp_bj_report select 3, 'projects added', count(*), null from made;

-- the stage the sheet shows (erp_projects.sheet_stage, migration 0038); skipped while that migration is not in
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'erp_projects' and column_name = 'sheet_stage') then
    execute 'update public.erp_projects p set sheet_stage = v.stage from erp_bj v where p.source_ref = v.source_ref and p.sheet_stage is distinct from v.stage'${keepEdited ? `
      || ' and (p.updated_by is null or p.sheet_stage is null)'` : ''};
    insert into erp_bj_report values (9, 'sheet stage stored (migration 0038)', 1, null);
  else
    insert into erp_bj_report values (9, 'sheet stage NOT stored: migration 0038 is not in', 0, null);
  end if;
end $$;
insert into erp_bj_report select 0, 'projects of this import now', count(*), 'jobs in the sheet: ${projects.length}'
  from public.erp_projects where source_ref like 'budget-jobs:%';
commit;

select what, n, detail from erp_bj_report order by ord;
`;
}

/* ============================================================ command line */

function main(argv) {
  const args = argv.slice(2);
  const take = (name) => { const at = args.indexOf(name); if (at < 0) return false; args.splice(at, 1); return true; };
  const dry = take('--dry-run'), yearFromTab = take('--year-from-tab'), keepEdited = take('--keep-edited');
  const at = args.indexOf('--sql-out');
  const out = at >= 0 ? args.splice(at, 2)[1] : null;
  if (args.length !== 1 || args[0].startsWith('--') || dry === Boolean(out) || (at >= 0 && !out)) {
    console.error('Usage: node supabase/import/budget_jobs_import.mjs <folder with tab69.csv and tab70.csv> (--dry-run | --sql-out <file.sql>) [--year-from-tab] [--keep-edited]');
    return 2;
  }
  const sheet = readFolder(resolve(args[0]), { yearFromTab });
  process.stdout.write(dryRun(sheet));
  if (sheet.missing.length || !sheet.projects.length) {
    console.error(sheet.missing.length ? 'A tab is missing: nothing written.' : 'No jobs found: nothing written.');
    return 1;
  }
  if (out) {
    writeFileSync(resolve(out), toSql(sheet, { keepEdited }), 'utf8');
    console.log('SQL written: ' + resolve(out) + ' (row values are in that file only; do not commit it)');
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv);
