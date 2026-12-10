// Offline acceptance test of supabase/import/budget_jobs_import.mjs. Creates a fresh, randomly authenticated
// PostgreSQL cluster on loopback, installs every migration and runs the generated SQL against fictional rows only.
// Run from a directory with embedded-postgres and pg@8 installed:  node <repo>/supabase/tests/budget_jobs_import.mjs
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { TABS, gridToRows, parseCSV, toProjects, toSql, readFolder } from '../import/budget_jobs_import.mjs';

const require = createRequire(resolve('package.json'));
const { default: Postgres } = await import(pathToFileURL(require.resolve('embedded-postgres')));
const { Client } = require('pg');
const repo = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'erp-bj-'));
const password = randomBytes(24).toString('hex');
const socket = createServer(); await new Promise((r) => socket.listen(0, '127.0.0.1', r));
const port = socket.address().port; await new Promise((r) => socket.close(r));
const server = new Postgres({ databaseDir: join(dir, 'cluster'), port, user: 'postgres', password, persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'listen_addresses=127.0.0.1'], onLog: () => {} });
const db = new Client({ host: '127.0.0.1', port, user: 'postgres', password, database: 'postgres' });
let passed = 0;
const ok = (label) => { passed++; console.log('PASS ' + label); };
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params = []) => (await rows(sql, params))[0];

// the two fictional tabs; edit(text) changes one of them to play a newer sheet
const fixture = Object.fromEntries(await Promise.all(TABS.filter((t) => !t.optional).map(async (t) => [t.tab, await readFile(join(repo, 'supabase/import/fixtures/budget-jobs', t.file), 'utf8')])));
function sheet(edit = {}) {
  const jobs = [], listed = {};
  for (const t of TABS.filter((x) => !x.optional)) {
    const list = gridToRows(parseCSV((edit[t.tab] || ((x) => x))(fixture[t.tab])), { tab: t.tab });
    listed[t.tab] = list.length; jobs.push(...list);
  }
  return { rows: jobs, listed, missing: [], ...toProjects(jobs) };
}
/** Runs the SQL of a sheet; → the report as { what: { n, detail } }. A failure rolls back and is thrown. */
async function run(s, options) {
  let result;
  try { result = await db.query(toSql(s, options)); } catch (e) { await db.query('rollback').catch(() => {}); throw e; }
  const report = result.at(-1).rows;
  return Object.fromEntries(report.map((r) => [r.what, { n: r.n, detail: r.detail }]));
}
const without = (subject) => (text) => { const out = text.split('\n').filter((l) => !l.includes(',' + subject + ',')); assert.equal(out.length, text.split('\n').length - 1, subject); return out.join('\n'); };
const replace = (a, b) => (text) => { assert.ok(text.includes(a), a); return text.replace(a, b); };
const both = (...fs) => (text) => fs.reduce((t, f) => f(t), text);
const snapshot = () => rows(`select * from public.erp_projects order by code`);
const N = (r, what) => r[what]?.n;

