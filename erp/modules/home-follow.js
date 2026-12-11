import { cardPeek } from '../card-peek.js';
// Home workflow: each stage opens its existing follow-up queue.
//
// HOW TO ADD A LINE FROM ANOTHER MODULE
//   Define the queue in FOLLOW_UPS and place its key in stages. An entry says
//     key      unique name (also the test hook data-follow="<key>")
//     group    main menu group key (erp/nav.js): gives the line the colour of that menu
//     icon     icon name from core.js
//     name     short words for the "nothing to follow up" line, e.g. 'หนังสือค้ำประกัน'
//     need     routes that must all be visible for this account, or the line is not shown and not queried
//     all      route of the list page that shows everything; allLabel is the text of that link
//     words    { late, soon, unit, money?, calm? } — see followLine() in erp/home-data.js
//     query(today)   → a Supabase query that returns ONLY what needs attention (late, or due soon), most urgent first
//     accept(r)?     drop a row after reading; order(a, b)? re-sort after reading
//     row(r, today, visible) → { href, main, sub, companyId?, top, due, late, baht? }
//   The line reads "<late words> N <unit>" (red) or "<soon words> N <unit>" (amber; blue when calm).
//   A click opens the rows; each row links to its document and the last link opens `all`.
// - Each permitted stage loads independently and retains its position.
// - Counts stop at FETCH_MAX rows ('200+').
import { sb, h, icon, fmt, dbError, statusBadge } from '../core.js';
import { MILESTONES_ON } from '../features.js';
import { plainMoney } from '../exec-data.js';
import { followLine } from '../home-data.js';

const LIST_MAX = 6;      // rows shown when a line is opened
const FETCH_MAX = 200;   // rows read per line
const PO_WAITING = ['issued', 'sent', 'ordered', 'partial'];
const SHIP_BADGE = { booked: ['จองแล้ว', 'blue'], in_transit: ['ระหว่างทาง', 'amber'], customs: ['ศุลกากร', 'purple'] };
const ISSUER_CODES = new Map([[1, 'SEI'], [2, 'BDS'], [3, 'SH'], [4, 'SWE']]);
const issuerBadge = (id) => (ISSUER_CODES.has(Number(id)) ? h('span', { class: 'badge gray', title: 'บริษัทผู้ออกเอกสาร' }, ISSUER_CODES.get(Number(id))) : null);
const moneyOrDash = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '—' : fmt.money(v));
const cents = (v) => Math.round((Number(v) || 0) * 100);

/* ---------- dates: plain 'YYYY-MM-DD' strings in Thailand time (fmt.today()) */
const utc = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const addDays = (ymd, n) => new Date(utc(ymd) + n * 86400000).toISOString().slice(0, 10);
const daysFrom = (today, ymd) => Math.round((utc(ymd) - utc(today)) / 86400000);
/** '4 ธ.ค. 2569 · เกิน 3 วัน' and whether the date has passed. none: the words when there is no date. */
function dueInfo(ymd, today, none = 'ไม่กำหนดวันครบ') {
  if (!ymd) return { text: none, late: false };
  const n = daysFrom(today, ymd);
  return { text: `${fmt.date(ymd)} · ${n < 0 ? `เกิน ${fmt.num(-n)} วัน` : n === 0 ? 'วันนี้' : `อีก ${fmt.num(n)} วัน`}`, late: n < 0 };
}

