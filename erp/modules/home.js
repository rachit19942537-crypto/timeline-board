// Home: the overview. The executive view (erp/modules/home-exec.js), "to follow up" lists, links to the detailed charts.
// - Every block loads on its own: one failing query shows its own error and never breaks the page.
// - Home only shows shortcuts and blocks that point to a visible menu.
// - Soft-deleted quotations and purchase orders are left out; amounts come from `total` (imported old quotations have no subtotal).
import { sb, user, h, icon, fmt, dbError, pageHeader, statusBadge } from '../core.js';
import { routeAllowed } from '../nav.js';
import { mountExec, hasExecMenu } from './home-exec.js';

const LIST_MAX = 6;      // rows shown per list
const FETCH_MAX = 200;   // rows read per query
const SHIP_BADGE = { booked: ['จองแล้ว', 'blue'], in_transit: ['ระหว่างทาง', 'amber'], customs: ['ศุลกากร', 'purple'] };
const ISSUER_CODES = new Map([[1, 'SEI'], [2, 'BDS'], [3, 'SH'], [4, 'SWE']]);
const issuerBadge = (id) => (ISSUER_CODES.has(Number(id)) ? h('span', { class: 'badge gray', title: 'บริษัทผู้ออกเอกสาร' }, ISSUER_CODES.get(Number(id))) : null);
const moneyOrDash = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '—' : fmt.money(v));
const cents = (v) => Math.round((Number(v) || 0) * 100);

/* ---------- dates: plain 'YYYY-MM-DD' strings in Thailand time (fmt.today()) */
const utc = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const addDays = (ymd, n) => new Date(utc(ymd) + n * 86400000).toISOString().slice(0, 10);
const daysFrom = (today, ymd) => Math.round((utc(ymd) - utc(today)) / 86400000);
/** '4 ธ.ค. 2569 · เกิน 3 วัน' and whether the date has passed. */
function dueInfo(ymd, today) {
  if (!ymd) return { text: 'ไม่กำหนดวันครบ', late: false };
  const n = daysFrom(today, ymd);
  return { text: `${fmt.date(ymd)} · ${n < 0 ? `เกิน ${fmt.num(-n)} วัน` : n === 0 ? 'วันนี้' : `อีก ${fmt.num(n)} วัน`}`, late: n < 0 };
}

/* ---------- queries */
/** Rows shared by a KPI card and a list: asked once per page view. */
function sources(today) {
  const cache = new Map();
  const once = (key, run) => () => {
    if (!cache.has(key)) cache.set(key, run().then(({ data, error }) => { if (error) throw error; return data || []; }));
    return cache.get(key);
  };
  return {
    forget: (key) => cache.delete(key),
    guarantees: once('guarantees', () => sb.from('erp_guarantees').select('id,company_code,subject,letter_no,end_date,guarantee_amount')
      .eq('returned',false).is('deleted_at',null).lte('end_date',addDays(today,90)).order('end_date').order('id').limit(FETCH_MAX)),
    // milestones of cancelled projects are left out: nothing to follow up there
    milestones: once('milestones', () => sb.from('erp_milestones')
      .select('id,seq,title,due_date,amount,project_id,project:erp_projects!inner(code,name,company_id,status)')
      .eq('status', 'pending').lte('due_date', addDays(today, 14)).neq('project.status', 'cancelled')
      .order('due_date').order('seq').limit(FETCH_MAX)),
    invoices: once('invoices', () => sb.from('erp_invoices')
      .select('id,company_id,doc_no,doc_date,due_date,total,paid_amount,customer:erp_customers(name)')
      .in('status', ['issued', 'partial'])
      .order('due_date', { ascending: true, nullsFirst: false }).order('doc_no').limit(FETCH_MAX)),
    shipments: once('shipments', () => sb.from('erp_shipments')
      .select('id,ref_no,eta,status,forwarder,po:erp_purchase_orders!po_id(company_id,doc_no,deleted_at,supplier:erp_suppliers(name))')
      .in('status', ['booked', 'in_transit', 'customs']).lte('eta', addDays(today, 7))
      .order('eta').order('ref_no').limit(FETCH_MAX)),
    quotations: once('quotations', () => sb.from('erp_quotations')
      .select('id,company_id,doc_no,valid_until,total,title,customer:erp_customers(name)')
      .is('deleted_at', null).in('status', ['ready', 'sent']).lte('valid_until', addDays(today, 7))
      .order('valid_until').order('doc_no').limit(FETCH_MAX)),
  };
}

