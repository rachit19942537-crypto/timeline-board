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
import { matches, registerTotals, partsDate, amountKeys } from '../sales-history-data.js';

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
      validate: (v) => (v == null || /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v) ? '' : 'กรอกจำนวนเต็มหรือทศนิยม'),
    };
  if (integers.has(key))
    return {
      ...field,
      type: 'number',
      step: 1,
      validate: (v) =>
        v == null || (Number.isInteger(v) && v >= -2147483648 && v <= 2147483647) ? '' : 'กรอกจำนวนเต็มที่ถูกต้อง',
    };
  return field;
});
const button = (label, onclick) => h('button', { type: 'button', class: 'btn', onclick }, label);
const currencyFormat = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v) => (v == null ? '—' : currencyFormat.format(v));
const selectFields = [
  ...Object.keys(audit),
  ...Object.keys(labels).map((k) => (decimals.has(k) ? k + '::text' : k)),
].join(',');
function showValue(key, value) {
  if (value == null) return '—';
  if (key === 'intercompany') return value ? 'ใช่' : 'ไม่ใช่';
  if (key.endsWith('_date')) return fmt.date(value);
  if (key.endsWith('_at')) return fmt.dateTime(value);
  return String(value);
}
export async function mountSalesHistory(root) {
  const style = new URL('./sales-history.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + style + '"]'))
    document.head.append(h('link', { rel: 'stylesheet', href: style }));
  const admin = can('admin'),
    filters = {},
    controls = {},
    optionsHost = h('div', { class: 'sh-filters' }),
    notes = h('p', { class: 'dim', 'aria-live': 'polite' });
  const list = h('div'),
    exclude = h('input', { type: 'checkbox', checked: true, onchange: draw });
  let rows = [],
    active = true,
    serial = 0;
  pageHeader(root, {
    title,
    subtitle: 'ทะเบียนยอดขายตามเอกสารต้นทาง',
    actions: admin ? [{ label: 'เพิ่มรายการ', primary: true, onClick: () => edit() }] : [],
  });
  const search = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'เลขงาน สินค้า เลขสัญญา หรือสำนักงาน',
    oninput: (e) => {
      filters.search = e.target.value;
      draw();
    },
  });
  optionsHost.append(h('label', {}, 'ค้นหา', search));
  for (const key of ['bill_year_be', 'company_code', 'dept', 'status']) {
    controls[key] = h('select', {
      class: 'input',
      onchange: (e) => {
        filters[key] = e.target.value;
        draw();
      },
    });
    optionsHost.append(h('label', {}, labels[key], controls[key]));
  }
  root.append(optionsHost, h('label', { class: 'sh-toggle' }, exclude, ' ไม่นับขายระหว่างกันในยอดรวม'), notes, list);
  const columns = ['bill_year_be', 'company_code', 'dept', 'job_no', 'item', ...amountKeys].map((key) => ({
    key,
    label: labels[key],
    ...(amountKeys.includes(key) ? { align: 'right', format: money } : {}),
    ...(key === 'dept'
      ? {
          format: (v, r) =>
            h('span', {}, v || '—', r.intercompany ? h('small', { class: 'badge amber' }, 'ขายระหว่างกัน') : null),
        }
      : {}),
  }));
  const grid = dataTable(list, { columns, rows: null, onRow: detail, pageSize: 25 });
  const foot = h('tfoot');
  grid.el.querySelector('table').append(foot);
  function draw() {
    const selected = rows.filter((r) => matches(r, filters));
    grid.update(selected);
    const { count, totals } = registerTotals(selected, exclude.checked);
    notes.textContent = 'แสดง ' + fmt.num(selected.length) + ' รายการ · นับในยอดรวม ' + fmt.num(count) + ' รายการ';
    foot.replaceChildren(
      h(
        'tr',
        {},
        h('th', { colspan: 5, scope: 'row' }, 'รวมตามตัวกรอง (บาท)'),
        amountKeys.map((k) => h('td', { class: 'right', 'data-label': labels[k] }, money(totals[k]))),
      ),
    );
  }
  async function refresh() {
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
      rows = loaded;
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
        filters[key] = select.value;
      }
      draw();
    } catch (e) {
      if (active && token === serial) {
        notes.replaceChildren('โหลดทะเบียนไม่สำเร็จ · ' + dbError(e) + ' ', button('ลองใหม่', refresh));
      }
    }
  }
  function detail(row) {
    const modal = openModal({ title: row.job_no || 'รายละเอียดยอดขายย้อนหลัง' });
    modal.backdrop.classList.add('sh-drawer');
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
      ? sb.from(tableName).update(values).eq('id', row.id).eq('updated_at', row.updated_at).is('deleted_at', null)
      : sb.from(tableName).insert(values);
    const { data, error } = await q.select('id');
    if (error) throw new Error(dbError(error));
    if (!data?.length) throw new Error('บันทึกไม่ได้ รายการอาจเปลี่ยนแล้ว กรุณาโหลดใหม่');
  }
  async function edit(row = null) {
    if (!admin) return;
    const saved = await openForm({
      title: row ? 'แก้ไขยอดขายย้อนหลัง' : 'เพิ่มยอดขายย้อนหลัง',
      wide: true,
      fields,
      values: row || {},
      onSubmit: async (input) => {
        const values = Object.fromEntries(Object.keys(labels).map((k) => [k, input[k]]));
        for (const name of ['bill', 'received']) {
          const parts = ['day', 'month', 'year_be'].map((s) => name + '_' + s),
            date = name + '_date';
          const partsChanged = parts.some((k) => (row?.[k] ?? null) !== values[k]);
          const dateChanged = (row?.[date] ?? null) !== values[date];
          if (partsChanged) {
            const computed = partsDate(...parts.map((k) => values[k]));
            if (dateChanged && values[date] !== computed) throw new Error('วันที่และส่วนวัน เดือน ปีต้องตรงกัน');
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
        if (Object.keys(changes).length) await write(row, changes);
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
  refresh();
  return () => {
    active = false;
  };
}
