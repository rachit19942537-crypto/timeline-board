// ERP Survey — shared core: Supabase client, session, permissions, UI kit.
// This file is the only shared API for modules. The contract is documented in ERP-DEV.md.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Same project and public (anon) key as timeline.html. The anon key is public by design; data is protected by RLS.
const SUPABASE_URL = 'https://rjgwvkqayxnrrmmcbknk.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJqZ3d2a3FheXhucnJtbWNia25rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUzNTQwOTIsImV4cCI6MjExMDkzMDA5Mn0.6x9kECzAY94dVfO_-nbLVN3kUSk-JLx7ojHVVGPSY9c';

export const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/* ============================================================ session & permissions */
let _user = null;
export function user() { return _user; }

export const ROLE_LABEL = { admin: 'ผู้ดูแลระบบ', manager: 'ผู้จัดการ', staff: 'พนักงาน', viewer: 'ดูอย่างเดียว' };
const CAN = {
  write: ['admin', 'manager', 'staff'],
  delete: ['admin', 'manager'],
  admin: ['admin'],
};
export function can(action) {
  return !!_user && (CAN[action] || []).includes(_user.role);
}

const NET_MSG = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง';

/** Call the erp-auth function. Always resolves to { ok, ... } (never throws). */
export async function authCall(body) {
  try {
    const { data, error } = await sb.functions.invoke('erp-auth', { body });
    if (error) {
      console.warn('erp-auth', error.message || error);
      return { ok: false, error: 'network', message: NET_MSG };
    }
    if (!data || typeof data !== 'object') return { ok: false, error: 'server', message: 'ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง' };
    return data;
  } catch (e) {
    console.warn('erp-auth', e);
    return { ok: false, error: 'network', message: NET_MSG };
  }
}

async function loadErpUser(authUserId) {
  const { data, error } = await sb.from('erp_users').select('id,name,role,active').eq('auth_user_id', authUserId).maybeSingle();
  if (error) throw new Error(dbError(error));
  return data && data.active ? { id: data.id, name: data.name, role: data.role } : null;
}

/** Session helpers used by erp/app.js (modules do not need them). */
export const session = {
  /** Restore a saved login. Returns the ERP user or null. Throws (Thai message) when the server cannot be reached. */
  async restore() {
    const { data, error } = await sb.auth.getSession();
    if (error || !data?.session) { _user = null; return null; }
    const u = await loadErpUser(data.session.user.id);
    if (!u) { await session.signOut(); return null; }
    _user = u;
    return u;
  },
  /** Finish a login with the tokens returned by erp-auth. Returns the ERP user. Throws a Thai message on failure. */
  async start(tokens) {
    const { data, error } = await sb.auth.setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token });
    if (error || !data?.session) throw new Error('เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    const u = await loadErpUser(data.session.user.id);
    if (!u) { await session.signOut(); throw new Error('บัญชีนี้ถูกปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ'); }
    _user = u;
    return u;
  },
  /** Re-read name and role of the logged-in user (after the admin edits their own row). */
  async refresh() {
    const { data } = await sb.auth.getSession();
    if (!data?.session) return null;
    const u = await loadErpUser(data.session.user.id);
    if (u) _user = u;
    return u;
  },
  async signOut() {
    _user = null;
    lookup.clear();
    company.clear();
    try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { console.warn('signOut', e); }
  },
};

/* ============================================================ small helpers */
export function round2(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const getPath = (row, key) => (key && key.includes('.') ? key.split('.').reduce((o, k) => (o == null ? o : o[k]), row) : row?.[key]);

/** Element builder. attrs: { class, style (string|object), dataset, onclick/oninput/..., any attribute }. kids: nodes, strings, numbers, arrays, null. */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs && typeof attrs === 'object' && !(attrs instanceof Node) && !Array.isArray(attrs)) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class' || k === 'className') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : String(v);
      else if (k === 'style') { if (typeof v === 'string') el.style.cssText = v; else Object.assign(el.style, v); }
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden' || k === 'readOnly') el[k] = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  } else if (attrs != null) {
    kids.unshift(attrs);
  }
  const add = (kid) => {
    if (kid == null || kid === false || kid === true) return;
    if (Array.isArray(kid)) kid.forEach(add);
    else el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  };
  kids.forEach(add);
  return el;
}

/* ============================================================ formatting */
const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const BKK_OFFSET_MS = 7 * 3600 * 1000;

/** Any date-like value → 'YYYY-MM-DD' in Thailand time ('' when empty/invalid). */
function toYmd(d) {
  if (d == null || d === '') return '';
  if (typeof d === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.trim());
    if (m) return m[0];
  }
  const t = d instanceof Date ? d.getTime() : new Date(d).getTime();
  if (!Number.isFinite(t)) return '';
  return new Date(t + BKK_OFFSET_MS).toISOString().slice(0, 10);
}