/* ---------- the lines. Add a module's line here (see the top of this file). */
export const FOLLOW_UPS = [
  {
    key: 'invoices', group: 'finance', icon: 'money', name: 'ใบแจ้งหนี้ถึงกำหนด',
    need: ['finance/invoices','finance/receipts'], all: 'finance/invoices', allLabel: 'เปิดทะเบียนใบแจ้งหนี้',
    words: { late: 'ลูกค้าจ่ายช้ากว่ากำหนด', soon: 'ใบแจ้งหนี้ครบกำหนดจ่ายใน 7 วัน', unit: 'ใบ', money: true },
    query: (today) => sb.from('erp_invoices')
      .select('id,company_id,doc_no,doc_date,due_date,total,paid_amount,customer:erp_customers(name)')
      .in('status', ['issued', 'partial']).lte('due_date', addDays(today, 7))
      .order('due_date').order('doc_no').limit(FETCH_MAX),
    accept: (r) => cents(r.total) - cents(r.paid_amount) > 0,
    row(r, today) {
      const due = dueInfo(r.due_date, today), out = (cents(r.total) - cents(r.paid_amount)) / 100;
      return {
        href: '#/finance/invoices/' + encodeURIComponent(r.id), main: r.customer?.name || '—', sub: r.doc_no,
        companyId: r.company_id, top: moneyOrDash(out), due: due.text, late: due.late, baht: out,
      };
    },
  },
  {
    key: 'orders', group: 'purchase', icon: 'cart', name: 'ใบสั่งซื้อรอของ',
    need: ['quotation-purchase/receive'], all: 'quotation-purchase/receive/waiting/year/all', allLabel: 'เปิดหน้ารอรับของทั้งหมด',
    words: { late: 'ใบสั่งซื้อเลยกำหนดรับของ', soon: 'ใบสั่งซื้อรอรับของ', unit: 'ใบ', calm: true },
    query: () => sb.from('erp_purchase_orders')
      .select('id,purchase_type,company_id,doc_no,status,total,currency,expected_date,supplier:erp_suppliers(name)')
      .is('deleted_at', null).in('status', PO_WAITING)
      .order('expected_date', { ascending: true, nullsFirst: false }).order('doc_no').limit(FETCH_MAX),
    row(r, today, visible) {
      const due = dueInfo(r.expected_date, today, 'ไม่กำหนดวันรับของ');
      const cur = r.currency && r.currency !== 'THB' ? ' ' + r.currency : '';
      return {
        href: visible('quotation-purchase/list') ? '#/quotation-purchase/list/' + encodeURIComponent(r.id) : '#/quotation-purchase/'+r.purchase_type+'-receive/waiting/year/all',
        main: r.supplier?.name || '—', sub: r.doc_no, companyId: r.company_id,
        amount:r.total, currency:r.currency || 'THB', top: moneyOrDash(r.total) + (r.total == null ? '' : cur), due: r.expected_date ? 'กำหนดรับ ' + due.text : due.text, late: due.late,
      };
    },
  },
  {
    key: 'quotations', group: 'quotation', icon: 'quote', name: 'ใบเสนอราคาใกล้หมดอายุ',
    need: ['quotation/quotes'], all: 'quotation/quotes', allLabel: 'เปิดหน้ารายการใบเสนอราคา',
    words: { late: 'ใบเสนอราคาหมดอายุแล้ว ลูกค้ายังไม่ตอบ', soon: 'ใบเสนอราคารอคำตอบ จะหมดอายุใน 7 วัน', unit: 'ใบ' },
    query: (today) => sb.from('erp_quotations')
      .select('id,company_id,doc_no,valid_until,total,title,customer:erp_customers(name)')
      .is('deleted_at', null).in('status', ['ready', 'sent']).lte('valid_until', addDays(today, 7))
      .order('valid_until').order('doc_no').limit(FETCH_MAX),
    row(r, today) {
      const due = dueInfo(r.valid_until, today);
      return {
        href: '#/sales/quotations/' + encodeURIComponent(r.id), main: r.customer?.name || '—',
        sub: [r.doc_no, r.title].filter(Boolean).join(' · '),
        companyId: r.company_id, amount:r.total, top: moneyOrDash(r.total), due: due.text, late: due.late,
      };
    },
  },
  {
    // milestones of cancelled projects are left out: nothing to follow up there
    key: 'milestones', group: 'projects', icon: 'flag', name: 'งวดงานส่งมอบ',
    need: ['projects/list', 'projects/milestones'], all: 'projects/milestones', allLabel: 'เปิดหน้างวดงานทั้งหมด',
    words: { late: 'งวดงานเลยกำหนดส่งมอบ', soon: 'งวดงานต้องส่งมอบใน 14 วัน', unit: 'งวด' },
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
        companyId: r.project?.company_id, amount:r.amount, top: moneyOrDash(r.amount), due: due.text, late: due.late,
      };
    },
  },
  {
    key: 'shipments', group: 'purchase', icon: 'truck', name: 'ของนำเข้า',
    need: ['purchase/shipments'], all: 'purchase/shipments', allLabel: 'เปิดหน้าของนำเข้าทั้งหมด',
    words: { late: 'ของนำเข้าเลยกำหนดถึง', soon: 'ของนำเข้าจะถึงใน 7 วัน', unit: 'รายการ' },
    query: (today) => sb.from('erp_shipments')
      .select('id,ref_no,eta,status,forwarder,po:erp_purchase_orders!po_id(company_id,doc_no,deleted_at,supplier:erp_suppliers(name))')
      .in('status', ['booked', 'in_transit', 'customs']).lte('eta', addDays(today, 7))
      .order('eta').order('ref_no').limit(FETCH_MAX),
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
    // bank guarantee (LG) register: letters not returned yet, past their end date or ending within 90 days
    key: 'guarantees', group: 'finance', icon: 'lock', name: 'หนังสือค้ำประกัน',
    need: ['finance/guarantees', 'finance/guarantees/follow'], all: 'finance/guarantees/follow', allLabel: 'เปิดหน้าติดตามหนังสือค้ำประกัน',
    words: { late: 'หนังสือค้ำประกันเลยกำหนดรับคืน', soon: 'หนังสือค้ำประกันครบกำหนดรับคืนใน 90 วัน', unit: 'ฉบับ' },
    query: (today) => sb.from('erp_guarantees').select('id,company_code,subject,letter_no,end_date,guarantee_amount')
      .eq('returned', false).is('deleted_at', null).lte('end_date', addDays(today, 90)).order('end_date').order('id').limit(FETCH_MAX),
    row(r, today) {
      const due = dueInfo(r.end_date, today);
      return {
        href: '#/finance/guarantees/' + r.id, main: r.subject,
        sub: [r.company_code, r.letter_no].filter(Boolean).join(' · '),
        amount:r.guarantee_amount, top: moneyOrDash(r.guarantee_amount), due: due.text, late: due.late,
      };
    },
  },
].filter((item) => MILESTONES_ON || item.key !== 'milestones');

