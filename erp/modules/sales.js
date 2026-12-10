import { peekTotals } from '../card-peek.js';
import { activeMenu, statusMenu, flashStatus } from '../status-menu.js';
import {documentYear,yearParams,documentPages,documentSummary} from '../document-year.js';
import { documentListsChanged } from '../document-lists.js';
import { labelResponsiveTables, manageLink } from './module-layout.js';
import { routeAllowed } from '../nav.js';
import {
  icon, sb, user, can, h, toast, confirmBox, pageHeader, dataTable, openForm,
  itemsEditor, lookup, nextDocNo, company, printDoc, fmt, statusBadge, dbError, esc, round2,
} from '../core.js';

const QUOTATIONS = 'sales/quotations';
const LIST_LIMIT = 500;
const MAX_MONEY = 999_999_999_999.99;
const MAX_QTY = 99_999_999;
const MAX_UNIT_PRICE = 999_999_999;
const MAX_QUOTE_LINES = 300;
const MIN_YEAR = '2000';
const MAX_YEAR = '2100';
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const QUOTE_STATUS = {
  draft: ['ฉบับร่าง', 'gray'],
  ready: ['เสร็จเรียบร้อย', 'blue'],
  sent: ['ส่งแล้ว', 'blue'],
  sent_line: ['ส่งลูกค้าแล้ว · จบงาน', 'green'],
  won: ['ได้รับงาน', 'green'],
  lost: ['ไม่ได้งาน', 'amber'],
  cancelled: ['ยกเลิก', 'red'],
};
// Company ids fixed by migration 0007. The same document number can exist once per company.
const ISSUER_CODES = new Map([[1, 'SEI'], [2, 'BDS'], [3, 'SH'], [4, 'SWE']]);
function issuerCode(id) { return ISSUER_CODES.get(Number(id)) || '—'; }
function issuerBadge(id) {
  return h('span', { class: 'badge gray', title: 'บริษัทผู้ออกเอกสาร' }, issuerCode(id));
}
const ACTIVE_STATUS = { active: ['ใช้งาน', 'green'], inactive: ['ปิดใช้งาน', 'gray'] };
const ACTIVE_LABELS = [ACTIVE_STATUS.active[0], ACTIVE_STATUS.inactive[0]];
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
const LOCK_NOTE = 'หลังจากนี้จะแก้ไขรายการในใบนี้ไม่ได้ (ยังทำสำเนาเป็นใบใหม่ได้)';
const TRANSITION_QUESTIONS = {
  sent: docNo => `บันทึกว่าส่ง ${docNo} ให้ลูกค้าแล้ว ใช่หรือไม่`,
  won: docNo => `บันทึกว่า ${docNo} ได้รับงาน ใช่หรือไม่
${LOCK_NOTE}`,
  lost: docNo => `บันทึกว่า ${docNo} ไม่ได้งาน ใช่หรือไม่
${LOCK_NOTE}`,
  cancelled: docNo => `ยกเลิกใบเสนอราคา ${docNo} ใช่หรือไม่
ยกเลิกแล้วจะแก้ไขหรือเปลี่ยนสถานะกลับไม่ได้`,
};
const QUOTE_SAVE_ERRORS = {
  bad_items: 'รูปแบบรายการสินค้าและบริการไม่ถูกต้อง กรุณาตรวจสอบแล้วลองอีกครั้ง',
  no_items: 'เพิ่มรายการสินค้าและบริการอย่างน้อย 1 รายการ',
  too_many_items: `ใบเสนอราคาหนึ่งฉบับมีได้ไม่เกิน ${MAX_QUOTE_LINES} รายการ`,
  bad_number: 'ยอดเงินหรือจำนวนไม่ถูกต้อง กรุณาตรวจสอบรายการ ส่วนลด และภาษี',
  customer_required: 'กรุณาเลือกลูกค้า',
  not_found: 'ไม่พบใบเสนอราคาที่จะแก้ไข ข้อมูลที่กรอกยังอยู่',
  conflict: 'มีคนแก้ไขใบเสนอราคานี้แล้ว ข้อมูลที่กรอกยังอยู่ กรุณาเปิดข้อมูลล่าสุดในแท็บใหม่เพื่อตรวจสอบ',
  locked_status: 'สถานะใบเสนอราคาเปลี่ยนแล้ว จึงบันทึกฉบับนี้ไม่ได้ ข้อมูลที่กรอกยังอยู่',
};
const QUOTE_FIELDS = 'id,company_id,doc_no,doc_date,valid_until,customer_id,title,status,vat_mode,form_data,batch_id,date_label,goods_amount,subtotal,discount,vat_rate,vat_amount,total,terms,note,deleted_at,updated_at';
const CUSTOMER_FIELDS = 'id,code,name,tax_id,address,contact_name,phone,email,note,active';
const LINE_FIELDS = 'line_no,product_id,description,qty,unit,unit_price,amount';
const clean = value => String(value ?? '').trim();
const display = value => clean(value) || '—';
const route = (page, suffix = '') => `sales/${page}${suffix ? `/${suffix}` : ''}`;

class FormError extends Error {
  constructor(message, control = null) {
    super(message);
    this.control = control; // input to focus when the message is shown
  }
}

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

function checkedNumber(value, label, max, { minimum = 0, decimals = 2, optional = true, control = null } = {}) {
  // A number box holding something the browser cannot read ("1-2", "1e") reports an empty value: never save that as 0.
  if (control?.validity?.badInput) throw new FormError(`${label}ไม่ใช่ตัวเลข กรุณากรอกใหม่`, control);
  if (clean(value) === '' && !optional) throw new FormError(`กรุณากรอก${label}`, control);
  const amount = Number(value ?? 0);
  const scale = 10 ** decimals;
  const rounded = Math.round(amount * scale) / scale;
  if (!Number.isFinite(amount)) throw new FormError(`${label}ไม่ใช่ตัวเลข กรุณากรอกใหม่`, control);
  if (amount < 0) throw new FormError(`${label}ต้องไม่ติดลบ`, control);
  if (Math.abs(rounded - amount) > 1e-8) throw new FormError(`${label}มีทศนิยมได้ไม่เกิน ${decimals} ตำแหน่ง`, control);
  if (amount < minimum) throw new FormError(`${label}ต้องมากกว่า 0`, control);
  if (amount > max) throw new FormError(`${label}ต้องไม่เกิน ${fmt.num(max, decimals)}`, control);
  return rounded;
}

