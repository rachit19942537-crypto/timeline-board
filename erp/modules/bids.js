// Bidding records ("งานประมูล", menu group โครงการ): the old bidding dashboard inside the ERP.
// Two pages on one menu entry: bids/analysis (which of our companies won what) and bids/list (the master copy:
// add, edit, trash, start a project from a won job). The rules for text, years and totals are in erp/bids-data.js.
import { sb, h, icon, fmt, can, toast, dbError, pageHeader, dataTable, openForm, confirmBox, statusBadge, lookup, round2 } from '../core.js';
import { loadFailed } from './module-layout.js';
import { chartCard } from '../charts.js';
import { plainMoney } from '../exec-data.js';
import { companyColours, companyChip } from '../company-colour.js';
import { documentListsChanged } from '../document-lists.js';
import { tidy, norm, splitYear, yearLabel, yearOptions, deptOptions, filterBids, summarise, millions, RESULTS, RESULT_LABEL, toCsv } from '../bids-data.js';
import { openProjectForm } from './projects.js';

const MAX_MONEY = 99999999999999.99; // numeric(16,2)
const FIELDS = 'id,fiscal_year_label,fiscal_year,budget_source,dept_code,dept_name,job_title,product,quantity,unit_price,total,winner,winner_company_id,runner_up,'
  + 'result,result_manual,bid_date,note,project_id,quotation_id,source_ref,created_at,updated_at,deleted_at,project:erp_projects(id,code,name)';
const RESULT_BADGE = Object.fromEntries(RESULTS.map((r) => [r.key, [r.label, r.tone]]));
const NO_WINNER = 'ไม่ระบุผู้ชนะ', NO_DEPT = 'ไม่ระบุกรม';

// The two filters are kept while the user moves between the two pages.
const view = { year: null, dept: null };

function ensureStyles() {
  if (document.getElementById('erp-bids-css')) return;
  document.head.appendChild(h('link', { id: 'erp-bids-css', rel: 'stylesheet', href: 'erp/modules/bids.css' }));
}

/* ============================================================ data */

