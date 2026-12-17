import { pageControls } from '../pagination.js';
import { peekTotals } from '../card-peek.js';
import { statusMenu, flashStatus } from '../status-menu.js';
import { overviewChip } from '../overview-period.js';
import { documentYear, yearParams, documentSummary } from '../document-year.js';
import { documentListsChanged, selectPurchaseOrderList, WAITING_PO_STATUSES as waiting } from '../document-lists.js';
import { supplierType, typeNames, typeBadge, typeSelector } from '../purchase-type.js';
import { routeAllowed } from '../nav.js';
import { poBaht, months } from '../report-values.js';
import { ageLabels, matchesPurchaseScope, purchaseHref, purchaseScope } from '../purchase-scope.js';
import { heading, manageLink, loadFailed, savingNote, amountColumn } from './module-layout.js';
import { companyForPreview } from '../quotation-company-images.js';
import { companyChip, companyDot, companySelect, colourCompanyElement, colourCompanyRow } from '../company-colour.js';
import {
  icon,
  sb,
  user,
  h,
  can,
  fmt,
  round2,
  dbError,
  loadingBox,
  saveDocument,
  confirmBox,
  toast,
  lookup,
  setLeaveGuard,
  company as companyInfo,
} from '../core.js';
import { renderPurchaseOrderPreview } from '../quotation-print.js';
import { poStations } from '../project-stations.js';
import { miniStrip } from './project-stations-view.js';
import { jobKey, jobPicker, loadJobProjects, projectLabel } from '../job-link.js';
import { canEditPo, keepsStatus, saveStatus, editNotice, editEntries, editLine, companyMoved, typedNumber, companyNoticeLines, COMPANY_LOCKED_BY_EXPENSES } from '../po-edit.js';
import { attachmentEditor, quoteLink } from '../po-quote-attachment.js';
import { quoteDraft, matchesQuoteFilter } from '../po-quote-file.js';
import { poQuoteAssist } from '../po-quote-ui.js';

const style = new URL('./quotation-purchase.css', import.meta.url).href;
if (![...document.querySelectorAll('link[rel=stylesheet]')].some((link) => link.href === style))
  document.head.append(h('link', { rel: 'stylesheet', href: style }));
const PO = 'erp_purchase_orders',
  VENDORS = 'erp_suppliers',
  BASE = 'quotation-purchase';
const pages = {
  'history-overview': 'ภาพรวมประวัติการจัดซื้อ',
  create: 'สร้างใบสั่งซื้อ',
  list: 'ใบสั่งซื้อทั้งหมด',
  domestic: 'ใบสั่งซื้อในประเทศ',
  import: 'ใบสั่งซื้อต่างประเทศ',
  receive: 'รอรับของ',
  vendors: 'ผู้ขาย',
  settings: 'ตั้งค่าใบสั่งซื้อ',
  trash: 'ถังขยะ',
  history: 'ประวัติการสั่งซื้อ',
};
const statusText = {
  draft: 'ฉบับร่าง',
  issued: 'ออกแล้ว · รอส่งผู้ขาย',
  sent: 'ส่งผู้ขายแล้ว · รอของ',
  ordered: 'สั่งซื้อแล้ว · รอของ',
  partial: 'รับของบางส่วน',
  received: 'รับของครบแล้ว',
  cancelled: 'ยกเลิก',
};
const vendorKeys = {
  vendorCountry: 'country',
  vendorName: 'name',
  vendorAddress: 'address',
  vendorTax: 'tax_id',
  vendorPhone: 'phone',
  vendorContact: 'contact_name',
};
const vendorLabels = {
  name: 'ชื่อผู้ขาย',
  address: 'ที่อยู่',
  tax_id: 'เลขประจำตัวผู้เสียภาษี',
  contact_name: 'ผู้ติดต่อ',
  phone: 'โทรศัพท์',
  email: 'อีเมล',
  country: 'ประเทศ',
};
const group = (...kids) => h('div', { class: 'qpo-group' }, ...kids);
const col = (...kids) => h('div', { class: 'qpo-stack' }, ...kids);
const field = (label, control, wide = false) =>
  h('label', { class: 'field qpo-field' + (wide ? ' wide' : '') }, h('span', null, label), control);
const hint = (s) => h('small', { class: 'qpo-hint' }, s);
const route = (page, id) => BASE + '/' + page + (id ? '/' + encodeURIComponent(id) : '');
const go = (page, label, id, primary = false) =>
  h('a', { class: 'btn qpo-btn' + (primary ? ' primary' : ''), href: '#/' + route(page, id) }, label);
const input = (name, type = 'text', value = '', props = {}) =>
  h('input', { class: 'input', name, type, value: value ?? '', ...props });
function select(name, options, value = '', accessibleLabel) {
  const el = h(
    'select',
    { class: 'input', name, 'aria-label': accessibleLabel },
    options.map(([key, label]) => h('option', { value: key }, label)),
  );
  el.value = value;
  return el;
}
function panel(title, tools, ...body) {
  return h(
    'section',
    { class: 'card pad-0 qpo-panel' },
    h('header', { class: 'card-head qpo-head' }, h('h3', null, title), tools),
    ...body,
  );
}
const pad = (...kids) => h('div', { class: 'card-body qpo-pad' }, ...kids);
const message = (e) =>
  e?.message?.includes('erp_shipment_import_po_fk') ? 'ใบสั่งซื้อนี้มีรายการขนส่ง จึงเปลี่ยนประเภทการซื้อไม่ได้' : e?.code === '23505'
    ? 'เลขที่หรือรหัสนี้ถูกใช้แล้ว กรุณาตรวจบริษัทและถังขยะ'
    : e?.code || e?.details != null
      ? dbError(e)
      : e?.message || 'ดำเนินการไม่สำเร็จ';
async function run(q) {
  const { data, error } = await q;
  if (error) throw error;
  return data;
}
function one(rows) {
  if (!rows?.length) throw Error('ข้อมูลเปลี่ยนไปแล้วหรือไม่มีสิทธิ์ กรุณาเปิดข้อมูลล่าสุด');
  return rows[0];
}
async function all(make) {
  const out = [];
  for (let start = 0; ; start += 400) {
    const data = await run(make().range(start, start + 399));
    out.push(...data);
    if (data.length < 400) return out;
  }
}
function button(label, action, style = '') {
  const el = h('button', { type: 'button', class: 'btn qpo-btn ' + style }, label);
  el.addEventListener('click', async (e) => {
    if (el.disabled) return;
    el.disabled = true;
    try {
      await action(e);
    } catch (error) {
      toast(message(error), 'error');
    } finally {
      el.disabled = false;
    }
  });
  return el;
}
const money = (v, c = 'THB') => (v == null ? '—' : fmt.money(v) + (c === 'THB' ? '' : ' ' + c));
const date = (v) => (v ? fmt.date(v) : '—');
const status = (o) =>
  h('span', { class: 'badge ' + ({ draft: 'gray', issued: 'blue', sent: 'amber', ordered: 'blue', partial: 'amber', received: 'green' }[o.status] || 'gray'), dataset: { status: o.status, statusRow: o.id } }, statusText[o.status] || o.status);
const issuer = (ctx, id) => ctx.companies.find((c) => c.id === id);
// the status badge, and under it the station dots of the order (read-only, erp/project-stations.js)
const statusCell = (ctx, o) =>
  col(status(o), miniStrip(poStations({ order: o, shipments: ctx.shipments?.get(o.id) || [], today: today() })));
// Shipments per order, for the station dots of import orders. The lists still open when these cannot be read.
async function shipmentsByOrder() {
  const map = new Map();
  try {
    for (const s of await all(() => sb.from('erp_shipments').select('id,po_id,ref_no,status,etd,eta,arrived_date').order('id')))
      (map.get(s.po_id) || map.set(s.po_id, []).get(s.po_id)).push(s);
  } catch (error) {
    console.warn('po stations: shipments', error);
  }
  return map;
}
const vendorName = (o) => o.form_data?.vendorName || o.supplier?.name || '—';
const job = (o) => (o.items || []).find((i) => i.description?.trim())?.description.split(/\r?\n/)[0] || '';
// the job (project) a PO belongs to: its job number, or the project code while it has none; opens the project
const jobTag = (p) => !p ? null : routeAllowed(user(), 'projects/list')
  ? h('a', { class: 'job-tag', href: '#/projects/list/' + p.id, title: 'เปิดโครงการ ' + projectLabel(p) }, p.job_no ? 'งาน ' + p.job_no : p.code)
  : h('span', { class: 'job-tag', title: projectLabel(p) }, p.job_no ? 'งาน ' + p.job_no : p.code);
const vendorCell = (o, jobs) => col(h('b', null, vendorName(o)), hint(job(o)), jobTag(jobs?.get(o.project_id)));
const yy = () =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', year: 'numeric' }).format(new Date());
const year = () => String((Number(yy()) + 543) % 100).padStart(2, '0');
const today = () =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const forecast = (ctx, c) =>
  c.po_prefix +
  year() +
  c.po_separator +
  String((ctx.counters.find((n) => n.company_id === c.id)?.last_no ?? 0) + 1).padStart(3, '0');
const loadCounters = () =>
  run(sb.from('erp_company_counters').select('company_id,last_no').eq('kind', 'po').eq('yy', year()));
const currentVendors = () =>
  all(() => sb.from(VENDORS).select('*').is('deleted_at', null).order('name').order('id'));
const listCols =
  'id,purchase_type,company_id,project_id,doc_no,quote_file_url,quote_file_name,status,doc_date,expected_date,updated_at,deleted_at,total,currency,exchange_rate,supplier_id,form_data,history,supplier:erp_suppliers(name),items:erp_po_items(description,line_no)';