function requiredText(value, label, control = null) {
  const result = clean(value);
  if (!result) throw new FormError(`กรุณากรอก${label}`, control);
  return result;
}

// Date boxes accept years such as 2569 (Buddhist era) or 20266 (a slipped key); both would be stored as typed.
function checkedDate(control, label, { required = false } = {}) {
  if (control.validity?.badInput) throw new FormError(`${label}ยังกรอกไม่ครบ กรุณาเลือกวัน เดือน ปี ให้ครบ`, control);
  const value = control.value;
  if (!value) {
    if (required) throw new FormError(`กรุณากรอก${label}`, control);
    return null;
  }
  const year = /^(\d{4})-\d{2}-\d{2}$/.exec(value)?.[1];
  if (!year || year < MIN_YEAR || year > MAX_YEAR) {
    throw new FormError(`${label}ไม่ถูกต้อง กรุณาตรวจปี (ใช้ปี ค.ศ. เช่น ${fmt.today().slice(0, 4)})`, control);
  }
  return value;
}

function loadPage(root, fn) {
  root.replaceChildren(h('p', { class: 'loading', role: 'status' }, h('span', { class: 'spinner' }), ' กำลังโหลดข้อมูล…'));
  Promise.resolve().then(fn).catch(error => {
    if (!root.isConnected) return;
    root.replaceChildren(h('section', { class: 'card empty sales-load-error' },
      h('div', { class: 'big' }, icon('alert')),
      h('p', { class: 't', role: 'alert' }, reportError(error)),
      h('div', { class: 'sales-load-actions' },
        root.dataset.listRoute && location.hash !== `#/${root.dataset.listRoute}` ? h('a', { class: 'btn', href: `#/${root.dataset.listRoute}` }, 'กลับไปรายการ') : null,
        button('ลองใหม่', () => loadPage(root, fn), 'primary'),
      ),
    ));
  });
}

// One page of this module is mounted at a time. A screen that must tidy up when the user leaves
// (the quotation editor) adds a function here; pageMount runs them from the cleanup the shell calls.
const leaveHooks = new Set();

function pageMount(el, renderer, listRoute) {
  if (!document.querySelector('link[data-erp-sales]')) {
    document.head.append(h('link', {
      rel: 'stylesheet',
      href: new URL('./sales.css', import.meta.url).href,
      'data-erp-sales': '',
    }));
  }
  const root = h('div', { class: 'erp-sales', dataset: { listRoute } });
  el.append(root);
  loadPage(root, () => renderer(root));
  return () => {
    for (const hook of [...leaveHooks]) {
      try { hook(); } catch (error) { console.warn('sales leave hook', error); }
    }
    leaveHooks.clear();
    root.remove();
  };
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
    { key: 'phone', label: 'โทรศัพท์', format: value => h('span', { class: 'nowrap' }, display(value)) },
    { key: 'email', label: 'อีเมล', format: display },
  ],
  search: ['code', 'name', 'tax_id', 'contact_name', 'phone', 'email'],
};

