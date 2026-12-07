// Staff name of a login account and the access log (migration 0029, function erp-auth).
// Pure rules shared by the sign-in screen, the top bar, the page ผู้ใช้ระบบ and the page ประวัติการเข้าใช้งาน.

// The person behind an account: the staff name, or the login name while no staff name was entered.
export const staffName = (u) => String(u?.staff_name || '').trim() || String(u?.name || '').trim();

// What the screen says right after a correct name + PIN. `lastAt` = the sign-in before this one (ISO) or null;
// `dateTime` formats it. The staff name is known only here, after the PIN: the sign-in form never shows it.
export function welcomeText(u, lastAt, dateTime) {
  return {
    title: 'ยินดีต้อนรับ',
    name: 'คุณ' + staffName(u),
    position: String(u?.position || '').trim(),
    last: lastAt ? 'เข้าใช้ครั้งล่าสุด ' + dateTime(lastAt) : '',
  };
}

// event → [words on the screen, badge colour]
export const EVENT_LABEL = {
  login_ok: ['เข้าสู่ระบบสำเร็จ', 'green'],
  setup: ['สร้างผู้ดูแลคนแรกและเข้าสู่ระบบ', 'green'],
  login_bad_pin: ['PIN ไม่ถูกต้อง', 'amber'],
  login_unknown: ['ไม่พบชื่อผู้ใช้นี้', 'amber'],
  login_locked: ['บัญชีถูกล็อก', 'red'],
  login_inactive: ['บัญชีถูกปิดการใช้งาน', 'red'],
  logout: ['ออกจากระบบ', 'gray'],
  pin_changed: ['เปลี่ยน PIN', 'blue'],
  pin_change_failed: ['เปลี่ยน PIN ไม่สำเร็จ', 'amber'],
  pin_reset: ['ถูกตั้ง PIN ใหม่', 'purple'],
  user_created: ['สร้างบัญชี', 'purple'],
  user_updated: ['แก้ไขบัญชี', 'purple'],
};
export const eventLabel = (event) => EVENT_LABEL[event]?.[0] || event;

// A sign-in that did not get in.
export const FAILED_EVENTS = ['login_bad_pin', 'login_unknown', 'login_locked', 'login_inactive'];

// Choices of the event filter: every event, plus the two groups people ask for.
export const EVENT_FILTERS = [
  { value: '', label: 'ทุกเหตุการณ์', events: null },
  { value: 'in', label: 'เข้าสู่ระบบสำเร็จ', events: ['login_ok', 'setup'] },
  { value: 'failed', label: 'เข้าไม่สำเร็จ (ทุกแบบ)', events: FAILED_EVENTS },
  ...['login_bad_pin', 'login_unknown', 'login_locked', 'login_inactive', 'logout', 'pin_changed', 'pin_change_failed',
    'pin_reset', 'user_created', 'user_updated'].map((event) => ({ value: event, label: eventLabel(event), events: [event] })),
];
export const filterEvents = (value) => EVENT_FILTERS.find((f) => f.value === value)?.events || null;

const DAY = 86400000, BKK = 7 * 3600000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

// Start of the Thai calendar day that contains `now`, as an ISO instant; `daysBack` days earlier when given.
export function bangkokDayStart(now = Date.now(), daysBack = 0) {
  const local = new Date(Number(now) + BKK);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - BKK - daysBack * DAY).toISOString();
}

// 'YYYY-MM-DD' of the Thai calendar day `daysBack` days before `now` (for a date box).
export const bangkokYmd = (now = Date.now(), daysBack = 0) => new Date(Number(now) + BKK - daysBack * DAY).toISOString().slice(0, 10);

// The date boxes of the filter ('YYYY-MM-DD', Thai days) → instants: from = start of the first day,
// to = start of the day after the last one (exclusive). A box left empty or mistyped gives null.
export function dayRange(fromYmd, toYmd) {
  const start = (ymd) => new Date(Date.parse(ymd + 'T00:00:00Z') - BKK);
  const from = YMD.test(fromYmd || '') && Number.isFinite(start(fromYmd).getTime()) ? start(fromYmd).toISOString() : null;
  const to = YMD.test(toYmd || '') && Number.isFinite(start(toYmd).getTime()) ? new Date(start(toYmd).getTime() + DAY).toISOString() : null;
  return { from, to };
}

// Who a row is about, as shown in the table. `users` = Map(id → erp_users row).
export function logPerson(row, users) {
  const u = row.user_id ? users.get(row.user_id) : null;
  if (u) return { name: staffName(u), login: u.name, known: true };
  if (row.user_id) return { name: row.login_name || 'บัญชีที่ถูกลบ', login: row.login_name || '', known: true };
  return { name: 'ไม่พบบัญชี', login: row.login_name || '', known: false };
}

// The note column: the stored detail, and who did it when that was another account.
export function logNote(row, users) {
  const actor = row.actor_id ? users.get(row.actor_id) : null;
  return [row.detail, row.actor_id ? 'โดย ' + (actor ? staffName(actor) : 'ผู้ดูแลที่ถูกลบ') : ''].filter(Boolean).join(' · ');
}

// Top of the page: how many different people came in today, how many failed attempts in the last 7 days.
export function logSummary(todayLogins, failedCount) {
  return { peopleToday: new Set(todayLogins.map((r) => r.user_id).filter(Boolean)).size, loginsToday: todayLogins.length, failed7: failedCount };
}

// One CSV cell. Text that a spreadsheet would run as a formula gets a leading apostrophe: the login name of a
// failed attempt is typed by whoever tried, so it is never trusted.
export function csvCell(value) {
  let s = value == null ? '' : String(value);
  if (/^[\t\r\n]/.test(s) || /^[=+@-]/.test(s.trimStart())) s = "'" + s;
  return /[",\r\n]/.test(s) || s !== s.trim() ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// The log as a CSV file for Excel (UTF-8 with BOM, CRLF). `dateTime` formats the time in Thai time.
export function logCsv(rows, users, dateTime) {
  const head = ['เวลา', 'ชื่อพนักงาน', 'ชื่อผู้ใช้', 'เหตุการณ์', 'รายละเอียด', 'IP', 'อุปกรณ์'];
  const lines = rows.map((r) => {
    const who = logPerson(r, users);
    return [dateTime(r.at), who.name, who.login, eventLabel(r.event), logNote(r, users), r.ip, r.agent];
  });
  return '﻿' + [head, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