async function orders(ctx) {
  const list = await all(() => {
    let q = selectPurchaseOrderList(ctx.routePage, listCols);
    if (ctx.year) q = ctx.year.apply(q);
    return q.order('updated_at', { ascending: false }).order('id');
  });
  list.forEach((o) => o.items.sort((a, b) => a.line_no - b.line_no));
  return list;
}
async function detail(id) {
  const o = await run(
    sb
      .from(PO)
      .select('*,supplier:erp_suppliers(*),items:erp_po_items(*)')
      .eq('id', id)
      .is('deleted_at', null)
      .single(),
  );
  o.items.sort((a, b) => a.line_no - b.line_no);
  return o;
}
function formInfo(o) {
  const info = {};
  for (const [key, col] of Object.entries(vendorKeys)) info[key] = o.supplier?.[col] || '';
  return { ...info, ...o.form_data };
}
function table(headers, rows, render, empty, companyOf) {
  const host = h('div', { class: 'qpo-tablewrap' });
  let page = 0;
  const pages = Math.ceil(rows.length / 40);
  function draw() {
    const start = page * 40;
    host.replaceChildren(
      rows.length
        ? h(
            'table',
            { class: 'dt qpo-table' },
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                headers.map((x) => h('th', { class: amountColumn(x) }, x)),
              ),
            ),
            h(
              'tbody',
              null,
              rows.slice(start, start + 40).map((row) =>
                colourCompanyRow(h(
                  'tr',
                  null,
                  render(row).map((cell, i) => h('td', { 'data-label': headers[i], class: amountColumn(headers[i]) }, cell)),
                ), companyOf ? [companyOf(row)] : []),
              ),
            ),
          )
        : pad(hint(empty)),
    );
    if (pages > 1)
      host.append(h('nav', { class: 'qpo-group erp-pager', 'aria-label': 'เปลี่ยนหน้ารายการใบสั่งซื้อ' },
        pageControls(page, pages, hint(`หน้า ${page + 1} จาก ${pages} · ${start + 1}–${Math.min(start + 40, rows.length)} / ${rows.length}`),
          (text, target, disabled) => {
            const control = button(text, (event) => {
              const hadFocus = document.activeElement === control;
              const controls = [...host.querySelectorAll('nav button')];
              const index = controls.indexOf(control);
              page = target;
              draw();
              if (hadFocus) {
                const updated = host.querySelectorAll('nav button');
                const enabled = [...updated].filter(b => !b.disabled);
                const nextFocus = updated[index].disabled ? (page === 0 ? enabled[0] : enabled.at(-1)) : updated[index];
                nextFocus.focus({ preventScroll: event.detail !== 0 });
              }
            });
            control.disabled = disabled;
            return control;
          })));
  }
  draw();
  return host;
}
async function preview(ctx, company, document, items, provisional, onIssue) {
  const dialog = h('dialog', { class: 'qpo-dialog', 'aria-label': 'ตัวอย่างใบสั่งซื้อ' }),
    body = pad(),
    err = h('p', { class: 'qpo-error', role: 'alert' }),
    close = () => { if (dialog.getAttribute('aria-busy') !== 'true') dialog.close(); };
  const confirm = onIssue
    ? button(
        keepsStatus(document.status) ? 'บันทึกการแก้ไข' : 'ออกใบสั่งซื้อ',
        async () => {
          dialog.setAttribute('aria-busy', 'true');
          savingNote(err, true);
          try {
            await onIssue();
            if (dialog.open) dialog.close();
          } catch (e) {
            err.textContent = message(e);
          } finally {
            savingNote(err, false);
            dialog.removeAttribute('aria-busy');
          }
        },
        'primary',
      )
    : null;
  dialog.append(
    h('header', { class: 'card-head qpo-head' }, h('h2', null, 'ตัวอย่างใบสั่งซื้อ'), quoteLink(document), button('ปิด', close)),
    pad(companyChip(company)),
    body,
    err,
    pad(group(button(onIssue ? 'กลับไปแก้ไข' : 'ปิดตัวอย่าง', close), confirm)),
  );
  if (confirm) confirm.disabled = true;
  dialog.addEventListener('cancel', (event) => { if (dialog.getAttribute('aria-busy') === 'true') event.preventDefault(); });
  ctx.root.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
  try {
    const printCompany = await ctx.printCompany(company);
    await renderPurchaseOrderPreview(body, { company: printCompany, document, items, provisional });
    if (confirm) confirm.disabled = false;
  } catch (e) {
    if (confirm) confirm.disabled = true;
    err.textContent = message(e);
  }
}
async function savedPreview(ctx, id) {
  const o = await detail(id);
  await preview(ctx, issuer(ctx, o.company_id), { ...o, form_data: formInfo(o) }, o.items, false);
}
async function transition(ctx, o, to) {
  if (to === 'cancelled' && !(await confirmBox('ยกเลิกใบสั่งซื้อ ' + o.doc_no + ' ใช่หรือไม่?', { okText: 'ยกเลิกใบสั่งซื้อ', cancelText: 'ไม่ยกเลิก', danger: true }))) return;
  one(
    await run(
      sb
        .from(PO)
        .update({ status: to })
        .eq('id', o.id)
        .eq('updated_at', o.updated_at)
        .eq('status', o.status)
        .is('deleted_at', null)
        .select('id'),
    ),
  );
  toast(o.doc_no + ' · ' + statusText[to]);
  documentListsChanged('purchase');
  await ctx.refresh();
  flashStatus(o.id);
}
async function trash(ctx, o, remove) {
  if (remove) {
    let message = `ย้าย ${o.doc_no} ไปถังขยะ? กู้คืนได้ภายหลัง`;
    // The note about the profit report is information only: when it cannot be read, moving to the trash still works.
    if (o.status === 'received') try {
      const order = await run(sb.from(PO)
        .select('project_id,subtotal,shipping,exchange_rate,project:erp_projects(code,name)')
        .eq('id', o.id).single());
      if (order.project_id) {
        const [projectTotal, shipments] = await Promise.all([
          run(sb.from('erp_project_summary').select('po_cost').eq('project_id', order.project_id).single()),
          all(() => sb.from('erp_shipments').select('id,freight_cost,duty_cost,other_cost')
            .eq('po_id', o.id).neq('status', 'cancelled').order('id')),
        ]);
        const fees = shipments.reduce((sum, s) => sum + Math.round(100 * s.freight_cost)
          + Math.round(100 * s.duty_cost) + Math.round(100 * s.other_cost), 0) / 100;
        const costKnown = [order.subtotal, order.shipping, order.exchange_rate].every(v => v != null);
        const cost = (Number(order.subtotal) + Number(order.shipping)) * Number(order.exchange_rate);
        // The profit report rounds the project's aggregate PO cost, not each PO separately.
        const remaining = Number((Number(projectTotal.po_cost) - cost).toFixed(8));
        const difference = costKnown ? round2(projectTotal.po_cost) - round2(remaining) : 0;
        const project = [order.project?.code, order.project?.name].filter(Boolean).join(' · ') || order.project_id;
        message += `\n\nโครงการ ${project}\nต้นทุนในรายงานกำไรจะลดลง ${fmt.money(round2(difference + fees))} บาท จนกว่าจะกู้คืน`;
        if (!costKnown) message += '\nยอดนี้รวมเฉพาะค่าขนส่งนำเข้า เนื่องจากข้อมูลต้นทุนใบสั่งซื้อไม่ครบ';
      } else {
        message += '\nใบนี้ไม่ได้ผูกโครงการ ต้นทุนในรายงานกำไรโครงการจะไม่เปลี่ยน';
      }
    } catch (error) {
      console.warn('po trash note', error);
      message = `ย้าย ${o.doc_no} ไปถังขยะ? กู้คืนได้ภายหลัง` + '\n\nใบนี้รับของครบแล้ว ถ้าผูกโครงการ ต้นทุนในรายงานกำไรจะลดลงจนกว่าจะกู้คืน (ขณะนี้คำนวณยอดที่ลดไม่ได้)';
    }
    if (!(await confirmBox(message, { okText: 'ย้ายไปถังขยะ', danger: true }))) return;
  }
  await run(
    sb.rpc('erp_set_document_trash', {
      p_kind: 'po',
      p_id: o.id,
      p_deleted: remove,
      p_expected_updated_at: o.updated_at,
    }),
  );
  toast(remove ? 'ย้ายไปถังขยะแล้ว' : 'กู้คืนใบสั่งซื้อแล้ว');
  documentListsChanged('purchase');
  if (ctx.page === 'create') {
    setLeaveGuard(null); // the document on this form is in the trash now: nothing left to ask about
    ctx.navigate(route(o.purchase_type));
  }
  else await ctx.refresh();
}
async function persistQuote(id, file) {
  const { error } = await sb.rpc('erp_po_set_quote_file', { p_id:id, p_url:file?.url ?? null, p_name:file?.name ?? null });
  if (error) throw Error(dbError(error));
}

