// Access log of erp-auth (table erp_access_log, migration 0029). Plain JavaScript so the same code runs in the edge
// function and in the node tests (erp/access-log.test.mjs).
//
// Rules: a PIN never reaches this file; a failed write never fails the request; every text is cut to the size the
// table accepts.

export const EVENTS = [
  'login_ok', 'login_bad_pin', 'login_unknown', 'login_locked', 'login_inactive', 'logout',
  'pin_changed', 'pin_change_failed', 'pin_reset', 'user_created', 'user_updated', 'setup',
];

const cut = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const get = (headers, name) => (typeof headers?.get === 'function' ? headers.get(name) : headers?.[name]) || '';

// The caller's address as the platform reports it: Cloudflare's header first, then the first hop of
// x-forwarded-for. Anything that does not look like an IPv4 or IPv6 address is dropped.
export function clientIp(headers) {
  for (const value of [get(headers, 'cf-connecting-ip'), get(headers, 'x-real-ip'), get(headers, 'x-forwarded-for').split(',')[0]]) {
    const ip = String(value || '').trim();
    if (ip && ip.length <= 45 && /^[0-9a-fA-F:.]+$/.test(ip) && /[.:]/.test(ip)) return ip;
  }
  return '';
}

// "Chrome 126 · Windows" instead of the whole user agent: enough to tell a phone from the office computer.
export function shortAgent(userAgent) {
  const ua = String(userAgent || '');
  if (!ua.trim()) return '';
  const pick = (re) => (re.exec(ua) || [])[1];
  const browser = pick(/(?:Edg|EdgA|EdgiOS)\/(\d+)/) ? 'Edge ' + pick(/(?:Edg|EdgA|EdgiOS)\/(\d+)/)
    : pick(/OPR\/(\d+)/) ? 'Opera ' + pick(/OPR\/(\d+)/)
    : pick(/SamsungBrowser\/(\d+)/) ? 'Samsung Internet ' + pick(/SamsungBrowser\/(\d+)/)
    : pick(/(?:Firefox|FxiOS)\/(\d+)/) ? 'Firefox ' + pick(/(?:Firefox|FxiOS)\/(\d+)/)
    : pick(/(?:Chrome|CriOS)\/(\d+)/) ? 'Chrome ' + pick(/(?:Chrome|CriOS)\/(\d+)/)
    : /Safari\//.test(ua) && pick(/Version\/(\d+)/) ? 'Safari ' + pick(/Version\/(\d+)/)
    : '';
  const system = /iPhone|iPod/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS'
    : /Linux/.test(ua) ? 'Linux' : '';
  return cut([browser, system].filter(Boolean).join(' · ') || ua, 120);
}

// One row for erp_access_log. `headers` = the request headers.
export function logRow({ event, userId = null, loginName = '', actorId = null, detail = '', headers = null }) {
  if (!EVENTS.includes(event)) throw new Error('unknown access log event: ' + event);
  return {
    event,
    user_id: userId || null,
    login_name: cut(loginName, 60),
    actor_id: actorId && actorId !== userId ? actorId : null,
    detail: cut(detail, 300),
    ip: clientIp(headers),
    agent: shortAgent(get(headers, 'user-agent')),
  };
}

// Writes the row. Never throws and never rejects: signing in must work when the log cannot be written
// (for example before migration 0029 is installed).
export async function writeLog(db, entry) {
  try {
    const { error } = await db.from('erp_access_log').insert(logRow(entry));
    if (error) { console.error('access log', error.message); return false; }
    return true;
  } catch (e) {
    console.error('access log', e instanceof Error ? e.message : String(e));
    return false;
  }
}

// When this account last came in (before the sign-in that is happening now). null when unknown.
export async function lastLogin(db, userId) {
  try {
    const { data, error } = await db.from('erp_access_log').select('at').eq('user_id', userId)
      .in('event', ['login_ok', 'setup']).order('at', { ascending: false }).limit(1);
    return error || !data?.length ? null : data[0].at;
  } catch {
    return null;
  }
}

// "ชื่อพนักงาน" and "ตำแหน่ง": free text, one line, at most 120 characters. null = too long.
export function cleanStaffText(value) {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return text.length > 120 ? null : text;
}

// What an administrator changed on an account, for the log: field names, and the new value for role and active.
// The staff name and position are named, not copied.
export function changeNote(patch) {
  const label = { name: 'ชื่อผู้ใช้', staff_name: 'ชื่อพนักงาน', position: 'ตำแหน่ง' };
  return Object.keys(patch).map((key) => key === 'role' ? 'สิทธิ์ → ' + patch.role
    : key === 'active' ? (patch.active ? 'เปิดใช้งาน' : 'ปิดใช้งาน')
    : key === 'name' ? 'ชื่อผู้ใช้ → ' + patch.name : label[key] || key).join(', ');
}
