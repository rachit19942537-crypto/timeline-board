// Projects & Milestones module (erp/modules/projects.js)
import {
  icon, sb, user,
  can,
  h,
  toast,
  confirmBox,
  pageHeader,
  dataTable,
  openForm,
  lookup,
  nextDocNo,
  fmt,
  statusBadge,
  dbError,
  round2,
} from '../core.js';
import { projectCashReceipts } from './finance.js';
import { projectStations, stationCounts, stageFilter, budgetOnly, amountLabel, openFirst, listTotals, STATIONS, SHEET_STAGE } from '../project-stations.js';
import { stationStrip, miniStrip, stationCountLine, jobChips, rememberFlowMove, flowMove } from './project-stations-view.js';
import { RESULTS, tidy, norm, splitYear, yearLabel, deptOptions, fyOf, fyOptions, budgetType, typeOptions, NO_TYPE } from '../bids-data.js';
import { companyChip } from '../company-colour.js';
import { routeAllowed } from '../nav.js';
import { MILESTONES_ON } from '../features.js';
import { PROJECT_STATUS_CHOICES, visibleFlowKey, settleProjectStatus } from '../project-status.js';
import { JOB_HINT, jobKey, jobProblem } from '../job-link.js';
import { projectJobSection } from './project-job.js';
import { ensureDriveStyles, DRIVE_LINK_FIELD, driveFolderPatch, driveOpenButton, projectDocumentsSection } from './project-drive-view.js';

const MAX_MONEY = 999999999999.99; // numeric(14,2)

