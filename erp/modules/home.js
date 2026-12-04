// Home: the overview. KPI cards, a chart area (erp/modules/charts-home.js), "to follow up" lists, this month's money.
// - Every block loads on its own: one failing query shows its own error and never breaks the page.
// - A block belongs to a menu group (erp/nav.js); it is not drawn, and its query is not sent, when that group is hidden for the user.
// - Soft-deleted quotations and purchase orders are left out; amounts come from `total` (imported old quotations have no subtotal).
import { sb, user, can, h, icon, fmt, dbError, pageHeader, statusBadge } from '../core.js';
import { groupVisible } from '../nav.js';

const LIST_MAX = 6;      // rows shown per list
const FETCH_MAX = 200;   // rows read per query
const SHIP_BADGE = { booked: ['จองแล้ว', 'blue'], in_transit: ['ระหว่างทาง', 'amber'], customs: ['ศุลกากร', 'purple'] };
const QUOTE_OPEN = ['draft', 'ready', 'sent'];                      // not finished yet: draft, ready to send, sent and waiting
const PO_WAITING = ['issued', 'sent', 'ordered', 'partial'];        // goods not fully received
const ISSUER_CODES = new Map([[1, 'SEI'], [2, 'BDS'], [3, 'SH'], [4, 'SWE']]);
const issuerBadge = (id) => (ISSUER_CODES.has(Number(id)) ? h('span', { class: 'badge gray', title: 'บริษัทผู้ออกเอกสาร' }, ISSUER_CODES.get(Number(id))) : null);
const moneyOrDash = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '—' : fmt.money(v));
const cents = (v) => Math.round((Number(v) || 0) * 100);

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

/* ---------- queries */
async function countRows(table, statuses, { live = false } = {}) {
  let q = sb.from(table).select('*', { count: 'exact', head: true }).in('status', statuses);
  if (live) q = q.is('deleted_at', null);
  const { count, error } = await q;
  if (error) throw error;
  if (typeof count !== 'number') throw new Error('นับจำนวนไม่ได้'); // a HEAD request to a missing table answers with no error and no count
  return count;
}

/**
 * Sum one money column over the rows dated in [from, to). Reads only id + that column, FETCH_MAX rows per request,
 * and keeps going by id while a request comes back full, so a busy month is never silently cut short.
 */
async function sumMonth(table, column, { from, to }, narrow) {
  let sum = 0, rows = 0, lastId = null, more = false;
  for (let page = 0; page < 50; page++) {
    let q = sb.from(table).select('id,' + column).gte('doc_date', from).lt('doc_date', to).order('id').limit(FETCH_MAX);
    if (narrow) q = narrow(q);
    if (lastId) q = q.gt('id', lastId);
    const { data, error } = await q;
    if (error) throw error;
    const list = data || [];
    for (const r of list) sum += cents(r[column]);
    rows += list.length;
    more = list.length === FETCH_MAX;
    if (!more) break;
    lastId = list[list.length - 1].id;
  }
  return { sum: sum / 100, rows, more };
}

