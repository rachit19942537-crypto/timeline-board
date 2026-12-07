// Staff name per login account and the access log: the pure rules, the erp-auth function run against a double of
// Supabase (no network), and the shape of migration 0029. Every name, PIN and address here is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import {
  staffName, welcomeText, EVENT_LABEL, EVENT_FILTERS, FAILED_EVENTS, filterEvents, bangkokDayStart, bangkokYmd, dayRange,
  logPerson, logNote, logSummary, csvCell, logCsv,
} from './access-log.js';
import { EVENTS, clientIp, shortAgent, logRow, writeLog, lastLogin, cleanStaffText, changeNote } from '../supabase/functions/erp-auth/log.js';
import { menuCatalog, routeAllowed } from './nav.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

// ------------------------------------------------------------------ pure rules
test('the person behind an account: staff name, else the login name', () => {
  assert.equal(staffName({ name: 'somchai', staff_name: ' สมชาย ทดสอบ ' }), 'สมชาย ทดสอบ');
  assert.equal(staffName({ name: 'somchai', staff_name: '' }), 'somchai');
  assert.equal(staffName({ name: 'somchai' }), 'somchai');
  assert.equal(staffName(null), '');
});

test('welcome after the PIN: name, position, last sign-in', () => {
  const when = (iso) => 'T(' + iso + ')';
  assert.deepEqual(welcomeText({ name: 'somchai', staff_name: 'สมชาย ทดสอบ', position: 'เจ้าหน้าที่จัดซื้อ' }, '2026-12-06T07:05:00Z', when),
    { title: 'ยินดีต้อนรับ', name: 'คุณสมชาย ทดสอบ', position: 'เจ้าหน้าที่จัดซื้อ', last: 'เข้าใช้ครั้งล่าสุด T(2026-12-06T07:05:00Z)' });
  assert.deepEqual(welcomeText({ name: 'admin' }, null, when), { title: 'ยินดีต้อนรับ', name: 'คุณadmin', position: '', last: '' });
});

test('every event the function writes has words on the screen and is accepted by the table', () => {
  const sql = read('../supabase/migrations/0029_staff_login_log.sql');
  const allowed = /check \(event in \(([^)]*)\)\)/.exec(sql)[1].match(/'[a-z_]+'/g).map((s) => s.slice(1, -1));
  assert.deepEqual([...allowed].sort(), [...EVENTS].sort());
  for (const event of EVENTS) assert.ok(EVENT_LABEL[event]?.[0], event);
  for (const event of FAILED_EVENTS) assert.ok(EVENTS.includes(event));
  assert.deepEqual(filterEvents('failed'), FAILED_EVENTS);
  assert.deepEqual(filterEvents('in'), ['login_ok', 'setup']);
  assert.deepEqual(filterEvents('logout'), ['logout']);
  assert.equal(filterEvents(''), null);
  assert.equal(new Set(EVENT_FILTERS.map((f) => f.value)).size, EVENT_FILTERS.length);
});

test('days are Thai days', () => {
  const now = Date.parse('2026-12-06T18:30:00Z'); // 7 Dec 01:30 in Thailand
  assert.equal(bangkokDayStart(now), '2026-12-06T17:00:00.000Z');
  assert.equal(bangkokDayStart(now, 6), '2026-11-30T17:00:00.000Z');
  assert.equal(bangkokYmd(now), '2026-12-07');
  assert.equal(bangkokYmd(now, 6), '2026-12-01');
  assert.deepEqual(dayRange('2026-12-01', '2026-12-07'), { from: '2026-11-30T17:00:00.000Z', to: '2026-12-07T17:00:00.000Z' });
  assert.deepEqual(dayRange('', '2026-12-07'), { from: null, to: '2026-12-07T17:00:00.000Z' });
  assert.deepEqual(dayRange('7/12/2569', null), { from: null, to: null });
});