// The outcome of the offer or tender recorded on the project (erp_projects.bid_result, migration 0017). A job that
// was not won is kept as a stopped project (the database sets status cancelled); the screens say why it stopped.
const BID_RESULT = Object.fromEntries(RESULTS.map((r) => [r.key, [r.label, r.tone]]));
const NOT_WON = { lost: BID_RESULT.lost, not_joined: BID_RESULT.not_joined };
// The badge, the menu and the filter all use the flow step (or a stop). The sheet word is a small line under เสนอราคา.
const flowAt = (project) => visibleFlowKey(project, project?._station);
function flowBadge(project) {
  const key = flowAt(project);
  const choice = PROJECT_STATUS_CHOICES.find((c) => c.key === key);
  const label = key === 'closed' ? 'ปิดงาน' : (choice?.label || key);
  const badge = h('span', { class: 'badge ' + (choice?.tone || 'gray') }, label);
  const sheet = key === 'quote' ? project?._station?.sheetLabel : '';
  const moved = flowMove(project?.id);
  return h('span', { class: 'pj-flow-badge' + (moved ? ' pj-flow-flip' : '') }, badge, sheet ? h('small', { class: 'pj-sheet-sub' }, sheet) : null);
}
function columnMissing(error) {
  const text = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`;
  return error?.code === '42703' || /manual_stage/.test(text);
}
function saveError(error) {
  return columnMissing(error)
    ? 'ยังบันทึกขั้นที่ตั้งเองไม่ได้ เพราะฐานข้อมูลยังไม่มีช่องนี้ รันไฟล์ 0043 ก่อน'
    : dbError(error);
}

// The open status menu, if any. One at a time, so a second badge closes the first.
let openStatusMenu = null;

function choiceLabel(key) {
  return PROJECT_STATUS_CHOICES.find((c) => c.key === key)?.label || key;
}

function undoToast(message, onUndo) {
  let host = document.querySelector('.toasts');
  if (!host) {
    host = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(host);
  }
  const btn = h('button', { type: 'button', class: 'btn small' }, 'เลิกทำ');
  const el = h('div', { class: 'toast ok pj-status-toast' },
    h('span', { class: 'toast-ico' }, icon('check')),
    h('span', null, message),
    btn);
  host.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const kill = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); };
  const timer = setTimeout(kill, 8000);
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    clearTimeout(timer);
    btn.disabled = true;
    try { await onUndo(); } finally { kill(); }
  });
  el.addEventListener('click', (e) => { if (e.target === btn) return; clearTimeout(timer); kill(); });
}

/** Badge that opens the one status menu. A reader sees the plain badge. Saving writes only the columns that change. */
function statusControl(project, reload, asAction = false) {
  // asAction: a plain "เปลี่ยนสถานะ" button for the row's action column, opening the same menu as the badge.
  const badge = asAction ? 'เปลี่ยนสถานะ' : flowBadge(project);
  if (!can('write')) return asAction ? null : badge;
  const current = flowAt(project);
  const btn = h('button', {
    type: 'button',
    class: asAction ? 'btn small pj-status-action' : 'pj-status-btn',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    'aria-label': `เปลี่ยนสถานะ ตอนนี้ ${choiceLabel(current)}`,
    title: 'กดเพื่อเปลี่ยนสถานะ',
  }, badge, icon('chevron-down', 'sm'));

  const close = () => {
    if (openStatusMenu?.btn !== btn) return;
    openStatusMenu.menu.remove();
    document.removeEventListener('keydown', openStatusMenu.onKey, true);
    document.removeEventListener('pointerdown', openStatusMenu.onAway, true);
    window.removeEventListener('resize', openStatusMenu.onReflow);
    window.removeEventListener('scroll', openStatusMenu.onReflow, true);
    btn.setAttribute('aria-expanded', 'false');
    openStatusMenu = null;
  };

  const place = (menu) => {
    const r = btn.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    menu.style.width = `${width}px`;
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - width - 8));
    menu.style.left = `${left}px`;
    const height = menu.offsetHeight;
    const below = window.innerHeight - r.bottom;
    const top = below < Math.min(height, 200) && r.top > below
      ? Math.max(8, r.top - height - 6)
      : Math.min(r.bottom + 6, Math.max(8, window.innerHeight - height - 8));
    menu.style.top = `${top}px`;
  };

  const open = () => {
    if (openStatusMenu?.btn === btn) { close(); return; }
    if (openStatusMenu) {
      openStatusMenu.menu.remove();
      document.removeEventListener('keydown', openStatusMenu.onKey, true);
      document.removeEventListener('pointerdown', openStatusMenu.onAway, true);
      window.removeEventListener('resize', openStatusMenu.onReflow);
      window.removeEventListener('scroll', openStatusMenu.onReflow, true);
      openStatusMenu.btn.setAttribute('aria-expanded', 'false');
      openStatusMenu = null;
    }
    const items = [];
    const sheetLine = current === 'quote' && project._station?.sheetLabel
      ? `รายละเอียดจากชีตงานงบ: ${project._station.sheetLabel}` : '';
    const menu = h('div', { class: 'pj-status-menu', role: 'menu', 'aria-label': 'เปลี่ยนสถานะโครงการ' },
      sheetLine ? h('p', { class: 'pj-status-note' }, sheetLine) : null,
      h('p', { class: 'pj-status-note' }, 'ขั้นของงาน'),
    );
    const addItem = (choice) => {
      const on = choice.key === current;
      const landed = on && flowMove(project.id)?.toKey === choice.key;
      const item = h('button', {
        type: 'button',
        class: 'pj-status-item' + (landed ? ' pj-status-land' : ''),
        role: 'menuitemradio',
        'aria-checked': on ? 'true' : 'false',
        tabindex: '-1',
      },
      h('span', { 'aria-hidden': 'true' }, on ? icon('check', 'sm') : null),
      h('b', null, choice.label),
      h('small', null, project.bid_result === 'won' && choice.key === 'won' ? `${choice.hint} · บันทึกไว้แล้ว` : choice.hint));
      item.addEventListener('click', (e) => { e.stopPropagation(); pick(choice.key); });
      items.push(item);
      menu.append(item);
    };
    for (const choice of PROJECT_STATUS_CHOICES) {
      if (choice.kind === 'stop' && !menu.querySelector('[data-stops]')) {
        menu.append(h('p', { class: 'pj-status-note', 'data-stops': '1' }, 'สถานะหยุด'));
      }
      addItem(choice);
    }
    document.body.append(menu);
    place(menu);
    btn.setAttribute('aria-expanded', 'true');
    (items.find((el) => el.getAttribute('aria-checked') === 'true') || items[0])?.focus();

    const onKey = (e) => {
      if (!menu.isConnected) return;
      const i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); return; }
      if (e.key === 'Tab') { close(); return; }
      if (i < 0) {
        if (e.key === 'ArrowDown' || e.key === 'Home') { e.preventDefault(); items[0].focus(); }
        else if (e.key === 'ArrowUp' || e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
        return;
      }
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
    };
    const onAway = (e) => {
      if (e.type === 'pointerdown' && (menu.contains(e.target) || btn.contains(e.target))) return;
      close();
    };
    const onReflow = () => { if (menu.isConnected) place(menu); };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onAway, true);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    openStatusMenu = { btn, menu, onKey, onAway, onReflow };
  };

  const pick = async (key) => {
    close();
    const plan = settleProjectStatus(project, key, { paperKey: project._station?.paperKey });
    if (plan.error) { toast(plan.error, 'err'); return; }
    if (plan.unchanged) return;
    if (plan.confirm) {
      const ok = await confirmBox(`${plan.confirm}\n\nเปลี่ยนสถานะหรือไม่`, { okText: 'เปลี่ยน', cancelText: 'ไม่เปลี่ยน', title: 'เปลี่ยนสถานะ' });
      if (!ok) return;
    }
    btn.disabled = true;
    try {
      const { data, error } = await sb.from('erp_projects').update(plan.patch).eq('id', project.id).select('id').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('ยังไม่ได้บันทึก: ไม่พบโครงการนี้ หรือคุณไม่มีสิทธิ์แก้ไข');
      undoToast(`เปลี่ยนเป็น “${choiceLabel(key)}” แล้ว`, async () => {
        const back = await sb.from('erp_projects').update(plan.before).eq('id', project.id).select('id').maybeSingle();
        if (back.error || !back.data) {
          toast(back.error ? dbError(back.error) : 'เลิกทำไม่ได้', 'err');
          return;
        }
        toast('คืนสถานะเดิมแล้ว', 'ok');
        rememberFlowMove(project.id, key, current);
        await reload();
      });
      rememberFlowMove(project.id, current, key);
      await reload();
    } catch (err) {
      toast(saveError(err), 'err');
    } finally {
      btn.disabled = false;
    }
  };

  btn.addEventListener('click', (e) => { e.stopPropagation(); open(); });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && openStatusMenu?.btn !== btn) { e.preventDefault(); e.stopPropagation(); open(); }
  });
  return btn;
}
const hasBidFacts = (p) => Boolean(p.fiscal_year_label || p.dept_code || p.dept_name || p.product || p.quantity != null || p.unit_price != null
  || p.bid_result || p.winner || p.runner_up || p.bid_date || p.source_ref);
const MAX_UNIT_PRICE = 99999999999999.99; // numeric(16,2)

const MILESTONE_STATUS = {
  pending: ['รอส่งมอบ', 'gray'],
  delivered: ['ส่งมอบแล้ว', 'blue'],
  invoiced: ['วางบิลแล้ว', 'amber'],
  paid: ['รับเงินแล้ว', 'green'],
};

const QUOTATION_STATUS = {
  draft: ['ฉบับร่าง', 'gray'],
  ready: ['เสร็จเรียบร้อย', 'blue'],
  sent: ['ส่งแล้ว', 'blue'],
  sent_line: ['ส่งลูกค้าแล้ว · จบงาน', 'green'],
  won: ['ได้รับงาน', 'green'],
  lost: ['ไม่ได้งาน', 'amber'],
  cancelled: ['ยกเลิก', 'red'],
};

const PO_STATUS = {
  draft: ['ฉบับร่าง', 'gray'],
  issued: ['ออกแล้ว · รอส่งผู้ขาย', 'blue'],
  sent: ['ส่งผู้ขายแล้ว · รอของ', 'blue'],
  ordered: ['สั่งซื้อแล้ว · รอของ', 'blue'],
  partial: ['รับของบางส่วน', 'amber'],
  received: ['รับของครบแล้ว', 'green'],
  cancelled: ['ยกเลิก', 'red'],
};

const ISSUER_CODES = new Map([[1, 'SEI'], [2, 'BDS'], [3, 'SH'], [4, 'SWE']]);
function issuerCode(id) { return ISSUER_CODES.get(Number(id)) || '—'; }
function issuerBadge(id) {
  return h('span', { class: 'badge gray', title: 'บริษัทผู้ออกเอกสาร' }, issuerCode(id));
}
function moneyOrDash(value) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
  return fmt.money(value);
}

const INVOICE_STATUS = {
  draft: ['ฉบับร่าง', 'gray'],
  issued: ['ออกใบแจ้งหนี้', 'blue'],
  partial: ['ชำระบางส่วน', 'amber'],
  paid: ['ชำระแล้ว', 'green'],
  void: ['ยกเลิก', 'red'],
};

function ensureStyles() {
  ensureDriveStyles();
  if (document.getElementById('erp-projects-css')) return;
  const link = document.createElement('link');
  link.id = 'erp-projects-css';
  link.rel = 'stylesheet';
  link.href = 'erp/modules/projects.css';
  document.head.appendChild(link);
}

function statusOptions(map, includeAll = false) {
  const opts = Object.entries(map).map(([value, [label]]) => ({ value, label }));
  return includeAll ? [{ value: '', label: 'ทุกสถานะ' }, ...opts] : opts;
}

function makeMap(rows, labelKey = 'name') {
  const map = new Map();
  for (const r of rows || []) map.set(r.id, r[labelKey] || '');
  return map;
}

function cleanVal(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

function assertValidDate(d, label) {
  const msg = dateProblem(d, label);
  if (msg) throw new Error(msg);
}

// Date boxes accept years such as 2569 (Buddhist era) or 20266 (a slipped key): refuse them with a clear message.
function dateProblem(d, label) {
  if (!d) return '';
  return /^(19|20)\d{2}-\d{2}-\d{2}$/.test(d) ? '' : `${label}ไม่ถูกต้อง กรุณาตรวจปี (ใช้ปี ค.ศ. เช่น ${fmt.today().slice(0, 4)})`;
}

const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function newId() {
  return crypto.randomUUID();
}

/**
 * Insert a row whose id was chosen by the browser when the form opened. If an earlier try did reach the database but
 * its answer was lost (bad connection), the retry hits the primary key: that means "already saved", not an error,
 * so saving again never creates a second copy.
 */
async function insertOnce(table, row) {
  const { data, error } = await sb.from(table).insert(row).select('id').maybeSingle();
  if (!error) {
    if (!data) throw new Error('ยังไม่ได้บันทึก: คุณอาจไม่มีสิทธิ์เพิ่มข้อมูลนี้');
    return data;
  }
  if (error.code === '23505' && /_pkey/.test(`${error.message} ${error.details}`)) {
    const found = await sb.from(table).select('id').eq('id', row.id).maybeSingle();
    if (found.error) throw found.error;
    if (found.data) return found.data;
  }
  throw error;
}

function diffDays(fromYmd, toYmd) {
  if (!fromYmd || !toYmd) return 0;
  const a = new Date(fromYmd + 'T00:00:00');
  const b = new Date(toYmd + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}

function formatPeriod(start, end) {
  if (!start && !end) return '—';
  if (!start) return `ครบกำหนด ${fmt.date(end)}`; // a job with only the end of its contract (the sheet gives no start)
  const s = start ? fmt.date(start) : 'ไม่ระบุ';
  const e = end ? fmt.date(end) : 'ไม่ระบุ';
  return `${s} – ${e}`;
}

function isOverdueMilestone(m, today) {
  return m.status === 'pending' && Boolean(m.due_date) && m.due_date < today;
}

function stopClick(fn) {
  return (e) => {
    e.stopPropagation();
    fn(e);
  };
}

// ---------- Add / Edit Project Form
// One form for every job: an ordinary project and a bidding job are the same record, so the bidding fields (fiscal
// year, department, product, quantity, unit price, outcome, winner, runner-up) are part of it and all optional.
// preset: values for a new project that starts from another record; preset.company_id is the company of the job.
export async function openProjectForm(project, onSaved, preset = null) {
  const isEdit = Boolean(project);
  let customers = [];
  let users = [];
  let companies = [];
  let known = [];
  try {
    const [custList, userList, coRes, knownRes] = await Promise.all([
      lookup('customers'), lookup('users'),
      sb.from('erp_company').select('id,code,short_name,name').order('id'),
      sb.from('erp_projects').select('fiscal_year_label,dept_code,product,winner,runner_up').order('created_at', { ascending: false }).limit(1000),
    ]);
    if (coRes.error) throw coRes.error;
    customers = custList; users = userList; companies = coRes.data || [];
    known = knownRes.error ? [] : knownRes.data || []; // only suggestions for the text boxes: the form opens without them
  } catch (err) {
    toast(dbError(err), 'err');
    return;
  }
  const companyOpts = companies.map((c) => ({ value: c.id, label: [c.code, [c.name, c.short_name].find((n) => n && n !== c.code)].filter(Boolean).join(' — ') }));
  const text = (key, label, extra = {}) => ({ key, label, type: 'text', maxlength: 300, ...extra });
  const isNotWon = (result) => result === 'lost' || result === 'not_joined';

  const customerOpts = customers
    .filter((c) => c.active !== false || c.id === project?.customer_id)
    .map((c) => ({ value: c.id, label: c.code ? `${c.code} — ${c.name}` : c.name }));

  const userOpts = users
    .filter((u) => u.active !== false || u.id === project?.manager_id)
    .map((u) => ({ value: u.id, label: u.name }));

  // kept for the whole dialog, so a second press of "save" after a network error cannot create a second project
  const draftId = newId();
  let draftCode = null;

  await openForm({
    title: isEdit ? `แก้ไขโครงการ ${project.code}` : preset?.title || 'เพิ่มโครงการใหม่',
    submitText: isEdit ? 'บันทึกการแก้ไข' : 'สร้างโครงการ',
    wide: true,
    fields: [
      {
        key: 'name',
        label: 'ชื่อโครงการ',
        type: 'text',
        required: true,
        full: true,
        placeholder: 'เช่น โครงการสำรวจรังวัด... หรือชื่องานประมูล',
      },
      { key: 'company_id', label: 'บริษัท', type: 'select', required: true, options: companyOpts, help: 'บริษัทของเราที่รับงานนี้ หรือที่เข้าเสนอราคา' },
      {
        key: 'customer_id',
        label: 'ลูกค้า',
        type: 'select',
        placeholder: '— ไม่ระบุลูกค้า —',
        options: customerOpts,
      },
      { key: 'status', label: 'สถานะ', type: 'select', required: true, options: PROJECT_STATUS_CHOICES.map((c) => ({ value: c.key, label: c.label })) },
      text('job_no', 'เลขจ๊อบ', { maxlength: 20, placeholder: 'เช่น JS69001', validate: (v) => jobProblem(v),
        help: 'ใส่เมื่อได้งาน · ' + JOB_HINT + ' · ใบสั่งซื้อ รายการรับเงิน และ LG ของงานนี้ใช้เลขนี้ร่วมกัน' }),
      { key: 'contract_value', label: 'มูลค่าสัญญา (บาท)', type: 'money', min: 0, max: MAX_MONEY, step: '0.01', help: 'ไม่รวมภาษีมูลค่าเพิ่ม · ถ้ายังเป็น 0 ระบบคิดจาก จำนวน × ราคาต่อหน่วย ให้ และแก้เองได้' },
      {
        key: 'manager_id',
        label: 'ผู้จัดการโครงการ',
        type: 'select',
        placeholder: '— ไม่ระบุผู้จัดการโครงการ —',
        options: userOpts,
      },
      { key: 'start_date', label: 'วันที่เริ่มต้น', type: 'date', validate: (v) => dateProblem(v, 'วันที่เริ่มต้น') },
      {
        key: 'end_date',
        label: 'วันที่สิ้นสุด',
        type: 'date',
        validate: (v, all) =>
          dateProblem(v, 'วันที่สิ้นสุด') || (v && all.start_date && v < all.start_date ? 'วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น' : ''),
      },
      DRIVE_LINK_FIELD,
      // ---- the bidding side of the job (a heading is put above these in `extra`)
      { key: 'bid_result', label: 'ผลการเสนองาน', type: 'select', placeholder: '— ยังไม่ระบุ —', options: RESULTS.map((r) => ({ value: r.key, label: r.label })),
        help: '“ไม่ได้งาน” และ “ไม่ได้เข้าร่วม” เก็บเป็นงานที่จบแล้ว ไม่นับในยอดของโครงการที่ดำเนินอยู่' },
      text('fiscal_year_label', 'ปีงบประมาณ', { maxlength: 60, placeholder: 'เช่น 70', help: 'พิมพ์ตามที่ใช้เรียก เช่น 70 หรือ 70 / งบกองทุน 69' }),
      text('dept_code', 'กรม / หน่วยงาน (ชื่อย่อ)', { maxlength: 60, placeholder: 'เช่น DGR', help: 'ระบบเก็บเป็นตัวพิมพ์ใหญ่ เพื่อให้ “Rid” กับ “RID” นับรวมกัน' }),
      text('dept_name', 'ชื่อเต็มหน่วยงาน', { placeholder: 'ไม่บังคับ' }),
      text('product', 'สินค้า', { placeholder: 'ไม่บังคับ' }),
      { key: 'quantity', label: 'จำนวน', type: 'number', min: 0, max: 999999999999 },
      { key: 'unit_price', label: 'ราคาต่อหน่วย (บาท)', type: 'money', min: 0, max: MAX_UNIT_PRICE },
      text('winner', 'ผู้ได้งาน (เมื่อไม่ใช่บริษัทของเรา)', { maxlength: 200, help: 'กรอกได้เมื่อผลเป็น “ไม่ได้งาน” หรือ “ไม่ได้เข้าร่วม”' }),
      text('runner_up', 'คู่เทียบ', { maxlength: 200, placeholder: 'ไม่บังคับ' }),
      { key: 'bid_date', label: 'วันที่เสนอราคา / ประมูล', type: 'date', validate: (v) => dateProblem(v, 'วันที่เสนอราคา / ประมูล') },
      { key: 'note', label: 'หมายเหตุ', type: 'textarea', full: true, placeholder: 'รายละเอียดเพิ่มเติม...' },
    ],
    values: {
      name: project?.name || preset?.name || '',
      company_id: project?.company_id || preset?.company_id || '',
      bid_result: project?.bid_result || '',
      fiscal_year_label: project?.fiscal_year_label || '',
      dept_code: project?.dept_code || '',
      dept_name: project?.dept_name || '',
      product: project?.product || '',
      quantity: project?.quantity ?? '',
      unit_price: project?.unit_price ?? '',
      winner: project?.winner || '',
      runner_up: project?.runner_up || '',
      bid_date: project?.bid_date ? fmt.dateInput(project.bid_date) : '',
      customer_id: project?.customer_id || '',
      status: project ? visibleFlowKey(project, project._station) : 'quote',
      job_no: project?.job_no || preset?.job_no || '',
      contract_value: project?.contract_value ?? preset?.contract_value ?? 0,
      manager_id: project?.manager_id || '',
      start_date: project?.start_date ? fmt.dateInput(project.start_date) : '',
      end_date: project?.end_date ? fmt.dateInput(project.end_date) : '',
      drive_folder_url: project?.drive_folder_url || '',
      note: project?.note || preset?.note || '',
    },
    extra: (host, api) => {
      api.field('bid_result')?.closest('.field')?.before(h('div', { class: 'pj-form-heading' },
        h('b', null, 'งานประมูล / การเสนองาน'), h('span', null, 'ไม่บังคับ: กรอกเมื่อเป็นงานประมูลหรืองานที่เสนอราคา')));
      // suggestions from the jobs already in the list, so the same department is not written two ways
      const suggest = (key, values) => {
        const id = `pj-dl-${key}-${draftId.slice(0, 6)}`;
        host.append(h('datalist', { id }, [...new Set(values.map(tidy).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th')).map((v) => h('option', { value: v }))));
        api.field(key)?.setAttribute('list', id);
      };
      suggest('fiscal_year_label', known.map((p) => p.fiscal_year_label));
      suggest('dept_code', known.map((p) => p.dept_code));
      suggest('product', known.map((p) => p.product));
      suggest('winner', known.map((p) => p.winner));
      suggest('runner_up', known.flatMap((p) => [p.winner, p.runner_up]));

      // a job that was not won is a stopped job: the status follows the outcome and cannot be chosen
      const statusEl = api.field('status'), winnerEl = api.field('winner'), jobEl = api.field('job_no');
      // the number is stored in capitals without spaces: show it that way as soon as the box is left
      jobEl?.addEventListener('blur', () => { if (jobEl.value !== jobKey(jobEl.value)) api.setValue('job_no', jobKey(jobEl.value)); });
      const stopNote = h('div', { class: 'help', hidden: true }, 'งานที่ไม่ได้ เก็บเป็นงานที่จบแล้ว จึงเลือกขั้นเองไม่ได้');
      statusEl?.after(stopNote);
      let chosenStatus = isNotWon(project?.bid_result) ? 'quote' : statusEl?.value || 'quote';
      const follow = (result) => {
        const stopped = isNotWon(result);
        if (statusEl) {
          if (stopped) { if (!statusEl.disabled) chosenStatus = statusEl.value || 'quote'; statusEl.value = result; }
          else if (statusEl.disabled) statusEl.value = isNotWon(chosenStatus) ? 'quote' : (chosenStatus || 'quote');
          statusEl.disabled = stopped;
        }
        if (winnerEl) winnerEl.disabled = !stopped;
        if (jobEl) jobEl.disabled = stopped; // a job number belongs to a job that was won
        stopNote.hidden = !stopped;
      };
      follow(project?.bid_result || '');
      let valueTyped = isEdit || Number(preset?.contract_value) > 0;
      api.onChange((key, vals) => {
        if (key === 'bid_result') follow(vals.bid_result || '');
        if (key === 'contract_value') valueTyped = true;
        if ((key === 'quantity' || key === 'unit_price') && !valueTyped && vals.quantity != null && vals.unit_price != null) {
          api.setValue('contract_value', Math.min(MAX_MONEY, round2(vals.quantity * vals.unit_price)));
        }
      });
    },
    onSubmit: async (values) => {
      const name = String(values.name || '').trim();
      if (!name) throw new Error('กรุณาระบุชื่อโครงการ');
      const companyId = Number(values.company_id);
      if (!companies.some((c) => c.id === companyId)) throw new Error('กรุณาเลือกบริษัท');
      const bidResult = RESULTS.some((r) => r.key === values.bid_result) ? values.bid_result : null;
      const choice = bidResult === 'lost' || bidResult === 'not_joined' ? bidResult : values.status;
      const settled = settleProjectStatus(project || {}, {
        status: choice, bid_result: bidResult, winner: values.winner, job_no: jobKey(values.job_no),
      }, { paperKey: project?._station?.paperKey });
      if (settled.error) throw new Error(settled.error);
      const year = splitYear(values.fiscal_year_label);
      const bidDate = cleanVal(values.bid_date);
      assertValidDate(bidDate, 'วันที่เสนอราคา / ประมูล');

      const startDate = cleanVal(values.start_date);
      const endDate = cleanVal(values.end_date);
      assertValidDate(startDate, 'วันที่เริ่มต้น');
      assertValidDate(endDate, 'วันที่สิ้นสุด');
      if (startDate && endDate && endDate < startDate) {
        throw new Error('วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น');
      }

      const contractValue = round2(Number(values.contract_value || 0));
      if (Number.isNaN(contractValue) || contractValue < 0) {
        throw new Error('มูลค่าสัญญาต้องเป็นจำนวนเงินที่ไม่ติดลบ');
      }

      // The job number: one project per number. Asked before the save so the message can name the other project.
      const jobNo = settled.job_no;
      const jobIssue = jobProblem(jobNo, { bidResult: settled.bid_result });
      if (jobIssue) throw new Error(jobIssue);
      if (jobNo && jobNo !== jobKey(project?.job_no)) {
        const same = await sb.from('erp_projects').select('id,code,name,job_no').eq('job_no', jobNo).neq('id', project?.id || draftId).limit(1);
        if (same.error) throw same.error;
        if (same.data?.length) throw new Error(jobProblem(jobNo, { others: same.data }));
      }
      const jobTaken = (error) => (error?.code === '23505' && /job_no/.test(`${error.message} ${error.details}`)
        ? new Error(`เลขจ๊อบ ${jobNo} เพิ่งถูกใช้กับโครงการอื่น กรุณาตรวจเลขอีกครั้ง`) : error);

      if (settled.confirm) {
        const ok = await confirmBox(`${settled.confirm}\n\nบันทึกแบบนี้หรือไม่`, { okText: 'บันทึก', cancelText: 'ไม่เปลี่ยน', title: 'เปลี่ยนสถานะ' });
        if (!ok) throw new Error('ยังไม่บันทึก');
      }

      const payload = {
        name,
        company_id: companyId,
        // sent only when there is something to store, so the form also saves before migration 0028 is installed
        ...(jobNo || (project && 'job_no' in project) ? { job_no: jobNo } : {}),
        customer_id: cleanVal(values.customer_id),
        status: settled.status,
        manual_stage: settled.manual_stage,
        contract_value: contractValue,
        bid_result: settled.bid_result,
        fiscal_year_label: year.label,
        budget_source: year.source,
        dept_code: norm(values.dept_code),
        dept_name: tidy(values.dept_name),
        product: tidy(values.product),
        quantity: values.quantity ?? null,
        unit_price: values.unit_price ?? null,
        winner: settled.winner,
        runner_up: norm(values.runner_up),
        bid_date: bidDate,
        manager_id: cleanVal(values.manager_id),
        start_date: startDate,
        end_date: endDate,
        note: String(values.note || '').trim(),
        ...driveFolderPatch(values.drive_folder_url, project),
      };

      // Errors are thrown: openForm shows them inside the dialog and keeps everything that was typed.
      if (isEdit) {
        const { data, error } = await sb.from('erp_projects').update(payload).eq('id', project.id).select('id').maybeSingle();
        if (error?.code === '23503' && companyId !== Number(project.company_id)) {
          throw new Error('เปลี่ยนบริษัทไม่ได้: โครงการนี้มีเอกสารของบริษัทเดิมแล้ว (ใบเสนอราคา ใบสั่งซื้อ ใบแจ้งหนี้ หรือค่าใช้จ่าย)');
        }
        if (columnMissing(error)) throw new Error(saveError(error));
        if (error) throw jobTaken(error);
        if (!data) throw new Error('ยังไม่ได้บันทึก: ไม่พบโครงการนี้ (อาจถูกลบไปแล้ว) หรือคุณไม่มีสิทธิ์แก้ไข');
        lookup.clear('projects');
        toast('บันทึกข้อมูลโครงการแล้ว', 'ok');
        await onSaved(project.id);
      } else {
        // The PJ number is issued on the first real save and reused when the user has to press save again.
        if (!draftCode) draftCode = await nextDocNo('PJ');
        const saved = await insertOnce('erp_projects', { ...payload, id: draftId, code: draftCode }).catch((error) => {
          if (columnMissing(error)) throw new Error(saveError(error));
          throw jobTaken(error);
        });
        lookup.clear('projects');
        toast(`สร้างโครงการ ${draftCode} แล้ว`, 'ok');
        await onSaved(saved.id);
      }
    },
  });
}

async function deleteProject(project, onDeleted) {
  if (!can('delete')) return;
  const ok = await confirmBox(
    `ยืนยันลบโครงการ ${project.code} (${project.name})?
${MILESTONES_ON ? '\nงวดงานทั้งหมดของโครงการนี้จะถูกลบด้วย\n' : '\n'}หากเพียงไม่ใช้งานแล้ว แนะนำให้แก้ไขสถานะเป็น "ยกเลิก" แทนการลบ`,
    { okText: 'ลบโครงการ', danger: true },
  );
  if (!ok) return;
  const { data, error } = await sb.from('erp_projects').delete().eq('id', project.id).select('id').maybeSingle();
  if (error) {
    toast(dbError(error), 'err');
    return;
  }
  if (!data) {
    toast('ลบไม่สำเร็จ: ไม่พบโครงการหรือคุณไม่มีสิทธิ์ลบ', 'err');
    return;
  }
  lookup.clear('projects');
  toast(`ลบโครงการ ${project.code} แล้ว`, 'ok');
  await onDeleted();
}

// Reads every page of a query (the API returns at most 1,000 rows at a time).
async function readAll(build, cap = 10000) {
  const rows = [];
  for (let from = 0; from < cap; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

// The documents that say which station each job is at (erp/project-stations.js). Returns Map(project id → result),
// or null when they cannot be read: the list still opens, only without the station column.
async function loadStations(projects, today) {
  try {
    const quoteIds = [...new Set(projects.map((p) => p.quotation_id).filter(Boolean))];
    const chunks = [];
    for (let i = 0; i < quoteIds.length; i += 100) chunks.push(quoteIds.slice(i, i + 100));
    const [orders, milestones, invoices, ...quoteParts] = await Promise.all([
      readAll(() => sb.from('erp_purchase_orders').select('id, project_id, doc_no, doc_date, status, currency, total, expected_date')
        .not('project_id', 'is', null).is('deleted_at', null).order('id')),
      MILESTONES_ON
        ? readAll(() => sb.from('erp_milestones').select('id, project_id, seq, title, due_date, amount, status, delivered_date').order('id'))
        : [],
      readAll(() => sb.from('erp_invoices').select('id, project_id, milestone_id, doc_no, doc_date, due_date, status, total, paid_amount')
        .not('project_id', 'is', null).order('id')),
      ...chunks.map((ids) => readAll(() => sb.from('erp_quotations').select('id, doc_no, doc_date, valid_until, status, total, deleted_at').in('id', ids).order('id'))),
    ]);
    const group = (rows) => rows.reduce((map, r) => { (map.get(r.project_id) || map.set(r.project_id, []).get(r.project_id)).push(r); return map; }, new Map());
    const poBy = group(orders), msBy = group(milestones), invBy = group(invoices);
    const quoteBy = new Map(quoteParts.flat().filter((q) => !q.deleted_at).map((q) => [q.id, q]));
    return new Map(projects.map((p) => [p.id, projectStations({
      project: p, quotation: quoteBy.get(p.quotation_id) || null, orders: poBy.get(p.id) || [],
      milestones: msBy.get(p.id) || [], invoices: invBy.get(p.id) || [], today,
    })]));
  } catch (err) {
    console.warn('project stations', err);
    return null;
  }
}

// The bidding side of a job in one line under its name: fiscal year, department, product, quantity × unit price,
// runner-up. Nothing is drawn for a project without those fields.
function bidLine(p) {
  const qty = p.quantity != null ? fmt.num(p.quantity) + (p.unit_price != null ? ` × ${fmt.money(p.unit_price)}` : '') : p.unit_price != null ? `หน่วยละ ${fmt.money(p.unit_price)}` : '';
  const words = [p.product, qty, p.runner_up ? `คู่เทียบ ${p.runner_up}` : ''].filter(Boolean).join(' · ');
  if (!p.fiscal_year_label && !p.dept_code && !words) return null;
  return h('small', { class: 'pj-bid-line' },
    p.fiscal_year_label ? h('span', { class: 'pj-tag', title: 'ปีงบประมาณ' }, yearLabel(p.fiscal_year_label)) : null,
    p.dept_code ? h('span', { class: 'pj-tag', title: p.dept_name || 'กรม / หน่วยงาน' }, p.dept_code) : null,
    words ? h('span', null, words) : null);
}

// ---------- Page 1: Projects List (#/projects/list)
function mountProjectsList(el, ctx) {
  let alive = true;

  async function load() {
    el.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' กำลังโหลดรายการโครงการ...'));

    let projects = [];
    let customers = [];
    let users = [];
    try {
      const [projRes, custList, userList] = await Promise.all([
        sb
          .from('erp_projects')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(500),
        lookup('customers'),
        lookup('users'),
      ]);
      if (projRes.error) throw projRes.error;
      projects = projRes.data || [];
      customers = custList || [];
      users = userList || [];
    } catch (err) {
      if (!alive) return;
      el.replaceChildren(
        h('div', { class: 'stack' },
          h('div', { class: 'card empty' },
            h('div', { class: 'big' }, icon('alert')),
            h('div', { class: 't' }, 'ไม่สามารถโหลดรายการโครงการได้'),
            h('p', { class: 'muted' }, dbError(err)),
            h('button', { class: 'btn', style: 'margin-top:12px', onclick: load }, 'ลองใหม่'),
          ),
        ),
      );
      toast(dbError(err), 'err');
      return;
    }
    if (!alive) return;
    const stations = await loadStations(projects, fmt.today());
    if (!alive) return;

  const custMap = makeMap(customers);
  const userMap = makeMap(users);

  // open work first (not won yet, waiting to deliver, delivered), finished jobs after; newest first inside each group
  const enriched = openFirst(projects).map((p) => ({
    ...p,
    _customerName: p.customer_id ? custMap.get(p.customer_id) || '—' : '—',
    _managerName: p.manager_id ? userMap.get(p.manager_id) || '—' : '—',
    _company: issuerCode(p.company_id),
    _station: stations?.get(p.id) || null,
    _stationName: stations?.get(p.id)?.currentName || '',
  }));

  const root = h('div', { class: 'stack' });
  const headHost = h('div');
  const stationHost = h('div');
  const toolbarHost = h('div', { class: 'pj-toolbar' });
  const tableHost = h('div');

  pageHeader(headHost, {
    title: 'รายการโครงการ',
    subtitle: 'ติดตามสัญญา กำหนดส่งมอบ และผู้รับผิดชอบแต่ละโครงการ',
    actions: can('write')
      ? [
          {
            label: 'เพิ่มโครงการ',
            icon: 'plus',
            primary: true,
            onClick: () =>
              openProjectForm(null, async (newId) => {
                if (newId) ctx.navigate(`projects/list/${newId}`);
                else await load();
              }),
          },
        ]
      : [],
  });

  let statusFilter = '';    // a flow step, a stop, finished-as-closed, or sheet:<stage>
  let companyFilter = '';
  let yearFilter = null;    // the fiscal year (70; "70 / งบกองทุน" and "2570" are that year); 'none' = the jobs without one; null = all
  let typeFilter = null;    // the kind of budget (งบกองทุน, Bidding, ใบสั่ง, งบเอกชน, ไม่ระบุ); null = all
  let deptFilter = null;
  let stationFilter = '';   // a station key, or finished / on_hold / cancelled / lost / not_joined
  // a filter that came with the address (#/projects/list/filter/year=69/group=paid, from the charts of the overview):
  // fiscal year and stage of the job, counted exactly as the chart counted them
  const preset = stageFilter(ctx.params, { customerName: (id) => customers.find((c) => String(c.id) === id)?.name || '' });
  const summaryPill = h('span', { class: 'pj-summary-pill' });
  const SHEET_UNDER = {
    not_submitted: 'เสนอราคา', to_submit: 'เสนอราคา', awaiting_result: 'เสนอราคา',
    awaiting_delivery: 'ส่งมอบงาน', delivered: 'ส่งมอบงาน', paid: 'รับเงินครบ',
  };
  const flowOptions = [{ value: '', label: 'ทุกสถานะ' }, ...STATIONS.map((s) => ({ value: s.key, label: s.name }))];
  for (const choice of PROJECT_STATUS_CHOICES) {
    if (choice.kind === 'stop' && enriched.some((r) => flowAt(r) === choice.key)) flowOptions.push({ value: choice.key, label: choice.label });
  }
  for (const [key, stage] of Object.entries(SHEET_STAGE)) {
    if (!enriched.some((r) => r.sheet_stage === key)) continue;
    flowOptions.push({ value: 'sheet:' + key, label: `${SHEET_UNDER[key] || 'เสนอราคา'} · ${stage.label}` });
  }

  const statusSelect = h(
    'select',
    {
      class: 'input pj-filter',
      'aria-label': 'กรองตามสถานะโครงการ',
      onchange: (e) => {
        statusFilter = e.target.value;
        applyFilter();
      },
    },
    flowOptions.map((o) => h('option', { value: o.value }, o.label)),
  );

  const companySelect = h(
    'select',
    {
      class: 'input pj-filter',
      'aria-label': 'กรองตามบริษัท',
      onchange: (e) => {
        companyFilter = e.target.value;
        applyFilter();
      },
    },
    [{ value: '', label: 'ทุกบริษัท' }, ...[...ISSUER_CODES].map(([value, label]) => ({ value: String(value), label }))].map((o) => h('option', { value: o.value }, o.label)),
  );

  // fiscal year and department: only when some job has them (the bidding side of a project)
  const pickSelect = (label, all, options, set) => h('select', { class: 'input pj-filter', 'aria-label': label,
    onchange: (e) => { set(e.target.value === 'all' ? null : e.target.value.slice(2)); applyFilter(); } },
  h('option', { value: 'all' }, all), options.map((o) => h('option', { value: 'v:' + o.value }, `${o.label} (${o.count})`)));
  const years = fyOptions(enriched), types = typeOptions(enriched), depts = deptOptions(enriched);
  const yearSelect = years.some((y) => y.value !== 'none') ? pickSelect('กรองตามปีงบประมาณ', 'ทุกปีงบ', years, (v) => { yearFilter = v == null || v === 'none' ? v : Number(v); }) : null;
  const typeSelect = types.some((t) => t.value !== NO_TYPE) ? pickSelect('กรองตามประเภทงบ', 'ทุกประเภทงบ', types, (v) => { typeFilter = v; }) : null;
  // the state of the sheet: only when some job came from the sheet
  const deptSelect = depts.some((d) => d.value) ? pickSelect('กรองตามกรม', 'ทุกกรม', depts, (v) => { deptFilter = v; }) : null;

  const presetChip = preset ? h('a', { class: 'btn small', href: '#/projects/list', title: 'ล้างตัวกรองนี้แล้วดูโครงการทั้งหมด' }, `ดูเฉพาะ: ${preset.label}`, icon('close', 'sm')) : null;
  toolbarHost.append(...[presetChip].filter(Boolean), statusSelect, companySelect, ...[yearSelect, typeSelect, deptSelect].filter(Boolean), summaryPill);
  root.append(headHost, stationHost, toolbarHost, tableHost);
  el.replaceChildren(root);

  const columns = [
    {
      key: 'code',
      label: 'รหัส',
      format: (v, row) => h('span', { class: 'pj-code-link pj-list-code' }, issuerBadge(row.company_id), ' ', v,
        row.job_no ? h('span', { class: 'job-tag', title: 'เลขจ๊อบ' }, row.job_no) : null),
    },
    { key: 'name', label: 'ชื่อโครงการ', format: (v, row) => h('span', { class: 'pj-long' }, v, bidLine(row)) },
    { key: '_customerName', label: 'ลูกค้า', format: (v) => h('span', { class: 'pj-long' }, v) },
    {
      // the status someone set (or the outcome, for a job that was not won), and under it the station of the job
      key: 'status',
      label: 'สถานะ',
      format: (_v, row) => h('div', { class: 'pj-status-cell' }, statusControl(row, load), row._station ? miniStrip(row._station, { just: flowMove(row.id) }) : null,
        NOT_WON[row.bid_result] && row.winner ? h('small', { class: 'pj-winner' }, 'ผู้ได้งาน: ' + row.winner) : null),
    },
    {
      // a sheet job that is not won yet has a budget, not a contract: the cell says so
      key: 'contract_value',
      label: enriched.some(budgetOnly) ? 'มูลค่าสัญญา / งบประมาณ' : 'มูลค่าสัญญา',
      align: 'right',
      format: (v, row) => (budgetOnly(row) ? h('span', { class: 'pj-amount' }, fmt.money(v), h('small', { class: 'muted', style: 'display:block' }, 'งบประมาณ')) : fmt.money(v)),
    },
    {
      key: 'start_date',
      label: 'ระยะเวลา',
      format: (_v, row) => formatPeriod(row.start_date, row.end_date),
    },
    { key: '_managerName', label: 'ผู้รับผิดชอบ' },
  ];

  const hasDriveLinks = enriched.some((r) => Boolean(driveOpenButton(r.drive_folder_url)));
  if (can('write') || can('delete') || hasDriveLinks) {
    columns.push({
      key: '_actions',
      label: '',
      align: 'right',
      format: (_v, row) => {
        const openDrive = driveOpenButton(row.drive_folder_url, { small: true, stopRow: true });
        if (!openDrive && !can('write') && !can('delete')) return '';
        return h(
          'div',
          { class: 'pj-row-actions' },
          openDrive,
          statusControl(row, load, true),
          can('write')
            ? h(
                'button',
                {
                  class: 'btn small',
                  onclick: stopClick(() => openProjectForm(row, load)),
                },
                'แก้ไข',
              )
            : null,
          can('delete')
            ? h(
                'button',
                {
                  class: 'btn small danger',
                  onclick: stopClick(() => deleteProject(row, load)),
                },
                'ลบ',
              )
            : null,
        );
      },
    });
  }

  const dt = dataTable(tableHost, {
    columns,
    rows: enriched,
    search: ['code', 'job_no', '_company', 'name', '_customerName', '_managerName', '_stationName', 'note', 'fiscal_year_label', 'dept_code', 'dept_name', 'product', 'winner', 'runner_up'],
    pageSize: 25,
    onRow: (row) => ctx.navigate(`projects/list/${row.id}`),
    empty: enriched.length
      ? 'ไม่พบโครงการในสถานะที่เลือก'
      : can('write')
        ? 'ยังไม่มีโครงการ กด "เพิ่มโครงการ" เพื่อเริ่มต้น'
        : 'ยังไม่มีโครงการ',
  });

  function applyFilter() {
    // the numbers on the station line follow the filters above the table; the station picked narrows the table
    const matchesFlow = (r) => {
      if (!statusFilter) return true;
      if (statusFilter.startsWith('sheet:')) return r.sheet_stage === statusFilter.slice(6);
      return flowAt(r) === statusFilter;
    };
    const scoped = enriched.filter((r) => (!preset || preset.test(r)) && matchesFlow(r) && (!companyFilter || String(r.company_id) === companyFilter)
      && (yearFilter == null || (yearFilter === 'none' ? fyOf(r) == null : fyOf(r) === yearFilter)) && (typeFilter == null || budgetType(r) === typeFilter)
      && (deptFilter == null || norm(r.dept_code) === deptFilter));
    const at = (r) => (r._station ? r._station.hold || r._station.currentKey : '');
    const filtered = stationFilter ? scoped.filter((r) => at(r) === stationFilter) : scoped;
    if (stations) {
      const keepFocus = stationHost.contains(document.activeElement);
      const counts = stationCounts(scoped.map((r) => r._station).filter(Boolean));
      stationHost.replaceChildren(stationCountLine(counts, {
        selected: stationFilter, total: scoped.length, chips: jobChips(counts),
        onPick: (key) => { stationFilter = key; applyFilter(); },
      }));
      if (keepFocus) stationHost.querySelector('[aria-pressed="true"]')?.focus();
    }
    // a job that was not won has no contract: its value stays out of the sum unless the view is of such jobs only
    const notWon = filtered.filter((r) => NOT_WON[r.bid_result]);
    const counted = notWon.length === filtered.length ? filtered : filtered.filter((r) => !NOT_WON[r.bid_result]);
    const totalValue = counted.reduce((sum, r) => sum + Number(r.contract_value || 0), 0);
    // jobs of the sheet still waiting for a result carry a budget: it is summed apart from the value of the work we have
    const sums = listTotals(filtered);
    summaryPill.textContent = sums.waitingCount
      ? `${filtered.length} โครงการ · ` + (sums.wonCount ? `มูลค่างานที่ได้ ${fmt.money(sums.won)} บาท (${sums.wonCount} งาน) · ` : '') + `งบงานที่ยังรอผล ${fmt.money(sums.waiting)} บาท (${sums.waitingCount} งาน)`
        + (sums.stopped ? ` · ไม่นับงานที่ไม่ได้หรือยกเลิก ${sums.stopped} งาน` : '')
      : notWon.length === filtered.length && notWon.length
      ? `${filtered.length} งานที่ไม่ได้ · มูลค่างานรวม ${fmt.money(totalValue)} บาท`
      : `${filtered.length} โครงการ · มูลค่าสัญญารวม ${fmt.money(totalValue)} บาท` + (notWon.length ? ` (ไม่นับงานที่ไม่ได้ ${notWon.length} งาน)` : '');
    dt.update(filtered);
  }

  applyFilter();
  }

  load();
  return () => { alive = false; };
}

// ---------- Milestone Form & Helpers (Project Detail)
async function openMilestoneForm({ project, milestone, nextSeq, onSaved }) {
  const isEdit = Boolean(milestone);
  const contractVal = Number(project.contract_value || 0);
  const draftId = newId(); // see insertOnce: pressing save again after a network error must not add a second milestone

  await openForm({
    title: isEdit ? `แก้ไขงวดงานที่ ${milestone.seq}` : 'เพิ่มงวดงานใหม่',
    submitText: isEdit ? 'บันทึกการแก้ไข' : 'เพิ่มงวดงาน',
    fields: [
      {
        key: 'seq',
        label: 'ลำดับงวด',
        type: 'number',
        required: true,
        min: 1,
        max: 9999,
        step: '1',
        validate: (v) => (Number.isInteger(v) ? '' : 'ลำดับงวดต้องเป็นจำนวนเต็ม เช่น 1, 2, 3'),
      },
      { key: 'status', label: 'สถานะ', type: 'select', required: true, options: statusOptions(MILESTONE_STATUS) },
      { key: 'title', label: 'รายละเอียดงวดงาน', type: 'text', required: true, full: true, placeholder: 'เช่น งวดที่ 1 ส่งมอบอุปกรณ์...' },
      { key: 'due_date', label: 'กำหนดส่งมอบ', type: 'date', validate: (v) => dateProblem(v, 'กำหนดส่งมอบ') },
      {
        key: 'delivered_date',
        label: 'วันที่ส่งมอบจริง',
        type: 'date',
        help: 'เว้นว่างได้ถ้ายังไม่ส่งมอบ',
        validate: (v) => dateProblem(v, 'วันที่ส่งมอบจริง'),
      },
      {
        key: 'percent',
        label: 'สัดส่วน (%)',
        type: 'number',
        min: 0,
        max: 999.99,
        step: '0.01',
        help: contractVal > 0 ? `แก้ช่องนี้แล้วจำนวนเงินจะคิดให้จากมูลค่าสัญญา ${fmt.money(contractVal)} บาท` : undefined,
      },
      {
        key: 'amount',
        label: 'จำนวนเงิน (บาท)',
        type: 'money',
        min: 0,
        max: MAX_MONEY,
        step: '0.01',
        help: contractVal > 0 ? 'แก้ช่องนี้แล้วสัดส่วน (%) จะคิดให้' : undefined,
      },
      { key: 'note', label: 'หมายเหตุ', type: 'textarea', full: true },
    ],
    values: {
      seq: milestone?.seq ?? nextSeq,
      status: milestone?.status || 'pending',
      title: milestone?.title || '',
      due_date: milestone?.due_date ? fmt.dateInput(milestone.due_date) : '',
      delivered_date: milestone?.delivered_date ? fmt.dateInput(milestone.delivered_date) : '',
      percent: milestone?.percent ?? 0,
      amount: milestone?.amount ?? 0,
      note: milestone?.note || '',
    },
    extra: (_bodyEl, api) => {
      // Percent and amount follow each other: whichever one the user edits last drives the other.
      api.onChange((key, vals) => {
        if (key === 'percent' && contractVal > 0) {
          if (vals.percent != null && vals.percent >= 0) {
            api.setValue('amount', round2((contractVal * vals.percent) / 100).toFixed(2));
          }
        } else if (key === 'amount') {
          if (contractVal > 0 && vals.amount != null && vals.amount >= 0) {
            api.setValue('percent', Math.min(999.99, round2((vals.amount / contractVal) * 100)).toFixed(2));
          }
        } else if (key === 'status' && vals.status === 'delivered' && !vals.delivered_date) {
          api.setValue('delivered_date', fmt.today());
        }
      });
    },
    onSubmit: async (values) => {
      const title = String(values.title || '').trim();
      if (!title) throw new Error('กรุณาระบุรายละเอียดงวดงาน');

      const seq = Number(values.seq);
      if (!Number.isInteger(seq) || seq < 1) throw new Error('ลำดับงวดต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป');

      const percent = round2(Number(values.percent || 0));
      if (Number.isNaN(percent) || percent < 0 || percent > 999.99) {
        throw new Error('สัดส่วน (%) ต้องอยู่ระหว่าง 0 ถึง 999.99');
      }

      const amount = round2(Number(values.amount || 0));
      if (Number.isNaN(amount) || amount < 0) {
        throw new Error('จำนวนเงินต้องไม่ติดลบ');
      }

      const status = values.status || 'pending';
      const dueDate = cleanVal(values.due_date);
      let deliveredDate = cleanVal(values.delivered_date);
      assertValidDate(dueDate, 'กำหนดส่งมอบ');
      assertValidDate(deliveredDate, 'วันที่ส่งมอบจริง');
      if (status === 'delivered' && !deliveredDate) {
        deliveredDate = fmt.today();
      }

      const payload = {
        project_id: project.id,
        seq,
        title,
        due_date: dueDate,
        percent,
        amount,
        status,
        delivered_date: deliveredDate,
        note: String(values.note || '').trim(),
      };

      // Errors are thrown: openForm shows them inside the dialog and keeps everything that was typed.
      if (isEdit) {
        const { data, error } = await sb.from('erp_milestones').update(payload).eq('id', milestone.id).select('id').maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('ยังไม่ได้บันทึก: ไม่พบงวดงานนี้ (อาจถูกลบไปแล้ว) หรือคุณไม่มีสิทธิ์แก้ไข');
        toast('บันทึกงวดงานแล้ว', 'ok');
      } else {
        try {
          await insertOnce('erp_milestones', { ...payload, id: draftId });
        } catch (error) {
          // the project was deleted while this dialog was open
          if (error?.code === '23503') throw new Error('ยังไม่ได้บันทึก: ไม่พบโครงการนี้แล้ว (อาจถูกลบไป) กรุณากลับไปที่รายการโครงการ');
          throw error;
        }
        toast('เพิ่มงวดงานแล้ว', 'ok');
      }
      await onSaved();
    },
  });
}

async function swapMilestoneSeq(milestones, index, delta, onDone) {
  const targetIdx = index + delta;
  if (targetIdx < 0 || targetIdx >= milestones.length) return;
  const a = milestones[index];
  const b = milestones[targetIdx];

  let seqA = Number(b.seq);
  let seqB = Number(a.seq);
  if (seqA === seqB) {
    seqA = targetIdx + 1;
    seqB = index + 1;
  }

  const [resA, resB] = await Promise.all([
    sb.from('erp_milestones').update({ seq: seqA }).eq('id', a.id).select('id').maybeSingle(),
    sb.from('erp_milestones').update({ seq: seqB }).eq('id', b.id).select('id').maybeSingle(),
  ]);
  if (resA.error || resB.error) {
    toast(dbError(resA.error || resB.error), 'err');
    await onDone();
    return;
  }
  if (!resA.data || !resB.data) {
    toast('จัดลำดับไม่สำเร็จ: ไม่พบงวดงานหรือคุณไม่มีสิทธิ์แก้ไข', 'err');
    await onDone();
    return;
  }
  toast('จัดลำดับงวดงานแล้ว', 'ok');
  await onDone();
}

async function markMilestoneDelivered(milestone, projectName, onDone) {
  if (!can('write')) return;
  const today = fmt.today();
  const ok = await confirmBox(
    `บันทึกว่าส่งมอบงวดที่ ${milestone.seq} แล้ว ใช่หรือไม่\n${milestone.title}${projectName ? `\nโครงการ: ${projectName}` : ''}\nวันที่ส่งมอบ: ${fmt.date(today)} (วันนี้ แก้ได้ภายหลังที่ปุ่มแก้ไข)`,
    { okText: 'ส่งมอบแล้ว', cancelText: 'ยังไม่ส่งมอบ' },
  );
  if (!ok) return;

  const { data, error } = await sb
    .from('erp_milestones')
    .update({ status: 'delivered', delivered_date: today })
    .eq('id', milestone.id)
    .eq('status', 'pending') // someone may have delivered or invoiced it meanwhile: never step a status back
    .select('id')
    .maybeSingle();
  if (error) {
    toast(dbError(error), 'err');
    return;
  }
  if (!data) {
    toast('ยังไม่ได้บันทึก: งวดงานนี้ถูกเปลี่ยนสถานะหรือลบไปแล้ว หรือคุณไม่มีสิทธิ์แก้ไข', 'err');
    await onDone();
    return;
  }
  toast('บันทึกส่งมอบงวดงานแล้ว', 'ok');
  await onDone();
}

async function deleteMilestone(milestone, onDone) {
  if (!can('delete')) return;
  const ok = await confirmBox(`ยืนยันลบงวดงานที่ ${milestone.seq}: ${milestone.title}?`, {
    okText: 'ลบงวดงาน',
    danger: true,
  });
  if (!ok) return;
  const { data, error } = await sb.from('erp_milestones').delete().eq('id', milestone.id).select('id').maybeSingle();
  if (error) {
    toast(dbError(error), 'err');
    return;
  }
  if (!data) {
    toast('ลบไม่สำเร็จ: ไม่พบงวดงานหรือคุณไม่มีสิทธิ์ลบ', 'err');
    return;
  }
  toast('ลบงวดงานแล้ว', 'ok');
  await onDone();
}

// A missing delivered_on column (migration 0042 not applied yet) must say so in plain words.
function deliverColumnMissing(error) {
  const text = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`;
  return error?.code === '42703' || error?.code === 'PGRST204' || /delivered_on/.test(text);
}

