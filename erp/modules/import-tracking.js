import { cardPeek } from '../card-peek.js';
import { statusMenu, flashStatus } from '../status-menu.js';
// Overseas order tracker ("ติดตามสั่งของต่างประเทศ", route purchase/tracking, tables of migration 0041).
// The rules (steps, filters, cost) live in ../import-tracking.js and are tested there; this file only draws.
import {
  sb, can, h, fmt, dbError, toast, openModal, confirmBox, pageHeader, loadingBox, emptyBox, dataTable, openForm, statusBadge,
} from '../core.js';
import { poBaht } from '../report-values.js';
import { typeBadge } from '../purchase-type.js';
import {
  STEPS, LAST_STEP, UNCONFIRMED, CANCELLED, stepLabel, stepDateKey, jobStatus, progress, progressCount, lastUpdate, isOverdue,
  isPastContract, noteLines, chipCounts, filterJobs, sortJobs, liveOrders, jobCost, costTotal,
} from '../import-tracking.js';

const TITLE = 'ติดตามสั่งของต่างประเทศ';
const ROUTE = 'purchase/tracking';
const JOBS = 'erp_import_jobs';
const LINKS = 'erp_import_job_pos';
const ORDER_FIELDS = 'id,purchase_type,doc_no,doc_date,status,currency,exchange_rate,total,deleted_at,' +
  'storedVendor:form_data->>vendorName,supplier:erp_suppliers(name),issuer:erp_company(code)';
const JOB_SELECT = `*, links:${LINKS}(id, po_id, po:erp_purchase_orders(${ORDER_FIELDS}))`;
const NO_ORDER = 'ยังไม่มีใบสั่งซื้อ';
const NO_RATE = 'ไม่มีอัตราแลกเปลี่ยน';
const PICKER_LIMIT = 60;

// what the list was showing: kept while the user opens a job and comes back
const view = { chip: '', showClosed: false, q: '' };

class TrackingError extends Error {}

function errorText(error) {
  if (error instanceof TrackingError) return error.message;
  const code = String(error?.code || ''), msg = String(error?.message || '');
  if (code === '40001' || /(^|[^a-z_])conflict(?![a-z_])/.test(msg)) {
    return 'มีคนอื่นแก้ไขงานนี้ไปก่อนแล้ว กรุณาเปิดข้อมูลล่าสุดแล้วทำอีกครั้ง';
  }
  if (/reason_required/.test(msg)) return 'กรุณาระบุเหตุผลที่ยกเลิก';
  if (/(^|[^a-z_])not_found(?![a-z_])/.test(msg)) return 'ไม่พบงานนี้ อาจถูกลบไปแล้ว';
  if (/bad_status/.test(msg)) return 'เปลี่ยนสถานะของงานแบบนี้ไม่ได้ กรุณาเปิดข้อมูลล่าสุด';
  if (code === '23505' && /erp_import_job_pos_one_job/.test(msg)) return 'ใบสั่งซื้อนี้ผูกกับงานอื่นอยู่แล้ว';
  if (code === 'PGRST205' || code === 'PGRST202' || code === '42P01') {
    return 'หน้าติดตามสั่งของยังไม่พร้อมใช้งาน: ฐานข้อมูลยังไม่ได้ติดตั้งส่วนนี้';
  }
  return dbError(error);
}

