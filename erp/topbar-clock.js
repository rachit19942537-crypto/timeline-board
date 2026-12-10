// Top bar clock: current Thai time, plus how long this sign-in has been open.
// The sign-in moment is kept in the browser only (no server data, no PIN).
const START_KEY = 'erp-session-start';
const ZONE = 'Asia/Bangkok';

const pad = (n) => String(n).padStart(2, '0');

/** "พฤ. 10 ธ.ค. 2569" and "14:05:09" for a moment, always in Thai time. */
export function clockParts(ms) {
  const d = new Date(ms);
  const date = new Intl.DateTimeFormat('th-TH-u-ca-buddhist', { timeZone: ZONE, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date, time: `${p.hour}:${p.minute}:${p.second}` };
}

/** Elapsed time as H:MM:SS (hours keep growing past 24). Never negative. */
export function elapsedText(fromMs, nowMs) {
  const s = Math.max(0, Math.floor((nowMs - fromMs) / 1000));
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/** A stored start that is missing, broken or in the future counts as "now". */
export function validStart(raw, nowMs) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= nowMs ? n : null;
}

export function markSessionStart(nowMs = Date.now()) {
  try { localStorage.setItem(START_KEY, String(nowMs)); } catch { /* storage blocked */ }
}
export function clearSessionStart() {
  try { localStorage.removeItem(START_KEY); } catch { /* storage blocked */ }
}
function sessionStart(nowMs) {
  let raw = null;
  try { raw = localStorage.getItem(START_KEY); } catch { /* storage blocked */ }
  const ok = validStart(raw, nowMs);
  if (ok) return ok;
  markSessionStart(nowMs);   // already signed in before this page load: count from now
  return nowMs;
}

/** Fills `el` and keeps it ticking each second until `signal` aborts. */
export function mountClock(el, h, signal) {
  const start = sessionStart(Date.now());
  const date = h('span', { class: 'd' });
  const time = h('span', { class: 't' });
  const used = h('span', { class: 'v' });
  el.replaceChildren(
    h('span', { class: 'now' }, date, time),
    h('span', { class: 'used', title: 'เวลาที่ใช้งานตั้งแต่เข้าสู่ระบบรอบนี้' }, h('span', { class: 'k' }, 'ใช้งานมาแล้ว'), used));
  const tick = () => {
    const now = Date.now();
    const c = clockParts(now);
    date.textContent = c.date;
    time.textContent = c.time;
    used.textContent = elapsedText(start, now);
  };
  tick();
  const timer = setInterval(tick, 1000);
  signal?.addEventListener('abort', () => clearInterval(timer), { once: true });
}