async function writeDeliveredOn(projectId, deliveredOn) {
  const { data, error } = await sb.from('erp_projects').update({ delivered_on: deliveredOn }).eq('id', projectId).select('id').maybeSingle();
  if (error) {
    if (deliverColumnMissing(error)) throw new Error('ยังบันทึกวันส่งมอบไม่ได้ เพราะฐานข้อมูลยังไม่มีช่องวันส่งมอบ');
    throw error;
  }
  if (!data) throw new Error('ยังไม่ได้บันทึก: ไม่พบโครงการนี้ หรือคุณไม่มีสิทธิ์แก้ไข');
}

async function recordDelivery(project, current, reload) {
  await openForm({
    title: current ? 'แก้วันส่งมอบ' : 'ส่งมอบแล้ว',
    submitText: 'บันทึก',
    fields: [{ key: 'delivered_on', label: 'วันส่งมอบ', type: 'date', required: true, help: 'วันที่ส่งงานให้ลูกค้า' }],
    values: { delivered_on: current || fmt.today() },
    onSubmit: async (values) => {
      await writeDeliveredOn(project.id, values.delivered_on);
      toast(current ? 'แก้วันส่งมอบแล้ว' : 'บันทึกว่าส่งมอบแล้ว', 'ok');
      await reload();
    },
  });
}