try {
  await server.initialise(); await server.start(); await db.connect();
  await db.query(`create role authenticated; create role anon; create role service_role bypassrls;
  create schema auth; create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
  grant usage on schema auth to authenticated; create schema extensions; create extension pgcrypto schema extensions;
  create function public.set_updated_at() returns trigger language plpgsql as $$begin new.updated_at:=clock_timestamp();return new;end$$;
  create table public.tasks(id uuid primary key, category_id uuid, start_date date); create table public.categories(id uuid primary key);
  create schema storage; create table storage.buckets(id text primary key,name text,public boolean);
  create table storage.objects(id uuid default gen_random_uuid() primary key,bucket_id text,name text,updated_at timestamptz default now());
  alter table storage.objects enable row level security; grant usage on schema storage to authenticated;
  grant select,update,delete,insert on storage.objects to authenticated;
  grant usage on schema public to service_role;`);
  const all = (await readdir(join(repo, 'supabase/migrations'))).filter((f) => /^00\d\d_.*\.sql$/.test(f)).sort();
  const stageMigration = '0038_project_sheet_stage.sql';
  for (const name of all.filter((f) => f !== stageMigration)) {
    try { await db.query(await readFile(join(repo, 'supabase/migrations', name), 'utf8')); } catch (e) { await db.query('rollback').catch(() => {}); console.log('SETUP ' + name + ' failed: ' + e.message); throw e; }
  }
  const codes = (await rows(`select code from public.erp_company order by id`)).map((r) => r.code);
  for (const code of ['SEI', 'BDS', 'SH', 'SWE']) assert.ok(codes.includes(code), 'company ' + code + ' is seeded by the migrations');
  const company = Object.fromEntries((await rows(`select id, code from public.erp_company`)).map((r) => [r.code, r.id]));

  // ---------------------------------------------------------------- what the old bidding import left behind
  for (let i = 1; i <= 3; i++) {
    const bid = (await one(`insert into public.erp_bids (fiscal_year_label, dept_code, job_title, total, winner, source_ref)
      values ('70', 'TEST', $1, 1000, 'SEI', $2) returning id`, ['TEST-OLD bid ' + i, 'sheet:old' + i])).id;
    const project = (await one(`insert into public.erp_projects (code, name, company_id, status, bid_result, contract_value, source_ref, bid_id)
      values ($1, $2, 1, 'planning', 'won', 1000, $3, $4) returning id`, ['TEST-OLD-' + i, 'TEST-OLD project ' + i, 'sheet:old' + i, bid])).id;
    await db.query(`update public.erp_bids set project_id = $1 where id = $2`, [project, bid]);
  }
  // a project made by hand in the ERP: never touched; it holds a job number the sheet also names
  const hand = (await one(`insert into public.erp_projects (code, name, company_id, job_no) values ('TEST-HAND', 'TEST-HAND project', 1, 'SE69011') returning id`)).id;
  await db.query(`insert into public.erp_milestones (project_id, seq, title) values ($1, 1, 'TEST-HAND milestone')`, [hand]);
  // a row of the income register that names a job number of the sheet: it links itself to the project (0028)
  const income = (await one(`insert into public.erp_income_jobs (company_id, item, status, job_no) values (1, 'TEST income', 'ยังไม่ได้รับเงิน', 'SE69009') returning id`)).id;
  const first = sheet();
  assert.equal(first.listed['69'], 12); assert.equal(first.listed['70'], 8);

  // ---------------------------------------------------------------- 1. the guard
  const oldOne = (await one(`select id from public.erp_projects where code = 'TEST-OLD-2'`)).id;
  const before = await snapshot();
  for (const [what, add, remove] of [
    ['milestone', `insert into public.erp_milestones (project_id, seq, title) values ('${oldOne}', 1, 'TEST guard')`, `delete from public.erp_milestones where title = 'TEST guard'`],
    ['letter of guarantee', `insert into public.erp_guarantees (company_code, subject, project_id) values ('SEI', 'TEST guard', '${oldOne}')`, `delete from public.erp_guarantees where subject = 'TEST guard'`],
    ['expense', `insert into public.erp_expenses (description, project_id, company_id) values ('TEST guard', '${oldOne}', 1)`, `delete from public.erp_expenses where description = 'TEST guard'`],
    ['drive folder', `update public.erp_projects set drive_folder_url = 'https://drive.google.com/drive/folders/TESTTESTTESTTEST' where id = '${oldOne}'`, `update public.erp_projects set drive_folder_url = null where id = '${oldOne}'`],
    ['job number', `update public.erp_projects set job_no = 'TT69999' where id = '${oldOne}'`, `update public.erp_projects set job_no = '' where id = '${oldOne}'`],
  ]) {
    await db.query(add);
    const seen = await snapshot();
    await assert.rejects(run(first), (e) => /old bidding import are in use/.test(e.message) && e.message.includes('TEST-OLD-2 (' + what + ')'), what);
    assert.deepEqual(await snapshot(), seen, what + ': nothing changed');
    assert.equal((await one(`select count(*)::int n from public.erp_bids`)).n, 3);
    await db.query(remove);
  }
  await db.query(`update public.erp_projects set updated_at = $1 where id = $2`, [before.find((p) => p.id === oldOne).updated_at, oldOne]);
  ok('guard: an old bidding project with a milestone, guarantee, expense, Drive folder or job number stops the import; nothing changes');

  // ---------------------------------------------------------------- 2. first run
  const r1 = await run(first);
  assert.equal(N(r1, 'erp_bids rows removed'), 3);
  assert.equal(N(r1, 'projects of the old bidding import removed'), 3);
  assert.equal(N(r1, 'projects added'), 20);
  assert.equal(N(r1, 'projects updated from the sheet'), 0);
  assert.equal(N(r1, 'projects of this import now'), 20);
  assert.equal(N(r1, 'sheet stage NOT stored: migration 0038 is not in'), 0);
  assert.equal(N(r1, 'job number already used by another project: not linked'), 1);
  assert.equal((await one(`select count(*)::int n from public.erp_bids`)).n, 0);
  assert.equal((await one(`select count(*)::int n from public.erp_projects where code like 'TEST-OLD%'`)).n, 0);
  assert.deepEqual(await one(`select name, job_no from public.erp_projects where id = $1`, [hand]), { name: 'TEST-HAND project', job_no: 'SE69011' });
  const got = await rows(`select * from public.erp_projects where source_ref like 'budget-jobs:%' order by created_at`);
  assert.equal(got.length, 20);
  assert.equal(new Set(got.map((p) => p.code)).size, 20);
  assert.ok(got.every((p) => /^PJ-\d{4}-\d{4}$/.test(p.code) && p.bid_id === null && p.winner === '' && p.updated_by === null));
  const byName = (tab, name) => got.find((p) => p.source_ref.startsWith(`budget-jobs:${tab}:`) && p.name.startsWith(name + ' (') || p.source_ref.startsWith(`budget-jobs:${tab}:`) && p.name === name);
  const tally = (list, keyOf) => list.reduce((o, p) => ({ ...o, [keyOf(p)]: (o[keyOf(p)] || 0) + 1 }), {});
  assert.deepEqual(tally(got, (p) => `${p.status}/${p.bid_result}`), { 'planning/null': 11, 'active/won': 6, 'done/won': 3 });
  const j4 = byName('69', 'งานตัวอย่าง 4'), j1 = byName('69', 'งานตัวอย่าง 1'), j11 = byName('69', 'งานตัวอย่าง 11'), j9 = byName('69', 'งานตัวอย่าง 9');
  // the winning price is the contract value when the sheet has one, else the budget total; nothing is recalculated
  assert.deepEqual([j4.contract_value, j4.unit_price, j4.quantity, j4.company_id, j4.status, j4.bid_result], ['19800.00', '4000.00', '5.00', company.SEI, 'active', 'won']);
  assert.ok(j4.note.includes('งบประมาณรวม: 20,000') && j4.note.includes('ราคาที่ชนะ: 19,800.00') && j4.note.includes('อัตราค่าปรับ: 0.2%') && j4.note.includes('ค่าปรับวันละ: 400'));
  assert.deepEqual([j1.contract_value, j1.end_date && j1.end_date.toLocaleDateString('sv'), j1.fiscal_year_label, j1.fiscal_year, j1.budget_source, j1.dept_code, j1.dept_name, j1.product, j1.company_id, j1.job_no],
    ['2000.00', '2026-12-11', '69', 69, '', 'กรมตัวอย่าง ข', 'กองตัวอย่าง 1', 'BrandX', company.SWE, 'SE69001']);
  // tab 70 names the same job numbers: the row furthest along keeps one, the other says so in its note
  const t70 = byName('70', 'งานตัวอย่าง 1');
  assert.deepEqual([t70.job_no, t70.fiscal_year_label, t70.fiscal_year, t70.budget_source], ['', '70 / งบกองทุน', 70, 'งบกองทุน']);
  assert.ok(t70.note.includes('JOB ตามชีต: SE69001') && t70.note.includes('เลขที่ใบเสนอราคา: SEI QT-EX-1'));
  assert.deepEqual(tally(got.filter((p) => p.fiscal_year === 70), (p) => p.fiscal_year_label), { '70 / งบกองทุน': 2, '70 / Bidding': 2, '70 / งบเอกชน': 2, 70: 2 });
  // SE69011 belongs to the hand-made project: the sheet row is imported without it
  assert.equal(j11.job_no, ''); assert.ok(j11.note.includes('เลขนี้ใช้กับโครงการ TEST-HAND อยู่แล้ว'));
  assert.equal(j9.runner_up, 'BDS'); assert.equal(j9.job_no, 'SE69009');
  assert.deepEqual(await one(`select project_id, project_linked_by_job from public.erp_income_jobs where id = $1`, [income]), { project_id: j9.id, project_linked_by_job: true });
  // the list of the ERP shows the newest first: the last row of the last tab is on top, numbers follow the sheet
  assert.equal(got.at(-1).name, 'งานตัวอย่าง 8'); assert.ok(got.at(-1).source_ref.startsWith('budget-jobs:70:'));
  assert.deepEqual(got.map((p) => p.code), [...got.map((p) => p.code)].sort());
  ok('first run: 3 old projects and 3 erp_bids rows gone, 20 projects in, fields as in the sheet, hand-made project untouched');

  // ---------------------------------------------------------------- 3. the same file again
  const s1 = await snapshot();
  const r2 = await run(first);
  assert.deepEqual([N(r2, 'projects added'), N(r2, 'projects updated from the sheet'), N(r2, 'left the sheet: removed'), N(r2, 'projects of this import now')], [0, 0, 0, 20]);
  assert.deepEqual(await snapshot(), s1);
  ok('second run of the same file: nothing added, updated or removed; every row identical (also updated_at)');

  // ---------------------------------------------------------------- 4. a newer sheet
  // job 2: budget corrected and the contract end added to its subject → the same project, updated
  // job 5: moved from "รอส่งของ" to "รับเงินแล้ว" → the same project, new status
  // job 12 left the sheet (unused → removed) · job 10 left the sheet but has a milestone → kept and reported
  // job 9 left the sheet; only the income register pointed at it by job number → removed, the row is unlinked
  const j10 = byName('69', 'งานตัวอย่าง 10'), j2 = byName('69', 'งานตัวอย่าง 2'), j5 = byName('69', 'งานตัวอย่าง 5'), j12 = byName('69', 'งานตัวอย่าง 12');
  await db.query(`insert into public.erp_milestones (project_id, seq, title) values ($1, 1, 'TEST kept')`, [j10.id]);
  const line5 = fixture['69'].split('\n').find((l) => l.includes(',งานตัวอย่าง 5 '));
  const newer = sheet({ 69: both(
    replace('งานตัวอย่าง 2,,3,,,"2,000","6,000"', 'งานตัวอย่าง 2 (หมดสญ. 5 มค 70),,3,,,"2,000","6,500"'),
    without('งานตัวอย่าง 12'), without('งานตัวอย่าง 10'), without('งานตัวอย่าง 9 (หมดสญ. 19 ธค 69)'),
    (text) => text.replace(line5 + '\n', '').replace(',รับเงินแล้ว,', ',รับเงินแล้ว,').replace(/(\n[^\n]*,รับเงินแล้ว,[^\n]*\n)/, '$1' + line5 + '\n')) });
  assert.equal(newer.listed['69'], 9);
  const r3 = await run(newer);
  assert.deepEqual([N(r3, 'projects added'), N(r3, 'projects updated from the sheet'), N(r3, 'left the sheet: removed'), N(r3, 'left the sheet but in use: kept'), N(r3, 'projects of this import now')], [0, 2, 2, 1, 18]);
  assert.equal(r3['left the sheet but in use: kept'].detail, `${j10.code} (milestone)`);
  const p2 = await one(`select * from public.erp_projects where id = $1`, [j2.id]);
  assert.deepEqual([p2.code, p2.name, p2.contract_value, p2.end_date.toLocaleDateString('sv'), p2.updated_by], [j2.code, 'งานตัวอย่าง 2 (หมดสญ. 5 มค 70)', '6500.00', '2027-01-05', null]);
  const p5 = await one(`select code, status, bid_result, job_no from public.erp_projects where id = $1`, [j5.id]);
  assert.deepEqual(p5, { code: j5.code, status: 'done', bid_result: 'won', job_no: 'SE69005' });
  assert.equal((await one(`select count(*)::int n from public.erp_projects where id = any($1)`, [[j12.id, j9.id]])).n, 0);
  assert.equal((await one(`select count(*)::int n from public.erp_projects where id = $1`, [j10.id])).n, 1);
  assert.deepEqual(await one(`select project_id, project_linked_by_job from public.erp_income_jobs where id = $1`, [income]), { project_id: null, project_linked_by_job: false });
  const s3 = await snapshot();
  const r4 = await run(newer);
  assert.deepEqual([N(r4, 'projects added'), N(r4, 'projects updated from the sheet'), N(r4, 'left the sheet: removed'), N(r4, 'left the sheet but in use: kept')], [0, 0, 0, 1]);
  assert.deepEqual(await snapshot(), s3);
  ok('newer sheet: changed rows updated in place (same project number), removed rows gone, a row in use kept and reported; stable on a second run');

  // ---------------------------------------------------------------- 5. what people did in the ERP
  const person = randomUUID(), boss = randomUUID();
  await db.query(`insert into auth.users(id) values ($1), ($2)`, [person, boss]);
  await db.query(`select public.erp_auth_create($1,$2,$3,$4,$5,$6,$7)`, ['TEST-BOSS', '7350', 'admin', boss, 'boss@x.invalid', 'hidden', true]);
  await db.query(`select public.erp_auth_create($1,$2,$3,$4,$5,$6,$7)`, ['TEST-STAFF', '4821', 'staff', person, 'staff@x.invalid', 'hidden2', false]);
  const customer = (await one(`insert into public.erp_customers (name) values ('TEST customer') returning id`)).id;
  const j3 = byName('69', 'งานตัวอย่าง 3'), j6 = byName('69', 'งานตัวอย่าง 6');
  await db.query(`select set_config('test.uid', $1, false)`, [person]);
  await db.query(`update public.erp_projects set name = 'TEST retyped', customer_id = $2, start_date = '2026-10-01' where id = $1`, [j3.id, customer]);
  await db.query(`select set_config('test.uid', '', false)`);
  assert.ok((await one(`select updated_by from public.erp_projects where id = $1`, [j3.id])).updated_by);
  // an expense of company SWE on job 6, whose sheet company then changes: the project keeps its company
  await db.query(`insert into public.erp_expenses (description, project_id, company_id) values ('TEST expense', $1, $2)`, [j6.id, j6.company_id]);
  const moved = { ...newer, projects: newer.projects.map((p) => (p.source_ref === j6.source_ref ? { ...p, company: 'SEI' } : p)) };
  assert.notEqual(j6.company_id, company.SEI);
  const kept = await run(moved, { keepEdited: true });
  assert.equal(N(kept, 'changed in the ERP by a person: left alone (--keep-edited)'), 1);
  assert.equal((await one(`select name from public.erp_projects where id = $1`, [j3.id])).name, 'TEST retyped');
  assert.equal((await one(`select company_id from public.erp_projects where id = $1`, [j6.id])).company_id, j6.company_id);
  assert.equal(N(kept, 'projects updated from the sheet'), 0);
  const r5 = await run(moved);
  assert.equal(N(r5, 'projects updated from the sheet'), 1);
  const p3 = await one(`select name, customer_id, start_date, updated_by from public.erp_projects where id = $1`, [j3.id]);
  assert.equal(p3.name, j3.name); assert.equal(p3.customer_id, customer); assert.equal(p3.start_date.toLocaleDateString('sv'), '2026-10-01'); assert.ok(p3.updated_by);
  ok('a project edited in the ERP: the sheet wins for its own columns, customer and start date stay; --keep-edited leaves it alone; company kept while an expense exists');

  // ---------------------------------------------------------------- 6. the stage of the sheet (migration 0038)
  const m38 = await readFile(join(repo, 'supabase/migrations', stageMigration), 'utf8');
  await db.query(m38); await db.query(m38);
  const s6 = await snapshot();
  assert.ok(s6.every((p) => p.sheet_stage === null));
  const r6 = await run(newer);
  assert.equal(N(r6, 'sheet stage stored (migration 0038)'), 1);
  assert.deepEqual(tally(await rows(`select sheet_stage from public.erp_projects where source_ref like 'budget-jobs:%'`), (p) => p.sheet_stage),
    { not_submitted: 9, awaiting_result: 2, awaiting_delivery: 2, delivered: 2, paid: 2, null: 1 });
  assert.equal((await one(`select sheet_stage from public.erp_projects where id = $1`, [hand])).sheet_stage, null);
  const s7 = await snapshot();
  await run(newer);
  assert.deepEqual(await snapshot(), s7);
  await assert.rejects(db.query(`update public.erp_projects set sheet_stage = 'x' where id = $1`, [hand]), /erp_projects_sheet_stage_check/);
  ok('0038 runs twice; after it the import stores the stage of the sheet and stays stable on a second run');

  // ---------------------------------------------------------------- 7. optional: another folder (counts only)
  // BUDGET_JOBS_FOLDER=<folder with tab69.csv and tab70.csv>: a rehearsal of that sheet on this throwaway database.
  if (process.env.BUDGET_JOBS_FOLDER) {
    const real = readFolder(resolve(process.env.BUDGET_JOBS_FOLDER));
    assert.deepEqual(real.missing, []);
    const ra = await run(real);
    const count = (await one(`select count(*)::int n, count(distinct code)::int codes, count(*) filter (where job_no <> '')::int jobs from public.erp_projects where source_ref like 'budget-jobs:%'`));
    const inSheet = real.projects.length;
    const keptOld = N(ra, 'left the sheet but in use: kept');
    assert.equal(count.n, inSheet + keptOld);
    const sa = await snapshot();
    const rb = await run(real);
    assert.deepEqual([N(rb, 'projects added'), N(rb, 'projects updated from the sheet'), N(rb, 'left the sheet: removed')], [0, 0, 0]);
    assert.deepEqual(await snapshot(), sa);
    ok(`folder of BUDGET_JOBS_FOLDER: ${inSheet} jobs in, ${count.jobs} with a job number, ${N(ra, 'projects added')} added on the first run; a second run changes nothing`);
  }

  console.log(passed + ' groups passed');
} finally {
  await db.end().catch(() => {});
  await server.stop().catch(() => {});
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
