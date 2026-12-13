import { pageControls } from '../pagination.js';
import { cardPeek } from '../card-peek.js';
import { statusMenu, flashStatus } from '../status-menu.js';
import { overviewPeriod, periodChip } from '../overview-period.js';
import { documentDate } from '../chart-data.js';
import {documentYear,documentSummary} from '../document-year.js';
import { documentListsChanged, selectQuotationList, selectWaitingQuotationRequests } from '../document-lists.js';
import { heading, loadFailed, savingNote, amountColumn } from './module-layout.js';
import { companyForPreview } from '../quotation-company-images.js';
import { companyChip, companyDot, companySelect, colourCompanyElement, colourCompanyRow } from '../company-colour.js';
import { icon, sb, h, can, fmt, toast, dbError, confirmBox, lookup, loadingBox, setLeaveGuard, formDraft } from '../core.js';
import * as printing from '../quotation-print.js';
import { libraryPages } from './quotation-library.js';

const sheet = new URL('./quotation-workflow.css', import.meta.url).href;
if (![...document.querySelectorAll('link[rel=stylesheet]')].some((link) => link.href === sheet)) {
  document.head.append(h('link', { rel: 'stylesheet', href: sheet }));
}
const QT = 'erp_quotations';
const REQUEST = 'erp_quotation_requests';
const STATUS = {
  draft: 'ฉบับร่าง',
  ready: 'เสร็จเรียบร้อย',
  sent_line: 'ส่งลูกค้าแล้ว · จบงาน',
  cancelled: 'ยกเลิก',
  sent: 'ส่งแล้ว',
  won: 'ได้รับงาน',
  lost: 'ไม่ได้งาน',
};
const TITLES = {
  requests: 'คำขอใบเสนอราคา',
  create: 'สร้างใบเสนอราคา',
  drafts: 'ฉบับร่าง',
  quotes: 'ใบเสนอราคาทั้งหมด',
  trash: 'ถังขยะ',
};
const LIST_FIELDS =
  'id,doc_no,company_id,doc_date,date_label,title,status,total,created_at,updated_at,deleted_at,batch_id,request_id,party:form_data->>customer,customer:erp_customers(name),first_lines:erp_quotation_items(description,line_no)';
const url = (page, ...parts) => '#/quotation/' + [page, ...parts.map(encodeURIComponent)].join('/');
const link = (label, page, style, ...parts) =>
  h('a', { class: 'btn qw-btn ' + (style || ''), href: url(page, ...parts) }, label);
const box = (cls, ...children) => h('div', { class: cls }, ...children);
const txt = (value) => String(value ?? '').trim();
const money = fmt.money;
const search = (label, fn) => h('input', { class: 'input', type: 'search', placeholder: label, 'aria-label': label, oninput: fn });
const field = (label, input, wide = false) =>
  h('label', { class: 'field qw-field' + (wide ? ' wide' : '') }, h('span', null, label), input);
const option = (value, label) => h('option', { value }, label);
const picker = (label, options, fn, value = '') => {
  const el = h(
    'select',
    { class: 'input', 'aria-label': label, onchange: fn },
    options.map(([v, l]) => option(v, l)),
  );
  el.value = value;
  return el;
};
const note = (s) => h('small', { class: 'qw-note' }, s);
const errorText = (e) =>
  /conflict/.test(e?.message || '')
    ? 'ข้อมูลเปลี่ยนไปแล้ว กรุณาโหลดใหม่ก่อนบันทึก ข้อมูลที่กรอกยังอยู่'
    : dbError(e);