export const fmt = {
  /** 1234.5 → '1,234.50'. Empty → '—'. */
  money(n) {
    if (n == null || n === '' || !Number.isFinite(Number(n))) return '—';
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  },
  /** Number with thousands separators and up to `digits` decimals. Empty → '—'. */
  num(n, digits = 0) {
    if (n == null || n === '' || !Number.isFinite(Number(n))) return '—';
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits });
  },
  /** '2026-12-04' or a timestamp → '4 ธ.ค. 2569'. Empty → '—'. */
  date(d) {
    const s = toYmd(d);
    if (!s) return '—';
    const [y, m, day] = s.split('-').map(Number);
    return `${day} ${TH_MONTH[m - 1]} ${y + 543}`; // non-breaking spaces: a date never wraps
  },
  /** Timestamp → '4 ธ.ค. 2569 14:05' (Thailand time). */
  dateTime(d) {
    if (d == null || d === '') return '—';
    const t = new Date(d).getTime();
    if (!Number.isFinite(t)) return '—';
    return `${fmt.date(d)} ${new Date(t + BKK_OFFSET_MS).toISOString().slice(11, 16)}`;
  },
  /** Value for <input type="date">: 'YYYY-MM-DD' or ''. */
  dateInput(d) { return toYmd(d); },
  /** Today in Thailand as 'YYYY-MM-DD'. */
  today() { return toYmd(new Date()); },
};

const RAISED = {
  not_allowed: 'คุณไม่มีสิทธิ์ทำรายการนี้',
  no_items: 'ต้องมีรายการอย่างน้อย 1 รายการ',
  too_many_items: 'รายการมากเกินไป (ไม่เกิน 300 รายการ)',
  bad_number: 'ตัวเลขไม่ถูกต้อง กรุณาตรวจจำนวน ราคา ส่วนลด และอัตราภาษี',
  customer_required: 'กรุณาเลือกลูกค้า',
  supplier_required: 'กรุณาเลือกผู้ขาย',
  not_found: 'ไม่พบเอกสารนี้ อาจถูกลบไปแล้ว',
  conflict: 'มีคนอื่นแก้ไขเอกสารนี้ไปก่อนแล้ว กรุณาโหลดใหม่แล้วแก้อีกครั้ง (ข้อมูลที่พิมพ์ยังอยู่)',
  locked_status: 'เอกสารสถานะนี้แก้ไขไม่ได้แล้ว',
  overpaid: 'ยอดรับชำระเกินยอดค้างของใบแจ้งหนี้',
  invoice_not_open: 'ใบแจ้งหนี้นี้ยังไม่ออกหรือถูกยกเลิก จึงรับชำระไม่ได้',
  has_receipts: 'ใบแจ้งหนี้นี้มีการรับชำระแล้ว ต้องลบรายการรับชำระก่อนจึงจะยกเลิกได้',
  bad_status: 'เปลี่ยนสถานะเอกสารแบบนี้ไม่ได้',
};
const RAISED_RE = new RegExp('(?:^|[^a-z_])(' + Object.keys(RAISED).join('|') + ')(?![a-z_])');

/** Supabase / network error → Thai message. */
export function dbError(error) {
  if (!error) return 'เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ';
  if (typeof error === 'string') return error;
  const code = String(error.code || '');
  const msg = String(error.message || error.error_description || error.msg || '');
  const details = String(error.details || '');
  if (!code && /[฀-๿]/.test(msg)) return msg;
  // named exceptions raised by the ERP database functions (erp_save_document, receipts trigger, erp_next_doc_no)
  if (!code || code === 'P0001' || code === '42501') {
    const m = RAISED_RE.exec(msg);
    if (m) return RAISED[m[1]];
  }
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(msg)) return NET_MSG;
  if (code === '23505') {
    const m = /\)=\((.*)\) already exists/.exec(details);
    return m ? `ข้อมูลซ้ำ: มีรายการที่ใช้ "${m[1]}" อยู่แล้ว` : 'ข้อมูลซ้ำกับรายการที่มีอยู่แล้ว';
  }
  if (code === '23503') {
    return /still referenced/i.test(details) || /violates foreign key constraint .* on table/i.test(msg) && /update or delete/i.test(msg)
      ? 'ลบไม่ได้ เพราะมีเอกสารอื่นอ้างถึงรายการนี้อยู่'
      : 'ข้อมูลอ้างอิงไม่ถูกต้อง รายการที่เลือกอาจถูกลบไปแล้ว';
  }
  if (code === '23502') {
    const m = /column "([^"]+)"/.exec(msg);
    return m ? `กรอกข้อมูลไม่ครบ (ช่อง ${m[1]})` : 'กรอกข้อมูลไม่ครบ';
  }
  if (code === '23514') return 'ข้อมูลไม่ผ่านเงื่อนไขของระบบ กรุณาตรวจสอบค่าที่กรอก';
  if (code === '22P02' || code === '22007' || code === '22003') return 'รูปแบบข้อมูลไม่ถูกต้อง กรุณาตรวจสอบตัวเลขและวันที่';
  if (code === '42501' || /not_allowed|permission denied|row-level security/i.test(msg)) return 'คุณไม่มีสิทธิ์ทำรายการนี้';
  if (code === 'PGRST301' || /JWT expired|invalid JWT|refresh token/i.test(msg)) return 'หมดเวลาการเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่';
  if (code === 'PGRST116') return 'ไม่พบข้อมูล หรือคุณไม่มีสิทธิ์ทำรายการนี้';
  return 'เกิดข้อผิดพลาด: ' + (msg || code || 'ไม่ทราบสาเหตุ');
}

/* ============================================================ toast */
let toastHost = null;
export function toast(message, type = 'ok') {
  if (!toastHost || !toastHost.isConnected) {
    toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const kind = ['ok', 'err', 'info'].includes(type) ? type : 'ok';
  const icon = kind === 'err' ? '⚠️' : kind === 'info' ? 'ℹ️' : '✅';
  const el = h('div', { class: 'toast ' + kind }, h('span', null, icon), h('span', null, String(message ?? '')));
  toastHost.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const ttl = kind === 'err' ? 6000 : 3200;
  const kill = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); };
  const timer = setTimeout(kill, ttl);
  el.addEventListener('click', () => { clearTimeout(timer); kill(); });
  return el;
}

