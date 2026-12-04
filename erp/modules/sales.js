import {
  sb, can, h, toast, confirmBox, pageHeader, dataTable, openForm,
  itemsEditor, lookup, nextDocNo, company, printDoc, fmt, statusBadge, dbError, esc, round2,
} from '../core.js';

const QUOTATIONS = 'sales/quotations';
const LIST_LIMIT = 500;
const MAX_MONEY = 999_999_999_999.99;
const MAX_QTY = 99_999_999;
const MAX_UNIT_PRICE = 999_999_999;
const MAX_QUOTE_LINES = 300;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const QUOTE_STATUS = {
  draft: ['ร่าง', 'gray'],
  sent: ['ส่งแล้ว', 'blue'],
  won: ['ได้รับงาน', 'green'],
  lost: ['ไม่ได้งาน', 'amber'],
  cancelled: ['ยกเลิก', 'red'],
};
const ACTIVE_STATUS = { active: ['ใช้งาน', 'green'], inactive: ['ปิดใช้งาน', 'gray'] };
const TRANSITIONS = {
  draft: ['sent', 'cancelled'],
  sent: ['won', 'lost', 'cancelled'],
  won: ['cancelled'],
  lost: ['cancelled'],
  cancelled: [],
};
const TRANSITION_LABELS = {
  sent: 'ระบุว่าส่งแล้ว', won: 'ได้รับงาน', lost: 'ไม่ได้งาน', cancelled: 'ยกเลิกใบเสนอราคา',
};
const QUOTE_SAVE_ERRORS = {
  bad_items: 'รูปแบบรายการสินค้า/บริการไม่ถูกต้อง กรุณาตรวจสอบแล้วลองอีกครั้ง',
  no_items: 'เพิ่มรายการสินค้า/บริการอย่างน้อย 1 รายการ',
  too_many_items: `ใบเสนอราคาหนึ่งฉบับมีได้ไม่เกิน ${MAX_QUOTE_LINES} รายการ`,
  bad_number: 'ยอดเงินหรือจำนวนไม่ถูกต้อง กรุณาตรวจสอบรายการ ส่วนลด และภาษี',
  customer_required: 'กรุณาเลือกลูกค้า',
  not_found: 'ไม่พบใบเสนอราคาที่จะแก้ไข ข้อมูลที่กรอกยังอยู่',
  conflict: 'มีคนแก้ไขใบเสนอราคานี้แล้ว ข้อมูลที่กรอกยังอยู่ กรุณาเปิดข้อมูลล่าสุดในแท็บใหม่เพื่อตรวจสอบ',
  locked_status: 'สถานะใบเสนอราคาเปลี่ยนแล้ว จึงบันทึกฉบับนี้ไม่ได้ ข้อมูลที่กรอกยังอยู่',
};
const QUOTE_FIELDS = 'id,doc_no,doc_date,valid_until,customer_id,title,status,subtotal,discount,vat_rate,vat_amount,total,terms,note,updated_at';
const CUSTOMER_FIELDS = 'id,code,name,tax_id,address,contact_name,phone,email,note,active';
const LINE_FIELDS = 'line_no,product_id,description,qty,unit,unit_price,amount';
const clean = value => String(value ?? '').trim();
const display = value => clean(value) || '—';
const route = (page, suffix = '') => `sales/${page}${suffix ? `/${suffix}` : ''}`;

class FormError extends Error {}

