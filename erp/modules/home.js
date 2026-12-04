// Home dashboard: live counts, things needing attention, this month's money, quick actions.
// Every block loads on its own: one failing query shows its own error and never breaks the page.
import { sb, user, can, h, fmt, toast, dbError, pageHeader, statusBadge, ROLE_LABEL } from '../core.js';

const CARDS = [
  { icon: '📁', label: 'โครงการที่กำลังทำ', hint: 'วางแผน + ดำเนินการ', to: 'projects/list', table: 'erp_projects', status: ['planning', 'active'] },
  { icon: '🧾', label: 'ใบเสนอราคารอผล', hint: 'ร่าง · พร้อมส่ง · ส่งแล้ว', to: 'sales/quotations', table: 'erp_quotations', status: ['draft', 'ready', 'sent', 'sent_line'] },
  { icon: '🛒', label: 'ใบสั่งซื้อค้างรับ', hint: 'ออกแล้ว + ส่งแล้ว + รับบางส่วน', to: 'purchase/orders', table: 'erp_purchase_orders', status: ['issued', 'sent', 'ordered', 'partial'] },
  { icon: '🚢', label: 'การขนส่งระหว่างทาง', hint: 'จองแล้ว · ระหว่างทาง · ศุลกากร', to: 'purchase/shipments', table: 'erp_shipments', status: ['booked', 'in_transit', 'customs'] },
  { icon: '💰', label: 'ใบแจ้งหนี้ค้างชำระ', hint: 'ออกแล้ว + ชำระบางส่วน', to: 'finance/invoices', table: 'erp_invoices', status: ['issued', 'partial'] },
  { icon: '👥', label: 'ลูกค้า', hint: 'ในทะเบียนลูกค้า', to: 'sales/customers', table: 'erp_customers' },
  { icon: '🗓️', label: 'งานใน Timeline', hint: 'แผนงานบนบอร์ด', to: 'timeline/board', table: 'tasks' },
];

const LIST_MAX = 8;      // rows shown per attention list
const FETCH_MAX = 200;   // rows read per query
const SHIP_BADGE = { booked: ['จองแล้ว', 'blue'], in_transit: ['ระหว่างทาง', 'amber'], customs: ['ศุลกากร', 'purple'] };
const ISSUER_CODES = new Map([[1, 'SEI'], [2, 'BDS'], [3, 'SH'], [4, 'SWE']]);
function issuerCode(id) { return ISSUER_CODES.get(Number(id)) || '—'; }
function issuerBadge(id) {
  return h('span', { class: 'badge gray', title: 'บริษัทผู้ออกเอกสาร' }, issuerCode(id));
}
function moneyOrDash(value) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
  return fmt.money(value);
}

const QUICK = [
  { icon: '🧾', label: 'ใบเสนอราคา', to: 'sales/quotations' },
  { icon: '🛒', label: 'ใบสั่งซื้อ', to: 'purchase/orders' },
  { icon: '💰', label: 'ใบแจ้งหนี้', to: 'finance/invoices' },
  { icon: '💸', label: 'ค่าใช้จ่าย', to: 'finance/expenses' },
  { icon: '📁', label: 'โครงการ', to: 'projects/list' },
];

/* ---------- dates: plain 'YYYY-MM-DD' strings in Thailand time (fmt.today()) */
const utc = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const addDays = (ymd, n) => new Date(utc(ymd) + n * 86400000).toISOString().slice(0, 10);
const daysFrom = (today, ymd) => Math.round((utc(ymd) - utc(today)) / 86400000);
function monthRange(today) {
  const [y, m] = today.split('-').map(Number);
  return { from: today.slice(0, 8) + '01', to: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10) }; // first day of next month
}

/** '4 ธ.ค. 2569 · เกิน 3 วัน' and whether the date has passed. */
function dueInfo(ymd, today) {
  if (!ymd) return { text: 'ไม่ระบุวันครบกำหนด', late: false };
  const n = daysFrom(today, ymd);
  return { text: `${fmt.date(ymd)} · ${n < 0 ? `เกิน ${fmt.num(-n)} วัน` : n === 0 ? 'วันนี้' : `อีก ${fmt.num(n)} วัน`}`, late: n < 0 };
}