/** Rows shared by a KPI card and a list: asked once per page view. */
function sources(today) {
  const cache = new Map();
  const once = (key, run) => () => {
    if (!cache.has(key)) cache.set(key, run().then(({ data, error }) => { if (error) throw error; return data || []; }));
    return cache.get(key);
  };
  return {
    forget: (key) => cache.delete(key),
    // milestones of cancelled projects are left out: nothing to follow up there
    milestones: once('milestones', () => sb.from('erp_milestones')
      .select('id,seq,title,due_date,amount,project_id,project:erp_projects!inner(code,name,company_id,status)')
      .eq('status', 'pending').lte('due_date', addDays(today, 14)).neq('project.status', 'cancelled')
      .order('due_date').order('seq').limit(FETCH_MAX)),
    invoices: once('invoices', () => sb.from('erp_invoices')
      .select('id,company_id,doc_no,due_date,total,paid_amount,customer:erp_customers(name)')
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

/* ---------- KPI cards. load(src, range, today) → { value, unit?, hint?, tone? } */
const KPIS = [
  {
    group: 'quotation', icon: 'quote', label: 'ใบเสนอราคาที่ยังเปิดอยู่', hint: 'ร่าง · รอส่ง · ส่งแล้วรอผล', to: 'quotation/quotes',
    load: async () => ({ value: fmt.num(await countRows('erp_quotations', QUOTE_OPEN, { live: true })), unit: 'ใบ' }),
  },
  {
    group: 'quotation', icon: 'chart', label: 'มูลค่าใบเสนอราคาเดือนนี้', hint: 'ไม่นับฉบับร่างและที่ยกเลิก', to: 'quotation/quotes',
    load: async (src, range) => {
      const res = await sumMonth('erp_quotations', 'total', range, (q) => q.is('deleted_at', null).not('status', 'in', '(draft,cancelled)'));
      return { value: (res.more ? '≥ ' : '') + fmt.money(res.sum), unit: 'บาท', hint: `${fmt.num(res.rows)}${res.more ? '+' : ''} ใบ · ไม่นับฉบับร่างและที่ยกเลิก` };
    },
  },
  {
    group: 'purchase', icon: 'truck', label: 'ใบสั่งซื้อรอรับของ', hint: 'ออกแล้ว แต่ยังรับของไม่ครบ', to: 'quotation-purchase/receive',
    load: async () => {
      const n = await countRows('erp_purchase_orders', PO_WAITING, { live: true });
      return { value: fmt.num(n), unit: 'ใบ', tone: n ? 'warn' : '' };
    },
  },
  {
    group: 'finance', icon: 'money', label: 'ลูกหนี้เกินกำหนดชำระ', hint: 'ใบแจ้งหนี้ที่เลยวันครบกำหนด', to: 'finance/invoices',
    load: async (src, range, today) => {
      const late = (await src.invoices()).filter((r) => r.due_date && r.due_date < today);
      const sum = late.reduce((s, r) => s + cents(r.total) - cents(r.paid_amount), 0) / 100;
      return { value: fmt.money(sum), unit: 'บาท', hint: late.length ? `${fmt.num(late.length)} ใบ เลยวันครบกำหนดแล้ว` : 'ไม่มีใบแจ้งหนี้ที่เกินกำหนด', tone: late.length ? 'danger' : 'ok' };
    },
  },
  {
    group: 'projects', icon: 'flag', label: 'งวดงานถึงกำหนดส่งมอบ', hint: 'ภายใน 14 วัน', to: 'projects/milestones',
    load: async (src, range, today) => {
      const rows = await src.milestones();
      const late = rows.filter((r) => r.due_date && r.due_date < today).length;
      return {
        value: fmt.num(rows.length) + (rows.length >= FETCH_MAX ? '+' : ''), unit: 'งวด',
        hint: late ? `เกินกำหนดแล้ว ${fmt.num(late)} งวด` : 'ภายใน 14 วัน · ไม่มีงวดเกินกำหนด', tone: late ? 'danger' : rows.length ? 'warn' : 'ok',
      };
    },
  },
];

/* ---------- "to follow up" lists. row(record, today) → { href, main, sub, companyId, top, due, late } */
const LISTS = [
  {
    key: 'milestones', group: 'projects', title: 'งวดงานถึงกำหนดส่งมอบ', hint: 'ยังไม่ส่งมอบ · เกินกำหนดหรือครบกำหนดภายใน 14 วัน', all: 'projects/milestones',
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
    key: 'invoices', group: 'finance', title: 'ใบแจ้งหนี้ค้างรับชำระ', hint: 'ออกแล้วหรือชำระบางส่วน · ตัวเลขคือยอดค้าง (บาท)', all: 'finance/invoices',
    row(r, today) {
      const due = dueInfo(r.due_date, today);
      return {
        href: '#/finance/invoices/' + encodeURIComponent(r.id), main: r.customer?.name || '—', sub: r.doc_no,
        companyId: r.company_id, top: moneyOrDash((cents(r.total) - cents(r.paid_amount)) / 100), due: due.text, late: due.late,
      };
    },
  },
  {
    key: 'shipments', group: 'purchase', title: 'ของนำเข้าใกล้ถึงหรือเลยกำหนด', hint: 'ยังไม่ถึง · กำหนดถึงภายใน 7 วันหรือเลยมาแล้ว', all: 'purchase/shipments',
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
    key: 'quotations', group: 'quotation', title: 'ใบเสนอราคาใกล้หมดอายุ', hint: 'ยังรอผล · ยืนราคาถึงภายใน 7 วันหรือหมดอายุแล้ว', all: 'quotation/quotes',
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

const MONTH = [
  { label: 'ออกใบแจ้งหนี้', unit: 'ใบ', hint: 'ยอดรวมภาษีมูลค่าเพิ่ม · ไม่นับร่างและที่ยกเลิก', to: 'finance/invoices',
    load: (range) => sumMonth('erp_invoices', 'total', range, (q) => q.not('status', 'in', '(draft,void)')) },
  { label: 'รับชำระแล้ว', unit: 'รายการ', hint: 'ยอดเงินที่รับจริง', to: 'finance/receipts/history',
    load: (range) => sumMonth('erp_receipts', 'amount', range) },
  { label: 'ค่าใช้จ่าย', unit: 'รายการ', hint: 'ตามวันที่ของรายการ', to: 'finance/expenses',
    load: (range) => sumMonth('erp_expenses', 'amount', range) },
];

/* ---------- page */
function mount(el, ctx) {
  const u = user();
  const today = fmt.today();
  const range = monthRange(today);
  const src = sources(today);
  let alive = true;
  let chartCleanup = null;

  const actions = [];
  if (can('write') && groupVisible('quotation')) actions.push({ label: 'สร้างใบเสนอราคา', icon: 'plus', primary: true, onClick: () => ctx.navigate('quotation/create') });
  if (can('write') && groupVisible('purchase')) actions.push({ label: 'สร้างใบสั่งซื้อ', icon: 'plus', onClick: () => ctx.navigate('quotation-purchase/create') });
  pageHeader(el, { title: `สวัสดี คุณ ${u.name}`, subtitle: `ภาพรวมงาน ณ วันที่ ${fmt.date(today)}`, actions });

  const section = (title, note) => h('div', { class: 'section-head' }, h('h3', null, title), note ? h('span', { class: 'note' }, note) : null);
  const failed = (e, retry) => h('div', { class: 'empty small' },
    h('div', null, 'โหลดข้อมูลส่วนนี้ไม่สำเร็จ'), h('div', { class: 'dim' }, dbError(e)),
    retry ? h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn small', type: 'button', onclick: retry }, 'ลองใหม่')) : null);

  /* --- KPI cards */
  const kpis = KPIS.filter((k) => groupVisible(k.group));
  if (kpis.length) {
    el.append(h('div', { class: 'kpi-grid' }, kpis.map((k) => {
      const value = h('div', { class: 'kpi-value' }, h('span', { class: 'skeleton', style: 'display:inline-block;width:96px;height:24px' }));
      const hint = h('div', { class: 'kpi-hint' }, k.hint);
      const card = h('a', { class: 'kpi', href: '#/' + k.to },
        h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon(k.icon)), h('span', null, k.label)), value, hint);
      k.load(src, range, today).then((res) => {
        if (!alive) return;
        value.replaceChildren(res.value, res.unit ? h('small', null, res.unit) : null);
        // hundreds of millions do not fit a narrow card at full size: step the type down instead of breaking the number
        const len = String(res.value).length;
        value.classList.toggle('long', len > 11 && len <= 14);
        value.classList.toggle('xlong', len > 14);
        if (res.hint) hint.textContent = res.hint;
        if (res.tone) card.classList.add(res.tone);
      }).catch((e) => {
        if (!alive) return;
        console.warn('home: kpi ' + k.label, e);
        value.textContent = '—';
        hint.textContent = 'โหลดไม่สำเร็จ: ' + dbError(e);
      });
      return card;
    })));
  }

  /* --- charts: erp/modules/charts-home.js draws into this container (render(host, ctx)); a quiet note stands in until it exists */
  const chartGroups = ['quotation', 'purchase', 'finance', 'cost'].filter(groupVisible);
  if (chartGroups.length) {
    const host = h('div', { class: 'home-charts' }, h('div', { class: 'card chart-box skeleton', 'aria-hidden': 'true' }));
    el.append(section('กราฟสรุป'), host);
    const noCharts = (text) => host.replaceChildren(h('div', { class: 'card empty small' },
      h('div', { class: 'big' }, icon('chart')), h('div', { class: 't' }, 'ยังไม่มีกราฟสรุป'), h('div', null, text)));
    import('./charts-home.js').then(async (mod) => {
      if (!alive) return;
      const render = mod.render || mod.default?.render || (typeof mod.default === 'function' ? mod.default : null);
      if (typeof render !== 'function') { noCharts('ส่วนกราฟยังไม่พร้อมใช้งาน'); return; }
      host.replaceChildren();
      const ret = await render(host, { navigate: ctx.navigate, params: [], today, range, groupVisible, groups: chartGroups });
      if (typeof ret === 'function') { if (alive) chartCleanup = ret; else ret(); }
    }).catch((e) => {
      if (!alive) return;
      console.warn('home: charts', e);
      noCharts('ส่วนกราฟยังไม่พร้อมใช้งาน ข้อมูลส่วนอื่นของหน้านี้ใช้ได้ตามปกติ');
    });
  }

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
        rows = (await src[def.key]()).filter((r) => !def.accept || def.accept(r)).map((r) => def.row(r, today));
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
  const lists = LISTS.filter((d) => groupVisible(d.group));
  if (lists.length) el.append(section('ต้องติดตาม', 'เรียงตามวันที่ใกล้ที่สุด · สีแดงคือเกินกำหนดแล้ว'), h('div', { class: 'grid-2' }, lists.map(listCard)));

  /* --- this month's money (Thailand time) */
  if (groupVisible('finance')) {
    el.append(section('การเงินเดือนนี้', `${fmt.date(range.from)} – ${fmt.date(addDays(range.to, -1))}`),
      h('div', { class: 'grid-3' }, MONTH.map((def) => {
        const value = h('div', { class: 'v' }, h('span', { class: 'skeleton', style: 'display:inline-block;width:110px;height:24px' }));
        const hint = h('div', { class: 'd' }, def.hint);
        def.load(range).then((res) => {
          if (!alive) return;
          value.replaceChildren((res.more ? '≥ ' : '') + fmt.money(res.sum), h('small', null, 'บาท'));
          hint.textContent = `${fmt.num(res.rows)}${res.more ? '+' : ''} ${def.unit} · ${def.hint}`;
        }).catch((e) => {
          if (!alive) return;
          console.warn('home: month ' + def.label, e);
          value.textContent = '—';
          hint.textContent = 'โหลดไม่สำเร็จ: ' + dbError(e);
        });
        return h('a', { class: 'card stat', href: '#/' + def.to }, h('div', { class: 'k' }, def.label), value, hint);
      })));
  }

  // Every block above belongs to a hidden menu group: say so instead of leaving an empty page.
  if (!kpis.length && !lists.length && !chartGroups.length && !groupVisible('finance')) {
    el.append(h('div', { class: 'card empty' }, h('div', { class: 'big' }, icon('home')),
      h('div', { class: 't' }, 'ยังไม่มีข้อมูลสรุปสำหรับบัญชีนี้'), h('div', null, 'เลือกเมนูทางซ้ายเพื่อเริ่มทำงาน หรือดูวิธีใช้ที่เมนู คู่มือ')));
  }

  return () => {
    alive = false;
    if (chartCleanup) { try { chartCleanup(); } catch (e) { console.error(e); } }
  };
}

export default {
  id: 'home',
  title: 'ภาพรวม',
  pages: [{ id: 'dashboard', title: 'ภาพรวม', mount }],
};