async function query(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

function errorMessage(error) {
  if (error instanceof FormError) return error.message;
  if (error?.code === 'PGRST202') return 'ระบบบันทึกใบเสนอราคายังไม่พร้อม กรุณาติดต่อผู้ดูแลระบบ ข้อมูลที่กรอกยังอยู่';
  if (error?.code === '23505') return 'รหัสหรือเลขเอกสารนี้มีอยู่แล้ว กรุณาตรวจสอบแล้วลองอีกครั้ง';
  if (error?.code === 'P0001' && Object.hasOwn(QUOTE_SAVE_ERRORS, error.message)) return QUOTE_SAVE_ERRORS[error.message];
  return dbError(error);
}

function reportError(error) {
  const message = errorMessage(error);
  toast(message, 'err');
  return message;
}

function checkedNumber(value, label, max, { minimum = 0, decimals = 2, optional = true } = {}) {
  if (clean(value) === '' && !optional) throw new FormError(`กรุณากรอก${label}`);
  const amount = Number(value ?? 0);
  const scale = 10 ** decimals;
  const rounded = Math.round(amount * scale) / scale;
  if (!Number.isFinite(amount) || amount < minimum || amount > max || Math.abs(rounded - amount) > 1e-8) {
    throw new FormError(`${label}ต้องอยู่ระหว่าง ${fmt.num(minimum, decimals)} ถึง ${fmt.num(max, decimals)} และมีทศนิยมไม่เกิน ${decimals} ตำแหน่ง`);
  }
  return rounded;
}

function requiredText(value, label) {
  const result = clean(value);
  if (!result) throw new FormError(`กรุณากรอก${label}`);
  return result;
}

function loadPage(root, fn) {
  root.replaceChildren(h('p', { class: 'loading', role: 'status' }, 'กำลังโหลดข้อมูล…'));
  Promise.resolve().then(fn).catch(error => {
    if (!root.isConnected) return;
    root.replaceChildren(h('section', { class: 'card sales-load-error' },
      h('p', { role: 'alert' }, reportError(error)),
      button('ลองใหม่', () => loadPage(root, fn)),
    ));
  });
}

function pageMount(el, renderer) {
  if (!document.querySelector('link[data-erp-sales]')) {
    document.head.append(h('link', {
      rel: 'stylesheet',
      href: new URL('./sales.css', import.meta.url).href,
      'data-erp-sales': '',
    }));
  }
  const root = h('div', { class: 'erp-sales' });
  el.append(root);
  loadPage(root, () => renderer(root));
  return () => root.remove();
}

function button(label, onClick, classes = '') {
  return h('button', { type: 'button', class: `btn ${classes}`.trim(), onclick: onClick }, label);
}

function backAction(ctx, page) {
  return { label: 'กลับไปรายการ', onClick: () => ctx.navigate(route(page)) };
}

function guardedAction(action) {
  let running = false;
  return async event => {
    if (running) return;
    running = true;
    const control = event?.currentTarget;
    if (control) control.disabled = true;
    try {
      await action();
    } catch (error) {
      reportError(error);
    } finally {
      running = false;
      if (control?.isConnected) control.disabled = false;
    }
  };
}

const CUSTOMER = {
  page: 'customers',
  table: 'erp_customers',
  title: 'ลูกค้า',
  label: 'ลูกค้า',
  code: 'code',
  codeLabel: 'รหัสลูกค้า',
  fields: [
    { key: 'code', label: 'รหัสลูกค้า' },
    { key: 'name', label: 'ชื่อลูกค้า / หน่วยงาน', required: true },
    { key: 'tax_id', label: 'เลขประจำตัวผู้เสียภาษี' },
    { key: 'contact_name', label: 'ชื่อผู้ติดต่อ' },
    { key: 'phone', label: 'โทรศัพท์' },
    { key: 'email', label: 'อีเมล' },
    { key: 'address', label: 'ที่อยู่', type: 'textarea', full: true },
    { key: 'note', label: 'หมายเหตุ', type: 'textarea', full: true },
    { key: 'active', label: 'เปิดใช้งาน', type: 'checkbox' },
  ],
  columns: [
    { key: 'contact_name', label: 'ผู้ติดต่อ', format: display },
    { key: 'phone', label: 'โทรศัพท์', format: display },
    { key: 'email', label: 'อีเมล', format: display },
  ],
  search: ['code', 'name', 'tax_id', 'contact_name', 'phone', 'email'],
};

const PRODUCT = {
  page: 'products',
  table: 'erp_products',
  title: 'สินค้า/บริการ',
  label: 'สินค้า/บริการ',
  code: 'sku',
  codeLabel: 'รหัสสินค้า',
  fields: [
    { key: 'sku', label: 'รหัสสินค้า (SKU)' },
    { key: 'name', label: 'ชื่อสินค้า/บริการ', required: true },
    { key: 'description', label: 'รายละเอียด', type: 'textarea', full: true },
    { key: 'unit', label: 'หน่วย', required: true },
    { key: 'supplier_id', label: 'ผู้ขาย', type: 'select' },
    { key: 'cost', label: 'ต้นทุน (บาท)', type: 'money', min: 0, step: '0.01' },
    { key: 'price', label: 'ราคาขาย (บาท)', type: 'money', min: 0, step: '0.01' },
    { key: 'active', label: 'เปิดใช้งาน', type: 'checkbox' },
  ],
  columns: [
    { key: 'unit', label: 'หน่วย', format: display },
    { key: 'supplier_name', label: 'ผู้ขาย', format: display },
    { key: 'cost', label: 'ต้นทุน', align: 'right', format: fmt.money },
    { key: 'price', label: 'ราคาขาย', align: 'right', format: fmt.money },
  ],
  search: ['sku', 'name', 'unit', 'description', 'supplier_name'],
};

function masterPayload(config, values) {
  const data = Object.fromEntries(config.fields.map(({ key }) => [key, clean(values[key])]));
  data.name = requiredText(data.name, `ชื่อ${config.label}`);
  data[config.code] ||= null;
  data.active = Boolean(values.active);
  if (config === PRODUCT) {
    data.unit = requiredText(data.unit, 'หน่วย');
    data.cost = checkedNumber(values.cost, 'ต้นทุน', MAX_MONEY);
    data.price = checkedNumber(values.price, 'ราคาขาย', MAX_MONEY);
    data.supplier_id ||= null;
  }
  return data;
}

function optionText(row, code = 'code') {
  return [clean(row[code]), row.name].filter(Boolean).join(' · ') + (row.active === false ? ' (ปิดใช้งาน)' : '');
}

function selectOptions(rows, current, empty, code) {
  const entries = rows.filter(row => row.active !== false || row.id === current);
  return [
    { value: '', label: empty },
    ...entries.map(row => ({ value: row.id, label: optionText(row, code) })),
  ];
}

async function saveMaster(config, row, values) {
  const data = masterPayload(config, values);
  const table = sb.from(config.table);
  const mutation = row ? table.update(data).eq('id', row.id).eq('updated_at', row.updated_at) : table.insert(data);
  try {
    const saved = await query(mutation.select('id').maybeSingle());
    if (!saved) throw new FormError(`ข้อมูล${config.label}เปลี่ยนแล้ว กรุณาเปิดรายการล่าสุดก่อนบันทึก`);
  } catch (error) {
    throw new FormError(reportError(error));
  }
  lookup.clear(config.page);
  toast(`บันทึก${config.label}แล้ว`);
}

async function editMaster(config, row, suppliers, refresh) {
  const fields = config.fields.map(field => field.key === 'supplier_id' ? {
    ...field,
    options: selectOptions(suppliers, row?.supplier_id, 'ไม่ระบุผู้ขาย'),
  } : field);
  const result = await openForm({
    title: `${row ? 'แก้ไข' : 'เพิ่ม'}${config.label}`,
    fields,
    values: row ?? { active: true, unit: 'ชิ้น', cost: 0, price: 0 },
    submitText: 'บันทึก',
    wide: true,
    onSubmit: values => saveMaster(config, row, values),
  });
  if (result) await refresh();
}

async function deleteCustomer(row, refresh, goBack) {
  if (!can('delete')) return;
  if (!await confirmBox(`ลบลูกค้า “${row.name}” หรือไม่`, { okText: 'ลบลูกค้า', danger: true })) return;
  try {
    await query(sb.from(CUSTOMER.table).delete().eq('id', row.id).eq('updated_at', row.updated_at).select('id').single());
  } catch (error) {
    if (error?.code !== '23503') throw error;
    toast('ลูกค้ารายนี้มีเอกสารอ้างอิง จึงไม่สามารถลบได้', 'err');
    if (!row.active || !await confirmBox(
      `ปิดการใช้งาน “${row.name}” หรือไม่ เอกสารเดิมยังเปิดดูได้ตามปกติ`,
      { okText: 'ปิดการใช้งาน' },
    )) return;
    await query(sb.from(CUSTOMER.table).update({ active: false })
      .eq('id', row.id).eq('updated_at', row.updated_at).select('id').single());
    lookup.clear(CUSTOMER.page);
    toast('ปิดการใช้งานลูกค้าแล้ว');
    await refresh();
    return;
  }
  lookup.clear(CUSTOMER.page);
  toast('ลบลูกค้าแล้ว');
  goBack();
}

async function renderMaster(root, ctx, config) {
  const id = ctx.params[0];
  const supplierPromise = config === PRODUCT ? lookup('suppliers') : Promise.resolve([]);
  if (id) {
    if (!UUID.test(id)) throw new FormError('ไม่พบข้อมูลที่เลือก');
    const fields = config === CUSTOMER
      ? `${CUSTOMER_FIELDS},updated_at`
      : 'id,sku,name,description,unit,cost,price,supplier_id,active,updated_at,supplier:erp_suppliers(id,code,name,active)';
    const [record, suppliers] = await Promise.all([
      query(sb.from(config.table).select(fields).eq('id', id).single()),
      supplierPromise,
    ]);
    if (!root.isConnected) return;
    const availableSuppliers = mergeLookup(suppliers, record.supplier);
    const refresh = () => loadPage(root, () => renderMaster(root, ctx, config));
    root.replaceChildren();
    pageHeader(root, {
      title: record.name,
      subtitle: config.title,
      actions: [
        backAction(ctx, config.page),
        can('write') && { label: 'แก้ไข', primary: true, onClick: guardedAction(() => editMaster(config, record, availableSuppliers, refresh)) },
        config === CUSTOMER && can('delete') && {
          label: 'ลบลูกค้า', danger: true,
          onClick: guardedAction(() => deleteCustomer(record, refresh, () => ctx.navigate(route(config.page)))),
        },
      ].filter(Boolean),
    });
    const details = config.fields.map(({ key, label }) => {
      let value = display(record[key]);
      if (key === 'supplier_id') value = display(record.supplier?.name);
      if (key === 'active') value = activeBadge(record.active);
      if (key === 'cost' || key === 'price') value = fmt.money(record[key]);
      return h('div', {}, h('dt', {}, label), h('dd', {}, value));
    });
    root.append(h('dl', { class: 'card sales-detail-grid' }, details));
    return;
  }

  const fields = config === CUSTOMER ? CUSTOMER_FIELDS : 'id,sku,name,description,unit,cost,price,supplier_id,active,supplier:erp_suppliers(name)';
  const [records, suppliers] = await Promise.all([
    query(sb.from(config.table).select(fields).order('created_at', { ascending: false }).limit(LIST_LIMIT)),
    supplierPromise,
  ]);
  if (!root.isConnected) return;
  root.replaceChildren();
  const refresh = () => loadPage(root, () => renderMaster(root, ctx, config));
  pageHeader(root, {
    title: config.title,
    actions: can('write') ? [{
      label: `เพิ่ม${config.label}`, primary: true,
      onClick: guardedAction(() => editMaster(config, null, suppliers, refresh)),
    }] : [],
  });
  dataTable(root, {
    columns: [
      { key: config.code, label: config.codeLabel, format: display },
      { key: 'name', label: 'ชื่อ' },
      ...config.columns,
      { key: 'active', label: 'สถานะ', format: activeBadge },
    ],
    rows: records.map(record => ({ ...record, supplier_name: record.supplier?.name ?? '' })),
    search: config.search,
    empty: `ยังไม่มีข้อมูล${config.label}`,
    pageSize: 20,
    onRow: record => ctx.navigate(route(config.page, record.id)),
  });
}

function activeBadge(active) {
  return statusBadge(active ? 'active' : 'inactive', ACTIVE_STATUS);
}

function mergeLookup(rows, record) {
  return record && !rows.some(row => row.id === record.id) ? [...rows, record] : rows;
}

function selectInput(label, options, attrs = {}) {
  return h('select', { 'aria-label': label, ...attrs }, options.map(({ value, label: text }) =>
    h('option', { value }, text),
  ));
}

async function renderQuotationList(root, ctx) {
  const quotations = await query(sb.from('erp_quotations')
    .select('id,doc_no,doc_date,title,status,total,customer:erp_customers(name)')
    .order('doc_date', { ascending: false }).order('doc_no', { ascending: false }).limit(LIST_LIMIT));
  if (!root.isConnected) return;
  root.replaceChildren();
  pageHeader(root, {
    title: 'ใบเสนอราคา',
    actions: can('write') ? [{ label: 'สร้างใบเสนอราคา', primary: true, onClick: () => ctx.navigate(`${QUOTATIONS}/new`) }] : [],
  });
  const options = [{ value: '', label: 'ทุกสถานะ' }, ...Object.entries(QUOTE_STATUS).map(([value, [label]]) => ({ value, label }))];
  const filter = selectInput('กรองสถานะใบเสนอราคา', options, { class: 'input' });
  root.append(h('label', { class: 'sales-list-filter' }, h('span', {}, 'สถานะ'), filter));
  const rows = quotations.map(row => ({ ...row, customer_name: row.customer?.name ?? '' }));
  const table = dataTable(root, {
    columns: [
      { key: 'doc_no', label: 'เลขที่เอกสาร' },
      { key: 'doc_date', label: 'วันที่', format: fmt.date },
      { key: 'customer_name', label: 'ลูกค้า', format: display },
      { key: 'title', label: 'เรื่อง', format: display },
      { key: 'total', label: 'ยอดสุทธิ', align: 'right', format: fmt.money },
      { key: 'status', label: 'สถานะ', format: value => statusBadge(value, QUOTE_STATUS) },
    ],
    rows,
    search: ['doc_no', 'customer_name', 'title'],
    empty: 'ไม่พบใบเสนอราคา',
    pageSize: 20,
    onRow: row => ctx.navigate(`${QUOTATIONS}/${row.id}`),
  });
  filter.addEventListener('change', () => table.update(rows.filter(row => !filter.value || row.status === filter.value)));
}

async function loadQuotation(id) {
  if (!UUID.test(id)) throw new FormError('ไม่พบใบเสนอราคาที่เลือก');
  const { lines, ...quote } = await query(sb.from('erp_quotations')
    .select(`${QUOTE_FIELDS},customer:erp_customers(${CUSTOMER_FIELDS}),lines:erp_quotation_items(${LINE_FIELDS})`)
    .eq('id', id).single());
  return { quote, lines: lines.sort((left, right) => left.line_no - right.line_no) };
}

// Postgres numeric rounds display totals from decimal units, independently of
// any cancelling error in JavaScript's floating point multiplication.
function scaled(value, factor) {
  const number = Math.round(Number(value) * factor);
  return Number.isSafeInteger(number) ? BigInt(number) : 0n;
}

function roundedRatio(numerator, denominator) {
  const positive = numerator < 0n ? -numerator : numerator;
  const rounded = (positive + denominator / 2n) / denominator;
  return numerator < 0n ? -rounded : rounded;
}

function lineCents(line) {
  return roundedRatio(scaled(line.qty, 1000) * scaled(line.unit_price, 100), 1000n);
}

function totalsFor(lines, discountValue, vatValue) {
  const gross = lines.reduce((sum, line) => sum + lineCents(line), 0n);
  const discount = scaled(discountValue, 100);
  const subtotal = gross - discount;
  const vat = roundedRatio(subtotal * scaled(vatValue, 100), 10_000n);
  return {
    gross: Number(gross) / 100,
    discount: Number(discount) / 100,
    subtotal: Number(subtotal) / 100,
    vat_amount: Number(vat) / 100,
    total: Number(subtotal + vat) / 100,
  };
}

function normalizedItems(items) {
  if (!items.length) throw new FormError('เพิ่มรายการสินค้า/บริการอย่างน้อย 1 รายการ');
  if (items.length > MAX_QUOTE_LINES) throw new FormError(QUOTE_SAVE_ERRORS.too_many_items);
  return items.map((item, index) => {
    const line = `รายการที่ ${index + 1}`;
    const description = requiredText(item.description, `รายละเอียด${line}`);
    const qty = checkedNumber(item.qty, `จำนวนของ${line}`, MAX_QTY, { minimum: 0.001, decimals: 3, optional: false });
    const unit_price = checkedNumber(item.unit_price, `ราคาต่อหน่วยของ${line}`, MAX_UNIT_PRICE, { optional: false });
    if (lineCents({ qty, unit_price }) > scaled(MAX_MONEY, 100)) {
      throw new FormError(`ยอดของ${line}เกินวงเงินที่ระบบรองรับ`);
    }
    return { product_id: item.product_id || null, description, qty, unit: clean(item.unit), unit_price };
  });
}

function validQuotation(form, editor) {
  const customer = form.elements.namedItem('customer_id').value;
  const date = form.elements.namedItem('doc_date').value;
  const until = form.elements.namedItem('valid_until').value;
  if (!customer) throw new FormError('กรุณาเลือกลูกค้า');
  if (!date) throw new FormError('กรุณากรอกวันที่เอกสาร');
  if (until && until < date) throw new FormError('วันยืนราคาต้องตรงกับหรืออยู่หลังวันที่เอกสาร');
  const discount = checkedNumber(form.elements.namedItem('discount').value, 'ส่วนลด', MAX_MONEY);
  const vatRate = checkedNumber(form.elements.namedItem('vat_rate').value, 'อัตราภาษีมูลค่าเพิ่ม', 100, { optional: false });
  const lines = normalizedItems(editor.getItems());
  const totals = totalsFor(lines, discount, vatRate);
  if (totals.subtotal < 0) throw new FormError('ส่วนลดต้องไม่เกินยอดรวมรายการ');
  if (totals.gross > MAX_MONEY || totals.total > MAX_MONEY) throw new FormError('ยอดรวมเกินวงเงินที่ระบบรองรับ');
  return {
    lines,
    header: {
      customer_id: customer,
      doc_date: date,
      valid_until: until || null,
      title: requiredText(form.elements.namedItem('title').value, 'เรื่อง'),
      discount,
      vat_rate: vatRate,
      terms: clean(form.elements.namedItem('terms').value),
      note: clean(form.elements.namedItem('note').value),
    },
  };
}

function editorField(label, name, type, value, attrs = {}) {
  const common = { name, ...attrs };
  const input = type === 'textarea'
    ? h('textarea', common, value ?? '')
    : h('input', { type, value: value ?? '', ...common });
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

function summaryRows(totals, vatRate) {
  return [
    ['รวมรายการ', fmt.money(totals.gross)],
    ['ส่วนลด', fmt.money(totals.discount)],
    ['รวมก่อนภาษี', fmt.money(totals.subtotal)],
    [`ภาษีมูลค่าเพิ่ม ${fmt.num(vatRate, 2)}%`, fmt.money(totals.vat_amount)],
    ['ยอดสุทธิ', fmt.money(totals.total)],
  ];
}

function paintTotals(summary, totals, vatRate) {
  summary.replaceChildren(...summaryRows(totals, vatRate).map(([label, value]) =>
    h('div', {}, h('dt', {}, label), h('dd', {}, value)),
  ));
}

function paintLineAmounts(itemsHost, gross) {
  for (const row of itemsHost.querySelectorAll('.items-row')) {
    const qty = row.querySelector('[aria-label="จำนวน"]')?.value;
    const unit_price = row.querySelector('[aria-label="ราคาต่อหน่วย"]')?.value;
    const amount = row.querySelector('.amt > span');
    if (amount) amount.textContent = fmt.money(Number(lineCents({ qty, unit_price })) / 100);
  }
  const subtotal = itemsHost.querySelector('.items-foot .sum');
  if (subtotal) subtotal.textContent = fmt.money(gross);
}

function editableQuote(quote) {
  return quote.status === 'draft' || quote.status === 'sent';
}

async function renderQuotationEditor(root, ctx, original, lines, duplicate = false) {
  if (!can('write')) throw new FormError('บัญชีนี้เปิดดูใบเสนอราคาได้อย่างเดียว');
  if (original && !duplicate && !editableQuote(original)) {
    throw new FormError('แก้ไขได้เฉพาะใบเสนอราคาร่างหรือส่งแล้ว หากต้องปรับฉบับอื่นให้ทำสำเนา');
  }
  const [customers, products, settings] = await Promise.all([lookup('customers'), lookup('products'), company()]);
  if (!root.isConnected) return;
  const isNew = !original || duplicate;
  const id = isNew ? crypto.randomUUID() : original.id;
  const back = original ? `${QUOTATIONS}/${original.id}` : QUOTATIONS;
  root.replaceChildren();
  pageHeader(root, {
    title: duplicate ? 'ทำสำเนาใบเสนอราคา' : isNew ? 'สร้างใบเสนอราคา' : `แก้ไข ${original.doc_no}`,
    subtitle: isNew ? 'ระบบออกเลขที่เอกสารเมื่อบันทึก' : undefined,
    actions: [{ label: 'กลับ', onClick: () => ctx.navigate(back) }],
  });

  const currentCustomer = duplicate && original.customer?.active === false ? '' : original?.customer_id;
  const customerOptions = selectOptions(mergeLookup(customers, original?.customer), currentCustomer, 'เลือกลูกค้า');
  const customer = selectInput('ลูกค้า', customerOptions, { name: 'customer_id', required: true });
  customer.value = currentCustomer ?? '';
  const details = h('section', { class: 'card sales-form-section' },
    h('h2', {}, 'ข้อมูลใบเสนอราคา'),
    h('div', { class: 'sales-field-grid' },
      h('label', { class: 'field sales-span' }, h('span', {}, 'ลูกค้า'), customer),
      editorField('วันที่เอกสาร', 'doc_date', 'date', isNew ? fmt.today() : fmt.dateInput(original.doc_date), { required: true }),
      editorField('ยืนราคาถึง', 'valid_until', 'date', isNew ? '' : fmt.dateInput(original.valid_until)),
      h('div', { class: 'sales-span' }, editorField('เรื่อง', 'title', 'text', original?.title, { required: true })),
    ),
  );
  const itemsHost = h('div', { class: 'sales-items-host' });
  const totals = h('dl', { class: 'sales-totals' });
  const vat = original?.vat_rate ?? settings?.vat_rate ?? 7;
  const note = h('section', { class: 'card sales-form-section' },
    h('h2', {}, 'เงื่อนไขและหมายเหตุ'),
    h('div', { class: 'sales-field-grid' },
      editorField('เงื่อนไขการเสนอราคา', 'terms', 'textarea', original?.terms),
      editorField('หมายเหตุ', 'note', 'textarea', original?.note),
    ),
  );
  const amounts = h('section', { class: 'card sales-form-section sales-amounts' },
    h('div', { class: 'sales-field-grid' },
      editorField('ส่วนลด (บาท)', 'discount', 'number', original?.discount ?? 0, { min: 0, step: '0.01' }),
      editorField('ภาษีมูลค่าเพิ่ม (%)', 'vat_rate', 'number', vat, { min: 0, max: 100, step: '0.01', required: true }),
    ),
    totals,
  );
  const submit = h('button', { class: 'btn primary', type: 'submit' }, 'บันทึกใบเสนอราคา');
  const notice = h('p', { class: 'sales-error', role: 'alert', hidden: true });
  const controls = h('fieldset', { class: 'sales-fields' },
    details,
    h('section', { class: 'card sales-form-section' }, h('h2', {}, 'รายการสินค้า/บริการ'), itemsHost),
    amounts,
    note,
    notice,
    h('div', { class: 'sales-form-actions' }, button('กลับ', () => ctx.navigate(back)), submit),
  );
  const form = h('form', { class: 'sales-editor' }, controls);
  root.append(form);

  let editor;
  function refreshTotals() {
    if (!editor) return;
    const discount = form.elements.namedItem('discount').value;
    const rate = form.elements.namedItem('vat_rate').value;
    const values = totalsFor(editor.getItems(), discount, rate);
    paintLineAmounts(itemsHost, values.gross);
    paintTotals(totals, values, Number(rate) || 0);
  }
  const selectedProducts = new Set(lines.map(line => line.product_id));
  editor = itemsEditor(itemsHost, {
    items: lines.map(line => ({ ...line })),
    products: products.filter(product => product.active !== false || selectedProducts.has(product.id)),
    onChange: refreshTotals,
  });
  itemsHost.addEventListener('change', event => {
    const picker = event.target.closest('.c-product select');
    if (!picker?.value) return;
    const product = products.find(item => item.id === picker.value);
    const description = picker.closest('.items-row').querySelector('.c-desc input');
    if (!product?.description || !description) return;
    description.value = [product.name, clean(product.description)].filter(Boolean).join(' · ');
    description.dispatchEvent(new Event('input', { bubbles: true }));
  });
  form.addEventListener('input', refreshTotals);
  refreshTotals();

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (controls.disabled || !can('write')) return;
    notice.hidden = true;
    try {
      const values = validQuotation(form, editor);
      controls.disabled = true;
      submit.textContent = 'กำลังบันทึก…';
      const saved = await query(sb.rpc('erp_save_document', {
        p_kind: 'quotation',
        p_id: id,
        p_expected_updated_at: isNew ? null : original.updated_at,
        p_header: values.header,
        p_items: values.lines,
      }));
      if (saved?.id !== id) throw new FormError('ระบบยังยืนยันการบันทึกไม่ได้ ข้อมูลที่กรอกยังอยู่ กรุณาลองใหม่');
      toast('บันทึกใบเสนอราคาแล้ว');
      if (root.isConnected) ctx.navigate(`${QUOTATIONS}/${id}`);
    } catch (error) {
      notice.textContent = reportError(error);
      notice.hidden = false;
      notice.scrollIntoView({ block: 'center' });
    } finally {
      controls.disabled = false;
      submit.textContent = 'บันทึกใบเสนอราคา';
    }
  });
}