function btn(label, action, style = '', { keepFocus = false } = {}) {
  return h(
    'button',
    {
      type: 'button',
      class: 'btn qw-btn ' + style,
      onclick: async (e) => {
        const b = e.currentTarget;
        if (b.disabled || b.getAttribute('aria-disabled') === 'true') return;
        // Keep the preview trigger focused while its document is loading.
        if (keepFocus) b.setAttribute('aria-disabled', 'true');
        else b.disabled = true;
        try {
          await action(e);
        } catch (err) {
          toast(errorText(err), 'err');
        } finally {
          if (keepFocus) b.removeAttribute('aria-disabled');
          else b.disabled = false;
        }
      },
    },
    label,
  );
}
function panel(title, actions, body) {
  return h('section', { class: 'card pad-0 qw-panel' }, box('card-head qw-head', h('h3', null, title), actions), body);
}
function grid(headers, rows, empty, companies = []) {
  // amounts line up on the right in the wide table (module-layout.css); the phone cards keep them on the left
  if (!rows.length) return box('qw-empty', empty);
  return h(
    'table',
    { class: 'dt qw-table' },
    h(
      'thead',
      null,
      h(
        'tr',
        null,
        headers.map((x) => h('th', { scope: 'col', class: amountColumn(x) }, x)),
      ),
    ),
    h(
      'tbody',
      null,
      rows.map((row, i) =>
        colourCompanyRow(h(
          'tr',
          null,
          row.map((v, i) => h('td', { 'data-label': headers[i], class: amountColumn(headers[i]) }, v)),
        ), companies[i]),
      ),
    ),
  );
}
function paged(host, headers, rows, empty, renderRow, companiesOf) {
  let page = 0;
  const size = 25;
  const pages = Math.ceil(rows.length / size);
  function draw(focusLabel) {
    const pageRows = rows.slice(page * size, (page + 1) * size);
    host.replaceChildren(grid(headers, pageRows.map(renderRow), empty, companiesOf ? pageRows.map(companiesOf) : []));
    if (pages > 1) {
      const nav = h('nav', { class: 'qw-pager erp-pager', 'aria-label': 'เปลี่ยนหน้ารายการใบเสนอราคา' },
        pageControls(page, pages, note(`หน้า ${page + 1} จาก ${pages}`), (text, target, disabled) => {
          const control = btn(text, (event) => {
            page = target;
            draw(event.currentTarget.getAttribute('aria-label'));
          });
          control.disabled = disabled;
          return control;
        }));
      host.append(nav);
      if (focusLabel) {
        const controls = [...nav.querySelectorAll('button:enabled')];
        const next = controls.find((control) => control.getAttribute('aria-label') === focusLabel);
        (next || controls[page === 0 ? 0 : controls.length - 1])?.focus();
      }
    }
  }
  draw();
}
async function run(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
async function all(build) {
  const result = [];
  const size = 250;
  for (let i = 0; ; i += size) {
    const chunk = await run(build().range(i, i + size - 1));
    result.push(...chunk);
    if (chunk.length < size) return result;
  }
}
const allQuotes = (page = 'quotes', year = null) =>
  all(() => {
    let q = selectQuotationList(page, LIST_FIELDS);
    if(year)q=year.apply(q);
    return q
      .order(page === 'trash' ? 'deleted_at' : 'created_at', { ascending: false })
      .order('id')
      .order('line_no', { referencedTable: 'first_lines' })
      .limit(1, { referencedTable: 'first_lines' });
  });
const allRequests = () =>
  all(() => sb.from(REQUEST).select('*').order('sheet_row', { ascending: false, nullsFirst: false }).order('id'));
function ensureRow(data) {
  if (!data?.length) throw new Error('ข้อมูลเปลี่ยนไปแล้วหรือไม่มีสิทธิ์ กรุณาโหลดใหม่');
}
const nameOf = (q) => q.party || q.form_data?.customer || q.customer?.name || '—';
const titleOf = (q) => q.title || q.first_lines?.[0]?.description?.split('\n')[0] || '';
const job = (q) => box('qw-job', h('b', null, titleOf(q) || nameOf(q)), titleOf(q) ? note(nameOf(q)) : null);
const batchOf = (q) => q.batch_id || JSON.stringify([q.request_id || nameOf(q), q.created_at?.slice(0, 16)]);
function groups(rows) {
  const batches = new Map();
  for (const q of rows) {
    const k = batchOf(q);
    if (!batches.has(k)) batches.set(k, []);
    batches.get(k).push(q);
  }
  return [...batches.values()];
}
const badge = (s) =>
  h('span', { class: 'badge ' + ({ draft: 'gray', ready: 'blue', sent: 'blue', sent_line: 'green', won: 'green', lost: 'red' }[s] || 'gray') }, STATUS[s] || s);
const strip = (...kids) => box('qw-tools', ...kids);
const issuer = (ctx, id) => ctx.companies.find((c) => c.id === id);
const chip = (ctx, id) => companyChip(issuer(ctx, id));
async function detail(id) {
  const r = await run(
    sb
      .from(QT)
      .select('*,customer:erp_customers(name,address,phone),items:erp_quotation_items(*)')
      .eq('id', id)
      .single(),
  );
  r.items.sort((a, b) => a.line_no - b.line_no);
  return r;
}
async function preview(ctx, payloads, opener, confirmSave) {
  const dialog = h('dialog', { class: 'qw-dialog', 'aria-label': 'พรีวิวใบเสนอราคา' });
  let saving = false;
  const close = () => { if (!saving) dialog.close(); };
  const closePreview = btn('ปิด', close);
  const back = btn(confirmSave ? 'กลับไปแก้ไข' : 'ปิดตัวอย่าง', close);
  dialog.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
  const bodies = payloads.map(() => box('qw-preview'));
  function select(i) {
    bodies.forEach((b, j) => {
      b.hidden = j !== i;
      tabs.children[j].setAttribute('aria-pressed', String(j === i));
    });
  }
  const tabs = strip(...payloads.map((p, i) =>
    colourCompanyElement(btn([companyDot(), p.company.code], () => select(i), 'company-tab'), p.company)));
  const warning = box('qw-error');
  warning.setAttribute('role', 'alert');
  const status = h('span', { class: 'qw-note', role: 'status' });
  dialog.append(
    box('card-head qw-head', h('h2', null, 'พรีวิวใบเสนอราคา'), closePreview),
    tabs,
    ...bodies,
    warning,
    strip(
      back,
      confirmSave
        ? btn(
            confirmSave.label,
            async (event) => {
              const submitButton = event.currentTarget;
              saving = true;
              closePreview.disabled = back.disabled = true;
              status.textContent = 'กำลังบันทึก…';
              try {
                await confirmSave.apply();
                dialog.close();
              } catch (e) {
                warning.textContent = errorText(e);
                submitButton.disabled = false;
                submitButton.focus();
              } finally {
                saving = false;
                closePreview.disabled = back.disabled = false;
                status.textContent = '';
              }
            },
            'primary',
          )
        : null,
      confirmSave ? status : null,
    ),
  );
  // one company without prices among others with prices is easy to miss: say it beside the button, do not block
  const unpriced = confirmSave ? payloads.filter((p) => !(Number(p.document.total) > 0)).map((p) => p.company.code) : [];
  if (unpriced.length && unpriced.length < payloads.length)
    warning.textContent = unpriced.join(', ') + ' ยังไม่มีราคา ยอดรวมเป็น 0.00 บาท · ถ้าไม่ได้ตั้งใจ กด “กลับไปแก้ไข” แล้วใส่ราคา หรือกด “คำนวณราคาบริษัทอื่น”';
  ctx.root.append(dialog);
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }, { once: true });
  dialog.showModal();
  select(0);
  try {
    await Promise.all(payloads.map(async (p, i) => {
      const company = await ctx.printCompany(p.company);
      return printing.renderQuotationPreview(bodies[i], { ...p, company });
    }));
  } catch (e) {
    warning.textContent = errorText(e);
  }
}
async function viewQuote(ctx, q, opener) {
  const doc = await detail(q.id);
  await preview(ctx, [
    { company: issuer(ctx, doc.company_id), document: doc, items: doc.items, provisional: false },
  ], opener);
  const dialog = ctx.root.querySelector('dialog[open]');
  if (!dialog) return;
  const wrap = h('details', { class: 'qw-related' }, h('summary', null, 'โครงการและใบแจ้งหนี้ที่เกี่ยวข้อง'));
  const links = strip();
  wrap.append(links);
  dialog.append(wrap);
  let loaded = false;
  wrap.addEventListener('toggle', async () => {
    if (!wrap.open || loaded) return;
    loaded = true;
    try {
      const [projects, invoices] = await Promise.all([
        run(sb.from('erp_projects').select('id,code').eq('quotation_id', doc.id)),
        run(sb.from('erp_invoices').select('id,doc_no').eq('quotation_id', doc.id).order('doc_date')),
      ]);
      links.replaceChildren(
        ...projects.map((p) => h('a', { class: 'btn qw-btn', href: '#/projects/list/' + p.id }, p.code)),
        ...invoices.map((i) => h('a', { class: 'btn qw-btn', href: '#/finance/invoices/' + i.id }, i.doc_no)),
      );
      if (!projects.length && !invoices.length) links.append(note('ยังไม่มีเอกสารอ้างอิง'));
      if (can('write') && doc.status === 'won' && !projects.length && doc.subtotal != null && doc.title)
        links.append(h('a', { class: 'btn qw-btn', href: '#/sales/quotations/' + doc.id }, 'เปิดรายละเอียดโครงการ'));
    } catch (e) {
      loaded = false;
      links.textContent = errorText(e);
    }
  });
}
async function transition(ctx, q, status) {
  const message =
    status === 'sent_line'
      ? 'ยืนยันว่าได้ส่งเอกสาร ' + q.doc_no + ' ให้ลูกค้าแล้วและต้องการปิดงานหรือไม่?'
      : 'ยืนยันว่าทำใบเสนอราคา ' + q.doc_no + ' เสร็จแล้วหรือไม่?';
  if (!(await confirmBox(message, { okText: status === 'sent_line' ? 'ส่งแล้ว · ปิดงาน' : 'ทำเสร็จแล้ว' }))) return;
  ensureRow(
    await run(
      sb
        .from(QT)
        .update({ status })
        .eq('id', q.id)
        .eq('updated_at', q.updated_at)
        .is('deleted_at', null)
        .select('id'),
    ),
  );
  toast(q.doc_no + ' · ' + (status === 'sent_line' ? 'ส่งลูกค้าแล้ว · จบงาน' : 'เสร็จเรียบร้อย'));
  documentListsChanged('quotation');
  await ctx.refresh();
  flashStatus(q.id);
}
async function trash(ctx, docs, remove) {
  if (
    !(await confirmBox(
      (remove ? 'ย้ายไปถังขยะ' : 'กู้คืน') + ' ' + docs.map((q) => q.doc_no).join(', ') + ' หรือไม่?',
      { okText: remove ? 'ย้ายไปถังขยะ' : 'กู้คืน', danger: remove },
    ))
  )
    return;
  let completed = 0;
  try {
    for (const q of docs) {
      await run(
        sb.rpc('erp_set_document_trash', {
          p_kind: 'quotation',
          p_id: q.id,
          p_deleted: remove,
          p_expected_updated_at: q.updated_at,
        }),
      );
      completed++;
    }
    toast(remove ? 'ย้ายไปถังขยะแล้ว' : 'กู้คืนแล้ว');
  } catch (e) {
    toast((completed ? 'สำเร็จ ' + completed + '/' + docs.length + ' ฉบับ · ' : '') + errorText(e), 'err');
  }
  if (completed) documentListsChanged('quotation');
  ctx.refresh();
}
function quoteStatus(ctx, q) {
  if (!can('write') || q.deleted_at || !['draft','ready'].includes(q.status)) return null;
  const next = q.status === 'draft' ? 'ready' : 'sent_line';
  const send = next === 'sent_line' && typeof printing.sendQuotationToLine === 'function';
  return statusMenu({ current: q.status, currentLabel: STATUS[q.status],
    choices: [{ key: next, label: STATUS[next], hint: send ? 'ส่งเข้ากลุ่ม LINE' : undefined }],
    onPick: async key => {
      if (!send) return transition(ctx, q, key);
      if (!await confirmBox('ส่ง ' + q.doc_no + ' เข้ากลุ่ม LINE หรือไม่?', { okText: 'ส่งเข้ากลุ่ม LINE' })) return;
      await printing.sendQuotationToLine({ quotationId: q.id, expectedUpdatedAt: q.updated_at });
      documentListsChanged('quotation');
      await ctx.refresh();
      flashStatus(q.id);
    } });
}
function actions(ctx, q) {
  return strip(
    btn('ดูตัวอย่าง', (event) => viewQuote(ctx, q, event.currentTarget), '', { keepFocus: true }),
    can('write') && !['won', 'lost'].includes(q.status) ? link('แก้ไข', 'create', '', 'edit', q.id) : null,
    quoteStatus(ctx, q),
    can('delete') ? btn('ลบ', () => trash(ctx, [q], true), 'danger') : null,
  );
}
function quoteList(ctx, rows, mode) {
  const drafts = mode === 'drafts',
    head = ['เลขที่ · บริษัท', 'งาน / ลูกค้า', 'วันที่', 'ยอดรวม', 'สถานะ', 'จัดการ'];
  const host = box('qw-results'), summary=note('');
  let code = '',
    status = '',
    term = '';
  function draw() {
    if (drafts) {
      const sets = groups(rows.filter(q => q.status === 'draft')).filter(batch =>
        batch.some(q => (!code || q.company_id === Number(code)) &&
          [q.doc_no,titleOf(q),nameOf(q),issuer(ctx,q.company_id)?.code].join(' ').toLowerCase().includes(term)));
      summary.textContent = documentSummary(sets.flat(),ctx.year.total);
      paged(host, head, sets, 'ไม่มีฉบับร่างค้าง', (gs) => {
        const q = gs[0];
        return [
          box('qw-stack', ...gs.map((a) => strip(chip(ctx, a.company_id), a.doc_no))),
          job(q),
          q.date_label || fmt.date(q.doc_date),
          box('qw-stack', ...gs.map((a) => h('span', null, money(a.total)))),
          badge('draft'),
          strip(
            can('write')
              ? link('แก้ไขร่าง', 'create', 'primary', 'edit', q.id)
              : btn('ดูตัวอย่าง', (event) => viewQuote(ctx, q, event.currentTarget), '', { keepFocus: true }),
            ...gs.map(doc => can('write') ? h('span', { 'data-status-row': doc.id }, gs.length > 1 ? doc.doc_no + ' ' : null, quoteStatus(ctx, doc)) : null),
            can('delete') ? btn('ลบ', () => trash(ctx, gs, true), 'danger') : null,
          ),
        ];
      }, batch => batch.map(q => issuer(ctx, q.company_id)));
    } else {
      const list = rows.filter(
        (q) =>
          (!code || q.company_id === Number(code)) &&
          (!status || status === q.status) &&
          [q.doc_no, titleOf(q), nameOf(q), issuer(ctx, q.company_id)?.code, STATUS[q.status]]
            .join(' ')
            .toLowerCase()
            .includes(term),
      );
      summary.textContent=documentSummary(list,ctx.year.total);
      paged(host, head, list, 'ไม่พบใบเสนอราคา', (q) => [
        strip(chip(ctx, q.company_id), h('b', null, q.doc_no)),
        job(q),
        q.date_label || fmt.date(q.doc_date),
        money(q.total),
        h('span', { 'data-status-row': q.id }, badge(q.status)),
        actions(ctx, q),
      ], q => [issuer(ctx, q.company_id)]);
    }
  }
  const filters = strip(
    companySelect(ctx.companies, { label: 'กรองบริษัท', onChange: (e) => {
      code = e.target.value;
      draw();
    } }).select,
    !drafts
      ? picker('กรองสถานะ', [['', ctx.outcomes ? 'ทุกผลของใบเสนอราคา' : ctx.overview ? 'ทุกสถานะที่เสนอราคาแล้ว' : 'ทุกสถานะ'], ...Object.entries(STATUS).filter(([key]) => !ctx.overview || (key !== 'draft' && (ctx.outcomes || key !== 'cancelled')))], (e) => {
          status = e.target.value;
          draw();
        })
      : null,
    search('ค้นหาเลขที่ งาน ลูกค้า บริษัท หรือสถานะ', (e) => {
          term = e.target.value.trim().toLowerCase();
          draw();
        }),
  );
  filters.classList.add('filter-bar');
  draw();
  return box('qw-content',
    heading(TITLES[mode], drafts ? 'เลือกฉบับร่างเพื่อกลับไปทำต่อ' : 'ค้นหาเอกสาร เปิดดูตัวอย่าง และติดตามสถานะ',
      can('write') ? link('สร้างใบเสนอราคา', 'create', 'primary') : null, link('ถังขยะ', 'trash')),
    box('card qw-inside', ctx.year.control,filters,summary,host));

}
function requestState(r, quotes, waiting) {
  const linked = quotes.filter((q) => q.request_id === r.id);
  const drafts = linked.filter((q) => q.status === 'draft'),
    finished = linked.filter((q) => q.status !== 'draft');
  const open = waiting ?? (!r.status && !r.done && !linked.length);
  const label =
    finished.length || r.done
      ? 'ทำแล้ว'
      : drafts.length && !r.status
        ? 'มีฉบับร่าง ' + drafts.length + ' ฉบับ · ยังไม่เสร็จ'
        : r.status || 'รอทำ';
  return { linked, drafts, finished, open, label };
}
async function fromRequest(ctx, r, quotes) {
  if (r.sheet_received_at && !r.sheet_opened_at) {
    await run(sb.from(REQUEST).update({sheet_opened_at:new Date().toISOString()}).eq('id',r.id).is('sheet_opened_at',null));
  }
  const existing = quotes.find(
    (q) => q.status === 'draft' && txt(nameOf(q)).toLowerCase() === txt(r.customer).toLowerCase(),
  );
  if (
    existing &&
    (await confirmBox('ลูกค้ามีฉบับร่าง ' + existing.doc_no + ' เปิดร่างเดิมต่อหรือไม่?', {
      okText: 'เปิดร่างเดิม',
      cancelText: 'สร้างใบใหม่',
    }))
  ) {
    ctx.navigate('quotation/create/edit/' + existing.id);
    return;
  }
  ctx.navigate('quotation/create/request/' + encodeURIComponent(r.id));
}
function requestList(ctx, requests, quotes, waiting) {
  let showDone = false,
    term = '';
  const host = box('qw-results'),
    count = note('');
  const openIds = new Set(waiting.map(r => r.id));
  const rows = requests.map((r) => ({ ...r, state: requestState(r, quotes, openIds.has(r.id)) }));
  async function mark(r, done) {
    if (
      !(await confirmBox(
        done ? 'ทำคำขอนี้เรียบร้อยด้วยวิธีอื่นแล้วใช่หรือไม่?' : 'ยกเลิกเครื่องหมายทำแล้วหรือไม่?',
        { okText: done ? 'ทำเครื่องหมายว่าทำแล้ว' : 'ยกเลิกเครื่องหมาย', cancelText: 'ปิด' },
      ))
    )
      return;
    ensureRow(
      await run(
        sb
          .from(REQUEST)
          .update({ done, done_at: done ? new Date().toISOString() : null })
          .eq('id', r.id)
          .eq('updated_at', r.updated_at)
          .select('id'),
      ),
    );
    toast(done ? 'ทำเครื่องหมายว่าทำแล้ว' : 'ยกเลิกเครื่องหมายทำแล้ว');
    documentListsChanged('quotation');
    ctx.refresh();
  }
  async function finish(r) {
    const ids = r.state.drafts.map((q) => q.id);
    if (!(await confirmBox('ยืนยันว่าทำใบเสนอราคา ' + ids.length + ' ฉบับของคำขอนี้เสร็จแล้วหรือไม่?', { okText: 'ทำเสร็จแล้ว' }))) return;
    const changed = await run(
      sb
        .from(QT)
        .update({ status: 'ready' })
        .in('id', ids)
        .eq('request_id', r.id)
        .eq('status', 'draft')
        .is('deleted_at', null)
        .select('id'),
    );
    toast('เปลี่ยนสถานะ ' + changed.length + ' / ' + ids.length + ' ฉบับ');
    if (changed.length) documentListsChanged('quotation');
    ctx.refresh();
  }
  function draw() {
    const list = rows.filter(
      (r) =>
        (showDone || r.state.open) &&
        [r.id, r.customer, r.product, r.spec, r.contact, r.note, r.fiscal_year, r.mode]
          .join(' ')
          .toLowerCase()
          .includes(term),
    );
    count.textContent =
      'รอทำ ' + rows.filter((r) => r.state.open).length + ' · ทั้งหมด ' + rows.length + ' รายการ';
    paged(
      host,
      [
        'สินค้า / ข้อกำหนด',
        'ลูกค้า / ผู้ติดต่อ',
        'จำนวน',
        'งบประมาณ',
        'ปีงบ',
        'รูปแบบ',
        'กำหนดส่ง',
        'สถานะ',
        'จัดการ',
      ],
      list,
      // say why the list is empty, and what to do next
      !rows.length ? 'ยังไม่มีคำขอใบเสนอราคา · เริ่มใบใหม่ได้ที่เมนู “สร้างใบเสนอราคา”'
        : !term && !showDone ? 'ไม่มีคำขอที่รอทำ · เลือก “แสดงรายการที่เสร็จแล้วด้วย” เพื่อดูคำขอที่ทำแล้ว'
        : 'ไม่มีคำขอที่ตรงกับคำค้น',
      (r) => {
        const st = r.state;
        const ops =
          st.drafts.length && !st.finished.length && !r.done && !r.status
            ? strip(
                link('แก้ไขร่าง', 'create', 'primary', 'edit', st.drafts[0].id),
                btn('ทำเสร็จแล้ว', () => finish(r)),
              )
            : strip(
                btn(st.open ? 'สร้างใบจากคำขอ' : 'สร้างใบเพิ่ม', () => fromRequest(ctx, r, quotes), 'primary'),
                st.open
                  ? btn('ทำแล้ว', () => mark(r, true))
                  : r.done
                    ? btn('ยกเลิกทำแล้ว', () => mark(r, false))
                    : null,
              );
        return [
          box('qw-job', h('b', null, r.product || '—'), st.open && r.sheet_received_at && !r.sheet_opened_at ? h('small',{class:'qw-new'},'ใหม่') : null, note(r.spec || '')),
          box('qw-job', r.customer || '—', note(r.contact || '')),
          r.qty || '—',
          r.budget || '—',
          r.fiscal_year || '—',
          r.mode || '—',
          r.due || '—',
          box('qw-job', st.label, st.linked.length
            ? box('qw-stack', ...st.linked.map(q => strip(chip(ctx, q.company_id), note(q.doc_no))))
            : note(r.quote_no || '')),
          can('write') ? ops : '—',
        ];
      },
      r => r.state.linked.map(q => issuer(ctx, q.company_id)),
    );
  }
  const toggle = btn('แสดงรายการที่เสร็จแล้วด้วย', (e) => {
    showDone = !showDone;
    e.currentTarget.textContent = showDone ? 'ซ่อนรายการที่เสร็จแล้ว' : 'แสดงรายการที่เสร็จแล้วด้วย';
    draw();
  });
  draw();
  return panel(
    'รายการคำขอ',
    null,
    box(
      'card-body qw-inside',
      strip(
        search('ค้นหาคำขอ', (e) => {
          term = e.target.value.trim().toLowerCase();
          draw();
        }),
        toggle,
        count,
      ),
      host,
    ),
  );
}

