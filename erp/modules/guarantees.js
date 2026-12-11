import { cardPeek } from '../card-peek.js';
import { sb, user, can, h, fmt, dbError, toast, openForm, pageHeader, loadingBox } from '../core.js';
import { routeAllowed } from '../nav.js';
import { companyChip } from '../company-colour.js';
import { documentListsChanged } from '../document-lists.js';
import { chartCard } from '../charts.js';
import {
  fromDB,
  bangkokToday,
  labels,
  isActive,
  dataIssues,
  releaseSchedule,
  poolRows,
  brief,
  groupBy,
  amount,
  fmtM,
  fmtDate,
  iso,
  feeOf,
  agingBuckets,
  ratioStats,
  poolRecords,
} from '../guarantee-rules.js';
import { guaranteeStations, guaranteeCounts, LG_STATIONS } from '../project-stations.js';
import { stationStrip, miniStrip, stationCountLine, LG_STATION_RULE } from './project-stations-view.js';
import { jobKey, jobPicker, loadJobProjects, projectLabel } from '../job-link.js';

const ROUTE = 'finance/guarantees';
const views = {
  list: 'รายการทั้งหมด',
  follow: 'ต้องติดตาม',
  timeline: 'ไทม์ไลน์',
  executive: 'ภาพรวมผู้บริหาร',
  analysis: 'วิเคราะห์เชิงลึก',
  limits: 'วงเงินธนาคาร',
};
const fields = [
  ['company_code', 'บริษัท'],
  ['guarantee_type', 'ประเภทหนังสือค้ำ'],
  ['bank', 'ธนาคาร / หลักประกัน'],
  ['pool_code', 'ใช้ร่วม (รหัสวงเงิน)'],
  ['agency_code', 'รหัสหน่วยงาน'],
  ['agency_name', 'หน่วยงาน'],
  ['subject', 'เรื่อง', 'textarea'],
  ['guarantee_amount', 'จำนวนเงินค้ำ', 'money'],
  ['job_value', 'มูลค่างาน', 'money'],
  ['start_date', 'วันที่เริ่มค้ำ', 'date'],
  ['end_date', 'วันที่สิ้นสุดค้ำ', 'date'],
  ['months', 'จำนวนเดือน'],
  ['letter_no', 'หนังสือค้ำเลขที่ / เช็คเลขที่'],
  ['letter_date', 'หนังสือค้ำลงวันที่', 'date'],
  ['bank_fee', 'ค่าธรรมเนียมจากธนาคาร', 'money'],
  ['monthly_fee', 'ค่าธรรมเนียมต่อเดือน', 'money'],
  ['fee_two_percent', 'คิด 2%', 'money'],
  ['contract_no', 'สัญญาเลขที่'],
  ['contract_date', 'สัญญาลงวันที่', 'date'],
  ['work_start', 'วันที่เริ่มทำงาน', 'date'],
  ['work_end', 'วันที่สิ้นสุดทำงาน', 'date'],
  ['receipt_book', 'ใบเสร็จเล่มที่'],
  ['receipt_no', 'ใบเสร็จเลขที่'],
  ['receipt_date', 'ใบเสร็จลงวันที่', 'date'],
  ['sheet_year', 'ปีงบที่บันทึก (พ.ศ.)', 'number'],
  ['notes', 'หมายเหตุ', 'textarea'],
];
const limitFields = [
  ['fiscal_year', 'ปีงบประมาณ (พ.ศ.)', 'number'],
  ['bank', 'ธนาคาร'],
  ['branch', 'สาขา'],
  ['owner_code', 'บริษัทเจ้าของวงเงิน'],
  ['codes', 'รหัสใช้ร่วม (คั่นด้วยจุลภาค)'],
  ['limit_amount', 'วงเงินอนุมัติ', 'money'],
  ['reported_left', 'คงเหลือตามธนาคาร', 'money'],
];
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const btn = (label, click, cls = '') =>
  h('button', { type: 'button', class: 'btn ' + cls, onclick: click }, label);
const link = (label, path) => h('a', { class: 'btn subtle', href: '#/' + ROUTE + '/' + path }, label);
const section = (title, ...kids) =>
  h(
    'section',
    { class: 'card lg-section' },
    h('div', { class: 'card-head' }, h('h3', null, title)),
    h('div', { class: 'card-body' }, kids),
  );
const pill = (r) =>
  h(
    'span',
    {
      class:
        'badge ' + ({ ok: 'blue', done: 'green', late: 'red', old: 'red', warn: 'amber' }[r.st] || 'gray'),
    },
    labels[r.st],
  );