async function readBids({ trash = false } = {}) {
  const rows = [];
  for (let from = 0; from < 20000; from += 1000) {
    let query = sb.from('erp_bids').select(FIELDS);
    query = trash ? query.not('deleted_at', 'is', null) : query.is('deleted_at', null);
    const { data, error } = await query.order('total', { ascending: false }).order('id').range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

async function readCompanies() {
  const { data, error } = await sb.from('erp_company').select('id,code,short_name,name,color').order('id');
  if (error) throw error;
  return data || [];
}

/** winner text → our company row, or null. Same rule as the database (code or exact name). */
function companyFinder(companies) {
  const byName = new Map();
  for (const c of companies) for (const name of [c.code, c.short_name, c.name]) if (norm(name) && !byName.has(norm(name))) byName.set(norm(name), c);
  return (name) => byName.get(norm(name)) || null;
}

const moneyCell = (v) => (v == null ? null : fmt.money(v));
const baht = (v) => plainMoney(Number(v) || 0);
const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
// replaceChildren() and append() write the word "null" for an empty slot: drop those first
const only = (...nodes) => nodes.flat().filter((node) => node != null && node !== false);

function winnerCell(name, find) {
  if (!name) return h('span', { class: 'dim' }, 'ยังไม่ระบุ');
  const ours = find(name);
  return ours ? companyChip(ours) : h('span', { class: 'bid-other' }, name);
}

/* ============================================================ shared page pieces */

function tabs(page) {
  const tab = (route, label, ico) => h('a', { class: 'tab' + (page === route ? ' active' : ''), href: '#/' + route, 'aria-current': page === route ? 'page' : null }, icon(ico, 'sm'), ' ', label);
  return h('nav', { class: 'tabs bid-tabs', 'aria-label': 'มุมมองงานประมูล' }, tab('bids/analysis', 'ภาพรวม', 'chart'), tab('bids/list', 'รายการและแก้ไข', 'edit'));
}

/** ปีงบ and กรม. Returns the bar; onChange() after a change (view is already updated). */
function filterBar(all, onChange, more = []) {
  const yearSel = h('select', { class: 'input', 'aria-label': 'ปีงบประมาณ' }, h('option', { value: 'all' }, `ทุกปีงบ (${all.length})`),
    yearOptions(all).map((o) => h('option', { value: 'y:' + o.value }, `${o.label} (${o.count})`)));
  const deptSel = h('select', { class: 'input', 'aria-label': 'กรม' }, h('option', { value: 'all' }, 'ทุกกรม'),
    deptOptions(all).map((o) => h('option', { value: 'd:' + o.value }, `${o.label} (${o.count})`)));
  // a filter that no longer has rows (the last job of a year was deleted) falls back to "all"
  if (view.year != null && ![...yearSel.options].some((o) => o.value === 'y:' + view.year)) view.year = null;
  if (view.dept != null && ![...deptSel.options].some((o) => o.value === 'd:' + view.dept)) view.dept = null;
  yearSel.value = view.year == null ? 'all' : 'y:' + view.year;
  deptSel.value = view.dept == null ? 'all' : 'd:' + view.dept;
  yearSel.addEventListener('change', () => { view.year = yearSel.value === 'all' ? null : yearSel.value.slice(2); onChange(); });
  deptSel.addEventListener('change', () => { view.dept = deptSel.value === 'all' ? null : deptSel.value.slice(2); onChange(); });
  const field = (label, control) => h('label', { class: 'bid-filter' }, h('span', null, label), control);
  return h('div', { class: 'filter-bar bid-filters' }, field('ปีงบประมาณ', yearSel), field('กรม', deptSel), more);
}

const viewWords = () => `${view.year == null ? 'ทุกปีงบ' : yearLabel(view.year)} · ${view.dept == null ? 'ทุกกรม' : 'กรม ' + (view.dept || NO_DEPT)}`;

function download(rows) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: `งานประมูล-${fmt.today()}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`ดาวน์โหลด ${rows.length} รายการแล้ว`, 'ok');
}

function noBids(el, onAdd) {
  el.append(h('div', { class: 'card empty' },
    h('div', { class: 'big' }, icon('inbox')), h('div', { class: 't' }, 'ยังไม่มีงานประมูลในระบบ'),
    h('div', null, can('write') ? 'เพิ่มงานทีละรายการได้ที่ปุ่มด้านล่าง ส่วนข้อมูลจากชีตเดิม ผู้ดูแลระบบเป็นผู้นำเข้าให้' : 'เมื่อมีการบันทึกงานประมูล รายการและกราฟจะแสดงที่นี่'),
    can('write') ? h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: onAdd }, icon('plus'), 'เพิ่มงานประมูล')) : null));
}

/* ============================================================ form */

async function saveLink(bid, patch) {
  const { data, error } = await sb.from('erp_bids').update(patch).eq('id', bid.id).eq('updated_at', bid.updated_at).select(FIELDS).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('ยังไม่ได้บันทึก: มีคนแก้ไขงานประมูลนี้ไปก่อน หรือคุณไม่มีสิทธิ์แก้ไข กรุณาปิดแล้วเปิดรายการใหม่');
  return data;
}

/**
 * "สร้างโครงการจากงานนี้": opens the ordinary project form filled from the bid. The project is saved by that form;
 * afterwards the bid only remembers which project it became.
 */
async function createProjectFromBid(bid, onLinked) {
  const origin = [yearLabel(bid.fiscal_year_label), bid.dept_code, bid.product, bid.winner ? 'บริษัทชนะ ' + bid.winner : ''].filter(Boolean).join(' · ');
  await openProjectForm(null, async (projectId) => {
    const saved = await saveLink(bid, { project_id: projectId });
    documentListsChanged('projects');
    toast('ผูกโครงการกับงานประมูลแล้ว', 'ok');
    await onLinked(saved);
  }, { name: bid.job_title, contract_value: bid.total, company_id: bid.winner_company_id, note: 'ที่มา: งานประมูล ' + origin, title: 'สร้างโครงการจากงานประมูล' });
}

async function openBidForm(bid, { all, companies, onSaved }) {
  const isEdit = Boolean(bid), readOnly = !can('write');
  let projects = [], quotations = [];
  try {
    const [p, q] = await Promise.all([lookup('projects'), sb.from('erp_quotations').select('id,doc_no,title').is('deleted_at', null).order('doc_date', { ascending: false }).limit(300)]);
    if (q.error) throw q.error;
    projects = p; quotations = q.data || [];
  } catch (err) {
    toast(dbError(err), 'err');
    return;
  }
  const find = companyFinder(companies);
  const draftId = crypto.randomUUID();
  let current = bid, dirty = false, totalTyped = isEdit;
  const text = (key, label, extra = {}) => ({ key, label, type: 'text', disabled: readOnly, maxlength: 300, ...extra });

  await openForm({
    title: readOnly ? 'รายละเอียดงานประมูล' : isEdit ? 'แก้ไขงานประมูล' : 'เพิ่มงานประมูล',
    submitText: isEdit ? 'บันทึกการแก้ไข' : 'บันทึกงานประมูล',
    cancelText: readOnly ? 'ปิด' : 'ยกเลิก',
    wide: true,
    fields: [
      text('job_title', 'ชื่องาน', { required: true, full: true, maxlength: 500, placeholder: 'เช่น จัดซื้อเครื่องมือสำรวจ…' }),
      text('fiscal_year_label', 'ปีงบประมาณ', { maxlength: 60, placeholder: 'เช่น 70', help: 'พิมพ์ตามที่ใช้เรียก เช่น 70 หรือ 70 / งบกองทุน 69' }),
      text('dept_code', 'กรม (ชื่อย่อ)', { required: true, maxlength: 60, placeholder: 'เช่น DGR', help: 'ระบบเก็บเป็นตัวพิมพ์ใหญ่ เพื่อให้ “Rid” กับ “RID” นับรวมกัน' }),
      text('dept_name', 'ชื่อเต็มหน่วยงาน', { placeholder: 'ไม่บังคับ' }),
      text('product', 'สินค้า', { placeholder: 'ไม่บังคับ' }),
      { key: 'quantity', label: 'จำนวน', type: 'number', min: 0, max: 999999999999, disabled: readOnly },
      { key: 'unit_price', label: 'ราคาต่อหน่วย (บาท)', type: 'money', min: 0, max: MAX_MONEY, disabled: readOnly },
      { key: 'total', label: 'ราคารวม (บาท)', type: 'money', required: true, min: 0, max: MAX_MONEY, disabled: readOnly, help: 'ถ้ายังไม่กรอก ระบบคิดจาก จำนวน × ราคาต่อหน่วย ให้ และแก้เองได้' },
      text('winner', 'บริษัทชนะ', { maxlength: 200, placeholder: 'เช่น SEI', help: `ถ้าเป็นบริษัทของเรา พิมพ์ชื่อย่อ (${companies.map((c) => c.code).join(', ')}) ระบบจะนับเป็นงานที่เราชนะ` }),
      text('runner_up', 'คู่เทียบ', { maxlength: 200, placeholder: 'ไม่บังคับ' }),
      { key: 'result', label: 'ผลของเรา', type: 'select', required: true, disabled: readOnly, options: [{ value: 'auto', label: 'ให้ระบบคิดจากบริษัทชนะและคู่เทียบ' }, ...RESULTS.map((r) => ({ value: r.key, label: r.label }))] },
      { key: 'bid_date', label: 'วันที่ประมูล', type: 'date', disabled: readOnly, validate: (v) => (!v || /^(19|20)\d{2}-\d{2}-\d{2}$/.test(v) ? '' : `วันที่ไม่ถูกต้อง กรุณาตรวจปี (ใช้ปี ค.ศ. เช่น ${fmt.today().slice(0, 4)})`) },
      { key: 'project_id', label: 'โครงการที่เกิดจากงานนี้', type: 'select', disabled: readOnly, placeholder: '— ยังไม่ผูกโครงการ —', options: projects.map((p) => ({ value: p.id, label: p.code ? `${p.code} — ${p.name}` : p.name })) },
      { key: 'quotation_id', label: 'ใบเสนอราคาที่เกี่ยวข้อง', type: 'select', disabled: readOnly, placeholder: '— ไม่มี —', options: quotations.map((q) => ({ value: q.id, label: [q.doc_no, q.title].filter(Boolean).join(' — ') })) },
      { key: 'note', label: 'หมายเหตุ', type: 'textarea', disabled: readOnly, maxlength: 2000 },
    ],
    values: {
      job_title: bid?.job_title || '', fiscal_year_label: bid?.fiscal_year_label ?? (view.year || ''), dept_code: bid?.dept_code ?? (view.dept || ''), dept_name: bid?.dept_name || '',
      product: bid?.product || '', quantity: bid?.quantity ?? '', unit_price: bid?.unit_price ?? '', total: bid?.total ?? '', winner: bid?.winner || '', runner_up: bid?.runner_up || '',
      result: bid?.result_manual ? bid.result : 'auto', bid_date: bid?.bid_date || '', project_id: bid?.project_id || '', quotation_id: bid?.quotation_id || '', note: bid?.note || '',
    },
    extra: (host, api) => {
      // suggestions from what is already in the list, so the same department is not written two ways
      const suggest = (key, values) => {
        const id = 'bid-dl-' + key + '-' + draftId.slice(0, 6);
        host.append(h('datalist', { id }, [...new Set(values.map(tidy).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th')).map((v) => h('option', { value: v }))));
        api.field(key)?.setAttribute('list', id);
      };
      suggest('fiscal_year_label', all.map((b) => b.fiscal_year_label));
      suggest('dept_code', all.map((b) => b.dept_code));
      suggest('product', all.map((b) => b.product));
      suggest('winner', [...companies.map((c) => c.code), ...all.map((b) => b.winner)]);
      suggest('runner_up', all.flatMap((b) => [b.winner, b.runner_up]));
      api.onChange((key, vals) => {
        dirty = true;
        if (key === 'total') totalTyped = true;
        if ((key === 'quantity' || key === 'unit_price') && !totalTyped && vals.quantity != null && vals.unit_price != null) api.setValue('total', round2(vals.quantity * vals.unit_price));
      });
      if (readOnly) host.closest('.modal')?.querySelector('.modal-foot .btn.primary')?.remove();

      const box = h('div', { class: 'bid-form-link' });
      const drawLink = () => {
        if (!current) { box.replaceChildren(); return; }
        const ours = find(current.winner);
        box.replaceChildren(...only(
          h('div', { class: 'bid-form-facts' },
            h('span', null, 'ผลของเราตอนนี้: ', statusBadge(current.result, RESULT_BADGE), current.result_manual ? ' (เลือกเอง)' : ' (ระบบคิดให้)'),
            ours ? h('span', null, 'บริษัทของเรา: ', companyChip(ours)) : null,
            current.source_ref ? h('span', { class: 'dim' }, 'นำเข้าจากชีตเดิม') : null,
            h('span', { class: 'dim' }, 'แก้ไขล่าสุด ' + fmt.date(current.updated_at))),
          current.project
            ? h('a', { class: 'btn small', href: `#/projects/list/${current.project.id}` }, icon('folder', 'sm'), `เปิดโครงการ ${current.project.code}`)
            : current.result === 'won' && !readOnly
              ? h('button', { class: 'btn small primary', type: 'button', onclick: async () => {
                if (dirty) { api.setError('บันทึกการแก้ไขก่อน แล้วจึงกด “สร้างโครงการจากงานนี้”'); return; }
                api.setError('');
                await createProjectFromBid(current, async (saved) => { current = saved; api.setValue('project_id', saved.project_id); lookup.clear('projects'); drawLink(); await onSaved(saved, { keepOpen: true }); });
              } }, icon('plus', 'sm'), 'สร้างโครงการจากงานนี้')
              : null));
      };
      drawLink();
      host.append(box);
    },
    onSubmit: async (v) => {
      if (readOnly) return;
      const total = v.total == null ? null : round2(Number(v.total));
      if (total == null || Number.isNaN(total) || total < 0) throw new Error('กรุณากรอกราคารวมเป็นจำนวนเงินที่ไม่ติดลบ');
      const year = splitYear(v.fiscal_year_label);
      const payload = {
        job_title: tidy(v.job_title), fiscal_year_label: year.label, budget_source: year.source, dept_code: norm(v.dept_code), dept_name: tidy(v.dept_name), product: tidy(v.product),
        quantity: v.quantity, unit_price: v.unit_price, total, winner: norm(v.winner), runner_up: norm(v.runner_up),
        result_manual: v.result !== 'auto', bid_date: v.bid_date || null, project_id: v.project_id || null, quotation_id: v.quotation_id || null, note: String(v.note || '').trim(),
      };
      if (payload.result_manual) payload.result = v.result;
      let saved;
      if (current) {
        // only the copy that was opened may be overwritten: a save by someone else in between is not lost silently
        const { data, error } = await sb.from('erp_bids').update(payload).eq('id', current.id).eq('updated_at', current.updated_at).select(FIELDS).maybeSingle();
        if (error) throw error;
        if (!data) {
          const now = await sb.from('erp_bids').select('id,updated_at,deleted_at').eq('id', current.id).maybeSingle();
          if (now.error) throw now.error;
          if (!now.data) throw new Error('ยังไม่ได้บันทึก: ไม่พบงานประมูลนี้แล้ว (อาจถูกลบ)');
          if (now.data.updated_at !== current.updated_at) throw new Error('ยังไม่ได้บันทึก: มีคนแก้ไขงานประมูลนี้ไปก่อนคุณ กรุณาจดสิ่งที่แก้ไว้ ปิดหน้าต่างนี้ แล้วเปิดรายการใหม่เพื่อดูข้อมูลล่าสุด');
          throw new Error('ยังไม่ได้บันทึก: คุณไม่มีสิทธิ์แก้ไขงานประมูล');
        }
        saved = data;
      } else {
        // the id is chosen when the form opens: pressing save again after a lost answer cannot add the job twice
        const { data, error } = await sb.from('erp_bids').insert({ ...payload, id: draftId }).select(FIELDS).maybeSingle();
        if (error && error.code === '23505' && /_pkey/.test(`${error.message} ${error.details}`)) {
          const found = await sb.from('erp_bids').select(FIELDS).eq('id', draftId).maybeSingle();
          if (found.error) throw found.error;
          saved = found.data;
        } else if (error) throw error;
        else saved = data;
        if (!saved) throw new Error('ยังไม่ได้บันทึก: คุณอาจไม่มีสิทธิ์เพิ่มงานประมูล');
      }
      current = saved;
      documentListsChanged('projects');
      toast(isEdit ? 'บันทึกงานประมูลแล้ว' : 'เพิ่มงานประมูลแล้ว', 'ok');
      await onSaved(saved, {});
    },
  });
}