function editAttachment(ctx, order) {
  const draft = quoteDraft(order);
  const editor = attachmentEditor(draft, () => {});
  const dialog = h('dialog', { class:'qpo-dialog', 'aria-label':'ใบเสนอราคาของผู้ขาย' });
  const status = h('p', { role:'status', class:'qpo-error' });
  const close = () => dialog.close();
  const save = button('บันทึกไฟล์แนบ', async () => {
    dialog.inert = true;
    try {
      await editor.wait();
      if (draft.failed) { status.textContent = 'แนบไฟล์ไม่สำเร็จ กรุณาลองอีกครั้ง'; return; }
      if (draft.changed) {
        await persistQuote(order.id, draft.file);
        documentListsChanged('purchase');
      }
      close();
      await ctx.refresh();
    } catch (error) { status.textContent = message(error); }
    finally { dialog.inert = false; }
  }, 'primary');
  dialog.append(pad(h('h3', null, 'ใบเสนอราคาของผู้ขาย · ' + order.doc_no), editor.box, status,
    group(button('ปิด', close), save)));
  dialog.oncancel = event => { if (dialog.inert) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  ctx.root.append(dialog);
  dialog.showModal();
}

function actions(ctx, o) {
  const write = can('write');
  const next = {
    draft: ['issued', 'ออกใบสั่งซื้อ'],
    issued: ['sent', 'ส่งผู้ขายแล้ว'],
    sent: ['received', 'รับของแล้ว'],
    ordered: ['received', 'รับของแล้ว'],
    partial: ['received', 'รับของแล้ว'],
    received: ['sent', 'ยังไม่ครบ'],
  }[o.status];
  // Preserve the native ERP's partial receipt when reopening a completed native order.
  if (o.status === 'received') {
    const last = [...(o.history || [])].reverse().find((x) => x.to === 'received' && x.from !== 'received');
    if (last && ['ordered', 'partial'].includes(last.from)) next[0] = last.from;
  }
  return group(
    canEditPo(o, write) ? go(o.purchase_type==='import'?'import-create':'create', 'แก้ไข', o.id, true) : null,
    canEditPo(o, write) && next ? statusMenu({
      current: o.status, currentLabel: statusText[o.status],
      choices: [{ key: next[0], label: statusText[next[0]], hint: next[1] },
        ...(o.status === 'received' ? [] : [{ key: 'cancelled', label: statusText.cancelled }])],
      onPick: key => transition(ctx, o, key),
    }) : null,
    can('delete') ? button('ลบ', () => trash(ctx, o, true), 'danger') : null,
    button('พิมพ์', () => savedPreview(ctx, o.id)),
    write ? button('จัดการไฟล์แนบ', () => editAttachment(ctx, o)) : null,
    h('a', { class: 'qpo-inline', href: '#/purchase/orders/' + o.id }, o.purchase_type==='import'?'ขนส่ง / ต้นทุนนำเข้า':'รายละเอียดต้นทุน'),
  );
}
function listPage(ctx, rows, receive) {
  const filters = [
    ['all', 'ทั้งหมด'],
    ['draft', 'ฉบับร่าง'],
    ['open', 'ยังไม่ปิด'],
    ['sent', 'รอของ'],
    ['received', 'รับของแล้ว'],
    ['cancelled', 'ยกเลิก'],
  ];
  const search = input('search', 'search', '', { placeholder: 'ค้นหาเลขที่ ผู้ขาย งาน เลขจ๊อบ', 'aria-label': 'ค้นหาใบสั่งซื้อ' }),
    co = companySelect(ctx.companies, { label: 'กรองบริษัท', onChange: () => {
      if (ctx.params[0] === 'scope') location.hash = purchaseHref(ctx.routePage, ctx.year.value, {...scope, company:co.value});
      else draw();
    } }).select,
    attachmentFilter = select('ใบเสนอราคา', [['','ทั้งหมด'],['attached','มีใบเสนอราคาแนบ'],['missing','ยังไม่แนบ']]),
    types = typeSelector(),
    results = h('div'),
    count = h('small', {class: 'qpo-hint', role: 'status'});
  const scope = purchaseScope(ctx.params), scopeDay = today();
  if (ctx.params.includes('attached')) attachmentFilter.value = 'attached';
  if (scope.company) co.value = scope.company;
  const { company, ...detailScope } = scope;
  const supplier = scope.supplier && rows.find(o => (o.supplier_id || vendorName(o)) === scope.supplier);
  const drillLabel = [
    scope.status && statusText[scope.status], scope.waiting && 'รอรับของ', scope.currency,
    scope.supplier && (supplier ? vendorName(supplier) : scope.supplier),
    scope.month && (months[Number(scope.month)-1] || 'ไม่ระบุวันที่'), scope.age && ageLabels[scope.age],
    {known:'เฉพาะใบที่คำนวณเป็นบาทได้',rate:'ไม่มีอัตราแลกเปลี่ยนที่ใช้ได้',amount:'ยังไม่ระบุยอด'}[scope.basis],
  ].filter(Boolean).join(' · ');
  let filter = 'all';
  const tabs = group(
    ...filters.map(([k, l]) =>
      button(l, () => {
        filter = k;
        draw();
      }),
    ),
  );
  function draw() {
    const term = search.value.trim().toLowerCase();
    let visible = rows.filter((o) => {
      if (!matchesPurchaseScope(o, detailScope, scopeDay)) return false;
      if (!matchesQuoteFilter(o, attachmentFilter.value)) return false;
      if (receive && !waiting.includes(o.status)) return false;
      if (types.value && o.purchase_type !== types.value) return false;
      if (co.value && Number(co.value) !== o.company_id) return false;
      if (filter === 'open' && !['draft', ...waiting].includes(o.status)) return false;
      if (filter === 'sent' && !['sent', 'ordered', 'partial'].includes(o.status)) return false;
      if (!['all', 'open', 'sent'].includes(filter) && filter !== o.status) return false;
      return [
        o.doc_no,
        issuer(ctx, o.company_id)?.code,
        vendorName(o),
        o.form_data?.ref,
        projectLabel(ctx.jobs?.get(o.project_id)),
        ...o.items.map((i) => i.description),
      ]
        .join(' ')
        .toLowerCase()
        .includes(term)
        // a job number is found with or without its spaces
        || (Boolean(jobKey(term)) && jobKey(ctx.jobs?.get(o.project_id)?.job_no).includes(jobKey(term)));
    });
    if (receive) visible.sort((a, b) => (a.expected_date || '9999').localeCompare(b.expected_date || '9999'));
    count.textContent = documentSummary(visible, ctx.year.total, poBaht);
    [...tabs.children].forEach((b, i) => b.setAttribute('aria-pressed', String(filters[i][0] === filter)));
    results.replaceChildren(
      table(
        ['เลขที่ใบสั่งซื้อ', 'บริษัท', 'ผู้ขาย / งาน', 'อ้างอิง', 'วันที่', 'กำหนดส่ง', 'ยอดรวม', 'สถานะ', 'จัดการ'],
        visible,
        (o) => [
          col(h('b', null, o.doc_no), typeBadge(o.purchase_type), quoteLink(o)),
          companyChip(issuer(ctx, o.company_id)),
          vendorCell(o, ctx.jobs),
          o.form_data?.ref || '—',
          date(o.doc_date),
          date(o.expected_date),
          money(o.total, o.currency),
          statusCell(ctx, o),
          actions(ctx, o),
        ],
        receive && !rows.some(o => waiting.includes(o.status)) ? 'ไม่มีใบสั่งซื้อที่รอของ' : 'ไม่พบใบสั่งซื้อที่ตรงกับตัวกรอง',
        o => issuer(ctx, o.company_id),
      ),
    );
  }
  attachmentFilter.onchange = draw;
  search.oninput = draw;
  types.onchange = draw;
  draw();
  return col(
    heading(pages[ctx.page], receive ? 'เลือกใบสั่งซื้อเพื่อบันทึกการรับสินค้า' : 'ค้นหาใบสั่งซื้อและตรวจสถานะของแต่ละบริษัท',
      can('write') ? go(ctx.fixedType==='import'?'import-create':'create', 'สร้างใบสั่งซื้อ', null, true) : null),
    receive && ctx.params[0] === 'waiting' ? overviewChip('ใบสั่งซื้อที่ยังรับของไม่ครบ ณ วันนี้', 'quotation-purchase/'+(ctx.fixedType || 'list')+'/year/all') : null,
    ctx.year?.control,
    drillLabel ? group(h('span', {class:'chip'}, drillLabel), h('a',{href:purchaseHref(ctx.routePage,ctx.year.value,{company:co.value})},'ล้างตัวกรองจากภาพรวม')) : null,
    receive || ctx.fixedType ? null : h('nav',{class:'qpo-group qpo-list-links','aria-label':'ประเภทใบสั่งซื้อ'},
      ['domestic','import','list'].map(page => h('a',{class:'btn qpo-btn',href:purchaseHref(page,ctx.year.value,{company:co.value}),
        'aria-current':page===ctx.page?'page':null},pages[page]))),
    h('section', { class: 'card pad-0 qpo-panel' }, pad(group(field('ค้นหา',search), field('บริษัท',co),
      ctx.fixedType ? null : field('ประเภทการซื้อ',types), receive ? null : field('ใบเสนอราคา',attachmentFilter), count), receive ? null : tabs), results));

}
async function vendorTrash(ctx, v, remove) {
  if (
    remove &&
    !(await confirmBox('ย้ายผู้ขาย ' + v.name + ' ไปถังขยะ? ใบสั่งซื้อเดิมยังอยู่ครบ', { okText: 'ย้ายไปถังขยะ', danger: true }))
  )
    return;
  one(
    await run(
      sb
        .from(VENDORS)
        .update({ deleted_at: remove ? new Date().toISOString() : null })
        .eq('id', v.id)
        .eq('updated_at', v.updated_at)
        .select('id'),
    ),
  );
  lookup.clear('suppliers');
  toast(remove ? 'ย้ายผู้ขายไปถังขยะแล้ว' : 'กู้คืนผู้ขายแล้ว');
  await ctx.refresh();
}
async function insertVendor(id, data) {
  const rows = await run(
    sb
      .from(VENDORS)
      .upsert({ id, ...data }, { onConflict: 'id', ignoreDuplicates: true })
      .select('*'),
  );
  const row = rows[0] || (await run(sb.from(VENDORS).select('*').eq('id', id).single()));
  if (row.deleted_at || Object.entries(data).some(([k, v]) => (row[k] ?? '') !== (v ?? '')))
    throw Error('ข้อมูลผู้ขายเปลี่ยนไปแล้ว กรุณาตรวจทะเบียนก่อนบันทึก');
  lookup.clear('suppliers');
  return row;
}
function vendorPage(ctx, vendors, docs) {
  const write = can('write'),
    form = h('form', { class: 'qpo-form' }),
    fields = {},
    heading = h('h2', null, 'เพิ่มผู้ขายใหม่'),
    feedback = h('p', { class: 'qpo-error', role: 'alert' });
  let edit = null,
    id = crypto.randomUUID();
  function populate(v) {
    edit = v;
    id = v?.id || crypto.randomUUID();
    for (const key of Object.keys(fields)) fields[key].value = v?.[key] || '';
    heading.textContent = v ? 'แก้ไขผู้ขาย' : 'เพิ่มผู้ขายใหม่';
    feedback.textContent = '';
    if (v) {
      fields.name.focus();
      form.scrollIntoView({ block: 'nearest' });
    }
  }
  for (const [k, l] of Object.entries(vendorLabels))
    fields[k] =
      k === 'address'
        ? h('textarea', { name: k, rows: 2 })
        : input(k, k === 'email' ? 'email' : 'text', '', { required: k === 'name' });
  form.append(
    h(
      'div',
      { class: 'qpo-grid' },
      Object.entries(vendorLabels).map(([k, l]) => field(l, fields[k], ['name', 'address'].includes(k))),
    ),
    group(
      h('button', { type: 'submit', class: 'btn qpo-btn primary' }, 'บันทึกผู้ขาย'),
      button('ล้างฟอร์ม', () => populate(null)),
    ),
    feedback,
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (form.inert) return;
    form.inert = true; savingNote(form, true);
    try {
      const data = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.value.trim()]));
      if (!data.name) throw Error('กรุณากรอกชื่อผู้ขาย');
      if (edit)
        one(
          await run(
            sb
              .from(VENDORS)
              .update(data)
              .eq('id', edit.id)
              .eq('updated_at', edit.updated_at)
              .is('deleted_at', null)
              .select('id'),
          ),
        );
      else await insertVendor(id, data);
      lookup.clear('suppliers');
      toast('บันทึกผู้ขายแล้ว');
      await ctx.refresh();
    } catch (e) {
      feedback.textContent = message(e);
    } finally {
      form.inert = false; savingNote(form, false);
    }
  };
  const search = input('vendorSearch', 'search', '', { placeholder: 'ค้นหาผู้ขาย', 'aria-label': 'ค้นหาผู้ขาย' }),
    origin = typeSelector('ประเทศผู้ขาย',true), list = h('div');
  const counts = new Map();
  for (const d of docs) counts.set(d.supplier_id, (counts.get(d.supplier_id) || 0) + 1);
  function draw() {
    const term = search.value.trim().toLowerCase();
    list.replaceChildren(
      table(
        ['ผู้ขาย', 'ที่อยู่', 'เลขภาษี', 'ผู้ติดต่อ', 'จำนวนใบสั่งซื้อ', 'จัดการ'],
        vendors.filter((v) => (!origin.value || supplierType(v.country)===origin.value) &&
          Object.keys(vendorLabels).some((k) =>
            String(v[k] || '')
              .toLowerCase()
              .includes(term),
          ),
        ),
        (v) => [
          col(h('b', null, v.name), typeBadge(supplierType(v.country),true),hint(v.email)),
          v.address || '—',
          v.tax_id || '—',
          col(v.contact_name || '—', hint(v.phone)),
          counts.get(v.id) || 0,
          group(
            write ? button('แก้ไข', () => populate(v)) : null,
            can('delete') ? button('ลบ', () => vendorTrash(ctx, v, true), 'danger') : null,
          ),
        ],
        'ยังไม่มีผู้ขายที่ตรงกับคำค้น',
      ),
    );
  }
  search.oninput = origin.onchange = draw;
  draw();
  return col(
    write ? h('section', { class: 'card pad-0 qpo-panel' }, h('header', { class: 'card-head qpo-head' }, heading), pad(form)) : null,
    panel('รายชื่อผู้ขาย', group(field('ค้นหา',search), field('ประเทศผู้ขาย',origin)), list),
  );
}
function trashPage(ctx, docs, vendors) {
  return col(ctx.year.control, hint(documentSummary(docs,ctx.year.total,poBaht)),
    panel(
      'ใบสั่งซื้อที่ลบ',
      hint('กู้คืนได้ตลอด'),
      table(
        ['เลขที่ใบสั่งซื้อ', 'บริษัท', 'ผู้ขาย / งาน', 'วันที่ลบ', 'จัดการ'],
        docs,
        (o) => [
          col(o.doc_no,typeBadge(o.purchase_type),quoteLink(o)),
          companyChip(issuer(ctx, o.company_id)),
          vendorCell(o),
          fmt.dateTime(o.deleted_at),
          can('delete') ? button('กู้คืน', () => trash(ctx, o, false)) : null,
        ],
        'ถังขยะว่าง',
        o => issuer(ctx, o.company_id),
      ),
    ),
    panel(
      'ผู้ขายที่ลบ',
      null,
      table(
        ['ผู้ขาย', 'ที่อยู่', 'วันที่ลบ', 'จัดการ'],
        vendors,
        (v) => [
          v.name,
          v.address || '—',
          fmt.dateTime(v.deleted_at),
          can('delete') ? button('กู้คืน', () => vendorTrash(ctx, v, false)) : null,
        ],
        'ถังขยะว่าง',
      ),
    ),
  );
}
function defaults(c) {
  return { payment: 'โอนชำระ', orderedBy: 'Bell', place: '', terms: '', ...c.po_settings };
}
function settingsPage(ctx) {
  return col(
    ...ctx.companies.map((c) => {
      const editable = can('delete'),
        s = defaults(c),
        y = year(),
        next = Number(ctx.counters.find((x) => x.company_id === c.id)?.last_no ?? 0) + 1;
      const fields = {
        prefix: input('prefix', 'text', c.po_prefix),
        sep: select(
          'sep',
          [
            ['-', '-'],
            ['/', '/'],
          ],
          c.po_separator,
        ),
        next: input('next', 'number', next, { min: 1, max: 999999999999, step: 1 }),
        orderedBy: input('orderedBy', 'text', s.orderedBy),
        payment: input('payment', 'text', s.payment),
        place: input('place', 'text', s.place),
        terms: h('textarea', { name: 'terms', rows: 2, value: s.terms }),
      };
      const labels = {
        prefix: 'คำนำหน้าเลขที่',
        sep: 'ตัวคั่น',
        next: 'เลขรันขั้นต่ำถัดไป (ปี ' + y + ')',
        orderedBy: 'ชื่อผู้สั่งซื้อ (ท้ายเอกสาร)',
        payment: 'เงื่อนไขชำระเงินเริ่มต้น',
        place: 'สถานที่ส่งของเริ่มต้น',
        terms: 'หมายเหตุท้ายเอกสารเริ่มต้น',
      };
      const error = h('p', { role: 'status', class: 'qpo-error' }),
        number = hint('เลขถัดไป ' + forecast(ctx, c)),
        form = h(
          'form',
          { class: 'qpo-form' },
          h(
            'div',
            { class: 'qpo-grid' },
            Object.entries(fields).map(([k, f]) => {
              f.disabled = !editable;
              return field(labels[k], f, ['payment', 'place', 'terms'].includes(k));
            }),
          ),
          editable ? h('button', { type: 'submit', class: 'btn qpo-btn primary' }, 'บันทึกการตั้งค่า ' + c.code) : null,
          error,
        );
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (!editable || form.inert) return;
        form.inert = true; savingNote(form, true);
        error.textContent = '';
        let settingsSaved = false;
        try {
          if (year() !== y) throw Error('เปลี่ยนปีเลขเอกสารแล้ว กรุณาเปิดหน้านี้ใหม่');
          const floor = Number(fields.next.value);
          if (!Number.isSafeInteger(floor) || floor < 1) throw Error('กรุณาระบุเลขขั้นต่ำตั้งแต่ 1 ขึ้นไป');
          const po = {
            ...c.po_settings,
            orderedBy: fields.orderedBy.value.trim(),
            payment: fields.payment.value.trim(),
            place: fields.place.value.trim(),
            terms: fields.terms.value.trim(),
          };
          const patch = { po_prefix: fields.prefix.value.trim(), po_separator: fields.sep.value, po_settings: po };
          if (
            c.po_prefix !== patch.po_prefix ||
            c.po_separator !== patch.po_separator ||
            ['orderedBy', 'payment', 'place', 'terms'].some((key) => defaults(c)[key] !== po[key])
          ) {
            const saved = one(
              await run(
                sb.from('erp_company').update(patch).eq('id', c.id).eq('updated_at', c.updated_at).select('*'),
              ),
            );
            Object.assign(c, saved);
            companyInfo.clear();
            settingsSaved = true;
          }
          const actual = Number(
            await run(sb.rpc('erp_set_number_floor', { c: c.id, k: 'po', year_suffix: y, next_value: floor })),
          );
          fields.next.value = String(actual);
          number.textContent = 'เลขถัดไป ' + c.po_prefix + y + c.po_separator + String(actual).padStart(3, '0');
          toast('บันทึกการตั้งค่า ' + c.code + ' แล้ว · เลขถัดไป ' + actual);
        } catch (e) {
          error.textContent =
            (settingsSaved ? 'บันทึกรูปแบบแล้ว แต่ยังตั้งเลขขั้นต่ำไม่สำเร็จ กดบันทึกเพื่อลองอีกครั้ง · ' : '') +
            message(e);
        } finally {
          form.inert = false; savingNote(form, false);
        }
      };
      return panel(c.code + ' · ' + (c.short_name || c.name), number, pad(form));
    }),
  );
}