/* ============================================================ modal base */
const modalStack = [];
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || !modalStack.length) return;
  ev.preventDefault();
  ev.stopPropagation();
  modalStack[modalStack.length - 1].requestClose();
}, true);

function openModal({ title, size = '', onRequestClose }) {
  const prevFocus = document.activeElement;
  const body = h('div', { class: 'modal-body' });
  const foot = h('div', { class: 'modal-foot' });
  const closeBtn = h('button', { class: 'icon-btn', type: 'button', title: 'ปิด (Esc)', 'aria-label': 'ปิด' }, '✕');
  const box = h('div', { class: 'modal ' + size, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || '' },
    h('div', { class: 'modal-head' }, h('h3', null, title || ''), closeBtn), body, foot);
  const backdrop = h('div', { class: 'modal-backdrop' }, box);
  let closed = false;
  const api = {
    box, body, foot, backdrop,
    requestClose() { (onRequestClose || api.close)(); },
    close() {
      if (closed) return;
      closed = true;
      const i = modalStack.indexOf(api);
      if (i >= 0) modalStack.splice(i, 1);
      backdrop.classList.remove('show');
      setTimeout(() => backdrop.remove(), 160);
      if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') prevFocus.focus();
    },
    focusFirst() {
      const first = box.querySelector('[autofocus]') ||
        body.querySelector('input:not([type=hidden]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled])') ||
        foot.querySelector('.btn.primary, .btn.danger, .btn');
      if (first) { first.focus(); if (first.select && first.type !== 'date') { try { first.select(); } catch { /* not selectable */ } } }
    },
  };
  closeBtn.addEventListener('click', () => api.requestClose());
  // keep Tab inside the dialog
  box.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Tab') return;
    const f = [...box.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter((e) => !e.disabled && e.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
  });
  document.body.append(backdrop);
  modalStack.push(api);
  requestAnimationFrame(() => backdrop.classList.add('show'));
  return api;
}

/** Yes/no dialog. Enter = confirm, Esc = cancel. */
export function confirmBox(message, { okText = 'ตกลง', cancelText = 'ยกเลิก', danger = false, title } = {}) {
  return new Promise((resolve) => {
    const done = (v) => { m.close(); resolve(v); };
    const m = openModal({ title: title || (danger ? 'ยืนยันการทำรายการ' : 'ยืนยัน'), size: 'narrow', onRequestClose: () => done(false) });
    m.body.append(h('p', { style: 'white-space:pre-line' }, String(message ?? '')));
    const ok = h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'button', onclick: () => done(true) }, okText);
    m.foot.append(h('button', { class: 'btn', type: 'button', onclick: () => done(false) }, cancelText), ok);
    ok.focus();
  });
}

/* ============================================================ page pieces */
/** Page title row. actions: [{ label, onClick, primary, danger, icon }] */
export function pageHeader(el, { title, subtitle, actions = [] } = {}) {
  const acts = (actions || []).filter(Boolean).map((a) =>
    h('button', { class: 'btn' + (a.primary ? ' primary' : '') + (a.danger ? ' danger' : ''), type: 'button', onclick: a.onClick },
      a.icon ? h('span', null, a.icon) : null, a.label));
  const head = h('div', { class: 'page-head' },
    h('div', { class: 'titles' }, h('h2', null, title || ''), subtitle ? h('div', { class: 'subtitle' }, subtitle) : null),
    acts.length ? h('div', { class: 'actions' }, acts) : null);
  el.append(head);
  return head;
}

/** Loading placeholder. Returns the element (remove it or clear the parent when data arrives). */
export function loadingBox(el, text = 'กำลังโหลด…') {
  const box = h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' ', text);
  el.append(box);
  return box;
}

/** Empty / placeholder card. */
export function emptyBox(el, { icon = '📭', title = 'ยังไม่มีข้อมูล', text = '', action } = {}) {
  const box = h('div', { class: 'card empty' },
    h('div', { class: 'big' }, icon), h('div', { class: 't' }, title), text ? h('div', null, text) : null,
    action ? h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: action.onClick }, action.label)) : null);
  el.append(box);
  return box;
}

/** Colored status pill. map: { draft: ['ร่าง', 'gray'], ... } colors: gray blue green amber red purple */
export function statusBadge(status, map = {}) {
  const [label, color] = map[status] || [status == null || status === '' ? '—' : String(status), 'gray'];
  return h('span', { class: 'badge ' + (color || 'gray') }, label);
}

/* ============================================================ data table */
/**
 * columns: [{ key, label, align, format(value, row), width, sortable }]   key may be a path like 'customer.name'
 * rows: array, or null to show a loading state. Returns { update(rows), el }.
 */