async function cancelDelivery(project, reload) {
  const ok = await confirmBox(
    'ยกเลิกการส่งมอบ?\nวันส่งมอบที่บันทึกไว้จะถูกลบ ถ้ายังไม่ออกใบแจ้งหนี้ งานจะกลับมาที่ขั้นส่งมอบ',
    { okText: 'ยกเลิกการส่งมอบ', danger: true },
  );
  if (!ok) return;
  try {
    await writeDeliveredOn(project.id, null);
    toast('ยกเลิกการส่งมอบแล้ว', 'ok');
    await reload();
  } catch (err) {
    toast(dbError(err), 'err');
  }
}

// Shown only while milestones are hidden. Viewers see the date on the station and get no button.
function deliverControls(project, result, reload) {
  if (MILESTONES_ON || !can('write')) return null;
  const saved = (/^(\d{4}-\d{2}-\d{2})/.exec(String(project?.delivered_on || '')) || [])[1] || '';
  const buttons = [];
  if (result.currentKey === 'deliver') {
    buttons.push(h('button', { type: 'button', class: 'btn primary', onclick: () => recordDelivery(project, saved, reload) }, 'ส่งมอบแล้ว'));
  }
  if (saved) {
    buttons.push(h('button', { type: 'button', class: 'btn small', onclick: () => recordDelivery(project, saved, reload) }, 'แก้วันส่งมอบ'));
    buttons.push(h('button', { type: 'button', class: 'btn small', onclick: () => cancelDelivery(project, reload) }, 'ยกเลิกการส่งมอบ'));
  }
  if (!buttons.length) return null;
  return h('div', { class: 'pj-deliver' }, buttons);
}