test('who a row is about, the note and the summary', () => {
  const users = new Map([['u1', { id: 'u1', name: 'somchai', staff_name: 'สมชาย ทดสอบ' }], ['u2', { id: 'u2', name: 'admin', staff_name: '' }]]);
  assert.deepEqual(logPerson({ user_id: 'u1', login_name: 'Somchai' }, users), { name: 'สมชาย ทดสอบ', login: 'somchai', known: true });
  assert.deepEqual(logPerson({ user_id: null, login_name: 'nobody' }, users), { name: 'ไม่พบบัญชี', login: 'nobody', known: false });
  assert.deepEqual(logPerson({ user_id: 'gone', login_name: 'old' }, users), { name: 'old', login: 'old', known: true });
  assert.equal(logNote({ detail: 'สิทธิ์ → manager', actor_id: 'u2' }, users), 'สิทธิ์ → manager · โดย admin');
  assert.equal(logNote({ detail: '', actor_id: null }, users), '');
  assert.equal(logNote({ detail: '', actor_id: 'gone' }, users), 'โดย ผู้ดูแลที่ถูกลบ');
  assert.deepEqual(logSummary([{ user_id: 'u1' }, { user_id: 'u1' }, { user_id: 'u2' }], 4), { peopleToday: 2, loginsToday: 3, failed7: 4 });
});

