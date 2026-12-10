// The bidding side of a project ("โครงการ" and "งานประมูล" are one record, erp_projects, since migration 0017):
// pure rules shared by the project screens (erp/modules/projects.js, project-analysis.js), the chatbot and the
// importer of the old sheet (tools/import-bids.mjs). No DOM, no network. Tests: node erp/bids-data.test.mjs
// The rules follow the old bidding dashboard: text is trimmed and single-spaced, department and company names are
// compared in upper case ("Rid " = "RID"). The old sheet grouped the fiscal year by its whole text ("70" and
// "70 / งบกองทุน 69" were two groups: yearOptions, byYear); the screens group by the year itself (fyOptions, byFy:
// "70", "2570" and "70 / งบกองทุน" are one year) and keep the kind of budget as a second filter (typeOptions).
import { projectYear, projectStage } from './project-stations.js';

export const tidy = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
export const norm = (value) => tidy(value).toUpperCase();

/** "27,714,982.94" → 27714982.94; '' or text without digits → null. */
export function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value ?? '').replace(/[^0-9.\-]/g, '');
  if (!/\d/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** The year text of the sheet → { label, year, source }. "70 / งบกองทุน 69" → 70 and "งบกองทุน 69". */
export function splitYear(value) {
  const label = tidy(value);
  const first = label.match(/\d+/);
  const year = first ? Number(first[0]) : null;
  let source = '';
  if (label && !/^\d+$/.test(label)) source = /^\d/.test(label) ? label.replace(/^\d+\s*[\/\-–,;:|]*\s*/, '') : label;
  return { label, year, source };
}

/** What the screens show for a year text. */
export function yearLabel(label) {
  const text = tidy(label);
  if (!text) return 'ไม่ระบุปีงบ';
  return /^\d+$/.test(text) ? `ปีงบ ${text}` : text;
}

/** The fiscal year a row belongs to, two digits (2570 = 70); null without one. Reads the rows of every screen. */
export const fyOf = (row) => projectYear({ fiscal_year: row?.fiscal_year ?? row?.year, fiscal_year_label: row?.fiscal_year_label ?? row?.yearLabel });
export const fyLabel = (fy) => (fy == null || fy === '' ? 'ไม่ระบุปีงบ' : `ปีงบ ${fy}`);

// The kinds of budget of the "งานงบ" sheet, in its order. Another text someone typed stays as its own kind.
export const BUDGET_TYPES = [[/กองทุน/, 'งบกองทุน'], [/bidding|ประมูล/i, 'Bidding'], [/ใบสั่ง/, 'ใบสั่ง'], [/เอกชน/, 'งบเอกชน']];
export const NO_TYPE = 'ไม่ระบุ';
/** { budget_source } or { fiscal_year_label: '70 / งบกองทุน 69' } → 'งบกองทุน' | 'Bidding' | 'ใบสั่ง' | 'งบเอกชน' | the text | 'ไม่ระบุ'. */
export function budgetType(row) {
  const text = tidy(row?.budget_source ?? row?.budgetSource) || splitYear(row?.fiscal_year_label ?? row?.yearLabel).source;
  if (!text) return NO_TYPE;
  return (BUDGET_TYPES.find(([re]) => re.test(text)) || [null, text])[1];
}

// Brand names typed in different ways are one brand (the rule of the old budget dashboard: Seba / Dipper / P-Tec → SEBA).
const BRAND_MAP = [['seba', 'SEBA'], ['dipper', 'SEBA'], ['p-tec', 'SEBA'], ['ptec', 'SEBA'], ['unilog', 'SEBA'], ['geovista', 'Geovista'], ['geovita', 'Geovista'],
  ['heron', 'Heron'], ['hanna', 'Hanna'], ['agi', 'AGI'], ['rika', 'Rika'], ['stonex', 'Stonex'], ['gssi', 'GSSI'], ['kintech', 'Kintech'], ['comptus', 'Comptus'],
  ['workho', 'Workhorse'], ['qimera', 'Qimera'], ['qiamera', 'Qimera'], ['smart', 'Smart'], ['forestry', 'Forestry'], ['gwf', 'GWF'], ['geotech', 'Geotech'],
  ['shenz', 'Shenz Beyond'], ['geoprobe', 'Geoprobe'], ['sommer', 'Sommer'], ['innomar', 'Innomar'], ['datawell', 'Datawell'], ['topcon', 'Topcon'],
  ['garmin', 'Garmin'], ['tidegate', 'Tidegate'], ['saivas', 'Saivas'], ['waterloo', 'Waterloo'], ['r2sonic', 'R2Sonic'], ['zx', 'ZX Lidar'], ['cg-6', 'Scintrex CG-6']];
export const NO_BRAND = 'ไม่ระบุ';
/** 'Dipper PT 30 m' → 'SEBA'; a name the list does not know → its first word, capitalised; '' → 'ไม่ระบุ'. */
export function brandNorm(product) {
  const t = tidy(product).toLowerCase();
  if (!t) return NO_BRAND;
  for (const [k, v] of BRAND_MAP) if (t.includes(k)) return v;
  const w = t.split(/[\s/+,-]+/)[0];
  return w ? w.charAt(0).toUpperCase() + w.slice(1) : NO_BRAND;
}

// The outcome of the offer or tender for us (erp_projects.bid_result), in the words of the station sign.
export const RESULTS = [
  { key: 'won', label: 'ได้รับงาน', tone: 'green' },
  { key: 'lost', label: 'ไม่ได้งาน', tone: 'red' },
  { key: 'not_joined', label: 'ไม่ได้เข้าร่วม', tone: 'gray' },
];
// a job with no outcome recorded that has not started yet
export const PENDING = { key: 'pending', label: 'รอผล', tone: 'amber' };
export const RESULT_LABEL = Object.fromEntries([...RESULTS, PENDING].map((r) => [r.key, r.label]));

/**
 * The outcome of one project for the analysis. The recorded one wins. Without one: a job that runs or is finished,
 * or whose quotation was won, counts as won; a job still in planning or on hold is 'pending'; a job cancelled by
 * hand has no outcome (null) and stays out of the analysis.
 */
export function jobResult(project, quotationStatus = '') {
  const recorded = project?.bid_result;
  if (RESULTS.some((r) => r.key === recorded)) return recorded;
  const status = project?.status || 'planning';
  if (status === 'cancelled') return null;
  return status === 'active' || status === 'done' || quotationStatus === 'won' ? 'won' : 'pending';
}

/**
 * One project row (erp_projects) → the row the analysis, the filters and the CSV read: job_title is the project
 * name, total the contract value, winner the code of our company when the job is ours, else the recorded winner.
 */
export function projectJob(project, { companyCode = '', quotationStatus = '' } = {}) {
  const result = jobResult(project, quotationStatus);
  const amount = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    id: project.id, code: project.code || '', status: project.status || 'planning', company_id: project.company_id ?? null, company: norm(companyCode),
    fiscal_year_label: tidy(project.fiscal_year_label), budget_source: tidy(project.budget_source),
    fy: fyOf(project), budget_type: budgetType(project), brand: brandNorm(project.product), stage: projectStage(project).key,
    dept_code: norm(project.dept_code), dept_name: tidy(project.dept_name), job_title: tidy(project.name), product: tidy(project.product),
    quantity: amount(project.quantity), unit_price: amount(project.unit_price), total: round2(project.contract_value),
    winner: result === 'won' ? norm(companyCode) : norm(project.winner), runner_up: norm(project.runner_up),
    result, bid_date: project.bid_date || null, note: project.note ?? '',
  };
}

