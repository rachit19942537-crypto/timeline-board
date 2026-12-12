import { splitIncludedVat } from '../sales-pending-data.js';
import { pendingInvoices } from './sales-pending.js';
import { salesInsights } from './sales-insights.js';
import {
  sb,
  h,
  can,
  fmt,
  dataTable,
  pageHeader,
  openModal,
  openForm,
  confirmBox,
  dbError,
  toast,
} from '../core.js';
import { columnChart, ringChart } from '../charts.js';
import { heroKpi, section, heatmap, empty, skeleton } from '../insights-kit.js';
import {
  classify,
  meanBill,
  salesBreakdown,
  matches,
  registerTotals,
  partsDate,
  amountKeys,
} from '../sales-history-data.js';

import { dimensions, productPanel } from './sales-product.js';
import { configTables, openProductSettings } from './sales-product-settings.js';

const tableName = 'erp_sales_history',
  title = 'ยอดขายย้อนหลัง';
const groups = [
  [
    'ข้อมูลงาน',
    {
      company_code: 'บริษัท',
      dept: 'หน่วยงาน',
      office: 'สำนักงาน',
      job_no: 'เลขงาน',
      item: 'รายการสินค้าและงาน',
      brand: 'ยี่ห้อ',
      model: 'รุ่น',
      serial_no: 'หมายเลขเครื่อง',
      qty: 'จำนวน',
      contract_no: 'เลขสัญญา',
    },
  ],
  [
    'ยอดเงินตามทะเบียน',
    {
      amount_before_vat: 'ก่อน VAT',
      vat: 'ภาษีมูลค่าเพิ่ม',
      amount_total: 'รวม VAT',
      wht: 'ภาษีหัก ณ ที่จ่าย',
      amount_net: 'สุทธิ',
    },
  ],
  [
    'วางบิลและรับเงิน',
    {
      bill_day: 'วันวางบิลตามต้นทาง',
      bill_month: 'เดือนวางบิลตามต้นทาง',
      bill_year_be: 'ปีวางบิล พ.ศ.',
      bill_date: 'วันที่วางบิล',
      received_day: 'วันรับเงินตามต้นทาง',
      received_month: 'เดือนรับเงินตามต้นทาง',
      received_year_be: 'ปีรับเงิน พ.ศ.',
      received_date: 'วันที่รับเงิน',
      days_to_pay: 'จำนวนวันถึงรับเงิน',
    },
  ],
  [
    'ข้อมูลการขาย',
    {
      status: 'สถานะ',
      channel: 'ช่องทาง',
      job_type: 'ประเภทงาน',
      purchase_method: 'วิธีจัดซื้อ',
      purchase_kind: 'ประเภทการจัดซื้อ',
      invoice_no: 'เลขใบแจ้งหนี้',
      receipt_no: 'เลขใบเสร็จ',
      intercompany: 'ขายระหว่างกัน',
    },
  ],
];
const audit = {
  id: 'รหัสรายการ',
  legacy_key: 'รหัสนำเข้า',
  source_row: 'แถวต้นทาง',
  created_at: 'สร้างเมื่อ',
  created_by: 'รหัสผู้สร้าง',
  updated_at: 'แก้ไขเมื่อ',
  deleted_at: 'ลบเมื่อ',
};
const labels = Object.assign({}, ...groups.map(([, cols]) => cols));
const decimals = new Set(['qty', ...amountKeys, 'vat', 'wht']);
const integers = new Set([
  'bill_day',
  'bill_month',
  'bill_year_be',
  'received_day',
  'received_month',
  'received_year_be',
  'days_to_pay',
]);
const fields = Object.entries(labels).map(([key, label]) => {
  const field = { key, label, nullable: true };
  if (key === 'item') return { ...field, type: 'textarea', full: true };
  if (key.endsWith('_date')) return { ...field, type: 'date' };
  if (key === 'intercompany') return { ...field, type: 'checkbox' };
  if (decimals.has(key))
    return {
      ...field,
      validate: (v) =>
        v == null || /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v) ? '' : 'กรอกจำนวนเต็มหรือทศนิยม',
    };
  if (integers.has(key))
    return {
      ...field,
      type: 'number',
      step: 1,
      validate: (v) =>
        v == null || (Number.isInteger(v) && v >= -2147483648 && v <= 2147483647)
          ? ''
          : 'กรอกจำนวนเต็มที่ถูกต้อง',
    };
  return field;
});
const button = (label, onclick) => h('button', { type: 'button', class: 'btn', onclick }, label);
const currencyFormat = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v) => (v == null ? '—' : currencyFormat.format(v));
const selectFields = [
  ...Object.keys(audit),
  'product_group_override',
  'work_kind_override',
  ...Object.keys(labels).map((k) => (decimals.has(k) ? k + '::text' : k)),
].join(',');
function showValue(key, value) {
  if (value == null) return '—';
  if (key === 'intercompany') return value ? 'ใช่' : 'ไม่ใช่';
  if (key.endsWith('_date')) return fmt.date(value);
  if (key.endsWith('_at')) return fmt.dateTime(value);
  if (decimals.has(key))
    return String(value).replace(
      /^([+-]?)(\d+)/,
      (_, sign, int) => sign + int.replace(/\B(?=(\d{3})+(?!\d))/g, ','),
    );
  return String(value);
}
function amountCard(label, amount, spark, note) {
  const exact = amount == null ? '—' : money(amount) + ' บาท';
  const value = Math.abs(Number(amount)) >= 1000000 ? money(Number(amount) / 1000000) + ' ล้านบาท' : exact;
  const card = heroKpi({ label, value, spark, sub: value === exact ? null : exact });
  card.title = exact;
  if (note) card.append(h('small', {}, note));
  return card;
}