// Where a letter is on its station line (erp/project-stations.js): read from the status the rules gave it, never stored.
const stationCache = new WeakMap();
function stationOf(r, day) {
  if (!stationCache.has(r))
    stationCache.set(
      r,
      guaranteeStations({
        status: r.st,
        days: r.days,
        start: iso(r.dStart),
        end: iso(r.dEnd),
        returnedDate: r.db.returned_date,
        today: day,
      }),
    );
  return stationCache.get(r);
}
const options = (rows, label) => rows.map((r) => ({ value: r.id, label: label(r) }));
const money = (n) => (n == null ? '—' : fmtM(n) + ' บาท');
const groups = (source, key) =>
  [...new Set(source.map((r) => r[key]).filter(Boolean))].sort((a, b) =>
    String(a).localeCompare(String(b), 'th', { numeric: true }),
  );
const makeFields = (spec) =>
  spec.map(([key, label, type = 'text']) => ({
    key,
    label,
    type,
    nullable: type !== 'text',
    required:
      ['subject', 'company_code', 'fiscal_year', 'bank', 'limit_amount', 'reported_left'].includes(key) &&
      !(key === 'bank' && spec === fields),
    ...(['sheet_year', 'fiscal_year'].includes(key)
      ? {
          min: 2400,
          max: 2999,
          step: 1,
          validate: (v) => (v != null && !Number.isInteger(v) ? 'กรอกปี พ.ศ. 4 หลัก' : ''),
        }
      : {}),
  }));
async function all(build) {
  const result = [];
  let last;
  for (;;) {
    let q = build().order('id').limit(400);
    if (last) q = q.gt('id', last);
    const { data, error } = await q;
    if (error) throw error;
    result.push(...data);
    if (data.length < 400) return result;
    last = data.at(-1).id;
  }
}
async function save(table, row, patch, id) {
  const q = row
    ? sb.from(table).update(patch).eq('id', row.id).eq('updated_at', row.updated_at).is('deleted_at', null)
    : sb.from(table).insert({ id, ...patch });
  const { data, error } = await q.select('id').maybeSingle();
  if (error) throw error;
  if (!data)
    throw Error('มีผู้อื่นแก้ไขรายการนี้แล้ว ข้อมูลที่กรอกยังอยู่ กรุณาเปิดรายการล่าสุดเพื่อเปรียบเทียบ');
  documentListsChanged('finance');
  return data.id;
}
const csvCell = (v) =>
  '"' +
  (typeof v === 'string' && /^(?:[\t\r\n]|\s*[=+@-])/.test(v) ? "'" : '') +
  String(v ?? '').replaceAll('"', '""') +
  '"';
