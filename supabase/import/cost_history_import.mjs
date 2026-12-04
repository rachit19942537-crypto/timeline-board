// Import saved import-cost jobs from the old tool's LIST and LOAD files.
// Run from a directory with pg@8 installed. Data and credentials are never logged.
//
//   node cost_history_import.mjs FOLDER [--dry-run | --sql-out FILE]
//
// FOLDER/list.json is the old LIST body: {ok:true, list:[...]}.
// FOLDER/records/<id>.json is each old LOAD body: {ok:true, record:{...}}.
// A real run reads ERP_IMPORT_DATABASE_URL (Postgres connection string) and
// inserts into public.erp_cost_reports. The old id is stored as state.legacy_id.
// A later run skips a row whose legacy id is already stored. --dry-run prints
// counts only and does not connect. --sql-out writes one re-runnable SQL file
// and does not connect; the file is the only place row values are written.
//
// This project does not grant erp_cost_reports to service_role, so the insert
// runs as the owner named by the connection string, inside one transaction.

import { randomBytes } from 'node:crypto';
import { readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, relative, sep } from 'node:path';

class InputError extends Error {}
function fail(message) { throw new InputError(message); }
function object(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function text(v) { return v == null ? '' : String(v); }

function plainNumber(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) || !Number.isFinite(Number(s))) fail('Invalid numeric field');
    if (Math.abs(Number(s)) >= 1e12) fail('Amount is out of range');
    return s;
  }
  if (typeof v === 'number' && Number.isFinite(v)) {
    if (Math.abs(v) >= 1e12) fail('Amount is out of range');
    return String(v);
  }
  fail('Invalid numeric field');
}

function httpsUrl(v) {
  const s = text(v).trim();
  return /^https:\/\//i.test(s) ? s : null;
}

function stamp(v) {
  if (v == null || v === '') return null;
  const t = Date.parse(text(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function safeId(v) {
  const s = text(v);
  if (!s || s.length > 180 || /[\\/\0]/.test(s) || s === '.' || s === '..') return null;
  return s;
}

async function readJson(file) {
  try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
  catch { fail('Cannot read a required JSON file'); }
}

async function loadList(dir) {
  const root = await realpath(dir);
  let listPath;
  try { listPath = await realpath(resolve(root, 'list.json')); }
  catch { fail('Cannot read a required JSON file'); }
  if (relative(root, listPath) !== 'list.json') fail('Cannot read a required JSON file');
  const body = await readJson(listPath);
  if (!object(body) || body.ok !== true || !Array.isArray(body.list)) fail('List response was not ok');
  const seen = new Set();
  let invalid = 0;
  const items = [];
  for (const item of body.list) {
    const id = object(item) ? safeId(item.id) : null;
    if (!id || seen.has(id)) { invalid++; continue; }
    seen.add(id);
    items.push({ id, item });
  }
  let names = [];
  try { names = await readdir(resolve(root, 'records')); }
  catch { names = []; }
  const files = new Set(names.filter(name => name.endsWith('.json')));
  const extra = [...files].filter(name => !seen.has(name.slice(0, -5))).length;
  return { root, items, files, extra, invalid, listed: body.list.length };
}

async function loadRecord(root, id) {
  const name = id + '.json';
  const folder = resolve(root, 'records');
  let folderReal, fileReal;
  try {
    folderReal = await realpath(folder);
    fileReal = await realpath(resolve(folderReal, name));
  } catch { return null; }
  const rel = relative(folderReal, fileReal);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || rel !== name) fail('Record file is outside the snapshot folder');
  return readJson(fileReal);
}

function buildRow(id, item, loaded) {
  if (!object(loaded) || loaded.ok !== true || !object(loaded.record)) fail('Load response was not ok');
  const rec = loaded.record;
  const inputs = object(rec.inputs) ? rec.inputs : {};
  const summary = object(rec.summary) ? rec.summary : {};
  const pick = (left, right) => left != null && left !== '' ? left : right;
  return {
    legacy_id: id,
    company: text(pick(rec.company, item.company)) || null,
    job_name: text(pick(rec.jobname, item.job)),
    customer: text(pick(rec.customer, item.customer)),
    cost_date: text(rec.jobdate),
    fiscal_year: text(pick(rec.fiscalYear, item.fiscalYear)),
    product: text(pick(rec.pname, item.product)),
    qty: plainNumber(pick(item.qty, inputs.qty)),
    rate: plainNumber(pick(item.rate, inputs.rate)),
    sales: plainNumber(pick(item.sales, summary.sales)),
    total_cost: plainNumber(pick(item.totalCost, summary.totalCost)),
    net: plainNumber(pick(item.net, summary.net)),
    quote_url: httpsUrl(pick(item.quote, rec.quoteUrl)),
    state: { ...rec, legacy_id: id },
    at: stamp(item.timestamp),
  };
}

async function plan(dir) {
  const loaded = await loadList(dir);
  const rows = [];
  let missing = 0;
  for (const { id, item } of loaded.items) {
    if (!loaded.files.has(id + '.json')) { missing++; continue; }
    try { rows.push(buildRow(id, item, await loadRecord(loaded.root, id))); }
    catch (e) {
      if (!(e instanceof InputError)) throw e;
      if (e.message === 'Record file is outside the snapshot folder') throw e;
      loaded.invalid++;
    }
  }
  return {
    listed: loaded.listed,
    planned: rows.length,
    invalid: loaded.invalid,
    missing_record: missing,
    extra_files: loaded.extra,
    rows,
  };
}

const insertSql = `insert into public.erp_cost_reports
  (company, job_name, customer, cost_date, fiscal_year, product, qty, rate, sales, total_cost, net, quote_url, state, created_at, updated_at)
  values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb, coalesce($14::timestamptz, now()), coalesce($14::timestamptz, now()))`;

function usage() {
  fail('Usage: node cost_history_import.mjs FOLDER [--dry-run | --sql-out FILE]');
}

function parseArgs(argv) {
  const [folder, ...args] = argv;
  if (!folder) usage();
  let dry = false;
  let sqlOut = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') dry = true;
    else if (args[i] === '--sql-out') {
      const file = args[++i];
      if (!file || file.startsWith('--')) usage();
      sqlOut = file;
    } else usage();
  }
  if (dry && sqlOut) usage();
  return { folder, dry, sqlOut };
}

function dollarQuote(value) {
  const body = String(value);
  let tag;
  do { tag = 'q' + randomBytes(9).toString('hex'); }
  while (body.includes('$' + tag + '$'));
  return '$' + tag + '$' + body + '$' + tag + '$';
}

function sqlText(value) {
  return value == null ? 'null' : dollarQuote(value);
}

function sqlNum(value) {
  if (value == null) return 'null';
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) fail('Invalid numeric field');
  return value;
}