/* ---------- "to follow up" lists. row(record, today) → { href, main, sub, companyId, top, due, late } */
const LISTS = [
  {
    key: 'guarantees', parent: 'finance/guarantees', title: 'หนังสือค้ำถึงกำหนดรับคืน',
    hint: 'ยังไม่คืน · เลยกำหนดหรือครบภายใน 90 วัน', all: 'finance/guarantees/follow',
    row(r, today) {
      const due = dueInfo(r.end_date, today);
      return {
        href: '#/finance/guarantees/' + r.id, main: r.subject,
        sub: [r.company_code, r.letter_no].filter(Boolean).join(' · '),
        top: moneyOrDash(r.guarantee_amount), due: due.text, late: due.late,
      };
    },
  },
  {
    key: 'milestones', parent: 'projects/list', title: 'งวดงานถึงกำหนดส่งมอบ', hint: 'ยังไม่ส่งมอบ · เกินกำหนดหรือครบกำหนดภายใน 14 วัน', all: 'projects/milestones',
    row(r, today) {
      const due = dueInfo(r.due_date, today);
      return {
        href: '#/projects/list/' + encodeURIComponent(r.project_id),
        main: [r.project?.code, r.project?.name].filter(Boolean).join(' · ') || '—',
        sub: `งวดที่ ${r.seq}${r.title ? ' · ' + r.title : ''}`,
        companyId: r.project?.company_id, top: moneyOrDash(r.amount), due: due.text, late: due.late,
      };
    },
  },
  {
    key: 'invoices', parent: 'finance/invoices', title: 'ใบแจ้งหนี้ค้างรับชำระ', hint: 'ออกแล้วหรือชำระบางส่วน · ตัวเลขคือยอดค้าง (บาท)', all: 'finance/receipts',
    order: (a, b) => (a.due_date || '9').localeCompare(b.due_date || '9') || String(a.doc_no).localeCompare(String(b.doc_no)),
    row(r, today) {
      const due = dueInfo(r.due_date, today);
      return {
        href: '#/finance/invoices/' + encodeURIComponent(r.id), main: r.customer?.name || '—', sub: r.doc_no,
        companyId: r.company_id, top: moneyOrDash((cents(r.total) - cents(r.paid_amount)) / 100), due: due.text, late: due.late,
      };
    },
  },
  {
    key: 'shipments', title: 'ของนำเข้าใกล้ถึงหรือเลยกำหนด', hint: 'ยังไม่ถึง · กำหนดถึงภายใน 7 วันหรือเลยมาแล้ว', all: 'purchase/shipments',
    accept: (r) => !r.po?.deleted_at,
    row(r, today) {
      const due = dueInfo(r.eta, today);
      return {
        href: '#/purchase/shipments',
        main: [r.ref_no, r.po?.supplier?.name].filter(Boolean).join(' · ') || '—',
        sub: [r.po?.doc_no, r.forwarder].filter(Boolean).join(' · ') || '—',
        companyId: r.po?.company_id, top: statusBadge(r.status, SHIP_BADGE), due: 'กำหนดถึง ' + due.text, late: due.late,
      };
    },
  },
  {
    key: 'quotations', title: 'ใบเสนอราคาใกล้หมดอายุ', hint: 'ยังรอผล · ยืนราคาถึงภายใน 7 วันหรือหมดอายุแล้ว', all: 'quotation/quotes',
    row(r, today) {
      const due = dueInfo(r.valid_until, today);
      return {
        href: '#/sales/quotations/' + encodeURIComponent(r.id), main: r.customer?.name || '—',
        sub: [r.doc_no, r.title].filter(Boolean).join(' · '),
        companyId: r.company_id, top: moneyOrDash(r.total), due: due.text, late: due.late,
      };
    },
  },
];