/* ---------- styles used only by this page (same theme variables as core.css) */
const CSS = `
.home-sec { margin-top: 26px; }
.home-sec > .sh { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.home-sec > .sh h3 { font-size: 16px; font-weight: 700; }
.home-sec > .sh span { color: var(--muted); font-size: 12.5px; }
.home-panels { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 400px), 1fr)); }
.home-panel { padding: 14px 6px 6px; min-width: 0; }
.home-panel .ph { display: flex; align-items: center; gap: 8px; padding: 0 12px; min-height: 24px; }
.home-panel .ph .t { font-weight: 700; font-size: 14px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.home-panel .ph .all { margin-left: auto; font-size: 12.5px; white-space: nowrap; }
.home-panel .hint { font-size: 12px; color: var(--dim); padding: 1px 12px 8px; }
.home-row { display: flex; align-items: center; gap: 12px; padding: 8px 12px; border-top: 1px solid var(--border); color: var(--text); text-decoration: none !important; }
.home-row:hover, .home-row:focus-visible { background: var(--row-hover); }
.home-row .l { flex: 1; min-width: 0; }
.home-row .r { flex: none; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.home-row .a { font-weight: 600; font-size: 13.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.home-row .b { font-size: 12px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.home-row .late { color: #f87171; font-weight: 600; }
:root[data-theme="light"] .home-row .late { color: #b91c1c; }
.home-more { display: block; padding: 8px 12px 6px; border-top: 1px solid var(--border); font-size: 12.5px; }
.home-state { padding: 20px 12px 22px; text-align: center; color: var(--muted); font-size: 13px; border-top: 1px solid var(--border); }
.home-state .btn { margin-top: 10px; }
.home-month { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); }
.home-month .stat .v { font-size: 24px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.home-month .stat .v small { font-size: 12.5px; font-weight: 500; color: var(--muted); margin-left: 6px; letter-spacing: 0; }
.home-quick { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); }
.home-quick .btn { min-height: 42px; }
@media (max-width: 600px) {
  .home-sec { margin-top: 22px; }
  .home-panel { padding: 12px 2px 4px; }
  .home-panel .ph .t, .home-row .l .a, .home-row .l .b { white-space: normal; overflow-wrap: anywhere; }
  .home-month { gap: 10px; }
  .home-month .stat .v { font-size: 22px; }
}
`;
function ensureCss() {
  if (document.getElementById('home-css')) return;
  document.head.append(h('style', { id: 'home-css' }, CSS));
}

/* ---------- queries */
async function countRows(card) {
  let q = sb.from(card.table).select('*', { count: 'exact', head: true });
  if (card.table === 'erp_quotations' || card.table === 'erp_purchase_orders' || card.table === 'erp_customers') q = q.is('deleted_at', null);
  if (card.status) q = q.in('status', card.status);
  const { count, error } = await q;
  if (error) throw error;
  if (typeof count !== 'number') throw new Error('นับจำนวนไม่ได้'); // a HEAD request to a missing table answers with no error and no count
  return count;
}