const PRODUCT = {
  page: 'products',
  table: 'erp_products',
  title: 'สินค้าและบริการ',
  label: 'สินค้าและบริการ',
  code: 'sku',
  codeLabel: 'รหัสสินค้า',
  fields: [
    { key: 'sku', label: 'รหัสสินค้า (SKU)' },
    { key: 'name', label: 'ชื่อสินค้าและบริการ', required: true },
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
  let saved;
  try {
    saved = await query(mutation.select('id').maybeSingle());
  } catch (error) {
    // openForm shows the message inside the dialog and keeps what was typed
    if (error?.code === '23505' && data[config.code]) {
      throw new FormError(`${config.codeLabel} “${data[config.code]}” มีอยู่แล้ว กรุณาใช้รหัสอื่น หรือเว้นว่างไว้`);
    }
    throw new FormError(errorMessage(error));
  }
  if (!saved) {
    throw new FormError(row
      ? `ยังไม่ได้บันทึก: ข้อมูล${config.label}นี้ถูกแก้ไขหรือลบไปแล้ว หรือคุณไม่มีสิทธิ์แก้ไข กรุณาปิดหน้าต่างนี้แล้วเปิดรายการใหม่`
      : `ยังไม่ได้บันทึก${config.label} คุณอาจไม่มีสิทธิ์เพิ่มข้อมูล`);
  }
  lookup.clear(config.page);
  toast(`บันทึก${config.label}แล้ว`);
}

async function editMaster(config, row, suppliers, refresh) {
  const fields = config.fields.map(field => field.key === 'supplier_id' ? {
    ...field,
    placeholder: 'ไม่ระบุผู้ขาย',
    options: selectOptions(suppliers, row?.supplier_id, '').slice(1),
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

// Customers that documents point to cannot be deleted (the database refuses): offer to switch them off instead.
// Deleting a product is always possible: old document lines keep their own description, unit and price.
async function deleteMaster(config, row, refresh, goBack) {
  if (!can('delete')) return;
  const question = config === CUSTOMER
    ? `ลบลูกค้า “${row.name}” หรือไม่`
    : `ลบสินค้าและบริการ “${row.name}” หรือไม่\nเอกสารเดิมที่เคยใช้รายการนี้ยังเก็บรายละเอียดและราคาไว้ครบ`;
  if (!await confirmBox(question, { okText: `ลบ${config.label}`, danger: true })) return;
  let removed;
  try {
    removed = await query(sb.from(config.table).delete().eq('id', row.id).select('id').maybeSingle());
  } catch (error) {
    if (error?.code !== '23503') throw error;
    const why = `ลบ “${row.name}” ไม่ได้ เพราะมีใบเสนอราคา โครงการ หรือใบแจ้งหนี้ที่ใช้${config.label}รายนี้อยู่`;
    if (!row.active) {
      toast(`${why} (รายการนี้ปิดการใช้งานอยู่แล้ว)`, 'err');
      return;
    }
    if (!can('write') || !await confirmBox(
      `${why}\n\nต้องการปิดการใช้งานแทนหรือไม่\nเมื่อปิดแล้วจะเลือกในเอกสารใหม่ไม่ได้ ส่วนเอกสารเดิมยังเปิดดูและพิมพ์ได้ตามปกติ`,
      { okText: 'ปิดการใช้งาน', title: 'ลบไม่ได้' },
    )) return;
    const updated = await query(sb.from(config.table).update({ active: false }).eq('id', row.id).select('id').maybeSingle());
    if (!updated) throw new FormError(`ยังไม่ได้ปิดการใช้งาน: ไม่พบ${config.label}นี้ หรือคุณไม่มีสิทธิ์แก้ไข`);
    lookup.clear(config.page);
    toast(`ปิดการใช้งาน${config.label}แล้ว`);
    await refresh();
    return;
  }
  if (!removed) throw new FormError(`ยังไม่ได้ลบ: ไม่พบ${config.label}นี้ หรือคุณไม่มีสิทธิ์ลบ`);
  lookup.clear(config.page);
  toast(`ลบ${config.label}แล้ว`);
  goBack();
}

async function renderMaster(root, ctx, config) {
  const id = ctx.params[0];
  function masterStatus(row, refresh, badge) {
    if (!can('write') || row.deleted_at) return badge;
    return activeMenu(row, ACTIVE_LABELS, async active => {
      const saved = await query(sb.from(config.table).update({ active }).eq('id', row.id)
        .eq('updated_at', row.updated_at).is('deleted_at', null).select('id').maybeSingle());
      if (!saved) throw new FormError('รายการเปลี่ยนไปแล้ว กรุณาเปิดข้อมูลล่าสุด');
      lookup.clear(config.page);
      await refresh();
      flashStatus(row.id, root);
    }, badge);
  }
  const supplierPromise = config === PRODUCT ? lookup('suppliers') : Promise.resolve([]);
  if (id) {
    if (!UUID.test(id)) throw new FormError('ไม่พบข้อมูลที่เลือก');
    const fields = config === CUSTOMER
      ? `${CUSTOMER_FIELDS},updated_at,deleted_at`
      : 'id,sku,name,description,unit,cost,price,supplier_id,active,updated_at,deleted_at,supplier:erp_suppliers(id,code,name,active)';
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
        config === CUSTOMER && record.active && routeAllowed(user(), 'quotation/create') && { label: 'ใช้ทำใบเสนอราคา', onClick: () => ctx.navigate('quotation/create/customer/' + record.id) },
        can('write') && { label: 'แก้ไข', primary: true, onClick: guardedAction(() => editMaster(config, record, availableSuppliers, refresh)) },
        can('delete') && {
          label: `ลบ${config.label}`, danger: true,
          onClick: guardedAction(() => deleteMaster(config, record, refresh, () => ctx.navigate(route(config.page)))),
        },
      ].filter(Boolean),
    });
    const details = config.fields.map(({ key, label }) => {
      let value = display(record[key]);
      if (key === 'supplier_id') value = display(record.supplier?.name);
      if (key === 'active') value = masterStatus(record, refresh, activeBadge(record.active));
      if (key === 'cost' || key === 'price') value = fmt.money(record[key]);
      return h('div', {}, h('dt', {}, key === 'active' ? 'สถานะ' : label), h('dd', {}, value));
    });
    root.append(h('dl', { class: 'card sales-detail-grid' }, details));
    return;
  }

  const fields = config === CUSTOMER ? CUSTOMER_FIELDS : 'id,sku,name,description,unit,cost,price,supplier_id,active,supplier:erp_suppliers(name)';
  const [records, suppliers] = await Promise.all([
    query(sb.from(config.table).select(fields + ',updated_at').is('deleted_at', null).order('created_at', { ascending: false }).limit(LIST_LIMIT)),
    supplierPromise,
  ]);
  if (!root.isConnected) return;
  root.replaceChildren();
  const refresh = () => loadPage(root, () => renderMaster(root, ctx, config));
  pageHeader(root, {
    title: config === CUSTOMER ? 'ลูกค้า' : 'สินค้าและบริการ',
    subtitle: config === CUSTOMER ? 'ค้นหาและแก้ไขข้อมูลติดต่อสำหรับออกเอกสาร' : 'จัดการรหัสสินค้า หน่วย ต้นทุน และราคาขาย',
    actions: can('write') ? [{
      label: `เพิ่ม${config.label}`, icon: 'plus', primary: true,
      onClick: guardedAction(() => editMaster(config, null, suppliers, refresh)),
    }] : [],
  });
  dataTable(root, {
    columns: [
      { key: config.code, label: config.codeLabel, format: display },
      { key: 'name', label: 'ชื่อ', format: longText },
      ...config.columns,
      { key: 'active', label: 'สถานะ', format: (v,row) => h('span', { 'data-status-row': row.id }, activeBadge(v)) },
      ...(can('write') ? [{ label: 'จัดการ', sortable: false, format: (_,row) => masterStatus(row, refresh) }] : []),
    ],
    rows: records.map(record => ({ ...record, supplier_name: record.supplier?.name ?? '' })),
    search: config.search,
    empty: `ยังไม่มีข้อมูล${config.label}`,
    pageSize: 20,
    onRow: record => ctx.navigate(route(config.page, record.id)),
  });
}

// Long names and descriptions wrap inside their table cell instead of pushing the other columns off the screen.
function longText(value) {
  return h('span', { class: 'sales-long' }, display(value));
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
  const year=await documentYear('sales/quotations','quotation');
  const quotations = await documentPages(()=>year.apply(sb.from('erp_quotations')
    .select('id,company_id,doc_no,doc_date,date_label,title,status,updated_at,batch_id,vat_mode,form_data,subtotal,vat_amount,total,customer:erp_customers(name)'))
    .is('deleted_at', null)
    .order('doc_date', { ascending: false }).order('doc_no', { ascending: false }).order('id'));
  if (!root.isConnected) return;
  root.replaceChildren();
  pageHeader(root, {
    title: 'ติดตามใบเสนอราคา',
    subtitle: 'ติดตามผลการขายและสร้างโครงการจากใบเสนอราคาที่ได้รับงาน',
    actions: can('write') ? [{ label: 'สร้างใบเสนอราคา', icon: 'plus', primary: true, onClick: () => ctx.navigate('quotation/create') }] : [],
  });
  root.append(manageLink('quotation/quotes', 'จัดการใบเสนอราคาทั้งหมด'),year.control);
  const options = [{ value: '', label: 'ทุกสถานะ' }, ...Object.entries(QUOTE_STATUS).map(([value, [label]]) => ({ value, label }))];
  const filter = selectInput('กรองสถานะใบเสนอราคา', options, { class: 'input' });
  const company = selectInput('กรองบริษัทผู้ออกใบเสนอราคา', [
    { value: '', label: 'ทุกบริษัท' },
    ...[...ISSUER_CODES].map(([value, label]) => ({ value: String(value), label })),
  ], { class: 'input' });
  root.append(h('div', { class: 'filter-bar sales-filters' },
    h('label', { class: 'sales-list-filter' }, h('span', {}, 'สถานะ'), filter),
    h('label', { class: 'sales-list-filter' }, h('span', {}, 'บริษัท'), company),
  ));
  const rows = quotations.map(row => ({
    ...row,
    customer_name: row.customer?.name ?? '',
    company_code: issuerCode(row.company_id),
  }));
  const table = dataTable(root, {
    columns: [
      { key: 'doc_no', label: 'เลขที่เอกสาร', format: (value, row) => h('span', { class: 'nowrap' }, issuerBadge(row.company_id), ' ', value) },
      { key: 'doc_date', label: 'วันที่', format: (d,r)=>r.date_label || fmt.date(d) },
      { key: 'customer_name', label: 'ลูกค้า', format: longText },
      { key: 'title', label: 'เรื่อง', format: longText },
      { key: 'total', label: 'ยอดสุทธิ', align: 'right', format: fmt.money },
      { key: 'status', label: 'สถานะ', format: (v,row) => h('span', { 'data-status-row': row.id }, statusBadge(v, QUOTE_STATUS)) },
      ...(can('write') ? [{ label: 'จัดการ', sortable: false, format: (_,row) => quoteStatus(row, async () => {
        await renderQuotationList(root, ctx);
        flashStatus(row.id, root);
      }) }] : []),
    ],
    rows,
    search: ['doc_no', 'company_code', 'customer_name', 'title'],
    empty: 'ไม่พบใบเสนอราคา',
    pageSize: 20,
    onRow: row => ctx.navigate(`${QUOTATIONS}/${row.id}`),
  });
  const summary=h('p',{class:'muted'}),search=table.el.querySelector('.dt-search');
  table.el.before(summary);
  function apply(){
    const list=rows.filter(row=>(!filter.value || row.status===filter.value) && (!company.value || String(row.company_id)===company.value));
    table.update(list);
    const term=search.value.trim().toLowerCase();
    summary.textContent=documentSummary(list.filter(r=>['doc_no','company_code','customer_name','title'].some(k=>String(r[k]||'').toLowerCase().includes(term))),year.total);
  }
  search.addEventListener('input',apply);
  apply();
  filter.addEventListener('change', apply);
  company.addEventListener('change', apply);
}

async function loadQuotation(id) {
  if (!UUID.test(id)) throw new FormError('ไม่พบใบเสนอราคาที่เลือก');
  const { lines, ...quote } = await query(sb.from('erp_quotations')
    .select(`${QUOTE_FIELDS},issuer:erp_company(id,name,name_en,address,phone,email,tax_id),customer:erp_customers(${CUSTOMER_FIELDS}),lines:erp_quotation_items(${LINE_FIELDS})`)
    .eq('id', id).single());
  if (quote.deleted_at) throw new FormError('ไม่พบใบเสนอราคาที่เลือก');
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

// Rows of the items editor that hold something, in the same order as editor.getItems() (which skips blank rows).
function filledRows(itemsHost) {
  return [...itemsHost.querySelectorAll('.items-row')].map((row, index) => ({
    number: index + 1,
    product: row.querySelector('.c-product select'),
    description: row.querySelector('.c-desc input'),
    qty: row.querySelector('[aria-label="จำนวน"]'),
    price: row.querySelector('[aria-label="ราคาต่อหน่วย"]'),
  })).filter(({ product, description, qty, price }) => product?.value || clean(description?.value)
    || round2((Number(qty?.value) || 0) * (Number(price?.value) || 0)) !== 0);
}

function normalizedItems(items, itemsHost) {
  const firstInput = itemsHost.querySelector('.items-row .c-desc input');
  if (!items.length) throw new FormError('เพิ่มรายการสินค้าและบริการอย่างน้อย 1 รายการ', firstInput);
  if (items.length > MAX_QUOTE_LINES) throw new FormError(QUOTE_SAVE_ERRORS.too_many_items);
  const filled = filledRows(itemsHost);
  const rows = filled.length === items.length ? filled : [];
  return items.map((item, index) => {
    const row = rows[index];
    const line = `รายการที่ ${row?.number ?? index + 1}`;
    const description = requiredText(item.description, `รายละเอียดของ${line}`, row?.description);
    const qty = checkedNumber(item.qty, `จำนวนของ${line}`, MAX_QTY, { minimum: 0.001, decimals: 3, optional: false, control: row?.qty });
    const unit_price = checkedNumber(item.unit_price, `ราคาต่อหน่วยของ${line}`, MAX_UNIT_PRICE, { optional: false, control: row?.price });
    if (lineCents({ qty, unit_price }) > scaled(MAX_MONEY, 100)) {
      throw new FormError(`ยอดของ${line}เกินวงเงินที่ระบบรองรับ`, row?.price);
    }
    return { product_id: item.product_id || null, description, qty, unit: clean(item.unit), unit_price };
  });
}

// Checks run in screen order, so the first message is about the first field the user has to fix.
function validQuotation(form, editor, itemsHost) {
  const field = name => form.elements.namedItem(name);
  const customer = field('customer_id').value;
  if (!customer) throw new FormError('กรุณาเลือกลูกค้า', field('customer_id'));
  const date = checkedDate(field('doc_date'), 'วันที่เอกสาร', { required: true });
  const until = checkedDate(field('valid_until'), 'วันยืนราคา');
  if (until && until < date) throw new FormError('วันยืนราคาต้องตรงกับหรืออยู่หลังวันที่เอกสาร', field('valid_until'));
  const title = requiredText(field('title').value, 'เรื่อง', field('title'));
  const lines = normalizedItems(editor.getItems(), itemsHost);
  const discount = checkedNumber(field('discount').value, 'ส่วนลด', MAX_MONEY, { control: field('discount') });
  const vatRate = checkedNumber(field('vat_rate').value, 'อัตราภาษีมูลค่าเพิ่ม', 100, { optional: false, control: field('vat_rate') });
  const totals = totalsFor(lines, discount, vatRate);
  if (totals.subtotal < 0) throw new FormError('ส่วนลดต้องไม่เกินยอดรวมรายการ', field('discount'));
  if (totals.gross > MAX_MONEY || totals.total > MAX_MONEY) throw new FormError('ยอดรวมเกินวงเงินที่ระบบรองรับ');
  return {
    lines,
    header: {
      customer_id: customer,
      doc_date: date,
      valid_until: until,
      title,
      discount,
      vat_rate: vatRate,
      terms: clean(field('terms').value),
      note: clean(field('note').value),
    },
  };
}

function editorField(label, name, type, value, attrs = {}) {
  const common = { name, ...attrs };
  const input = type === 'textarea'
    ? h('textarea', common, value ?? '')
    : h('input', { type, value: value ?? '', ...common });
  return h('label', { class: 'field' }, fieldLabel(label, attrs.required), input);
}

function fieldLabel(label, required) {
  return h('span', { class: 'lbl' }, label, required ? h('span', { class: 'req' }, '*') : null);
}

function summaryRows(totals, vatRate) {
  const missing = totals.subtotal == null || totals.vat_amount == null;
  return [
    ['รวมรายการ', missing ? '—' : fmt.money(totals.gross)],
    ['ส่วนลด', fmt.money(totals.discount)],
    ['รวมก่อนภาษี', fmt.money(totals.subtotal)],
    [`ภาษีมูลค่าเพิ่ม ${fmt.num(vatRate, 2)}%`, fmt.money(totals.vat_amount)],
    ['ยอดสุทธิ', fmt.money(totals.total)],
  ];
}

function paintTotals(summary, totals, vatRate) {
  peekTotals(summary, 'ยอดใบเสนอราคา');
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

function workspaceQuote(quote) {
  const form = quote.form_data;
  const hasForm = !!form && typeof form === 'object' && !Array.isArray(form) && Object.keys(form).length > 0;
  return Number(quote.company_id) !== 1 || hasForm || quote.batch_id != null || quote.vat_mode === 'inclusive' || quote.vat_mode === 'none'
    || quote.status === 'ready' || quote.status === 'sent_line';
}

function readOnlyQuote(quote) {
  return workspaceQuote(quote) || quote.subtotal == null || quote.vat_amount == null;
}

function editableQuote(quote) {
  if (readOnlyQuote(quote)) return false;
  return quote.status === 'draft' || quote.status === 'sent';
}

const HEADER_KEYS = ['customer_id', 'doc_date', 'valid_until', 'title', 'discount', 'vat_rate', 'terms', 'note'];

// A quotation that was being typed when the user left with the browser's Back / Forward button (the shell cannot be
// asked to wait there). It is put back when the same editor screen is opened again, so nothing typed is lost.
let parkedDraft = null;

async function renderQuotationEditor(root, ctx, original, lines, duplicate = false) {
  if (!can('write')) throw new FormError('บัญชีนี้เปิดดูใบเสนอราคาได้อย่างเดียว');
  if (original && !duplicate && readOnlyQuote(original)) {
    throw new FormError('ใบนี้เปิดแก้ไขในหน้าใบเสนอราคา');
  }
  if (original && !duplicate && !editableQuote(original)) {
    throw new FormError('แก้ไขได้เฉพาะใบเสนอราคาร่างหรือส่งแล้ว หากต้องปรับฉบับอื่นให้ทำสำเนา');
  }
  const [customers, products, settings] = await Promise.all([lookup('customers'), lookup('products'), company()]);
  if (!root.isConnected) return;
  const isNew = !original || duplicate;
  const key = ctx.params.join('/');
  const draft = parkedDraft?.key === key && parkedDraft.owner === user()?.id ? parkedDraft : null;
  if (draft) parkedDraft = null;
  // The id of a new document is fixed once: saving again after a lost connection updates it instead of adding a copy.
  const id = draft?.id ?? (isNew ? crypto.randomUUID() : original.id);
  const expected = draft ? draft.expected : isNew ? null : original.updated_at;
  const back = original ? `${QUOTATIONS}/${original.id}` : QUOTATIONS;
  let dirty = Boolean(draft);

  async function leave(target) {
    if (dirty && !await confirmBox('ออกจากหน้านี้โดยไม่บันทึก?\nข้อมูลใบเสนอราคาที่กรอกไว้จะหายไป', {
      okText: 'ออกโดยไม่บันทึก', cancelText: 'กลับไปแก้ไข', danger: true,
    })) return;
    dirty = false;
    ctx.navigate(target);
  }

  root.replaceChildren();
  pageHeader(root, {
    title: duplicate ? 'ทำสำเนาใบเสนอราคา' : isNew ? 'สร้างใบเสนอราคา' : `แก้ไข ${original.doc_no}`,
    subtitle: isNew ? 'ระบบออกเลขที่เอกสารเมื่อบันทึก' : original.title || undefined,
    actions: [{ label: 'กลับ', onClick: () => leave(back) }],
  });

  const currentCustomer = duplicate && original.customer?.active === false ? '' : original?.customer_id;
  const start = draft?.header ?? {
    customer_id: currentCustomer ?? '',
    doc_date: isNew ? fmt.today() : fmt.dateInput(original.doc_date),
    valid_until: isNew ? '' : fmt.dateInput(original.valid_until),
    title: original?.title ?? '',
    discount: original?.discount ?? 0,
    vat_rate: original?.vat_rate ?? settings?.vat_rate ?? 7,
    terms: original?.terms ?? '',
    note: original?.note ?? '',
  };
  const startLines = draft?.lines ?? lines;
  const customerOptions = selectOptions(mergeLookup(customers, original?.customer), start.customer_id || currentCustomer, 'เลือกลูกค้า');
  const customer = selectInput('ลูกค้า', customerOptions, { name: 'customer_id', required: true });
  customer.value = start.customer_id;
  if (customer.selectedIndex < 0) customer.value = '';
  const details = h('section', { class: 'card sales-form-section' },
    h('h2', {}, 'ข้อมูลใบเสนอราคา'),
    h('div', { class: 'sales-field-grid' },
      h('label', { class: 'field sales-span' }, fieldLabel('ลูกค้า', true), customer),
      editorField('วันที่เอกสาร', 'doc_date', 'date', start.doc_date, { required: true }),
      editorField('ยืนราคาถึง', 'valid_until', 'date', start.valid_until),
      h('div', { class: 'sales-span' }, editorField('เรื่อง', 'title', 'text', start.title, {
        required: true, maxlength: 300, placeholder: 'เช่น เสนอราคาเครื่องมือสำรวจ',
      })),
    ),
  );
  const itemsHost = h('div', { class: 'sales-items-host' });
  const totals = h('dl', { class: 'sales-totals' });
  const note = h('section', { class: 'card sales-form-section' },
    h('h2', {}, 'เงื่อนไขและหมายเหตุ'),
    h('div', { class: 'sales-field-grid' },
      editorField('เงื่อนไขการเสนอราคา', 'terms', 'textarea', start.terms, { rows: 3 }),
      editorField('หมายเหตุ', 'note', 'textarea', start.note, { rows: 3 }),
    ),
  );
  const amounts = h('section', { class: 'card sales-form-section sales-amounts' },
    h('div', { class: 'sales-field-grid' },
      editorField('ส่วนลด (บาท)', 'discount', 'number', start.discount, { min: 0, step: '0.01', inputmode: 'decimal' }),
      editorField('ภาษีมูลค่าเพิ่ม (%)', 'vat_rate', 'number', start.vat_rate, { min: 0, max: 100, step: '0.01', inputmode: 'decimal', required: true }),
    ),
    totals,
  );
  const submit = h('button', { class: 'btn primary', type: 'submit' }, 'บันทึกใบเสนอราคา');
  const notice = h('p', { class: 'sales-error', role: 'alert', hidden: true });
  const controls = h('fieldset', { class: 'sales-fields' },
    details,
    h('section', { class: 'card sales-form-section' }, h('h2', {}, 'รายการสินค้าและบริการ'), itemsHost),
    amounts,
    note,
    notice,
    h('div', { class: 'action-bar sales-form-actions' }, button('กลับ', () => leave(back)), submit),
  );
  // novalidate: every check below answers in Thai and points at the field, instead of the browser's own bubble.
  const form = h('form', { class: 'sales-editor', novalidate: true, autocomplete: 'off' }, controls);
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
  const selectedProducts = new Set(startLines.map(line => line.product_id));
  editor = itemsEditor(itemsHost, {
    items: startLines.map(line => ({ ...line })),
    products: products.filter(product => product.active !== false || selectedProducts.has(product.id)),
    onChange: () => { dirty = true; refreshTotals(); },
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
  const edited = event => {
    dirty = true;
    event.target.classList?.remove('sales-invalid');
    refreshTotals();
  };
  form.addEventListener('input', edited);
  form.addEventListener('change', edited);
  refreshTotals();

  // ---- leaving with unsaved input: ask on links and buttons, warn on reload/close, park the draft on Back/Forward
  const onLinkClick = event => {
    if (!dirty || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target.closest?.('a[href^="#/"]');
    if (!link || link.target === '_blank') return;
    event.preventDefault();
    event.stopPropagation();
    leave(link.getAttribute('href').slice(2));
  };
  const onUnload = event => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = '';
  };
  const dispose = () => {
    document.removeEventListener('click', onLinkClick, true);
    window.removeEventListener('beforeunload', onUnload);
    leaveHooks.delete(onLeave);
  };
  const onLeave = () => {
    dispose();
    if (!dirty) return;
    parkedDraft = {
      key, id, expected, owner: user()?.id,
      header: Object.fromEntries(HEADER_KEYS.map(name => [name, form.elements.namedItem(name).value])),
      lines: editor.getItems(),
    };
    toast('ยังไม่ได้บันทึกใบเสนอราคา · ข้อมูลที่กรอกเก็บไว้ให้แล้ว เปิดหน้าเดิมอีกครั้งเพื่อทำต่อ', 'info');
  };
  document.addEventListener('click', onLinkClick, true);
  window.addEventListener('beforeunload', onUnload);
  leaveHooks.add(onLeave);

  if (draft) {
    form.prepend(h('div', { class: 'sales-draft-note', role: 'status' },
      h('span', {}, 'นำข้อมูลที่กรอกค้างไว้ (ยังไม่ได้บันทึก) กลับมาให้แล้ว ตรวจสอบแล้วกดบันทึกได้เลย'),
      button('ไม่ใช้ เริ่มใหม่', () => {
        dirty = false;
        dispose();
        loadPage(root, () => renderQuotations(root, ctx));
      }, 'small'),
    ));
  }

  function showProblem(error) {
    notice.textContent = reportError(error);
    notice.hidden = false;
    const control = error instanceof FormError ? error.control : null;
    if (control?.isConnected) {
      control.classList.add('sales-invalid');
      control.focus();
      control.scrollIntoView({ block: 'center' });
    } else {
      notice.scrollIntoView({ block: 'center' });
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (controls.disabled || !can('write')) return;
    notice.hidden = true;
    let values;
    try {
      values = validQuotation(form, editor, itemsHost);
    } catch (error) {
      showProblem(error);
      return;
    }
    controls.disabled = true;
    submit.textContent = 'กำลังบันทึก…';
    let problem = null;
    try {
      const saved = await query(sb.rpc('erp_save_document', {
        p_kind: 'quotation',
        p_id: id,
        p_expected_updated_at: expected,
        p_header: values.header,
        p_items: values.lines,
      }));
      if (saved?.id !== id) throw new FormError('ระบบยังยืนยันการบันทึกไม่ได้ ข้อมูลที่กรอกยังอยู่ กรุณาลองใหม่');
      dirty = false;
      if (parkedDraft?.id === id) parkedDraft = null;
      toast(`บันทึกใบเสนอราคา ${saved.doc_no ?? ''} แล้ว`.replace('  ', ' '));
      documentListsChanged('quotation');
      if (root.isConnected) ctx.navigate(`${QUOTATIONS}/${id}`);
    } catch (error) {
      problem = error;
    } finally {
      controls.disabled = false;
      submit.textContent = 'บันทึกใบเสนอราคา';
    }
    if (problem && root.isConnected) showProblem(problem);
    else if (problem) reportError(problem);
  });
}

function quoteStatus(quote, refresh, badge) {
  if (!can('write') || !editableQuote(quote)) return badge ?? null;
  return statusMenu({ current: quote.status, currentLabel: QUOTE_STATUS[quote.status][0], badge,
    choices: (TRANSITIONS[quote.status] || []).map(key => ({ key, label: QUOTE_STATUS[key][0] })),
    onPick: key => changeStatus(quote, key, refresh) });
}

async function changeStatus(quote, status, reload) {
  if (!can('write') || !TRANSITIONS[quote.status]?.includes(status)) return;
  const label = TRANSITION_LABELS[status];
  // "ยกเลิก" as the dismiss button next to "ยกเลิกใบเสนอราคา" reads as the same action: use a plain "ไม่ใช่" instead.
  if (!await confirmBox(TRANSITION_QUESTIONS[status](quote.doc_no), {
    okText: label, cancelText: 'ไม่ใช่', danger: status === 'cancelled',
  })) return;
  const row = await query(sb.from('erp_quotations').update({ status })
    .eq('id', quote.id).is('deleted_at', null).eq('status', quote.status).eq('updated_at', quote.updated_at).select('id').maybeSingle());
  if (!row) throw new FormError('ใบเสนอราคาถูกแก้ไขแล้ว กรุณาเปิดรายการล่าสุดก่อนเปลี่ยนสถานะ');
  toast('อัปเดตสถานะใบเสนอราคาแล้ว');
  documentListsChanged('quotation');
  await reload();
}

async function findProject(quotationId) {
  const rows = await query(sb.from('erp_projects').select('id,code,name')
    .eq('quotation_id', quotationId).order('created_at', { ascending: true }).limit(1));
  return rows[0] ?? null;
}

async function createProject(quote, refresh) {
  if (!can('write') || quote.status !== 'won') return;
  const contract = quote.subtotal;
  if (contract == null) throw new FormError('ใบนี้ไม่มียอดก่อนภาษีสำหรับกำหนดมูลค่าสัญญา');
  if (!await confirmBox(`สร้างโครงการจาก ${quote.doc_no} มูลค่าสัญญา ${fmt.money(contract)} บาท หรือไม่`, {
    okText: 'สร้างโครงการ',
  })) return;
  const existing = await findProject(quote.id);
  if (existing) {
    toast(`มีโครงการ ${existing.code} จากใบเสนอราคานี้แล้ว`, 'info');
    await refresh();
    return;
  }
  const current = await query(sb.from('erp_quotations').select('id,status,updated_at')
    .eq('id', quote.id).is('deleted_at', null).maybeSingle());
  if (current?.status !== 'won' || current.updated_at !== quote.updated_at) {
    throw new FormError('ใบเสนอราคามีการเปลี่ยนแปลง กรุณาเปิดรายการล่าสุดก่อนสร้างโครงการ');
  }
  const name = requiredText(quote.title, 'ชื่อโครงการ');
  const payload = {
    code: await nextDocNo('PJ'),
    name,
    customer_id: quote.customer_id,
    quotation_id: quote.id,
    company_id: quote.company_id,
    contract_value: contract,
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
  const transitions = (workspaceQuote(quote) ? [] : (TRANSITIONS[quote.status] ?? [])).map(status => ({
    label: TRANSITION_LABELS[status],
    danger: status === 'cancelled',
    onClick: guardedAction(() => changeStatus(quote, status, refresh)),
  }));
  pageHeader(root, {
    title: `${issuerCode(quote.company_id)} ${quote.doc_no}`,
    subtitle: quote.title || 'ใบเสนอราคา',
    actions: [
      backAction(ctx, 'quotations'),
      { label: 'พิมพ์ใบเสนอราคา', onClick: guardedAction(() => printQuotation(quote, lines)) },
      ...(can('write') ? [
        readOnlyQuote(quote) && !['won', 'lost', 'cancelled'].includes(quote.status) && {
          label: 'แก้ไขใบเสนอราคา',
          primary: true,
          onClick: () => ctx.navigate(`quotation/create/edit/${quote.id}`),
        },
        editableQuote(quote) && {
          label: quote.status === 'draft' ? 'แก้ไขร่าง' : 'แก้ไข',
          primary: true,
          onClick: () => ctx.navigate(`${QUOTATIONS}/${quote.id}/edit`),
        },
        !workspaceQuote(quote) && { label: 'ทำสำเนา', onClick: () => ctx.navigate(`${QUOTATIONS}/new/${quote.id}`) },
        ...transitions,
        quote.status === 'won' && !existingProject && {
          label: 'สร้างโครงการ', primary: true, onClick: guardedAction(() => createProject(quote, refresh)),
        },
      ] : []),
    ].filter(Boolean),
  });
  const metadata = h('section', { class: 'card sales-form-section' },
    h('dl', { class: 'sales-detail-grid' },
      valuePair('บริษัท', issuerBadge(quote.company_id)),
      valuePair('ลูกค้า', display(quote.form_data?.customer || quote.customer?.name)),
      valuePair('วันที่เอกสาร', display(quote.doc_date ? fmt.date(quote.doc_date) : quote.date_label)),
      valuePair('ยืนราคาถึง', quote.valid_until ? fmt.date(quote.valid_until) : '—'),
      valuePair('สถานะ', quoteStatus(quote, refresh, statusBadge(quote.status, QUOTE_STATUS))),
      existingProject ? valuePair('โครงการ', h('a', { href: `#/projects/list/${existingProject.id}`, title: 'เปิดโครงการนี้' },
        `${existingProject.code} · ${existingProject.name}`)) : null,
    ),
    readOnlyQuote(quote) ? h('p', { class: 'muted' }, workspaceQuote(quote)
      ? 'ใบนี้จัดทำในหน้าใบเสนอราคา จึงเปิดดูอย่างเดียวที่นี่'
      : 'ใบนี้ไม่มียอดก่อนภาษีหรือภาษีแยกไว้ จึงเปิดดูอย่างเดียวที่นี่ ยอดที่ใช้คือยอดสุทธิ') : null,
  );
  const itemSection = h('section', { class: 'card sales-form-section sales-quote-lines' }, h('h2', {}, 'รายการสินค้าและบริการ'));
  dataTable(itemSection, {
    rows: lines,
    empty: 'ยังไม่มีรายการ',
    columns: [
      { key: 'line_no', label: 'ลำดับ', sortable: false },
      { key: 'description', label: 'รายละเอียด', format: longText, sortable: false },
      { key: 'qty', label: 'จำนวน', align: 'right', format: value => fmt.num(value, 3), sortable: false },
      { key: 'unit', label: 'หน่วย', format: display, sortable: false },
      { key: 'unit_price', label: 'ราคา/หน่วย', align: 'right', format: fmt.money, sortable: false },
      { key: 'amount', label: 'จำนวนเงิน', align: 'right', format: fmt.money, sortable: false },
    ],
    pageSize: LIST_LIMIT,
  });
  leaveHooks.add(labelResponsiveTables(itemSection));
  const totals = h('dl', { class: 'sales-totals' });
  const missingParts = quote.subtotal == null || quote.vat_amount == null;
  paintTotals(totals, {
    gross: quote.goods_amount ?? (missingParts || quote.vat_mode === 'inclusive' ? null : round2(Number(quote.subtotal) + Number(quote.discount))),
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
  const [id, subpage] = yearParams(ctx.params);
  if (!id) return renderQuotationList(root, ctx);
  if (id === 'new') {
    if (!can('write')) throw new FormError('บัญชีนี้ไม่มีสิทธิ์สร้างใบเสนอราคา');
    if (!subpage) return renderQuotationEditor(root, ctx, null, []);
    const { quote, lines } = await loadQuotation(subpage);
    if (readOnlyQuote(quote)) throw new FormError('กรุณาทำสำเนาเอกสารนี้จากหน้าใบเสนอราคาทั้งหมด');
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
  if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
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
  if (!quote.issuer) throw new FormError('ไม่พบข้อมูลบริษัทผู้ออกใบเสนอราคา');
  const form = quote.form_data || {};
  const row = { ...quote.customer, name: form.customer || quote.customer?.name,
    address: form.address || quote.customer?.address, phone: form.phone || quote.customer?.phone };
  const missingParts = quote.subtotal == null || quote.vat_amount == null;
  const totals = {
    gross: quote.goods_amount ?? (missingParts || quote.vat_mode === 'inclusive' ? null : round2(Number(quote.subtotal) + Number(quote.discount))),
    discount: quote.discount,
    subtotal: quote.subtotal,
    vat_amount: quote.vat_amount,
    total: quote.total,
  };
  const itemMarkup = lines.map((line, index) => `
    <tr><td class="center">${index + 1}</td><td class="sales-print-text">${html(line.description)}</td>
      <td class="sales-print-number">${html(fmt.num(line.qty, 3))}</td><td>${html(line.unit)}</td>
      <td class="sales-print-number">${html(fmt.money(line.unit_price))}</td>
      <td class="sales-print-number">${html(fmt.money(line.amount))}</td></tr>`).join('');
  const summary = summaryRows(totals, quote.vat_rate);
  const totalMarkup = summary.map(([label, value], index) => `
    <tr${index === summary.length - 1 ? ' class="grand"' : ''}><td>${html(label)}</td><td class="sales-print-number">${html(value)}</td></tr>`).join('');
  const contact = [row.contact_name, row.phone, row.email].filter(Boolean).map(html).join(' · ');
  const mark = ['draft', 'cancelled'].includes(quote.status) ? (QUOTE_STATUS[quote.status]?.[0] || '') : '';
  return printDoc({
    issuer: quote.issuer, title: `ใบเสนอราคา ${quote.doc_no}`,
    bodyHtml: `
      <style>
        .sales-print-meta { grid-template-columns: 1.6fr 1fr; }
        .sales-print-meta p { margin: 1px 0; }
        .sales-print-text { overflow-wrap: anywhere; }
        .sales-print-number { text-align: right; white-space: nowrap; }
        .sales-print-items { table-layout: fixed; }
        .sales-print-items thead { display: table-header-group; }
        .sales-print-items th.sales-print-number { text-align: right; }
        .sales-print-items th.center { text-align: center; }
        .sales-print-subject { margin: 0 0 8px; overflow-wrap: anywhere; }
        .sales-print-words { margin-top: 10px; padding: 6px 10px; background: #eef3ff; border: 1px solid #c8d3ea; border-radius: 6px; break-inside: avoid; }
        .sales-print-mark { display: inline-block; margin-top: 4px; padding: 1px 10px; border: 1.5px solid #b91c1c; color: #b91c1c; border-radius: 4px; font-weight: 700; }
        .sales-print-block { overflow-wrap: anywhere; break-inside: avoid; }
      </style>
      <div class="meta sales-print-meta">
        <div class="box"><div class="k">ลูกค้า</div><p><strong>${html(row.name || '—')}</strong></p>
          ${row.address ? `<p>${html(row.address)}</p>` : ''}
          ${row.tax_id ? `<p>เลขประจำตัวผู้เสียภาษี ${html(row.tax_id)}</p>` : ''}
          ${contact ? `<p>ผู้ติดต่อ ${contact}</p>` : ''}</div>
        <div class="box"><p><span class="k">เลขที่</span> <strong>${html(issuerCode(quote.company_id) + ' ' + quote.doc_no)}</strong></p>
          <p><span class="k">บริษัท</span> ${html(issuerCode(quote.company_id))}</p>
          <p><span class="k">วันที่</span> ${html(quote.doc_date ? fmt.date(quote.doc_date) : quote.date_label || '—')}</p>
          <p><span class="k">ยืนราคาถึง</span> ${html(quote.valid_until ? fmt.date(quote.valid_until) : '—')}</p>
          ${mark ? `<span class="sales-print-mark">${html(mark)}</span>` : ''}</div>
      </div>
      <p class="sales-print-subject"><strong>เรื่อง</strong> ${html(quote.title || '—')}</p>
      <table class="doc sales-print-items">
        <colgroup><col style="width:7%"><col><col style="width:11%"><col style="width:10%"><col style="width:16%"><col style="width:17%"></colgroup>
        <thead><tr><th class="center">ลำดับ</th><th>รายการ</th><th class="sales-print-number">จำนวน</th><th>หน่วย</th>
          <th class="sales-print-number">ราคา/หน่วย</th><th class="sales-print-number">จำนวนเงิน (บาท)</th></tr></thead>
        <tbody>${itemMarkup}</tbody>
      </table>
      <table class="totals"><tbody>${totalMarkup}</tbody></table>
      <p class="sales-print-words"><strong>ตัวอักษร</strong> ${quote.total == null ? '—' : '(' + html(bahtWords(quote.total)) + ')'}</p>
      ${quote.terms ? `<div class="note sales-print-block"><strong>เงื่อนไขการเสนอราคา</strong>\n${esc(quote.terms)}</div>` : ''}
      ${quote.note ? `<div class="note sales-print-block"><strong>หมายเหตุ</strong>\n${esc(quote.note)}</div>` : ''}
      <div class="sign">
        <div><div class="line">ผู้เสนอราคา</div><p>วันที่ ........ / ........ / ........</p></div>
        <div><div class="line">ผู้อนุมัติใบเสนอราคา</div><p>วันที่ ........ / ........ / ........</p></div>
      </div>`,
  });
}

export default {
  id: 'sales',
  title: 'ขาย',
  icon: 'quote',
  order: 20,
  pages: [
    { id: 'quotations', title: 'ใบเสนอราคา', mount: (el, ctx) => pageMount(el, root => renderQuotations(root, ctx), QUOTATIONS) },
    { id: 'customers', title: 'ลูกค้า', mount: (el, ctx) => pageMount(el, root => renderMaster(root, ctx, CUSTOMER), route('customers')) },
    { id: 'products', title: 'สินค้าและบริการ', mount: (el, ctx) => pageMount(el, root => renderMaster(root, ctx, PRODUCT), route('products')) },
  ],
};