async function changeStatus(quote, status, reload) {
  if (!can('write') || !TRANSITIONS[quote.status]?.includes(status)) return;
  const label = TRANSITION_LABELS[status];
  if (!await confirmBox(`ยืนยัน “${label}” สำหรับ ${quote.doc_no} หรือไม่`, {
    okText: label, danger: status === 'cancelled',
  })) return;
  const row = await query(sb.from('erp_quotations').update({ status })
    .eq('id', quote.id).eq('status', quote.status).eq('updated_at', quote.updated_at).select('id').maybeSingle());
  if (!row) throw new FormError('ใบเสนอราคาถูกแก้ไขแล้ว กรุณาเปิดรายการล่าสุดก่อนเปลี่ยนสถานะ');
  toast('อัปเดตสถานะใบเสนอราคาแล้ว');
  await reload();
}

async function findProject(quotationId) {
  const rows = await query(sb.from('erp_projects').select('id,code,name')
    .eq('quotation_id', quotationId).order('created_at', { ascending: true }).limit(1));
  return rows[0] ?? null;
}

async function createProject(quote, refresh) {
  if (!can('write') || quote.status !== 'won') return;
  if (!await confirmBox(`สร้างโครงการจาก ${quote.doc_no} มูลค่าสัญญา ${fmt.money(quote.subtotal)} บาท หรือไม่`, {
    okText: 'สร้างโครงการ',
  })) return;
  const existing = await findProject(quote.id);
  if (existing) {
    toast(`มีโครงการ ${existing.code} จากใบเสนอราคานี้แล้ว`, 'info');
    await refresh();
    return;
  }
  const current = await query(sb.from('erp_quotations').select('id,status,updated_at')
    .eq('id', quote.id).single());
  if (current.status !== 'won' || current.updated_at !== quote.updated_at) {
    throw new FormError('ใบเสนอราคามีการเปลี่ยนแปลง กรุณาเปิดรายการล่าสุดก่อนสร้างโครงการ');
  }
  const name = requiredText(quote.title, 'ชื่อโครงการ');
  const payload = {
    code: await nextDocNo('PJ'),
    name,
    customer_id: quote.customer_id,
    quotation_id: quote.id,
    contract_value: quote.subtotal,
  };
  try {
    await query(sb.from('erp_projects').insert(payload).select('id').single());
  } catch (error) {
    if (error?.code !== '23505') throw error;
    const concurrent = await findProject(quote.id);
    if (!concurrent) throw error;
    toast(`มีโครงการ ${concurrent.code} จากใบเสนอราคานี้แล้ว`, 'info');
    await refresh();
    return;
  }
  lookup.clear('projects');
  toast(`สร้างโครงการ ${payload.code} แล้ว`);
  await refresh();
}