function foldPanel(key, title, content) {
  const storageKey = 'sales-history.fold.' + key;
  let open = false;
  try { open = localStorage.getItem(storageKey) === 'open'; } catch {}
  const panel = h('details', { class: 'ins-section sh-fold', open }, h('summary', {}, title), content);
  panel.ontoggle = () => {
    if (panel.isConnected) try { localStorage.setItem(storageKey, panel.open ? 'open' : 'closed'); } catch {}
  };
  return panel;
}

function blankBill(row) {
  const amounts = [...amountKeys, 'vat', 'wht'].map(k => row[k]).filter(v => v != null && v !== '');
  return !row.item?.trim() && !row.job_no?.trim() && amounts.length > 0 && amounts.every(v => Number(v) === 0);
}

export async function mountSalesHistory(root) {
  root.classList.add('sh-report');
  const style = new URL('./sales-history.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + style + '"]'))
    document.head.append(h('link', { rel: 'stylesheet', href: style }));
  const admin = can('admin'),
    filters = {},
    controls = {},
    optionsHost = h('div', { class: 'sh-filters' }),
    notes = h('p', { class: 'dim', 'aria-live': 'polite' });
  const list = h('div', { id: 'sh-register' }),
    exclude = h('input', { type: 'checkbox', checked: true, onchange: draw });
  let rows = [],
    active = true,
    serial = 0;
  let rules = [],
    aliases = [],
    dimension = 'group',
    ready = false;
  const insightState = {};
  let departments = null, departmentLabel = '';
  let currentRows = [];
  const toolsHost = h('div', {class:'si-tools'});
  const productInputs = {},
    productLists = {},
    remainder = {};
  function settings() {
    if (!admin) return;
    if (!ready) return toast('กรุณารอให้ทะเบียนโหลดสำเร็จก่อน');
    openProductSettings({ rows, rules, aliases, exclude: exclude.checked }, refresh);
  }
  pageHeader(root, {
    title,
    subtitle: 'ทะเบียนยอดขายตามเอกสารต้นทาง',
    actions: admin
      ? [
          { label: 'ตั้งค่าการแยกสินค้า', onClick: settings },
          { label: 'เพิ่มรายการ', primary: true, onClick: () => edit() },
        ]
      : [],
  });
  const summary = h('div', { class: 'sh-summary' }, skeleton());
  const search = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'เลขงาน สินค้า เลขสัญญา หรือสำนักงาน',
    oninput: (e) => {
      filters.search = e.target.value;
      draw();
    },
  });
  const extra = h('div', { class: 'sh-extra', id: 'sh-more', hidden: true });
  const more = button('ตัวกรองเพิ่ม', () => {
    extra.hidden = !extra.hidden;
    more.setAttribute('aria-expanded', String(!extra.hidden));
  });
  more.setAttribute('aria-controls', extra.id);
  more.setAttribute('aria-expanded', 'false');
  const chips = h('div', { class: 'sh-filter-chips' });
  const clear = button('ล้างตัวกรอง', () => {
    for (const key of Object.keys({ ...filters, ...remainder })) resetFilter(key);
    draw();
    search.focus();
  });
  function resetFilter(key) {
    if (key === 'dept') { departments = null; departmentLabel = ''; }
    delete filters[key];
    delete remainder[key];
    const input = controls[key] || productInputs[key] || search;
    input.value = '';
  }
  optionsHost.append(h('label', {}, 'ค้นหา', search));
  for (const key of ['bill_year_be', 'company_code', 'dept', 'status']) {
    controls[key] = h('select', {
      class: 'input',
      onchange: (e) => {
        if (key === 'dept') { departments = null; departmentLabel = ''; }
        filters[key] = e.target.value;
        draw();
      },
    });
    (key === 'dept' ? extra : optionsHost).append(h('label', {}, labels[key], controls[key]));
  }
  for (const [key, label] of Object.entries(dimensions)) {
    const id = 'sales-product-filter-' + key;
    const choices = h('datalist', { id });
    const change = () => {
      filters[key] = productInputs[key].value.trim();
      delete remainder[key];
      draw();
    };
    const box = h('input', {
      type: 'search',
      class: 'input',
      list: id,
      placeholder: 'ทั้งหมด · พิมพ์เพื่อค้นหา',
      onchange: change,
      oninput: (e) => {
        if (!e.target.value || [...choices.options].some((o) => o.value === e.target.value)) change();
      },
    });
    productInputs[key] = box;
    productLists[key] = choices;
    extra.append(h('label', {}, label, box, choices));
  }
  optionsHost.append(h('div', { class: 'sh-tools' }, more, clear), extra, chips);
  const showBlank = h('input', { type: 'checkbox', onchange: draw });
  const blankCount = h('span');
  const registerTitle = h('h2', { tabindex: -1 }, 'ตารางบิล');
  const jump = button('ไปที่ตารางบิล ↓', () => {
    registerTitle.scrollIntoView({ block: 'start' });
    registerTitle.focus({ preventScroll: true });
  });
  const pending = pendingInvoices({admin, history: () => rows, refresh, review: (source,warning) => edit(null, source,warning)});
  root.append(
    pending.host,
    optionsHost,
    toolsHost,
    h('label', { class: 'sh-toggle' }, exclude, ' ไม่นับขายระหว่างกันในยอดรวม'),
    jump,
    summary,
    registerTitle,
    h('label', { class: 'sh-toggle' }, showBlank, 'แสดงแถวว่าง', blankCount),
    notes,
    list,
  );
  const columns = ['bill_year_be', 'company_code', 'dept', 'job_no', 'item', 'status', ...amountKeys].map(
    (key) => ({
      key,
      label: labels[key],
      ...(amountKeys.includes(key) ? { align: 'right', format: money } : {}),
      ...(key === 'item' ? { format: v => h('span', { class: 'sh-item', title: v }, v || '—') } : {}),
      ...(key === 'status'
        ? {
            format: (v) =>
              h(
                'span',
                {
                  class: 'sh-status',
                  'data-tone':
                    v === 'รับเงินแล้ว'
                      ? 'paid'
                      : v === 'ยกเลิกบิล' || v === 'ออกใบลดหนี้'
                        ? 'credit'
                        : 'open',
                },
                v || 'ไม่ระบุ',
              ),
          }
        : {}),
      ...(key === 'dept'
        ? {
            format: (v, r) =>
              h(
                'span',
                {},
                v || '—',
                r.intercompany ? h('small', { class: 'badge amber' }, 'ขายระหว่างกัน') : null,
              ),
          }
        : {}),
    }),
  );
  const grid = dataTable(list, { columns, rows: null, onRow: detail, pageSize: 25, empty: 'ไม่พบบิลที่จะแสดง ลองปรับตัวกรองหรือเปิดแสดงแถวว่าง' });
  const foot = h('tfoot');
  grid.el.querySelector('table').append(foot);
  function draw() {
    const selected = rows.filter(
      (r) =>
        matches(r, departments ? {...filters, dept: ''} : filters) &&
        (!departments || departments.has(String(r.dept ?? ''))) &&
        Object.keys(dimensions).every((k) =>
          remainder[k]
            ? remainder[k].has(r.product[k])
            : !filters[k] || r.product[k].toLowerCase() === filters[k].toLowerCase(),
        ),
    );
    currentRows = selected;
    const nonblank = selected.filter(r => !blankBill(r));
    const visible = showBlank.checked ? selected : nonblank;
    grid.update(visible);
    blankCount.textContent = showBlank.checked ? '(มี ' + (selected.length - nonblank.length) + ' แถว)' :
      '(ซ่อน ' + (selected.length - nonblank.length) + ' แถว)';
    const keys = Object.keys({ ...filters, ...remainder }).filter(k => filters[k] || remainder[k]);
    more.textContent = 'ตัวกรองเพิ่ม (' + keys.filter(k => k === 'dept' || k in dimensions).length + ')';
    clear.disabled = !keys.length;
    chips.replaceChildren(...keys.map(key => {
      const label = (labels[key] || dimensions[key] || 'ค้นหา') + ' · ' + (remainder[key] ? productInputs[key].value : filters[key]);
      const chip = button(label + ' ×', () => { resetFilter(key); draw(); more.focus(); });
      chip.setAttribute('aria-label', 'ลบตัวกรอง ' + label);
      return chip;
    }));
    const { count, totals } = registerTotals(selected, exclude.checked);
    const counted = exclude.checked ? selected.filter((row) => !row.intercompany) : selected;
    const { known, years, months, companies, statuses } = salesBreakdown(counted);
    const baht = (amount) => (amount == null ? '—' : money(amount) + ' บาท');
    function setFilter(key, value) {
      filters[key] = controls[key].value === value ? '' : value;
      controls[key].value = filters[key];
      draw();
      controls[key].focus();
    }
    const yearly = years.map((row) => ({
      ...row,
      colour: 'var(--viz-blue)',
      key: row.label,
      hint: 'กดเพื่อกรองปีนี้',
      open: () => setFilter('bill_year_be', row.label),
    }));
    const sorted = companies.filter((c) => c.value != null).sort((a, b) => b.value - a.value);
    const signed = sorted.some((r) => r.value < 0);
    const slices =
      sorted.length <= 6 || signed
        ? sorted
        : [
            ...sorted.slice(0, 5),
            {
              label: 'บริษัทอื่น',
              value: sorted.slice(5).reduce((s, r) => s + r.value, 0),
              count: sorted.slice(5).reduce((s, r) => s + r.count, 0),
            },
          ];
    for (const slice of slices) {
      if (controls.company_code.value === slice.label || [...controls.company_code.options].some(o => o.value === slice.label))
        slice.open = () => setFilter('company_code', slice.label);
    }
    summary.replaceChildren(
      h(
        'div',
        { class: 'sh-kpis' },
        amountCard('ยอดขายก่อน VAT', totals.amount_before_vat, years.length > 1 ? years.map(r => r.value) : null),
        amountCard('ยอดรวม VAT', totals.amount_total),
        amountCard('ยอดสุทธิ', totals.amount_net),
        Object.assign(heroKpi({ label: 'จำนวนบิล', value: fmt.num(count) + ' บิล', sub: 'นับในยอดรวม ' + fmt.num(count) + ' บิล' }), { title: fmt.num(count) + ' บิล' }),
        amountCard('เฉลี่ยต่อบิลก่อน VAT', meanBill(totals.amount_before_vat, known), null,
          'จาก ' + fmt.num(known) + ' บิลที่ระบุยอด'),
      ),
      salesInsights(counted, {rules, aliases}, insightState, (agencies,label) => {
        departments = new Set(agencies);
        departmentLabel = filters.dept = label;
        controls.dept.value = agencies.length === 1 ? agencies[0] : '';
        draw();
        jump.click();
      }, detail),
      h(
        'div',
        { class: 'sh-panels' },
        section(
          'ยอดก่อน VAT ตามปีวางบิล',
          columnChart(yearly, { unit: 'บาท', label: 'ยอดก่อน VAT ตามปีวางบิล' }),
        ),
        section(
          'ยอดก่อน VAT ตามบริษัท',
          signed ? columnChart(slices, { unit: 'บาท' }) : ringChart(slices, { unit: 'บาท' }),
        ),
      ),
      productPanel(
        counted,
        dimension,
        (key) => {
          dimension = key;
          draw();
          summary.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
        },
        (label, others) => {
          if (others) {
            remainder[dimension] = new Set(others);
            productInputs[dimension].value = 'อันดับที่เหลือ (' + others.length + ' กลุ่ม)';
          } else {
            delete remainder[dimension];
            filters[dimension] = filters[dimension] === label ? '' : label;
            productInputs[dimension].value = filters[dimension];
          }
          draw();
          (extra.hidden ? more : productInputs[dimension]).focus();
        },
      ),
      foldPanel('month', 'ยอดก่อน VAT รายเดือน', heatmap(months, { unit: 'บาท' })),
      foldPanel('status',
        'ยอดก่อน VAT ตามสถานะ',
        statuses.length
          ? h(
              'div',
              { class: 'sh-chips' },
              statuses.map((row) =>
                h(
                  'div',
                  { class: 'sh-stat-chip' },
                  h('span', {}, row.label),
                  h('b', {}, baht(row.amount)),
                  h('small', {}, fmt.num(row.count) + ' บิล'),
                ),
              ),
            )
          : empty(),
      ),
    );
    notes.textContent =
      'ทั้งหมด ' + fmt.num(selected.length) + ' รายการ · แสดง ' + fmt.num(visible.length) +
      ' · ซ่อนแถวว่าง ' + fmt.num(selected.length-visible.length) +
      ' · คิดยอดจาก ' + fmt.num(count) + ' บิล' +
      (exclude.checked ? ' (ไม่นับขายระหว่างกัน ' + fmt.num(selected.length-count) + ' บิล)' : ' (รวมขายระหว่างกัน)');
    foot.replaceChildren(
      h(
        'tr',
        {},
        h('th', { colspan: 6, scope: 'row' }, 'รวมตามตัวกรอง (บาท)'),
        amountKeys.map((k) => h('td', { class: 'right', 'data-label': labels[k] }, money(totals[k]))),
      ),
    );
  }
  async function refresh() {
    ready = false;
    const token = ++serial;
    try {
      const loaded = [];
      for (let start = 0; ; start += 500) {
        const { data, error } = await sb
          .from(tableName)
          .select(selectFields)
          .is('deleted_at', null)
          .order('bill_year_be', { ascending: false, nullsFirst: false })
          .order('id')
          .range(start, start + 499);
        if (!active || token !== serial) return;
        if (error) throw error;
        loaded.push(...data);
        if (data.length < 500) break;
      }
      async function loadConfig(name) {
        const result = [];
        for (let start = 0; ; start += 500) {
          const { data, error } = await sb
            .from(name)
            .select('*')
            .order('id')
            .range(start, start + 499);
          if (error) throw error;
          result.push(...data);
          if (data.length < 500) return result;
        }
      }
      const config = await Promise.all([loadConfig(configTables.rules), loadConfig(configTables.aliases)]);
      if (!active || token !== serial) return;
      [rules, aliases] = config;
      rows = loaded.map((r) => ({ ...r, product: classify(r, rules, aliases) }));
      ready = true;
      pending.updateHistory();
      for (const key of Object.keys(dimensions)) {
        const values = [...new Set(rows.map((r) => r.product[key]))].sort((a, b) => a.localeCompare(b, 'th'));
        productLists[key].replaceChildren(...values.map((value) => h('option', { value }, value)));
      }
      for (const [key, select] of Object.entries(controls)) {
        const values = [
          ...new Set(
            rows
              .map((r) => r[key])
              .filter((v) => v != null && v !== '')
              .map(String),
          ),
        ].sort((a, b) => (key === 'bill_year_be' ? Number(b) - Number(a) : a.localeCompare(b, 'th')));
        select.replaceChildren(
          h('option', { value: '' }, 'ทั้งหมด'),
          ...values.map((v) => h('option', { value: v }, v)),
        );
        select.value = values.includes(filters[key]) ? filters[key] : '';
        if (key === 'dept' && departments) filters.dept = departmentLabel;
        else filters[key] = select.value;
      }
      draw();
    } catch (e) {
      if (active && token === serial) {
        rows = [];
        grid.update([]);
        foot.replaceChildren();
        summary.replaceChildren();
        notes.replaceChildren('โหลดทะเบียนไม่สำเร็จ · ' + dbError(e) + ' ', button('ลองใหม่', refresh));
      }
    }
  }
  function detail(row) {
    const modal = openModal({ title: row.job_no || 'รายละเอียดยอดขายย้อนหลัง' });
    modal.backdrop.classList.add('sh-drawer');
    const product = row.product;
    modal.body.append(
      h('h4', {}, 'แยกตามสินค้า'),
      h(
        'dl',
        {},
        Object.entries(dimensions).map(([key, label]) => [
          h('dt', {}, label),
          h('dd', {}, product[key], product.manual[key] ? h('small', { class: 'badge' }, 'กำหนดเอง') : null),
        ]),
      ),
    );
    if (admin)
      modal.body.append(
        button('กำหนดกลุ่มและลักษณะงาน', async () => {
          modal.close();
          const saved = await openForm({
            title: 'กำหนดเฉพาะบิลนี้',
            fields: [
              { key: 'product_group_override', label: 'กลุ่มสินค้า (เว้นว่างเพื่อใช้กฎ)', nullable: true },
              { key: 'work_kind_override', label: 'ลักษณะงาน (เว้นว่างเพื่อใช้กฎ)', nullable: true },
            ],
            values: row,
            onSubmit: async (values) => {
              const changes = {};
              for (const key of ['product_group_override', 'work_kind_override']) {
                const value = values[key]?.trim() || null;
                if (value !== (row[key] ?? null)) changes[key] = value;
              }
              if (Object.keys(changes).length) await write(row, changes);
            },
          });
          if (saved && active) await refresh();
          if (active) {
            const current = rows.find((r) => r.id === row.id);
            if (current) detail(current);
          }
        }),
      );
    for (const [caption, cols] of [...groups, ['ข้อมูลทะเบียน', audit]]) {
      modal.body.append(
        h('h4', {}, caption),
        h(
          'dl',
          {},
          Object.entries(cols).map(([k, label]) => [h('dt', {}, label), h('dd', {}, showValue(k, row[k]))]),
        ),
      );
    }
    if (admin)
      modal.foot.append(
        button('แก้ไข', () => {
          modal.close();
          edit(row);
        }),
        button('ลบ', () => trash(row, modal)),
      );
    modal.foot.append(button('ปิด', modal.close));
    modal.focusFirst();
  }
  async function write(row, values) {
    let q = row
      ? sb
          .from(tableName)
          .update(values)
          .eq('id', row.id)
          .eq('updated_at', row.updated_at)
          .is('deleted_at', null)
      : sb.from(tableName).insert(values);
    const { data, error } = await q.select('id');
    if (error) throw new Error(dbError(error));
    if (!data?.length) throw new Error('บันทึกไม่ได้ รายการอาจเปลี่ยนแล้ว กรุณาโหลดใหม่');
  }
  async function edit(row = null, source = null, warning = null) {
    if (!admin) return;
    const initial = row || (source ? {
      company_code:source.company_code, dept:source.customer, office:source.office, job_no:source.job_no,
      item:source.item, amount_total:source.total, status:source.status, bill_year_be:source.bill_year_be,
    } : {});
    const saved = await openForm({
      title: source ? 'ตรวจข้อมูลก่อนเข้ายอดขาย' : row ? 'แก้ไขยอดขายย้อนหลัง' : 'เพิ่มยอดขายย้อนหลัง',
      wide: true,
      fields,
      values: initial,
      extra: source ? (host, api) => {
        if (warning) host.append(warning);
        const note = source.bill_year_be ? 'ปี '+source.bill_year_be+' มาจาก'+source.year_hint+' แก้ให้ตรงกับปีที่วางบิลได้' : 'ต้นทางไม่มีปีวางบิล กรุณาตรวจเอกสาร';
        host.append(h('p',{},note),h('p',{class:'dim'},'ช่องว่างคือข้อมูลที่ต้นทางไม่ได้ระบุ ตรวจยอดรวมและภาษีก่อนบันทึก'));
        const split = button('คำนวณก่อน VAT จากยอดรวม (7%)', () => {
          try {
            const parts = splitIncludedVat(api.getValues().amount_total);
            for (const [key,value] of Object.entries(parts)) api.setValue(key,value);
            api.markDirty?.();
          } catch { api.setError('กรอกยอดรวม VAT เป็นบาทและสตางค์ก่อนคำนวณ'); }
        });
        host.append(split); host.parentNode.insertBefore(host,host.previousSibling);
      } : undefined,
      onSubmit: async (input) => {
        const values = Object.fromEntries(Object.keys(labels).map((k) => [k, input[k]]));
        for (const name of ['bill', 'received']) {
          const parts = ['day', 'month', 'year_be'].map((s) => name + '_' + s),
            date = name + '_date';
          const partsChanged = parts.some((k) => (initial[k] ?? null) !== values[k]);
          const dateChanged = (initial[date] ?? null) !== values[date];
          if (partsChanged) {
            const computed = partsDate(...parts.map((k) => values[k]));
            if (dateChanged && values[date] !== computed)
              throw new Error('วันที่และส่วนวัน เดือน ปีต้องตรงกัน');
            values[date] = computed;
          } else if (dateChanged) {
            const [y, m, d] = values[date] ? values[date].split('-').map(Number) : [];
            [values[parts[0]], values[parts[1]], values[parts[2]]] = [
              d ?? null,
              m ?? null,
              y == null ? null : y + 543,
            ];
          }
        }
        if (!Object.entries(values).some(([k, v]) => k !== 'intercompany' && v != null && v !== ''))
          throw new Error('กรอกข้อมูลอย่างน้อยหนึ่งช่อง');
        const changes = Object.fromEntries(
          Object.entries(values).filter(([k, v]) => !row || (row[k] ?? null) !== v),
        );
        if (source) {
          const {data,error} = await sb.rpc('erp_sales_pending_work_apply',{p_source:source.source,p_action:'confirm',
            p_ids:[source.source_id],p_values:values,p_revision:source.revision});
          if (error?.code === '40001') throw Error('ข้อมูลต้นทางเปลี่ยนแล้ว ปิดฟอร์มแล้วเปิดรายการใหม่');
          if (error) throw Error(dbError(error));
          if (!data) throw Error('รายการนี้ไม่อยู่ในคิวแล้ว กรุณาปิดฟอร์มและตรวจรายการอีกครั้ง');
        } else if (Object.keys(changes).length) await write(row, changes);
      },
    });
    if (saved && active) await refresh();
  }
  async function trash(row, modal) {
    if (!admin || !(await confirmBox('ลบรายการนี้ออกจากทะเบียน?', { danger: true }))) return;
    try {
      await write(row, { deleted_at: new Date().toISOString() });
      modal.close();
      await refresh();
    } catch (e) {
      toast(e.message, 'err');
    }
  }
  const toolApi = {
    getRows: () => currentRows.slice(),
    getTotals: () => {
      const result = registerTotals(currentRows, exclude.checked);
      return {...result.totals, ...result};
    },
    classify: row => row.product || classify(row, rules, aliases),
    getFilters: () => [
      ...[...chips.children].map(chip => chip.textContent.replace(/ ×$/, '')),
      exclude.checked ? 'ไม่นับขายระหว่างกันในยอดรวม' : 'รวมขายระหว่างกัน',
    ].join(' · '),
    getState: () => ({
      filters: {...filters}, excludeInternal: exclude.checked, showBlank: showBlank.checked, dimension,
      remainder: Object.fromEntries(Object.entries(remainder).map(([key,set]) => [key,[...set]])),
      departments: departments ? [...departments] : null, departmentLabel,
    }),
    applyState: state => {
      if (!state || typeof state !== 'object') return;
      for (const [key, input] of Object.entries({search, ...controls, ...productInputs})) {
        resetFilter(key);
        const value = state.filters?.[key];
        if (typeof value === 'string') filters[key] = input.value = value;
        const values = state.remainder?.[key];
        if (key in dimensions && Array.isArray(values) && values.every(v=>typeof v==='string')) {
          remainder[key] = new Set(values);
          input.value = 'อันดับที่เหลือ (' + values.length + ' กลุ่ม)';
        }
      }
      if (Array.isArray(state.departments) && state.departments.every(v=>typeof v==='string')) {
        departments = new Set(state.departments);
        departmentLabel = filters.dept = String(state.departmentLabel || filters.dept || '');
        controls.dept.value = departments.size === 1 ? state.departments[0] : '';
      }
      exclude.checked = state.excludeInternal !== false;
      showBlank.checked = state.showBlank === true;
      dimension = Object.hasOwn(dimensions,state.dimension) ? state.dimension : 'group';
      draw();
    },
  };
  const cleanups = [];
  async function optional(file, names) {
    let module;
    try { module = await import('./' + file + '.js'); } catch { return; }
    if (!active) return;
    const css = new URL('./sales-tools.css', import.meta.url).href;
    if (!document.querySelector('link[href="'+css+'"]')) document.head.append(h('link',{rel:'stylesheet',href:css}));
    for (const name of names) {
      if (!active || typeof module[name] !== 'function') continue;
      const host = h('div');
      toolsHost.append(host);
      try {
        const mounted = await module[name](host, toolApi);
        const stop = typeof mounted === 'function' ? mounted : mounted?.stop?.bind(mounted);
        if (stop) { if (active) cleanups.push(stop); else stop(); }
      } catch { host.remove(); }
    }
  }
  refresh().then(() => {
    if (active) {
      pending.load();
      optional('sales-export',['mountExportButton','mountPrintButton']);
      optional('sales-views',['mountSavedViews']);
    }
  });
  return () => {
    pending.stop();
    cleanups.forEach(stop => stop());
    active = false;
  };
}