async function trashPage(ctx) {
  const [quotes, customers, products] = await Promise.all([
    allQuotes('trash', ctx.year),
    ...['erp_customers', 'erp_products'].map((t) =>
      all(() =>
        sb
          .from(t)
          .select('id,name,deleted_at,updated_at')
          .not('deleted_at', 'is', null)
          .order('deleted_at', { ascending: false })
          .order('id'),
      ),
    ),
  ]);
  async function change(table, r, purge) {
    if (
      !(await confirmBox((purge ? 'ลบถาวร ' : 'กู้คืน ') + (r.doc_no || r.name) + ' หรือไม่?', { okText: purge ? 'ลบถาวร' : 'กู้คืน', danger: purge }))
    )
      return;
    const query = purge ? sb.from(table).delete() : sb.from(table).update({ deleted_at: null, active: true });
    ensureRow(
      await run(query.eq('id', r.id).eq('updated_at', r.updated_at).not('deleted_at', 'is', null).select('id')),
    );
    if (table === QT) documentListsChanged('quotation');
    else lookup.clear(table === 'erp_customers' ? 'customers' : 'products');
    toast(purge ? 'ลบถาวรแล้ว' : 'กู้คืนแล้ว');
    ctx.refresh();
  }
  const host = box('qw-content',ctx.year.control,note(documentSummary(quotes,ctx.year.total)));
  for (const [title, table, rows] of [
    ['ใบเสนอราคาในถังขยะ', QT, quotes],
    ['ลูกค้าในถังขยะ', 'erp_customers', customers],
    ['สินค้าในถังขยะ', 'erp_products', products],
  ]) {
    const out = box('qw-results');
    paged(out, ['รายการ', 'วันที่ลบ', 'จัดการ'], rows, 'ไม่มีรายการในถังขยะ', (r) => [
      table === QT ? strip(chip(ctx, r.company_id), h('b', null, r.doc_no), h('span', null, nameOf(r))) : r.name,
      fmt.dateTime(r.deleted_at),
      can('delete')
        ? strip(
            btn('กู้คืน', () => (table === QT ? trash(ctx, [r], false) : change(table, r, false))),
            table !== QT || r.status === 'draft' ? btn('ลบถาวร', () => change(table, r, true), 'danger') : null,
          )
        : '—',
    ], r => table === QT ? [issuer(ctx, r.company_id)] : []);
    host.append(panel(title, null, out));
  }
  return host;
}
const syncErrors = {
  config:'ให้ผู้ดูแลตั้งค่าชีทและบัญชี Google', google_denied:'ให้ผู้ดูแลตรวจสิทธิ์บัญชี Google ที่อ่านชีท',
  google_export:'ให้ผู้ดูแลตรวจชื่อแท็บและการเชื่อมต่อ Google', headers:'ให้ผู้ดูแลตรวจหัวคอลัมน์ทั้ง 12 ช่อง',
  format:'ให้ผู้ดูแลตรวจรูปแบบ CSV', identity:'ให้ผู้ดูแลตรวจ ID ซ้ำและลำดับแถวเดิม',
  limit:'ให้ผู้ดูแลตรวจขนาดชีท', drop:'จำนวนแถวลดลงมาก ให้ผู้ดูแลตรวจว่าเลือกแท็บถูกต้อง',
  permission:'ตรวจสิทธิ์เมนูคำขอใบเสนอราคา', session:'เข้าสู่ระบบอีกครั้ง', timeout:'ลองดึงอีกครั้งในอีกสักครู่',
};
async function mountPage(root, route, page) {
  root.classList.add('qw');
  let revision = 0;
  const ctx = { ...route, root, printCompany: companyForPreview(sb.storage), refresh: load };
  let autoChecked=false, syncMessage='', syncedBatch=null;
  async function syncRequests(seq) {
    const {data,error}=await sb.functions.invoke('erp-request-sync',{body:{}});
    if (revision!==seq) return;
    let code=data?.error;
    if (error) {
      try { code=(await error.context.json()).error; } catch { code='connection'; }
    }
    syncedBatch=code || data?.throttled ? null : data?.batch_at;
    syncMessage=code ? 'ดึงไม่สำเร็จ · '+(syncErrors[code] || 'ให้ผู้ดูแลตรวจบริการดึงคำขอ')
      : data?.throttled ? 'เพิ่งตรวจคำขอไป กรุณาเว้น 90 วินาทีก่อนดึงอีกครั้ง'
      : '';
    if (data?.added || data?.updated) documentListsChanged('quotation');
    await load();
  }
  async function load() {
    const seq = ++revision;
    root.replaceChildren();
    loadingBox(root);
    try {
      ctx.companies = await run(sb.from('erp_company').select('*').order('id'));
      ctx.overview = page === 'quotes' ? overviewPeriod(ctx.params) : null;
      ctx.outcomes = ctx.overview && ctx.params[0] === 'outcomes';
      if (!ctx.overview && ['quotes','trash','drafts'].includes(page))ctx.year=await documentYear('quotation/'+page,'quotation',{scope:page==='trash'?'trash':page==='drafts'?'draft':'live'});
      let body, newCount=0;
      if (page === 'create') body = await editor(ctx);
      else if (page === 'trash') body = await trashPage(ctx);
      else if (page === 'requests') {
        const [quotes, requests, waiting] = await Promise.all([
          allQuotes(page, ctx.year),
          allRequests(),
          all(() => selectWaitingQuotationRequests().order('id')),
        ]);
        if (syncedBatch) {
          const open=new Set(waiting.map(r=>r.id));
          newCount=requests.filter(r=>open.has(r.id) && !r.sheet_opened_at && Date.parse(r.sheet_received_at)===Date.parse(syncedBatch)).length;
        }
        body = requestList(ctx, requests, quotes, waiting);
      } else {
        let list;
        if (ctx.overview) {
          const { from, to } = ctx.overview;
          // Old imports can have a printed date label that differs from doc_date.
          const eligible = { apply: q => (ctx.outcomes ? q.neq('status','draft') : q.not('status', 'in', '(draft,cancelled)'))
            .or(`and(doc_date.gte.${from},doc_date.lt.${to}),date_label.not.is.null`) };
          list = (await allQuotes(page, eligible)).filter(row => {
            const date = documentDate(row);
            return date && date >= from && date < to;
          });
          ctx.year = { total: list.length, control: periodChip(ctx.overview, 'quotation/quotes', ctx.outcomes ? 'ไม่นับฉบับร่าง' : 'เฉพาะที่เสนอราคาแล้ว') };
        } else list = await allQuotes(page, ctx.year);
        body = quoteList(ctx, list, page);
      }
      if (revision === seq) {
        root.replaceChildren(body);
        if (page === 'requests') {
          const state=await sb.from('erp_request_sync_state').select('started_at,last_success,error_code,result').maybeSingle();
          if (revision!==seq) return;
          const last=state.data;
          const batchMessage=syncedBatch ? (newCount ? 'มีคำขอใหม่ '+newCount+' รายการ' : 'ตรวจแล้ว ไม่มีคำขอใหม่') : '';
          const sharedError=last?.error_code ? 'ดึงไม่สำเร็จ · '+(syncErrors[last.error_code] || 'ให้ผู้ดูแลตรวจบริการดึงคำขอ') : '';
          const summary=last?.result ? 'รอบล่าสุด · อัปเดต '+last.result.updated+' · คงเดิม '+last.result.unchanged+' · หายจากชีท '+last.result.missing : '';
          const message=sharedError || syncMessage || batchMessage || summary;
          root.prepend(heading(TITLES.requests, 'ข้อมูลจาก AppSheet · '+(last?.last_success ? 'ดึงล่าสุดเมื่อ '+fmt.dateTime(last.last_success) : 'ยังไม่มีเวลาดึงล่าสุด'),
            btn('ดึงคำขอใหม่', () => syncRequests(seq),'primary')), h('p',{role:'status',class:'qw-sync-status'},message));
          if (!autoChecked) {
            autoChecked=true;
            if (!last?.started_at || Date.now()-Date.parse(last.started_at)>=90000)
              void syncRequests(seq).catch(() => { if (revision===seq) toast('ดึงไม่สำเร็จ กรุณาลองอีกครั้ง','err'); });
          }
        }
        if (page === 'trash') root.prepend(heading(TITLES.trash, 'ตรวจและกู้คืนใบเสนอราคา ลูกค้า หรือสินค้าที่ลบ'));
      }
    } catch (e) {
      if (revision === seq) root.replaceChildren(loadFailed(errorText(e), load));
    }
  }
  await load();
  return () => {
    revision++;
    ctx.cleanup?.();
  };
}
export default {
  id: 'quotation',
  title: 'ใบเสนอราคา',
  icon: 'quote',
  order: 19,
  pages: [
    { id: 'dashboard', title: TITLES.quotes, redirect: 'quotation/quotes' },
    ...Object.entries(TITLES).map(([id, title]) => ({
      id,
      title,
      visible: id === 'create' ? () => can('write') : undefined,
      mount: (root, route) => mountPage(root, route, id),
    })),
    ...libraryPages(),
  ],
};