function valuePair(label, value) {
  return h('div', {}, h('dt', {}, label), h('dd', {}, value));
}

async function renderQuotationDetail(root, ctx, quote, lines) {
  let existingProject = null;
  if (quote.status === 'won') existingProject = await findProject(quote.id);
  if (!root.isConnected) return;
  root.replaceChildren();
  const refresh = () => loadPage(root, async () => {
    const current = await loadQuotation(quote.id);
    await renderQuotationDetail(root, ctx, current.quote, current.lines);
  });
  const transitions = (TRANSITIONS[quote.status] ?? []).map(status => ({
    label: TRANSITION_LABELS[status],
    danger: status === 'cancelled',
    onClick: guardedAction(() => changeStatus(quote, status, refresh)),
  }));
  pageHeader(root, {
    title: quote.doc_no,
    subtitle: quote.title || 'ใบเสนอราคา',
    actions: [
      backAction(ctx, 'quotations'),
      { label: 'พิมพ์ใบเสนอราคา', onClick: guardedAction(() => printQuotation(quote, lines)) },
      ...(can('write') ? [
        editableQuote(quote) && {
          label: quote.status === 'draft' ? 'แก้ไขร่าง' : 'แก้ไข',
          primary: true,
          onClick: () => ctx.navigate(`${QUOTATIONS}/${quote.id}/edit`),
        },
        { label: 'ทำสำเนา', onClick: () => ctx.navigate(`${QUOTATIONS}/new/${quote.id}`) },
        ...transitions,
        quote.status === 'won' && !existingProject && {
          label: 'สร้างโครงการ', primary: true, onClick: guardedAction(() => createProject(quote, refresh)),
        },
      ] : []),
    ].filter(Boolean),
  });
  const metadata = h('section', { class: 'card sales-form-section' },
    h('dl', { class: 'sales-detail-grid' },
      valuePair('ลูกค้า', display(quote.customer?.name)),
      valuePair('วันที่เอกสาร', display(fmt.date(quote.doc_date))),
      valuePair('ยืนราคาถึง', quote.valid_until ? fmt.date(quote.valid_until) : '—'),
      valuePair('สถานะ', statusBadge(quote.status, QUOTE_STATUS)),
      existingProject ? valuePair('โครงการ', `${existingProject.code} · ${existingProject.name}`) : null,
    ),
  );
  const itemSection = h('section', { class: 'card sales-form-section' }, h('h2', {}, 'รายการสินค้า/บริการ'));
  dataTable(itemSection, {
    rows: lines,
    empty: 'ยังไม่มีรายการ',
    columns: [
      { key: 'line_no', label: 'ลำดับ' },
      { key: 'description', label: 'รายละเอียด' },
      { key: 'qty', label: 'จำนวน', align: 'right', format: value => fmt.num(value, 3) },
      { key: 'unit', label: 'หน่วย', format: display },
      { key: 'unit_price', label: 'ราคา/หน่วย', align: 'right', format: fmt.money },
      { key: 'amount', label: 'จำนวนเงิน', align: 'right', format: fmt.money },
    ],
    pageSize: LIST_LIMIT,
  });
  const totals = h('dl', { class: 'sales-totals' });
  paintTotals(totals, {
    gross: round2(Number(quote.subtotal) + Number(quote.discount)),
    subtotal: quote.subtotal,
    discount: quote.discount,
    vat_amount: quote.vat_amount,
    total: quote.total,
  }, quote.vat_rate);
  root.append(metadata, itemSection,
    h('section', { class: 'card sales-form-section sales-amounts' },
      h('dl', { class: 'sales-document-text' },
        valuePair('เงื่อนไขการเสนอราคา', display(quote.terms)),
        valuePair('หมายเหตุ', display(quote.note)),
      ),
      totals,
    ),
  );
}