export function dataTable(el, { columns = [], rows = [], onRow, empty = 'ยังไม่มีข้อมูล', search, pageSize = 25 } = {}) {
  let all = rows, q = '', page = 0, sortKey = null, sortDir = 1;
  const searchInput = search && search.length
    ? h('input', { class: 'input dt-search', type: 'search', placeholder: 'ค้นหา…', 'aria-label': 'ค้นหา', oninput: (e) => { q = e.target.value.trim().toLowerCase(); page = 0; draw(); } })
    : null;
  const countEl = h('div', { class: 'dt-count' });
  const thead = h('thead');
  const tbody = h('tbody');
  const pager = h('div', { class: 'dt-pager' });
  const wrap = h('div', { class: 'dt' },
    searchInput ? h('div', { class: 'dt-tools' }, searchInput, countEl) : null,
    h('div', { class: 'dt-scroll' }, h('table', { class: 'dt' }, thead, tbody)), pager);

  function drawHead() {
    thead.replaceChildren(h('tr', null, columns.map((c) => {
      const sortable = c.sortable !== false && !!c.key;
      const th = h('th', { class: [c.align === 'right' ? 'right' : c.align === 'center' ? 'center' : '', sortable ? 'sortable' : ''].filter(Boolean).join(' '), style: c.width ? { width: typeof c.width === 'number' ? c.width + 'px' : c.width } : null },
        c.label ?? '', sortable && sortKey === c.key ? (sortDir > 0 ? ' ▲' : ' ▼') : '');
      if (sortable) th.addEventListener('click', () => { if (sortKey === c.key) sortDir = -sortDir; else { sortKey = c.key; sortDir = 1; } draw(); });
      return th;
    })));
  }

  function draw() {
    drawHead();
    if (all == null) {
      tbody.replaceChildren(h('tr', null, h('td', { colspan: columns.length || 1 }, h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' กำลังโหลด…'))));
      countEl.textContent = ''; pager.replaceChildren();
      return;
    }
    let list = all;
    if (q && search) list = list.filter((r) => search.some((k) => String(getPath(r, k) ?? '').toLowerCase().includes(q)));
    if (sortKey) {
      list = [...list].sort((a, b) => {
        const x = getPath(a, sortKey), y = getPath(b, sortKey);
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        if (typeof x === 'number' && typeof y === 'number') return (x - y) * sortDir;
        return String(x).localeCompare(String(y), 'th', { numeric: true }) * sortDir;
      });
    }
    const pages = Math.max(1, Math.ceil(list.length / pageSize));
    if (page >= pages) page = pages - 1;
    const slice = list.slice(page * pageSize, page * pageSize + pageSize);
    countEl.textContent = q ? `พบ ${list.length} จาก ${all.length} รายการ` : `${all.length} รายการ`;

    if (!slice.length) {
      const msg = q ? `ไม่พบรายการที่ตรงกับ "${q}"` : empty;
      tbody.replaceChildren(h('tr', null, h('td', { colspan: columns.length || 1 },
        h('div', { class: 'empty' }, h('div', { class: 'big' }, q ? '🔍' : '📭'), h('div', null, msg)))));
    } else {
      tbody.replaceChildren(...slice.map((row) => {
        const tr = h('tr', onRow ? { class: 'click', tabindex: '0' } : null, columns.map((c) => {
          const v = c.key ? getPath(row, c.key) : undefined;
          let out = c.format ? c.format(v, row) : v;
          if (out == null || out === '') out = h('span', { class: 'dim' }, '—');
          return h('td', { class: c.align === 'right' ? 'right' : c.align === 'center' ? 'center' : '' }, out);
        }));
        if (onRow) {
          tr.addEventListener('click', (ev) => { if (!ev.target.closest('button, a, input, select, label')) onRow(row); });
          tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target === tr) onRow(row); });
        }
        return tr;
      }));
    }
    pager.replaceChildren();
    if (pages > 1) {
      pager.append(
        h('button', { class: 'btn small', type: 'button', disabled: page === 0, onclick: () => { page--; draw(); } }, '‹ ก่อนหน้า'),
        h('span', null, `หน้า ${page + 1} / ${pages}`),
        h('button', { class: 'btn small', type: 'button', disabled: page >= pages - 1, onclick: () => { page++; draw(); } }, 'ถัดไป ›'));
    }
  }

  el.append(wrap);
  draw();
  return { el: wrap, update(next) { all = next; draw(); } };
}

/* ============================================================ form dialog */
/**
 * fields: [{ key, label, type, required, options, placeholder, min, max, step, full, help, nullable, validate, disabled, maxlength }]
 * type: 'text' | 'textarea' | 'number' | 'money' | 'date' | 'select' | 'checkbox' | 'pin'
 * Values returned: text/textarea/pin → string ('' when empty, or null when field.nullable), number/money → number|null,
 * date → 'YYYY-MM-DD'|null, select → the option's value|null, checkbox → boolean.
 * onSubmit(values): async; throw (Error or Supabase error) to keep the dialog open and show the message.
 * extra(bodyEl, api): add custom content under the fields. api = { getValues(), setValue(key, v), field(key), setError(msg), onChange(fn) }.
 * Resolves with the saved values, or null when cancelled.
 */