async function trashBid(bid, restore, onDone) {
  if (!can('write')) return;
  if (!restore && !(await confirmBox(`ย้ายงานประมูลนี้ไปถังขยะ?\n\n${bid.job_title || bid.dept_code}\nมูลค่า ${fmt.money(bid.total)} บาท\n\nกู้คืนได้ภายหลังจากปุ่ม “ถังขยะ” ในหน้ารายการ`, { okText: 'ย้ายไปถังขยะ', danger: true }))) return;
  try {
    await saveLink(bid, { deleted_at: restore ? null : new Date().toISOString() });
  } catch (err) {
    toast(dbError(err), 'err');
    return;
  }
  documentListsChanged('projects');
  toast(restore ? 'กู้คืนงานประมูลแล้ว' : 'ย้ายไปถังขยะแล้ว', 'ok');
  await onDone();
}

/* ============================================================ analysis page */

async function mountAnalysis(el) {
  ensureStyles();
  let alive = true, all = [], companies = [], find = () => null;
  let pick = null; // { label, test(row) }: the bar or cell that was pressed; narrows the table below
  let dim = 'dept';

  const load = async () => {
    el.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' กำลังโหลดงานประมูล…'));
    try {
      [all, companies] = await Promise.all([readBids(), readCompanies()]);
    } catch (err) {
      if (alive) el.replaceChildren(loadFailed(dbError(err), load));
      return;
    }
    if (!alive) return;
    documentListsChanged('projects'); // the count beside the menu entry follows what was just read
    find = companyFinder(companies);
    draw();
  };
  const formOpts = () => ({ all, companies, onSaved: async (_saved, { keepOpen } = {}) => { if (!keepOpen) await load(); } });
  const add = () => openBidForm(null, formOpts());

  function draw() {
    el.replaceChildren();
    const head = pageHeader(el, {
      title: 'งานประมูล',
      subtitle: 'งานประมูลราชการ: บริษัทของเราได้งานอะไร จากกรมไหน ปีงบไหน มูลค่าเท่าไร',
      actions: [
        all.length ? { label: 'ดาวน์โหลด CSV', icon: 'download', onClick: () => download(filterBids(all, view)) } : null,
        all.length ? { label: 'พิมพ์', icon: 'print', onClick: () => window.print() } : null,
        can('write') ? { label: 'เพิ่มงานประมูล', icon: 'plus', primary: true, onClick: add } : null,
      ],
    });
    head.classList.add('bid-head');
    el.append(tabs('bids/analysis'));
    if (!all.length) { noBids(el, add); return; }

    const say = h('p', { class: 'bid-view', role: 'status' });
    const kpis = h('div', { class: 'kpi-grid bid-kpis' });
    const charts = h('div', { class: 'bid-grid' });
    const hosts = Object.fromEntries(['company', 'dept', 'year', 'product', 'result'].map((k) => [k, h('div', { class: 'bid-chart', dataset: { chart: k } })]));
    charts.append(hosts.company, hosts.dept, hosts.year, hosts.product, hosts.result);
    const renderers = {
      company: chartCard(hosts.company, 'มูลค่าที่แต่ละบริษัทชนะ', 'บริษัทของเราใช้สีประจำบริษัท บริษัทอื่นเป็นสีเทา · แตะแถบเพื่อดูรายการงาน'),
      dept: chartCard(hosts.dept, 'มูลค่างาน แยกตามกรม', 'เรียงจากมูลค่ามากไปน้อย · แตะแถบเพื่อดูรายการงาน'),
      year: chartCard(hosts.year, 'มูลค่างาน แยกตามปีงบ', 'ปีงบตามที่บันทึก · แตะแถบเพื่อดูรายการงาน'),
      product: chartCard(hosts.product, 'สินค้าที่มูลค่างานสูงสุด', 'ไม่เกิน 8 อันดับ · แตะแถบเพื่อดูรายการงาน'),
      result: chartCard(hosts.result, 'ผลการประมูลของเรา', 'นับเฉพาะงานที่ทราบผลแล้ว'),
    };
    const matrixHost = h('section', { class: 'card pad-0 bid-matrix-card' });
    const tableHead = h('div', { class: 'card-head bid-table-head' });
    const tableHost = h('div', { class: 'bid-table' });
    const table = dataTable(tableHost, {
      columns: [
        { key: 'fiscal_year_label', label: 'ปีงบ', format: (v) => v || h('span', { class: 'dim' }, 'ไม่ระบุ') },
        { key: 'dept_code', label: 'กรม' },
        { key: 'job_title', label: 'งาน', format: (v) => h('span', { class: 'bid-job' }, v) },
        { key: 'product', label: 'สินค้า' },
        { key: 'quantity', label: 'จำนวน', align: 'right', format: (v) => (v == null ? null : fmt.num(v)) },
        { key: 'unit_price', label: 'ราคา/หน่วย', align: 'right', format: moneyCell },
        { key: 'total', label: 'ราคารวม', align: 'right', format: (v) => h('b', null, fmt.money(v)) },
        { key: 'winner', label: 'บริษัทชนะ', format: (v) => winnerCell(v, find) },
        ...(all.some((b) => b.runner_up) ? [{ key: 'runner_up', label: 'คู่เทียบ' }] : []),
      ],
      rows: [], search: ['job_title', 'product', 'dept_code', 'dept_name', 'winner', 'runner_up'], pageSize: 25,
      onRow: (row) => openBidForm(row, formOpts()), empty: 'ไม่มีงานประมูลตามตัวกรองนี้',
    });
    tableHost.querySelector('.dt-search')?.setAttribute('placeholder', 'ค้นหาชื่องาน สินค้า หรือหน่วยงาน…');

    const setPick = (next) => { pick = next; drawTable(); if (next) tableHead.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };

    // a bar of a chart narrows the table below (the old page opened the list of jobs of a bar)
    function clickable(host, labels, picks) {
      host.querySelectorAll('.hbar').forEach((row) => {
        const label = row.querySelector('.hbar-name')?.textContent;
        const at = labels.indexOf(label);
        if (at < 0 || !picks[at]) return;
        row.classList.add('bid-bar');
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.setAttribute('aria-label', `${row.getAttribute('aria-label') || label} · กดเพื่อดูรายการงาน`);
        const go = () => setPick(picks[at]);
        row.addEventListener('click', go);
        row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
      });
    }

    let rows = [];
    function drawTable() {
      const shown = pick ? rows.filter(pick.test) : rows;
      const total = shown.reduce((s, b) => round2(s + (Number(b.total) || 0)), 0);
      tableHead.replaceChildren(...only(
        h('h3', null, 'รายการงาน'),
        pick ? h('button', { class: 'chip bid-pick', type: 'button', title: 'กดเพื่อกลับไปดูทุกรายการ', onclick: () => setPick(null) }, 'เฉพาะ ' + pick.label, icon('close', 'sm')) : null,
        h('span', { class: 'note' }, `${fmt.num(shown.length)} รายการ · รวม ${baht(total)}`)));
      table.update(shown);
    }

    function drawMatrix(sum) {
      const dims = { dept: ['กรม', (b) => b.dept_code || NO_DEPT], year: ['ปีงบ', (b) => yearLabel(b.fiscal_year_label)], product: ['สินค้า', (b) => b.product || 'ไม่ระบุสินค้า'] };
      const [word, keyOf] = dims[dim];
      const colTotals = new Map();
      for (const b of rows) colTotals.set(keyOf(b), (colTotals.get(keyOf(b)) || 0) + (Number(b.total) || 0));
      const ranked = [...colTotals].sort((a, b) => b[1] - a[1]).map(([k]) => k);
      const cols = ranked.slice(0, 7), rest = ranked.length > cols.length;
      const colOf = (b) => (cols.includes(keyOf(b)) ? keyOf(b) : 'อื่น ๆ');
      const heads = rest ? [...cols, 'อื่น ๆ'] : cols;
      const cell = new Map();
      for (const b of rows) {
        const key = (b.winner || NO_WINNER) + '\u0001' + colOf(b);
        const c = cell.get(key) || { total: 0, count: 0 };
        c.total += Number(b.total) || 0; c.count += 1;
        cell.set(key, c);
      }
      const max = Math.max(...[...cell.values()].map((c) => c.total), 1);
      let top = null;
      for (const [key, c] of cell) if (!top || c.total > top.total) top = { ...c, winner: key.split('\u0001')[0], col: key.split('\u0001')[1] };
      const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'แยกตาม' }, Object.entries(dims).map(([k, [label]]) =>
        h('button', { type: 'button', 'aria-pressed': String(dim === k), onclick: () => { dim = k; drawMatrix(sum); } }, label)));
      const body = sum.byWinner.map((w) => {
        const ours = find(w.key);
        const tr = h('tr', null, h('th', { scope: 'row' }, w.key === NO_WINNER ? h('span', { class: 'dim' }, NO_WINNER) : winnerCell(w.key, find)),
          heads.map((col) => {
            const c = cell.get(w.key + '\u0001' + col);
            if (!c) return h('td', { class: 'none' }, h('span', { 'aria-hidden': 'true' }, '·'), h('span', { class: 'sr-only' }, 'ไม่มีงาน'));
            const label = `${w.key} · ${word} ${col}`;
            return h('td', null, h('button', { type: 'button', class: 'bid-cell', style: `--w:${(0.1 + 0.55 * (c.total / max)).toFixed(3)}`, title: `${label}: ${fmt.money(c.total)} บาท จาก ${c.count} งาน · กดเพื่อดูรายการ`,
              onclick: () => setPick({ label, test: (b) => (b.winner || NO_WINNER) === w.key && colOf(b) === col }) }, h('b', null, millions(c.total)), h('small', null, `${c.count} งาน`)));
          }),
          h('td', { class: 'sum' }, h('b', null, millions(w.total)), h('small', null, `${w.count} งาน`)));
        tr.style.setProperty('--co', ours ? companyColours(ours).colour : 'var(--bid-other-bar)');
        return tr;
      });
      const foot = h('tr', { class: 'foot' }, h('th', { scope: 'row' }, 'รวม'), heads.map((col) => {
        const list = rows.filter((b) => colOf(b) === col);
        return h('td', null, h('b', null, millions(list.reduce((s, b) => s + (Number(b.total) || 0), 0))), h('small', null, `${list.length} งาน`));
      }), h('td', { class: 'sum' }, h('b', null, millions(sum.total)), h('small', null, `${sum.count} งาน`)));
      matrixHost.replaceChildren(
        h('div', { class: 'card-head' }, h('h3', null, 'บริษัทไหนได้งานอะไร'), h('span', { class: 'note bid-matrix-by' }, 'แยกตาม'), seg),
        h('div', { class: 'bid-matrix-body' },
          top ? h('p', { class: 'chart-say' }, `${top.winner} ได้งาน${word === 'สินค้า' ? 'สินค้า' : word === 'กรม' ? 'จากกรม' : 'ใน'} ${top.col} มากที่สุด: ${baht(top.total)} จาก ${top.count} งาน`) : null,
          h('div', { class: 'exec-unit' }, 'หน่วย: ล้านบาท · ตัวเล็กคือจำนวนงาน · สีเข้มคือมูลค่ามาก'),
          h('div', { class: 'dt-scroll' }, h('table', { class: 'bid-matrix', style: `--cols:${heads.length + 1}` },
            h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'บริษัทชนะ'), heads.map((col) => h('th', { scope: 'col' }, col)), h('th', { scope: 'col', class: 'sum' }, 'รวม'))),
            h('tbody', null, body), h('tfoot', null, foot)))));
    }

    function refresh() {
      rows = filterBids(all, view);
      const sum = summarise(rows);
      const unknown = rows.filter((b) => !b.winner);
      const others = rows.filter((b) => b.result === 'lost' || (b.result === 'not_joined' && b.winner));
      say.replaceChildren(h('b', null, 'กำลังดู: '), `${viewWords()} — ${fmt.num(sum.count)} งาน มูลค่ารวม ${baht(sum.total)}`);

      const kpi = (ico, label, value, hint, tone = '') => h('div', { class: 'kpi' + (tone ? ' ' + tone : '') },
        h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon(ico)), h('span', null, label)), h('div', { class: 'kpi-value' }, value), h('div', { class: 'kpi-hint' }, hint));
      const amount = (v) => [millions(v), h('small', null, 'ล้านบาท')];
      const leader = sum.byWinner.find((w) => w.key !== NO_WINNER), topDept = sum.byDept[0];
      kpis.replaceChildren(...only(
        kpi('money', 'มูลค่างานรวม', amount(sum.total), `${fmt.num(sum.count)} งาน · ${viewWords()}`),
        kpi('quote', 'จำนวนงานทั้งหมด', [fmt.num(sum.count), h('small', null, 'งาน')], `จาก ${sum.byDept.length} กรม · ${sum.byYear.length} ปีงบ`),
        leader ? kpi('flag', 'บริษัทที่ได้งานมูลค่ามากที่สุด', [find(leader.key) ? companyChip(find(leader.key)) : leader.key, h('small', null, baht(leader.total))], `${leader.count} งาน · ${share(leader.total, sum.total)}% ของมูลค่ารวม`) : null,
        topDept ? kpi('folder', 'กรมที่มูลค่างานมากที่สุด', [topDept.key, h('small', null, baht(topDept.total))], `${topDept.count} งาน · ${share(topDept.total, sum.total)}% ของมูลค่ารวม`) : null,
        others.length ? kpi('check', 'งานที่เราชนะ', [fmt.num(sum.results.won.count), h('small', null, `จาก ${fmt.num(sum.count - unknown.length)} งานที่ทราบผล`)], `มูลค่าที่ชนะ ${baht(sum.results.won.total)}`, 'ok') : null,
        unknown.length ? kpi('alert', 'ยังไม่ระบุบริษัทชนะ', [fmt.num(unknown.length), h('small', null, 'งาน')], `มูลค่า ${baht(unknown.reduce((s, b) => s + (Number(b.total) || 0), 0))} · เปิดรายการเพื่อกรอกผล`, 'warn') : null));

      const bars = (host, key, groups, { say: text, colors, picks, name = 'มูลค่างาน' }) => {
        renderers[key](groups.length ? { type: 'horizontal', unit: 'บาท', labels: groups.map((g) => g.label), series: [{ name, values: groups.map((g) => g.total) }],
          notes: groups.map((g) => `${g.count} งาน`), colors, say: text } : null);
        clickable(host, groups.map((g) => g.label), picks);
      };

      // who won: our companies in their own colour
      const winners = sum.byWinner.map((w) => ({ ...w, label: w.key, ours: find(w.key) }));
      winners.forEach((w, i) => hosts.company.style.setProperty('--bid-c' + i, w.ours ? companyColours(w.ours).colour : 'var(--bid-other-bar)'));
      const oursTotal = winners.filter((w) => w.ours).reduce((s, w) => s + w.total, 0);
      bars(hosts.company, 'company', winners, {
        name: 'มูลค่าที่ชนะ', colors: winners.map((_, i) => '--bid-c' + i),
        say: leader ? `${leader.key} ได้งานมูลค่ามากที่สุด ${baht(leader.total)} จาก ${leader.count} งาน`
          + (winners.filter((w) => w.ours).length > 1 ? ` · บริษัทของเรารวมกัน ${baht(oursTotal)} (${share(oursTotal, sum.total)}% ของมูลค่างานทั้งหมด)` : '') : 'ยังไม่มีงานที่ระบุบริษัทชนะ',
        picks: winners.map((w) => ({ label: w.key === NO_WINNER ? NO_WINNER : 'บริษัทชนะ ' + w.key, test: (b) => (b.winner || NO_WINNER) === w.key })),
      });
      const depts = sum.byDept.map((d) => ({ ...d, label: d.key }));
      bars(hosts.dept, 'dept', depts, {
        say: topDept ? `กรมที่มูลค่างานมากที่สุดคือ ${topDept.key}: ${baht(topDept.total)} จาก ${topDept.count} งาน (${share(topDept.total, sum.total)}% ของทั้งหมด)` : '',
        picks: depts.map((d) => ({ label: 'กรม ' + d.key, test: (b) => (b.dept_code || NO_DEPT) === d.key })),
      });
      const years = sum.byYear.map((y) => ({ ...y, label: yearLabel(y.key) }));
      const topYear = [...years].sort((a, b) => b.total - a.total)[0];
      bars(hosts.year, 'year', years, {
        say: years.length > 1 ? `ปีงบที่มูลค่างานมากที่สุดคือ ${topYear.label}: ${baht(topYear.total)} จาก ${topYear.count} งาน` : years.length ? `${years[0].label}: ${baht(years[0].total)} จาก ${years[0].count} งาน` : '',
        picks: years.map((y) => ({ label: y.label, test: (b) => tidy(b.fiscal_year_label) === y.key })),
      });
      const products = sum.byProduct.slice(0, 8).map((p) => ({ ...p, label: p.key }));
      const noProduct = rows.filter((b) => !b.product).length;
      bars(hosts.product, 'product', products, {
        say: products.length ? `สินค้าที่มูลค่างานสูงสุดคือ ${products[0].key}: ${baht(products[0].total)} จาก ${products[0].count} งาน` + (noProduct ? ` · มี ${noProduct} งานที่ไม่ได้ระบุสินค้า ไม่อยู่ในกราฟนี้` : '') : '',
        picks: products.map((p) => ({ label: 'สินค้า ' + p.key, test: (b) => b.product === p.key })),
      });
      // won / lost only tells something when somebody else won a job
      hosts.result.hidden = !others.length;
      if (others.length) {
        const r = sum.results, groups = RESULTS.map((x) => ({ label: x.label, key: x.key, ...r[x.key] })).filter((g) => g.count);
        bars(hosts.result, 'result', groups, {
          colors: groups.map((g) => ({ won: '--success', lost: '--danger', not_joined: '--bid-other-bar' })[g.key]),
          say: sum.joined ? `เข้าร่วม ${sum.joined} งาน ชนะ ${r.won.count} งาน (${Math.round(sum.winRate * 100)}%) · มูลค่าที่ชนะ ${baht(r.won.total)} จากที่เข้าร่วม ${baht(r.won.total + r.lost.total)}` : 'ยังไม่มีงานที่เราเข้าร่วม',
          picks: groups.map((g) => ({ label: g.label, test: (b) => b.result === g.key })),
        });
      }
      if (pick) pick = null;
      drawMatrix(sum);
      drawTable();
    }

    el.append(filterBar(all, refresh), say, kpis, charts, matrixHost, h('section', { class: 'card pad-0 bid-table-card' }, tableHead, tableHost));
    refresh();
  }

  await load();
  return () => { alive = false; };
}

