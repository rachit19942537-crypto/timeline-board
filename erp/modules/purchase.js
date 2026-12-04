import {
  sb, can, h, toast, confirmBox, pageHeader, dataTable, openForm, itemsEditor,
  lookup, nextDocNo, saveDocument, printDoc, fmt, statusBadge, dbError, round2, esc, loadingBox,
} from '../core.js';
import { mountPurchaseSimulator } from './purchase-sim.js';

const TABLE = {
  suppliers: 'erp_suppliers',
  orders: 'erp_purchase_orders',
  shipments: 'erp_shipments',
};
const ORDER_SELECT = '*, supplier:erp_suppliers(*), project:erp_projects(id,code,name)';
const ORDER_LIST_SELECT = 'id,doc_no,doc_date,status,currency,total,supplier:erp_suppliers(name),project:erp_projects(code,name)';
const SHIPMENT_SELECT = '*, purchase_order:erp_purchase_orders(id,doc_no,currency)';
const ORDER_STATUS = {
  draft: ['ร่าง', 'gray'],
  ordered: ['สั่งซื้อแล้ว', 'blue'],
  partial: ['รับบางส่วน', 'amber'],
  received: ['รับครบแล้ว', 'green'],
  cancelled: ['ยกเลิก', 'red'],
};
const SHIPMENT_STATUS = {
  booked: ['จองขนส่งแล้ว', 'gray'],
  in_transit: ['กำลังขนส่ง', 'blue'],
  customs: ['อยู่ระหว่างพิธีการศุลกากร', 'amber'],
  arrived: ['ถึงปลายทางแล้ว', 'purple'],
  delivered: ['ส่งมอบแล้ว', 'green'],
  cancelled: ['ยกเลิก', 'red'],
};
// Next steps offered per status: [status, button label]. The first one is the main button.
const ORDER_FLOW = {
  draft: [['ordered', 'ยืนยันสั่งซื้อ']],
  ordered: [['received', 'บันทึกรับครบ'], ['partial', 'บันทึกรับบางส่วน']],
  partial: [['received', 'บันทึกรับครบ']],
};
const SHIPMENT_FLOW = {
  booked: [['in_transit', 'เริ่มขนส่ง']],
  in_transit: [['customs', 'เข้าศุลกากร']],
  customs: [['arrived', 'บันทึกถึงปลายทาง']],
  arrived: [['delivered', 'บันทึกส่งมอบ']],
};
const SUPPLIER_FIELDS = [
  { key: 'code', label: 'รหัสผู้ขาย' },
  { key: 'name', label: 'ชื่อผู้ขาย', required: true },
  { key: 'country', label: 'ประเทศ', placeholder: 'เช่น TH, JP หรือ US' },
  { key: 'currency', label: 'รหัสสกุลเงิน', required: true, placeholder: 'เช่น THB, USD หรือ EUR' },
  { key: 'tax_id', label: 'เลขประจำตัวผู้เสียภาษี' },
  { key: 'contact_name', label: 'ผู้ติดต่อ' },
  { key: 'phone', label: 'โทรศัพท์' },
  { key: 'email', label: 'อีเมล' },
  { key: 'address', label: 'ที่อยู่', type: 'textarea', full: true },
  { key: 'note', label: 'หมายเหตุ', type: 'textarea', full: true },
  { key: 'active', label: 'เปิดใช้งาน', type: 'checkbox' },
];
const ITEM_COLUMNS = [
  { key: 'line_no', label: 'ลำดับ', align: 'right' },
  { key: 'description', label: 'รายการ' },
  { key: 'qty', label: 'จำนวน', align: 'right', format: value => fmt.num(value, 3) },
  { key: 'unit', label: 'หน่วย', format: display },
  { key: 'unit_price', label: 'ราคาต่อหน่วย', align: 'right', format: value => fmt.money(value) },
  { key: 'amount', label: 'จำนวนเงิน', align: 'right', format: value => fmt.money(value) },
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MONEY = 999999999999.99;
const MAX_ORDER_QTY = 99_999_999;
const MAX_ORDER_PRICE = 999_999_999;
const MAX_EXCHANGE_RATE = 100_000;
const SHIPMENT_COSTS = ['freight_cost', 'duty_cost', 'other_cost'];

class PurchaseError extends Error {}

function display(value) {
  return value === null || value === undefined || value === '' ? '—' : String(value);
}

function dateField(key, label, required = false) {
  return {
    key, label, required, type: 'date',
    // A Buddhist year typed by habit (2569) would be stored as the year 2569 A.D.
    validate: value => value && !/^(20\d{2}|21\d{2})-\d{2}-\d{2}$/.test(value)
      ? 'กรุณาตรวจปี: ใช้ปี ค.ศ. 4 หลัก เช่น 2026 (ไม่ใช่ พ.ศ.)' : '',
  };
}

function clean(value) {
  return String(value ?? '').trim();
}

function currencyCode(value) {
  const code = clean(value).toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new PurchaseError('กรอกรหัสสกุลเงิน 3 ตัวอักษร เช่น THB หรือ USD');
  return code;
}

function money(value, currency = 'THB') {
  return `${fmt.money(value)} ${currency}`;
}

function moneyDisplay(value, currency = 'THB') {
  return Number.isFinite(value) ? money(value, currency) : '—';
}

function ensureStyles() {
  if (!document.getElementById('purchase-styles')) {
    document.head.append(h('link', {
      id: 'purchase-styles', rel: 'stylesheet', href: new URL('./purchase.css', import.meta.url).href,
    }));
  }
}

function errorText(error) {
  if (error instanceof PurchaseError) return error.message;
  if (error?.message === 'conflict' || error?.code === '40001') {
    return 'รายการนี้ถูกเปลี่ยนระหว่างที่คุณเปิดอยู่ กรุณาเปิดข้อมูลล่าสุดก่อนแก้ไขอีกครั้ง';
  }
  if (error?.code === '23505' && /erp_suppliers_code_key/.test(error.message || '')) {
    return 'รหัสผู้ขายนี้มีผู้ขายรายอื่นใช้อยู่แล้ว กรุณาใช้รหัสอื่น';
  }
  if (error?.message === 'locked_status') return 'สถานะปัจจุบันไม่อนุญาตให้แก้ไขใบสั่งซื้อ กรุณาเปิดข้อมูลล่าสุด';
  if (error?.code === 'PGRST202') return 'ระบบบันทึกใบสั่งซื้อยังไม่พร้อม กรุณาลองใหม่ภายหลัง';
  if (error?.code === '22003') return 'ตัวเลขสูงเกินกว่าที่ระบบรองรับ กรุณาตรวจยอดแล้วลองอีกครั้ง';
  return dbError(error) || 'ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง';
}

async function request(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

async function saveForm(save) {
  try {
    return await save();
  } catch (error) {
    // The form dialog shows the message itself and keeps what was typed.
    throw new PurchaseError(errorText(error));
  }
}

function runAction(action) {
  return async event => {
    const button = event.currentTarget;
    if (button.disabled) return;
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      toast(errorText(error), 'err');
    } finally {
      button.disabled = false;
    }
  };
}

function action(label, fn, className = '') {
  return h('button', { type: 'button', class: `btn ${className}`, onclick: runAction(fn) }, label);
}

function identity(row) {
  return [row.code, row.name].filter(Boolean).join(' · ');
}

function link(path, text, className = '') {
  return h('a', { href: `#/purchase/${path}`, class: className }, text);
}

function details(fields) {
  return h('dl', { class: 'kv purchase-kv' }, fields.flatMap(([label, value]) => [
    h('dt', {}, label),
    h('dd', {}, value instanceof Node ? value : display(value)),
  ]));
}

function section(container, title) {
  const card = h('section', { class: 'card purchase-section' }, h('h2', {}, title));
  container.append(card);
  return card;
}

function toolsBar(root, backPath, buttons) {
  root.append(h('div', { class: 'purchase-actions' },
    link(backPath, '← กลับไปยังรายการ', 'btn ghost'), buttons,
  ));
}

function listing(root, { columns, rows, search, filter, empty, onRow }) {
  const tableHost = h('div', { class: 'purchase-list' });
  let filterControl;
  if (filter) {
    filterControl = h('select', { 'aria-label': 'กรองตามสถานะ' },
      h('option', { value: '' }, 'ทุกสถานะ'),
      Object.entries(filter).map(([value, [label]]) => h('option', { value }, label)),
    );
    root.append(h('label', { class: 'purchase-filter' }, h('span', {}, 'สถานะ'), filterControl));
  }
  root.append(tableHost);
  // Keep mobile card labels in sync with the sortable column headers.
  columns.forEach(({ label }, i) => tableHost.style.setProperty(`--heading-${i + 1}`, JSON.stringify(label)));
  const table = dataTable(tableHost, { columns, rows, search, empty, onRow, pageSize: 15 });
  filterControl?.addEventListener('change', () => {
    table.update(rows.filter(row => !filterControl.value || row.status === filterControl.value));
  });
}

function mount(view) {
  return async (el, ctx) => {
    ensureStyles();
    const root = h('div', { class: 'purchase' });
    el.append(root);
    async function load() {
      if (!root.isConnected) return;
      root.replaceChildren();
      loadingBox(root, 'กำลังโหลดข้อมูล…').setAttribute('role', 'status');
      try {
        await view(root, ctx, load);
      } catch (error) {
        if (!root.isConnected) return;
        const message = errorText(error);
        toast(message, 'err');
        root.replaceChildren(h('div', { class: 'card purchase-error' },
          h('p', { role: 'alert' }, message), action('โหลดอีกครั้ง', load),
        ));
      }
    }
    await load();
  };
}

async function byId(table, id, columns = '*') {
  if (!UUID.test(id)) throw new PurchaseError('ไม่พบรายการนี้');
  const row = await request(sb.from(table).select(columns).eq('id', id).maybeSingle());
  if (!row) throw new PurchaseError('ไม่พบรายการนี้');
  return row;
}

async function updateRow(table, row, patch) {
  const saved = await request(sb.from(table).update(patch)
    .eq('id', row.id).eq('updated_at', row.updated_at).select('*').maybeSingle());
  if (!saved) throw new PurchaseError('รายการนี้ถูกเปลี่ยนระหว่างที่คุณเปิดอยู่ กรุณากลับไปเปิดข้อมูลล่าสุด');
  return saved;
}

async function insertRow(table, id, payload) {
  const { data, error } = await sb.from(table).insert({ id, ...payload }).select('*').single();
  if (!error) return data;
  if (error.code === '23505') {
    const row = await request(sb.from(table).select('*').eq('id', id).maybeSingle());
    // Same id = an earlier try of this form did get through (its answer was lost): bring that row up to date.
    if (row) {
      const saved = await request(sb.from(table).update(payload).eq('id', id).select('*').maybeSingle());
      if (saved) return saved;
    }
  }
  throw error;
}

function statusActions(row, table, flow, statuses, refresh) {
  if (!can('write') || row.status === 'cancelled') return [];
  const steps = flow[row.status] || [];
  const change = async (status, label, danger = false) => {
    const accepted = await confirmBox(`เปลี่ยนสถานะเป็น “${statuses[status][0]}” ใช่ไหม?`, {
      okText: label, danger,
    });
    if (!accepted) return;
    const patch = { status };
    if (table === TABLE.shipments && status === 'arrived' && !row.arrived_date) {
      patch.arrived_date = fmt.today();
    }
    await updateRow(table, row, patch);
    toast('บันทึกสถานะแล้ว');
    await refresh();
  };
  return [
    ...steps.map(([status, label], index) => action(label, () => change(status, label), index ? '' : 'primary')),
    action('ยกเลิกรายการ', () => change('cancelled', 'ยืนยันยกเลิก', true), 'danger'),
  ];
}

function supplierState(active) {
  return statusBadge(active ? 'on' : 'off', {
    on: ['เปิดใช้งาน', 'green'],
    off: ['ปิดใช้งาน', 'gray'],
  });
}

async function supplierForm(row, onSaved) {
  if (!can('write')) return;
  const id = row?.id ?? crypto.randomUUID();
  let saved;
  await openForm({
    title: row ? 'แก้ไขผู้ขาย' : 'เพิ่มผู้ขาย',
    fields: SUPPLIER_FIELDS,
    values: row || { country: 'TH', currency: 'THB', active: true },
    onSubmit: values => saveForm(async () => {
      const data = Object.fromEntries(SUPPLIER_FIELDS
        .filter(field => field.key !== 'active')
        .map(({ key }) => [key, clean(values[key])]));
      if (!data.name) throw new PurchaseError('กรุณากรอกชื่อผู้ขาย');
      data.currency = currencyCode(data.currency);
      data.code ||= null;
      data.active = Boolean(values.active);
      saved = row ? await updateRow(TABLE.suppliers, row, data) : await insertRow(TABLE.suppliers, id, data);
      lookup.clear('suppliers');
    }),
  });
  if (saved) {
    toast('บันทึกผู้ขายแล้ว');
    await onSaved(saved);
  }
}

async function supplierUsed(id) {
  const references = await Promise.all(
    [TABLE.orders, 'erp_products', 'erp_expenses'].map(table =>
      request(sb.from(table).select('id').eq('supplier_id', id).limit(1)),
    ),
  );
  return references.some(rows => rows.length > 0);
}

async function deleteSupplier(row, ctx, refresh) {
  const deactivate = async () => {
    if (!row.active) {
      toast('ลบผู้ขายรายนี้ไม่ได้ เพราะมีใบสั่งซื้อ สินค้า หรือค่าใช้จ่ายอ้างถึงอยู่ (ปิดการใช้งานไว้แล้ว)', 'info');
      return;
    }
    const agreed = await confirmBox('ลบผู้ขายรายนี้ไม่ได้ เพราะมีใบสั่งซื้อ สินค้า หรือค่าใช้จ่ายอ้างถึงอยู่\nต้องการปิดการใช้งานแทนไหม? ข้อมูลเดิมยังอยู่ครบ แต่จะไม่ขึ้นให้เลือกในเอกสารใหม่', {
      okText: 'ปิดการใช้งาน',
    });
    if (!agreed) return;
    await updateRow(TABLE.suppliers, row, { active: false });
    lookup.clear('suppliers');
    toast('ปิดการใช้งานผู้ขายแล้ว');
    await refresh();
  };
  if (await supplierUsed(row.id)) return deactivate();
  const agreed = await confirmBox(`ยืนยันลบผู้ขาย “${row.name}”?`, { okText: 'ลบผู้ขาย', danger: true });
  if (!agreed) return;
  if (await supplierUsed(row.id)) return deactivate();
  const { data, error } = await sb.from(TABLE.suppliers).delete().eq('id', row.id)
    .eq('updated_at', row.updated_at).select('id').maybeSingle();
  if (error?.code === '23503') return deactivate();
  if (error) throw error;
  if (!data) throw new PurchaseError('ลบผู้ขายไม่ได้ รายการอาจถูกเปลี่ยนหรือคุณไม่มีสิทธิ์ลบ');
  lookup.clear('suppliers');
  toast('ลบผู้ขายแล้ว');
  ctx.navigate('purchase/suppliers');
}

async function suppliersPage(root, ctx, refresh) {
  const id = ctx.params[0];
  if (id) {
    const row = await byId(TABLE.suppliers, id);
    if (!root.isConnected) return;
    root.replaceChildren();
    pageHeader(root, { title: row.name, subtitle: 'ข้อมูลผู้ขาย' });
    toolsBar(root, 'suppliers', [
      can('write') && action('แก้ไขข้อมูล', () => supplierForm(row, refresh), 'primary'),
      can('delete') && action('ลบผู้ขาย', () => deleteSupplier(row, ctx, refresh), 'danger'),
    ]);
    const card = section(root, 'รายละเอียด');
    card.append(details([
      ...SUPPLIER_FIELDS.filter(({ key }) => key !== 'name' && key !== 'active')
        .map(({ key, label }) => [label, row[key]]),
      ['สถานะ', supplierState(row.active)],
    ]));
    return;
  }
  const rows = await request(sb.from(TABLE.suppliers)
    .select('id,code,name,country,currency,contact_name,phone,email,active')
    .order('created_at', { ascending: false }).limit(500));
  if (!root.isConnected) return;
  root.replaceChildren();
  pageHeader(root, {
    title: 'ผู้ขาย',
    actions: can('write') ? [
      { label: 'เพิ่มผู้ขาย', primary: true, onClick: runAction(() => supplierForm(null, saved => ctx.navigate(`purchase/suppliers/${saved.id}`))) },
    ] : [],
  });
  listing(root, {
    columns: [
      { key: 'code', label: 'รหัส', format: display },
      { key: 'name', label: 'ชื่อผู้ขาย' },
      { key: 'country', label: 'ประเทศ', format: display },
      { key: 'currency', label: 'สกุลเงิน' },
      { key: 'contact_name', label: 'ผู้ติดต่อ', format: display },
      { key: 'phone', label: 'โทรศัพท์', format: display },
      { key: 'active', label: 'สถานะ', format: supplierState },
    ],
    rows, search: ['name', 'code', 'country', 'contact_name', 'phone', 'email'],
    empty: 'ยังไม่มีผู้ขาย', onRow: row => ctx.navigate(`purchase/suppliers/${row.id}`),
  });
}

function optionsFor(rows, label) {
  return rows.map(row => ({ value: row.id, label: label(row) }));
}

function withExisting(rows, current) {
  if (!current || rows.some(row => row.id === current.id)) return rows;
  return [...rows, current];
}

function scale(value, places) {
  const n = Number(value || 0);
  const [mantissa, exponent = '0'] = String(Math.abs(n)).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const decimalPlaces = Number(exponent) + places - fraction.length;
  const digits = BigInt(whole + fraction);
  const adjustment = 10n ** BigInt(Math.abs(decimalPlaces));
  const result = decimalPlaces >= 0 ? digits * adjustment : scaledRound(digits, adjustment);
  return n < 0 ? -result : result;
}

function scaledRound(value, divisor) {
  if (value < 0n) return -((-value + divisor / 2n) / divisor);
  return (value + divisor / 2n) / divisor;
}

function lineCents(qty, price) {
  return scaledRound(scale(qty, 3) * scale(price, 2), 1000n);
}

function calcTotals(lines, vat, exchangeRate) {
  const cents = lines.reduce((sum, { qty, unit_price }) => sum + lineCents(qty, unit_price), 0n);
  const vatCents = scaledRound(cents * scale(vat, 2), 10000n);
  const total = cents + vatCents;
  return {
    subtotal: Number(cents) / 100,
    vat: Number(vatCents) / 100,
    total: Number(total) / 100,
    baht: (Number.isFinite(exchangeRate) && exchangeRate > 0)
      ? convertToTHB(total, exchangeRate)
      : NaN,
  };
}

function convertToTHB(cents, rate) {
  return Number(scaledRound(cents * scale(rate, 6), 1000000n)) / 100;
}

function totalPreview(totals, currency) {
  return h('div', { class: 'totals purchase-totals' },
    h('span', { class: 'l' }, 'ยอดก่อนภาษี'), h('span', {}, moneyDisplay(Number(totals.subtotal), currency)),
    h('span', { class: 'l' }, 'ภาษีมูลค่าเพิ่ม'), h('span', {}, moneyDisplay(Number(totals.vat), currency)),
    h('span', { class: 'grand' }, 'ยอดรวม'), h('span', { class: 'grand' }, moneyDisplay(Number(totals.total), currency)),
    h('span', { class: 'l' }, 'เทียบเป็นเงินบาท'), h('span', {}, moneyDisplay(totals.baht)),
  );
}

function validNumber(value, min, max, message) {
  const n = Number(value);
  if (value === '' || value === null || value === undefined || !Number.isFinite(n) || n < min || n > max) {
    throw new PurchaseError(message);
  }
  return n;
}

function validPrecision(value, places) {
  return Number(scale(value, places)) / 10 ** places === Number(value);
}

function hasValidLineNumbers(qty, price) {
  return Math.abs(qty) <= MAX_ORDER_QTY && Math.abs(price) <= MAX_ORDER_PRICE
    && validPrecision(qty, 3) && validPrecision(price, 2);
}

function normalizedLines(lines) {
  if (!lines.length) throw new PurchaseError('กรุณาเพิ่มรายการอย่างน้อย 1 รายการ');
  if (lines.length > 300) throw new PurchaseError('ใบสั่งซื้อหนึ่งใบรองรับไม่เกิน 300 รายการ');
  return lines.map((line, index) => {
    const label = `รายการที่ ${index + 1}`;
    const description = clean(line.description);
    if (!description && !line.product_id) throw new PurchaseError(`${label} กรุณากรอกชื่อรายการ`);
    if (Number(line.qty) <= 0) throw new PurchaseError(`${label} จำนวนต้องมากกว่า 0 (ส่วนลดให้ใส่ราคาต่อหน่วยติดลบแทน)`);
    const qty = validNumber(line.qty, 0, MAX_ORDER_QTY, `${label} กรุณาตรวจจำนวนสินค้า`);
    const unitPrice = validNumber(line.unit_price, -MAX_ORDER_PRICE, MAX_ORDER_PRICE, `${label} กรุณาตรวจราคาต่อหน่วย`);
    if (!hasValidLineNumbers(qty, unitPrice)) {
      throw new PurchaseError(`${label} จำนวนใช้ทศนิยมได้ 3 ตำแหน่ง และราคาต่อหน่วยใช้ได้ 2 ตำแหน่ง`);
    }
    return {
      product_id: line.product_id || null,
      description,
      qty,
      unit: clean(line.unit),
      unit_price: unitPrice,
    };
  });
}

function setupOrderForm(body, form, defaults, products, lines, supplierById) {
  const supplier = form.field('supplier_id');
  const currency = form.field('currency');
  const vat = form.field('vat_rate');
  const rate = form.field('exchange_rate');
  const editorHost = h('div', { class: 'purchase-editor' }, h('h3', {}, 'รายการสั่งซื้อ'));
  const editorBody = h('div');
  const preview = h('div', { class: 'purchase-preview', 'aria-live': 'polite' });
  editorHost.append(editorBody, preview);
  body.append(editorHost);

  let currentCurrency = clean(defaults.currency).toUpperCase();
  function refreshPreview(lines) {
    const code = /^[A-Z]{3}$/.test(clean(currency.value).toUpperCase())
      ? clean(currency.value).toUpperCase() : currentCurrency;
    const exchange = code === 'THB' ? 1 : Number(rate.value);
    const vatRate = Number(vat.value);
    const valid = lines.every(line => hasValidLineNumbers(Number(line.qty), Number(line.unit_price)))
      && vatRate >= 0 && vatRate <= 100;
    const totals = valid ? calcTotals(lines, vatRate, exchange <= MAX_EXCHANGE_RATE ? exchange : NaN) : {};
    // Match PostgreSQL decimal rounding in the shared editor's amount labels too.
    for (const row of editorBody.querySelectorAll('.items-row')) {
      const [qty, price] = Array.from(row.querySelectorAll('input[type="number"]'), input => Number(input.value));
      const amount = row.querySelector('.amt > span');
      if (amount) amount.textContent = hasValidLineNumbers(qty, price) ? fmt.money(Number(lineCents(qty, price)) / 100) : '—';
    }
    const subtotal = editorBody.querySelector('.items-foot .sum');
    if (subtotal) subtotal.textContent = fmt.money(totals.subtotal);
    preview.replaceChildren(totalPreview(totals, code));
  }

  // Catalog costs are in THB. Foreign currency lines start at zero.
  const offeredProducts = products.map(product => ({ ...product, purchasePrice: 0 }));
  const editor = itemsEditor(editorBody, {
    items: lines,
    products: offeredProducts,
    priceKey: 'purchasePrice',
    onChange: next => {
      form.markDirty();
      refreshPreview(next);
    },
  });

  function applyCurrency() {
    const code = clean(currency.value).toUpperCase();
    currency.value = code;
    if (/^[A-Z]{3}$/.test(code) && code !== currentCurrency) {
      currentCurrency = code;
      vat.value = code === 'THB' ? 7 : 0;
      rate.value = code === 'THB' ? '1' : '';
    }
    rate.readOnly = currentCurrency === 'THB';
    if (rate.readOnly) rate.value = '1';
    for (const product of offeredProducts) {
      product.purchasePrice = currentCurrency === 'THB' ? product.cost : 0;
    }
    refreshPreview(editor.getItems());
  }
  supplier.addEventListener('change', () => {
    const selected = supplierById.get(supplier.value);
    if (selected) {
      currency.value = selected.currency || 'THB';
      applyCurrency();
    }
  });
  currency.addEventListener('change', applyCurrency);
  for (const field of [vat, rate]) field.addEventListener('input', () => refreshPreview(editor.getItems()));
  applyCurrency();
  return {
    readLines() {
      const invalid = [...editorBody.querySelectorAll('input[type="number"]')]
        .find(input => input.validity.badInput);
      if (invalid) {
        invalid.focus();
        throw new PurchaseError('กรุณาตรวจรูปแบบจำนวนหรือราคาต่อหน่วย');
      }
      return editor.getItems();
    },
  };
}

function canEditOrder(row) {
  return can('write') && (!row || ['draft', 'ordered'].includes(row.status));
}

async function orderForm(row, onSaved) {
  if (!canEditOrder(row)) return;
  const [suppliers, projects, products] = await Promise.all([
    lookup('suppliers'), lookup('projects'), lookup('products'),
  ]);
  const eligibleSuppliers = withExisting(suppliers.filter(supplier => supplier.active !== false), row?.supplier);
  if (!eligibleSuppliers.length) {
    toast('กรุณาเพิ่มหรือเปิดใช้งานผู้ขายก่อนสร้างใบสั่งซื้อ', 'info');
    return;
  }
  const supplierOptions = optionsFor(eligibleSuppliers, supplier =>
    supplier.active === false ? `${identity(supplier)} (ปิดใช้งาน)` : identity(supplier));
  const projectOptions = optionsFor(withExisting(projects, row?.project), identity);
  const defaults = row || { doc_date: fmt.today(), currency: 'THB', exchange_rate: 1, vat_rate: 7 };
  const fields = [
    { key: 'supplier_id', label: 'ผู้ขาย', type: 'select', options: supplierOptions, required: true, placeholder: 'เลือกผู้ขาย' },
    dateField('doc_date', 'วันที่เอกสาร', true),
    { key: 'project_id', label: 'โครงการ', type: 'select', options: projectOptions, placeholder: 'ไม่ระบุโครงการ' },
    dateField('expected_date', 'กำหนดรับสินค้า'),
    { key: 'currency', label: 'รหัสสกุลเงิน', required: true, placeholder: 'THB, USD, EUR' },
    { key: 'exchange_rate', label: 'อัตราแลกเปลี่ยนเป็นบาท', type: 'number', min: 0.000001, max: MAX_EXCHANGE_RATE, step: 0.000001, required: true },
    { key: 'vat_rate', label: 'ภาษีมูลค่าเพิ่ม (%)', type: 'number', min: 0, max: 100, step: 0.01, required: true },
    { key: 'note', label: 'หมายเหตุ', type: 'textarea', full: true },
  ];
  const supplierById = new Map(eligibleSuppliers.map(supplier => [supplier.id, supplier]));
  let editor;
  let saved;
  const id = row?.id ?? crypto.randomUUID();
  await openForm({
    title: row ? `แก้ไข ${row.doc_no}` : 'สร้างใบสั่งซื้อ',
    fields,
    values: defaults,
    wide: true,
    extra: (body, form) => {
      editor = setupOrderForm(body, form, defaults, products, row?.lines || [], supplierById);
    },
    onSubmit: values => saveForm(async () => {
      if (!values.supplier_id || !values.doc_date) throw new PurchaseError('กรุณาเลือกผู้ขายและระบุวันที่เอกสาร');
      const currency = currencyCode(values.currency);
      const rate = currency === 'THB' ? 1 : validNumber(values.exchange_rate, 0.000001, MAX_EXCHANGE_RATE,
        'กรุณากรอกอัตราแลกเปลี่ยนเป็นบาทที่มากกว่า 0');
      const exchange_rate = Number(scale(rate, 6)) / 1000000;
      const vat = validNumber(values.vat_rate, 0, 100, 'ภาษีมูลค่าเพิ่มต้องอยู่ระหว่าง 0 ถึง 100%');
      const vat_rate = Number(scale(vat, 2)) / 100;
      const lines = normalizedLines(editor.readLines());
      const totals = calcTotals(lines, vat_rate, exchange_rate);
      if (totals.total < 0) throw new PurchaseError('ยอดรวมของใบสั่งซื้อต้องไม่ติดลบ');
      if (Math.abs(totals.total) > MAX_MONEY) throw new PurchaseError('ยอดรวมสูงเกินกว่าที่ระบบรองรับ');
      saved = await saveDocument('po', {
        id,
        expectedUpdatedAt: row?.updated_at ?? null,
        header: {
          supplier_id: values.supplier_id,
          doc_date: values.doc_date,
          project_id: values.project_id || null,
          expected_date: values.expected_date || null,
          currency,
          exchange_rate,
          vat_rate,
          note: clean(values.note),
        },
        items: lines,
      });
      if (!saved?.id) throw new PurchaseError('ระบบยังยืนยันผลไม่ได้ กรุณาลองบันทึกอีกครั้ง');
    }),
  });
  if (saved) {
    toast(`บันทึก ${saved.doc_no} แล้ว`);
    await onSaved(saved);
  }
}

async function orderShipments(id) {
  const rows = [];
  for (let start = 0; ; start += 500) {
    const page = await request(sb.from(TABLE.shipments).select(SHIPMENT_SELECT).eq('po_id', id)
      .order('created_at', { ascending: false }).order('id').range(start, start + 499));
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

function landedCost(row, shipments) {
  const base = convertToTHB(scale(row.subtotal, 2), row.exchange_rate);
  const charges = SHIPMENT_COSTS.map(key => round2(shipments.reduce((sum, shipment) =>
    shipment.status === 'cancelled' ? sum : sum + Number(shipment[key]), 0)));
  const [freight, duty, other] = charges;
  return [
    ['ยอดสินค้าก่อนภาษี (แปลงเป็นบาท)', money(base)],
    ['ค่าขนส่ง', money(freight)],
    ['อากรนำเข้า', money(duty)],
    ['ค่าใช้จ่ายอื่น', money(other)],
    ['ต้นทุนนำเข้ารวม', h('strong', {}, money(round2(base + freight + duty + other)))],
  ];
}

function overdue(row) {
  return row.eta && row.eta < fmt.today() && !row.arrived_date
    && ['booked', 'in_transit', 'customs'].includes(row.status);
}

function shipmentColumns(includePO = true) {
  return [
    { key: 'ref_no', label: 'เลขที่รายการขนส่ง' },
    ...(includePO ? [{ key: 'poNo', label: 'ใบสั่งซื้อ', format: display }] : []),
    { key: 'forwarder', label: 'ผู้ขนส่ง', format: display },
    { key: 'tracking_no', label: 'เลขติดตาม', format: display },
    { key: 'eta', label: 'กำหนดถึง', format: (value, row) => overdue(row)
      ? h('div', { class: 'purchase-overdue' }, fmt.date(value), statusBadge('late', { late: ['เกินกำหนด', 'red'] }))
      : value ? fmt.date(value) : '—' },
    { key: 'status', label: 'สถานะ', format: value => statusBadge(value, SHIPMENT_STATUS) },
  ];
}

async function orderDetail(root, ctx, id, refresh) {
  const [row, shipments] = await Promise.all([
    byId(TABLE.orders, id, `${ORDER_SELECT}, lines:erp_po_items(*)`),
    orderShipments(id),
  ]);
  if (!root.isConnected) return;
  row.lines.sort((a, b) => a.line_no - b.line_no);
  root.replaceChildren();
  pageHeader(root, { title: row.doc_no, subtitle: row.supplier?.name || 'ใบสั่งซื้อ' });
  toolsBar(root, 'orders', [
    canEditOrder(row) && action('แก้ไขใบสั่งซื้อ', () => orderForm(row, refresh)),
    action('พิมพ์ใบสั่งซื้อ', () => printOrder(row)),
    ...statusActions(row, TABLE.orders, ORDER_FLOW, ORDER_STATUS, refresh),
  ]);
  const overview = h('div', { class: 'purchase-overview' });
  root.append(overview);
  section(overview, 'รายละเอียดใบสั่งซื้อ').append(details([
    ['สถานะ', statusBadge(row.status, ORDER_STATUS)],
    ['วันที่เอกสาร', fmt.date(row.doc_date)],
    ['ผู้ขาย', row.supplier ? link(`suppliers/${row.supplier_id}`, identity(row.supplier)) : '—'],
    ['โครงการ', row.project ? identity(row.project) : '—'],
    ['กำหนดรับสินค้า', row.expected_date ? fmt.date(row.expected_date) : '—'],
    ['สกุลเงิน', row.currency],
    ['อัตราแลกเปลี่ยนเป็นบาท', fmt.num(row.exchange_rate, 6)],
    ['ภาษีมูลค่าเพิ่ม', `${fmt.num(row.vat_rate, 2)}%`],
    ['หมายเหตุ', row.note],
  ]));
  section(overview, 'ต้นทุนนำเข้า').append(details(landedCost(row, shipments)),
    h('p', { class: 'muted purchase-note' }, 'รวมค่าใช้จ่ายจากรายการขนส่งที่ยังใช้งานอยู่'));
  const items = section(root, 'รายการสั่งซื้อ');
  dataTable(items, { columns: ITEM_COLUMNS, rows: row.lines, empty: 'ยังไม่มีรายการสั่งซื้อ', pageSize: 15 });
  items.append(h('div', { class: 'purchase-preview' }, totalPreview({
    subtotal: row.subtotal,
    vat: row.vat_amount,
    total: row.total,
    baht: convertToTHB(scale(row.total, 2), row.exchange_rate),
  }, row.currency)));
  const related = section(root, 'การขนส่ง/นำเข้า');
  if (can('write') && row.status !== 'cancelled') {
    related.append(h('div', { class: 'purchase-actions' },
      action('เพิ่มรายการขนส่ง', () => shipmentForm(null, row, saved => ctx.navigate(`purchase/shipments/${saved.id}`)), 'primary'),
    ));
  }
  dataTable(related, {
    columns: shipmentColumns(false),
    rows: shipments,
    empty: 'ยังไม่มีรายการขนส่งสำหรับใบสั่งซื้อนี้',
    onRow: shipment => ctx.navigate(`purchase/shipments/${shipment.id}`),
    pageSize: 15,
  });
}

async function ordersPage(root, ctx, refresh) {
  const id = ctx.params[0];
  if (id) return orderDetail(root, ctx, id, refresh);
  const raw = await request(sb.from(TABLE.orders).select(ORDER_LIST_SELECT)
    .order('doc_date', { ascending: false }).order('created_at', { ascending: false }).limit(500));
  if (!root.isConnected) return;
  root.replaceChildren();
  pageHeader(root, {
    title: 'ใบสั่งซื้อ',
    actions: can('write') ? [{
      label: 'สร้างใบสั่งซื้อ',
      primary: true,
      onClick: runAction(() => orderForm(null, saved => ctx.navigate(`purchase/orders/${saved.id}`))),
    }] : [],
  });
  const rows = raw.map(row => ({
    ...row, supplierName: row.supplier?.name, projectName: row.project ? identity(row.project) : '',
  }));
  listing(root, {
    columns: [
      { key: 'doc_no', label: 'เลขที่ใบสั่งซื้อ' },
      { key: 'doc_date', label: 'วันที่', format: value => fmt.date(value) },
      { key: 'supplierName', label: 'ผู้ขาย', format: display },
      { key: 'projectName', label: 'โครงการ', format: display },
      { key: 'total', label: 'ยอดรวม', align: 'right', format: (value, row) => money(value, row.currency) },
      { key: 'status', label: 'สถานะ', format: value => statusBadge(value, ORDER_STATUS) },
    ],
    rows, filter: ORDER_STATUS, search: ['doc_no', 'supplierName', 'projectName', 'currency'],
    empty: 'ยังไม่มีใบสั่งซื้อ',
    onRow: row => ctx.navigate(`purchase/orders/${row.id}`),
  });
}

async function shipmentForm(row, selectedOrder, onSaved) {
  if (!can('write') || row?.status === 'cancelled') return;
  const orders = await request(sb.from(TABLE.orders).select('id,doc_no,status,supplier:erp_suppliers(name)')
    .neq('status', 'cancelled').order('doc_date', { ascending: false }).order('created_at', { ascending: false }).limit(500));
  const options = optionsFor(withExisting(orders, selectedOrder || row?.purchase_order),
    order => (order.supplier?.name ? `${order.doc_no} · ${order.supplier.name}` : order.doc_no));
  const fields = [
    { key: 'po_id', label: 'ใบสั่งซื้อ', type: 'select', options, placeholder: 'ไม่ระบุใบสั่งซื้อ' },
    { key: 'forwarder', label: 'ผู้ให้บริการขนส่ง' },
    { key: 'incoterm', label: 'เงื่อนไขการส่งมอบ (Incoterm)', placeholder: 'เช่น EXW, FOB หรือ DAP' },
    { key: 'tracking_no', label: 'เลขติดตาม' },
    dateField('etd', 'กำหนดออก'),
    dateField('eta', 'กำหนดถึง'),
    dateField('arrived_date', 'วันที่ถึงจริง'),
    { key: 'freight_cost', label: 'ค่าขนส่ง (บาท)', type: 'money', min: 0, max: MAX_MONEY },
    { key: 'duty_cost', label: 'อากรนำเข้า (บาท)', type: 'money', min: 0, max: MAX_MONEY },
    { key: 'other_cost', label: 'ค่าใช้จ่ายอื่น (บาท)', type: 'money', min: 0, max: MAX_MONEY },
    { key: 'note', label: 'หมายเหตุ', type: 'textarea', full: true },
  ];
  const id = row?.id ?? crypto.randomUUID();
  let refNo;
  let saved;
  await openForm({
    title: row ? `แก้ไข ${row.ref_no}` : 'เพิ่มรายการขนส่ง',
    fields,
    values: row || { po_id: selectedOrder?.id, freight_cost: 0, duty_cost: 0, other_cost: 0 },
    onSubmit: values => saveForm(async () => {
      const { etd, eta, arrived_date } = values;
      if (etd && eta && eta < etd) throw new PurchaseError('กำหนดถึงต้องไม่อยู่ก่อนกำหนดออก');
      const patch = {
        po_id: values.po_id || null,
        forwarder: clean(values.forwarder),
        incoterm: clean(values.incoterm).toUpperCase(),
        tracking_no: clean(values.tracking_no),
        etd,
        eta,
        arrived_date,
        freight_cost: values.freight_cost ?? 0,
        duty_cost: values.duty_cost ?? 0,
        other_cost: values.other_cost ?? 0,
        note: clean(values.note),
      };
      if (row) {
        saved = await updateRow(TABLE.shipments, row, patch);
      } else {
        refNo ??= await nextDocNo('SH');
        saved = await insertRow(TABLE.shipments, id, { ref_no: refNo, ...patch });
      }
    }),
  });
  if (saved) {
    toast(`บันทึก ${saved.ref_no} แล้ว`);
    await onSaved(saved);
  }
}

async function shipmentDetail(root, ctx, id, refresh) {
  const row = await byId(TABLE.shipments, id, SHIPMENT_SELECT);
  if (!root.isConnected) return;
  root.replaceChildren();
  pageHeader(root, { title: row.ref_no, subtitle: row.forwarder || 'การขนส่ง/นำเข้า' });
  toolsBar(root, 'shipments', [
    can('write') && row.status !== 'cancelled' && action('แก้ไขรายการขนส่ง', () => shipmentForm(row, null, refresh)),
    ...statusActions(row, TABLE.shipments, SHIPMENT_FLOW, SHIPMENT_STATUS, refresh),
  ]);
  const overview = h('div', { class: 'purchase-overview' });
  root.append(overview);
  section(overview, 'รายละเอียดการขนส่ง').append(details([
    ['สถานะ', statusBadge(row.status, SHIPMENT_STATUS)],
    ['ใบสั่งซื้อ', row.purchase_order ? link(`orders/${row.po_id}`, row.purchase_order.doc_no) : '—'],
    ['ผู้ให้บริการขนส่ง', row.forwarder],
    ['เงื่อนไขการส่งมอบ (Incoterm)', row.incoterm],
    ['เลขติดตาม', row.tracking_no],
    ['กำหนดออก', fmt.date(row.etd)],
    ['กำหนดถึง', overdue(row)
      ? h('div', { class: 'purchase-overdue' }, fmt.date(row.eta), statusBadge('late', { late: ['เกินกำหนด', 'red'] }))
      : fmt.date(row.eta)],
    ['วันที่ถึงจริง', fmt.date(row.arrived_date)],
    ['หมายเหตุ', row.note],
  ]));
  section(overview, 'ค่าใช้จ่ายการขนส่ง').append(details([
    ['ค่าขนส่ง', money(row.freight_cost)],
    ['อากรนำเข้า', money(row.duty_cost)],
    ['ค่าใช้จ่ายอื่น', money(row.other_cost)],
    ['รวม', h('strong', {}, money(round2(SHIPMENT_COSTS.reduce((sum, key) => sum + Number(row[key]), 0))))],
  ]));
}

async function shipmentsPage(root, ctx, refresh) {
  const id = ctx.params[0];
  if (id) return shipmentDetail(root, ctx, id, refresh);
  const raw = await request(sb.from(TABLE.shipments).select(SHIPMENT_SELECT)
    .order('created_at', { ascending: false }).limit(500));
  if (!root.isConnected) return;
  root.replaceChildren();
  pageHeader(root, {
    title: 'การขนส่ง/นำเข้า',
    actions: can('write') ? [{
      label: 'เพิ่มรายการขนส่ง',
      primary: true,
      onClick: runAction(() => shipmentForm(null, null, saved => ctx.navigate(`purchase/shipments/${saved.id}`))),
    }] : [],
  });
  const rows = raw.map(row => ({ ...row, poNo: row.purchase_order?.doc_no }));
  listing(root, {
    columns: shipmentColumns(),
    rows, filter: SHIPMENT_STATUS, search: ['ref_no', 'poNo', 'forwarder', 'tracking_no'],
    empty: 'ยังไม่มีรายการขนส่ง',
    onRow: row => ctx.navigate(`purchase/shipments/${row.id}`),
  });
}

function englishDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(`${value}T00:00:00Z`));
}

function printOrder(row) {
  const supplier = row.supplier || {};
  const englishStatus = {
    draft: 'Draft', ordered: 'Ordered', partial: 'Partially received', received: 'Received', cancelled: 'Cancelled',
  };
  const supplierInfo = [
    supplier.contact_name && `Attn: ${supplier.contact_name}`,
    supplier.address,
    supplier.country,
    supplier.tax_id && `Tax ID: ${supplier.tax_id}`,
    [supplier.phone, supplier.email].filter(Boolean).join(' · '),
  ].filter(Boolean).map(esc).join('<br>');
  const terms = [
    ['PO number', row.doc_no],
    ['Order date', englishDate(row.doc_date)],
    ['Expected date', englishDate(row.expected_date)],
    ['Status', englishStatus[row.status]],
    ['Currency', row.currency],
    ...(row.project ? [['Project', identity(row.project)]] : []),
  ].map(([label, value]) => `<div><strong>${label}</strong> ${esc(value)}</div>`).join('');
  const lines = row.lines.map(line => `<tr>
    <td class="right">${esc(line.line_no)}</td>
    <td>${esc(line.description)}</td>
    <td class="right">${esc(fmt.num(line.qty, 3))}</td>
    <td>${esc(line.unit)}</td>
    <td class="right nowrap">${esc(fmt.money(line.unit_price))}</td>
    <td class="right nowrap">${esc(fmt.money(line.amount))}</td>
  </tr>`).join('');
  const totals = [
    ['Subtotal', money(row.subtotal, row.currency)],
    [`VAT (${fmt.num(row.vat_rate, 2)}%)`, money(row.vat_amount, row.currency)],
    ['Total', money(row.total, row.currency)],
  ].map(([label, value]) => `<tr><td>${label}</td><td class="right nowrap">${esc(value)}</td></tr>`).join('');
  return printDoc({ title: 'Purchase Order', bodyHtml: `
    <style>
      .purchase-print .po-label { margin: 0 0 4px; font-weight: 700; }
      .purchase-print table.doc th.right { text-align: right; }
      .purchase-print .po-address, .purchase-print .po-note { white-space: pre-line; overflow-wrap: anywhere; }
      .purchase-print .po-totals { width: auto; min-width: 215px; margin: 12px 0 20px auto; break-inside: avoid; }
      .purchase-print .po-totals td { padding: 3px 0 3px 14px; }
      .purchase-print .po-totals tr:last-child { font-weight: 700; border-top: 1px solid #1e3a8a; }
      .purchase-print .po-signatures { display: flex; gap: 24px; margin-top: 40px; break-inside: avoid; }
      .purchase-print .po-signatures div { flex: 1; text-align: center; padding-top: 6px; border-top: 1px solid #65728c; }
    </style>
    <div class="purchase-print" lang="en">
      <div class="meta">
        <section class="po-address"><div class="po-label">Supplier</div><strong>${esc(supplier.name)}</strong><br>${supplierInfo}</section>
        <section>${terms}</section>
      </div>
      <table class="doc"><thead><tr>
        <th class="right">No.</th><th>Description</th><th class="right">Qty</th><th>Unit</th><th class="right">Unit price</th><th class="right">Amount</th>
      </tr></thead><tbody>${lines}</tbody></table>
      <table class="po-totals"><tbody>${totals}</tbody></table>
      ${row.note ? `<section class="po-note"><div class="po-label">Notes</div>${esc(row.note)}</section>` : ''}
      <div class="po-signatures"><div>Prepared by</div><div>Approved by</div><div>Supplier acknowledgement</div></div>
    </div>`,
  });
}

export default {
  id: 'purchase',
  title: 'จัดซื้อ/นำเข้า',
  icon: '🚢',
  order: 30,
  pages: [
    { id: 'orders', title: 'ใบสั่งซื้อ', mount: mount(ordersPage) },
    { id: 'shipments', title: 'การขนส่ง/นำเข้า', mount: mount(shipmentsPage) },
    { id: 'simulate', title: 'จำลองค่าขนส่งนำเข้า', mount: mountPurchaseSimulator },
    { id: 'suppliers', title: 'ผู้ขาย', mount: mount(suppliersPage) },
  ],
};