/* ---------- page */
function mount(el, ctx) {
  const u = user();
  const visible = (path) => routeAllowed(u, path);
  const today = fmt.today();
  const src = sources(today);
  let alive = true;
  let chartCleanup = null;

  const actions = [];
  if (visible('quotation/create')) actions.push({ label: 'สร้างใบเสนอราคา', icon: 'plus', primary: true, onClick: () => ctx.navigate('quotation/create') });
  if (visible('quotation-purchase/create')) actions.push({ label: 'สร้างใบสั่งซื้อ', icon: 'plus', onClick: () => ctx.navigate('quotation-purchase/create') });
  pageHeader(el, { title: `สวัสดี คุณ ${u.name}`, subtitle: `ภาพรวมงาน ณ วันที่ ${fmt.date(today)}`, actions });

  const section = (title, note) => h('div', { class: 'section-head' }, h('h3', null, title), note ? h('span', { class: 'note' }, note) : null);
  const failed = (e, retry) => h('div', { class: 'empty small' },
    h('div', null, 'โหลดข้อมูลส่วนนี้ไม่สำเร็จ'), h('div', { class: 'dim' }, dbError(e)),
    retry ? h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn small', type: 'button', onclick: retry }, 'ลองใหม่')) : null);

  /* --- executive view: period switch, numbers against the period before, five questions with a sentence and a chart */
  const stopExec = mountExec(el, { today, visible });

  /* --- to follow up: each list loads, fails and retries on its own */
  function listCard(def) {
    const badge = h('span', { class: 'badge gray', hidden: true });
    const body = h('div', { class: 'list', style: 'min-height:156px' });
    const card = h('section', { class: 'card pad-0' },
      h('div', { class: 'card-head' }, h('h3', null, def.title), badge, h('a', { href: '#/' + def.all, class: 'note' }, 'ดูทั้งหมด')),
      body);

    async function load(retry) {
      badge.hidden = true;
      body.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' })));
      if (retry) src.forget(def.key);
      let rows;
      try {
        const found = (await src[def.key]()).filter((r) => !def.accept || def.accept(r));
        rows = (def.order ? [...found].sort(def.order) : found).map((r) => def.row(r, today));
      } catch (e) {
        if (!alive) return;
        console.warn('home: ' + def.key, e);
        body.replaceChildren(failed(e, () => load(true)));
        return;
      }
      if (!alive) return;
      if (!rows.length) {
        body.replaceChildren(h('div', { class: 'empty small', style: 'margin:auto' }, h('div', { class: 't' }, 'ไม่มีรายการค้าง'), h('div', null, def.hint)));
        return;
      }
      const lateCount = rows.filter((r) => r.late).length;
      badge.textContent = fmt.num(rows.length) + (rows.length >= FETCH_MAX ? '+' : '');
      badge.className = 'badge ' + (lateCount ? 'red' : 'amber');
      badge.title = lateCount ? `เกินกำหนด ${fmt.num(lateCount)} จาก ${badge.textContent} รายการ` : `${badge.textContent} รายการ`;
      badge.hidden = false;
      const rest = rows.length - LIST_MAX;
      body.replaceChildren(...rows.slice(0, LIST_MAX).map((r) => h('a', { class: 'list-row', href: r.href },
        h('div', { class: 'l' }, h('div', { class: 'a' }, r.main), h('div', { class: 'b' }, r.sub || '—', r.companyId != null ? [' ', issuerBadge(r.companyId)] : null)),
        h('div', { class: 'r' }, h('div', { class: 'a' }, r.top), h('div', { class: 'b' + (r.late ? ' late' : '') }, r.due)))));
      if (rest > 0) body.append(h('a', { class: 'list-row list-more', href: '#/' + def.all }, `และอีก ${fmt.num(rest)}${rows.length >= FETCH_MAX ? '+' : ''} รายการ`));
    }
    load(false);
    return card;
  }
  const lists = LISTS.filter((d) => visible(d.all) && (!d.parent || visible(d.parent)));
  if (lists.length) el.append(section('ต้องติดตาม', 'เรียงตามวันที่ใกล้ที่สุด · สีแดงคือเกินกำหนดแล้ว'), h('div', { class: 'grid-2' }, lists.map(listCard)));

  /* --- the detailed charts stay one click away: module dashboards, and the full set folded below (drawn on first open) */
  const more = [
    ['quotation/dashboard', 'ภาพรวมใบเสนอราคา'], ['quotation-purchase/dashboard', 'ภาพรวมจัดซื้อ'],
    ['finance/invoices', 'ใบแจ้งหนี้'], ['finance/profit', 'รายงานกำไร'], ['cost/history', 'ประวัติการคิดต้นทุน'],
  ].filter(([to]) => visible(to));
  const chartParts = {
    quotation: visible('quotation/quotes'),
    purchase: visible('quotation-purchase/dashboard'),
    finance: visible('finance/receipts'),
    cost: visible('cost/history'),
  };
  const showCharts = Object.values(chartParts).some(Boolean);
  if (more.length || showCharts) {
    const host = h('div', { class: 'home-charts' });
    const fold = h('details', { class: 'exec-more' }, h('summary', null, 'กราฟทั้งหมดแบบละเอียด'), host);
    let asked = false;
    fold.addEventListener('toggle', () => {
      if (!fold.open || asked) return;
      asked = true;
      host.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' })));
      const unavailable = () => host.replaceChildren(h('p', { class: 'alert info', role: 'status' }, 'โหลดกราฟไม่สำเร็จ กรุณาเปิดหน้านี้อีกครั้ง'));
      import('./charts-home.js').then(async (mod) => {
        if (!alive) return;
        host.replaceChildren();
        const ret = await mod.render(host, { navigate: ctx.navigate, params: [], today, parts: chartParts });
        if (typeof ret === 'function') { if (alive) chartCleanup = ret; else ret(); }
      }).catch((e) => { console.warn('home: charts', e); if (alive) unavailable(); });
    });
    el.append(section('ดูรายละเอียดเพิ่ม', 'เปิดหน้าของแต่ละงานเพื่อดูตัวเลขและกราฟแบบละเอียด'),
      h('div', { class: 'exec-links' }, more.map(([to, label]) => h('a', { class: 'btn subtle small', href: '#/' + to }, label, icon('arrow', 'sm')))),
      ...(showCharts ? [fold] : []));
  }

  // Every block above belongs to a hidden menu group: say so instead of leaving an empty page.
  if (!lists.length && !more.length && !showCharts && !hasExecMenu(visible)) {
    el.append(h('div', { class: 'card empty' }, h('div', { class: 'big' }, icon('home')),
      h('div', { class: 't' }, 'ยังไม่มีข้อมูลสรุปสำหรับบัญชีนี้'), h('div', null, 'เลือกเมนูหลักเพื่อเริ่มทำงาน')));
  }

  return () => {
    alive = false;
    stopExec();
    if (chartCleanup) { try { chartCleanup(); } catch (e) { console.error(e); } }
  };
}

export default {
  id: 'home',
  title: 'ภาพรวม',
  pages: [{ id: 'dashboard', title: 'ภาพรวม', mount }],
};
