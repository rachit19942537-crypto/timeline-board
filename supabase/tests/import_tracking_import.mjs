// Offline acceptance test of migration 0041 and supabase/import/import_tracking_import.mjs. Creates a fresh, randomly
// authenticated PostgreSQL cluster on loopback, installs every migration and runs the generated SQL against fictional
// rows only. Run from a directory with embedded-postgres and pg@8 installed:
//   node <repo>/supabase/tests/import_tracking_import.mjs
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { readSheet, toSql } from '../import/import_tracking_import.mjs';

const require = createRequire(resolve('package.json'));
const { default: Postgres } = await import(pathToFileURL(require.resolve('embedded-postgres')));
const { Client } = require('pg');
const repo = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'erp-it-'));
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
const day = (d) => (d ? d.toLocaleDateString('sv') : null);

const fixture = await readFile(join(repo, 'supabase/import/fixtures/import-tracking/tracking.csv'), 'utf8');
const sheet = (edit = (x) => x) => readSheet(edit(fixture));
/** Runs the SQL of a sheet; → the report as { what: n }. A failure rolls back and is thrown. */
async function run(s) {
  let result;
  try { result = await db.query(toSql(s)); } catch (e) { await db.query('rollback').catch(() => {}); throw e; }
  return Object.fromEntries(result.at(-1).rows.map((r) => [r.what, r.n]));
}
const replace = (a, b) => (text) => { assert.ok(text.includes(a), a); return text.replace(a, b); };
const without = (product) => (text) => { const out = text.split('\n').filter((l) => !l.includes(',' + product + ',')); assert.equal(out.length, text.split('\n').length - 1, product); return out.join('\n'); };
const both = (...fs) => (text) => fs.reduce((t, f) => f(t), text);
const snapshot = async () => ({ jobs: await rows(`select * from public.erp_import_jobs order by id`), links: await rows(`select * from public.erp_import_job_pos order by id`) });
const job = (product) => one(`select * from public.erp_import_jobs where product = $1`, [product]);
const linksOf = async (product) => (await rows(`select o.doc_no from public.erp_import_job_pos l join public.erp_purchase_orders o on o.id = l.po_id
  join public.erp_import_jobs j on j.id = l.job_id where j.product = $1 order by o.doc_no`, [product])).map((r) => r.doc_no);
/** Runs fn as a signed-in account (role authenticated, auth.uid() = uid); uid null = signed out (anon). */
async function as(uid, fn) {
  await db.query(uid ? 'set role authenticated' : 'set role anon');
  await db.query(`select set_config('test.uid', $1, false)`, [uid || '']);
  try { return await fn(); } finally { await db.query('reset role'); await db.query(`select set_config('test.uid', '', false)`); }
}
const denied = (promise, label) => assert.rejects(promise, (e) => e.code === '42501' || /not_allowed/.test(e.message), label);
const R = {
  now: 'jobs of this import now', added: 'jobs added', updated: 'jobs updated from the sheet', kept: 'changed in the ERP by a person: left alone',
  linked: 'purchase orders linked now (number in the note = exactly one live order)', linkedAll: 'purchase orders linked to their job (now or before)',
  none: 'PO number in a note, no such purchase order: not linked', many: 'PO number in a note, more than one purchase order has it: not linked',
  other: 'PO number in a note, order already belongs to another job: not linked',
};