const blankLine = () => ({ name: '', qty: 1, unit: '', prices: {} });
const cents = (v) => Math.round(Number((100 * Number(v || 0)).toPrecision(14)));
const parsedNumber = (v) =>
  Number(
    txt(v)
      .replaceAll(',', '')
      .match(/[-+]?\d+(?:\.\d+)?/)?.[0] || 0,
  );
function quoteAmounts(lines, code, mode, rate, discount) {
  const gross = lines
    .filter((l) => txt(l.name))
    .reduce((sum, l) => sum + cents(Number(l.qty || 0) * Number(l.prices[code] || 0)), 0);
  const after = gross - cents(discount),
    tax = Math.round((after * rate) / (mode === 'inclusive' ? 100 + rate : 100)),
    net = mode === 'inclusive' ? after - tax : after;
  return { goods_amount: gross / 100, subtotal: net / 100, vat_amount: tax / 100, total: (net + tax) / 100 };
}
function lineFromDoc(l, code) {
  return {
    ...l.item_data,
    name: l.description,
    qty: l.qty,
    unit: l.unit || '',
    product_id: l.product_id,
    prices: { ...l.item_data?.prices, [code]: l.unit_price ?? '' },
  };
}
function expiry(date, days) {
  if (!date || days === '' || !Number.isInteger(Number(days))) return null;
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + Number(days));
  return d.toISOString().slice(0, 10);
}
async function editor(ctx) {
  if (!can('write')) return box('qw-empty', 'สิทธิ์ดูอย่างเดียว');
  const [type, id] = ctx.params;
  const [customers, products, counters, original, request] = await Promise.all([
    all(() =>
      sb
        .from('erp_customers')
        .select('id,name,address,phone,updated_at')
        .eq('active', true)
        .is('deleted_at', null)
        .order('name')
        .order('id'),
    ),
    all(() =>
      sb
        .from('erp_products')
        .select('id,name,description,unit,price')
        .eq('active', true)
        .is('deleted_at', null)
        .order('name')
        .order('id'),
    ),
    run(sb.from('erp_company_counters').select('company_id,yy,last_no').eq('kind', 'quotation')),
    type === 'edit' ? detail(id) : null,
    type === 'request' ? run(sb.from(REQUEST).select('*').eq('id', id).single()) : null,
  ]);
  if (request?.sheet_received_at && !request.sheet_opened_at && can('write')) {
    await run(sb.from(REQUEST).update({sheet_opened_at:new Date().toISOString()}).eq('id',request.id).is('sheet_opened_at',null));
  }
  if (original && (original.deleted_at || ['won', 'lost'].includes(original.status)))
    return box('qw-empty', 'สถานะเอกสารนี้แก้ไขไม่ได้');
  const companies = ctx.companies,
    source = original?.form_data || {},
    primary = original ? issuer(ctx, original.company_id) : null;
  const docs = new Map(),
    separate = new Map(),
    ids = new Map(),
    manual = new Map(),
    modes = new Map();
  const batch = original?.batch_id || crypto.randomUUID();
  const selected = new Set(
    original ? [primary.code] : request && /3|สาม|ทั้ง/.test(request.mode) ? ['SEI', 'BDS', 'SWE'] : ['SEI'],
  );
  let lines = original ? original.items.map((l) => lineFromDoc(l, primary.code)) : [blankLine()];
  if (original) {
    docs.set(primary.code, original);
    if (original.status === 'draft') {
      const list = await allQuotes('drafts');
      const siblings = list.filter(
        (q) =>
          q.id !== id && q.status === 'draft' && batchOf(q) === batchOf({ ...original, party: source.customer }),
      );
      for (const other of await Promise.all(siblings.map((q) => detail(q.id)))) {
        const c = issuer(ctx, other.company_id);
        if (docs.has(c.code)) continue;
        // Different line structures were edited independently. Leave those siblings intact.
        if (
          other.items.length !== lines.length ||
          other.items.some(
            (l, i) =>
              l.description !== lines[i].name ||
              Number(l.qty) !== Number(lines[i].qty) ||
              txt(l.unit) !== txt(lines[i].unit),
          )
        ) {
          separate.set(c.code, other);
          continue;
        }
        docs.set(c.code, other);
        selected.add(c.code);
        other.items.forEach((l, i) => (lines[i].prices[c.code] = l.unit_price ?? ''));
      }
    }
  }
  if (request) {
    const prices = Object.fromEntries(companies.map((c) => [c.code, parsedNumber(request.prices?.[c.code])]));
    if (!Object.values(prices).some(Boolean))
      for (const c of companies) prices[c.code] = parsedNumber(request.price);
    lines = [
      {
        name: [request.product, request.spec].filter(Boolean).join('\n'),
        qty: parsedNumber(request.qty) || 1,
        unit: 'ชุด',
        prices,
      },
    ];
  }
  if (!lines.length) lines = [blankLine()];
  for (const c of companies) {
    ids.set(c.code, docs.get(c.code)?.id || crypto.randomUUID());
    modes.set(c.code, docs.get(c.code)?.vat_mode || c.vat_mode || 'exclusive');
  }
  const customer = type === 'customer' ? customers.find((row) => row.id === id) : null;
  if (type === 'customer' && !customer) return box('card', 'ไม่พบลูกค้าที่เปิดใช้งาน ', link('กลับไปเลือกลูกค้า', 'library'));
  const data = {
    customerId: original?.customer_id || customer?.id || '',
    customer: source.customer ?? original?.customer?.name ?? request?.customer ?? customer?.name ?? '',
    address: source.address ?? original?.customer?.address ?? request?.address ?? customer?.address ?? '',
    phone: source.phone ?? original?.customer?.phone ?? customer?.phone ?? '',
    project: source.project ?? original?.title ?? '',
    date: original?.doc_date || fmt.today(),
    validity: source.validity ?? (original ? '' : '120'),
    delivery: source.delivery ?? (original ? '' : '90'),
    payment: source.payment ?? original?.terms ?? '',
    requestId: original?.request_id || request?.id || '',
  };
  let dirty = false,
    saving = false,
    discardOnLeave = false,
    base = [...selected][0],
    explicitMode = '',
    dragged = -1;
  const form = h('form', { class: 'qw-form' }),
    guard = (e) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
  // Leaving through a link with unsaved input: hold the click, ask in the app's own dialog, then go.
  let asking = false;
  const leave = async (e) => {
    const a = e.target.closest?.('a[href]');
    if (!dirty || !a || a.target === '_blank' || a.hasAttribute('download') || a.href === location.href) return;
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
    discardOnLeave = true;
    dirty = false;
    location.href = a.href;
  };
  window.addEventListener('beforeunload', guard);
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
    if (ok) { discardOnLeave = true; dirty = false; }
    return ok;
  });
  // Local draft: typed input survives a reload or an expired login on this computer (this user only; cleared on save).
  const draft = formDraft('quotation', [type || 'new', id || ''].join(':'));
  let draftVersion = original?.updated_at || null;
  if (docs.size > 1) {
    const versions = [...docs.values()].map(doc => [doc.id, doc.updated_at]);
    draftVersion = JSON.stringify(versions.sort(([a], [b]) => a.localeCompare(b)));
  }
  let draftTimer = 0;
  const keepDraft = () => {
    if (dirty && !saving)
      draft.write(
        { data, lines, selected: [...selected], modes: [...modes], manual: [...manual], markups: [...markups], base, explicitMode },
        draftVersion,
      );
  };
  window.addEventListener('pagehide', keepDraft);
  ctx.cleanup = () => {
    window.removeEventListener('beforeunload', guard);
    document.removeEventListener('click', leave, true);
    window.removeEventListener('pagehide', keepDraft);
    clearTimeout(draftTimer);
    if (discardOnLeave && !dirty) draft.drop();
  };
  const changed = () => {
    dirty = true;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(keepDraft, 700);
  };
  form.addEventListener('input', changed);
  const selectedCompanies = () => companies.filter((c) => selected.has(c.code));
  const amt = (c) =>
    quoteAmounts(
      lines,
      c.code,
      explicitMode || modes.get(c.code),
      Number(docs.get(c.code)?.vat_rate ?? c.vat_rate),
      Number(docs.get(c.code)?.discount || 0),
    );
  const errors = box('qw-error');
  errors.setAttribute('role', 'alert');
  const cards = box('qw-companies'),
    numbers = box('qw-number-grid'),
    summary = note('');
  const items = box('qw-lines'),
    assistant = box('qw-tools'),
    totals = box('qw-totals'),
    vat = strip();
  const markups = new Map(),
    customerIds = new Map(),
    fields = {};
  function nextNumber(c) {
    const yy = String((Number(fmt.today().slice(0, 4)) + 543) % 100).padStart(2, '0');
    const last = counters.find((x) => x.company_id === c.id && x.yy === yy)?.last_no ?? 0;
    return c.quote_prefix + yy + c.quote_separator + String(Number(last) + 1).padStart(3, '0');
  }
  function renderSelection() {
    const chosen = selectedCompanies();
    // more than one company: say what will happen, a first-time user cannot guess it
    summary.textContent = 'เลือกแล้ว ' + chosen.length + ' บริษัท' + (chosen.length > 1 ? ' · ออกใบเสนอราคาบริษัทละ 1 ใบ ใส่ราคาของแต่ละบริษัทได้ในรายการสินค้า' : '');
    cards.replaceChildren(
      ...companies.map((c) => {
        const on = selected.has(c.code),
          locked = c.code === primary?.code || separate.has(c.code);
        const b = btn(
          '',
          () => {
            if (locked) return;
            on ? selected.delete(c.code) : selected.add(c.code);
            changed();
            renderSelection();
          },
          'qw-issuer',
        );
        b.append(
          h('strong', null, companyDot(), c.code),
          note(c.name),
          h(
            'span',
            null,
            separate.has(c.code) ? 'รายการต่างจากชุดนี้ · แก้แยก' : on ? [icon('check'), ' เลือกแล้ว'] : 'เลือกบริษัท',
          ),
        );
        b.setAttribute('aria-pressed', String(on));
        b.disabled = locked;
        return colourCompanyElement(b, c);
      }),
    );
    numbers.replaceChildren(
      ...chosen.map((c) =>
        field(
          'เลขที่ ' + c.code + (docs.get(c.code)?.doc_no ? ' · เว้นว่าง = ใช้เลขเดิม' : ' · เว้นว่าง = รันอัตโนมัติ'),
          h('input', {
            value: manual.get(c.code) ?? '',
            placeholder: docs.get(c.code)?.doc_no || nextNumber(c),
            maxLength: 100,
            oninput: (e) => manual.set(c.code, e.target.value),
          }),
        ),
      ),
    );
    if (!selected.has(base)) base = chosen[0]?.code;
    renderAssistant();
    renderLines();
    renderVat();
    renderTotals();
  }
  function renderAssistant() {
    const chosen = selectedCompanies();
    if (chosen.length < 2) {
      assistant.replaceChildren();
      return;
    }
    assistant.replaceChildren(
      h('b', null, 'ช่วยคำนวณราคาหลายบริษัท'),
      field(
        'บริษัทหลัก',
        picker(
          'บริษัทหลัก',
          chosen.map((c) => [c.code, c.code]),
          (e) => {
            base = e.target.value;
            renderAssistant();
          },
          base,
        ),
      ),
    );
    const others = chosen.filter((c) => c.code !== base);
    others.forEach((c, i) => {
      const key = base + '/' + c.code;
      if (!markups.has(key)) markups.set(key, 7 + 2 * i);
      assistant.append(
        field(
          c.code + ' เพิ่ม (%)',
          h('input', {
            type: 'number',
            min: 0,
            step: 'any',
            value: markups.get(key),
            oninput: (e) => markups.set(key, Number(e.target.value)),
          }),
        ),
      );
    });
    assistant.append(
      btn('คำนวณราคาบริษัทอื่น', () => {
        for (const l of lines)
          for (const c of others) {
            const pct = markups.get(base + '/' + c.code);
            if (pct > 0 && Number(l.prices[base]) > 0)
              l.prices[c.code] = cents(Number(l.prices[base]) * (1 + pct / 100)) / 100;
          }
        changed();
        renderLines();
        renderTotals();
      }),
    );
  }
  function renderTotals() {
    totals.replaceChildren(
      ...selectedCompanies().map((c) => {
        const a = amt(c);
        return cardPeek(box(
          'qw-total',
          chip(ctx, c.id),
          h('strong', null, money(a.total) + ' บาท'),
          note('ก่อน VAT ' + money(a.subtotal) + ' · VAT ' + money(a.vat_amount)),
        ), () => ({ title:'ยอดใบเสนอราคา · '+(c.name || c.code), value:money(a.total)+' บาท',
          detail:'ยอดของบริษัทนี้ตามรายการในใบเสนอราคา', facts:[['ก่อน VAT',money(a.subtotal)],['VAT',money(a.vat_amount)]] }));
      }),
    );
  }
  function renderVat() {
    const resolved = new Set(selectedCompanies().map((c) => explicitMode || modes.get(c.code)));
    vat.replaceChildren(
      ...[
        ['inclusive', 'ราคารวม VAT แล้ว'],
        ['exclusive', 'บวก VAT ต่างหาก'],
      ].map(([mode, label]) =>
        h(
          'label',
          { class: 'qw-radio' },
          h('input', {
            type: 'radio',
            name: 'qw-vat',
            checked: resolved.size === 1 && resolved.has(mode),
            onchange: () => {
              explicitMode = mode;
              changed();
              renderTotals();
            },
          }),
          label,
        ),
      ),
    );
    if (resolved.size > 1) vat.append(note('ใช้โหมด VAT ตามแต่ละบริษัท'));
  }
  function move(i, j) {
    if (j < 0 || j >= lines.length || i === j) return;
    lines.splice(j, 0, lines.splice(i, 1)[0]);
    changed();
    renderLines();
  }
  function renderLines() {
    const chosen = selectedCompanies();
    items.replaceChildren(
      ...lines.map((l, i) => {
        const numberInput = (label, value, set) =>
          field(
            label,
            h('input', {
              type: 'number',
              'aria-label': label + ' รายการ ' + (i + 1),
              step: 'any',
              value,
              min: 0,
              oninput: (e) => {
                set(e.target.value);
                renderTotals();
              },
            }),
          );
        const row = box(
          'qw-line',
          box(
            'qw-line-name',
            field(
              'รายการ ' + (l.no || i + 1),
              h('textarea', {
                rows: 2,
                value: l.name,
                'aria-label': 'รายการ ' + (i + 1),
                oninput: (e) => {
                  l.name = e.target.value;
                  renderTotals();
                },
              }),
            ),
            field(
              'เลือกสินค้า',
              picker(
                'เลือกสินค้า รายการ ' + (i + 1),
                [['', '— เลือกจากทะเบียน —'], ...products.map((p) => [p.id, p.name])],
                (e) => {
                  const p = products.find((p) => p.id === e.target.value);
                  if (!p) return;
                  l.name = p.name;
                  l.unit = p.unit;
                  l.product_id = p.id;
                  for (const c of chosen) if (!Number(l.prices[c.code])) l.prices[c.code] = p.price;
                  changed();
                  renderLines();
                  renderTotals();
                },
                l.product_id || '',
              ),
            ),
          ),
          numberInput('จำนวน', l.qty, (v) => (l.qty = v)),
          field('หน่วย', h('input', { value: l.unit, oninput: (e) => (l.unit = e.target.value) })),
          box(
            'qw-prices',
            ...chosen.map((c) => {
              const price = numberInput('ราคา ' + c.code, l.prices[c.code] ?? '', (v) => (l.prices[c.code] = v));
              price.classList.add('company-price');
              return colourCompanyElement(price, c);
            }),
          ),
          strip(
            Object.assign(btn(icon('sort-up'), () => move(i, i - 1)), { title: 'เลื่อนขึ้น', ariaLabel: 'เลื่อนขึ้น' }),
            Object.assign(btn(icon('sort-down'), () => move(i, i + 1)), { title: 'เลื่อนลง', ariaLabel: 'เลื่อนลง' }),
            btn(
              'ลบรายการ',
              () => {
                lines.splice(i, 1);
                changed();
                renderLines();
                renderTotals();
              },
              'danger',
            ),
          ),
        );
        row.addEventListener('keydown', (e) => {
          if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
            e.preventDefault();
            move(i, i + (e.key === 'ArrowUp' ? -1 : 1));
          }
        });
        const handle = h('span', { class: 'qw-grip', draggable: true, title: 'ลากเพื่อเลื่อนรายการ' }, '⠿');
        handle.addEventListener('dragstart', () => (dragged = i));
        row.prepend(handle);
        row.addEventListener('dragover', (e) => e.preventDefault());
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          if (dragged >= 0) move(dragged, i);
          dragged = -1;
        });
        handle.addEventListener('dragend', () => (dragged = -1));
        return row;
      }),
    );
  }
  const quick = picker(
    'เลือกลูกค้าที่บันทึกไว้',
    [['', '— เลือกลูกค้าเพื่อกรอกอัตโนมัติ —'], ...customers.map((c) => [c.id, c.name])],
    (e) => {
      data.customerId = e.target.value;
      const cust = customers.find((c) => c.id === data.customerId);
      if (cust) {
        for (const [a, b] of [
          ['customer', 'name'],
          ['address', 'address'],
          ['phone', 'phone'],
        ])
          fields[a].value = data[a] = cust[b] || '';
      }
      changed();
    },
    data.customerId,
  );
  async function remember() {
    const name = txt(data.customer),
      address = txt(data.address),
      phone = txt(data.phone);
    if (!name) throw new Error('กรุณากรอกชื่อลูกค้า');
    const matching =
      customers.find((r) => r.id === data.customerId) ||
      customers.find((r) => r.name === name && txt(r.address) === address);
    let result;
    if (data.customerId && !customers.some((r) => r.id === data.customerId))
      throw new Error('ลูกค้าที่เลือกไม่พร้อมใช้งาน กรุณาเลือกจากทะเบียนอีกครั้ง');
    if (matching) {
      data.customerId = matching.id;
      quick.value = matching.id;
      if (name === matching.name && address === txt(matching.address) && (!phone || phone === txt(matching.phone)))
        return;
      const saved = await run(
        sb
          .from('erp_customers')
          .update({ name, address, phone: phone || matching.phone })
          .eq('id', matching.id)
          .eq('updated_at', matching.updated_at)
          .select('id,name,address,phone,updated_at'),
      );
      ensureRow(saved);
      result = saved[0];
      Object.assign(matching, result);
    } else {
      const key = JSON.stringify([name, address, phone]);
      if (!customerIds.has(key)) customerIds.set(key, crypto.randomUUID());
      const id = customerIds.get(key);
      const created = await run(
        sb
          .from('erp_customers')
          .upsert({ id, name, address, phone }, { onConflict: 'id', ignoreDuplicates: true })
          .select('id,name,address,phone,updated_at'),
      );
      result =
        created[0] ||
        (await run(sb.from('erp_customers').select('id,name,address,phone,updated_at').eq('id', id).single()));
      if (result.name !== name || txt(result.address) !== address)
        throw new Error('ข้อมูลลูกค้าเปลี่ยนไปแล้ว กรุณาโหลดทะเบียนล่าสุด');
      customers.push(result);
      quick.append(option(result.id, result.name));
    }
    data.customerId = result.id;
    quick.value = result.id;
    lookup.clear('customers');
  }
  function editField(key, label, opts = {}) {
    const tag = opts.rows ? 'textarea' : 'input';
    fields[key] = h(tag, { ...opts, name: key, value: data[key], oninput: (e) => (data[key] = e.target.value) });
    return field(label, fields[key], ['customer', 'address', 'project'].includes(key));
  }
  function payload(c, status) {
    const old = docs.get(c.code),
      rate = Number(old?.vat_rate ?? c.vat_rate),
      mode = explicitMode || modes.get(c.code);
    const rows = lines
      .filter((l) => txt(l.name))
      .map((l, i) => {
        const qty = Number(l.qty || 0),
          price = Number(l.prices[c.code] || 0);
        const item = {
          ...l,
          qty,
          prices: Object.fromEntries(Object.entries(l.prices).map(([k, v]) => [k, Number(v || 0)])),
        };
        if (qty || Object.values(item.prices).some(Boolean)) delete item.isTitle;
        return {
          line_no: i + 1,
          description: txt(l.name),
          qty,
          unit: l.unit,
          unit_price: price,
          amount: cents(qty * price) / 100,
          product_id: l.product_id || null,
          item_data: item,
        };
      });
    const formData = {
      ...old?.form_data,
      ...data,
      customer: txt(data.customer),
      companies: [c.code],
      vatMode: mode,
      dateFromDocument: true,
    };
    const header = {
      company_id: c.id,
      customer_id: data.customerId || null,
      doc_date: data.date,
      valid_until: expiry(data.date, data.validity) ?? old?.valid_until ?? null,
      title: data.project,
      request_id: data.requestId || null,
      batch_id: batch,
      status,
      vat_mode: mode,
      vat_rate: rate,
      discount: Number(old?.discount || 0),
      terms: data.payment,
      note: old?.note || '',
      form_data: formData,
      manual_number: txt(manual.get(c.code)) || null,
    };
    return { id: ids.get(c.code), header, items: rows, expected_updated_at: old?.updated_at || null };
  }
  function validate(final) {
    errors.textContent = '';
    if (!form.reportValidity()) return false;
    if (!selected.size) throw new Error('กรุณาเลือกบริษัทอย่างน้อย 1 บริษัท');
    if (!txt(data.customer)) throw new Error('กรุณากรอกชื่อลูกค้า');
    if (lines.some((l) => !txt(l.name) && (Object.values(l.prices).some(Number) || l.product_id)))
      throw new Error('กรุณากรอกชื่อรายการที่มีราคา');
    if (final && !lines.some((l) => txt(l.name))) throw new Error('กรุณาใส่รายการสินค้าอย่างน้อย 1 รายการ');
    return true;
  }
  async function save(packets, isDraft) {
    if (saving) return;
    saving = true;
    form.inert = true;
    savingNote(form, true);
    try {
      // Resolve the free-text customer once so the saved quote can feed projects and invoices.
      // The master and documents have separate RPCs: keep the selected master id on any retry.
      if (!data.customerId) {
        await remember();
        for (const p of packets) {
          p.header.customer_id = data.customerId;
          p.header.form_data.customerId = data.customerId;
        }
      }
      const result = await run(sb.rpc('erp_save_quotation_batch', { p_documents: packets }));
      documentListsChanged('quotation');
      if (!Array.isArray(result) || result.length !== packets.length)
        throw new Error('ยังไม่ได้รับผลครบทุกบริษัท กรุณาตรวจรายการก่อนลองอีกครั้ง');
      dirty = false;
      clearTimeout(draftTimer);
      draft.drop();
      let warning = '';
      try {
        await remember();
      } catch (e) {
        warning = ' · สมุดลูกค้า ' + errorText(e);
      }
      toast('บันทึกแล้ว ' + result.map((d) => d.doc_no).join(' · ') + warning, warning ? 'info' : 'ok');
      if (ctx.root.isConnected) ctx.navigate('quotation/' + (isDraft ? 'drafts' : 'quotes'));
    } finally {
      saving = false;
      form.inert = false;
      savingNote(form, false);
    }
  }
  async function submit(isDraft, opener) {
    try {
      if (!validate(!isDraft)) return;
      if (
        [...docs.values()].some(
          (d) => selected.has(issuer(ctx, d.company_id).code) && (d.subtotal == null || d.vat_amount == null),
        ) &&
        !(await confirmBox(
          'ยอดก่อนภาษีหรือ VAT ในต้นฉบับไม่ครบ การบันทึกครั้งนี้จะคิดยอดใหม่จากรายการที่แสดง ต้องการบันทึกหรือไม่?',
          { okText: 'บันทึก' },
        ))
      )
        return;
      const chosen = selectedCompanies(),
        packets = chosen.map((c) =>
          payload(
            c,
            isDraft
              ? 'draft'
              : docs.get(c.code)?.status === 'draft'
                ? 'ready'
                : docs.get(c.code)?.status || 'ready',
          ),
        );
      if (isDraft) {
        await save(packets, true);
        return;
      }
      if (
        chosen.every((c) => amt(c).total <= 0) &&
        !(await confirmBox('ยอดรวมทุกบริษัทเป็น 0 บาท ต้องการดูตัวอย่างต่อหรือไม่?', { okText: 'ดูตัวอย่างต่อ' }))
      )
        return;
      const previews = packets.map((p, i) => ({
        company: chosen[i],
        document: {
          ...p.header,
          ...amt(chosen[i]),
          id: docs.get(chosen[i].code)?.id,
          doc_no: p.header.manual_number || docs.get(chosen[i].code)?.doc_no || nextNumber(chosen[i]),
        },
        items: p.items,
        provisional: !docs.has(chosen[i].code) && !p.header.manual_number,
      }));
      await preview(ctx, previews, opener, {
        label: original ? 'บันทึกการแก้ไข' : 'สร้างใบเสนอราคา',
        apply: () => save(packets, false),
      });
    } catch (e) {
      errors.textContent = errorText(e);
      errors.scrollIntoView({ block: 'nearest' });
    }
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit(false, e.submitter);
  });
  // A draft left by a reload or an expired login comes back, with a line that says so and a way to drop it.
  const kept = draft.read(draftVersion);
  let restored = null;
  if (kept?.state?.data && Array.isArray(kept.state.lines) && kept.state.lines.length) {
    const st = kept.state,
      codes = new Set(companies.map((c) => c.code));
    Object.assign(data, st.data);
    lines = st.lines.map((l) => ({ ...blankLine(), ...l, prices: { ...(l.prices || {}) } }));
    const pick = (st.selected || []).filter((c) => codes.has(c) && !separate.has(c));
    if (pick.length) {
      selected.clear();
      pick.forEach((c) => selected.add(c));
      if (primary) selected.add(primary.code);
    }
    for (const [c, v] of st.modes || []) if (codes.has(c)) modes.set(c, v);
    for (const [c, v] of st.manual || []) if (codes.has(c)) manual.set(c, v);
    for (const [k, v] of st.markups || []) markups.set(k, v);
    base = selected.has(st.base) ? st.base : [...selected][0];
    explicitMode = st.explicitMode || '';
    dirty = true;
    restored = box(
      'alert info qw-restored',
      h('span', null, 'กู้คืนข้อมูลที่กรอกค้างไว้แล้ว (บันทึกอัตโนมัติบนเครื่องนี้เมื่อ ' + fmt.dateTime(new Date(kept.at).toISOString()) + ') ตรวจแล้วกดบันทึกเพื่อเก็บเข้าระบบ'),
      btn('ทิ้งข้อมูลที่กู้คืน', async () => {
        dirty = false;
        draft.drop();
        await ctx.refresh();
      }),
    );
  }
  form.append(
    heading(original ? 'แก้ไขใบเสนอราคา' : TITLES.create, 'เลือกบริษัท กรอกข้อมูลลูกค้า แล้วตรวจรายการก่อนออกใบเสนอราคา'),
    ...(restored ? [restored] : []),
    panel(
      'บริษัทผู้ออกใบเสนอราคา',
      strip(
        btn('เลือกทั้งหมด', () => {
          companies.filter((c) => !separate.has(c.code)).forEach((c) => selected.add(c.code));
          changed();
          renderSelection();
        }),
        btn('ล้าง', () => {
          selected.clear();
          if (primary) selected.add(primary.code);
          changed();
          renderSelection();
        }),
      ),
      box('card-body qw-inside', summary, cards, numbers),
    ),
    panel(
      'ข้อมูลลูกค้าและเงื่อนไข',
      null,
      box(
        'qw-fields',
        field('เลือกลูกค้าที่บันทึกไว้', quick, true),
        btn('บันทึกลูกค้าลงทะเบียน', async () => {
          await remember();
          toast('บันทึกข้อมูลลูกค้าแล้ว');
        }),
        editField('customer', 'ชื่อลูกค้า', { required: true }),
        editField('address', 'ที่อยู่', { rows: 2 }),
        editField('phone', 'โทรศัพท์ลูกค้า'),
        editField('project', 'ชื่อโครงการ'),
        editField('date', 'วันที่', { type: 'date', required: true }),
        editField('validity', 'วันยืนราคา', { type: 'number', min: 0 }),
        editField('delivery', 'วันส่งมอบ', { type: 'number', min: 0 }),
        editField('payment', 'เงื่อนไขชำระเงิน'),
      ),
    ),
    panel(
      'รายการสินค้าและบริการ',
      btn([icon('plus'), 'เพิ่มรายการ'], () => {
        if (lines.length >= 300) throw new Error('รองรับไม่เกิน 300 รายการ');
        lines.push(blankLine());
        changed();
        renderLines();
      }),
      box('card-body qw-inside', assistant, items, vat, totals),
    ),
    errors,
    box(
      'action-bar qw-savebar',
      btn('บันทึกร่าง', () => submit(true)),
      h('button', { class: 'btn qw-btn primary', type: 'submit' }, 'พรีวิวใบเสนอราคา'),
    ),
  );
  renderSelection();
  return form;
}
