import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  jobKey, jobKeys, jobProblem, projectLabel, matchesJobSearch, incomeSummary, guaranteeSummary, historySummary,
  loadJobProjects, jobPicker, JOB_SHAPE,
} from './job-link.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('a job number is compared in capitals without spaces', () => {
  assert.equal(jobKey(' js 69001 '), 'JS69001');
  assert.equal(jobKey('Js\t69 001'), 'JS69001');
  assert.equal(jobKey(null), '');
  assert.equal(jobKey(69001), '69001');
});

test('a cell of the old purchase history may name several jobs', () => {
  assert.deepEqual(jobKeys('JS69001, JW69002'), ['JS69001', 'JW69002']);
  assert.deepEqual(jobKeys(' jw 69002 ;JS69003\nJS69003,,'), ['JS69003', 'JW69002']);
  assert.deepEqual(jobKeys(''), []);
  assert.deepEqual(jobKeys(null), []);
});

test('what may be saved as a job number', () => {
  assert.equal(jobProblem(''), '');
  assert.equal(jobProblem('js 69001'), '');
  assert.equal(jobProblem('JS690021'), ''); // older numbers are longer
  assert.match(jobProblem('J?'), /ตัวอักษรอังกฤษและตัวเลข/);
  assert.match(jobProblem('จ๊อบ1'), /ตัวอักษรอังกฤษและตัวเลข/);
  assert.match(jobProblem('JS69001', { bidResult: 'lost' }), /เฉพาะโครงการที่ได้งาน/);
  assert.match(jobProblem('JS69001', { bidResult: 'not_joined' }), /เฉพาะโครงการที่ได้งาน/);
  assert.equal(jobProblem('JS69001', { bidResult: 'won' }), '');
  assert.equal(jobProblem('', { bidResult: 'lost' }), '');
  const others = [{ code: 'PJ-TEST-1', name: 'TEST งานสมมติ', job_no: 'JS69001' }, { code: 'PJ-TEST-2', name: 'TEST', job_no: '' }];
  assert.equal(jobProblem('js69 001', { others }), 'เลขจ๊อบ JS69001 ใช้กับโครงการ PJ-TEST-1 · TEST งานสมมติ แล้ว');
  assert.equal(jobProblem('JS69002', { others }), '');
});

test('the shape in the page is the shape the database checks', () => {
  const sql = read('../supabase/migrations/0028_job_link.sql');
  assert.ok(sql.includes(`job_no ~ '${JOB_SHAPE.source.replace('\\/', '/')}'`), 'erp_projects_job_no_format');
  assert.ok(sql.includes(String.raw`'[\s ​]+'`), 'erp_job_key removes the same spaces');
  assert.ok(sql.includes(String.raw`'[,;\n\r]+'`), 'erp_job_keys splits on the same separators');
});

test('a project is named by its job number first and found by number or name', () => {
  const p = { job_no: 'JS69001', code: 'PJ-TEST-1', name: 'TEST สำรวจสมมติ' };
  assert.equal(projectLabel(p), 'JS69001 · PJ-TEST-1 · TEST สำรวจสมมติ');
  assert.equal(projectLabel({ job_no: '', code: 'PJ-TEST-2', name: 'TEST' }), 'PJ-TEST-2 · TEST');
  assert.equal(projectLabel(undefined), '');
  const label = projectLabel(p);
  for (const term of ['js69001', 'JS 69001', '69001', 'สำรวจ', 'pj-test', 'test 69001', '']) assert.ok(matchesJobSearch(label, term), term);
  for (const term of ['JS69002', 'สำรวจ จริง', 'x']) assert.ok(!matchesJobSearch(label, term), term);
});

test('income rows of a job: full amount, received, outstanding, percent', () => {
  assert.deepEqual(incomeSummary([{ total: 1000.1, received: 250.05 }, { total: '2000.20', received: '2000.20' }, { total: null, received: 10 }]),
    { count: 3, total: 3000.3, received: 2260.25, outstanding: 740.05, noTotal: 1, percent: 75 });
  assert.deepEqual(incomeSummary([]), { count: 0, total: 0, received: 0, outstanding: 0, noTotal: 0, percent: null });
  assert.equal(incomeSummary([{ total: 100, received: 150 }]).outstanding, 0);
  assert.equal(incomeSummary([{ total: 100, received: 150 }]).percent, 100);
});