async function request(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

/** For form dialogs: the dialog shows the message and keeps what was typed. */
async function saving(work) {
  try { return await work(); } catch (error) { throw new TrackingError(errorText(error)); }
}

function runAction(work) {
  return async (event) => {
    const button = event?.currentTarget;
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try { await work(); } catch (error) { toast(errorText(error), 'err'); } finally { if (button) button.disabled = false; }
  };
}

async function readJobs() {
  const rows = [];
  for (let start = 0; ; start += 500) {
    const page = await request(sb.from(JOBS).select(JOB_SELECT).is('deleted_at', null).order('id').range(start, start + 499));
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

const ordersOf = (job) => (job?.links || []).map((link) => link.po).filter(Boolean);
const vendorName = (po) => po?.storedVendor || po?.supplier?.name || '';
const orderNumber = (po) => [po?.issuer?.code, po?.doc_no].filter(Boolean).join(' · ') || '(ไม่มีเลขที่)';
const dash = () => h('span', { class: 'dim' }, '—');
const show = (value) => (String(value ?? '').trim() ? String(value).trim() : dash());

function ensureStyles() {
  let sheet = document.querySelector('link[data-erp-import-tracking]');
  if (!sheet) {
    sheet = h('link', { rel: 'stylesheet', href: new URL('./import-tracking.css', import.meta.url).href, 'data-erp-import-tracking': true });
    document.head.append(sheet);
  }
  return sheet;
}

/* ============================================================ small pieces */
function statusPill(job) {
  const status = jobStatus(job);
  return h('span', { class: 'badge ' + status.tone }, status.label);
}

function markText(item) {
  if (item.date) return fmt.date(item.date);
  if (item.mark === 'skipped') return 'ข้าม (ไม่มีวันที่)';
  if (item.mark === 'current') return 'ขั้นปัจจุบัน';
  return 'ยังไม่ถึง';
}

/**
 * The 11 steps as one connected track: passed steps are filled, the current one is larger, a skipped one is a dashed
 * line, the rest are empty. Shape tells them apart as well as colour, so it still reads on paper.
 */
function progressTrack(job, big = false) {
  const status = jobStatus(job);
  const label = status.kind === 'cancelled' ? CANCELLED + (status.step ? ` ตอนอยู่ขั้น ${status.step} จาก ${LAST_STEP}` : '')
    : status.kind !== 'step' ? status.label
      : (status.done ? 'สำเร็จ ครบ ' : 'ขั้น ') + `${status.step} จาก ${LAST_STEP}: ${STEPS[status.step - 1].name}`;
  const state = status.kind === 'cancelled' ? ' off' : status.kind === 'unconfirmed' ? ' unknown' : status.done ? ' complete' : '';
  return h('span', { class: 'it-track' + state + (big ? ' big' : ''), role: 'img', 'aria-label': label },
    progress(job).map((item) => {
      const stop = status.kind === 'cancelled' && item.no === status.step;
      return h('i', { class: 'it-seg ' + item.mark + (stop ? ' stop' : ''), title: `${item.no} ${item.name} · ${markText(item)}` + (stop ? ' · ยกเลิกตอนอยู่ขั้นนี้' : '') },
        stop ? '✕' : status.done && item.mark === 'current' ? '✓' : null);
    }));
}

/** The words above the track in the list: where the job stands, readable without pointing at anything. */
function progressHead(job) {
  const status = jobStatus(job);
  const line = (tone, badge, words, quiet) => [h('span', { class: 'badge ' + tone }, badge), h('span', { class: 'it-prog-name' + (quiet ? ' quiet' : '') }, words)];
  if (status.kind === 'cancelled') return line('red', CANCELLED, status.step ? `ตอนอยู่ขั้น ${status.step}/${LAST_STEP}` : 'ก่อนยืนยันขั้น', true);
  if (status.kind === 'unconfirmed') return line('amber', UNCONFIRMED, 'ยังไม่รู้ว่าอยู่ขั้นไหน', true);
  if (status.done) return line('green', 'สำเร็จ', `ครบ ${LAST_STEP}/${LAST_STEP} · ${STEPS[LAST_STEP - 1].name}`);
  return line('blue', `ขั้น ${status.step}/${LAST_STEP}`, STEPS[status.step - 1].name);
}

/** Summary above the timeline of one job: how many steps are behind it, and the same track, larger. */
function progressSummary(job) {
  const status = jobStatus(job);
  const count = progressCount(job);
  const where = status.kind === 'cancelled' ? (status.step ? `ยกเลิกตอนอยู่ขั้น ${stepLabel(status.step)}` : 'ยกเลิกก่อนยืนยันขั้น')
    : status.kind === 'unconfirmed' ? 'ยังไม่มีใครยืนยันว่าอยู่ขั้นไหน'
      : status.done ? 'ของถึงบริษัทแล้ว งานเสร็จ' : `ตอนนี้อยู่ขั้น ${stepLabel(status.step)}`;
  return h('div', { class: 'it-summary' },
    h('div', { class: 'it-summary-top' },
      h('strong', null, `ผ่านแล้ว ${count.passed} จาก ${count.total} ขั้น`),
      status.done ? h('span', { class: 'badge green' }, 'สำเร็จ') : status.kind !== 'step' ? h('span', { class: 'badge ' + status.tone }, status.label) : null),
    progressTrack(job, true),
    h('small', null, where + (count.skipped ? ` · ข้าม ${count.skipped} ขั้น` : '') + (status.kind === 'step' && !status.done ? ` · เหลืออีก ${count.left} ขั้น` : '')));
}

function costCell(job) {
  const cost = jobCost(ordersOf(job));
  if (cost.state === 'none') return h('span', { class: 'dim' }, NO_ORDER);
  if (cost.state === 'unknown') return h('span', { class: 'text-warn' }, NO_RATE);
  return h('span', { class: 'it-cost' }, fmt.money(cost.baht),
    cost.state === 'partial' ? h('small', { class: 'text-warn' }, `ไม่รวม ${cost.unknown.length} ใบที่${NO_RATE}`) : null);
}

function nextDate(job, today) {
  if (!job.next_date) return dash();
  return isOverdue(job, today)
    ? h('span', { class: 'text-err it-late' }, fmt.date(job.next_date), h('small', null, 'เลยกำหนด'))
    : fmt.date(job.next_date);
}

/* ============================================================ list */
function drawList(root, jobs, ctx, load) {
  const write = can('write');
  const today = fmt.today();
  pageHeader(root, {
    title: TITLE,
    subtitle: 'งานสั่งของจากต่างประเทศทีละงาน ตั้งแต่รับคำขอจนของถึงบริษัท',
    actions: [write && { label: 'เพิ่มงาน', primary: true, icon: 'plus', onClick: () => jobForm(null, ctx, load) }],
  });
  if (!jobs.length) {
    emptyBox(root, {
      title: 'ยังไม่มีงานสั่งของต่างประเทศ',
      text: write ? 'กด "เพิ่มงาน" เพื่อเริ่มติดตามงานแรก' : '',
      action: write ? { label: 'เพิ่มงาน', onClick: () => jobForm(null, ctx, load) } : undefined,
    });
    return;
  }

  const counts = chipCounts(jobs);
  const chipBar = h('div', { class: 'it-chips', role: 'group', 'aria-label': 'กรองตามขั้นตอน' });
  const allCount = h('b');
  const chips = [];
  const addChip = (key, label, count, title, extra = '') => {
    const countEl = count === null ? allCount : h('b', null, String(count));
    const button = h('button', {
      type: 'button', class: 'chip it-chip' + (count === 0 ? ' zero' : '') + extra, title: title || null,
      onclick: () => { view.chip = view.chip === key ? '' : key; draw(); },
    }, label, countEl);
    cardPeek(button, () => ({title:label,value:countEl.textContent+' งาน',detail:title || label,original:true,
      rows:filterJobs(jobs,{chip:key,q:'',showClosed:key ? true : view.showClosed}).map(j=>[j.product,j.ref_no || j.job_no || jobStatus(j).label])
    }));
    chips.push([key, button]);
    chipBar.append(button);
  };
  addChip('', 'ทั้งหมด', null, 'ทุกขั้นตอน');
  for (const step of STEPS) addChip(String(step.no), stepLabel(step.no), counts[step.no], step.hint);
  addChip('unconfirmed', UNCONFIRMED, counts.unconfirmed, 'ยังไม่มีใครยืนยันว่าอยู่ขั้นไหน', ' it-chip-warn');
  addChip('cancelled', CANCELLED, counts.cancelled, 'งานที่ยกเลิก', ' it-chip-off');

  const search = h('input', {
    class: 'input grow', type: 'search', value: view.q, placeholder: 'ค้นหา สินค้า ผู้ผลิต เลขอ้างอิง เลข Job หรือ Tracking',
    'aria-label': 'ค้นหางาน', oninput: (event) => { view.q = event.target.value; draw(); },
  });
  const closedBox = h('input', { type: 'checkbox', onchange: (event) => { view.showClosed = event.target.checked; draw(); } });
  closedBox.checked = view.showClosed;
  const closedCount = counts[LAST_STEP] + counts.cancelled;
  const countEl = h('span', { class: 'count' });
  const totalEl = h('p', { class: 'it-total', role: 'status' });
  const tableHost = h('div', { class: 'it-table' });
  root.append(chipBar,
    h('div', { class: 'filter-bar' }, search,
      h('label', { class: 'it-toggle' }, closedBox, ` แสดงงานที่ของถึงบริษัทแล้วและงานที่ยกเลิก (${closedCount})`), countEl),
    totalEl, tableHost);

  const table = dataTable(tableHost, {
    pageSize: 50,
    empty: 'ไม่มีงานที่ตรงกับตัวกรองนี้',
    onRow: (job) => ctx.navigate(`${ROUTE}/${job.id}`),
    columns: [
      { label: 'สินค้า / ผู้ผลิต', sortable: false, format: (_, job) => h('div', { class: 'it-name' }, h('strong', null, job.product), h('small', null, show(job.maker))) },
      { label: 'เลขอ้างอิง / Job', sortable: false, format: (_, job) => (job.ref_no || job.job_no
        ? h('div', { class: 'it-name' }, h('span', null, show(job.ref_no)), job.job_no ? h('small', null, 'Job ' + job.job_no) : null) : dash()) },
      { label: 'ความคืบหน้า', sortable: false, format: (_, job) => h('div', { class: 'it-progress' }, h('span', { class: 'it-prog-head', 'data-status-row': job.id }, progressHead(job)), progressTrack(job)) },
      { label: 'ถัดไปต้องทำ', sortable: false, format: (_, job) => h('span', { class: 'it-next' }, show(job.next_action)) },
      { label: 'ผู้รับผิดชอบ', sortable: false, format: (_, job) => show(job.owner_name) },
      { label: 'วันนัดถัดไป', sortable: false, format: (_, job) => nextDate(job, today) },
      { label: 'ค่าใช้จ่าย (บาท)', align: 'right', sortable: false, format: (_, job) => costCell(job) },
      ...(write ? [{ label: 'จัดการ', sortable: false, format: (_,job) => stepMenu(job,load) }] : []),
      { label: 'อัปเดตล่าสุด', sortable: false, format: (_, job) => fmt.date(lastUpdate(job)) },
    ],
  });

  function draw() {
    for (const [key, button] of chips) button.setAttribute('aria-pressed', String(view.chip === key));
    allCount.textContent = String(view.showClosed ? counts.all : counts.open);
    const shown = sortJobs(filterJobs(jobs, view));
    // a search also finds finished and cancelled jobs: say so instead of showing them unasked
    const hidden = view.q.trim() && !view.chip && !view.showClosed ? filterJobs(jobs, { ...view, showClosed: true }).length - shown.length : 0;
    countEl.textContent = `แสดง ${shown.length} จาก ${counts.all} งาน` + (hidden ? ` · อีก ${hidden} งานที่ตรงคำค้นเป็นงานที่ปิดแล้ว (ซ่อนอยู่)` : '');
    const total = costTotal(shown, ordersOf);
    const parts = [h('span', null, 'ค่าใช้จ่ายรวมของงานที่แสดง (จากใบสั่งซื้อ): '),
      h('strong', null, total.jobs ? fmt.money(total.baht) + ' บาท' : '—'),
      h('span', { class: 'muted' }, ` จาก ${total.jobs} งาน`)];
    if (total.noRate) parts.push(h('span', { class: 'text-warn' }, ` · ${total.noRate} งานมีใบสั่งซื้อที่${NO_RATE} จึงยังไม่รวมในยอด`));
    if (total.noOrder) parts.push(h('span', { class: 'muted' }, ` · ${total.noOrder} งาน${NO_ORDER}`));
    totalEl.replaceChildren(...parts);
    table.update(shown);
  }
  draw();
}

/* ============================================================ detail */
function drawDetail(root, job, jobs, ctx, load, orderStatus) {
  const write = can('write');
  const today = fmt.today();
  const status = jobStatus(job);
  const back = () => ctx.navigate(ROUTE);
  pageHeader(root, {
    title: job.product,
    subtitle: [job.maker, job.ref_no && 'อ้างอิง ' + job.ref_no, job.job_no && 'Job ' + job.job_no].filter(Boolean).join(' · '),
    actions: [
      { label: '‹ กลับไปรายการ', onClick: back },
      write && status.kind !== 'cancelled' && { label: status.kind === 'unconfirmed' ? 'ยืนยันขั้นตอน' : 'เลื่อนขั้น', primary: true, onClick: () => moveForm(job, load) },
      write && { label: 'แก้ไข', onClick: () => jobForm(job, ctx, load) },
      write && { label: 'แก้วันที่แต่ละขั้น', onClick: () => datesForm(job, load) },
      write && status.kind !== 'cancelled' && { label: 'ยกเลิกงาน', onClick: () => cancelForm(job, load) },
      write && status.kind === 'cancelled' && { label: 'กู้คืนงาน', primary: true, onClick: runAction(() => restoreJob(job, load)) },
      can('delete') && { label: 'ลบ', danger: true, onClick: runAction(() => trashJob(job, back)) },
    ],
  });

  const banner = h('div', { class: 'it-status', 'data-status-row':job.id }, stepMenu(job,load,statusPill(job)),
    status.kind === 'cancelled'
      ? h('span', null, 'เหตุผล: ', status.detail || 'ไม่ได้ระบุ', status.step ? ` · ยกเลิกตอนอยู่ขั้น ${stepLabel(status.step)}` : '')
      : h('span', { class: 'muted' }, status.kind === 'unconfirmed' ? 'ยังไม่มีใครยืนยันว่างานนี้อยู่ขั้นไหน' : status.detail));

  const timeline = h('ol', { class: 'it-timeline' + (status.kind === 'cancelled' ? ' off' : status.done ? ' complete' : '') }, progress(job).map((item) =>
    h('li', { class: item.mark + (status.step && item.no < status.step ? ' past' : ''), 'aria-current': item.mark === 'current' ? 'step' : null },
      h('span', { class: 'it-mark', 'aria-hidden': 'true' }, item.mark === 'done' || (status.done && item.mark === 'current') ? '✓' : String(item.no)),
      h('div', null,
        h('div', { class: 'it-step' }, `${item.no} ${item.name}`, item.mark === 'current' ? (status.done ? h('span', { class: 'badge green' }, 'สำเร็จ') : h('span', { class: 'badge blue' }, 'ขั้นปัจจุบัน')) : null),
        h('div', { class: 'it-when' }, item.mark === 'current' && !item.date
          ? 'ยังไม่ระบุวันที่เข้าขั้นนี้'
          : item.mark === 'current' ? 'เข้าขั้นนี้ ' + fmt.date(item.date) : markText(item))))));

  const late = isOverdue(job, today), pastDue = isPastContract(job, today);
  const facts = h('dl', { class: 'kv' },
    h('dt', null, 'ถัดไปต้องทำ'), h('dd', null, show(job.next_action)),
    h('dt', null, 'ผู้รับผิดชอบ'), h('dd', null, show(job.owner_name)),
    h('dt', null, 'วันนัดถัดไป'), h('dd', { class: late ? 'text-err' : null }, job.next_date ? fmt.date(job.next_date) + (late ? ' (เลยกำหนด)' : '') : dash()),
    h('dt', null, 'กำหนดส่งตามสัญญา'), h('dd', { class: pastDue ? 'text-err' : null }, job.contract_due ? fmt.date(job.contract_due) + (pastDue ? ' (เลยกำหนด)' : '') : dash()),
    h('dt', null, 'Tracking/AWB'), h('dd', null, show(job.tracking)),
    h('dt', null, 'อัปเดตล่าสุด'), h('dd', null, fmt.date(lastUpdate(job))));

  const lines = noteLines(job.note);
  const note = lines.length ? h('ul', { class: 'it-note' }, lines.map((line) => h('li', null, line))) : h('p', { class: 'dim' }, 'ไม่มีหมายเหตุ');

  root.append(banner, h('div', { class: 'it-detail' },
    h('section', { class: 'card' }, h('h3', null, 'ขั้นตอน'), progressSummary(job), timeline),
    h('div', { class: 'it-side' },
      h('section', { class: 'card' }, h('h3', null, 'รายละเอียด'), facts),
      ordersCard(job, jobs, load, orderStatus),
      h('section', { class: 'card' }, h('h3', null, 'หมายเหตุ'), note))));
}

function ordersCard(job, jobs, load, orderStatus) {
  const write = can('write');
  const links = job.links || [];
  const cost = jobCost(ordersOf(job));
  const card = h('section', { class: 'card it-orders' },
    h('div', { class: 'it-card-head' }, h('h3', null, 'ใบสั่งซื้อ'),
      write ? h('button', { class: 'btn small', type: 'button', onclick: () => orderPicker(job, jobs, load) }, 'ผูกใบสั่งซื้อ') : null));
  if (!links.length) {
    card.append(h('p', { class: 'dim' }, NO_ORDER));
    return card;
  }
  const counted = new Set(liveOrders(ordersOf(job)));
  const body = links.map((link) => {
    const po = link.po;
    const detach = write
      ? h('button', { class: 'btn small ghost', type: 'button', onclick: runAction(() => detachOrder(job, link, load)) }, 'เอาออก') : null;
    if (!po) {
      return h('tr', { class: 'off' }, h('td', { colspan: 6, 'data-label': 'ใบสั่งซื้อ' }, 'ใบสั่งซื้อที่คุณไม่มีสิทธิ์ดู (ไม่นับในค่าใช้จ่าย)'), write ? h('td', null, detach) : null);
    }
    const live = counted.has(po);
    const baht = poBaht(po);
    return h('tr', { class: live ? null : 'off' },
      h('td', { 'data-label': 'เลขที่' }, h('a', { href: `#/purchase/orders/${po.id}` }, orderNumber(po)), ' ', typeBadge(po.purchase_type)),
      h('td', { 'data-label': 'วันที่' }, fmt.date(po.doc_date)),
      h('td', { 'data-label': 'ผู้ขาย' }, show(vendorName(po))),
      h('td', { 'data-label': 'สถานะ' }, po.deleted_at ? h('span', { class: 'badge gray' }, 'อยู่ในถังขยะ') : statusBadge(po.status, orderStatus)),
      h('td', { class: 'right', 'data-label': 'ยอดรวม' }, `${fmt.money(po.total)} ${po.currency || 'THB'}`),
      h('td', { class: 'right', 'data-label': 'มูลค่า (บาท)' },
        !live ? h('span', { class: 'dim' }, 'ไม่นับ') : baht === null ? h('span', { class: 'text-warn' }, NO_RATE) : fmt.money(baht)),
      write ? h('td', { class: 'right' }, detach) : null);
  });
  card.append(h('div', { class: 'dt-scroll' }, h('table', { class: 'dt it-po' },
    h('thead', null, h('tr', null, ['เลขที่', 'วันที่', 'ผู้ขาย', 'สถานะ'].map((label) => h('th', null, label)),
      h('th', { class: 'right' }, 'ยอดรวม'), h('th', { class: 'right' }, 'มูลค่า (บาท)'), write ? h('th') : null)),
    h('tbody', null, body))));

  const sum = h('div', { class: 'it-sum' }, h('span', null, 'ค่าใช้จ่าย (จากใบสั่งซื้อ)'));
  if (cost.state === 'none') sum.append(h('strong', { class: 'dim' }, 'ไม่มีใบสั่งซื้อที่นับได้'));
  else if (cost.state === 'unknown') sum.append(h('strong', { class: 'text-warn' }, `ยังคิดเป็นบาทไม่ได้: ${NO_RATE}`));
  else sum.append(h('strong', null, fmt.money(cost.baht) + ' บาท'));
  card.append(sum);
  if (cost.state === 'partial') {
    card.append(h('p', { class: 'text-warn it-hint' },
      `ยอดนี้ยังไม่รวม ${cost.unknown.length} ใบที่${NO_RATE}: ${cost.unknown.map(orderNumber).join(', ')}`));
  }
  if (links.length > cost.count) card.append(h('p', { class: 'muted it-hint' }, 'ใบที่ยกเลิกหรืออยู่ในถังขยะไม่นับในค่าใช้จ่าย'));
  return card;
}

/* ============================================================ actions */
const stepOptions = () => STEPS.map((step) => ({ value: String(step.no), label: stepLabel(step.no) }));
const TEXT_FIELDS = ['product', 'maker', 'ref_no', 'job_no', 'next_action', 'owner_name', 'tracking', 'note'];

/** A change of one job that fails when somebody else saved it in the meantime. */
async function updateJob(job, patch) {
  const rows = await request(sb.from(JOBS).update(patch).eq('id', job.id).eq('updated_at', job.updated_at).is('deleted_at', null).select('id'));
  if (!rows.length) throw new TrackingError(errorText({ code: '40001' }));
}

function jobForm(job, ctx, load) {
  const isNew = !job;
  if (!can('write')) return null;
  return openForm({
    title: isNew ? 'เพิ่มงานสั่งของต่างประเทศ' : 'แก้ไขงาน',
    wide: true,
    values: isNew ? { start: '1' } : job,
    fields: [
      { key: 'product', label: 'สินค้า', required: true, full: true, maxlength: 500 },
      { key: 'maker', label: 'ผู้ผลิต', maxlength: 300 },
      { key: 'ref_no', label: 'เลข Quo/Invoice', maxlength: 200 },
      { key: 'job_no', label: 'เลข Job', maxlength: 200 },
      ...(isNew ? [{
        key: 'start', label: 'ขั้นตอนปัจจุบัน', type: 'select', required: true,
        options: [...stepOptions(), { value: 'unconfirmed', label: UNCONFIRMED + ' (ยังไม่รู้ว่าอยู่ขั้นไหน)' }],
        help: 'ระบบลงวันที่วันนี้ให้ขั้นที่เลือก แก้วันที่ได้ภายหลัง',
      }] : []),
      { key: 'next_action', label: 'ถัดไปต้องทำ', full: true, maxlength: 1000 },
      { key: 'owner_name', label: 'ผู้รับผิดชอบ', maxlength: 200 },
      { key: 'next_date', label: 'วันนัดถัดไป', type: 'date' },
      { key: 'contract_due', label: 'กำหนดส่งตามสัญญา', type: 'date' },
      { key: 'tracking', label: 'Tracking/AWB', maxlength: 300 },
      { key: 'note', label: 'หมายเหตุ', type: 'textarea', rows: 5, help: 'คั่นแต่ละเรื่องด้วย | หรือขึ้นบรรทัดใหม่' },
    ],
    onSubmit: (values) => saving(async () => {
      const patch = { next_date: values.next_date || null, contract_due: values.contract_due || null };
      for (const key of TEXT_FIELDS) patch[key] = values[key] ?? '';
      if (!isNew) { await updateJob(job, patch); return; }
      const unconfirmed = values.start === 'unconfirmed';
      const [created] = await request(sb.from(JOBS)
        .insert({ ...patch, state: unconfirmed ? 'unconfirmed' : 'active', step: unconfirmed ? null : Number(values.start) }).select('id'));
      values.id = created?.id;
    }),
  }).then((saved) => {
    if (!saved) return;
    toast(isNew ? 'เพิ่มงานแล้ว' : 'บันทึกแล้ว');
    if (isNew && saved.id) ctx.navigate(`${ROUTE}/${saved.id}`); else load();
  });
}

function datesForm(job, load) {
  return openForm({
    title: 'แก้วันที่แต่ละขั้น',
    wide: true,
    values: job,
    fields: STEPS.map((step) => ({ key: stepDateKey(step.no), label: stepLabel(step.no), type: 'date' })),
    extra: (host) => host.append(h('p', { class: 'muted' }, 'ขั้นที่ข้ามไปเว้นว่างไว้ได้ ไม่ถือว่าผิด')),
    onSubmit: (values) => saving(() => updateJob(job, Object.fromEntries(STEPS.map((step) => [stepDateKey(step.no), values[stepDateKey(step.no)] || null])))),
  }).then((saved) => { if (saved) { toast('บันทึกวันที่แล้ว'); load(); } });
}

function stepMenu(job, load, badge) {
  const status = jobStatus(job);
  if (!can('write') || status.kind === 'cancelled') return badge;
  return statusMenu({ current: String(status.step || 'unconfirmed'), currentLabel: status.label, badge,
    choices: [...stepOptions().map(o => ({ key: o.value, label: o.label })), { key: 'unconfirmed', label: UNCONFIRMED }],
    onPick: key => moveForm(job, load, key) });
}

function moveForm(job, load, selected) {
  const status = jobStatus(job);
  const today = fmt.today();
  const target = selected ?? String(status.step ? Math.min(status.step + 1, LAST_STEP) : 1);
  const dateOf = (to) => (to && to !== 'unconfirmed' ? job[stepDateKey(to)] || today : null);
  return openForm({
    title: status.kind === 'unconfirmed' ? 'ยืนยันขั้นตอนของงาน' : 'เลื่อนขั้น',
    submitText: 'บันทึกขั้นตอน',
    values: { to: target, date: dateOf(target) },
    fields: [
      { key: 'to', label: 'ย้ายไปขั้น', type: 'select', required: true, full: true,
        options: [...stepOptions(), { value: 'unconfirmed', label: UNCONFIRMED + ' (ยังไม่รู้ว่าอยู่ขั้นไหน)' }],
        help: 'เลือกขั้นก่อนหน้าได้ถ้าต้องถอยกลับ วันที่ของขั้นอื่นไม่ถูกลบ' },
      { key: 'date', label: 'วันที่เข้าขั้นนี้', type: 'date', full: true, help: 'แก้ได้ ถ้าเว้นว่างจะใช้วันที่เดิมของขั้นนั้น หรือวันนี้ถ้ายังไม่มี' },
    ],
    extra: (host, api) => {
      const sync = () => { const input = api.field('date'); if (input) input.disabled = api.getValues().to === 'unconfirmed'; };
      api.onChange((key, values) => { if (key === 'to') { api.setValue('date', dateOf(values.to)); sync(); } });
      sync();
    },
    onSubmit: (values) => saving(() => request(sb.rpc('erp_import_job_move', {
      p_id: job.id, p_to: values.to, p_date: values.to === 'unconfirmed' ? null : values.date || null, p_reason: '',
      p_expected_updated_at: job.updated_at,
    }))),
  }).then(async saved => {
    if (saved) { toast('บันทึกขั้นตอนแล้ว'); await load(); flashStatus(job.id); }
  });
}

function cancelForm(job, load) {
  return openForm({
    title: 'ยกเลิกงานนี้',
    submitText: 'ยกเลิกงาน',
    cancelText: 'ไม่ยกเลิก',
    fields: [{ key: 'reason', label: 'เหตุผลที่ยกเลิก', type: 'textarea', required: true, rows: 3, maxlength: 1000,
      help: 'งานที่ยกเลิกยังอยู่ในรายการ (ชิป "ยกเลิก") และกู้คืนได้' }],
    onSubmit: (values) => saving(() => request(sb.rpc('erp_import_job_move', {
      p_id: job.id, p_to: 'cancelled', p_date: null, p_reason: values.reason, p_expected_updated_at: job.updated_at,
    }))),
  }).then((saved) => { if (saved) { toast('ยกเลิกงานแล้ว'); load(); } });
}

async function restoreJob(job, load) {
  const status = jobStatus(job);
  const where = status.step ? `ขั้น ${stepLabel(status.step)}` : `สถานะ "${UNCONFIRMED}"`;
  if (!(await confirmBox(`กู้คืนงานนี้กลับไปที่${where}?`, { okText: 'กู้คืนงาน', title: 'กู้คืนงาน' }))) return;
  await request(sb.rpc('erp_import_job_move', { p_id: job.id, p_to: 'restore', p_date: null, p_reason: '', p_expected_updated_at: job.updated_at }));
  toast('กู้คืนงานแล้ว');
  await load();
}

async function trashJob(job, back) {
  const linked = (job.links || []).length;
  const message = `ลบงาน "${job.product}" ออกจากรายการ?` + (linked ? `\nใบสั่งซื้อ ${linked} ใบที่ผูกไว้จะถูกปลดออกจากงานนี้ (ตัวใบสั่งซื้อไม่ถูกลบ)` : '');
  if (!(await confirmBox(message, { okText: 'ลบงาน', danger: true }))) return;
  await updateJob(job, { deleted_at: new Date().toISOString() });
  // a purchase order belongs to one job only: free the orders of a deleted job so another job can take them
  if (linked) {
    const { error } = await sb.from(LINKS).delete().eq('job_id', job.id);
    if (error) toast('ลบงานแล้ว แต่ปลดใบสั่งซื้อไม่สำเร็จ: ' + errorText(error), 'err');
  }
  toast('ลบงานแล้ว');
  back();
}

async function detachOrder(job, link, load) {
  const name = link.po ? orderNumber(link.po) : 'ใบนี้';
  if (!(await confirmBox(`เอาใบสั่งซื้อ ${name} ออกจากงานนี้?\nตัวใบสั่งซื้อไม่ถูกลบ`, { okText: 'เอาออก', title: 'เอาใบสั่งซื้อออก' }))) return;
  await request(sb.from(LINKS).delete().eq('id', link.id).select('id'));
  toast('เอาใบสั่งซื้อออกแล้ว');
  await load();
}

async function readOrders() {
  const rows = [];
  for (let start = 0; ; start += 500) {
    const page = await request(sb.from('erp_purchase_orders').select(ORDER_FIELDS).is('deleted_at', null).neq('status', 'cancelled')
      .order('doc_date', { ascending: false }).order('id').range(start, start + 499));
    rows.push(...page);
    if (page.length < 500) break;
  }
  // overseas orders first: they are the ones a tracked job normally belongs to
  return rows.sort((a, b) => (a.purchase_type === 'import' ? 0 : 1) - (b.purchase_type === 'import' ? 0 : 1));
}

function orderPicker(job, jobs, load) {
  const modal = openModal({ title: 'ผูกใบสั่งซื้อกับงานนี้', size: 'wide' });
  const owner = new Map();
  for (const other of jobs) for (const link of other.links || []) owner.set(link.po_id, other);
  const search = h('input', { class: 'input', type: 'search', placeholder: 'ค้นหา เลขที่ใบสั่งซื้อ หรือชื่อผู้ขาย', 'aria-label': 'ค้นหาใบสั่งซื้อ' });
  const info = h('p', { class: 'muted it-hint' });
  const list = h('div', { class: 'it-pick' });
  modal.body.append(search, info, list);
  modal.foot.append(h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'ปิด'));
  loadingBox(list, 'กำลังโหลดใบสั่งซื้อ…');
  let orders = [], busy = false;

  async function attach(po) {
    if (busy) return;
    busy = true;
    try {
      await request(sb.from(LINKS).insert({ job_id: job.id, po_id: po.id }).select('id'));
      modal.close();
      toast(`ผูกใบสั่งซื้อ ${orderNumber(po)} แล้ว`);
      await load();
    } catch (error) {
      toast(errorText(error), 'err');
    } finally { busy = false; }
  }

  function draw() {
    const term = search.value.trim().toLowerCase();
    const found = orders.filter((po) => !term || [po.doc_no, po.issuer?.code, vendorName(po)].some((v) => String(v ?? '').toLowerCase().includes(term)));
    info.textContent = !orders.length ? '' : found.length > PICKER_LIMIT
      ? `แสดง ${PICKER_LIMIT} ใบแรกจาก ${found.length} ใบ (ใบสั่งซื้อต่างประเทศขึ้นก่อน) พิมพ์ค้นหาเพื่อให้แคบลง`
      : `พบ ${found.length} ใบ (ใบสั่งซื้อต่างประเทศขึ้นก่อน)`;
    if (!found.length) {
      list.replaceChildren(h('p', { class: 'dim' }, orders.length ? 'ไม่พบใบสั่งซื้อที่ตรงกับคำค้น' : 'ยังไม่มีใบสั่งซื้อให้ผูก'));
      return;
    }
    list.replaceChildren(...found.slice(0, PICKER_LIMIT).map((po) => {
      const taken = owner.get(po.id);
      const baht = poBaht(po);
      return h('button', { class: 'it-pick-row', type: 'button', disabled: !!taken, onclick: () => attach(po) },
        h('span', { class: 'it-pick-no' }, orderNumber(po), ' ', typeBadge(po.purchase_type)),
        h('span', { class: 'it-pick-who' }, [fmt.date(po.doc_date), vendorName(po)].filter(Boolean).join(' · ')),
        h('span', { class: 'it-pick-sum' }, `${fmt.money(po.total)} ${po.currency || 'THB'}`,
          (po.currency || 'THB').toUpperCase() === 'THB' ? null : h('small', { class: baht === null ? 'text-warn' : 'muted' }, baht === null ? NO_RATE : `≈ ${fmt.money(baht)} บาท`)),
        taken ? h('span', { class: 'it-pick-taken' }, taken.id === job.id ? 'ผูกกับงานนี้แล้ว' : `ผูกกับงานอื่นแล้ว: ${taken.product}`) : null);
    }));
  }

  search.addEventListener('input', draw);
  readOrders().then((rows) => { orders = rows; draw(); search.focus(); })
    .catch((error) => { list.replaceChildren(h('p', { class: 'text-err', role: 'alert' }, errorText(error))); });
}

/* ============================================================ mount */
/** orderStatus: the status labels of purchase orders ({ draft: ['ฉบับร่าง', 'gray'], … }), owned by the purchase page. */
export async function mountImportTracking(el, ctx, { orderStatus = {} } = {}) {
  const sheet = ensureStyles();
  const root = h('div', { class: 'imp-track' });
  el.append(root);
  if (!sheet.sheet) {
    root.style.visibility = 'hidden';
    const reveal = () => { root.style.visibility = ''; };
    sheet.addEventListener('load', reveal, { once: true });
    sheet.addEventListener('error', reveal, { once: true });
    setTimeout(reveal, 2000);
  }
  const id = ctx?.params?.[0] || '';

  async function load() {
    if (!root.isConnected) return;
    root.replaceChildren();
    loadingBox(root, 'กำลังโหลดข้อมูล…').setAttribute('role', 'status');
    try {
      const jobs = await readJobs();
      if (!root.isConnected) return;
      root.replaceChildren();
      if (!id) { drawList(root, jobs, ctx, load); return; }
      const job = jobs.find((row) => row.id === id);
      if (job) { drawDetail(root, job, jobs, ctx, load, orderStatus); return; }
      pageHeader(root, { title: TITLE, actions: [{ label: '‹ กลับไปรายการ', onClick: () => ctx.navigate(ROUTE) }] });
      emptyBox(root, { icon: 'search', title: 'ไม่พบงานนี้', text: 'งานอาจถูกลบไปแล้ว' });
    } catch (error) {
      if (!root.isConnected) return;
      const message = errorText(error);
      root.replaceChildren();
      pageHeader(root, { title: TITLE });
      root.append(h('div', { class: 'card' }, h('p', { role: 'alert' }, message),
        h('button', { class: 'btn', type: 'button', onclick: load }, 'โหลดอีกครั้ง')));
    }
  }
  await load();
}