export function openForm({ title, fields = [], values = {}, onSubmit, submitText = 'บันทึก', cancelText = 'ยกเลิก', wide = false, extra } = {}) {
  return new Promise((resolve) => {
    let dirty = false, busy = false;
    const listeners = [];
    const ctl = {};
    const uid = 'f' + Math.random().toString(36).slice(2, 8);

    const finish = (result) => { m.close(); resolve(result); };
    const tryCancel = async () => {
      if (busy) return;
      if (dirty && !(await confirmBox('ปิดหน้าต่างนี้โดยไม่บันทึก?\nข้อมูลที่กรอกไว้จะหายไป', { okText: 'ปิดโดยไม่บันทึก', cancelText: 'กลับไปแก้ไข', danger: true }))) return;
      finish(null);
    };
    const m = openModal({ title, size: wide ? 'wide' : '', onRequestClose: tryCancel });

    const errBox = h('div', { class: 'form-error', role: 'alert', hidden: true });
    const grid = h('div', { class: 'form-grid' });
    const extraHost = h('div', { class: 'form-extra' });
    const formId = uid + '-form';
    const form = h('form', { id: formId, novalidate: true, autocomplete: 'off' }, errBox, grid, extraHost);
    m.body.append(form);

    for (const f of fields) {
      const id = `${uid}-${f.key}`;
      const init = values?.[f.key];
      let input;
      const common = { id, name: f.key, disabled: !!f.disabled };
      if (f.type === 'textarea') {
        input = h('textarea', { ...common, placeholder: f.placeholder, rows: f.rows || 3, maxlength: f.maxlength });
        input.value = init ?? '';
      } else if (f.type === 'select') {
        input = h('select', common);
        const opts = f.options || [];
        const hasInit = init != null && init !== '' && opts.some((o) => String(o.value) === String(init));
        if (!f.required || !hasInit) input.append(h('option', { value: '' }, f.placeholder || '— เลือก —'));
        for (const o of opts) input.append(h('option', { value: String(o.value) }, o.label ?? String(o.value)));
        input.value = hasInit ? String(init) : '';
      } else if (f.type === 'checkbox') {
        input = h('input', { ...common, type: 'checkbox' });
        input.checked = !!init;
      } else if (f.type === 'number' || f.type === 'money') {
        input = h('input', { ...common, type: 'number', inputmode: 'decimal', placeholder: f.placeholder, min: f.min, max: f.max, step: f.step ?? (f.type === 'money' ? '0.01' : 'any') });
        input.value = init == null || init === '' ? '' : String(init);
      } else if (f.type === 'date') {
        input = h('input', { ...common, type: 'date', min: f.min, max: f.max });
        input.value = fmt.dateInput(init);
      } else if (f.type === 'pin') {
        input = h('input', { ...common, type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 8, autocomplete: 'new-password', placeholder: f.placeholder || 'ตัวเลข 4–8 หลัก' });
        input.value = init ?? '';
      } else {
        input = h('input', { ...common, type: 'text', placeholder: f.placeholder, maxlength: f.maxlength });
        input.value = init ?? '';
      }
      const errEl = h('div', { class: 'err', hidden: true });
      const label = h('label', { for: id }, f.label ?? f.key, f.required && f.type !== 'checkbox' ? h('span', { class: 'req' }, '*') : null);
      const wrap = f.type === 'checkbox'
        ? h('div', { class: 'field check' + (f.full ? ' full' : '') }, input, label)
        : h('div', { class: 'field' + (f.full || f.type === 'textarea' ? ' full' : '') }, label, input, f.help ? h('div', { class: 'help' }, f.help) : null, errEl);
      if (f.type === 'checkbox' && f.help) wrap.append(h('span', { class: 'help' }, f.help));
      grid.append(wrap);
      ctl[f.key] = { f, input, wrap, errEl };
    }

    const read = (c) => {
      const { f, input } = c;
      if (f.type === 'checkbox') return input.checked;
      if (f.type === 'number' || f.type === 'money') {
        if (input.value.trim() === '') return null;
        const n = Number(input.value);
        return Number.isFinite(n) ? (f.type === 'money' ? round2(n) : n) : null;
      }
      if (f.type === 'date') return input.value || null;
      if (f.type === 'select') {
        if (input.value === '') return null;
        const o = (f.options || []).find((x) => String(x.value) === input.value);
        return o ? o.value : input.value;
      }
      const s = f.type === 'pin' ? input.value : input.value.trim();
      return s === '' && f.nullable ? null : s;
    };
    const collect = () => {
      const out = { ...(values || {}) };
      for (const k of Object.keys(ctl)) out[k] = read(ctl[k]);
      return out;
    };
    const showError = (msg) => { errBox.textContent = msg || ''; errBox.hidden = !msg; if (msg) errBox.scrollIntoView({ block: 'nearest' }); };
    const fieldError = (c, msg) => { c.wrap.classList.toggle('invalid', !!msg); c.errEl.textContent = msg || ''; c.errEl.hidden = !msg; };

    const api = {
      getValues: collect,
      setValue(key, v) {
        const c = ctl[key];
        if (!c) return;
        if (c.f.type === 'checkbox') c.input.checked = !!v;
        else if (c.f.type === 'date') c.input.value = fmt.dateInput(v);
        else c.input.value = v == null ? '' : String(v);
      },
      field: (key) => ctl[key]?.input || null,
      setError: showError,
      onChange(fn) { listeners.push(fn); },
      markDirty() { dirty = true; },
    };

    const changed = (ev) => {
      dirty = true;
      const key = ev.target?.name;
      if (key && ctl[key]) fieldError(ctl[key], '');
      for (const fn of listeners) { try { fn(key && ctl[key] ? key : null, collect()); } catch (e) { console.error(e); } }
    };
    form.addEventListener('input', changed);
    form.addEventListener('change', changed);

    const submitBtn = h('button', { class: 'btn primary', type: 'submit', form: formId }, submitText);
    const cancelBtn = h('button', { class: 'btn', type: 'button', onclick: tryCancel }, cancelText);
    m.foot.append(cancelBtn, submitBtn);

    form.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); form.requestSubmit(); }
    });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (busy) return;
      showError('');
      const vals = collect();
      let firstBad = null;
      for (const c of Object.values(ctl)) {
        const { f } = c;
        const v = vals[f.key];
        let msg = '';
        if (f.required && f.type !== 'checkbox' && (v == null || v === '')) msg = 'กรุณากรอกช่องนี้';
        else if ((f.type === 'number' || f.type === 'money') && c.input.value.trim() !== '' && v == null) msg = 'กรุณากรอกเป็นตัวเลข';
        else if ((f.type === 'number' || f.type === 'money') && v != null && f.min != null && v < Number(f.min)) msg = `ต้องไม่น้อยกว่า ${f.min}`;
        else if ((f.type === 'number' || f.type === 'money') && v != null && f.max != null && v > Number(f.max)) msg = `ต้องไม่เกิน ${f.max}`;
        else if (f.type === 'pin' && v && !/^[0-9]{4,8}$/.test(v)) msg = 'PIN ต้องเป็นตัวเลข 4–8 หลัก';
        else if (typeof f.validate === 'function') msg = f.validate(v, vals) || '';
        fieldError(c, msg);
        if (msg && !firstBad) firstBad = c;
      }
      if (firstBad) { firstBad.input.focus(); return; }
      busy = true;
      submitBtn.disabled = true; cancelBtn.disabled = true;
      const oldLabel = submitBtn.textContent;
      submitBtn.replaceChildren(h('span', { class: 'spinner', style: 'width:14px;height:14px;border-top-color:#fff' }), ' กำลังบันทึก…');
      try {
        if (onSubmit) await onSubmit(vals);
        busy = false;
        finish(vals);
      } catch (e) {
        console.warn('form submit:', dbError(e), e);
        showError(dbError(e));
      } finally {
        busy = false;
        submitBtn.disabled = false; cancelBtn.disabled = false;
        submitBtn.textContent = oldLabel;
      }
    });

    if (typeof extra === 'function') {
      try { extra(extraHost, api); } catch (e) { console.error(e); showError(dbError(e)); }
    }
    if (!extraHost.childNodes.length) extraHost.remove();
    m.focusFirst();
  });
}