function sqlTime(value) {
  return value == null ? 'now()' : 'timestamptz ' + dollarQuote(value);
}

function sqlScript(rows) {
  const statements = rows.map(row => `insert into public.erp_cost_reports
  (company, job_name, customer, cost_date, fiscal_year, product, qty, rate, sales, total_cost, net, quote_url, state, created_by, created_at, updated_at)
select ${sqlText(row.company)}, ${sqlText(row.job_name)}, ${sqlText(row.customer)}, ${sqlText(row.cost_date)}, ${sqlText(row.fiscal_year)}, ${sqlText(row.product)}, ${sqlNum(row.qty)}, ${sqlNum(row.rate)}, ${sqlNum(row.sales)}, ${sqlNum(row.total_cost)}, ${sqlNum(row.net)}, ${sqlText(row.quote_url)}, ${dollarQuote(JSON.stringify(row.state))}::jsonb, null, ${sqlTime(row.at)}, ${sqlTime(row.at)}
where not exists (
  select 1 from public.erp_cost_reports
  where state->>'legacy_id' = ${dollarQuote(row.legacy_id)}
);`);
  return 'begin;\nselect pg_advisory_xact_lock(76221, 8);\n' + statements.join('\n') + '\ncommit;\n';
}

async function run() {
  const { folder, dry, sqlOut } = parseArgs(process.argv.slice(2));
  const planned = await plan(folder);
  const report = {
    mode: dry ? 'dry-run' : sqlOut ? 'sql-out' : 'committed',
    listed: planned.listed,
    planned: planned.planned,
    invalid: planned.invalid,
    missing_record: planned.missing_record,
    extra_files: planned.extra_files,
    skipped: 0,
    inserted: 0,
  };
  if (dry) { console.log(JSON.stringify(report)); return; }
  if (planned.invalid || planned.missing_record) fail('Snapshot is incomplete');
  if (sqlOut) {
    try { await writeFile(sqlOut, sqlScript(planned.rows)); }
    catch { fail('Cannot write the SQL file'); }
    report.inserted = planned.rows.length;
    console.log(JSON.stringify(report));
    return;
  }
  const connectionString = process.env.ERP_IMPORT_DATABASE_URL;
  if (!connectionString) fail('Set ERP_IMPORT_DATABASE_URL to a PostgreSQL connection string');
  let pg;
  try { pg = createRequire(resolve('package.json'))('pg'); }
  catch { fail('Install pg@8 in the invoking directory'); }
  const db = new pg.Client({ connectionString, application_name: 'erp_cost_history_import' });
  let open = false;
  try {
    await db.connect();
    await db.query('begin');
    open = true;
    await db.query('select pg_advisory_xact_lock(76221, 8)');
    for (const row of planned.rows) {
      const existing = await db.query(
        "select 1 from public.erp_cost_reports where state->>'legacy_id' = $1 limit 1",
        [row.legacy_id]
      );
      if (existing.rowCount) { report.skipped++; continue; }
      await db.query(insertSql, [
        row.company, row.job_name, row.customer, row.cost_date, row.fiscal_year, row.product,
        row.qty, row.rate, row.sales, row.total_cost, row.net, row.quote_url,
        JSON.stringify(row.state), row.at,
      ]);
      report.inserted++;
    }
    await db.query('commit');
    open = false;
    console.log(JSON.stringify(report));
  } catch (e) {
    if (open) await db.query('rollback').catch(() => {});
    const code = /^[A-Z0-9]{5}$/.test(e.code) ? e.code : 'connection failure';
    fail(e instanceof InputError ? e.message : code);
  } finally { await db.end().catch(() => {}); }
}

run().catch(e => {
  console.error(e instanceof InputError ? e.message : 'Could not read or validate the snapshot');
  process.exitCode = 1;
});