// ---------- Page 2: Project Detail (#/projects/list/<id>)
function mountProjectDetail(el, ctx, projectId) {
  let alive = true;
  let disposeDocs = null;

  async function load() {
    disposeDocs?.();
    disposeDocs = null;
    el.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' กำลังโหลดข้อมูลโครงการ...'));
    if (!UUID_RE.test(projectId)) {
      // a mistyped or cut-off link: say "not found" instead of showing a database format error
      el.replaceChildren(
        h('div', { class: 'stack' },
          h('div', { class: 'card empty' },
            h('div', { class: 'big' }, icon('folder')),
            h('div', { class: 't' }, 'ไม่พบข้อมูลโครงการ'),
            h('p', { class: 'muted' }, 'ลิงก์นี้ไม่ถูกต้อง'),
            h('button', { class: 'btn', type: 'button', style: 'margin-top:12px', onclick: () => ctx.navigate('projects/list') }, icon('back'), 'กลับรายการโครงการ'),
          ),
        ),
      );
      return;
    }

    let project = null;
    let summary = null;
    let cashReceived = 0;
    let milestones = [];
    let quotation = null;
    let purchaseOrders = [];
    let invoices = [];
    let shipments = [];
    let receipts = [];
    let companies = [];
    let customers = [];
    let users = [];
    let suppliers = [];

    try {
      const [projRes, sumRes, msRes, poRes, invRes, custList, userList, supList, cashByProject] = await Promise.all([
        sb.from('erp_projects').select('*').eq('id', projectId).maybeSingle(),
        sb.from('erp_project_summary').select('*').eq('project_id', projectId).maybeSingle(),
        MILESTONES_ON
          ? sb.from('erp_milestones').select('*').eq('project_id', projectId)
            .order('seq', { ascending: true }).order('due_date', { ascending: true, nullsFirst: false }).limit(500)
          : Promise.resolve({ data: [], error: null }),
        sb
          .from('erp_purchase_orders')
          .select('id, company_id, doc_no, doc_date, supplier_id, status, currency, exchange_rate, total, expected_date')
          .eq('project_id', projectId)
          .is('deleted_at', null)
          .order('doc_date', { ascending: false })
          .limit(500),
        sb
          .from('erp_invoices')
          .select('id, company_id, milestone_id, doc_no, doc_date, due_date, status, total, paid_amount')
          .eq('project_id', projectId)
          .order('doc_date', { ascending: false })
          .limit(500),
        lookup('customers'),
        lookup('users'),
        lookup('suppliers'),
        projectCashReceipts(projectId),
      ]);

      if (projRes.error) throw projRes.error;
      if (sumRes.error) throw sumRes.error;
      if (msRes.error) throw msRes.error;
      if (poRes.error) throw poRes.error;
      if (invRes.error) throw invRes.error;

      project = projRes.data;
      if (!project) {
        // an old link to a bidding job (#/bids/list/<bid id>): open the project that was made from that bid
        const byBid = await sb.from('erp_projects').select('id').eq('bid_id', projectId).maybeSingle();
        if (byBid.data?.id) {
          if (alive) ctx.navigate(`projects/list/${byBid.data.id}`);
          return;
        }
      }
      summary = sumRes.data;
      cashReceived = cashByProject.get(projectId) ?? 0;
      milestones = msRes.data || [];
      purchaseOrders = poRes.data || [];
      invoices = invRes.data || [];
      customers = custList || [];
      users = userList || [];
      suppliers = supList || [];

      if (project?.quotation_id) {
        const qtRes = await sb
          .from('erp_quotations')
          .select('id, company_id, doc_no, doc_date, valid_until, title, status, subtotal, vat_amount, total, deleted_at')
          .eq('id', project.quotation_id)
          .maybeSingle();
        if (qtRes.error) throw qtRes.error;
        quotation = qtRes.data && !qtRes.data.deleted_at ? qtRes.data : null;
      }

      // only for the station strip (what is on the way, what was paid): the page still opens when these cannot be read
      const poIds = purchaseOrders.map((o) => o.id);
      const invIds = invoices.map((i) => i.id);
      const [shipRes, rcRes] = await Promise.all([
        poIds.length ? sb.from('erp_shipments').select('id, po_id, ref_no, status, etd, eta, arrived_date').in('po_id', poIds.slice(0, 200)).limit(500) : { data: [] },
        invIds.length ? sb.from('erp_receipts').select('id, invoice_id, doc_no, doc_date, amount').in('invoice_id', invIds.slice(0, 200)).order('doc_date').limit(500) : { data: [] },
      ]);
      if (shipRes.error) console.warn('project stations: shipments', shipRes.error);
      if (rcRes.error) console.warn('project stations: receipts', rcRes.error);
      shipments = shipRes.data || [];
      receipts = rcRes.data || [];
      // only for the company chip of the bidding card: the page still opens without it
      const coRes = await sb.from('erp_company').select('id,code,short_name,name,color').order('id');
      if (coRes.error) console.warn('project: companies', coRes.error);
      companies = coRes.data || [];
    } catch (err) {
      if (!alive) return;
      el.replaceChildren(
        h('div', { class: 'stack' },
          h('div', { class: 'card empty' },
            h('div', { class: 'big' }, icon('alert')),
            h('div', { class: 't' }, 'ไม่สามารถโหลดรายละเอียดโครงการได้'),
            h('p', { class: 'muted' }, dbError(err)),
            h('div', { class: 'row', style: 'justify-content:center; margin-top:12px' },
              h('button', { class: 'btn', onclick: () => ctx.navigate('projects/list') }, icon('back'), 'กลับรายการโครงการ'),
              h('button', { class: 'btn primary', onclick: load }, 'ลองใหม่'),
            ),
          ),
        ),
      );
      toast(dbError(err), 'err');
      return;
    }
    if (!alive) return;

    if (!project) {
      el.replaceChildren(
        h('div', { class: 'stack' },
          h('div', { class: 'card empty' },
            h('div', { class: 'big' }, icon('folder')),
            h('div', { class: 't' }, 'ไม่พบข้อมูลโครงการ'),
            h('p', { class: 'muted' }, 'โครงการนี้อาจถูกลบหรือรหัสไม่ถูกต้อง'),
            h('button', { class: 'btn', style: 'margin-top:12px', onclick: () => ctx.navigate('projects/list') }, icon('back'), 'กลับรายการโครงการ'),
          ),
        ),
      );
      return;
    }

    const custMap = makeMap(customers);
    const userMap = makeMap(users);
    const supMap = makeMap(suppliers);
    const today = fmt.today();
    const reload = load;

  const root = h('div', { class: 'stack' });
  const headHost = h('div');

  const actions = [
    { label: 'กลับรายการโครงการ', icon: 'back', onClick: () => ctx.navigate('projects/list') },
  ];
  if (can('write')) {
    actions.push({
      label: 'แก้ไขโครงการ',
      onClick: () => openProjectForm(project, reload),
    });
  }
  if (can('delete')) {
    actions.push({
      label: 'ลบโครงการ',
      danger: true,
      onClick: () => deleteProject(project, () => ctx.navigate('projects/list')),
    });
  }

  pageHeader(headHost, {
    title: `${project.code} — ${project.name}`,
    subtitle: `${project.job_no ? `เลขจ๊อบ ${project.job_no} · ` : ''}${project.customer_id ? custMap.get(project.customer_id) || 'ไม่ระบุลูกค้า' : 'ไม่ระบุลูกค้า'} · ${formatPeriod(project.start_date, project.end_date)}`,
    actions,
  });

  // Where the job is, computed once so the badge, the menu and the station card agree.
  const stationResult = projectStations({ project, quotation, orders: purchaseOrders, shipments, milestones, invoices, receipts, today });
  project._station = stationResult;

  // 1. Overview card
  let overviewDriveDd;
  const overviewCard = h(
    'div',
    { class: 'card' },
    h('h3', null, 'ข้อมูลทั่วไปโครงการ'),
    h(
      'dl',
      { class: 'kv' },
      h('dt', null, 'บริษัท'),
      h('dd', null, issuerBadge(project.company_id)),
      h('dt', null, 'รหัสโครงการ'),
      h('dd', { class: 'num' }, project.code),
      h('dt', null, 'เลขจ๊อบ'),
      h('dd', { class: 'num' }, project.job_no ? h('span', { class: 'job-tag' }, project.job_no) : h('span', { class: 'muted' }, 'ยังไม่มี (ใส่เมื่อได้งาน)')),
      h('dt', null, 'ชื่อโครงการ'),
      h('dd', null, project.name),
      h('dt', null, 'สถานะ'),
      h('dd', null, statusControl(project, () => { if (alive) load(); })),
      h('dt', null, 'ลูกค้า'),
      h('dd', null, project.customer_id ? custMap.get(project.customer_id) || '—' : '—'),
      h('dt', null, 'ผู้จัดการโครงการ'),
      h('dd', null, project.manager_id ? userMap.get(project.manager_id) || '—' : '—'),
      h('dt', null, amountLabel(project)),
      h('dd', null, `${fmt.money(project.contract_value)} บาท`),
      h('dt', null, 'ระยะเวลา'),
      h('dd', null, formatPeriod(project.start_date, project.end_date)),
      h('dt', null, 'ใบเสนอราคาอ้างอิง'),
      h(
        'dd',
        null,
        quotation
          ? h('span', { class: 'row' },
              h('a', { class: 'num', href: `#/sales/quotations/${quotation.id}`, title: 'เปิดใบเสนอราคานี้' }, quotation.doc_no),
              issuerBadge(quotation.company_id),
              statusBadge(quotation.status, QUOTATION_STATUS),
              h('span', { class: 'muted' }, `${moneyOrDash(quotation.total)} บาท`),
            )
          : '—',
      ),
      h('dt', null, 'โฟลเดอร์เอกสาร (Google Drive)'),
      (overviewDriveDd = h('dd')),
      h('dt', null, 'หมายเหตุ'),
      h('dd', { class: 'pj-pre' }, project.note ? project.note : '—'),
    ),
  );
  const renderOverviewDrive = (url) => {
    const btn = driveOpenButton(url, { small: true });
    overviewDriveDd.replaceChildren(btn || '—');
  };
  renderOverviewDrive(project.drive_folder_url);

  const docsSection = projectDocumentsSection(project, { onFolderChanged: renderOverviewDrive });
  disposeDocs = docsSection.cleanup;

  // 2. Money summary from erp_project_summary
  const contractVal = Number(summary?.contract_value ?? project.contract_value ?? 0);
  const invoiced = Number(summary?.invoiced ?? 0);
  const settled = Number(summary?.received ?? 0);
  const poCost = Number(summary?.po_cost ?? 0);
  const importCost = Number(summary?.import_cost ?? 0);
  const expenseCost = Number(summary?.expense_cost ?? 0);
  const totalCost = round2(poCost + importCost + expenseCost);
  const profit = round2(contractVal - totalCost);
  const cashProfit = round2(cashReceived - totalCost);

  const moneyCard = h(
    'div',
    { class: 'card' },
    h('h3', null, 'สรุปการเงินโครงการ'),
    h(
      'div',
      { class: 'pj-stats' },
      statBox(amountLabel(project), fmt.money(contractVal), budgetOnly(project) ? 'งบที่ตั้งไว้ · ยังไม่ได้งาน' : 'ไม่รวม VAT (ตามสัญญา)'),
      statBox('วางบิลแล้ว', fmt.money(invoiced), 'ใบแจ้งหนี้ที่ออกแล้ว'),
      statBox('รับเงินแล้ว', fmt.money(cashReceived), `ยอดตัดชำระ (รวมภาษีหัก ณ ที่จ่าย) ${fmt.money(settled)}`),
      statBox('ต้นทุนสั่งซื้อ', fmt.money(poCost), 'ยอดใบสั่งซื้อที่สั่งแล้ว'),
      statBox('ต้นทุนนำเข้า', fmt.money(importCost), 'ค่าระวาง ภาษี และอื่น ๆ'),
      statBox('ค่าใช้จ่ายอื่น', fmt.money(expenseCost), 'ค่าใช้จ่ายที่ไม่ผูกใบสั่งซื้อ'),
      statBox('ต้นทุนรวม', fmt.money(totalCost), 'ค่าสั่งซื้อ ค่านำเข้า และค่าใช้จ่าย'),
      statBox(
        'กำไรโครงการ (ประมาณการ)',
        fmt.money(profit),
        `เทียบเงินรับจริง: ${fmt.money(cashProfit)}`,
        profit >= 0 ? 'pos' : 'neg',
      ),
    ),
  );

  // 3. Milestones section
  const totalPercent = round2(milestones.reduce((s, m) => s + Number(m.percent || 0), 0));
  const totalMsAmount = round2(milestones.reduce((s, m) => s + Number(m.amount || 0), 0));
  const completedMs = milestones.filter((m) => m.status !== 'pending');
  const completedPercent = round2(completedMs.reduce((s, m) => s + Number(m.percent || 0), 0));
  const paidPercent = round2(
    milestones.filter((m) => m.status === 'paid').reduce((s, m) => s + Number(m.percent || 0), 0),
  );
  const barPercent = milestones.length
    ? Math.min(100, Math.max(0, completedPercent || Math.round((completedMs.length / milestones.length) * 100)))
    : 0;

  const warnings = [];
  if (totalPercent > 100) {
    warnings.push(
      h('div', { class: 'pj-warn' },
        h('span', null, icon('alert')),
        h('span', null, `คำเตือน: สัดส่วนงวดงานรวมเท่ากับ ${fmt.num(totalPercent, 2)}% ซึ่งเกิน 100%`),
      ),
    );
  }
  if (totalMsAmount > round2(contractVal)) {
    warnings.push(
      h('div', { class: 'pj-warn' },
        h('span', null, icon('alert')),
        h('span', null, `คำเตือน: ยอดเงินงวดงานรวม (${fmt.money(totalMsAmount)} บาท) เกินมูลค่าสัญญา (${fmt.money(contractVal)} บาท)`),
      ),
    );
  }

  const nextSeq = milestones.length
    ? Math.max(...milestones.map((m) => Number(m.seq || 0))) + 1
    : 1;

  const msSection = h('div', { class: 'card stack' });
  const msHead = h(
    'div',
    { class: 'section-head pj-section-head' },
    h('h3', null, `งวดงานและส่งมอบ (${milestones.length} งวด)`),
    can('write')
      ? h(
          'button',
          {
            class: 'btn primary small',
            onclick: () => openMilestoneForm({ project, milestone: null, nextSeq, onSaved: reload }),
          },
          icon('plus'), 'เพิ่มงวดงาน',
        )
      : null,
  );

  const progressBlock = h(
    'div',
    { class: 'pj-progress-card' },
    h(
      'div',
      { class: 'pj-progress-head' },
      h('span', null, `ส่งมอบแล้ว ${completedMs.length}/${milestones.length} งวด (${fmt.num(completedPercent, 1)}%) · รับเงินแล้ว ${fmt.num(paidPercent, 1)}%`),
      h('span', { class: 'muted' }, `รวมงวดทั้งหมด ${fmt.num(totalPercent, 2)}% · ${fmt.money(totalMsAmount)} / ${fmt.money(contractVal)} บาท`),
    ),
    h(
      'div',
      { class: 'pj-progress-track', role: 'progressbar', 'aria-valuenow': String(barPercent), 'aria-valuemin': '0', 'aria-valuemax': '100' },
      h('div', {
        class: `pj-progress-fill${totalPercent > 100 ? ' over' : ''}`,
        style: `width: ${barPercent}%`,
      }),
    ),
  );

  const msTableHost = h('div');
  const msColumns = [
    {
      key: 'seq',
      label: 'งวด',
      width: '96px',
      format: (v, row) => {
        const idx = milestones.findIndex((m) => m.id === row.id);
        if (!can('write')) return h('span', { class: 'num' }, String(v));
        return h(
          'div',
          { class: 'pj-seq-cell' },
          h('span', { class: 'num', style: 'min-width:20px' }, String(v)),
          h(
            'button',
            {
              class: 'icon-btn',
              title: 'เลื่อนขึ้น',
              disabled: idx <= 0,
              onclick: stopClick(() => swapMilestoneSeq(milestones, idx, -1, reload)),
            },
            icon('sort-up'),
          ),
          h(
            'button',
            {
              class: 'icon-btn',
              title: 'เลื่อนลง',
              disabled: idx === milestones.length - 1,
              onclick: stopClick(() => swapMilestoneSeq(milestones, idx, 1, reload)),
            },
            icon('sort-down'),
          ),
        );
      },
    },
    {
      key: 'title',
      label: 'รายละเอียดงวดงาน',
      format: (v, row) =>
        row.note
          ? h('div', null, h('div', null, v), h('div', { class: 'muted', style: 'font-size:var(--fs-xs)' }, row.note))
          : v,
    },
    {
      key: 'due_date',
      label: 'กำหนดส่ง',
      format: (v, row) => {
        if (!v) return '—';
        if (isOverdueMilestone(row, today)) {
          const late = diffDays(v, today);
          return h(
            'div',
            { class: 'pj-overdue-mark' },
            h('span', { class: 'pj-overdue-text nowrap' }, fmt.date(v)),
            h('span', { class: 'badge red' }, `เลยกำหนด ${late} วัน`),
          );
        }
        return h('span', { class: 'nowrap' }, fmt.date(v));
      },
    },
    {
      key: 'percent',
      label: '%',
      align: 'right',
      format: (v) => `${fmt.num(v, 2)}%`,
    },
    {
      key: 'amount',
      label: 'จำนวนเงิน',
      align: 'right',
      format: (v) => fmt.money(v),
    },
    {
      key: 'status',
      label: 'สถานะ',
      format: (v) => statusBadge(v, MILESTONE_STATUS),
    },
    {
      key: 'delivered_date',
      label: 'วันที่ส่งมอบ',
      format: (v) => (v ? h('span', { class: 'nowrap' }, fmt.date(v)) : '—'),
    },
  ];

  if (can('write') || can('delete')) {
    msColumns.push({
      key: '_actions',
      label: '',
      align: 'right',
      format: (_v, row) =>
        h(
          'div',
          { class: 'pj-row-actions' },
          can('write') && row.status === 'pending'
            ? h(
                'button',
                {
                  class: 'btn small primary',
                  onclick: stopClick(() => markMilestoneDelivered(row, project.name, reload)),
                },
                'ส่งมอบแล้ว',
              )
            : null,
          can('write')
            ? h(
                'button',
                {
                  class: 'btn small',
                  onclick: stopClick(() => openMilestoneForm({ project, milestone: row, nextSeq, onSaved: reload })),
                },
                'แก้ไข',
              )
            : null,
          can('delete')
            ? h(
                'button',
                {
                  class: 'btn small danger',
                  onclick: stopClick(() => deleteMilestone(row, reload)),
                },
                'ลบ',
              )
            : null,
        ),
    });
  }

  msSection.append(msHead, progressBlock, ...warnings, msTableHost);
  dataTable(msTableHost, {
    columns: msColumns,
    rows: milestones,
    pageSize: 50,
    empty: 'ยังไม่มีงวดงานสำหรับโครงการนี้',
  });

  // 4. Related read-only documents (Quotation, Purchase Orders, Invoices)
  const relatedBlocks = [];

  if (quotation) {
    const qtCard = h(
      'div',
      { class: 'card' },
      h('div', { class: 'section-head pj-section-head' },
        h('h3', null, 'ใบเสนอราคาที่เชื่อมโยง (อ่านอย่างเดียว)'),
        routeAllowed(user(), 'sales/quotations') ? h('button', { class: 'btn small', onclick: () => ctx.navigate(`sales/quotations/${quotation.id}`) }, 'เปิดใบเสนอราคา') : null,
      ),
      h(
        'dl',
        { class: 'kv' },
        h('dt', null, 'เลขที่เอกสาร'),
        h('dd', { class: 'num' }, issuerBadge(quotation.company_id), ' ', quotation.doc_no),
        h('dt', null, 'วันที่'),
        h('dd', null, fmt.date(quotation.doc_date)),
        h('dt', null, 'เรื่อง'),
        h('dd', null, quotation.title || '—'),
        h('dt', null, 'สถานะ'),
        h('dd', null, statusBadge(quotation.status, QUOTATION_STATUS)),
        h('dt', null, 'ยอดรวมสุทธิ'),
        h('dd', null, `${moneyOrDash(quotation.total)} บาท`),
      ),
    );
    relatedBlocks.push(qtCard);
  }

  // purchase orders, income rows and letters of guarantee of the job are shown together in "งานนี้" (project-job.js)
  const jobSection = projectJobSection({
    project, purchaseOrders,
    supplierName: (id) => supMap.get(id) || '—',
    issuerBadge,
    poStatus: (status) => statusBadge(status, PO_STATUS),
    alive: () => alive,
  });

  if (invoices.length > 0) {
    const invCard = h('div', { class: 'card' }, h('h3', null, `ใบแจ้งหนี้ของโครงการ (${invoices.length}) — อ่านอย่างเดียว`));
    const invHost = h('div');
    invCard.appendChild(invHost);
    dataTable(invHost, {
      columns: [
        { key: 'doc_no', label: 'เลขที่ใบแจ้งหนี้', format: (v, row) => h('span', { class: 'num' }, issuerBadge(row.company_id), ' ', v) },
        { key: 'doc_date', label: 'วันที่', format: (v) => fmt.date(v) },
        { key: 'due_date', label: 'ครบกำหนด', format: (v) => (v ? fmt.date(v) : '—') },
        { key: 'status', label: 'สถานะ', format: (v) => statusBadge(v, INVOICE_STATUS) },
        { key: 'total', label: 'ยอดสุทธิ', align: 'right', format: (v) => fmt.money(v) },
        { key: 'paid_amount', label: 'ยอดตัดชำระ', align: 'right', format: (v) => fmt.money(v) },
      ],
      rows: invoices,
      pageSize: 20,
      onRow: routeAllowed(user(), 'finance/invoices') ? (row) => ctx.navigate(`finance/invoices/${row.id}`) : null,
    });
    relatedBlocks.push(invCard);
  }

  if (relatedBlocks.length === 0 && purchaseOrders.length === 0) {
    relatedBlocks.push(
      h('div', { class: 'card' },
        h('h3', null, 'เอกสารเชื่อมโยง (ใบเสนอราคา / ใบสั่งซื้อ / ใบแจ้งหนี้)'),
        h('p', { class: 'muted' }, 'ยังไม่มีใบเสนอราคา ใบสั่งซื้อ หรือใบแจ้งหนี้ที่เชื่อมโยงกับโครงการนี้'),
      ),
    );
  }

  // 0. Where the job is: derived from the documents above (erp/project-stations.js).
  // The deliver button is the one write on this card: it stores delivered_on and then this page reloads.
  const docRoute = { quotation: 'sales/quotations/', po: 'purchase/orders/', shipment: 'purchase/shipments/', invoice: 'finance/invoices/' };
  const stationCard = stationStrip(stationResult, {
    title: 'สถานะงาน',
    just: flowMove(project.id),
    href: (doc) => (docRoute[doc.kind] ? `#/${docRoute[doc.kind]}${doc.id}`
      : doc.kind === 'receipt' ? '#/finance/receipts'
      : doc.kind === 'milestone' ? () => { msSection.scrollIntoView({ behavior: 'smooth', block: 'start' }); } : null),
  });
  const deliverBar = deliverControls(project, stationResult, () => (alive ? load() : null));
  if (deliverBar) stationCard.append(deliverBar);
  stationCard.querySelector('.pst-head')?.append(h('p', { class: 'pst-computed' }, 'เอกสารเลื่อนขั้นไปข้างหน้าได้ เลือกขั้นเองได้ที่ป้ายสถานะ'));

  // The bidding side of the job (the fields of the old bidding sheet, now on the project itself). Shown only when
  // something of it is recorded: most ordinary projects have none.
  const ourCompany = companies.find((c) => c.id === project.company_id);
  const fact = (label, value) => (value == null || value === '' ? null : h('div', { class: 'pj-bid-fact' }, h('dt', null, label), h('dd', null, value)));
  // a job of the "งานงบ" sheet is not always a tender (ใบสั่ง, งบเอกชน): its card is just "ข้อมูลงาน"
  const bidTitle = String(project.source_ref || '').startsWith('budget-jobs:') ? 'ข้อมูลงาน' : 'ข้อมูลงานประมูล';
  const bidCard = hasBidFacts(project)
    ? h('section', { class: 'card pj-bid', 'aria-label': bidTitle },
      h('div', { class: 'pj-bid-head' },
        h('span', { class: 'pj-origin-ico', 'aria-hidden': 'true' }, icon('flag')),
        h('h3', null, bidTitle),
        project.bid_result ? statusBadge(project.bid_result, BID_RESULT) : h('span', { class: 'badge gray' }, 'ยังไม่ระบุผล'),
        project.source_ref ? h('span', { class: 'pj-bid-source' }, String(project.source_ref).startsWith('budget-jobs:') ? 'นำเข้าจากชีตงานงบ' : 'นำเข้าจากชีตงานประมูลเดิม') : null),
      h('dl', { class: 'pj-bid-facts' },
        fact('ปีงบประมาณ', project.budget_source && project.fiscal_year ? `ปีงบ ${project.fiscal_year}` : project.fiscal_year_label ? yearLabel(project.fiscal_year_label) : ''),
        fact('แหล่งงบ', project.budget_source),
        fact('กรม / หน่วยงาน', [project.dept_code, project.dept_name].filter(Boolean).join(' · ')),
        fact('สินค้า', project.product),
        fact('จำนวน', project.quantity == null ? '' : fmt.num(project.quantity)),
        fact('ราคาต่อหน่วย', project.unit_price == null ? '' : `${fmt.money(project.unit_price)} บาท`),
        fact('มูลค่ารวม', `${fmt.money(project.contract_value)} บาท`),
        fact('บริษัทที่ได้งาน', project.bid_result === 'won' ? (ourCompany ? companyChip(ourCompany) : issuerBadge(project.company_id))
          : NOT_WON[project.bid_result] ? project.winner || 'ไม่ได้บันทึก' : ''),
        fact('คู่เทียบ', project.runner_up),
        fact('วันที่เสนอราคา / ประมูล', project.bid_date ? fmt.date(project.bid_date) : '')))
    : null;

  root.append(headHost, stationCard, ...(bidCard ? [bidCard] : []), overviewCard, jobSection, docsSection.el, moneyCard, ...(MILESTONES_ON ? [msSection] : []), ...relatedBlocks);
  el.replaceChildren(root);
  }

  load();
  return () => { alive = false; disposeDocs?.(); };
}