async function renderQuotations(root, ctx) {
  const [id, subpage] = ctx.params;
  if (!id) return renderQuotationList(root, ctx);
  if (id === 'new') {
    if (!can('write')) throw new FormError('บัญชีนี้ไม่มีสิทธิ์สร้างใบเสนอราคา');
    if (!subpage) return renderQuotationEditor(root, ctx, null, []);
    const { quote, lines } = await loadQuotation(subpage);
    return renderQuotationEditor(root, ctx, quote, lines, true);
  }
  const { quote, lines } = await loadQuotation(id);
  return subpage === 'edit'
    ? renderQuotationEditor(root, ctx, quote, lines)
    : renderQuotationDetail(root, ctx, quote, lines);
}

const THAI_DIGITS = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const THAI_PLACES = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];

function thaiInteger(value, preceded = false) {
  if (value >= 1_000_000) {
    const high = Math.trunc(value / 1_000_000);
    const remainder = value % 1_000_000;
    return thaiInteger(high, preceded) + 'ล้าน' + (remainder ? thaiInteger(remainder, true) : '');
  }
  if (value === 0) return THAI_DIGITS[0];
  const digits = String(value);
  return [...digits].map((digit, index) => {
    const number = Number(digit);
    const place = digits.length - index - 1;
    if (!number) return '';
    if (place === 0 && number === 1 && (preceded || index > 0)) return 'เอ็ด';
    if (place === 1 && number === 1) return 'สิบ';
    if (place === 1 && number === 2) return 'ยี่สิบ';
    return THAI_DIGITS[number] + THAI_PLACES[place];
  }).join('');
}