/** Projects → analysis rows. companyCode(project) and quotationStatus(project) look the two facts up. */
export function projectJobs(projects, { companyCode = () => '', quotationStatus = () => '' } = {}) {
  return projects.map((p) => projectJob(p, { companyCode: companyCode(p), quotationStatus: quotationStatus(p) })).filter((job) => job.result);
}

/**
 * The result for us when nobody chose it by hand: the winner is one of our companies → won, the runner-up is one
 * of ours → lost, otherwise we did not join. ourNames: codes and names of our companies. Same rule as the
 * database trigger erp_bids_fill (migration 0013).
 */
export function deriveResult(winner, runnerUp, ourNames) {
  const ours = new Set([...ourNames].map(norm).filter(Boolean));
  if (ours.has(norm(winner))) return 'won';
  if (ours.has(norm(runnerUp))) return 'lost';
  return 'not_joined';
}

/* ============================================================ CSV */

/** RFC 4180 reader: quoted fields, doubled quotes, commas and line breaks inside quotes, BOM, CRLF. → string[][] */
export function parseCsv(text) {
  const src = String(text ?? '').replace(/^﻿/, '');
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// Column names of the sheet. Without a header row the old fixed order is used (the old page read r[0]…r[8]).
const HEADERS = {
  year: ['ปีงบประมาณ', 'ปีงบ'], dept: ['กรม', 'หน่วยงาน'], job: ['งาน', 'ชื่องาน'], quantity: ['จำนวน'],
  product: ['สินค้า'], unitPrice: ['ราคาต่อหน่วย', 'ราคา/หน่วย'], total: ['ราคารวม'], winner: ['บริษัทชนะ', 'ผู้ชนะ'],
  runnerUp: ['คู่เทียบ'],
};
const FIXED = { year: 0, dept: 1, job: 2, quantity: 3, product: 4, unitPrice: 5, total: 6, winner: 7, runnerUp: 8 };

function headerMap(row) {
  const cells = row.map(tidy);
  if (!cells.includes('กรม') || !cells.includes('งาน')) return null;
  const map = {};
  for (const [key, names] of Object.entries(HEADERS)) {
    const at = cells.findIndex((cell) => names.includes(cell));
    if (at >= 0) map[key] = at;
  }
  return map;
}

/**
 * Sheet rows → bids. Keeps a row when it has a department or a job; drops header rows and empty rows, as the old
 * page did. The total is taken as written (it is not always quantity × unit price).
 * → { bids: [{ line, yearLabel, year, budgetSource, dept, job, product, quantity, unitPrice, total, winner, runnerUp }], skipped: [{ line, why }], columns }
 */
export function rowsToBids(rows) {
  let columns = FIXED;
  const bids = [], skipped = [];
  rows.forEach((row, i) => {
    const line = i + 1;
    const header = headerMap(row);
    if (header) { columns = { ...header }; skipped.push({ line, why: 'header' }); return; }
    const cell = (key) => (columns[key] == null ? '' : row[columns[key]] ?? '');
    const dept = norm(cell('dept')), job = tidy(cell('job'));
    if (!dept && !job) { skipped.push({ line, why: row.some((c) => tidy(c)) ? 'no department and no job' : 'empty' }); return; }
    if (dept === 'กรม' || job === 'งาน') { skipped.push({ line, why: 'header' }); return; }
    const y = splitYear(cell('year'));
    bids.push({
      line, yearLabel: y.label, year: y.year, budgetSource: y.source, dept, job, product: tidy(cell('product')),
      quantity: num(cell('quantity')), unitPrice: num(cell('unitPrice')), total: round2(num(cell('total')) ?? 0),
      winner: norm(cell('winner')), runnerUp: norm(cell('runnerUp')),
    });
  });
  return { bids, skipped, columns };
}

/**
 * The text that identifies a job of the sheet across imports: year text, department, job and product. A price or
 * a winner corrected in the sheet keeps the key; the n-th row with the same four values gets "#n".
 * Sets bid.key on every bid and returns the keys that appear more than once.
 */
export function assignKeys(bids) {
  const seen = new Map();
  const repeated = new Set();
  for (const bid of bids) {
    const base = [bid.yearLabel, bid.dept, bid.job, bid.product].map((part) => norm(part)).join('|');
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    if (n > 1) repeated.add(base);
    bid.key = n > 1 ? `${base}#${n}` : base;
  }
  return [...repeated];
}

/* ============================================================ analysis */

// The screens and the importer use different field names; read either.
const F = {
  year: (b) => tidy(b.fiscal_year_label ?? b.yearLabel),
  dept: (b) => norm(b.dept_code ?? b.dept),
  total: (b) => Number(b.total) || 0,
  winner: (b) => norm(b.winner),
  product: (b) => tidy(b.product),
  fy: (b) => (b.fy !== undefined ? b.fy : fyOf(b)),
  type: (b) => b.budget_type || budgetType(b),
  brand: (b) => b.brand || brandNorm(b.product),
};

const yearRank = (label) => { const m = String(label).match(/\d+/); return m ? Number(m[0]) : -1; };

/** Year texts with their number of jobs, newest year first; '' (no year) last. */
export function yearOptions(bids) {
  const count = new Map();
  for (const b of bids) count.set(F.year(b), (count.get(F.year(b)) || 0) + 1);
  return [...count].map(([value, n]) => ({ value, label: yearLabel(value), count: n }))
    .sort((a, b) => yearRank(b.value) - yearRank(a.value) || a.value.localeCompare(b.value, 'th'));
}

/** Fiscal years with their number of jobs, newest first, the jobs without a year last: [{ value: 70 | 'none', label, count }]. */
export function fyOptions(bids) {
  const count = new Map();
  for (const b of bids) count.set(F.fy(b) ?? 'none', (count.get(F.fy(b) ?? 'none') || 0) + 1);
  return [...count].map(([value, n]) => ({ value, label: fyLabel(value === 'none' ? null : value), count: n }))
    .sort((a, b) => (a.value === 'none') - (b.value === 'none') || b.value - a.value);
}

/** Kinds of budget with their number of jobs: the sheet's kinds in its order, then other texts, 'ไม่ระบุ' last. */
export function typeOptions(bids) {
  const count = new Map();
  for (const b of bids) count.set(F.type(b), (count.get(F.type(b)) || 0) + 1);
  const rank = (v) => { const at = BUDGET_TYPES.findIndex(([, name]) => name === v); return v === NO_TYPE ? 99 : at < 0 ? 50 : at; };
  return [...count].map(([value, n]) => ({ value, label: value, count: n })).sort((a, b) => rank(a.value) - rank(b.value) || a.value.localeCompare(b.value, 'th'));
}

/** Departments with their number of jobs, by name. */
export function deptOptions(bids) {
  const count = new Map();
  for (const b of bids) count.set(F.dept(b), (count.get(F.dept(b)) || 0) + 1);
  return [...count].map(([value, n]) => ({ value, label: value || 'ไม่ระบุกรม', count: n }))
    .sort((a, b) => a.value.localeCompare(b.value, 'th'));
}

/**
 * year / dept: undefined or null = all; '' = the rows without one. company: code of our company (rows of projects).
 * fy: the fiscal year itself (70; 'none' = the rows without one) · type: a kind of budget as budgetType() names it.
 * search looks in job, product, department, winner and the project number.
 */
export function filterBids(bids, { year = null, fy = null, type = null, dept = null, company = null, search = '' } = {}) {
  const q = tidy(search).toLowerCase();
  return bids.filter((b) => (year == null || F.year(b) === tidy(year)) && (dept == null || F.dept(b) === norm(dept))
    && (fy == null || (fy === 'none' ? F.fy(b) == null : F.fy(b) === Number(fy))) && (type == null || F.type(b) === type)
    && (company == null || norm(b.company) === norm(company))
    && (!q || [b.job_title ?? b.job, b.product, b.dept_code ?? b.dept, b.dept_name, b.winner, b.runner_up ?? b.runnerUp, b.code]
      .some((v) => String(v ?? '').toLowerCase().includes(q))));
}

function group(bids, keyOf) {
  const map = new Map();
  for (const b of bids) {
    const key = keyOf(b);
    const g = map.get(key) || { key, count: 0, total: 0 };
    g.count += 1; g.total = round2(g.total + F.total(b));
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => b.total - a.total || b.count - a.count || String(a.key).localeCompare(String(b.key), 'th'));
}

/**
 * Everything the analysis page draws.
 * → { count, total, byYear, byDept, byWinner, byProduct, results: { won, lost, not_joined: { count, total } },
 *     joined, winRate (won ÷ joined jobs, null when we joined none), valueRate (value won ÷ value of joined jobs),
 *     byFy (key: the fiscal year, '' without one; newest first), byBrand (brandNorm of the product, 'ไม่ระบุ' last),
 *     noLost (jobs were won but none is recorded as lost: a win rate would read 100 % only because losses are not kept) }
 * Jobs whose outcome is not known yet (result 'pending') add results.pending and count in neither rate.
 */
export function summarise(bids) {
  const results = { won: { count: 0, total: 0 }, lost: { count: 0, total: 0 }, not_joined: { count: 0, total: 0 } };
  let total = 0;
  for (const b of bids) {
    total = round2(total + F.total(b));
    const r = b.result === 'pending' ? (results.pending ||= { count: 0, total: 0 }) : results[b.result] || results.not_joined;
    r.count += 1; r.total = round2(r.total + F.total(b));
  }
  const joined = results.won.count + results.lost.count;
  const joinedValue = round2(results.won.total + results.lost.total);
  return {
    count: bids.length, total,
    byYear: group(bids, F.year).sort((a, b) => yearRank(b.key) - yearRank(a.key) || String(a.key).localeCompare(String(b.key), 'th')),
    byDept: group(bids, (b) => F.dept(b) || 'ไม่ระบุกรม'),
    byWinner: group(bids, (b) => F.winner(b) || 'ไม่ระบุผู้ชนะ'),
    byProduct: group(bids.filter((b) => F.product(b)), F.product),
    byFy: group(bids, (b) => F.fy(b) ?? '').sort((a, b) => (a.key === '') - (b.key === '') || b.key - a.key),
    byBrand: ((groups) => [...groups.filter((g) => g.key !== NO_BRAND), ...groups.filter((g) => g.key === NO_BRAND)])(group(bids, F.brand)),
    noLost: results.won.count > 0 && results.lost.count === 0,
    results, joined,
    winRate: joined ? results.won.count / joined : null,
    valueRate: joinedValue ? results.won.total / joinedValue : null,
  };
}

/** 27714982.94 → "27.71" (millions of baht, as the old page showed them). */
export function millions(value, digits = 2) {
  return (Number(value || 0) / 1e6).toLocaleString('th-TH', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/* ============================================================ CSV out */

const csvCell = (value) => {
  const text = value == null ? '' : String(value);
  return /[",\r\n]|^\s|\s$/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
};

/**
 * Jobs as the screens read them → CSV text in the layout of the old sheet (plus the result for us, the note and,
 * for projects, the project number), for Excel: UTF-8 with BOM, CRLF. The file can be read back by rowsToBids().
 */
export function toCsv(bids) {
  const coded = bids.some((b) => b.code);
  const head = ['ปีงบประมาณ', 'กรม', 'งาน', 'จำนวน', 'สินค้า', 'ราคาต่อหน่วย', 'ราคารวม', 'บริษัทชนะ', 'คู่เทียบ', 'ผลของเรา', 'หมายเหตุ', ...(coded ? ['เลขที่โครงการ'] : [])];
  const lines = bids.map((b) => [b.fiscal_year_label, b.dept_code, b.job_title, b.quantity, b.product, b.unit_price, b.total, b.winner, b.runner_up,
    RESULT_LABEL[b.result] || '', b.note, ...(coded ? [b.code] : [])]);
  return '﻿' + [head, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