test('letters of guarantee of a job: held and returned', () => {
  assert.deepEqual(guaranteeSummary([
    { guarantee_amount: 100000.5, returned: false }, { guarantee_amount: 50000, returned: true }, { guarantee_amount: null, returned: false },
  ]), { count: 3, open: 2, held: 100000.5, returned: 50000 });
});

test('old purchase history: a row with several numbers counts for every job named, in full', () => {
  const rows = [
    { id: 1, job: 'JS69001', net: 100.1 }, { id: 2, job: 'JS69001, JW69002', net: 200.2 }, { id: 3, job: ' jw 69002 ', net: 400 },
    { id: 4, job: 'JS69001', net: null }, { id: 5, job: 'JS690010', net: 9999 }, { id: 6, job: null, net: 1 },
  ];
  const a = historySummary(rows, 'js 69001');
  assert.deepEqual(a.rows.map((r) => r.id), [1, 2, 4]);
  assert.deepEqual({ count: a.count, net: a.net, noNet: a.noNet, shared: a.shared }, { count: 3, net: 300.3, noNet: 1, shared: 1 });
  const b = historySummary(rows, 'JW69002');
  assert.deepEqual({ ids: b.rows.map((r) => r.id), net: b.net, shared: b.shared }, { ids: [2, 3], net: 600.2, shared: 1 });
  assert.equal(historySummary(rows, '').count, 0);
  assert.deepEqual(rows[1], { id: 2, job: 'JS69001, JW69002', net: 200.2 }); // the history itself is never changed
});

// ---- small doubles for the two functions that touch the page and the database
const fakeDb = (answer) => {
  const calls = [];
  return { calls, from: () => ({ select(cols) { calls.push(cols); return { order: () => ({ range: async (from) => answer(cols, from) }) }; } }) };
};

test('projects for a picker: with job numbers, in pages, and still working before migration 0028', async () => {
  const many = Array.from({ length: 1000 }, (_, i) => ({ id: 'p' + i, code: 'PJ-TEST-' + i, name: 'TEST', company_id: 1, job_no: i ? '' : 'JS69001' }));
  const paged = fakeDb((cols, from) => ({ data: from === 0 ? many : [{ id: 'last', code: 'PJ-TEST-L', name: 'TEST', company_id: 1, job_no: 'JS69002' }], error: null }));
  const rows = await loadJobProjects(paged);
  assert.equal(rows.length, 1001);
  assert.deepEqual(paged.calls, ['id,code,name,company_id,job_no', 'id,code,name,company_id,job_no']);
  const old = fakeDb((cols) => (cols.includes('job_no') ? { data: null, error: { code: '42703', message: 'column erp_projects.job_no does not exist' } }
    : { data: [{ id: 'a', code: 'PJ-TEST-1', name: 'TEST' }], error: null }));
  assert.deepEqual(await loadJobProjects(old, 'id,code,name'), [{ id: 'a', code: 'PJ-TEST-1', name: 'TEST', job_no: '' }]);
  const broken = fakeDb(() => ({ data: null, error: { code: '42501', message: 'permission denied' } }));
  await assert.rejects(() => loadJobProjects(broken), { code: '42501' });
});

function fakeSelect(options) {
  const listeners = {};
  const make = (tag) => ({ tag, value: '', textContent: '', attrs: {}, listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(type, fn) { this.listeners[type] = fn; } });
  const doc = { createElement: make, defaultView: { Event: class { constructor(type) { this.type = type; } } } };
  const select = { ownerDocument: doc, options: options.map((o) => ({ value: o.value, textContent: o.label })), chosen: '', changed: 0,
    // like a real <select>: a value that is not among the options is not kept
    get value() { return this.chosen; }, set value(v) { this.chosen = this.options.some((o) => o.value === v) ? v : ''; },
    replaceChildren(...kids) { this.options = kids; this.value = this.chosen; },
    dispatchEvent(e) { if (e.type === 'change') this.changed++; listeners[e.type]?.(e); } };
  return select;
}