function statBox(label, value, sub, tone = '') {
  return h(
    'div',
    { class: 'card stat' },
    h('div', { class: 'k' }, label),
    h('div', { class: `pj-stat-val${tone ? ' ' + tone : ''}` }, value),
    sub ? h('div', { class: 'd' }, sub) : null,
  );
}

// ---------- Page 3: All Milestones / Delivery (#/projects/milestones)
function mountMilestones(el, ctx) {
  if (!MILESTONES_ON) { ctx.navigate('projects/list'); return; }
  let alive = true;

  async function load() {
    el.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' กำลังโหลดรายการงวดงาน...'));

    let rows = [];
    let customers = [];
    try {
      const [msRes, custList] = await Promise.all([
        sb
          .from('erp_milestones')
          .select('id, project_id, seq, title, due_date, percent, amount, status, delivered_date, note, project:erp_projects(id, code, name, company_id, status, customer_id)')
          .order('due_date', { ascending: true, nullsFirst: false })
          .order('seq', { ascending: true })
          .limit(500),
        lookup('customers'),
      ]);
      if (msRes.error) throw msRes.error;
      rows = msRes.data || [];
      customers = custList || [];
    } catch (err) {
      if (!alive) return;
      el.replaceChildren(
        h('div', { class: 'stack' },
          h('div', { class: 'card empty' },
            h('div', { class: 'big' }, icon('alert')),
            h('div', { class: 't' }, 'ไม่สามารถโหลดรายการงวดงานได้'),
            h('p', { class: 'muted' }, dbError(err)),
            h('button', { class: 'btn', style: 'margin-top:12px', onclick: load }, 'ลองใหม่'),
          ),
        ),
      );
      toast(dbError(err), 'err');
      return;
    }
    if (!alive) return;

  const custMap = makeMap(customers);
  const today = fmt.today();

  const enriched = rows.map((r) => {
    const proj = r.project || {};
    const overdue = isOverdueMilestone(r, today);
    return {
      ...r,
      _projectCode: proj.code || '—',
      _projectName: proj.name || '—',
      _company: issuerCode(proj.company_id),
      company_id: proj.company_id,
      _customerName: proj.customer_id ? custMap.get(proj.customer_id) || '—' : '—',
      _overdue: overdue,
    };
  });

  const root = h('div', { class: 'stack' });
  const headHost = h('div');
  const toolbarHost = h('div', { class: 'pj-toolbar' });
  const tableHost = h('div');

  pageHeader(headHost, {
    title: 'งวดงานและส่งมอบ',
    subtitle: 'ติดตามกำหนดส่งมอบทุกโครงการ เรียงตามกำหนดส่ง',
  });

  let filterVal = '';
  let companyFilter = '';
  const summaryPill = h('span', { class: 'pj-summary-pill' });

  const filterSelect = h(
    'select',
    {
      class: 'input pj-filter',
      'aria-label': 'กรองสถานะงวดงาน',
      onchange: (e) => {
        filterVal = e.target.value;
        applyFilter();
      },
    },
    [
      ...statusOptions(MILESTONE_STATUS, true),
      { value: '_overdue', label: 'เลยกำหนดส่งมอบเท่านั้น' },
    ].map((o) => h('option', { value: o.value }, o.label)),
  );

  const companySelect = h(
    'select',
    {
      class: 'input pj-filter',
      'aria-label': 'กรองตามบริษัท',
      onchange: (e) => {
        companyFilter = e.target.value;
        applyFilter();
      },
    },
    [{ value: '', label: 'ทุกบริษัท' }, ...[...ISSUER_CODES].map(([value, label]) => ({ value: String(value), label }))].map((o) => h('option', { value: o.value }, o.label)),
  );
  toolbarHost.append(filterSelect, companySelect, summaryPill);
  root.append(headHost, toolbarHost, tableHost);
  el.replaceChildren(root);

  const columns = [
    {
      key: '_projectCode',
      label: 'โครงการ',
      format: (v, row) =>
        h('div', null,
          h('span', { class: 'pj-code-link' }, issuerBadge(row.company_id), ' ', v),
          h('div', { class: 'muted', style: 'font-size:var(--fs-xs)' }, row._projectName),
        ),
    },
    { key: '_customerName', label: 'ลูกค้า' },
    {
      key: 'seq',
      label: 'งวด',
      align: 'center',
      width: '64px',
      format: (v) => h('span', { class: 'num' }, String(v)),
    },
    {
      key: 'title',
      label: 'รายละเอียดงวดงาน',
      format: (v, row) =>
        row.note
          ? h('div', null, h('div', null, v), h('div', { class: 'muted', style: 'font-size:var(--fs-xs)' }, row.note))
          : v,
    },
    {
      key: 'due_date',
      label: 'กำหนดส่ง',
      format: (v, row) => {
        if (!v) return '—';
        if (row._overdue) {
          const late = diffDays(v, today);
          return h(
            'div',
            { class: 'pj-overdue-mark' },
            h('span', { class: 'pj-overdue-text nowrap' }, fmt.date(v)),
            h('span', { class: 'badge red' }, `เลยกำหนด ${late} วัน`),
          );
        }
        return h('span', { class: 'nowrap' }, fmt.date(v));
      },
    },
    {
      key: 'percent',
      label: '%',
      align: 'right',
      format: (v) => `${fmt.num(v, 2)}%`,
    },
    {
      key: 'amount',
      label: 'จำนวนเงิน',
      align: 'right',
      format: (v) => fmt.money(v),
    },
    {
      key: 'status',
      label: 'สถานะ',
      format: (v) => statusBadge(v, MILESTONE_STATUS),
    },
    {
      key: 'delivered_date',
      label: 'วันที่ส่งมอบ',
      format: (v) => (v ? h('span', { class: 'nowrap' }, fmt.date(v)) : '—'),
    },
  ];

  if (can('write')) {
    columns.push({
      key: '_actions',
      label: '',
      align: 'right',
      format: (_v, row) =>
        row.status === 'pending'
          ? h(
              'button',
              {
                class: 'btn small primary',
                onclick: stopClick(() =>
                  markMilestoneDelivered(row, `${row._projectCode} ${row._projectName}`, load),
                ),
              },
              'ส่งมอบแล้ว',
            )
          : null,
    });
  }

  const dt = dataTable(tableHost, {
    columns,
    rows: enriched,
    search: ['_projectCode', '_company', '_projectName', '_customerName', 'title', 'note'],
    pageSize: 30,
    onRow: routeAllowed(user(), 'projects/list') ? (row) => ctx.navigate(`projects/list/${row.project_id}`) : null,
    empty: 'ยังไม่มีรายการงวดงานในระบบ',
  });

  function applyFilter() {
    let filtered = enriched.filter((r) => !companyFilter || String(r.company_id) === companyFilter);
    if (filterVal === '_overdue') {
      filtered = filtered.filter((r) => r._overdue);
    } else if (filterVal) {
      filtered = filtered.filter((r) => r.status === filterVal);
    }
    const overdueCount = filtered.filter((r) => r._overdue).length;
    const totalAmt = filtered.reduce((s, r) => s + Number(r.amount || 0), 0);
    summaryPill.textContent = `${filtered.length} งวด (เลยกำหนด ${overdueCount} งวด) · ยอดรวม ${fmt.money(totalAmt)} บาท`;
    dt.update(filtered);
  }

  applyFilter();
  }

  load();
  return () => { alive = false; };
}

export default {
  id: 'projects',
  title: 'โครงการ',
  icon: 'folder',
  order: 10,
  pages: [
    {
      id: 'list',
      title: 'รายการโครงการ',
      mount: (el, ctx) => {
        ensureStyles();
        const projectId = ctx.params?.[0];
        if (projectId && projectId !== 'filter') return mountProjectDetail(el, ctx, projectId);
        return mountProjectsList(el, ctx);
      },
    },
    {
      // the bidding analysis, now of projects; loaded on first use (it brings the chart helpers)
      id: 'analysis',
      title: 'ภาพรวมโครงการ',
      mount: async (el, ctx) => {
        ensureStyles();
        const { mountProjectAnalysis } = await import('./project-analysis.js');
        return mountProjectAnalysis(el, ctx, { openProjectForm });
      },
    },
    {
      id: 'milestones',
      title: 'งวดงานและส่งมอบ',
      // Old bookmarks land on the project list while the feature is hidden. Nothing on this page is mounted.
      ...(MILESTONES_ON ? {} : { redirect: 'projects/list' }),
      mount: (el, ctx) => {
        ensureStyles();
        return mountMilestones(el, ctx);
      },
    },
  ],
};