const textFields = {
  vendorCountry:'ประเทศผู้ขาย',
  vendorName: 'ชื่อผู้ขาย',
  vendorAddress: 'ที่อยู่ผู้ขาย',
  vendorTax: 'เลขประจำตัวผู้เสียภาษีผู้ขาย',
  vendorPhone: 'โทรศัพท์ผู้ขาย',
  vendorContact: 'ชื่อผู้ติดต่อ',
  date: 'วันที่สั่งซื้อ',
  deliveryDate: 'วันที่ขอรับสินค้า / กำหนดส่ง',
  payment: 'เงื่อนไขชำระเงิน',
  place: 'สถานที่ส่งของ',
  ref: 'อ้างถึงใบเสนอราคาเลขที่ (Job No)',
  refDate: 'ลงวันที่',
  orderedBy: 'ผู้สั่งซื้อ',
  approver: 'ผู้อนุมัติ',
  approverRole: 'ตำแหน่งผู้อนุมัติ',
  note: 'เงื่อนไข / หมายเหตุท้ายเอกสาร',
};
// Multiply the decimal strings before rounding to satang, as PostgreSQL numeric does.
function parts(v) {
  const [a, b = ''] = String(v || 0).split('.');
  return [BigInt(a + b), 10n ** BigInt(b.length)];
}
function roundRatio(n, d) {
  return n < 0n ? -roundRatio(-n, d) : (2n * n + d) / (2n * d);
}
function cents(q, p = 1) {
  const [a, b] = parts(q),
    [c, d] = parts(p);
  return roundRatio(a * c * 100n, b * d);
}
function amounts(items, discount, shipping, mode, rate) {
  const goods = items.reduce((s, i) => s + cents(i.qty, i.unit_price), 0n),
    requested = cents(discount),
    off = requested > goods ? goods : requested,
    after = goods - off,
    delivery = cents(shipping);
  const [r, s] = parts(rate);
  const vat = mode === 'none' ? 0n : roundRatio(after * r, 100n * s + (mode === 'inclusive' ? r : 0n)),
    net = mode === 'inclusive' ? after - vat : after;
  const val = (x) => Number(x) / 100;
  return {
    goods_amount: val(goods),
    discount: val(off),
    after_discount: val(after),
    subtotal: val(net),
    vat_amount: val(vat),
    shipping: val(delivery),
    total: val(net + vat + delivery),
  };
}
function decimal(v, label, limit, allowNegative = false) {
  const t = String(v ?? '').trim() || '0';
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(t) || (!allowNegative && Number(t) < 0) || Math.abs(Number(t)) > limit)
    throw Error('กรุณาตรวจ ' + label);
  return t;
}
// On top of the form of an order that was already sent or received: what an edit does not do, and who edited
// the order before. Information only; nothing here blocks the form.
function editedNote(original) {
  const notice = editNotice(original?.status), edits = editEntries(original?.history);
  if (!notice && !edits.length) return null;
  const list = h('ul', { class: 'qpo-edit-list' });
  const draw = (names) => list.replaceChildren(...edits.map((entry) =>
    h('li', null, editLine(entry, { names, labels: statusText, money: fmt.money, when: fmt.dateTime }))));
  if (edits.length) {
    draw(new Map());
    // names are extra: without the list of users the lines still show the time and the status
    lookup('users').then((users) => { if (list.isConnected) draw(new Map(users.map((u) => [u.id, u.name]))); }).catch(() => {});
  }
  return h('div', { class: 'qpo-edit-note' },
    notice ? h('div', { class: 'alert warn', role: 'note' }, icon('alert'), h('span', null, notice)) : null,
    edits.length ? h('details', { class: 'qpo-edit-history' },
      h('summary', null, 'แก้ไขหลังออกใบแล้ว ' + edits.length + ' ครั้ง · ล่าสุด ' + fmt.dateTime(edits[0].at)), list) : null);
}
function editor(ctx, original, vendors, projects) {
  const id = original?.id || crypto.randomUUID(),
    form = h('form', { class: 'qpo-form qpo-editor' }),
    error = h('p', { class: 'qpo-error', role: 'alert' });
  let dirty = false,
    saving = false;
  const aiFields = new Set();
  let c = issuer(ctx, original?.company_id || 1),
    supplierId = original?.supplier_id || '',
    manual = false,
    mode = original?.vat_mode || 'exclusive';
  const source = original ? formInfo(original) : {},
    vendorIds = new Map();
  const fields = {};
  const mark = () => {
    dirty = true;
  };
  const attachment = attachmentEditor(quoteDraft(original), mark);
  form.addEventListener('input', mark);
  form.addEventListener('change', mark);
  let asking = false;
  const before = (e) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    },
    // Leaving through a link with unsaved input: hold the click, ask in the app's own dialog, then go.
    leave = async (e) => {
      const a = e.target.closest?.('a[href]');
      if (!dirty || !a || a.target === '_blank' || a.hasAttribute('download') || a.hash === location.hash) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (asking) return;
      asking = true;
      const ok = await confirmBox('ออกจากหน้านี้และทิ้งข้อมูลที่ยังไม่ได้บันทึกหรือไม่?', {
        title: 'ยังไม่ได้บันทึก',
        okText: 'ออกจากหน้านี้',
        cancelText: 'กรอกต่อ',
        danger: true,
      });
      asking = false;
      if (!ok) return;
      dirty = false;
      location.href = a.href;
    };
  window.addEventListener('beforeunload', before);
  document.addEventListener('click', leave, true);
  // The browser's Back button gets the same question (the shell asks it before the address changes).
  setLeaveGuard(async () => {
    if (!dirty) return true;
    const ok = await confirmBox('ออกจากหน้านี้และทิ้งข้อมูลที่ยังไม่ได้บันทึกหรือไม่?', {
      title: 'ยังไม่ได้บันทึก',
      okText: 'ออกจากหน้านี้',
      cancelText: 'กรอกต่อ',
      danger: true,
    });
    if (ok) dirty = false;
    return ok;
  });
  ctx.cleanup = () => {
    window.removeEventListener('beforeunload', before);
    document.removeEventListener('click', leave, true);
  };
  for (const key of Object.keys(textFields)) {
    const type = ['date', 'deliveryDate', 'refDate'].includes(key) ? 'date' : 'text';
    fields[key] = ['note', 'vendorAddress'].includes(key)
      ? h('textarea', { name: key, rows: 2 })
      : input(key, type, '', { required: key === 'vendorName' || key === 'date' });
  }
  const number = input('doc_no', 'text', original?.doc_no || '', { maxLength: 40, autocomplete: 'off' });
  number.oninput = () => {
    manual = typedNumber(number.value, original, c.id);
    drawMove();
  };
  const discount = input('discount', 'number', original?.discount || '', {
      min: 0,
      step: '.01',
      placeholder: '0.00',
    }),
    shipping = input('shipping', 'number', original?.shipping || '', { min: 0, step: '.01', placeholder: '0.00' });
  const rate = input(
    'vatRate',
    'number',
    original?.vat_mode === 'none' ? c.vat_rate : (original?.vat_rate ?? c.vat_rate),
    { min: 0, max: 100, step: '.01', required: true },
  );
  const currency = input('currency', 'text', original?.currency || 'THB', {
      required: true,
      pattern: '[a-zA-Z]{3}',
      maxlength: 3,
      placeholder: 'เช่น USD',
      title: 'รหัสสกุลเงิน 3 ตัวอักษร เช่น USD, EUR, JPY',
    }),
    fx = input('exchangeRate', 'number', original?.exchange_rate || 1, {
      min: '.000001',
      max: 100000,
      step: 'any',
      required: true,
      placeholder: '1 หน่วย = กี่บาท เช่น 35.50',
    });
  const projectSelect = select('project_id', [], '', 'เลือกโครงการ'),
    projectPicker = jobPicker(projectSelect),
    numberLabel = field('เลขที่', col(number, hint('แก้ได้ · เว้นว่าง = รันอัตโนมัติ'))),
    vatBox = group(),
    summary = peekTotals(h('dl', { class: 'qpo-totals' }), 'ยอดใบสั่งซื้อ'),
    itemBox = h('div', { class: 'qpo-lines' });
  const rows = (original?.items || []).map((i) => ({ ...i }));
  if (!rows.length) rows.push(blank());
  function blank() {
    return { description: '', qty: 1, unit: 'ชุด', unit_price: '' };
  }
  // Editing an order and choosing another company (0031): the warning under the company choice.
  const moveNote = h('div', { class: 'alert warn qpo-move-note', role: 'status', hidden: true });
  let droppedProject = '';
  function drawMove() {
    const lines = companyNoticeLines({ original, companyId: c.id, from: issuer(ctx, original?.company_id)?.code, to: c.code,
      next: forecast(ctx, c), typed: manual ? number.value.trim() : '', project: droppedProject });
    moveNote.hidden = !lines.length;
    moveNote.replaceChildren(...(lines.length ? [icon('alert'), h('div', null, h('strong', null, lines[0]),
      h('ul', { class: 'qpo-move-list' }, lines.slice(1).map((line) => h('li', null, line))))] : []));
  }
  const projectOptions = () => projectPicker.setOptions([
    { value: '', label: '— ไม่ระบุโครงการ —' },
    ...projects.filter((p) => p.company_id === c.id).map((p) => ({ value: p.id, label: projectLabel(p) })),
  ]);
  // The company of an existing order was switched. What the person typed stays; only what belongs to a company
  // follows it: the number, the list of projects, and the approver printed under the signature.
  function switchCompany() {
    const moved = companyMoved(original, c.id);
    const chosen = projectSelect.selectedOptions[0];
    const had = chosen?.value ? chosen.textContent : '';
    number.placeholder = forecast(ctx, c);
    number.value = moved ? '' : original.doc_no;
    manual = false;
    projectOptions();
    if (!moved) projectSelect.value = original.project_id || '';
    if (!projectSelect.value) projectSelect.value = '';   // the project of the other company is gone: show "ไม่ระบุโครงการ"
    droppedProject = moved && !projectSelect.value ? had || droppedProject : '';
    fields.approver.value = (moved ? c.approver : source.approver ?? c.approver) || '';
    fields.approverRole.value = (moved ? c.approver_role : source.approverRole ?? c.approver_role) || '';
    drawMove();
  }
  function configure(isNew) {
    const s = defaults(c);
    number.placeholder = forecast(ctx, c);
    for (const [k, v] of Object.entries({
      payment: s.payment,
      orderedBy: s.orderedBy,
      place: s.place,
      approver: c.approver,
      approverRole: c.approver_role,
      note: s.terms,
    }))
      fields[k].value = v || '';
    // the job number comes first in each option; the box above the list finds a project by number or name
    projectOptions();
    if (isNew) {
      number.value = '';
      manual = false;
      rate.value = c.vat_rate ?? 7;
    }
  }
  configure(false);
  for (const k of Object.keys(textFields)) if (source[k] != null) fields[k].value = source[k];
  fields.date.value = original?.doc_date || today();
  fields.deliveryDate.value = original?.expected_date || source.deliveryDate || '';
  fields.note.value = original?.note ?? fields.note.value;
  projectSelect.value = original?.project_id || '';
  if (original?.project_id && !projectSelect.value) throw Error('ไม่พบโครงการที่อ้างอิง กรุณาเปิดข้อมูลอีกครั้ง');
  const coPick = h(
    'div',
    { class: 'qpo-issuers' },
    ctx.companies.map((co) =>
      colourCompanyElement(h(
        'label',
        null,
        h('input', {
          type: 'radio',
          name: 'po-company',
          value: co.code,
          checked: co.id === c.id,
          disabled: !!original?.expenseLocked,
          onchange: () => {
            c = co;
            if (original) switchCompany();
            else configure(true);
            redrawVat();
            totals();
          },
        }),
        h('strong', null, companyDot(), co.code),
        hint(co.name || co.short_name),   // the code is already the title: the line below it is the company's name
      ), co),
    ),
  );
  const active = vendors.filter((v) => v.active || v.id === supplierId);
  if (original?.supplier && !active.some((v) => v.id === supplierId)) active.push(original.supplier);
  active.sort((a,b)=>Number(supplierType(a.country)==='import')-Number(supplierType(b.country)==='import') || a.name.localeCompare(b.name,'th'));
  const pick = select(
    'vendor_id',
    [['', '— เลือกผู้ขายที่บันทึกไว้ —'], ...active.map((v) => [v.id, v.name])],
    supplierId,
  );
  let purchaseType=original?.purchase_type || (ctx.fixedType || 'domestic');
  let manualType=!!original || !!ctx.fixedType;
  let importCurrency=original?.purchase_type==='import'?currency.value:'', importRate=original?.purchase_type==='import'?fx.value:'';
  const typeButtons=h('div',{class:'seg po-type-choice',role:'radiogroup','aria-label':'ประเภทการซื้อ'});
  const currencyField = field('สกุลเงิน', currency);
  const rateField = field('อัตราแลกเปลี่ยนเป็นบาท', fx);
  const importLinks = group(h('a',{href:'#/purchase/simulate'},'จำลองค่าขนส่ง'),
    h('a',{href:original?'#/purchase/orders/'+id:'#/purchase/shipments'},'การขนส่งนำเข้า'));
  const projectDetails = h('details', {class: 'qpo-extra', open: !!original?.project_id},
    h('summary', null, 'โครงการและสกุลเงิน'),
    h('div', {class:'qpo-grid'}, field('โครงการ', col(projectPicker.input, projectSelect)), currencyField, rateField, field('อัตรา VAT (%)', rate)),
    importLinks);
  function selectType(type) {
    if(purchaseType==='import' && type!==purchaseType){ importCurrency=currency.value; importRate=fx.value; }
    purchaseType=type;
    const imported=type==='import';
    currency.value=imported?importCurrency:'THB';
    fx.value=imported?importRate:'1';
    currency.disabled=!imported;
    fx.disabled=!imported || currency.value.toUpperCase()==='THB';
    for (const node of [currencyField, rateField, importLinks]) node.hidden = !imported;
    if (imported) projectDetails.open = true;
    for(const radio of typeButtons.querySelectorAll('input')) radio.checked=radio.value===type;
    drawItems();
  }
  for(const [key,label] of Object.entries(typeNames)){
    if (!original && ctx.fixedType && key!==ctx.fixedType) continue;
    typeButtons.append(h('label',{class:'chip'},h('input',{type:'radio',name:'purchase_type',value:key,
      checked:key===purchaseType, disabled:!!original?.shipmentLocked,onchange:()=>{manualType=true;selectType(key);}}),label));
  }
  const missingVendor = 'กรุณากรอกชื่อผู้ขาย';
  function clearVendorError() {
    if (fields.vendorName.value.trim() && error.textContent === missingVendor) error.textContent = '';
  }
  fields.vendorName.addEventListener('invalid', (event) => {
    if (!fields.vendorName.validity.valueMissing) return;
    event.preventDefault();
    error.textContent = missingVendor;
    fields.vendorName.focus();
  });
  pick.onchange = () => {
    supplierId = pick.value;
    const v = active.find((x) => x.id === supplierId);
    if (v) {
      const type = manualType ? purchaseType : supplierType(v.country);
      const preferred = v.currency?.trim().toUpperCase();
      if (type === 'import' && preferred && preferred !== importCurrency) {
        importCurrency = preferred;
        importRate = preferred === 'THB' ? '1' : '';
      }
      selectType(type);
    }
    if (v) for (const [key, k] of Object.entries(vendorKeys)) fields[key].value = v[k] || '';
    clearVendorError();
  };
  fields.vendorCountry.addEventListener('change',()=>{if(!manualType)selectType(supplierType(fields.vendorCountry.value));});
  fx.addEventListener('input',()=>{importRate=fx.value;});
  fields.vendorName.addEventListener('input', () => {
    clearVendorError();
    const v = active.find((x) => x.id === supplierId);
    if (v && fields.vendorName.value.trim() !== v.name) {
      supplierId = '';
      pick.value = '';
    }
  });
  async function remember() {
    const name = fields.vendorName.value.trim();
    if (!name) throw Error('กรุณากรอกชื่อผู้ขาย');
    if (supplierId) return supplierId;
    let v = active.find((x) => x.name === name);
    if (!v) {
      const data = Object.fromEntries(Object.entries(vendorKeys).map(([key, k]) => [k, fields[key].value.trim()]));
      const key = JSON.stringify(data);
      if (!vendorIds.has(key)) vendorIds.set(key, crypto.randomUUID());
      v = await insertVendor(vendorIds.get(key), data);
      active.push(v);
      pick.append(h('option', { value: v.id }, v.name));
    }
    supplierId = v.id;
    pick.value = supplierId;
    return supplierId;
  }
  function redrawVat() {
    vatBox.replaceChildren(
      ...[
        ['exclusive', 'บวก VAT ' + rate.value + '% ต่างหาก'],
        ['inclusive', 'ราคารวม VAT แล้ว'],
        ['none', 'ไม่มี VAT'],
      ].map(([v, l]) =>
        h(
          'label',
          { class: 'qpo-radio' },
          h('input', {
            type: 'radio',
            name: 'po-vat',
            value: v,
            checked: mode === v,
            onchange: () => {
              mode = v;
              totals();
            },
          }),
          l,
        ),
      ),
    );
  }
  function lines(strict = false) {
    const values = [];
    for (const [i, row] of rows.entries()) {
      const name = row.description.trim();
      if (!name) {
        if (strict && (Number(row.unit_price) || row.product_id)) throw Error('กรุณากรอกชื่อรายการ ' + (i + 1));
        continue;
      }
      values.push({
        ...row,
        description: name,
        qty: decimal(row.qty, 'จำนวนรายการ ' + (i + 1), 99999999, true),
        unit_price: decimal(row.unit_price, 'ราคาซื้อรายการ ' + (i + 1), 999999999, true),
        line_no: values.length + 1,
      });
    }
    return values;
  }
  function totals() {
    try {
      const a = amounts(
        lines(),
        decimal(discount.value, 'ส่วนลด', 1e12),
        decimal(shipping.value, 'ค่าจัดส่ง', 1e12),
        mode,
        decimal(rate.value, 'VAT', 100),
      );
      summary.replaceChildren(
        ...[
          ['รวมเงิน', a.goods_amount],
          ['ส่วนลด', a.discount],
          ['ภาษีมูลค่าเพิ่ม', a.vat_amount],
          ['ค่าจัดส่ง', a.shipping],
          ['จำนวนเงินทั้งสิ้น', a.total],
        ].flatMap(([l, v]) => [h('dt', null, l), h('dd', null, money(v, currency.value.toUpperCase()))]),
      );
    } catch {
      summary.replaceChildren(h('dt', null, 'ตรวจตัวเลขในรายการ'));
    }
  }
  function drawItems(focusRow) {
    itemBox.replaceChildren(
      ...rows.map((row, i) => {
        const amount = h('strong', { class: 'qpo-line-total' });
        const name = h('textarea', {
            name: 'description',
            rows: 2,
            placeholder: 'รายการ / สเปก',
            value: row.description,
          }),
          qty = input('qty', 'number', row.qty, { step: 'any' }),
          unit = input('unit', 'text', row.unit),
          price = input('price', 'number', row.unit_price, { step: 'any', placeholder: '0.00' });
        function sync() {
          Object.assign(row, {
            description: name.value,
            qty: qty.value,
            unit: unit.value,
            unit_price: price.value,
          });
          try {
            amount.textContent = money(
              Number(
                cents(decimal(qty.value, 'จำนวน', 99999999, true), decimal(price.value, 'ราคา', 999999999, true)),
              ) / 100,
              currency.value.toUpperCase(),
            );
          } catch {
            amount.textContent = '—';
          }
          totals();
        }
        for (const f of [name, qty, unit, price]) f.oninput = sync;
        sync();
        if (row.aiFilled) {
          name.classList.add('qpo-ai');
          qty.classList.add('qpo-ai');
          price.classList.add('qpo-ai');
        }
        for (const f of [name, qty, unit, price]) f.addEventListener('input', () => {
          row.aiFilled = false;
          row.aiReview = [];
          name.classList.remove('qpo-ai');
          qty.classList.remove('qpo-ai');
          price.classList.remove('qpo-ai');
          const flag = name.parentElement?.parentElement?.querySelector('.qpo-ai-flag');
          if (flag) flag.remove();
        });
        return h(
          'div',
          { class: 'qpo-line' + (row.aiReview?.length ? ' qpo-ai-review' : '') },
          field('รายการ ' + (i + 1), name),
          field('จำนวน', qty),
          field('หน่วย', unit),
          field('ราคาซื้อ/หน่วย', price),
          col(hint('จำนวนเงิน'), amount),
          row.aiReview?.length ? h('small', { class: 'qpo-hint qpo-ai-flag' }, 'ตรวจรายการนี้: ' + row.aiReview.join(' · ')) : null,
          button(
            'ลบแถว',
            (event) => {
              rows.splice(i, 1);
              if (!rows.length) rows.push(blank());
              mark();
              drawItems(event.detail === 0 ? Math.min(i, rows.length - 1) : undefined);
            },
            'danger',
          ),
        );
      }),
    );
    totals();
    if (focusRow != null) itemBox.querySelectorAll('textarea[name=description]')[focusRow]?.focus();
  }
  rate.oninput = () => {
    redrawVat();
    totals();
  };
  discount.oninput = shipping.oninput = totals;
  currency.oninput = () => {
    const code = currency.value.trim().toUpperCase();
    if (code !== importCurrency) {
      importCurrency = code;
      importRate = code === 'THB' ? '1' : '';
      fx.value = importRate;
    }
    fx.disabled = code === 'THB';
    drawItems();
  };
  function collect(status) {
    const items = lines(true);
    if (!items.length) throw Error('กรุณากรอกรายการอย่างน้อย 1 รายการ');
    const data = Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value.trim()]));
    if (!data.vendorName) throw Error('กรุณากรอกชื่อผู้ขาย');
    const vatRate = decimal(rate.value, 'VAT', 100);
    const a = amounts(
      items,
      decimal(discount.value, 'ส่วนลด', 1e12),
      decimal(shipping.value, 'ค่าจัดส่ง', 1e12),
      mode,
      vatRate,
    );
    if (a.goods_amount < 0) throw Error('ยอดสินค้ารวมต้องไม่น้อยกว่า 0');
    const header = {
      company_id: c.id,
      doc_date: data.date,
      expected_date: data.deliveryDate || null,
      supplier_id: supplierId || null,
      project_id: projectSelect.value || null,
      purchase_type: purchaseType,
      currency: currency.value.trim().toUpperCase(),
      exchange_rate: currency.value.toUpperCase() === 'THB' ? 1 : fx.value,
      vat_mode: mode,
      vat_rate: mode === 'none' ? 0 : Number(vatRate),
      discount: a.discount,
      shipping: a.shipping,
      note: data.note,
      status,
      manual_number: manual ? number.value.trim() : null,
      form_data: { ...source, ...data, vendorId: supplierId, company: c.code, vatMode: mode },
    };
    const packet = items.map((i) => ({
      ...i,
      amount: Number(cents(i.qty, i.unit_price)) / 100,
      item_data: {
        ...i.item_data,
        name: i.description,
        qty: Number(i.qty),
        unit: i.unit,
        price: Number(i.unit_price),
      },
    }));
    return {
      header,
      items: packet,
      document: {
        ...original,
        ...header,
        ...a,
        doc_no: header.manual_number || (companyMoved(original, c.id) ? null : original?.doc_no) || forecast(ctx, c),
      },
    };
  }
  async function submit(draft) {
    if (saving || form.inert) return;
    form.inert = true;
    try { await attachment.wait(); } finally { form.inert = false; }
    if (!form.reportValidity()) return;
    error.textContent = '';
    try {
      const p = collect(saveStatus(original, draft));
      if (
        original &&
        (original.subtotal == null ||
          original.vat_amount == null ||
          original.items.some((i) => i.qty == null || i.unit_price == null)) &&
        !(await confirmBox('ตัวเลขในต้นฉบับไม่ครบ เมื่อบันทึกจะคำนวณใหม่จากรายการที่แสดง ต้องการบันทึกหรือไม่?', { okText: 'บันทึก' }))
      )
        return;
      p.document.quote_file_url = attachment.draft.file?.url;
      p.document.quote_file_name = attachment.draft.file?.name;
      const save = async () => {
        if (saving) return;
        saving = true;
        form.inert = true; savingNote(form, true);
        try {
          p.header.supplier_id = await remember();
          p.header.form_data.vendorId = supplierId;
          const saved = await saveDocument('po', {
            id,
            header: p.header,
            items: p.items,
            expectedUpdatedAt: original?.updated_at || null,
          });
          let fileProblem = attachment.draft.failed;
          if (attachment.draft.changed) {
            try { await persistQuote(saved.id || id, attachment.draft.file); }
            catch { fileProblem = true; }
          }
          dirty = false;
          if (fileProblem) toast('บันทึกใบสั่งซื้อ ' + saved.doc_no + ' แล้ว แต่แนบไฟล์ไม่สำเร็จ', 'err');
          else toast('บันทึก ' + saved.doc_no + ' แล้ว · ' + statusText[saved.status]);
          documentListsChanged('purchase');
          ctx.navigate(route(draft ? (purchaseType==='import'?'import-create':'create') : purchaseType, draft ? id : null));
          if (draft && original && ctx.root.isConnected) await ctx.refresh();
        } finally {
          saving = false;
          form.inert = false; savingNote(form, false);
        }
      };
      if (draft) await save();
      else await preview(ctx, c, p.document, p.items, (!original || companyMoved(original, c.id)) && !manual, save);
    } catch (e) {
      error.textContent = message(e);
      error.scrollIntoView({ block: 'nearest' });
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    submit(false);
  };
  function paintAiFields() {
    fields.vendorName.classList.toggle('qpo-ai', aiFields.has('vendorName'));
    currency.classList.toggle('qpo-ai', aiFields.has('currency'));
    shipping.classList.toggle('qpo-ai', aiFields.has('shipping'));
  }
  for (const [key, el] of [['vendorName', fields.vendorName], ['currency', currency], ['shipping', shipping]]) {
    el.addEventListener('input', () => {
      aiFields.delete(key);
      el.classList.remove('qpo-ai');
    });
  }
  function quoteSnapshot() {
    return JSON.parse(JSON.stringify({
      supplierId, purchaseType, importCurrency, importRate, manualType,
      currency: currency.value, fx: fx.value, shipping: shipping.value,
      vendor: Object.fromEntries(Object.keys(vendorKeys).map((key) => [key, fields[key].value])),
      rows,
    }));
  }
  function quoteRestore(snap) {
    supplierId = snap.supplierId || '';
    pick.value = supplierId;
    purchaseType = snap.purchaseType;
    importCurrency = snap.importCurrency;
    importRate = snap.importRate;
    manualType = snap.manualType;
    for (const [key, value] of Object.entries(snap.vendor || {})) if (fields[key]) fields[key].value = value;
    rows.splice(0, rows.length, ...(snap.rows?.length ? snap.rows : [blank()]));
    aiFields.clear();
    selectType(purchaseType);
    currency.value = snap.currency;
    fx.value = snap.fx;
    shipping.value = snap.shipping;
    importCurrency = purchaseType === 'import' ? snap.currency : importCurrency;
    importRate = purchaseType === 'import' ? snap.fx : importRate;
    drawItems();
    paintAiFields();
  }
  function quoteApply(plan, mode) {
    aiFields.clear();
    if (plan.match?.status === 'one' && plan.match.matches[0]) {
      const vendor = active.find((item) => item.id === plan.match.matches[0].id) || plan.match.matches[0];
      supplierId = vendor.id;
      pick.value = vendor.id;
      for (const [key, column] of Object.entries(vendorKeys)) fields[key].value = vendor[column] || '';
      aiFields.add('vendorName');
    } else if (plan.supplierName) {
      supplierId = '';
      pick.value = '';
      fields.vendorName.value = plan.supplierName;
      aiFields.add('vendorName');
    }
    if (plan.applyCurrency && plan.applyCurrency !== 'THB' && purchaseType === 'import') {
      importCurrency = plan.applyCurrency;
      importRate = '';
      selectType('import');
      aiFields.add('currency');
    }
    const incoming = (plan.lines || []).map((line) => ({
      description: line.description,
      qty: line.qty === '' ? '' : line.qty,
      unit: line.unit || 'ชุด',
      unit_price: line.unit_price,
      aiFilled: true,
      aiReview: line.review || [],
    }));
    if (mode === 'append') {
      if (rows.length === 1 && !String(rows[0].description || '').trim() && !String(rows[0].unit_price ?? '').trim()) rows.pop();
      rows.push(...incoming);
    } else if (mode === 'replace') {
      rows.splice(0, rows.length, ...(incoming.length ? incoming : [blank()]));
    }
    while (rows.length > 300) rows.pop();
    if (!rows.length) rows.push(blank());
    if (plan.shipping != null && plan.shipping >= 0) {
      shipping.value = String(plan.shipping);
      aiFields.add('shipping');
    }
    drawItems();
    paintAiFields();
    mark();
  }
  function quoteTotal() {
    try {
      const a = amounts(lines(), decimal(discount.value, 'ส่วนลด', 1e12), decimal(shipping.value, 'ค่าจัดส่ง', 1e12), mode, decimal(rate.value, 'VAT', 100));
      return a.total;
    } catch {
      return null;
    }
  }
  const quoteAssist = poQuoteAssist({
    canWrite: can('write'),
    formType: () => purchaseType,
    vendors: () => active,
    rows: () => rows,
    snapshot: quoteSnapshot,
    restore: quoteRestore,
    apply: quoteApply,
    clearMarks() {
      aiFields.clear();
      for (const row of rows) {
        row.aiFilled = false;
        row.aiReview = [];
      }
      paintAiFields();
      drawItems();
    },
    formTotal: quoteTotal,
    money,
    markDirty: mark,
    attachment,
  });
  const priorEdits = editedNote(original);
  const fieldSet = (keys) =>
    h(
      'div',
      { class: 'qpo-grid' },
      keys.map((k) =>
        field(textFields[k], fields[k], ['vendorName', 'vendorAddress', 'place', 'note'].includes(k)),
      ),
    );
  form.append(
    heading(original ? 'แก้ไข ' + original.doc_no : pages.create, 'เลือกบริษัทและผู้ขาย กรอกรายการ แล้วตรวจยอดก่อนออกใบสั่งซื้อ'),
    ...(quoteAssist ? [quoteAssist] : []),
    ...(priorEdits ? [priorEdits] : []),
    panel('ประเภทการซื้อ',null,pad(typeButtons,original?.shipmentLocked?hint('ใบสั่งซื้อนี้มีรายการขนส่ง จึงเปลี่ยนประเภทการซื้อไม่ได้'):null)),
    panel('บริษัทผู้ออกใบสั่งซื้อ', numberLabel, pad(coPick, original?.expenseLocked ? hint(COMPANY_LOCKED_BY_EXPENSES) : null, moveNote)),
    panel(
      'ผู้ขายและเงื่อนไข',
      button('บันทึกผู้ขายลงทะเบียน', async () => {
        await remember();
        toast('บันทึกผู้ขายแล้ว');
      }),
      pad(
        field('เลือกผู้ขายที่บันทึกไว้', pick),
        fieldSet([
          'vendorName',
          'vendorAddress',
          'vendorCountry',
          'vendorTax',
          'vendorPhone',
          'vendorContact',
          'date',
          'deliveryDate',
          'payment',
          'place',
          'ref',
          'refDate',
        ]),
      ),
    ),
    panel(
      'รายการที่สั่งซื้อ',
      button([icon('plus'), 'เพิ่มรายการ'], (event) => {
        if (rows.length >= 300) throw Error('รองรับไม่เกิน 300 รายการ');
        rows.push(blank());
        mark();
        drawItems(event.detail === 0 ? rows.length - 1 : undefined);
      }),
      pad(
        itemBox,
        vatBox,
        h('div', { class: 'qpo-grid' }, field('ส่วนลด', discount), field('ค่าจัดส่ง', shipping)),
        summary,
      ),
    ),
    panel(
      'ผู้ลงนามและหมายเหตุ',
      null,
      pad(
        fieldSet(['orderedBy', 'approver', 'approverRole', 'note']),
        projectDetails,
      ),
    ),
    error,
    h(
      'div',
      { class: 'action-bar qpo-savebar' },
      h(
        'button',
        { type: 'submit', class: 'btn qpo-btn primary' },
        keepsStatus(original?.status) ? 'ตรวจเอกสาร → บันทึกการแก้ไข' : 'ตรวจเอกสาร → ออกใบสั่งซื้อ',
      ),
      keepsStatus(original?.status) ? null : button('บันทึกฉบับร่าง', () => submit(true)),
      original && can('delete') ? button('ย้ายไปถังขยะ', () => trash(ctx, original, true), 'danger') : null,
    ),
  );
  selectType(purchaseType);
  redrawVat();
  return form;
}