/* ============================================================ line items editor */
/**
 * items: [{ product_id, description, qty, unit, unit_price, amount }]
 * products: rows from lookup('products') → adds a product picker that fills description, unit and price.
 * priceKey: product column used for the price ('price' default; 'cost' for purchase orders).
 * Returns { getItems(), subtotal(), setItems(items) }. Blank lines are dropped by getItems().
 */
export function itemsEditor(el, { items = [], onChange, products, readOnly = false, priceKey = 'price' } = {}) {
  const hasProducts = Array.isArray(products) && products.length > 0;
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  let rows = [];
  const norm = (it = {}) => ({
    product_id: it.product_id ?? null,
    description: it.description ?? '',
    qty: it.qty == null || it.qty === '' ? 1 : num(it.qty),
    unit: it.unit ?? '',
    unit_price: it.unit_price == null || it.unit_price === '' ? 0 : num(it.unit_price),
  });
  const amountOf = (r) => round2(num(r.qty) * num(r.unit_price));
  const isBlank = (r) => !r.product_id && !String(r.description).trim() && amountOf(r) === 0;

  const list = h('div');
  const sumEl = h('span', { class: 'sum' });
  const addBtn = readOnly ? null : h('button', { class: 'btn small', type: 'button', onclick: () => { addRow(); focusRow(rows.length - 1); } }, '+ เพิ่มรายการ');
  const head = h('div', { class: 'items-head' },
    hasProducts ? h('div', null, 'สินค้า/บริการ') : null, h('div', null, 'รายละเอียด'),
    h('div', { class: 'right' }, 'จำนวน'), h('div', null, 'หน่วย'), h('div', { class: 'right' }, 'ราคา/หน่วย'), h('div', { class: 'right' }, 'จำนวนเงิน'), h('div'));
  const wrap = h('div', { class: 'items' + (hasProducts ? '' : ' no-product') }, head, list,
    h('div', { class: 'items-foot' }, addBtn, h('span', { class: 'muted', style: 'margin-left:auto' }, 'รวม'), sumEl));
  sumEl.style.marginLeft = '0';

  const api = {
    getItems: () => rows.filter((r) => !isBlank(r)).map((r) => ({
      product_id: r.product_id || null, description: String(r.description).trim(), qty: num(r.qty),
      unit: String(r.unit ?? '').trim(), unit_price: num(r.unit_price), amount: amountOf(r),
    })),
    subtotal: () => round2(rows.reduce((s, r) => s + amountOf(r), 0)),
    setItems(next) { rows = (next || []).map(norm); if (!rows.length && !readOnly) rows.push(norm()); draw(); },
  };
  const fire = () => {
    sumEl.textContent = fmt.money(api.subtotal());
    if (typeof onChange === 'function') { try { onChange(api.getItems()); } catch (e) { console.error(e); } }
  };
  function addRow(it) { rows.push(norm(it)); draw(); fire(); }
  function focusRow(i) { list.children[i]?.querySelector('select, input')?.focus(); }

  function rowEl(r, i) {
    if (readOnly) {
      const p = hasProducts ? products.find((x) => x.id === r.product_id) : null;
      return h('div', { class: 'items-row' },
        hasProducts ? h('div', { class: 'c-product' }, p ? p.name : h('span', { class: 'dim' }, '—')) : null,
        h('div', { class: 'c-desc' }, r.description || h('span', { class: 'dim' }, '—')),
        h('div', { class: 'right' }, h('div', { class: 'm-lbl' }, 'จำนวน'), fmt.num(r.qty, 4)),
        h('div', null, h('div', { class: 'm-lbl' }, 'หน่วย'), r.unit || '—'),
        h('div', { class: 'right' }, h('div', { class: 'm-lbl' }, 'ราคา/หน่วย'), fmt.money(r.unit_price)),
        h('div', { class: 'amt' }, h('div', { class: 'm-lbl' }, 'จำนวนเงิน'), fmt.money(amountOf(r))), h('div'));
    }
    const amt = h('span', null, fmt.money(amountOf(r)));
    const upd = () => { amt.textContent = fmt.money(amountOf(r)); fire(); };
    const desc = h('input', { type: 'text', placeholder: 'รายละเอียด', 'aria-label': 'รายละเอียด', value: r.description, oninput: (e) => { r.description = e.target.value; fire(); } });
    const qty = h('input', { type: 'number', inputmode: 'decimal', step: 'any', min: '0', 'aria-label': 'จำนวน', value: String(r.qty), oninput: (e) => { r.qty = e.target.value; upd(); } });
    const unit = h('input', { type: 'text', placeholder: 'หน่วย', 'aria-label': 'หน่วย', value: r.unit, oninput: (e) => { r.unit = e.target.value; fire(); } });
    const price = h('input', { type: 'number', inputmode: 'decimal', step: '0.01', 'aria-label': 'ราคาต่อหน่วย', value: String(r.unit_price), oninput: (e) => { r.unit_price = e.target.value; upd(); } });
    let sel = null;
    if (hasProducts) {
      sel = h('select', { 'aria-label': 'สินค้า/บริการ', onchange: (e) => {
        r.product_id = e.target.value || null;
        const p = products.find((x) => x.id === r.product_id);
        if (p) {
          r.description = p.name || ''; desc.value = r.description;
          r.unit = p.unit || ''; unit.value = r.unit;
          r.unit_price = num(p[priceKey]); price.value = String(r.unit_price);
        }
        upd();
      } }, h('option', { value: '' }, '— พิมพ์เอง —'),
      products.filter((p) => p.active !== false || p.id === r.product_id).map((p) => h('option', { value: p.id }, (p.sku ? p.sku + ' · ' : '') + p.name)));
      sel.value = r.product_id || '';
    }
    const del = h('button', { class: 'icon-btn', type: 'button', title: 'ลบรายการนี้', 'aria-label': 'ลบรายการนี้', onclick: () => {
      rows.splice(i, 1);
      if (!rows.length) rows.push(norm());
      draw(); fire();
    } }, '🗑️', h('span', { class: 'm-only' }, 'ลบรายการนี้'));
    const row = h('div', { class: 'items-row' },
      sel ? h('div', { class: 'c-product' }, sel) : null,
      h('div', { class: 'c-desc' }, desc),
      h('div', null, h('div', { class: 'm-lbl' }, 'จำนวน'), qty),
      h('div', null, h('div', { class: 'm-lbl' }, 'หน่วย'), unit),
      h('div', null, h('div', { class: 'm-lbl' }, 'ราคา/หน่วย'), price),
      h('div', { class: 'amt' }, h('div', { class: 'm-lbl' }, 'จำนวนเงิน'), amt),
      h('div', { class: 'c-del right' }, del));
    // Enter moves to the next line (adds one at the end) instead of submitting the surrounding form.
    row.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || ev.ctrlKey || ev.metaKey || ev.target.tagName === 'BUTTON') return;
      ev.preventDefault();
      if (i === rows.length - 1) addRow();
      focusRow(i + 1);
    });
    return row;
  }
  function draw() {
    list.replaceChildren(...rows.map(rowEl));
    if (readOnly && !rows.length) list.append(h('div', { class: 'items-row' }, h('div', { class: 'muted', style: 'grid-column:1/-1' }, 'ไม่มีรายการ')));
    sumEl.textContent = fmt.money(api.subtotal());
  }

  el.append(wrap);
  api.setItems(items);
  return api;
}