/** Attention lists. query(today) → Supabase query; row(record, today) → { href, main, sub, top, due, late } */
const PANELS = [
  {
    key: 'milestones', icon: '🎯', title: 'งวดงานถึงกำหนดส่งมอบ', hint: 'ยังไม่ส่งมอบ · เกินกำหนดหรือครบกำหนดภายใน 14 วัน', all: 'projects/milestones',
    // milestones of cancelled projects are left out: nothing to follow up there
    query: (today) => sb.from('erp_milestones')
      .select('id,seq,title,due_date,amount,project_id,project:erp_projects!inner(code,name,company_id,status)')
      .eq('status', 'pending').lte('due_date', addDays(today, 14)).neq('project.status', 'cancelled')
      .order('due_date').order('seq').limit(FETCH_MAX),
    row(r, today) {
      const due = dueInfo(r.due_date, today);
      return {
        href: '#/projects/list/' + encodeURIComponent(r.project_id),
        main: [r.project?.code, r.project?.name].filter(Boolean).join(' · ') || '—',
        sub: `งวดที่ ${r.seq}${r.title ? ' · ' + r.title : ''}`,
        companyId: r.project?.company_id,
        top: moneyOrDash(r.amount), due: due.text, late: due.late,
      };
    },
  },
  {
    key: 'invoices', icon: '💰', title: 'ใบแจ้งหนี้ค้างรับชำระ', hint: 'ออกแล้ว + ชำระบางส่วน · ตัวเลขคือยอดค้าง (บาท)', all: 'finance/invoices',
    query: () => sb.from('erp_invoices')
      .select('id,company_id,doc_no,due_date,total,paid_amount,customer:erp_customers(name)')
      .in('status', ['issued', 'partial'])
      .order('due_date', { ascending: true, nullsFirst: false }).order('doc_no').limit(FETCH_MAX),
    row(r, today) {
      const due = dueInfo(r.due_date, today);
      const outstanding = (Math.round(Number(r.total) * 100) - Math.round(Number(r.paid_amount) * 100)) / 100; // simple rule: total − paid_amount
      return {
        href: '#/finance/invoices/' + encodeURIComponent(r.id), main: r.customer?.name || '—', sub: r.doc_no,
        companyId: r.company_id, top: moneyOrDash(outstanding), due: due.text, late: due.late,
      };
    },
  },
  {
    key: 'shipments', icon: '🚢', title: 'รายการขนส่งใกล้ถึงหรือเลยกำหนด', hint: 'ยังไม่ถึง · ETA ภายใน 7 วันหรือเลยมาแล้ว', all: 'purchase/shipments',
    query: (today) => sb.from('erp_shipments')
      .select('id,ref_no,eta,status,forwarder,po:erp_purchase_orders(company_id,doc_no,deleted_at,supplier:erp_suppliers(name))')
      .in('status', ['booked', 'in_transit', 'customs']).lte('eta', addDays(today, 7))
      .order('eta').order('ref_no').limit(FETCH_MAX),
    accept: (r) => !r.po?.deleted_at,
    row(r, today) {
      const due = dueInfo(r.eta, today);
      return {
        href: '#/purchase/shipments',
        main: [r.ref_no, r.po?.supplier?.name].filter(Boolean).join(' · ') || '—',
        sub: [r.po?.doc_no, r.forwarder].filter(Boolean).join(' · ') || '—',
        companyId: r.po?.company_id,
        top: statusBadge(r.status, SHIP_BADGE), due: 'ETA ' + due.text, late: due.late,
      };
    },
  },
  {
    key: 'quotations', icon: '🧾', title: 'ใบเสนอราคาใกล้หมดอายุ', hint: 'ส่งแล้วรอผล · ยืนราคาถึงภายใน 7 วันหรือหมดอายุแล้ว', all: 'sales/quotations',
    query: (today) => sb.from('erp_quotations')
      .select('id,company_id,doc_no,valid_until,total,title,customer:erp_customers(name)')
      .is('deleted_at', null).in('status', ['ready', 'sent', 'sent_line']).lte('valid_until', addDays(today, 7))
      .order('valid_until').order('doc_no').limit(FETCH_MAX),
    row(r, today) {
      const due = dueInfo(r.valid_until, today);
      return {
        href: '#/sales/quotations/' + encodeURIComponent(r.id), main: r.customer?.name || '—',
        sub: [r.doc_no, r.title].filter(Boolean).join(' · '),
        companyId: r.company_id,
        top: moneyOrDash(r.total), due: due.text, late: due.late,
      };
    },
  },
];

/**
 * Sum one money column over the rows dated in [from, to). Reads only id + that column, FETCH_MAX rows per request,
 * and keeps going by id while a request comes back full, so a busy month is never silently cut short.
 */
async function sumMonth(table, column, { from, to }, narrow) {
  let cents = 0, rows = 0, lastId = null, more = false;
  for (let page = 0; page < 50; page++) {
    let q = sb.from(table).select('id,' + column).gte('doc_date', from).lt('doc_date', to).order('id').limit(FETCH_MAX);
    if (narrow) q = narrow(q);
    if (lastId) q = q.gt('id', lastId);
    const { data, error } = await q;
    if (error) throw error;
    const list = data || [];
    for (const r of list) cents += Math.round((Number(r[column]) || 0) * 100);
    rows += list.length;
    more = list.length === FETCH_MAX;
    if (!more) break;
    lastId = list[list.length - 1].id;
  }
  return { sum: cents / 100, rows, more };
}