function exportRows(rows) {
  const csv = [
    fields.map((f) => f[1]).concat(['สถานะ', 'วันที่คืน', 'ปีงบตามวันเริ่มค้ำ']),
    ...rows.map((r) =>
      fields.map(([k]) => r.db[k]).concat([labels[r.st], r.db.returned_date, r.db.fiscal_year]),
    ),
  ];
  const url = URL.createObjectURL(
    new Blob(['\uFEFF' + csv.map((row) => row.map(csvCell).join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  const a = h('a', { href: url, download: 'ทะเบียนหนังสือค้ำ-' + iso(bangkokToday()) + '.csv' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function showFields(raw, spec) {
  return h(
    'dl',
    { class: 'lg-details' },
    spec.map(([key, label, type]) =>
      h(
        'div',
        null,
        h('dt', null, label),
        h(
          'dd',
          null,
          type === 'money'
            ? money(raw[key])
            : type === 'date'
              ? raw[key]
                ? fmt.date(raw[key])
                : raw.source_values?.[key] || '—'
              : raw[key] === '' || raw[key] == null
                ? '—'
                : raw[key],
        ),
      ),
    ),
  );
}
// type: 'ordered' keeps the given order (months), 'ranked' sorts and folds the rest into "อื่น ๆ", 'donut' is a share
function graphic(host, title, caption, rows, label, value, unit = 'บาท', type = 'ranked') {
  chartCard(
    host,
    title,
    caption,
  )({ type, unit, labels: rows.map(label), series: [{ name: unit, values: rows.map(value) }] });
}
export function mountGuarantees(el, ctx) {
  const css = new URL('./guarantees.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + css + '"]'))
    document.head.append(h('link', { rel: 'stylesheet', href: css }));
  let alive = true,
    data = [],
    limits = [],
    companies = [],
    jobs = new Map(),
    visible = [],
    page = 0,
    selection = null,
    selectionLabel = '',
    stationFilter = '';
  let view = ctx.params?.[0] || 'list',
    detailId = UUID.test(view) ? view : null;
  if (!Object.hasOwn(views, view)) view = 'list';
  const today = bangkokToday(),
    day = iso(today),
    f = { year: '', co: '', bank: '', type: '', st: '', text: '' };
  const projectFilter = ctx.params?.[1] === 'project' && UUID.test(ctx.params[2]) ? ctx.params[2] : null;
  const savedFilters = new URLSearchParams(ctx.params?.find((x) => x.startsWith('f='))?.slice(2) || '');
  for (const k of Object.keys(f)) f[k] = savedFilters.get(k) || '';
  const filterSuffix = () => {
    const entries = Object.entries(f).filter(([, v]) => v);
    return entries.length ? '/' + encodeURIComponent('f=' + new URLSearchParams(entries)) : '';
  };
  let originView = view;
  const root = h('div', { class: 'stack lg-register' }),
    header = h('div'),
    nav = h('nav', { class: 'tabs lg-tabs', 'aria-label': 'หน้าทะเบียนหนังสือค้ำ' }),
    filters = h('div', { class: 'filter-bar lg-filters' }),
    body = h('div', { class: 'stack' });
  el.replaceChildren(root);
  root.append(header, nav, filters, body);

  const chip = (r) => companyChip(companies.find((x) => x.code === r.co) || { code: r.co });
  function picked(rows, label) {
    if (!selection) originView = view;
    selection = new Set(rows.map((r) => r.id));
    selectionLabel = label;
    stationFilter = '';
    view = 'list';
    detailId = null;
    page = 0;
    draw();
  }
  async function edit(row) {
    const id = row?.id || crypto.randomUUID();
    const spec = makeFields(fields),
      changed = new Set();
    try {
      for (const [key, route, table, label, cols, describe] of [
        [
          'project_id',
          'projects/list',
          'erp_projects',
          'โครงการที่เกี่ยวข้อง',
          'id,code,name',
          projectLabel,
        ],
        [
          'quotation_id',
          'sales/quotations',
          'erp_quotations',
          'ใบเสนอราคาที่เกี่ยวข้อง',
          'id,doc_no,title,deleted_at,issuer:erp_company(code)',
          (r) => (r.issuer?.code || '') + ' ' + r.doc_no + ' · ' + r.title,
        ],
      ]) {
        if (routeAllowed(user(), route)) {
          const choices = key === 'project_id' ? await loadJobProjects(sb, cols) : await all(() => {
            const q = sb.from(table).select(cols);
            return key === 'quotation_id' ? q.is('deleted_at', null) : q;
          });
          if (row?.[key] && !choices.some((x) => x.id === row[key]))
            choices.push({ id: row[key], code: 'เอกสารเดิม', name: '', doc_no: 'เอกสารเดิม', title: '' });
          spec.push({ key, label, type: 'select', options: options(choices, describe) });
        }
      }
      if (!alive) return;
      const done = await openForm({
        title: row ? 'แก้ไขหนังสือค้ำประกัน' : 'เพิ่มหนังสือค้ำประกัน',
        wide: true,
        fields: spec,
        values: Object.fromEntries(
          spec.map(({ key }) => [key, row?.[key] ?? (key === 'company_code' ? 'SEI' : null)]),
        ),
        extra: (host, api) => {
          api.onChange((key) => {
            if (key) changed.add(key);
          });
          // find the project by its job number or name
          const projectEl = api.field('project_id');
          if (projectEl) projectEl.before(jobPicker(projectEl).input);
          for (const [key, values] of Object.entries({
            company_code: [...companies.map((c) => c.code), 'PC', 'SCN', ...groups(data, 'co')],
            guarantee_type: ['ยื่นซอง', 'ล่วงหน้า', 'สัญญา', ...groups(data, 'type')],
            bank: ['KBank', 'KTB', 'SCB', 'เงินสด', 'เช็ค', ...groups(data, 'bank')],
            pool_code: [...limits.flatMap((p) => p.pool_codes || []), ...groups(data, 'shared')],
          })) {
            const input = api.field(key);
            const list = h(
              'datalist',
              { id: input.id + '-choices' },
              [...new Set(values)].filter((v) => v && v !== '—').map((v) => h('option', { value: v })),
            );
            input.setAttribute('list', list.id);
            host.append(list);
          }
          for (const [key, label] of [
            ['company_code', 'ผู้ออกและหน่วยงาน'],
            ['guarantee_amount', 'เงินค้ำและระยะเวลา'],
            ['bank_fee', 'ค่าธรรมเนียม'],
            ['contract_no', 'สัญญาและใบเสร็จ'],
            ['notes', 'หมายเหตุและเอกสารที่เกี่ยวข้อง'],
          ]) {
            api
              .field(key)
              .closest('.field')
              .before(h('h4', { class: 'lg-form-heading' }, label));
          }
        },
        onSubmit: async (v) => {
          const patch = row ? Object.fromEntries([...changed].map((k) => [k, v[k]])) : { ...v };
          if ('company_code' in patch) {
            patch.company_code = patch.company_code.trim().toUpperCase();
            patch.company_id = companies.find((c) => c.code === patch.company_code)?.id ?? null;
          }
          if (!row || Object.keys(patch).length) await save('erp_guarantees', row, patch, id);
        },
      });
      if (done && alive) {
        toast('บันทึกหนังสือค้ำแล้ว');
        await load();
      }
    } catch (e) {
      toast(dbError(e), 'err');
    }
  }
  async function returned(row) {
    const done = await openForm({
      title: 'คืนหนังสือค้ำแล้ว',
      fields: [
        {
          key: 'returned_date',
          type: 'date',
          label: 'วันที่คืนหนังสือค้ำ',
          required: true,
          max: iso(today),
          validate: (v) => (v > iso(today) ? 'วันที่คืนต้องไม่เกินวันนี้' : ''),
        },
      ],
      values: { returned_date: iso(today) },
      onSubmit: (v) => save('erp_guarantees', row, { returned: true, returned_date: v.returned_date }),
    });
    if (done && alive) {
      toast('บันทึกวันที่คืนแล้ว');
      await load();
    }
  }
  async function editLimit(row) {
    const id = row?.id || crypto.randomUUID();
    const spec = makeFields(limitFields),
      v = Object.fromEntries(spec.map(({ key }) => [key, row?.[key] ?? null]));
    v.codes = row?.pool_codes?.join(', ') || '';
    v.fiscal_year ??= Number(
      f.year ? 2500 + Number(f.year) : today.getFullYear() + 543 + (today.getMonth() >= 9 ? 1 : 0),
    );
    const done = await openForm({
      title: row ? 'แก้ไขวงเงินธนาคาร' : 'เพิ่มวงเงินธนาคาร',
      fields: spec,
      wide: true,
      values: v,
      onSubmit: async (x) => {
        const { codes, ...patch } = x;
        patch.pool_codes = [
          ...new Set(
            String(codes || '')
              .split(',')
              .map((c) => c.trim())
              .filter(Boolean),
          ),
        ];
        patch.reported_used = patch.limit_amount - patch.reported_left;
        if (patch.limit_amount < 0 || patch.reported_left > patch.limit_amount)
          throw Error('ตรวจวงเงินอนุมัติและยอดคงเหลืออีกครั้ง');
        await save('erp_guarantee_limits', row, patch, id);
      },
    });
    if (done && alive) {
      toast('บันทึกวงเงินแล้ว');
      await load();
    }
  }
  // the job the letter belongs to (job number of its project); opens the project
  const jobTag = (r) => {
    const p = jobs.get(r.db.project_id);
    return p?.job_no
      ? h('a', { class: 'job-tag', href: '#/projects/list/' + p.id, title: 'เปิดโครงการ ' + projectLabel(p) }, 'งาน ' + p.job_no)
      : null;
  };
  function table(rows) {
    const headings = ['หนังสือ / เรื่อง', 'บริษัท', 'ธนาคาร', 'ปีงบ', 'ครบกำหนด', 'เงินค้ำ (บาท)', 'สถานะ'];
    const headingsRow = h(
      'tr',
      null,
      headings.map((s) => h('th', { scope: 'col' }, s)),
    );
    return h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        { class: 'table lg-table' },
        h('thead', null, headingsRow),
        h(
          'tbody',
          null,
          rows.map((r) =>
            h(
              'tr',
              null,
              [
                h(
                  'div',
                  null,
                  h(
                    'a',
                    { href: '#/' + ROUTE + '/' + r.id },
                    h('strong', null, r.lgNo || 'ยังไม่มีเลขหนังสือ'),
                    h('span', { class: 'lg-sub' }, r.subj),
                  ),
                  jobTag(r),
                ),
                chip(r),
                r.bank,
                r.year === 'ไม่ระบุ' ? '—' : '25' + r.year,
                fmtDate(r.dEnd),
                fmtM(r.amtLg),
                h('div', { class: 'pst-cell lg-status-cell' }, pill(r), miniStrip(stationOf(r, day))),
              ].map((v, i) => h('td', { 'data-label': headings[i] }, v)),
            ),
          ),
        ),
      ),
    );
  }
  function detail(r) {
    pageHeader(header, {
      title: r.lgNo || 'รายละเอียดหนังสือค้ำ',
      subtitle: r.subj,
      actions: can('write')
        ? [
            { label: 'แก้ไข', onClick: () => edit(r.db) },
            !r.db.returned && { label: 'คืนหนังสือค้ำแล้ว', primary: true, onClick: () => returned(r.db) },
          ]
        : [],
    });
    body.append(
      link('กลับทะเบียน', 'list'),
      stationStrip(stationOf(r, day), {
        title: 'สถานะหนังสือค้ำ',
        rules: LG_STATION_RULE,
        docWord: 'วันที่',
        empty: 'ยังไม่มีวันที่ของขั้นนี้',
      }),
      section(
        'รายละเอียด',
        h('p', null, chip(r), ' ', pill(r)),
        showFields(r.db, fields),
        feeOf(r)
          ? h(
              'p',
              { class: 'note' },
              (feeOf(r).est ? 'ค่าธรรมเนียมต่อเดือนโดยประมาณ' : 'ค่าธรรมเนียมที่บันทึกต่อเดือน') +
                ' ' +
                money(feeOf(r).v) +
                (feeOf(r).src === 'lg'
                  ? ' · เงินค้ำ × 2% ÷ 12'
                  : feeOf(r).src === 'job'
                    ? ' · มูลค่างาน × 5% × 2% ÷ 12'
                    : ''),
            )
          : null,
        r.db.returned
          ? h('p', null, 'วันที่คืน ' + (r.db.returned_date ? fmt.date(r.db.returned_date) : 'ไม่ระบุ'))
          : null,
        r.db.project_id && routeAllowed(user(), 'projects/list')
          ? h('a', { href: '#/projects/list/' + r.db.project_id },
              jobs.get(r.db.project_id)?.job_no ? 'งาน ' + jobs.get(r.db.project_id).job_no + ' · เปิดโครงการที่เกี่ยวข้อง' : 'เปิดโครงการที่เกี่ยวข้อง')
          : null,
        ' ',
        r.db.quotation_id && routeAllowed(user(), 'sales/quotations')
          ? h('a', { href: '#/sales/quotations/' + r.db.quotation_id }, 'เปิดใบเสนอราคาที่เกี่ยวข้อง')
          : null,
      ),
    );
  }
  function buildFilters() {
    filters.replaceChildren();
    for (const [key, title, values] of [
      [
        'year',
        'ปีงบ',
        [...new Set([...groups(data, 'year'), ...limits.map((l) => String(l.fiscal_year).slice(-2))])]
          .sort()
          .reverse(),
      ],
      ['co', 'บริษัท', groups(data, 'co')],
      ['bank', 'ธนาคาร', groups(data, 'bank')],
      ['type', 'ประเภท', groups(data, 'type')],
      ['st', 'สถานะ', ['active', ...Object.keys(labels)]],
    ]) {
      const select = h(
        'select',
        {
          class: 'input',
          'aria-label': title,
          onchange: (e) => {
            f[key] = e.target.value;
            page = 0;
            drawBody();
          },
        },
        h('option', { value: '' }, 'ทุก' + title),
        values.map((x) =>
          h(
            'option',
            { value: x },
            key === 'st' ? labels[x] || 'ยังมีผล' : key === 'year' && /^\d\d$/.test(x) ? '25' + x : x,
          ),
        ),
      );
      select.value = f[key];
      filters.append(h('label', null, title, select));
    }
    const search = h('input', {
      type: 'search',
      class: 'input',
      value: f.text,
      placeholder: 'เลขหนังสือ เรื่อง หน่วยงาน หรือสัญญา',
      'aria-label': 'ค้นหาทะเบียน',
      oninput: (e) => {
        f.text = e.target.value;
        page = 0;
        drawBody();
      },
    });
    filters.append(h('label', { class: 'grow' }, 'ค้นหา', search));
    if (selection)
      filters.append(
        btn(
          selectionLabel + ' ×',
          () => {
            selection = null;
            view = originView;
            draw();
          },
          'subtle',
        ),
      );
    if (projectFilter) filters.append(link('ล้างตัวกรองโครงการ', 'list'));
  }
  function draw() {
    if (!alive) return;
    header.replaceChildren();
    nav.replaceChildren();
    filters.replaceChildren();
    body.replaceChildren();
    nav.hidden = filters.hidden = Boolean(detailId);
    if (detailId) {
      const found = data.find((r) => r.id === detailId);
      if (found) detail(found);
      else body.append(section('ไม่พบหนังสือค้ำ', link('กลับทะเบียน', 'list')));
      return;
    }
    pageHeader(header, {
      title: 'หนังสือค้ำประกัน (LG)',
      subtitle: 'ติดตามวันครบกำหนด การรับคืน และวงเงินที่ใช้ร่วมกัน',
      actions: [
        { label: 'ส่งออก CSV', onClick: () => exportRows(visible) },
        { label: 'พิมพ์', onClick: () => window.print() },
        can('write') && { label: 'เพิ่มหนังสือค้ำ', primary: true, icon: 'plus', onClick: () => edit(null) },
      ],
    });
    for (const [id, label] of Object.entries(views)) {
      const tab = h(
        'a',
        {
          href: '#/' + ROUTE + '/' + id + filterSuffix(),
          onclick: (event) => {
            event.currentTarget.href = '#/' + ROUTE + '/' + id + filterSuffix();
          },
          class: 'tab' + (view === id ? ' active' : ''),
          'aria-current': view === id ? 'page' : null,
        },
        label,
      );
      nav.append(tab);
    }
    buildFilters();
    drawBody();
  }
  function drawBody() {
    body.replaceChildren();
    // the numbers on the station line follow every other filter; the station picked narrows the list tab only
    const scoped = data.filter(
      (r) =>
        (!projectFilter || r.db.project_id === projectFilter) &&
        (!selection || selection.has(r.id)) &&
        ['year', 'co', 'bank', 'type'].every((k) => !f[k] || r[k] === f[k]) &&
        (!f.st || (f.st === 'active' ? isActive(r) : r.st === f.st)) &&
        ([r.subj, r.agency, r.agc, r.lgNo, r.ctNo, r.co, r.bank, r.type, projectLabel(jobs.get(r.db.project_id))]
          .join(' ')
          .toLowerCase()
          .includes(f.text.trim().toLowerCase()) ||
          (Boolean(jobKey(f.text)) && jobKey(jobs.get(r.db.project_id)?.job_no).includes(jobKey(f.text)))),
    );
    visible =
      view === 'list' && stationFilter ? scoped.filter((r) => stationOf(r, day).bucket === stationFilter) : scoped;
    if (view === 'list')
      body.append(
        stationCountLine(guaranteeCounts(scoped.map((r) => stationOf(r, day))), {
          selected: stationFilter,
          total: scoped.length,
          stations: LG_STATIONS,
          rowsFor:key=>scoped.filter(r=>!key || stationOf(r,day).bucket===key).map(r=>[r.lgNo || r.subj,fmtM(r.amtLg)]),
          title: 'หนังสืออยู่ที่สถานีไหน',
          hint: 'แตะสถานีเพื่อดูเฉพาะหนังสือที่อยู่ที่นั่น',
          label: 'จำนวนหนังสือค้ำในแต่ละสถานี',
          unit: 'ฉบับ',
          chips: [['no_end', 'ไม่ระบุวันสิ้นสุด', 'warn']],
          fit: true,
          onPick: (key) => {
            // the line is drawn again: keep the keyboard on the button that was pressed
            const pressed = [...body.querySelectorAll('.pst-count button')].indexOf(document.activeElement);
            stationFilter = key;
            page = 0;
            drawBody();
            if (pressed >= 0) body.querySelectorAll('.pst-count button')[pressed]?.focus();
          },
        }),
      );
    const years = groups(limits, 'fiscal_year'),
      requestedYear = /^\d\d$/.test(f.year) ? 2500 + Number(f.year) : null;
    const year =
      requestedYear && (view === 'limits' || years.includes(requestedYear))
        ? requestedYear
        : years.at(-1) || null;
    const pools = poolRows(limits, year).filter(
      (p) =>
        (!f.bank || p.bank === f.bank) && (!f.co || p.owner === f.co || p.members.some((m) => m.co === f.co)),
    );
    const report = brief(visible, pools, year || '—', today);
    if (['executive', 'analysis', 'list'].includes(view)) {
      const kpi = (label, value, hint, rows, tone = '') =>
        cardPeek(h(
          'button',
          { type: 'button', class: 'kpi lg-kpi ' + tone },
          h('span', { class: 'kpi-label' }, label),
          h('strong', { class: 'kpi-value' }, value),
          h('small', { class: 'kpi-hint' }, hint),
        ), () => ({ title:label,value,detail:hint, onAll:()=>picked(rows,label),
          rows:rows.map(r=>[r.lgNo || r.subj,[r.bank,fmtDate(r.dEnd),fmtM(r.amtLg)].join(' · ')])
        }));
      body.append(
        h(
          'div',
          { class: 'kpi-grid lg-kpis' },
          kpi(
            'เงินค้ำที่ยังมีผล',
            fmtM(amount(report.active)),
            report.active.length + ' ฉบับ · บาท',
            report.active,
          ),
          kpi('ครบใน 90 วัน', String(report.soon90.length), 'ฉบับ · เตรียมรับคืน', report.soon90, 'warn'),
          kpi(
            'เลยกำหนด ยังไม่คืน',
            String(visible.filter((r) => ['late', 'old'].includes(r.st)).length),
            'ฉบับ · รวมทุกประเภท',
            visible.filter((r) => ['late', 'old'].includes(r.st)),
            'danger',
          ),
        ),
      );
    }

    const jump = (label, rows) =>
      btn(label + ' · ' + rows.length + ' ฉบับ', () => picked(rows, label), 'subtle');
    if (view === 'list') {
      const totalPages = Math.max(1, Math.ceil(visible.length / 25));
      page = Math.min(page, totalPages - 1);
      body.append(
        section(
          'รายการทั้งหมด',
          h(
            'p',
            null,
            'พบ ' +
              visible.length +
              ' ฉบับ · เงินค้ำที่ระบุ ' +
              money(amount(visible)) +
              ' · ไม่ระบุยอด ' +
              visible.filter((r) => r.amtLg == null).length +
              ' ฉบับ',
          ),
          visible.length
            ? h('div', { class: 'lg-screen' }, table(visible.slice(25 * page, 25 * page + 25)))
            : h('p', { class: 'empty' }, 'ไม่พบรายการตามตัวกรองนี้'),
          visible.length ? h('div', { class: 'lg-print' }) : null,
          visible.length > 25
            ? h(
                'div',
                { class: 'lg-pages' },
                btn('ก่อนหน้า', () => {
                  if (page > 0) {
                    page--;
                    drawBody();
                  }
                }),
                h('span', null, 'หน้า ' + (page + 1) + ' / ' + totalPages),
                btn('ถัดไป', () => {
                  if (page + 1 < totalPages) {
                    page++;
                    drawBody();
                  }
                }),
              )
            : null,
        ),
      );
    } else if (view === 'follow') {
      const issues = dataIssues(visible);
      body.append(
        section(
          'ต้องติดตาม',
          h(
            'div',
            { class: 'lg-actions' },
            jump('ครบกำหนดใน 90 วัน', report.soon90),
            jump(
              'เลยกำหนด ยังไม่คืน',
              visible.filter((r) => ['late', 'old'].includes(r.st)),
            ),
            jump('รอออกหนังสือ', report.waiting),
            jump(
              'ไม่มีวันสิ้นสุด',
              visible.filter((r) => r.st === 'na'),
            ),
          ),
        ),
        section(
          'ใกล้ครบตามช่วงเวลา',
          h(
            'div',
            { class: 'lg-actions' },
            [
              [0, 30],
              [31, 60],
              [61, 90],
            ].map(([min, max]) => {
              const rs = report.soon90.filter((r) => r.days >= min && r.days <= max);
              return jump(min + '–' + max + ' วัน', rs);
            }),
          ),
        ),
        section(
          'อายุของรายการเลยกำหนด',
          h(
            'div',
            { class: 'lg-actions' },
            agingBuckets(visible).map((g) => jump(g.label, g.recs)),
          ),
        ),
        section(
          'ตรวจคุณภาพข้อมูล',
          issues.length
            ? issues.map((g) =>
                h('div', { class: 'lg-finding' }, jump(g.label, g.recs), h('small', null, g.hint)),
              )
            : 'ไม่พบจุดที่ต้องแก้',
        ),
      );
    } else if (view === 'timeline') {
      const dated = visible.filter((r) => r.dEnd).sort((a, b) => a.dEnd - b.dEnd);
      const months = new Map();
      for (const row of dated) {
        const m = iso(row.dEnd).slice(0, 7);
        if (!months.has(m)) months.set(m, []);
        months.get(m).push(row);
      }
      const schedule = releaseSchedule(visible, 6, today);
      const summaryChart = h('div');
      graphic(
        summaryChart,
        'ครบกำหนดใน 6 เดือนข้างหน้า',
        'เฉพาะหนังสือที่ยังมีผล · เริ่มจากเดือนปัจจุบัน',
        schedule,
        (r) => r.label,
        (r) => r.n,
        'ฉบับ',
        'ordered',
      );
      body.append(
        summaryChart,
        section(
          'กำหนดสิ้นสุดรายเดือน',
          h(
            'p',
            null,
            'แสดง ' +
              dated.length +
              ' ฉบับที่มีวันสิ้นสุด · ไม่มีวันสิ้นสุด ' +
              (visible.length - dated.length) +
              ' ฉบับ',
          ),
          [...months].map(([, rs]) =>
            h(
              'details',
              { class: 'lg-month', open: rs.some(isActive) },
              h(
                'summary',
                null,
                rs[0].dEnd.toLocaleDateString('th-TH', { year: 'numeric', month: 'long' }) +
                  ' · ' +
                  rs.length +
                  ' ฉบับ · ' +
                  money(amount(rs)),
              ),
              table(rs),
            ),
          ),
          !dated.length ? 'ยังไม่มีวันสิ้นสุดในรายการที่เลือก' : null,
        ),
      );
    } else if (view === 'limits') {
      body.append(
        section(
          'วงเงินธนาคาร' + (year ? ' ปีงบ ' + year : ''),
          h('p', null, 'ยอดคงเหลือตามธนาคาร แยกจากเงินค้ำของหนังสือแต่ละฉบับ เลือกปีงบเพื่อดูยอดย้อนหลัง'),
          can('write') ? btn('เพิ่มวงเงิน', () => editLimit(null)) : null,
          ...pools.map((p) =>
            h(
              'div',
              { class: 'lg-finding' },
              h('strong', null, p.bank + ' ' + p.branch + ' · ' + p.owner),
              h(
                'p',
                null,
                'อนุมัติ ' + money(p.total) + ' · ใช้ ' + money(p.used) + ' · คงเหลือ ' + money(p.left),
              ),
              jump('รายการใช้ร่วม', poolRecords(visible, p, year)),
              can('write') ? btn('แก้ไขวงเงิน', () => editLimit(limits.find((x) => x.id === p.id))) : null,
            ),
          ),
          !pools.length ? 'ยังไม่มีวงเงินของปีและธนาคารที่เลือก' : null,
        ),
      );
      const loose = limits.filter(
        (x) =>
          x.fiscal_year === year &&
          x.collateral &&
          (!f.co || x.owner_code === f.co) &&
          (!f.bank || x.bank === f.bank),
      );
      if (loose.length)
        body.append(
          section(
            'หลักประกันนอกวงเงินธนาคาร',
            loose.map((x) => h('p', null, x.bank + ' · ' + x.owner_code + ' · ' + money(x.reported_used))),
          ),
        );
    } else {
      if (year && requestedYear && requestedYear !== year)
        body.append(
          h(
            'p',
            { class: 'alert info' },
            'ไม่พบยอดวงเงินปีงบ ' +
              requestedYear +
              ' ใช้ยอดธนาคารล่าสุดปีงบ ' +
              year +
              ' ส่วนหนังสือค้ำยังเป็นปีที่เลือก',
          ),
        );
      body.append(
        section(
          'สรุปสถานการณ์',
          h(
            'ul',
            { class: 'lg-facts' },
            report.facts.map((x) => h('li', null, x)),
          ),
        ),
      );
      if (view === 'analysis')
        body.append(
          section(
            'วิเคราะห์',
            report.analysis.map((x) => h('p', null, x.text)),
          ),
          section(
            'แนะนำการตัดสินใจ',
            report.recommendations.map((x) =>
              h(
                'div',
                { class: 'lg-finding' },
                h('p', null, x.text),
                jump('ดูรายการที่เกี่ยวข้อง', x.rows || visible),
              ),
            ),
          ),
        );
      const charts = h('div', { class: 'grid-2' });
      body.append(charts);
      if (view === 'executive') {
        const schedule = releaseSchedule(visible, 6, today);
        graphic(
          charts,
          'เงินค้ำที่จะครบกำหนด',
          'นับเดือนปัจจุบันเป็นเดือนแรก',
          schedule,
          (r) => r.label,
          (r) => r.amt,
          'บาท',
          'ordered',
        );
        graphic(
          charts,
          'วงเงินคงเหลือแยกธนาคาร',
          'ยอดตามวงเงินปีงบ ' + (year || '—'),
          pools,
          (r) => r.bank + ' ' + r.branch,
          (r) => r.left,
        );
        body.append(
          section(
            'เปิดรายการ',
            jump('ภาระค้ำที่ยังมีผล', report.active),
            jump('รอออกหนังสือ', report.waiting),
            jump('ครบกำหนดใน 90 วัน', report.soon90),
          ),
        );
      } else {
        graphic(
          charts,
          'ภาระค้ำแยกหน่วยงาน',
          'เฉพาะหนังสือที่ยังมีผล',
          report.byAg,
          (r) => r.key,
          (r) => r.amt,
        );
        graphic(
          charts,
          'ภาระค้ำแยกธนาคาร',
          'สัดส่วนคำนวณจากยอดค้ำที่ระบุ',
          report.byBank,
          (r) => r.key,
          (r) => r.amt,
          'บาท',
          'donut',
        );
        const fees = groupBy(
            report.active.filter((r) => r.feeMo),
            'bank',
          ),
          ratio = ratioStats(report.active);
        body.append(
          section(
            'ค่าธรรมเนียมที่บันทึกต่อเดือน',
            fees.length
              ? fees.map((g) => h('p', null, jump(g.key, g.recs), ' ' + money(g.fee)))
              : 'ยังไม่มีค่าธรรมเนียมรายเดือนที่บันทึก',
          ),
          section(
            'อัตราเงินค้ำต่อมูลค่างาน',
            h(
              'p',
              null,
              'ค่ากลาง ' +
                (ratio.median == null ? '—' : ratio.median.toFixed(2) + '%') +
                ' · คำนวณได้ ' +
                ratio.counted +
                ' ฉบับ',
            ),
            ratio.bins.map((g) => jump(g.label, g.recs)),
          ),
          section(
            '10 รายการที่ผูกวงเงินมากที่สุด',
            table(
              report.active
                .filter((r) => r.amtLg)
                .sort((a, b) => b.amtLg - a.amtLg)
                .slice(0, 10),
            ),
          ),
        );
      }
    }
  }
  async function load() {
    body.replaceChildren();
    loadingBox(body);
    try {
      const [records, pools, issuers, projects] = await Promise.all([
        all(() => sb.from('erp_guarantees').select('*').is('deleted_at', null)),
        all(() => sb.from('erp_guarantee_limits').select('*').is('deleted_at', null)),
        all(() => sb.from('erp_company').select('id,code,color')),
        // job numbers are extra information: the register opens without them
        routeAllowed(user(), 'projects/list')
          ? loadJobProjects(sb, 'id,code,name').catch((error) => (console.warn('lg: projects', error), []))
          : [],
      ]);
      if (!alive) return;
      data = records
        .map((r) => fromDB(r, today))
        .sort(
          (a, b) =>
            (b.db.source_row || 0) - (a.db.source_row || 0) ||
            String(b.db.created_at).localeCompare(String(a.db.created_at)),
        );
      limits = pools;
      companies = issuers;
      jobs = new Map(projects.map((x) => [x.id, x]));
      draw();
    } catch (e) {
      if (alive) body.replaceChildren(section('เปิดทะเบียนไม่สำเร็จ', dbError(e), btn('ลองอีกครั้ง', load)));
    }
  }
  const printAll = () => {
    const host = root.querySelector('.lg-print');
    if (host) host.replaceChildren(table(visible));
  };
  const afterPrint = () => root.querySelector('.lg-print')?.replaceChildren();
  window.addEventListener('beforeprint', printAll);
  window.addEventListener('afterprint', afterPrint);
  load();
  return () => {
    alive = false;
    window.removeEventListener('beforeprint', printAll);
    window.removeEventListener('afterprint', afterPrint);
  };
}
