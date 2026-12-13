import { pageControl } from '../pagination.js';
import { cardPeek } from '../card-peek.js';
// ตั้งค่า → ประวัติการเข้าใช้งาน (administrators only). Reads erp_access_log, which only the erp-auth function writes
// (migration 0029). Read only: there is nothing to edit or delete here.
import { sb, can, h, fmt, toast, dbError, pageHeader, statusBadge } from '../core.js';
import {
  EVENT_LABEL, EVENT_FILTERS, FAILED_EVENTS, filterEvents, bangkokDayStart, dayRange, logPerson, logNote, logSummary,
  logCsv, staffName, bangkokYmd,
} from '../access-log.js';

const PAGE = 50, EXPORT_MAX = 10000;
const INVALID_RANGE = 'วันที่สิ้นสุดต้องเป็นวันเดียวกับหรือหลังวันที่เริ่มต้น';
const COLUMNS = 'id,at,event,user_id,login_name,actor_id,detail,agent';
const NOT_INSTALLED = 'ฐานข้อมูลยังไม่มีตารางประวัติการเข้าใช้งาน (migration 0029) กรุณาแจ้งผู้ดูแลระบบ';
const missing = (error) => ['42P01', 'PGRST205', 'PGRST202'].includes(error?.code);

export function mountAccessLog(el) {
  let alive = true, page = 0, total = 0, loading = 0;
  el.classList.add('module-access-log');
  const head = h('div');
  pageHeader(head, {
    title: 'ประวัติการเข้าใช้งาน',
    subtitle: 'ใครเข้า-ออกระบบเมื่อไร จากอุปกรณ์ไหน และเหตุการณ์ของบัญชี · เห็นเฉพาะผู้ดูแลระบบ',
    actions: [{ label: 'ส่งออก CSV', onClick: exportCsv }],
  });
  if (!can('admin')) {
    el.replaceChildren(head, h('div', { class: 'card empty' }, h('div', { class: 't' }, 'เฉพาะผู้ดูแลระบบ')));
    return () => {};
  }

  const stats = h('div', { class: 'grid-3' });
  const person = h('select', { class: 'input', 'aria-label': 'กรองตามพนักงาน' }, h('option', { value: '' }, 'ทุกคน'));
  const event = h('select', { class: 'input', 'aria-label': 'กรองตามเหตุการณ์' },
    EVENT_FILTERS.map((f) => h('option', { value: f.value }, f.label)));
  const from = h('input', { class: 'input', type: 'date', 'aria-label': 'ตั้งแต่วันที่' });
  const to = h('input', { class: 'input', type: 'date', 'aria-label': 'ถึงวันที่' });
  const clear = h('button', { class: 'btn', type: 'button', onclick: () => {
    person.value = ''; event.value = ''; from.value = ''; to.value = ''; page = 0; load();
  } }, 'ล้างตัวกรอง');
  const count = h('span', { class: 'count', role: 'status' });
  const dated = (label, input) => h('label', { class: 'access-log-date' }, h('span', null, label), input);
  const filters = h('div', { class: 'filter-bar' }, person, event, dated('ตั้งแต่', from), dated('ถึง', to), clear, count);
  const body = h('tbody');
  const headings = ['เวลา', 'พนักงาน', 'เหตุการณ์', 'รายละเอียด', 'อุปกรณ์'];
  const table = h('div', { class: 'table-wrap' }, h('table', { class: 'table access-log-table' },
    h('thead', null, h('tr', null, headings.map((s) => h('th', { scope: 'col' }, s)))), body));
  let pages = 1, pageLoading = false;
  const pagerButton = (key, target) => pageControl(key, (text) => h('button', {
    class: 'btn small', type: 'button', disabled: true, onclick: () => { if (!pageLoading) { page = target(); load(); } },
  }, text));
  const first = pagerButton('first', () => 0);
  const prev = pagerButton('previous', () => page - 1);
  const next = pagerButton('next', () => page + 1);
  const last = pagerButton('last', () => pages - 1);
  first.hidden = last.hidden = true;
  const where = h('span');
  const pager = h('nav', { class: 'dt-pager erp-pager', 'aria-label': 'เปลี่ยนหน้าประวัติการเข้าใช้งาน' }, first, prev, where, next, last);
  el.replaceChildren(head, stats, filters, table, pager);
  for (const input of [person, event, from, to]) input.addEventListener('change', () => { page = 0; load(); });

  let users = new Map();
  const note = (text) => body.replaceChildren(h('tr', null, h('td', { colspan: headings.length, class: 'muted' }, text)));

  // Date boxes are YYYY-MM-DD, so a later start than end is a backwards range and must not be queried.
  function rangeInvalid() {
    const bad = Boolean(from.value && to.value && from.value > to.value);
    to.setCustomValidity(bad ? INVALID_RANGE : '');
    to.setAttribute('aria-invalid', bad ? 'true' : 'false');
    return bad;
  }

  // The same filters for the page and for the export.
  function filtered(query) {
    const events = filterEvents(event.value), range = dayRange(from.value, to.value);
    if (person.value) query = query.eq('user_id', person.value);
    if (events) query = query.in('event', events);
    if (range.from) query = query.gte('at', range.from);
    if (range.to) query = query.lt('at', range.to);
    return query.order('at', { ascending: false }).order('id', { ascending: false });
  }

  async function loadUsers() {
    let { data, error } = await sb.from('erp_users').select('id,name,staff_name,position,active').order('name').limit(1000);
    if (error?.code === '42703') ({ data, error } = await sb.from('erp_users').select('id,name,active').order('name').limit(1000));
    if (error) { console.warn('access log: users', error); return; }
    users = new Map(data.map((u) => [u.id, u]));
    person.append(...data.slice().sort((a, b) => staffName(a).localeCompare(staffName(b), 'th')).map((u) =>
      h('option', { value: u.id }, staffName(u) + (staffName(u) !== u.name ? ` (${u.name})` : '') + (u.active ? '' : ' · ปิดใช้งาน'))));
  }

  async function loadStats() {
    const [today, failed] = await Promise.all([
      sb.from('erp_access_log').select('user_id').in('event', ['login_ok', 'setup']).gte('at', bangkokDayStart()).limit(5000),
      sb.from('erp_access_log').select('id', { count: 'exact', head: true }).in('event', FAILED_EVENTS).gte('at', bangkokDayStart(Date.now(), 6)),
    ]);
    if (!alive) return;
    if (today.error || failed.error) { stats.replaceChildren(); return; }
    const s = logSummary(today.data || [], failed.count || 0);
    const people = new Map();
    for (const row of today.data || []) if (row.user_id) people.set(row.user_id,(people.get(row.user_id) || 0)+1);
    const failures = () => {
      event.value = 'failed'; from.value = bangkokYmd(Date.now(), 6); to.value = ''; person.value = ''; page = 0; load();
    };
    const box = (label, value, unit, sub, tone, options) => cardPeek(h('div', { class: 'card stat' }, h('div', { class: 'k' }, label),
      h('div', { class: 'v' + (tone ? ' ' + tone : '') }, fmt.num(value), h('small', null, unit)), h('div', { class: 'd' }, sub)),()=>({title:label,value:fmt.num(value)+' '+unit,detail:sub,...options}));
    stats.replaceChildren(
      box('เข้าใช้วันนี้', s.peopleToday, 'คน', `เข้าสู่ระบบสำเร็จ ${fmt.num(s.loginsToday)} ครั้ง`, '', {rows:[...people].map(([id,n])=>[users.has(id) ? staffName(users.get(id)) : 'ผู้ใช้',fmt.num(n)+' ครั้ง'])}),
      box('เข้าไม่สำเร็จใน 7 วัน', s.failed7, 'ครั้ง', 'PIN ผิด ชื่อผู้ใช้ไม่มีในระบบ บัญชีถูกล็อกหรือถูกปิด', s.failed7 ? 'access-log-warn' : '', {onAll:failures}),
      cardPeek(h('button', { class: 'card stat access-log-pick', type: 'button', onclick: failures }, h('div', { class: 'k' }, 'ดูรายการที่เข้าไม่สำเร็จ'), h('div', { class: 'd' }, 'กรองเฉพาะ 7 วันล่าสุด')),()=>({title:'เข้าใช้ไม่สำเร็จ',value:fmt.num(s.failed7)+' ครั้ง',detail:'เฉพาะ 7 วันล่าสุด',original:true})));
  }

  async function load() {
    const turn = ++loading;
    if (rangeInvalid()) {
      pageLoading = false;
      total = page = 0;
      drawPager();
      count.textContent = INVALID_RANGE;
      note(INVALID_RANGE);
      return;
    }
    pageLoading = true;
    note('กำลังโหลด…');
    const { data, error, count: n } = await filtered(sb.from('erp_access_log').select(COLUMNS, { count: 'exact' }))
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (!alive || turn !== loading) return;
    pageLoading = false;
    if (error) {
      page = total = 0; drawPager();
      note(missing(error) ? NOT_INSTALLED : dbError(error));
      return;
    }
    total = n ?? data.length;
    if (!data.length && page > 0) { page = Math.max(0, Math.ceil(total / PAGE) - 1); return load(); }
    drawPager();
    if (!data.length) return note('ไม่พบรายการที่ตรงกับตัวกรอง');
    body.replaceChildren(...data.map((r) => {
      const who = logPerson(r, users);
      const cells = [
        h('span', { class: 'nowrap num' }, fmt.dateTime(r.at)),
        h('div', null, h('b', { class: who.known ? null : 'muted' }, who.name), who.login && who.login !== who.name
          ? h('div', { class: 'dim access-log-login' }, (who.known ? 'ชื่อผู้ใช้ ' : 'พิมพ์ชื่อ ') + who.login) : null),
        statusBadge(r.event, EVENT_LABEL),
        logNote(r, users) || '—',
        r.agent || '—',
      ];
      return h('tr', null, cells.map((v, i) => h('td', { 'data-label': headings[i] }, v)));
    }));
  }

  function drawPager() {
    pages = Math.max(1, Math.ceil(total / PAGE));
    count.textContent = `${fmt.num(total)} รายการ`;
    where.textContent = total ? `หน้า ${page + 1} จาก ${fmt.num(pages)} · แถว ${fmt.num(page * PAGE + 1)}–${fmt.num(Math.min(total, (page + 1) * PAGE))}` : '';
    first.hidden = last.hidden = pages <= 1;
    first.disabled = prev.disabled = page <= 0;
    last.disabled = next.disabled = page >= pages - 1;
  }

  async function exportCsv() {
    if (rangeInvalid()) { to.reportValidity(); return; }
    const rows = [];
    try {
      for (let at = 0; at < EXPORT_MAX; at += 1000) {
        const { data, error } = await filtered(sb.from('erp_access_log').select(COLUMNS)).range(at, at + 999);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 1000) break;
      }
    } catch (error) {
      toast(missing(error) ? NOT_INSTALLED : dbError(error), 'err');
      return;
    }
    if (!alive) return;
    if (!rows.length) { toast('ไม่มีรายการให้ส่งออก', 'info'); return; }
    const stamp = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 16).replace(/[T:]/g, '-');
    const url = URL.createObjectURL(new Blob([logCsv(rows, users, fmt.dateTime)], { type: 'text/csv;charset=utf-8' }));
    const a = h('a', { href: url, download: `access-log-${stamp}.csv`, style: 'display:none' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast(`ส่งออก ${fmt.num(rows.length)} รายการแล้ว` + (rows.length >= EXPORT_MAX ? ` (สูงสุด ${fmt.num(EXPORT_MAX)} รายการต่อครั้ง กรองช่วงวันที่ให้แคบลงเพื่อส่งออกส่วนที่เหลือ)` : ''));
  }

  loadUsers().then(() => { if (alive) { load(); loadStats(); } });
  return () => { alive = false; };
}