try {
  await server.initialise(); await server.start(); await db.connect();
  await db.query(`create role authenticated; create role anon; create role service_role bypassrls;
  create schema auth; create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
  grant usage on schema auth to authenticated, anon; create schema extensions; create extension pgcrypto schema extensions;
  create function public.set_updated_at() returns trigger language plpgsql as $$begin new.updated_at:=clock_timestamp();return new;end$$;
  create table public.tasks(id uuid primary key, category_id uuid, start_date date); create table public.categories(id uuid primary key);
  create schema storage; create table storage.buckets(id text primary key,name text,public boolean);
  create table storage.objects(id uuid default gen_random_uuid() primary key,bucket_id text,name text,updated_at timestamptz default now());
  alter table storage.objects enable row level security; grant usage on schema storage to authenticated;
  grant select,update,delete,insert on storage.objects to authenticated;
  grant usage on schema public to service_role, authenticated, anon;`);
  const all = (await readdir(join(repo, 'supabase/migrations'))).filter((f) => /^00\d\d_.*\.sql$/.test(f)).sort();
  assert.equal(all.at(-1), '0041_import_tracking.sql');
  for (const name of all) {
    try { await db.query(await readFile(join(repo, 'supabase/migrations', name), 'utf8')); } catch (e) { await db.query('rollback').catch(() => {}); console.log('SETUP ' + name + ' failed: ' + e.message); throw e; }
  }
  // Supabase gives service_role every table of public by default; this bare cluster does not
  await db.query(`grant select on public.erp_purchase_orders to service_role`);
  // 0041 again: every statement is repeatable
  await db.query(await readFile(join(repo, 'supabase/migrations', all.at(-1)), 'utf8'));
  ok('0041 installs after every other migration, and a second time');

  // ---------------------------------------------------------------- purchase orders of the ERP (fictional)
  const companies = (await rows(`select id from public.erp_company order by id limit 2`)).map((r) => r.id);
  assert.equal(companies.length, 2);
  const supplier = (await one(`insert into public.erp_suppliers (name) values ('TEST supplier') returning id`)).id;
  const po = async (doc, company, extra = {}) => (await one(`insert into public.erp_purchase_orders (doc_no, supplier_id, company_id, status, currency, exchange_rate, total, purchase_type)
    values ($1, $2, $3, $4, $5, $6, $7, 'import') returning id`, [doc, supplier, company, extra.status || 'ordered', extra.currency || 'USD', extra.rate ?? 35, extra.total ?? 1000])).id;
  await db.query(`select set_config('erp.doc_save', '1', false)`); // documents are written by erp_save_document only (0006)
  const x1 = await po('X2026-01', companies[0]);
  await po('x2025-07', companies[0]);                              // the note writes it in capitals: still the same number
  await po('X2025-08', companies[0], { status: 'cancelled' });     // cancelled: not a live order
  const trashed = await po('X2026-02', companies[0]);              // in the trash: not a live order
  await db.query(`update public.erp_purchase_orders set deleted_at = now() where id = $1`, [trashed]);
  await po('DUP-01', companies[0]); await po('DUP-01', companies[1]); // the same number in two companies: ambiguous
  await db.query(`select set_config('erp.doc_save', '', false)`);
  const poCount = (await one(`select count(*)::int n from public.erp_purchase_orders`)).n;

  // ---------------------------------------------------------------- 1. first run
  const first = sheet();
  assert.equal(first.listed, 12);
  const r1 = await run(first);
  assert.deepEqual([r1[R.now], r1[R.added], r1[R.updated], r1[R.kept]], [12, 12, 0, 0]);
  assert.deepEqual([r1[R.linked], r1[R.linkedAll], r1[R.none], r1[R.many], r1[R.other]], [2, 2, 3, 1, 1]);
  const got = await rows(`select * from public.erp_import_jobs order by created_at, id`);
  assert.equal(got.length, 12);
  assert.ok(got.every((j) => j.updated_by === null && j.created_by === null && j.deleted_at === null && /^import-tracking:[0-9a-f]{40}$/.test(j.source_ref)));
  const tally = (list, keyOf) => list.reduce((o, p) => ({ ...o, [keyOf(p)]: (o[keyOf(p)] || 0) + 1 }), {});
  assert.deepEqual(tally(got, (j) => (j.state === 'active' ? j.step : j.state)), { 1: 1, 2: 1, 4: 1, 5: 1, 8: 1, 9: 1, 10: 1, 11: 1, cancelled: 2, unconfirmed: 2 });
  const probe = await job('Depth probe 100 m x2');
  assert.deepEqual([probe.ref_no, probe.maker, probe.job_no, probe.state, probe.step, probe.next_action, probe.owner_name, day(probe.next_date), probe.contract_due, probe.tracking, probe.note, day(probe.sheet_updated)],
    ['INV 900001', 'Acme Sensors Ltd', 'JS99001', 'active', 9, 'รอเลข AWB จากผู้ผลิต', 'สมชาย', '2026-03-01', null, 'DHL 1234567890', 'PO X2026-01 | มัดจำ USD 1000 ชำระแล้ว', '2026-02-25']);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => day(probe[`step${n}_date`])), [null, '2026-01-05', null, '2026-01-20', '2026-01-22', '2026-02-10', null, '2026-02-20', '2026-02-25', null, null]);
  const cable = await job('Cable set');
  assert.deepEqual([cable.state, cable.step, cable.cancel_reason, day(cable.step2_date)], ['cancelled', null, 'ผู้ผลิตไม่มีสินค้านี้', '2026-02-01']);
  assert.equal(day((await job('Mounting kit')).step10_date), '2026-02-16');
  const gnss = await job('GNSS antenna GA-1');
  assert.deepEqual([gnss.next_date, gnss.note], [null, 'PO Z-404 | โอนแล้วรอสลิป | วันนัดถัดไป ตามชีต: เร็วๆ นี้']);
  // links: exactly one live order with that number, and only for the first job that names it
  assert.deepEqual(await linksOf('Depth probe 100 m x2'), ['X2026-01']);
  assert.deepEqual(await linksOf('Spare battery pack x10'), ['x2025-07']);
  assert.deepEqual(await linksOf('Data logger DL-3, 8 ch'), []);
  assert.deepEqual(await linksOf('Mounting kit'), []);
  assert.deepEqual(await linksOf('Echo sounder ES-1'), []);
  assert.equal((await one(`select count(*)::int n from public.erp_import_job_pos`)).n, 2);
  assert.equal((await one(`select count(*)::int n from public.erp_purchase_orders`)).n, poCount);
  ok('first run: 12 jobs in as written in the sheet; 2 orders linked, 3 numbers not found, 1 ambiguous, 1 already with another job');

  // ---------------------------------------------------------------- 2. the same file again
  const s1 = await snapshot();
  const r2 = await run(first);
  assert.deepEqual([r2[R.now], r2[R.added], r2[R.updated], r2[R.kept], r2[R.linked], r2[R.linkedAll]], [12, 0, 0, 0, 0, 2]);
  assert.deepEqual(await snapshot(), s1);
  ok('second run of the same file: nothing added, updated or linked; every row identical (also updated_at)');

  // ---------------------------------------------------------------- 3. a newer sheet
  // Flow meter moved on to step 3 · Tripod set left the sheet (stays in the ERP) · a new row
  const newer = sheet(both(
    replace(',Blue River GmbH,Flow meter (ขอราคา),,2 ขอใบเสนอราคา,,2026-02-01,,', ',Blue River GmbH,Flow meter (ขอราคา),,3 ขอหนังสือตัวแทน,,2026-02-01,2026-03-05,'),
    without('Tripod set'),
    (text) => text + ',TEST Maker,TEST new row,,1 รับคำขอจากกลุ่ม Quo,2026-03-20,,,,,,,,,,,,,,,,,2026-03-20\n'));
  assert.equal(newer.listed, 12);
  const r3 = await run(newer);
  assert.deepEqual([r3[R.now], r3[R.added], r3[R.updated], r3[R.kept], r3[R.linked]], [13, 1, 1, 0, 0]);
  const flow = await job('Flow meter (ขอราคา)');
  assert.deepEqual([flow.step, day(flow.step2_date), day(flow.step3_date), flow.updated_by], [3, '2026-02-01', '2026-03-05', null]);
  assert.equal((await job('Tripod set')).state, 'cancelled');
  const s3 = await snapshot();
  const r4 = await run(newer);
  assert.deepEqual([r4[R.added], r4[R.updated], r4[R.linked]], [0, 0, 0]);
  assert.deepEqual(await snapshot(), s3);
  ok('newer sheet: a changed row is updated, a new row added, a row that left the sheet stays; stable on a second run');

  // ---------------------------------------------------------------- 4. accounts and rights
  const boss = randomUUID(), staff = randomUUID(), viewer = randomUUID(), sales = randomUUID(), hidden = randomUUID();
  await db.query(`insert into auth.users(id) values ($1), ($2), ($3), ($4), ($5)`, [boss, staff, viewer, sales, hidden]);
  const account = (name, pin, role, id, admin = false) => db.query(`select public.erp_auth_create($1,$2,$3,$4,$5,$6,$7)`, [name, pin, role, id, name.toLowerCase() + '@x.invalid', 'hidden-' + name, admin]);
  await account('TEST-BOSS', '7350', 'admin', boss, true);
  await account('TEST-STAFF', '4821', 'staff', staff);
  await account('TEST-VIEWER', '5937', 'viewer', viewer);
  await account('TEST-SALES', '6248', 'staff', sales);
  await account('TEST-HIDDEN', '8153', 'manager', hidden);
  await db.query(`update public.erp_users set menu_groups = array['sales'] where auth_user_id = $1`, [sales]);
  await db.query(`update public.erp_users set menu_hidden = array['purchase/tracking'] where auth_user_id = $1`, [hidden]);
  const staffId = (await one(`select id from public.erp_users where auth_user_id = $1`, [staff])).id;
  const count = () => one(`select count(*)::int n from public.erp_import_jobs`).then((r) => r.n);
  const move = (id, to, date = null, reason = '', expected = null) => one(`select * from public.erp_import_job_move($1, $2, $3, $4, $5)`, [id, to, date, reason, expected]);

  // who reads
  assert.equal(await as(viewer, count), 13);
  assert.equal(await as(staff, count), 13);
  assert.equal(await as(sales, count), 0);   // no purchase group
  assert.equal(await as(hidden, count), 0);  // the page is hidden for this account
  await denied(as(null, count), 'signed out');
  assert.equal(await as(sales, () => one(`select count(*)::int n from public.erp_import_job_pos`).then((r) => r.n)), 0);
  // who writes
  const insertJob = () => one(`insert into public.erp_import_jobs (product, maker, state, step) values ('TEST typed', 'TEST Maker', 'active', 4) returning *`);
  await denied(as(viewer, insertJob), 'viewer adds');
  await denied(as(sales, insertJob), 'no purchase group adds');
  await denied(as(hidden, insertJob), 'hidden page adds');
  assert.equal((await as(viewer, () => db.query(`update public.erp_import_jobs set note = 'x' where product = 'Cable set'`))).rowCount, 0);
  assert.equal((await as(sales, () => db.query(`update public.erp_import_jobs set note = 'x' where product = 'Cable set'`))).rowCount, 0);
  await denied(as(viewer, () => move(probe.id, '10')), 'viewer moves');
  await denied(as(sales, () => move(probe.id, '10')), 'no purchase group moves');
  await denied(as(hidden, () => move(probe.id, '10')), 'hidden page moves');
  await denied(as(null, () => move(probe.id, '10')), 'signed out moves');
  await denied(as(viewer, () => db.query(`insert into public.erp_import_job_pos (job_id, po_id) values ($1, $2)`, [cable.id, trashed])), 'viewer links');
  assert.equal((await as(viewer, () => db.query(`delete from public.erp_import_job_pos where po_id = $1`, [x1]))).rowCount, 0);
  assert.deepEqual(await snapshot(), s3);
  ok('rights: purchase group reads; viewer, another group, a hidden page and a signed-out visitor change nothing');

  // ---------------------------------------------------------------- 5. what a person does
  const today = day((await one(`select (now() at time zone 'Asia/Bangkok')::date d`)).d);
  const typed = await as(staff, insertJob);
  assert.deepEqual([typed.state, typed.step, day(typed.step4_date), typed.created_by, typed.updated_by, typed.source_ref], ['active', 4, today, staffId, staffId, null]);
  // the step of a job changes through the function only
  await denied(as(staff, () => db.query(`update public.erp_import_jobs set step = 5 where id = $1`, [typed.id])), 'step by update');
  await denied(as(staff, () => db.query(`update public.erp_import_jobs set state = 'cancelled', cancel_reason = 'x' where id = $1`, [typed.id])), 'state by update');
  await denied(as(staff, () => db.query(`delete from public.erp_import_jobs where id = $1`, [typed.id])), 'hard delete');
  let m = await as(staff, () => move(typed.id, '5'));
  assert.deepEqual([m.state, m.step, day(m.step5_date), day(m.step4_date), m.step_changed_by, m.updated_by], ['active', 5, today, today, staffId, staffId]);
  m = await as(staff, () => move(typed.id, '8', '2026-04-01'));                        // forward, skipping 6 and 7, with a date
  assert.deepEqual([m.step, day(m.step8_date), m.step6_date, m.step7_date], [8, '2026-04-01', null, null]);
  m = await as(staff, () => move(typed.id, '5'));                                      // back: the date it had stays
  assert.deepEqual([m.step, day(m.step5_date), day(m.step8_date)], [5, today, '2026-04-01']);
  m = await as(staff, () => move(typed.id, '5', '2026-03-30'));                        // the date of a step can be corrected
  assert.equal(day(m.step5_date), '2026-03-30');
  await assert.rejects(as(staff, () => move(typed.id, 'cancelled', null, '  ')), /reason_required/);
  await assert.rejects(as(staff, () => move(typed.id, '12')), /bad_status/);
  await assert.rejects(as(staff, () => move(typed.id, 'restore')), /bad_status/);
  await assert.rejects(as(staff, () => move(randomUUID(), '2')), /not_found/);
  await assert.rejects(as(staff, () => move(typed.id, '6', null, '', '2020-01-01T00:00:00Z')), /conflict/);
  const seen = (await one(`select updated_at::text t from public.erp_import_jobs where id = $1`, [typed.id])).t; // as the page read it
  m = await as(staff, () => move(typed.id, 'cancelled', null, ' TEST reason ', seen));
  assert.deepEqual([m.state, m.step, m.cancel_reason], ['cancelled', 5, 'TEST reason']);
  m = await as(staff, () => move(typed.id, 'restore'));
  assert.deepEqual([m.state, m.step, m.cancel_reason], ['active', 5, '']);
  m = await as(staff, () => move(typed.id, 'unconfirmed'));
  assert.deepEqual([m.state, m.step, day(m.step5_date)], ['unconfirmed', null, '2026-03-30']);
  m = await as(staff, () => move(cable.id, 'restore'));                                // an imported cancel had no step
  assert.deepEqual([m.state, m.step, m.updated_by], ['unconfirmed', null, staffId]);
  // trash: admin and manager only
  await denied(as(staff, () => db.query(`update public.erp_import_jobs set deleted_at = now() where id = $1`, [typed.id])), 'staff trashes');
  await as(boss, () => db.query(`update public.erp_import_jobs set deleted_at = now() where id = $1`, [typed.id]));
  await assert.rejects(as(staff, () => move(typed.id, '2')), /not_found/);
  await as(boss, () => db.query(`update public.erp_import_jobs set deleted_at = null where id = $1`, [typed.id]));
  // links: an order belongs to one job; linking and unlinking mark the job as changed by a person
  await assert.rejects(as(staff, () => db.query(`insert into public.erp_import_job_pos (job_id, po_id) values ($1, $2)`, [typed.id, x1])), (e) => e.code === '23505');
  const echo = await job('Echo sounder ES-1');
  assert.equal(echo.updated_by, null);
  await as(staff, () => db.query(`insert into public.erp_import_job_pos (job_id, po_id) values ($1, $2)`, [echo.id, trashed]));
  assert.equal((await job('Echo sounder ES-1')).updated_by, staffId);
  assert.equal((await one(`select created_by from public.erp_import_job_pos where po_id = $1`, [trashed])).created_by, staffId);
  await as(staff, () => db.query(`delete from public.erp_import_job_pos where po_id = $1`, [x1]));
  assert.equal((await job('Depth probe 100 m x2')).updated_by, staffId);
  await as(staff, () => db.query(`update public.erp_import_jobs set next_action = 'TEST typed in the ERP' where product = 'GNSS antenna GA-1'`));
  ok('a person: add (first step dated today), move forward / back / with a date, cancel with a reason, restore, trash by admin only, link and unlink');

  // ---------------------------------------------------------------- 6. the sheet after people worked in the ERP
  // the sheet changes four jobs a person touched (edit, restore, link, unlink) and one nobody touched
  const later = sheet(both(
    replace('รอผู้ผลิตยืนยันรับเงิน', 'TEST sheet text A'), replace('ไม่ต้องทำต่อ', 'TEST sheet text B'),
    replace('โอนส่วนที่เหลือ', 'TEST sheet text C'), replace('รอเลข AWB จากผู้ผลิต', 'TEST sheet text D'), replace('รอฝ่ายขายยืนยันสเปก', 'TEST sheet text E')));
  const before = await snapshot();
  const r6 = await run(later);
  // untouched: "Tide gauge" gets the new text and "Flow meter" goes back to what this sheet says; "TEST new row" is not in it: stays
  assert.deepEqual([r6[R.added], r6[R.updated], r6[R.kept]], [0, 2, 4]);
  assert.equal((await job('GNSS antenna GA-1')).next_action, 'TEST typed in the ERP');
  assert.deepEqual([(await job('Cable set')).next_action, (await job('Cable set')).state], ['ไม่ต้องทำต่อ', 'unconfirmed']);
  assert.equal((await job('Echo sounder ES-1')).next_action, 'โอนส่วนที่เหลือ');
  assert.equal((await job('Depth probe 100 m x2')).next_action, 'รอเลข AWB จากผู้ผลิต');
  assert.equal((await job('Tide gauge TG-5')).next_action, 'TEST sheet text E');
  // the unlinked order is not given back to the job a person took it from; the untouched job that names it gets it
  assert.deepEqual(await linksOf('Depth probe 100 m x2'), []);
  assert.deepEqual(await linksOf('Data logger DL-3, 8 ch'), ['X2026-01']);
  assert.equal(r6[R.linked], 1);
  assert.deepEqual(await linksOf('Echo sounder ES-1'), ['X2026-02']);
  assert.equal(before.jobs.length, (await snapshot()).jobs.length);
  const s6 = await snapshot();
  const r7 = await run(later);
  assert.deepEqual([r7[R.added], r7[R.updated], r7[R.kept], r7[R.linked]], [0, 0, 4, 0]);
  assert.deepEqual(await snapshot(), s6);
  ok('jobs a person edited, moved, linked or unlinked are left alone (updated_by); untouched jobs still follow the sheet; stable on a second run');

  // ---------------------------------------------------------------- 7. a failure changes nothing
  const bad = { ...sheet(both(replace('รอฝ่ายขายยืนยันสเปก', 'TEST sheet text F'), (text) => text + ',TEST Maker,TEST broken row,,1 รับคำขอจากกลุ่ม Quo,,,,,,,,,,,,,,,,,,2026-03-21\n')) };
  bad.jobs = bad.jobs.map((j) => (j.product === 'TEST broken row' ? { ...j, step: 12 } : j));
  await assert.rejects(run(bad), /erp_import_jobs_step_check|violates check constraint/);
  assert.deepEqual(await snapshot(), s6);
  assert.equal((await one(`select current_user u`)).u, 'postgres');
  ok('rollback: a row the table refuses stops the run; the update made earlier in the same run is undone, the role is back');

  // ---------------------------------------------------------------- 8. optional: another file (counts only)
  // IMPORT_TRACKING_CSV=<file.csv>: a rehearsal of that sheet on this throwaway database.
  if (process.env.IMPORT_TRACKING_CSV) {
    await db.query(`delete from public.erp_import_job_pos; delete from public.erp_import_jobs`);
    const real = readSheet(await readFile(resolve(process.env.IMPORT_TRACKING_CSV), 'utf8'));
    assert.deepEqual(real.header, []);
    const ra = await run(real);
    assert.equal(ra[R.added], real.jobs.length); assert.equal(ra[R.now], real.jobs.length);
    const sa = await snapshot();
    const rb = await run(real);
    assert.deepEqual([rb[R.added], rb[R.updated], rb[R.linked]], [0, 0, 0]);
    assert.deepEqual(await snapshot(), sa);
    ok(`file of IMPORT_TRACKING_CSV: ${real.jobs.length} jobs in on the first run; a second run changes nothing`);
  }

  console.log(passed + ' groups passed');
} finally {
  await db.end().catch(() => {});
  await server.stop().catch(() => {});
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