function bahtWords(value) {
  const satangTotal = Math.round(Math.abs(round2(Number(value))) * 100);
  const baht = Math.floor(satangTotal / 100);
  const satang = satangTotal % 100;
  return (value < 0 ? 'ลบ' : '')
    + (baht || !satang ? thaiInteger(baht) + 'บาท' : '')
    + (satang ? thaiInteger(satang) + 'สตางค์' : 'ถ้วน');
}

function html(value) {
  return esc(value).replace(/\r?\n/g, '<br>');
}

function printQuotation(quote, lines) {
  const row = quote.customer ?? {};
  const totals = {
    gross: round2(Number(quote.subtotal) + Number(quote.discount)),
    discount: quote.discount,
    subtotal: quote.subtotal,
    vat_amount: quote.vat_amount,
    total: quote.total,
  };
  const itemMarkup = lines.map((line, index) => `
    <tr><td>${index + 1}</td><td>${html(line.description)}</td>
      <td class="sales-print-number">${html(fmt.num(line.qty, 3))}</td><td>${html(line.unit)}</td>
      <td class="sales-print-number">${html(fmt.money(line.unit_price))}</td>
      <td class="sales-print-number">${html(fmt.money(line.amount))}</td></tr>`).join('');
  const totalMarkup = summaryRows(totals, quote.vat_rate).map(([label, value]) => `
    <tr><th scope="row">${html(label)}</th><td class="sales-print-number">${html(value)}</td></tr>`).join('');
  const contact = [row.contact_name, row.phone, row.email].filter(Boolean).map(html).join(' · ');
  return printDoc({
    title: `ใบเสนอราคา ${quote.doc_no}`,
    bodyHtml: `
      <style>
        .sales-print-meta { display:grid; grid-template-columns: 1.6fr 1fr; gap:14px; margin: 12px 0; }
        .sales-print-meta p { margin: 2px 0; }
        .sales-print-number { text-align:right; white-space:nowrap; }
        .sales-print-items thead { display:table-header-group; }
        .sales-print-items tr, .sales-print-signatures { break-inside:avoid; }
        .sales-print-totals { width:55%; margin:12px 0 12px auto; break-inside:avoid; }
        .sales-print-totals tr:last-child { font-weight:bold; }
        .sales-print-signatures { display:grid; grid-template-columns:1fr 1fr; gap:32px; margin-top:35px; text-align:center; }
        .sales-print-signatures p { margin:6px 0; }
      </style>
      <div class="sales-print-meta">
        <div><p><strong>เรียน ${html(row.name || '—')}</strong></p>
          ${row.address ? `<p>${html(row.address)}</p>` : ''}
          ${row.tax_id ? `<p>เลขประจำตัวผู้เสียภาษี ${html(row.tax_id)}</p>` : ''}
          ${contact ? `<p>${contact}</p>` : ''}</div>
        <div><p>เลขที่ ${html(quote.doc_no)}</p><p>วันที่ ${html(fmt.date(quote.doc_date))}</p>
          <p>ยืนราคาถึง ${html(quote.valid_until ? fmt.date(quote.valid_until) : '—')}</p>
          ${['draft', 'cancelled'].includes(quote.status) ? `<p><strong>${html(QUOTE_STATUS[quote.status][0])}</strong></p>` : ''}</div>
      </div>
      <p><strong>เรื่อง ${html(quote.title || '—')}</strong></p>
      <table class="doc sales-print-items">
        <thead><tr><th>ลำดับ</th><th>สินค้า/บริการ</th><th>จำนวน</th><th>หน่วย</th><th>ราคา/หน่วย</th><th>จำนวนเงิน</th></tr></thead>
        <tbody>${itemMarkup}</tbody>
      </table>
      <table class="sales-print-totals"><tbody>${totalMarkup}</tbody></table>
      <p><strong>ยอดสุทธิเป็นตัวอักษร</strong> ${html(bahtWords(quote.total))}</p>
      ${quote.terms ? `<p><strong>เงื่อนไข</strong><br>${html(quote.terms)}</p>` : ''}
      ${quote.note ? `<p><strong>หมายเหตุ</strong><br>${html(quote.note)}</p>` : ''}
      <div class="sales-print-signatures">
        <div><p>ลงชื่อ ...........................................</p><p>ผู้เสนอราคา</p><p>วันที่ ........ / ........ / ........</p></div>
        <div><p>ลงชื่อ ...........................................</p><p>ผู้อนุมัติใบเสนอราคา</p><p>วันที่ ........ / ........ / ........</p></div>
      </div>`,
  });
}

export default {
  id: 'sales',
  title: 'ขาย',
  icon: '🧾',
  order: 20,
  pages: [
    { id: 'quotations', title: 'ใบเสนอราคา', mount: (el, ctx) => pageMount(el, root => renderQuotations(root, ctx)) },
    { id: 'customers', title: 'ลูกค้า', mount: (el, ctx) => pageMount(el, root => renderMaster(root, ctx, CUSTOMER)) },
    { id: 'products', title: 'สินค้า/บริการ', mount: (el, ctx) => pageMount(el, root => renderMaster(root, ctx, PRODUCT)) },
  ],
};