/* ============================================================ cached lists, company, document numbers */
const LOOKUPS = {
  customers: () => sb.from('erp_customers').select('*').is('deleted_at', null).order('name').limit(2000),
  suppliers: () => sb.from('erp_suppliers').select('*').is('deleted_at', null).order('name').limit(2000),
  products: () => sb.from('erp_products').select('*').is('deleted_at', null).order('name').limit(2000),
  projects: () => sb.from('erp_projects').select('*').order('code', { ascending: false }).limit(2000),
  users: () => sb.from('erp_users').select('id,name,role,active').order('name').limit(500),
};
const lookupCache = new Map();
/** Cached list for selects. Rejects with an Error carrying a Thai message. */
export function lookup(name) {
  if (!LOOKUPS[name]) return Promise.reject(new Error('ไม่รู้จักรายการ: ' + name));
  if (!lookupCache.has(name)) {
    const p = LOOKUPS[name]().then(({ data, error }) => {
      if (error) throw new Error(dbError(error));
      return data || [];
    });
    p.catch(() => lookupCache.delete(name));
    lookupCache.set(name, p);
  }
  return lookupCache.get(name);
}
lookup.clear = (name) => { if (name) lookupCache.delete(name); else lookupCache.clear(); };

let companyCache = null;
/** Row of erp_company (cached). */
export function company() {
  if (!companyCache) {
    companyCache = sb.from('erp_company').select('*').eq('id', 1).maybeSingle().then(({ data, error }) => {
      if (error) throw new Error(dbError(error));
      return data || { id: 1, name: '', vat_rate: 7 };
    });
    companyCache.catch(() => { companyCache = null; });
  }
  return companyCache;
}
company.clear = () => { companyCache = null; };