const TAG = { danger: ['เกินกำหนด', 'red'], warn: ['ใกล้ถึงกำหนด', 'amber'], info: ['รออยู่', 'blue'] };

const stages = [
  ['quotations', 'เสนอราคา'], ['milestones', 'โครงการ'], ['shipments', 'สั่งซื้อ/นำเข้า'],
  ['orders', 'รับของและส่งมอบ'], ['invoices', 'วางบิลและรับเงิน'], ['guarantees', 'หนังสือค้ำประกัน'],
];

// Sum only known amounts from this queue. Never combine different currencies.
function stageAmounts(rows) {
  const totals = new Map();
  for (const row of rows) {
    const amount = row.baht ?? row.amount;
    if (amount == null || amount === '' || !Number.isFinite(Number(amount))) continue;
    const currency = row.currency || 'THB';
    totals.set(currency, (totals.get(currency) || 0) + cents(amount));
  }
  return [...totals].map(([currency, value]) => currency === 'THB' ? plainMoney(value / 100) : fmt.money(value / 100)+' '+currency);
}

/**
 * Draws the block into el. opts: { today: 'YYYY-MM-DD', visible(route) }.
 * → { shown: boolean, stop() }. shown is false when no line belongs to a visible menu (nothing is drawn).
 */
export function mountFollow(el, { today, visible }) {
  const names = new Map(stages);
  const defs = stages.map(([key]) => FOLLOW_UPS.find(d => d.key === key)).filter(d => d && d.need.every(visible));
  const showAmounts = visible('finance/invoices') && visible('finance/receipts');
  if (!defs.length) return { shown: false, stop() {} };
  let alive = true;
  const state = new Map();   // key → { rows } | { error }
  const opened = new Set();  // lines the reader opened stay open when a line is read again
  let selected = '';
  let renderedKey, renderedState;
  const rail = h('ol', { class:'pipeline-rail', 'aria-label':'ขั้นตอนงานตามลำดับ' });
  const panel = h('div', { id:'home-pipeline-detail', class:'pipeline-detail', hidden:true });
  const box = h('section', {class:'card pad-0 ov-follow home-pipeline', 'aria-label':'เส้นทางงาน'}, rail, panel);
  el.append(h('div', {class:'section-head'}, h('h3',null,'เส้นทางงาน'),
    h('span',{class:'note'},'เลือกขั้นเพื่อดูงานที่ต้องติดตามและเปิดเอกสาร')), box);

  async function read(def) {
    try {
      const { data, error } = await def.query(today);
      if (error) throw error;
      const found = (data || []).filter((r) => !def.accept || def.accept(r));
      state.set(def.key, { rows: (def.order ? [...found].sort(def.order) : found).map((r) => def.row(r, today, visible)), cut: (data || []).length >= FETCH_MAX });
    } catch (e) {
      console.warn('home: follow ' + def.key, e);
      state.set(def.key, { error: e });
    }
    if (alive) draw();
  }

  function item(def, line, rows) {
    const [tagText, tagTone] = TAG[line.tone];
    const first = rows[0];
    const rest = rows.length - LIST_MAX;
    const more = def.key === 'orders' ? [
      ['quotation-purchase/domestic-receive/waiting/year/all','รอรับของในประเทศ'],
      ['quotation-purchase/import-receive/waiting/year/all','รอรับของต่างประเทศ'],
    ] : [[def.all, rest > 0 ? `และอีก ${fmt.num(rest)}${line.cut ? '+' : ''} รายการ · ${def.allLabel}` : def.allLabel]];
    const node = h('details', { class: 'ov-item ' + line.tone, dataset: { follow: def.key, group: def.group } },
      h('summary', null,
        h('span', { class: 'ov-item-ico', 'aria-hidden': 'true' }, icon(def.icon)),
        h('span', { class: 'ov-item-main' },
          h('span', { class: 'ov-item-text' }, line.text),
          line.sub ? h('span', { class: 'ov-item-sub' }, line.sub) : null),
        first ? h('span', { class: 'ov-item-first' }, h('span', { class: 'a' }, first.main), h('span', { class: 'b' + (first.late ? ' late' : '') }, (rows.length > 1 ? 'เร่งที่สุด · ' : '') + first.due)) : null,
        h('span', { class: 'badge ' + tagTone }, tagText),
        h('span', { class: 'ov-item-open' }, 'ดูรายการ', icon('chevron-down', 'sm'))),
      h('div', { class: 'list' },
        rows.slice(0, LIST_MAX).map((r) => h('a', { class: 'list-row', href: r.href },
          h('div', { class: 'l' }, h('div', { class: 'a' }, r.main), h('div', { class: 'b' }, r.sub || '—', r.companyId != null ? [' ', issuerBadge(r.companyId)] : null)),
          h('div', { class: 'r' }, h('div', { class: 'a' }, r.top), h('div', { class: 'b' + (r.late ? ' late' : '') }, r.due)))),
        more.map(([route,label]) => h('a',{class:'list-row list-more',href:'#/'+route},label,icon('arrow','sm')))));
    cardPeek(node.querySelector('summary'), () => ({
      title:line.text, value:fmt.num(rows.length)+(line.cut ? '+' : '')+' รายการ', detail:line.sub || tagText,
      rows:rows.map(r=>[r.main,[r.sub,r.top?.textContent ?? r.top,r.due].filter(Boolean).join(' · ')]),
      original:true, actionLabel:node.open ? 'ย่อรายการ' : 'ดูทั้งหมด'
    }));
    node.open = opened.has(def.key);
    node.addEventListener('toggle', () => { if (node.open) opened.add(def.key); else opened.delete(def.key); });
    return node;
  }

  function draw() {
    const focusKey = rail.contains(document.activeElement) ? document.activeElement.dataset.stage : null;
    const max = Math.max(0,...defs.map(d=>state.get(d.key)?.rows?.length || 0));
    const complete = defs.every(d=>state.get(d.key)?.rows);
    box.setAttribute('aria-busy',String(defs.some(d=>!state.has(d.key))));
    rail.replaceChildren(...defs.map(def => {
      const st = state.get(def.key), rows = st?.rows;
      const line = rows && followLine(rows, def.words, st.cut);
      const amounts = rows && showAmounts ? stageAmounts(rows) : [];
      const on = selected === def.key;
      const count = line ? fmt.num(line.count)+(st.cut ? '+' : '') : '';
      const peak = complete && line?.count > 0 && line.count === max;
      const btn = h('button',{type:'button',class:'pipeline-step',
        dataset:{stage:def.key, group:def.group}, disabled:!st, 'aria-expanded':String(on),
        'aria-controls':panel.id, onclick:()=>{selected = on ? '' : def.key; draw();}},
        h('span',{class:'pipeline-icon','aria-hidden':'true'},icon(def.icon)),
        h('strong',{class:'pipeline-name'},names.get(def.key)),
        line ? h('span',{class:'pipeline-number'},count,h('small',null,' '+def.words.unit)) :
          st ? h('span',null,'โหลดไม่สำเร็จ') : h('span',{class:'skeleton','aria-label':'กำลังโหลด'},' '),
        amounts.length ? h('span',{class:'pipeline-money'},amounts.join(' · ')) : null,
        line?.late ? h('span',{class:'pipeline-late'},'เกินกำหนด '+fmt.num(line.late)+(st.cut && line.late===line.count ? '+' : '')) : null,
        peak ? h('span',{class:'pipeline-peak'},'ค้างมากสุด') : null);
      btn.classList.toggle('is-empty',line?.count===0);
      return h('li',null,btn);
    }));
    if (focusKey) rail.querySelector('[data-stage="'+focusKey+'"]')?.focus({preventScroll:true});
    const def = defs.find(d=>d.key===selected);
    const st = state.get(selected);
    // A different queue finishing its read must not replace a focused document link.
    if (renderedKey === selected && renderedState === st) return;
    renderedKey = selected;
    renderedState = st;
    panel.hidden = !def;
    panel.replaceChildren();
    if (!def) return;
    if (st?.error) {
      panel.append(h('p',null,'โหลด '+def.name+' ไม่สำเร็จ · '+dbError(st.error)),
        h('button',{type:'button',class:'btn small',onclick:()=>{
          rail.querySelector('[data-stage="'+def.key+'"]')?.focus();
          state.delete(def.key); draw(); read(def);
        }},'ลองใหม่'));
    } else if (!st) {
      panel.append(h('p',{role:'status'},'กำลังโหลด…'));
    } else if (!st.rows.length) {
      panel.append(h('p',null,def.name+' · ไม่มีเรื่องค้าง'));
    } else {
      const words = showAmounts ? def.words : {...def.words,money:false};
      const rows = !showAmounts && def.key!=='shipments' ? st.rows.map(r=>({...r,top:''})) : st.rows;
      panel.append(item(def,{...followLine(rows,words,st.cut),cut:st.cut},rows));
    }
    if (def.key === 'quotations') {
      const shortcuts = [
        ['quotation/requests','คำขอรอทำ','#/quotation/requests'],
        ['quotation/drafts','ฉบับร่าง','#/quotation/drafts/year/all'],
      ].filter(([route])=>visible(route));
      if (shortcuts.length) panel.append(h('nav',{class:'pipeline-shortcuts','aria-label':'รายการใบเสนอราคา'},
        shortcuts.map(([,label,href])=>h('a',{class:'btn small',href},label))));
    }
  }
  draw();
  defs.forEach(read);
  return { shown:true, stop() { alive=false; } };
}