/* ============================================================ list page */

async function mountList(el, ctx) {
  ensureStyles();
  let alive = true, all = [], trashed = [], companies = [], find = () => null;
  let showTrash = false, result = '';
  let openId = ctx.params?.[0] || null; // #/bids/list/<id> opens that job (the link on the project page)

  const load = async () => {
    el.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' กำลังโหลดรายการงานประมูล…'));
    try {
      [all, trashed, companies] = await Promise.all([readBids(), readBids({ trash: true }), readCompanies()]);
    } catch (err) {
      if (alive) el.replaceChildren(loadFailed(dbError(err), load));
      return;
    }
    if (!alive) return;
    documentListsChanged('projects'); // the count beside the menu entry follows what was just read
    find = companyFinder(companies);
    if (!trashed.length) showTrash = false;
    draw();
    if (openId) {
      const row = all.find((b) => b.id === openId);
      openId = null;
      if (row) openBidForm(row, formOpts());
      else toast('ไม่พบงานประมูลตามลิงก์นี้ (อาจถูกย้ายไปถังขยะ)', 'err');
    }
  };
  const formOpts = () => ({ all, companies, onSaved: async (_saved, { keepOpen } = {}) => { if (!keepOpen) await load(); } });
  const add = () => openBidForm(null, formOpts());

  function draw() {
    el.replaceChildren();
    const head = pageHeader(el, {
      title: 'งานประมูล',
      subtitle: 'รายการงานประมูลทั้งหมด: เพิ่ม แก้ไข และสร้างโครงการจากงานที่ชนะ',
      actions: [
        all.length ? { label: 'ดาวน์โหลด CSV', icon: 'download', onClick: () => download(shownRows()) } : null,
        can('write') ? { label: 'เพิ่มงานประมูล', icon: 'plus', primary: true, onClick: add } : null,
      ],
    });
    head.classList.add('bid-head');
    el.append(tabs('bids/list'));
    if (!all.length && !trashed.length) { noBids(el, add); return; }

    const resultSel = h('select', { class: 'input', 'aria-label': 'ผลของเรา' }, h('option', { value: '' }, 'ทุกผล'), RESULTS.map((r) => h('option', { value: r.key }, r.label)));
    resultSel.value = result;
    resultSel.addEventListener('change', () => { result = resultSel.value; refresh(); });
    const trashBtn = trashed.length ? h('button', { class: 'chip bid-trash', type: 'button', 'aria-pressed': String(showTrash), onclick: () => { showTrash = !showTrash; draw(); } }, icon('trash', 'sm'), `ถังขยะ (${trashed.length})`) : null;
    const count = h('span', { class: 'count', role: 'status' });
    const host = h('div', { class: 'card pad-0 bid-table-card' });
    const source = () => (showTrash ? trashed : all);
    const act = (title, ico, fn, cls = '') => h('button', { class: 'icon-btn ' + cls, type: 'button', title, 'aria-label': title, onclick: (ev) => { ev.stopPropagation(); fn(); } }, icon(ico));
    const table = dataTable(host, {
      columns: [
        { key: 'fiscal_year_label', label: 'ปีงบ', format: (v) => v || h('span', { class: 'dim' }, 'ไม่ระบุ') },
        { key: 'dept_code', label: 'กรม' },
        { key: 'job_title', label: 'งาน', format: (v, row) => h('span', { class: 'bid-job' }, v, row.product ? h('small', null, row.product) : null) },
        { key: 'total', label: 'ราคารวม', align: 'right', format: (v) => h('b', null, fmt.money(v)) },
        { key: 'winner', label: 'บริษัทชนะ', format: (v) => winnerCell(v, find) },
        { key: 'result', label: 'ผลของเรา', format: (v) => statusBadge(v, RESULT_BADGE) },
        { key: 'project.code', label: 'โครงการ', format: (v, row) => (row.project ? h('a', { class: 'mono', href: `#/projects/list/${row.project.id}`, title: row.project.name }, v) : null) },
        ...(can('write') ? [{ label: '', sortable: false, align: 'right', format: (_v, row) => h('span', { class: 'bid-acts' },
          showTrash ? act('กู้คืนจากถังขยะ', 'refresh', () => trashBid(row, true, load))
            : [row.result === 'won' && !row.project_id ? act('สร้างโครงการจากงานนี้', 'folder', () => createProjectFromBid(row, load), 'bid-act-project') : null,
              act('ย้ายไปถังขยะ', 'trash', () => trashBid(row, false, load))]) }] : []),
      ],
      rows: [], search: ['job_title', 'product', 'dept_code', 'dept_name', 'winner', 'runner_up', 'note'], pageSize: 25,
      onRow: showTrash ? null : (row) => openBidForm(row, formOpts()),
      empty: showTrash ? 'ถังขยะว่าง' : 'ไม่มีงานประมูลตามตัวกรองนี้',
    });
    host.querySelector('.dt-search')?.setAttribute('placeholder', 'ค้นหาชื่องาน สินค้า หรือหน่วยงาน…');

    let shown = [];
    function refresh() {
      shown = filterBids(source(), view).filter((b) => !result || b.result === result);
      const total = shown.reduce((s, b) => round2(s + (Number(b.total) || 0)), 0);
      count.textContent = `${showTrash ? 'ในถังขยะ ' : ''}${fmt.num(shown.length)} รายการ · รวม ${baht(total)}`;
      table.update(shown);
    }
    shownRows = () => shown;
    el.append(...only(filterBar(source(), refresh, [h('label', { class: 'bid-filter' }, h('span', null, 'ผลของเรา'), resultSel), trashBtn, count]),
      showTrash ? h('p', { class: 'bid-view' }, 'รายการในถังขยะไม่ถูกนับในกราฟและยอดรวม กด ', icon('refresh', 'sm'), ' ที่ท้ายแถวเพื่อกู้คืน') : null, host));
    refresh();
  }
  let shownRows = () => all;

  await load();
  return () => { alive = false; };
}

export default {
  id: 'bids',
  title: 'งานประมูล',
  icon: 'flag',
  order: 11,
  pages: [
    { id: 'analysis', title: 'งานประมูล', mount: (el, ctx) => mountAnalysis(el, ctx) },
    { id: 'list', title: 'รายการงานประมูล', mount: (el, ctx) => mountList(el, ctx) },
  ],
};