/** Next document number, e.g. nextDocNo('QT') → 'QT-2026-0001'. Uses up a number: call only when really saving. */
export async function nextDocNo(type) {
  const { data, error } = await sb.rpc('erp_next_doc_no', { p_type: type });
  if (error) throw new Error(dbError(error));
  return data;
}

/**
 * Save a quotation / PO / invoice with its lines in one database transaction (see "Saving documents" in ERP-DEV.md).
 * kind: 'quotation' | 'po' | 'invoice'. Returns what erp_save_document returns; throws the Supabase error (show it with dbError).
 */
export async function saveDocument(kind, { id, header, items, expectedUpdatedAt } = {}) {
  const { data, error } = await sb.rpc('erp_save_document', {
    p_kind: kind,
    p_id: id ?? null,
    p_header: header,
    p_items: items,
    p_expected_updated_at: expectedUpdatedAt ?? null,
  });
  if (error) throw error;
  return data;
}

/* ============================================================ printing */
const PRINT_CSS = `
@page { size: A4; margin: 14mm 14mm 16mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: 'Sarabun', 'Leelawadee UI', sans-serif; font-size: 11pt; line-height: 1.6; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.co { display: flex; justify-content: space-between; gap: 16px; border-bottom: 2px solid #1e3a8a; padding-bottom: 10px; margin-bottom: 14px; }
.co .name { font-size: 17px; font-weight: 700; color: #1e3a8a; }
.co .en { font-size: 13px; color: #444; }
.co .info { font-size: 13px; color: #333; white-space: pre-line; }
.co .doc { text-align: right; }
.co .doc h1 { margin: 0; font-size: 20px; font-weight: 700; color: #1e3a8a; }
h2 { font-size: 14px; margin: 14px 0 6px; } h3 { font-size: 13px; margin: 12px 0 4px; }
p { margin: 0 0 6px; }
table { font-variant-numeric: tabular-nums; width: 100%; border-collapse: collapse; }
table.doc th { background: #eef3ff; text-align: left; font-weight: 600; border: 1px solid #c8d3ea; padding: 6px 8px; }
table.doc td { border: 1px solid #d5dcec; padding: 6px 8px; vertical-align: top; }
table.doc tr { break-inside: avoid; }
.right { text-align: right; } .center { text-align: center; } .muted { color: #555; } .nowrap { white-space: nowrap; }
.meta { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 24px; margin-bottom: 12px; }
.meta .box { border: 1px solid #d5dcec; border-radius: 6px; padding: 8px 10px; }
.meta .k { color: #555; font-size: 13px; }
.totals { margin: 10px 0 0 auto; width: 46%; }
.totals td { padding: 4px 8px; } .totals .grand td { font-weight: 700; font-size: 14px; border-top: 1.5px solid #1e3a8a; }
.sign { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 46px; text-align: center; break-inside: avoid; }
.sign .line { border-top: 1px solid #555; padding-top: 6px; margin-top: 44px; }
.note { margin-top: 12px; white-space: pre-line; }
`;

/**
 * Print view (A4, Thai font) with the company header. bodyHtml is inserted as HTML: escape user text with esc().
 * Classes available inside bodyHtml: table.doc, .meta > .box (.k), table.totals (.grand), .sign > div > .line, .note, .right, .center, .muted.
 */
export async function printDoc({ title = '', bodyHtml = '' } = {}) {
  let co = null;
  try { co = await company(); } catch (e) { console.warn('printDoc company', e); }
  const lines = [co?.address, [co?.phone ? 'โทร. ' + co.phone : '', co?.email || ''].filter(Boolean).join('  ·  '), co?.tax_id ? 'เลขประจำตัวผู้เสียภาษี ' + co.tax_id : '']
    .filter(Boolean).map(esc).join('\n');
  const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${PRINT_CSS}</style></head><body>
<div class="co"><div><div class="name">${esc(co?.name || '')}</div>${co?.name_en ? `<div class="en">${esc(co.name_en)}</div>` : ''}<div class="info">${lines}</div></div>
<div class="doc"><h1>${esc(title)}</h1></div></div>
${bodyHtml}
</body></html>`;
  document.querySelectorAll('iframe.print-frame').forEach((f) => f.remove());
  const frame = h('iframe', { class: 'print-frame', 'aria-hidden': 'true', tabindex: '-1', style: 'position:fixed;right:0;bottom:0;width:0;height:0;border:0' });
  document.body.append(frame);
  await new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); frame.srcdoc = html; });
  try { await Promise.race([frame.contentDocument.fonts.ready, new Promise((r) => setTimeout(r, 2500))]); } catch { /* fonts API missing */ }
  try {
    frame.contentWindow.focus();
    frame.contentWindow.print();
  } catch (e) {
    console.warn('print', e);
    toast('เปิดหน้าพิมพ์ไม่ได้ กรุณาลองใหม่อีกครั้ง', 'err');
  }
  return frame;
}