test('CSV: a typed login name can never become a spreadsheet formula', () => {
  assert.equal(csvCell('=HYPERLINK("http://x","y")'), `"'=HYPERLINK(""http://x"",""y"")"`);
  for (const bad of ['+1', '-1', '@x', ' =1', '\t=1']) assert.ok(/^"?'/.test(csvCell(bad)), bad);
  assert.equal(csvCell('somchai'), 'somchai');
  assert.equal(csvCell(null), '');
  const users = new Map([['u1', { id: 'u1', name: 'somchai', staff_name: 'สมชาย ทดสอบ' }]]);
  const csv = logCsv([
    { at: 'A', event: 'login_ok', user_id: 'u1', login_name: 'somchai', detail: '', ip: '203.0.113.9', agent: 'Chrome 126 · Windows' },
    { at: 'B', event: 'login_unknown', user_id: null, login_name: '=cmd|x', detail: '', ip: '', agent: '' },
  ], users, (t) => 'T' + t);
  assert.equal(csv, '﻿เวลา,ชื่อพนักงาน,ชื่อผู้ใช้,เหตุการณ์,รายละเอียด,IP,อุปกรณ์\r\n'
    + 'TA,สมชาย ทดสอบ,somchai,เข้าสู่ระบบสำเร็จ,,203.0.113.9,Chrome 126 · Windows\r\n'
    + "TB,ไม่พบบัญชี,'=cmd|x,ไม่พบชื่อผู้ใช้นี้,,,\r\n");
});

test('address and device of the caller', () => {
  const headers = (o) => new Headers(o);
  assert.equal(clientIp(headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' })), '203.0.113.9');
  assert.equal(clientIp(headers({ 'cf-connecting-ip': '2001:db8::7', 'x-forwarded-for': '203.0.113.9' })), '2001:db8::7');
  assert.equal(clientIp(headers({ 'x-forwarded-for': '<script>alert(1)</script>' })), '');
  assert.equal(clientIp(headers({})), '');
  assert.equal(clientIp(null), '');
  assert.equal(shortAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'), 'Chrome 126 · Windows');
  assert.equal(shortAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0'), 'Edge 126 · Windows');
  assert.equal(shortAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'), 'Safari 17 · iPhone');
  assert.equal(shortAgent('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36'), 'Chrome 125 · Android');
  assert.equal(shortAgent('curl/8.4.0'), 'curl/8.4.0');
  assert.equal(shortAgent(''), '');
  assert.equal(shortAgent('x'.repeat(500)).length, 120);
});

test('a log row is cut to what the table accepts and never names the actor twice', () => {
  const row = logRow({ event: 'login_unknown', loginName: 'n'.repeat(200) + '\n', detail: 'd'.repeat(999), headers: new Headers({ 'user-agent': 'curl/8.4.0', 'x-forwarded-for': '203.0.113.9' }) });
  assert.deepEqual({ ...row, login_name: row.login_name.length, detail: row.detail.length },
    { event: 'login_unknown', user_id: null, login_name: 60, actor_id: null, detail: 300, ip: '203.0.113.9', agent: 'curl/8.4.0' });
  assert.equal(logRow({ event: 'pin_changed', userId: 'u1', actorId: 'u1' }).actor_id, null);
  assert.equal(logRow({ event: 'pin_reset', userId: 'u1', actorId: 'u2' }).actor_id, 'u2');
  assert.throws(() => logRow({ event: 'made_up' }));
  assert.deepEqual(Object.keys(row).sort(), ['actor_id', 'agent', 'detail', 'event', 'ip', 'login_name', 'user_id']);
});

test('writing the log never throws', async () => {
  const quiet = console.error; console.error = () => {};
  try {
    assert.equal(await writeLog({ from: () => ({ insert: async () => ({ error: null }) }) }, { event: 'logout' }), true);
    assert.equal(await writeLog({ from: () => ({ insert: async () => ({ error: { message: 'relation does not exist' } }) }) }, { event: 'logout' }), false);
    assert.equal(await writeLog({ from: () => { throw new Error('down'); } }, { event: 'logout' }), false);
    assert.equal(await writeLog({ from: () => ({ insert: async () => ({ error: null }) }) }, { event: 'made_up' }), false);
    assert.equal(await lastLogin({ from: () => { throw new Error('down'); } }, 'u1'), null);
  } finally { console.error = quiet; }
});

test('staff name and position: one line, at most 120 characters', () => {
  assert.equal(cleanStaffText('  สมชาย   ทดสอบ '), 'สมชาย ทดสอบ');
  assert.equal(cleanStaffText(undefined), '');
  assert.equal(cleanStaffText(42), '');
  assert.equal(cleanStaffText('ก'.repeat(120)), 'ก'.repeat(120));
  assert.equal(cleanStaffText('ก'.repeat(121)), null);
  assert.equal(changeNote({ name: 'somchai2', role: 'manager', active: false, staff_name: 'ชื่อจริง', position: 'x' }),
    'ชื่อผู้ใช้ → somchai2, สิทธิ์ → manager, ปิดใช้งาน, ชื่อพนักงาน, ตำแหน่ง');
});

// ------------------------------------------------------------------ the erp-auth function against a double
const PEPPER = 'test-service-key', ANON = 'test-anon-key';

/** A small Supabase: accounts, the lock rule of erp_auth_verify (as in migration 0029) and the log table. */
function world() {
  const w = {
    users: [
      { id: 'u-admin', name: 'boss', role: 'admin', active: true, staff_name: 'ผู้ดูแล ทดสอบ', position: 'ผู้จัดการทั่วไป', pin: '4821', failed: 0, locked: null, auth: 'a-admin' },
      { id: 'u-staff', name: 'somchai', role: 'staff', active: true, staff_name: 'สมชาย ทดสอบ', position: 'เจ้าหน้าที่จัดซื้อ', pin: '7350', failed: 0, locked: null, auth: 'a-staff' },
      { id: 'u-closed', name: 'former', role: 'staff', active: false, staff_name: 'อดีต พนักงาน', position: '', pin: '9164', failed: 0, locked: null, auth: 'a-closed' },
    ],
    log: [], logFails: false, logMissing: false, made: 0,
  };
  const find = (name) => w.users.find((u) => u.name.toLowerCase() === String(name).trim().toLowerCase());
  const rpc = async (fn, a) => {
    if (fn === 'erp_auth_has_admin') return { data: w.users.some((u) => u.role === 'admin' && u.active), error: null };
    if (fn === 'erp_auth_verify') {
      const u = find(a.p_name);
      if (!u || !u.active) return { data: { ok: false, reason: 'invalid', log: u ? 'login_inactive' : 'login_unknown', user_id: u?.id ?? null }, error: null };
      if (u.locked && u.locked > Date.now()) return { data: { ok: false, reason: 'locked', locked_until: 'later', log: 'login_locked', user_id: u.id }, error: null };
      if (u.pin === a.p_pin) {
        u.failed = 0; u.locked = null;
        return { data: { ok: true, user_id: u.id, name: u.name, role: u.role, staff_name: u.staff_name, position: u.position, email: u.auth + '@x.invalid', password: 'hidden-' + u.auth }, error: null };
      }
      if (++u.failed >= 5) { u.failed = 0; u.locked = Date.now() + 900000; return { data: { ok: false, reason: 'locked', locked_until: 'later', log: 'login_locked', user_id: u.id, detail: 'ใส่ PIN ผิดครบ 5 ครั้ง ล็อก 15 นาที' }, error: null }; }
      return { data: { ok: false, reason: 'invalid', tries_left: 5 - u.failed, log: 'login_bad_pin', user_id: u.id }, error: null };
    }
    if (fn === 'erp_auth_set_pin') {
      const u = w.users.find((x) => x.id === a.p_user_id);
      if (!u) return { data: null, error: { message: 'no_user' } };
      u.pin = a.p_pin; u.failed = 0; u.locked = null;
      return { data: null, error: null };
    }
    if (fn === 'erp_auth_create') {
      const id = 'u-new' + (++w.made);
      w.users.push({ id, name: a.p_name, role: a.p_role, active: true, staff_name: '', position: '', pin: a.p_pin, failed: 0, locked: null, auth: a.p_auth_user_id });
      return { data: id, error: null };
    }
    throw new Error('unexpected rpc ' + fn);
  };
  const from = (table) => {
    const q = { op: 'select', filters: [], patch: null, limit: null, single: false, order: null };
    const pass = (r) => q.filters.every(([kind, key, value]) => kind === 'eq' ? r[key] === value : kind === 'neq' ? r[key] !== value
      : kind === 'in' ? value.includes(r[key]) : String(r[key]).toLowerCase() === String(value).replace(/\\(.)/g, '$1').toLowerCase());
    const run = () => {
      if (table === 'erp_access_log') {
        if (w.logMissing) return { data: null, error: { code: '42P01', message: 'relation "erp_access_log" does not exist' } };
        if (q.op === 'insert') {
          if (w.logFails) throw new Error('network down');
          w.log.push({ ...q.patch, at: w.log.length });
          return { data: null, error: null };
        }
        const rows = w.log.filter(pass).sort((a, b) => b.at - a.at);
        return { data: q.limit ? rows.slice(0, q.limit) : rows, error: null };
      }
      assert.equal(table, 'erp_users');
      const key = (r) => ({ ...r, auth_user_id: r.auth });
      const rows = w.users.map(key).filter(pass);
      if (q.op === 'update') {
        for (const u of w.users) if (pass(key(u))) Object.assign(u, q.patch);
        return { data: null, error: null };
      }
      if (q.head) return { count: rows.length, data: null, error: null };
      return { data: q.single ? rows[0] ?? null : q.limit ? rows.slice(0, q.limit) : rows, error: null };
    };
    const chain = {
      select(_cols, opts) { q.head = Boolean(opts?.head); return chain; },
      insert(row) { q.op = 'insert'; q.patch = row; return chain; },
      update(patch) { q.op = 'update'; q.patch = patch; return chain; },
      eq(k, v) { q.filters.push(['eq', k, v]); return chain; }, neq(k, v) { q.filters.push(['neq', k, v]); return chain; },
      in(k, v) { q.filters.push(['in', k, v]); return chain; }, ilike(k, v) { q.filters.push(['ilike', k, v]); return chain; },
      order() { return chain; }, limit(n) { q.limit = n; return chain; },
      maybeSingle() { q.single = true; return chain; },
      then(ok, bad) { let r; try { r = run(); } catch (e) { return Promise.reject(e).then(ok, bad); } return Promise.resolve(r).then(ok, bad); },
    };
    return chain;
  };
  w.createClient = (_url, key) => ({
    rpc: (fn, a) => { assert.equal(key, PEPPER, fn + ' is called with the service role only'); return rpc(fn, a); },
    from: (table) => { assert.equal(key, PEPPER, table + ' is touched with the service role only'); return from(table); },
    auth: {
      getUser: async (token) => { const u = w.users.find((x) => 'token-' + x.auth === token); return u ? { data: { user: { id: u.auth } }, error: null } : { data: null, error: { message: 'bad jwt' } }; },
      signInWithPassword: async ({ email }) => ({ data: { session: { access_token: 'token-' + email.split('@')[0], refresh_token: 'refresh' } }, error: null }),
      admin: { createUser: async () => ({ data: { user: { id: 'a-new' + (w.made + 1) } }, error: null }), deleteUser: async () => ({ error: null }) },
    },
  });
  return w;
}

// index.ts is the real file. Its Supabase import and the Deno globals are replaced; nothing else.
let current = null, handler = null;
const canLoad = typeof nodeModule.registerHooks === 'function' && process.features?.typescript !== false;
if (canLoad) {
  nodeModule.registerHooks({ resolve(specifier, context, next) {
    if (specifier.startsWith('jsr:@supabase/supabase-js')) {
      return { url: 'data:text/javascript,export const createClient = (...a) => globalThis.__erpAuthTest(...a);', shortCircuit: true };
    }
    return next(specifier, context);
  } });
  // index.ts makes its service client once; each call is passed to the world of the running test
  globalThis.__erpAuthTest = (...a) => new Proxy({}, { get: (_, key) => current.createClient(...a)[key] });
  globalThis.Deno = {
    env: { get: (k) => ({ SUPABASE_URL: 'http://db.invalid', SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: PEPPER })[k] },
    serve: (fn) => { handler = fn; },
  };
  current = world();
  await import('../supabase/functions/erp-auth/index.ts');
}
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
async function call(w, body, token) {
  current = w;
  const quiet = console.error; console.error = () => {};
  try {
    const res = await handler(new Request('http://fn.invalid/erp-auth', { method: 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (token || ANON), 'user-agent': UA, 'x-forwarded-for': '203.0.113.9' } }));
    return { status: res.status, body: await res.json() };
  } finally { console.error = quiet; }
}
const events = (w) => w.log.map((r) => r.event);
const auth = { skip: canLoad ? false : 'this Node cannot load index.ts directly' };

test('sign-in: the staff name comes only with a correct PIN, and every outcome is logged', auth, async () => {
  const w = world();
  const ok = await call(w, { action: 'login', name: 'Somchai', pin: '7350' });
  assert.deepEqual(ok.body.user, { id: 'u-staff', name: 'somchai', role: 'staff', staff_name: 'สมชาย ทดสอบ', position: 'เจ้าหน้าที่จัดซื้อ' });
  assert.equal(ok.body.last_login_at, null); // first time
  assert.deepEqual(w.log[0], { event: 'login_ok', user_id: 'u-staff', login_name: 'somchai', actor_id: null, detail: '', ip: '203.0.113.9', agent: 'Chrome 126 · Windows', at: 0 });
  const again = await call(w, { action: 'login', name: 'somchai', pin: '7350' });
  assert.equal(again.body.last_login_at, 0); // the sign-in before this one, not this one

  const wrong = await call(w, { action: 'login', name: 'somchai', pin: '0000' });
  const unknown = await call(w, { action: 'login', name: 'nobody', pin: '0000' });
  const closed = await call(w, { action: 'login', name: 'former', pin: '9164' });
  // what the browser gets: nothing that tells the three apart except the tries left of a real account (as before),
  // and never a staff name, a user id or the reason kept for the log
  for (const r of [wrong, unknown, closed]) {
    assert.equal(r.body.ok, false);
    assert.equal(r.body.error, 'invalid');
    assert.equal(r.body.message, 'ชื่อหรือ PIN ไม่ถูกต้อง');
    assert.deepEqual(Object.keys(r.body).sort().filter((k) => r.body[k] !== undefined), r === wrong ? ['error', 'message', 'ok', 'tries_left'] : ['error', 'message', 'ok']);
    assert.doesNotMatch(JSON.stringify(r.body), /ทดสอบ|พนักงาน|u-staff|u-closed|login_|staff_name/);
  }
  assert.deepEqual(events(w), ['login_ok', 'login_ok', 'login_bad_pin', 'login_unknown', 'login_inactive']);
  assert.deepEqual(w.log.slice(2).map((r) => [r.user_id, r.login_name]), [['u-staff', 'somchai'], [null, 'nobody'], ['u-closed', 'former']]);
  // no PIN anywhere in the log, right or wrong
  assert.doesNotMatch(JSON.stringify(w.log), /7350|0000|9164/);
});

test('the lock after five wrong PINs still works and is logged', auth, async () => {
  const w = world();
  for (let i = 0; i < 4; i++) assert.equal((await call(w, { action: 'login', name: 'somchai', pin: '1111' })).body.tries_left, 4 - i);
  const fifth = await call(w, { action: 'login', name: 'somchai', pin: '1111' });
  assert.equal(fifth.body.error, 'locked');
  assert.equal(fifth.body.message, 'ใส่ PIN ผิดหลายครั้ง บัญชีถูกล็อกชั่วคราว 15 นาที');
  const right = await call(w, { action: 'login', name: 'somchai', pin: '7350' });
  assert.equal(right.body.error, 'locked'); // the right PIN does not open a locked account
  assert.equal(right.body.user, undefined);
  assert.deepEqual(events(w), ['login_bad_pin', 'login_bad_pin', 'login_bad_pin', 'login_bad_pin', 'login_locked', 'login_locked']);
  assert.equal(w.log[4].detail, 'ใส่ PIN ผิดครบ 5 ครั้ง ล็อก 15 นาที');
});

test('signing in works when the log cannot be written or the table is not there yet', auth, async () => {
  for (const broken of ['logFails', 'logMissing']) {
    const w = world(); w[broken] = true;
    const ok = await call(w, { action: 'login', name: 'somchai', pin: '7350' });
    assert.equal(ok.body.ok, true, broken);
    assert.equal(ok.body.session.access_token, 'token-a-staff');
    assert.equal(ok.body.last_login_at, null);
    assert.equal((await call(w, { action: 'login', name: 'somchai', pin: '1' })).body.error, 'invalid');
    assert.equal((await call(w, { action: 'logout' }, 'token-a-staff')).body.ok, true);
    assert.equal(w.log.length, 0);
  }
});

test('sign-out and PIN change are logged for the caller only', auth, async () => {
  const w = world();
  assert.equal((await call(w, { action: 'logout' }, 'token-a-staff')).body.ok, true);
  assert.equal((await call(w, { action: 'logout' })).body.error, 'not_allowed'); // no session: nothing to log
  assert.equal((await call(w, { action: 'logout' }, 'token-a-closed')).body.error, 'not_allowed');
  assert.equal((await call(w, { action: 'change_pin', old_pin: '0000', new_pin: '2468' }, 'token-a-staff')).body.message, 'PIN เดิมไม่ถูกต้อง');
  assert.equal((await call(w, { action: 'change_pin', old_pin: '7350', new_pin: '2468' }, 'token-a-staff')).body.ok, true);
  assert.deepEqual(w.log.map((r) => [r.event, r.user_id, r.actor_id, r.detail]),
    [['logout', 'u-staff', null, ''], ['pin_change_failed', 'u-staff', null, 'PIN เดิมไม่ถูกต้อง'], ['pin_changed', 'u-staff', null, '']]);
  assert.doesNotMatch(JSON.stringify(w.log), /7350|2468|0000/);
});

test('accounts: only an administrator sets the staff name; who did it is logged', auth, async () => {
  const w = world();
  for (const body of [{ action: 'create_user', name: 'x', pin: '1357', staff_name: 'ก' }, { action: 'update_user', user_id: 'u-staff', staff_name: 'แก้เอง' },
    { action: 'reset_pin', user_id: 'u-admin', pin: '1357' }]) {
    assert.equal((await call(w, body, 'token-a-staff')).body.error, 'not_allowed');
    assert.equal((await call(w, body)).body.error, 'not_allowed');
  }
  assert.equal(w.log.length, 0);
  assert.equal(w.users.find((u) => u.id === 'u-staff').staff_name, 'สมชาย ทดสอบ');

  const made = await call(w, { action: 'create_user', name: 'malee', pin: '1357', role: 'staff', staff_name: '  มาลี   ทดสอบ ', position: 'บัญชี' }, 'token-a-admin');
  assert.deepEqual(made.body, { ok: true, id: 'u-new1', staff_saved: true });
  assert.deepEqual((({ staff_name, position }) => ({ staff_name, position }))(w.users.at(-1)), { staff_name: 'มาลี ทดสอบ', position: 'บัญชี' });
  assert.equal((await call(w, { action: 'create_user', name: 'toolong', pin: '1357', staff_name: 'ก'.repeat(121) }, 'token-a-admin')).body.error, 'bad_staff');
  assert.equal(w.users.some((u) => u.name === 'toolong'), false);

  assert.equal((await call(w, { action: 'update_user', user_id: 'u-staff', staff_name: 'สมชาย ใหม่', position: '', role: 'manager' }, 'token-a-admin')).body.ok, true);
  assert.deepEqual((({ staff_name, position, role, name }) => ({ staff_name, position, role, name }))(w.users.find((u) => u.id === 'u-staff')),
    { staff_name: 'สมชาย ใหม่', position: '', role: 'manager', name: 'somchai' });
  assert.equal((await call(w, { action: 'update_user', user_id: 'u-staff', position: 'ข'.repeat(121) }, 'token-a-admin')).body.error, 'bad_staff');
  assert.equal((await call(w, { action: 'update_user', user_id: 'u-staff' }, 'token-a-admin')).body.ok, true); // nothing changed: nothing logged
  assert.equal((await call(w, { action: 'reset_pin', user_id: 'u-staff', pin: '8642' }, 'token-a-admin')).body.ok, true);
  assert.deepEqual(w.log.map((r) => [r.event, r.user_id, r.login_name, r.actor_id, r.detail]), [
    ['user_created', 'u-new1', 'malee', 'u-admin', 'สิทธิ์ staff'],
    ['user_updated', 'u-staff', 'somchai', 'u-admin', 'สิทธิ์ → manager, ชื่อพนักงาน, ตำแหน่ง'],
    ['pin_reset', 'u-staff', 'somchai', 'u-admin', ''],
  ]);
  assert.doesNotMatch(JSON.stringify(w.log), /1357|8642/);
});

// ------------------------------------------------------------------ wiring
test('the log page is an administrator page in the settings menu', () => {
  const settings = menuCatalog().find((m) => m.items.some((i) => i.route === 'admin/users'));
  const item = settings.items.find((i) => i.route === 'admin/access-log');
  assert.deepEqual({ label: item.label, need: item.need }, { label: 'ประวัติการเข้าใช้งาน', need: 'admin' });
  assert.equal(routeAllowed({ role: 'admin' }, 'admin/access-log'), true);
  for (const role of ['manager', 'staff', 'viewer']) assert.equal(routeAllowed({ role, menu_groups: null, menu_hidden: null }, 'admin/access-log'), false, role);
});

test('the browser cannot write the log, and the sign-in form never asks for a staff name', () => {
  const sql = read('../supabase/migrations/0029_staff_login_log.sql').split('-- Rollback')[0];
  assert.match(sql, /alter table public\.erp_access_log enable row level security/);
  assert.match(sql, /revoke all on table public\.erp_access_log from public, anon, authenticated, service_role/);
  assert.match(sql, /grant select on table public\.erp_access_log to authenticated;/);
  assert.match(sql, /grant select, insert on table public\.erp_access_log to service_role;/);
  assert.equal((sql.match(/create policy/g) || []).length, 1);
  assert.match(sql, /create policy "erp access log read" on public\.erp_access_log for select to authenticated\s+using \(\(select public\.erp_my_role\(\)\) = 'admin'\)/);
  assert.doesNotMatch(sql, /(table|on|from|into|update)\s+(public\.)?(tasks|categories)\b/i);
  assert.doesNotMatch(sql, /p_pin[^;]*erp_access_log|insert into public\.erp_access_log/); // SQL never writes a row itself
  const page = read('./modules/access-log.js'), app = read('./app.js'), fn = read('../supabase/functions/erp-auth/index.ts');
  assert.doesNotMatch(page, /\.(insert|update|delete|upsert)\(/);
  assert.match(page, /if \(!can\('admin'\)\)/);
  assert.match(app, /await welcome\(me, res\.last_login_at\);\s+await enterShell\(\);/);
  assert.match(app, /await session\.signOut\(\{ log: true \}\)/);
  assert.doesNotMatch(app.slice(app.indexOf('function renderLogin'), app.indexOf('function renderSetup')), /staff_name|staffName\(/);
  // the reason kept for the log is never copied into an answer
  assert.doesNotMatch(fn, /fail\([^)]*v\.log/);
  assert.doesNotMatch(fn, /writeLog\([^)]*\b(pin|oldPin|newPin)\b/);
});