test('the search box narrows the project list, keeps the chosen project and picks a single hit', () => {
  const select = fakeSelect([
    { value: '', label: '— ไม่ระบุโครงการ —' }, { value: 'a', label: 'JS69001 · PJ-TEST-1 · TEST สำรวจ' },
    { value: 'b', label: 'JS69002 · PJ-TEST-2 · TEST ขุดเจาะ' }, { value: 'c', label: 'PJ-TEST-3 · TEST ยังไม่มีเลข' },
  ]);
  const picker = jobPicker(select);
  const type = (text) => { picker.input.value = text; picker.input.listeners.input(); };
  const shown = () => select.options.map((o) => o.value);
  type('js690');
  assert.deepEqual(shown(), ['', 'a', 'b']);
  assert.equal(select.value, '');
  type('js 69002');
  assert.deepEqual(shown(), ['', 'b']);
  assert.equal(select.value, 'b');
  assert.equal(select.changed, 1);
  type('สำรวจ'); // the chosen project stays in the list while another one is looked for
  assert.deepEqual(shown(), ['', 'a', 'b']);
  assert.equal(select.value, 'b');
  type('');
  assert.deepEqual(shown(), ['', 'a', 'b', 'c']);
  picker.setOptions([{ value: '', label: '— ไม่ระบุโครงการ —' }, { value: 'z', label: 'JW69009 · PJ-TEST-9 · TEST อีกบริษัท' }]);
  assert.deepEqual(shown(), ['', 'z']);
  assert.equal(select.value, ''); // a project of another company is not kept
  let stopped = false;
  picker.input.listeners.keydown({ key: 'Enter', preventDefault() { stopped = true; } });
  assert.ok(stopped, 'Enter in the search box does not send the form');
});

test('the forms and pages use the job number', () => {
  const po = read('./modules/quotation-purchase.js'), lg = read('./modules/guarantees.js'), income = read('./modules/income-register.js');
  const projects = read('./modules/projects.js'), section = read('./modules/project-job.js');
  assert.match(po, /projectPicker = jobPicker\(projectSelect\)/);
  assert.match(po, /label: projectLabel\(p\)/);
  assert.match(po, /project_id: projectSelect\.value \|\| null/); // still stored as project_id, as before
  assert.match(lg, /projectEl\.before\(jobPicker\(projectEl\)\.input\)/);
  assert.match(income, /attachJobList\(sb,api\.field\('job_no'\)\)/);
  assert.match(income, /job_no,project_id,/);
  assert.match(projects, /text\('job_no', 'เลขจ๊อบ'/);
  assert.match(projects, /jobEl\.disabled = stopped/);
  assert.match(projects, /overviewCard, jobSection, docsSection\.el/);
  // every block of "งานนี้" follows the menu right of its own page
  assert.match(section, /seeIncome = routeAllowed\(me, 'finance\/income-register'\)/);
  assert.match(section, /seeLg = routeAllowed\(me, 'finance\/guarantees'\)/);
  assert.match(section, /seeHistory = routeAllowed\(me, 'quotation-purchase\/history'\)/);
  assert.match(section, /if \(seeIncome\) \{/);
  assert.match(section, /if \(seeLg\) \{/);
});

test('migration 0028 leaves the history rows and the other tables alone', () => {
  const sql = read('../supabase/migrations/0028_job_link.sql').split('-- Rollback')[0];
  assert.doesNotMatch(sql, /update public\.erp_purchase_history|alter table public\.erp_purchase_history|delete from/i);
  assert.doesNotMatch(sql, /\b(tasks|categories)\b/);
  assert.doesNotMatch(sql, /drop table|drop column/i);
  assert.match(sql, /security invoker[^$]*\$\$\s*select h\.\* from public\.erp_purchase_history/);
});