const MONTH = [
  { icon: '🧾', label: 'ออกใบแจ้งหนี้', unit: 'ใบ', hint: 'ยอดรวม VAT · ไม่นับร่างและยกเลิก', to: 'finance/invoices',
    load: (range) => sumMonth('erp_invoices', 'total', range, (q) => q.not('status', 'in', '(draft,void)')) },
  { icon: '💵', label: 'รับชำระ', unit: 'รายการ', hint: 'ยอดเงินที่รับจริงตามใบรับชำระ', to: 'finance/receipts/history',
    load: (range) => sumMonth('erp_receipts', 'amount', range) },
  { icon: '💸', label: 'ค่าใช้จ่าย', unit: 'รายการ', hint: 'ตามวันที่ของรายการค่าใช้จ่าย', to: 'finance/expenses',
    load: (range) => sumMonth('erp_expenses', 'amount', range) },
];

/* ---------- page */
function mount(el, ctx) {
  const u = user();
  const today = fmt.today();
  let alive = true;
  ensureCss();
  pageHeader(el, {
    title: `สวัสดี คุณ ${u.name}`,
    subtitle: `วันนี้ ${fmt.date(today)} · สิทธิ์ของคุณ: ${ROLE_LABEL[u.role] || u.role}`,
    actions: [{ label: 'รีเฟรช', icon: '↻', onClick: () => ctx.navigate('home/dashboard') }],
  });

  const section = (title, note, body) => h('section', { class: 'home-sec' },
    h('div', { class: 'sh' }, h('h3', null, title), note ? h('span', null, note) : null), body);
  const stateBox = (...kids) => h('div', { class: 'home-state' }, kids);

  /* --- count cards */
  const grid = h('div', { class: 'grid' });
  const tip = h('div', { class: 'card', style: 'margin-top:16px', hidden: true },
    h('h3', null, 'เริ่มต้นใช้งาน'),
    h('ol', { style: 'margin:0;padding-left:20px;line-height:2' },
      h('li', null, 'ตรวจข้อมูลบริษัทที่ ', h('a', { href: '#/admin/company' }, 'ตั้งค่า › ข้อมูลบริษัท'), ' (ใช้เป็นหัวกระดาษของเอกสาร)'),
      h('li', null, 'เพิ่มผู้ใช้งานที่ ', h('a', { href: '#/admin/users' }, 'ตั้งค่า › ผู้ใช้ระบบ')),
      h('li', null, 'เพิ่มลูกค้าและสินค้า/บริการ แล้วเริ่มออกใบเสนอราคา'),
      h('li', null, 'เมื่อได้งาน สร้างโครงการ แบ่งงวดงาน แล้วออกใบแจ้งหนี้ตามงวด')));
  el.append(grid, tip);

  const cells = CARDS.map((card) => {
    const value = h('div', { class: 'v' }, h('span', { class: 'spinner' }));
    grid.append(h('a', { class: 'card stat', href: '#/' + card.to },
      h('div', { class: 'k' }, h('span', null, card.icon), h('span', null, card.label)), value, h('div', { class: 'd' }, card.hint)));
    return value;
  });

  Promise.allSettled(CARDS.map(countRows)).then((results) => {
    if (!alive) return;
    let firstError = null, erpTotal = 0;
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        cells[i].textContent = fmt.num(r.value);
        if (CARDS[i].table.startsWith('erp_')) erpTotal += r.value;
      } else {
        cells[i].textContent = '—';
        cells[i].title = dbError(r.reason);
        firstError = firstError || r.reason;
      }
    });
    if (firstError) toast('โหลดตัวเลขบางรายการไม่สำเร็จ: ' + dbError(firstError), 'err');
    else if (erpTotal === 0) tip.hidden = false;
  });

  /* --- things needing attention: each list loads, fails and retries on its own */
  function attentionPanel(def) {
    const badge = h('span', { class: 'badge gray', hidden: true });
    const body = h('div');
    const card = h('section', { class: 'card home-panel' },
      h('div', { class: 'ph' }, h('span', null, def.icon), h('div', { class: 't' }, def.title), badge,
        h('a', { class: 'all', href: '#/' + def.all }, 'ดูทั้งหมด ›')),
      h('div', { class: 'hint' }, def.hint), body);

    async function load() {
      badge.hidden = true;
      body.replaceChildren(stateBox(h('span', { class: 'spinner' })));
      let rows;
      try {
        const { data, error } = await def.query(today);
        if (error) throw error;
        rows = (data || []).filter((r) => !def.accept || def.accept(r)).map((r) => def.row(r, today));
      } catch (e) {
        if (!alive) return;
        console.warn('home: ' + def.key, e);
        body.replaceChildren(stateBox(
          h('div', null, '⚠️ โหลดรายการนี้ไม่สำเร็จ'), h('div', { class: 'dim' }, dbError(e)),
          h('button', { class: 'btn small', type: 'button', onclick: load }, 'ลองใหม่')));
        return;
      }
      if (!alive) return;
      if (!rows.length) { body.replaceChildren(stateBox('ไม่มีรายการค้าง 🎉')); return; }
      const lateCount = rows.filter((r) => r.late).length;
      badge.textContent = fmt.num(rows.length) + (rows.length >= FETCH_MAX ? '+' : '');
      badge.className = 'badge ' + (lateCount ? 'red' : 'amber');
      badge.title = lateCount ? `เกินกำหนด ${fmt.num(lateCount)} จาก ${badge.textContent} รายการ` : `${badge.textContent} รายการ`;
      badge.hidden = false;
      const rest = rows.length - LIST_MAX;
      body.replaceChildren(...rows.slice(0, LIST_MAX).map((r) => h('a', { class: 'home-row', href: r.href },
        h('div', { class: 'l' }, h('div', { class: 'a' }, r.main), h('div', { class: 'b' }, r.sub || '—', r.companyId != null ? [' ', issuerBadge(r.companyId)] : null)),
        h('div', { class: 'r' }, h('div', { class: 'a' }, r.top), h('div', { class: 'b' + (r.late ? ' late' : '') }, r.due)))));
      if (rest > 0) body.append(h('a', { class: 'home-more', href: '#/' + def.all }, `และอีก ${fmt.num(rest)}${rows.length >= FETCH_MAX ? '+' : ''} รายการ ›`));
    }
    load();
    return card;
  }
  el.append(section('ต้องติดตาม', 'เรียงตามวันที่ใกล้ที่สุด · สีแดงคือเกินกำหนดแล้ว', h('div', { class: 'home-panels' }, PANELS.map(attentionPanel))));

  /* --- this month (Thailand time) */
  const range = monthRange(today);
  function monthCard(def) {
    const value = h('div', { class: 'v' });
    const hint = h('div', { class: 'd' }, def.hint);
    value.append(h('span', { class: 'spinner' }));
    def.load(range).then((res) => {
      if (!alive) return;
      value.replaceChildren((res.more ? '≥ ' : '') + fmt.money(res.sum), h('small', null, 'บาท'));
      hint.textContent = `${fmt.num(res.rows)}${res.more ? '+' : ''} ${def.unit} · ${def.hint}`;
    }).catch((e) => {
      if (!alive) return;
      console.warn('home: month ' + def.label, e);
      value.textContent = '—';
      hint.textContent = '⚠️ โหลดไม่สำเร็จ: ' + dbError(e) + ' (กดรีเฟรชเพื่อลองใหม่)';
    });
    return h('a', { class: 'card stat', href: '#/' + def.to },
      h('div', { class: 'k' }, h('span', null, def.icon), h('span', null, def.label)), value, hint);
  }
  el.append(section('เดือนนี้', `${fmt.date(range.from)} – ${fmt.date(addDays(range.to, -1))} (เวลาประเทศไทย)`,
    h('div', { class: 'home-month' }, MONTH.map(monthCard))));

  /* --- quick actions (people who can add or edit) */
  if (can('write')) {
    el.append(section('ทางลัด', 'ไปหน้าทำรายการที่ใช้บ่อย', h('div', { class: 'home-quick' },
      QUICK.map((a) => h('button', { class: 'btn', type: 'button', onclick: () => ctx.navigate(a.to) }, h('span', null, a.icon), a.label)))));
  }

  return () => { alive = false; };
}

export default {
  id: 'home',
  title: 'ภาพรวม',
  icon: '🏠',
  order: 0,
  pages: [{ id: 'dashboard', title: 'ภาพรวม', mount }],
};