async function mount(root, routeCtx, routePage) {
  const scoped = /^(domestic|import)-(receive|create|history-overview|history)$/.exec(routePage);
  const page = scoped?.[2] || routePage;
  const fixedType = scoped?.[1] || (Object.hasOwn(typeNames,page) ? page : page==='create' ? 'domestic' : null);
  // The imported purchase history (old reports) has its own two pages; both follow the menu right of 'history'.
  if (page === 'history-overview') {
    const { mountHistoryOverview } = await import('./purchase-history-overview.js');
    return mountHistoryOverview(root, routeCtx.params, fixedType);
  }
  if (page === 'history') {
    const { mountHistory } = await import('./purchase-history.js');
    return mountHistory(root, routeCtx.params, fixedType);
  }
  // the first address of the register (before it had its own menu entry): old links and chat answers still open it
  if (page === 'domestic' && routeCtx.params[0] === 'history') {
    location.replace('#/' + [BASE, 'history', ...routeCtx.params.slice(1).map(encodeURIComponent)].join('/'));
    return () => {};
  }
  root.classList.add('qpo');
  let revision = 0;
  const ctx = { ...routeCtx, params:yearParams(routeCtx.params),fixedType, routePage, root, page, printCompany: companyForPreview(sb.storage), refresh: load, cleanup: null };
  async function load() {
    ctx.cleanup?.();
    ctx.cleanup = null;
    const rev = ++revision;
    root.replaceChildren();
    loadingBox(root);
    try {
      ctx.companies = await run(sb.from('erp_company').select('*').order('id'));
      if (['list','domestic','import','trash','receive'].includes(page))
        ctx.year=await documentYear(BASE+'/'+routePage,'po',{scope:page==='trash'?'trash':page==='receive'?'waiting':'live',type:ctx.fixedType});
      let result;
      if (page === 'create') {
        const [doc, vendors, projects, counters] = await Promise.all([
          ctx.params[0] && !Object.hasOwn(typeNames,ctx.params[0]) ? detail(ctx.params[0]) : null,
          currentVendors(),
          loadJobProjects(sb),
          loadCounters(),
        ]);
        if (rev !== revision || !root.isConnected) return;
        if (doc && doc.purchase_type !== fixedType) {
          location.replace('#/'+route(doc.purchase_type==='import'?'import-create':'create',doc.id));
          return;
        }
        ctx.counters = counters;
        if(doc) doc.shipmentLocked=(await run(sb.from('erp_shipments').select('id').eq('po_id',doc.id).limit(1))).length>0;
        // Payments recorded against the order keep it in its company (0031: po_has_expenses). Asked up front so the
        // company choice is closed with the reason; when the payments cannot be read, the database still refuses.
        if (doc) try { doc.expenseLocked = (await run(sb.from('erp_expenses').select('id').eq('po_id', doc.id).limit(1))).length > 0; }
          catch (e) { console.warn('po expenses', e); doc.expenseLocked = false; }
        if (doc && !canEditPo(doc, true)) {
          result = panel(
            doc.doc_no,
            status(doc),
            pad('ใบสั่งซื้อที่ยกเลิกแล้วแก้ไขไม่ได้ ', quoteLink(doc), go('list', 'ใบสั่งซื้อทั้งหมด')),
          );
        } else result = editor(ctx, doc, vendors, projects);
      } else if (page === 'settings') {
        ctx.counters = await loadCounters();
        result = settingsPage(ctx);
      } else if (page === 'trash') {
        const [docs, vendors] = await Promise.all([
          orders(ctx),
          all(() => sb.from(VENDORS).select('*').not('deleted_at', 'is', null).order('id')),
        ]);
        result = trashPage(ctx, docs, vendors);
      } else if (page === 'vendors') {
        const [vs, docs] = await Promise.all([
          currentVendors(),
          all(() => sb.from(PO).select('id,supplier_id').is('deleted_at', null).order('id')),
        ]);
        result = vendorPage(ctx, vs, docs);
      } else {
        // the job numbers are extra information: the list opens without them
        const [docs, shipments, projects] = await Promise.all([orders(ctx), shipmentsByOrder(),
          loadJobProjects(sb, 'id,code,name').catch((error) => (console.warn('po list: projects', error), []))]);
        ctx.shipments = shipments;
        ctx.jobs = new Map(projects.map((x) => [x.id, x]));
        result = listPage(ctx, docs, page === 'receive');
      }
      if (rev === revision && root.isConnected) {
        root.replaceChildren(result);
        if (page === 'vendors') root.prepend(heading(pages.vendors, 'บันทึกผู้ขายเพื่อเลือกใช้ในใบสั่งซื้อ', manageLink('purchase/suppliers', 'จัดการผู้ขาย')));
        if (page === 'settings') root.prepend(heading(pages.settings, 'กำหนดรูปแบบเลขที่และค่าเริ่มต้นของแต่ละบริษัท',
          routeAllowed(user(), 'quotation/company') ? manageLink('quotation/company', 'ข้อมูลบริษัท ลายเซ็น และตราประทับ') : null));
        if (page === 'trash') root.prepend(heading(pages.trash, 'ตรวจและกู้คืนใบสั่งซื้อหรือผู้ขายที่ลบ'));
        if (page === 'list' && ctx.params[0] && ctx.params[0] !== 'scope') await savedPreview(ctx, ctx.params[0]);
      }
    } catch (e) {
      if (rev === revision)
        root.replaceChildren(
          loadFailed(message(e), load),
        );
    }
  }
  await load();
  return () => {
    revision++;
    ctx.cleanup?.();
  };
}
export default {
  id: BASE,
  title: 'ใบสั่งซื้อ',
  icon: 'cart',
  order: 29,
  pages: [
    ...Object.entries(pages).map(([id, title]) => ({
      id,
      title,
      visible: id === 'create' ? () => can('write') : undefined,
      mount: (root, ctx) => mount(root, ctx, id),
    })),
    ...['domestic-receive','import-receive','import-create','import-history','import-history-overview'].map(id => ({
      id, title: pages[id.slice(id.indexOf('-')+1)], visible: id==='import-create' ? () => can('write') : undefined,
      mount: (root, ctx) => mount(root, ctx, id),
    })),
    // "ภาพรวมจัดซื้อ" was removed (the owner: its place is taken by the overview of the purchase history).
    // Its address keeps working: bookmarks and old links open the new page.
    { id: 'dashboard', title: pages['history-overview'], redirect: BASE + '/history-overview' },
  ],
};
