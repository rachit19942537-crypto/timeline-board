import { peekTotals } from '../card-peek.js';
import { activeMenu, statusMenu, flashStatus } from '../status-menu.js';
import { quoteLink } from '../po-quote-attachment.js';
import { documentYear, yearParams, documentSummary } from '../document-year.js';
import { documentListsChanged, selectShipmentList } from '../document-lists.js';
import { supplierType, typeBadge, typeSelector } from '../purchase-type.js';
import { orderListRoute } from '../nav.js';
import { poBaht } from '../chart-data.js';
import { manageLink } from './module-layout.js';
import {
  icon, sb, can, h, toast, confirmBox, pageHeader, dataTable, openForm,
  lookup, nextDocNo, fmt, statusBadge, dbError, loadingBox,
} from '../core.js';
import { canEditPo, editEntries, editLine } from '../po-edit.js';
import { mountPurchaseSimulator } from './purchase-sim.js';
import { mountImportTracking } from './import-tracking.js';
import { poStations } from '../project-stations.js';
import { stationStrip, PO_STATION_RULE } from './project-stations-view.js';

const TABLE = {
  suppliers: 'erp_suppliers',
  orders: 'erp_purchase_orders',
  shipments: 'erp_shipments',
};
const ORDER_IDENTITY = 'id,purchase_type,doc_no,issuer:erp_company(code)';
const ORDER_SELECT = '*, issuer:erp_company(code), supplier:erp_suppliers(*), project:erp_projects(id,code,name)';
const ORDER_LIST_SELECT = ORDER_IDENTITY + ',quote_file_url,quote_file_name,doc_date,status,updated_at,currency,exchange_rate,total,storedVendor:form_data->>vendorName,supplier:erp_suppliers(name),project:erp_projects(code,name)';
const SHIPMENT_SELECT = '*, purchase_order:erp_purchase_orders!po_id(' + ORDER_IDENTITY + ',deleted_at,status)';
const ORDER_STATUS = {
  draft: ['ฉบับร่าง', 'gray'],
  issued: ['ออกแล้ว · รอส่งผู้ขาย', 'blue'],
  sent: ['ส่งผู้ขายแล้ว · รอของ', 'blue'],
  ordered: ['สั่งซื้อแล้ว · รอของ', 'blue'],
  partial: ['รับของบางส่วน', 'amber'],
  received: ['รับของครบแล้ว', 'green'],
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
  draft: [['issued', 'ออกใบสั่งซื้อ']],
  issued: [['sent', 'ส่งผู้ขายแล้ว']],
  sent: [['received', 'บันทึกรับครบ']],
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
const itemColumns = currency => [
  { key: 'line_no', label: 'ลำดับ', align: 'right' },
  { key: 'description', label: 'รายการ' },
  { key: 'qty', label: 'จำนวน', align: 'right', format: value => value == null ? 'ไม่มีข้อมูล' : fmt.num(value, 3) },
  { key: 'unit', label: 'หน่วย', format: display },
  { key: 'unit_price', label: amountLabel('ราคาต่อหน่วย', currency), align: 'right', format: value => money(value, '') },
  { key: 'amount', label: amountLabel('จำนวนเงิน', currency), align: 'right', format: value => money(value, '') },
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MONEY = 999999999999.99;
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
  if (value == null || !Number.isFinite(Number(value))) return 'ไม่มีข้อมูล';
  return fmt.money(value) + (currency ? ` ${currency}` : '');
}

function amountLabel(label, currency = 'THB') {
  return `${label} (${currency === 'THB' ? 'บาท' : currency})`;
}

function orderAmount(label, value, currency) {
  return [amountLabel(label, currency), money(value, '')];
}

function orderNumber(row) {
  return [row?.issuer?.code, row?.doc_no].filter(Boolean).join(' · ');
}

function vendorName(row) {
  return row.form_data?.vendorName || row.storedVendor || row.supplier?.name || '';
}

async function readPages(build) {
  const rows = [];
  for (let start = 0; ; start += 500) {
    const page = await request(build().range(start, start + 499));
    rows.push(...page);
    if (page.length < 500) return rows;
  }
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
    h('a', { href: '#/' + backPath, class: 'btn ghost' }, icon('back'), 'กลับรายการ'), buttons,
  ));
}

function tableContainer(root, columns) {
  const host = h('div', { class: 'purchase-list' });
  columns.forEach(({ label }, i) => host.style.setProperty(`--heading-${i + 1}`, JSON.stringify(label)));
  root.append(host);
  return host;
}

function listing(root, { columns, rows, search, filter, empty, onRow, typeOf, origin, sum, total=rows.length }) {
  let filterControl;
  if (filter) {
    filterControl = h('select', { class: 'input', style: 'width:auto', 'aria-label': 'กรองตามสถานะ' },
      h('option', { value: '' }, 'ทุกสถานะ'),
      Object.entries(filter).map(([value, [label]]) => h('option', { value }, label)),
    );
    root.append(h('label', { class: 'purchase-filter' }, h('span', {}, 'สถานะ'), filterControl));
  }
  const types = typeOf && typeSelector(origin?'ประเทศผู้ขาย':'ประเภทการซื้อ',origin);
  const summary = sum && h('p',{class:'muted',role:'status'});
  if(types)root.append(h('label',{class:'purchase-filter'},h('span',{},types.getAttribute('aria-label')),types));
  if(summary)root.append(summary);
  const table = dataTable(tableContainer(root, columns), { columns, rows, search, empty, onRow, pageSize: 15 });
  const searchBox=table.el.querySelector('.dt-search');
  function update(){
    const visible=rows.filter(row=>(!filterControl?.value || row.status===filterControl.value)&&(!types?.value || typeOf(row)===types.value));
    table.update(visible);
    if(summary){
      const term=(searchBox?.value||'').trim().toLowerCase();
      summary.textContent=documentSummary(visible.filter(r=>search.some(key=>String(r[key]??'').toLowerCase().includes(term))),total,sum);
    }
  }
  filterControl?.addEventListener('change',update);
  types?.addEventListener('change',update);
  if(summary){searchBox?.addEventListener('input',update);update();}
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
  let query = sb.from(table).select(columns).eq('id', id);
  if (table === TABLE.suppliers) query = query.is('deleted_at', null);
  const row = await request(query.maybeSingle());
  if (!row) throw new PurchaseError('ไม่พบรายการนี้');
  return row;
}

async function updateRow(table, row, patch) {
  let query = sb.from(table).update(patch).eq('id', row.id).eq('updated_at', row.updated_at);
  if (table === TABLE.orders || table === TABLE.suppliers) query = query.is('deleted_at', null);
  const saved = await request(query.select('*').maybeSingle());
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

function statusAction(row, table, flow, statuses, refresh, badge) {
  if (!can('write') || row.deleted_at || row.status === 'cancelled' || (table === TABLE.orders && row.status === 'received')) return badge ?? null;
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
    documentListsChanged('purchase');
    toast('บันทึกสถานะแล้ว');
    await refresh();
    flashStatus(row.id);
  };
  const choices = [...steps.map(([key, hint]) => ({ key, label: statuses[key][0], hint })),
    { key: 'cancelled', label: statuses.cancelled[0], hint: 'ยกเลิกรายการ' }];
  return statusMenu({ current: row.status, currentLabel: statuses[row.status]?.[0] || row.status, choices, badge,
    onPick: key => change(key, key === 'cancelled' ? 'ยืนยันยกเลิก' : steps.find(([to]) => to === key)[1], key === 'cancelled') });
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

async function deleteSupplier(row, ctx) {
  if (!await confirmBox('ย้ายผู้ขาย “' + row.name + '” ไปถังขยะหรือไม่? เอกสารที่อ้างถึงผู้ขายรายนี้ยังเปิดดูได้', { okText: 'ย้ายไปถังขยะ', danger: true })) return;
  await updateRow(TABLE.suppliers, row, { deleted_at: new Date().toISOString() });
  lookup.clear('suppliers');
  toast('ย้ายผู้ขายไปถังขยะแล้ว');
  ctx.navigate('purchase/suppliers');
}

async function suppliersPage(root, ctx, refresh) {
  function supplierStatus(row, badge) {
    if (!can('write') || row.deleted_at) return badge;
    return activeMenu(row, ['เปิดใช้งาน', 'ปิดใช้งาน'], async active => {
      await updateRow(TABLE.suppliers, row, { active });
      lookup.clear('suppliers');
      await refresh();
      flashStatus(row.id, root);
    }, badge);
  }
  const id = ctx.params[0];
  if (id) {
    const row = await byId(TABLE.suppliers, id);
    if (!root.isConnected) return;
    root.replaceChildren();
    pageHeader(root, { title: row.name, subtitle: 'ข้อมูลผู้ขาย' });
    toolsBar(root, 'purchase/suppliers', [
      can('write') && action('แก้ไขข้อมูล', () => supplierForm(row, refresh), 'primary'),
      can('delete') && action('ลบผู้ขาย', () => deleteSupplier(row, ctx), 'danger'),
    ]);
    const card = section(root, 'รายละเอียด');
    card.append(details([
      ...SUPPLIER_FIELDS.filter(({ key }) => key !== 'name' && key !== 'active')
        .map(({ key, label }) => [label, row[key]]),
      ['สถานะ', supplierStatus(row, supplierState(row.active))],
    ]));
    return;
  }
  const rows = await readPages(() => sb.from(TABLE.suppliers)
    .select('id,code,name,country,currency,contact_name,phone,email,active,updated_at').is('deleted_at', null)
    .order('created_at', { ascending: false }).order('id'));
  if (!root.isConnected) return;
  root.replaceChildren();
  pageHeader(root, {
    title: 'ผู้ขาย',
    subtitle: 'จัดการข้อมูลติดต่อ ประเทศ และสกุลเงินที่ใช้สั่งซื้อ',
    actions: can('write') ? [
      { label: 'เพิ่มผู้ขาย', primary: true, onClick: runAction(() => supplierForm(null, saved => ctx.navigate(`purchase/suppliers/${saved.id}`))) },
    ] : [],
  });
  listing(root, {
    columns: [
      { key: 'code', label: 'รหัส', format: display },
      { key: 'name', label: 'ชื่อผู้ขาย' },
      { key: 'country', label: 'ประเทศ', format: value => h('span',{},display(value),' ',typeBadge(supplierType(value),true)) },
      { key: 'currency', label: 'สกุลเงิน' },
      { key: 'contact_name', label: 'ผู้ติดต่อ', format: display },
      { key: 'phone', label: 'โทรศัพท์', format: display },
      { key: 'active', label: 'สถานะ', format: (v,row) => h('span', { 'data-status-row': row.id }, supplierState(v)) },
      ...(can('write') ? [{ label: 'จัดการ', sortable: false, format: (_,row) => supplierStatus(row) }] : []),
    ],
    rows, typeOf:row=>supplierType(row.country), origin:true, search: ['name', 'code', 'country', 'contact_name', 'phone', 'email'],
    empty: 'ยังไม่มีผู้ขาย', onRow: row => ctx.navigate(`purchase/suppliers/${row.id}`),
  });
}

function optionsFor(rows, label) {
  return rows.map(row => ({ value: row.id, label: label(row) }));
}

function orderShipments(id) {
  return readPages(() => sb.from(TABLE.shipments).select(SHIPMENT_SELECT).eq('po_id', id)
    .order('created_at', { ascending: false }).order('id'));
}

// Add document amounts at their stored precision and round once, after applying the exchange rate.
function decimal(value) {
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const places = fraction.length - Number(exponent);
  return {
    units: BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -places)),
    scale: 10n ** BigInt(Math.max(0, places)),
  };
}

function converted(values, rate) {
  if (values.some(v => v == null) || !(rate > 0)) return null;
  const amounts = values.map(decimal);
  const scale = amounts.reduce((s, a) => a.scale > s ? a.scale : s, 1n);
  const units = amounts.reduce((sum, a) => sum + a.units * (scale / a.scale), 0n);
  const fx = decimal(rate);
  const denominator = scale * fx.scale;
  const numerator = units * fx.units * 100n;
  const magnitude = numerator < 0n ? -numerator : numerator;
  const cents = (2n * magnitude + denominator) / (2n * denominator);
  return Number(numerator < 0n ? -cents : cents) / 100;
}

function sumKnown(amounts) {
  return amounts.some(v => v == null) ? null : amounts.reduce((sum, v) => sum + Number(v), 0);
}

function landedCost(row, shipments) {
  const base = converted([row.subtotal, row.shipping], row.exchange_rate);
  const active = shipments.filter(s => s.status !== 'cancelled');
  const charges = SHIPMENT_COSTS.map(key => sumKnown(active.map(s => s[key])));
  return [
    orderAmount('ยอดสินค้าก่อนภาษี', converted([row.subtotal], row.exchange_rate)),
    orderAmount('ค่าจัดส่งในใบสั่งซื้อ', converted([row.shipping], row.exchange_rate)),
    orderAmount('ต้นทุนตามใบสั่งซื้อ', base),
    orderAmount('ค่าขนส่งจากรายการขนส่งนำเข้า', charges[0]),
    orderAmount('อากรนำเข้า', charges[1]),
    orderAmount('ค่าใช้จ่ายอื่น', charges[2]),
    [amountLabel('ต้นทุนนำเข้ารวม'), h('strong', {}, money(sumKnown([base, ...charges]), ''))],
  ];
}

function overdue(row) {
  return row.eta && row.eta < fmt.today() && !row.arrived_date
    && ['booked', 'in_transit', 'customs'].includes(row.status);
}

function shipmentColumns(includePO, refresh) {
  return [
    { key: 'ref_no', label: 'เลขที่รายการขนส่ง' },
    ...(includePO ? [{ key: 'poNo', label: 'ใบสั่งซื้อ', format: (v,r)=>h('span',{},display(v),' ',r.purchase_order?typeBadge(r.purchase_order.purchase_type):null) }] : []),
    { key: 'forwarder', label: 'ผู้ขนส่ง', format: display },
    { key: 'tracking_no', label: 'เลขติดตาม', format: display },
    { key: 'eta', label: 'กำหนดถึง', format: (value, row) => overdue(row)
      ? h('div', { class: 'purchase-overdue' }, fmt.date(value), statusBadge('late', { late: ['เกินกำหนด', 'red'] }))
      : value ? fmt.date(value) : '—' },
    { key: 'status', label: 'สถานะ', format: (v,row) => h('span', { 'data-status-row':row.id },statusBadge(v, SHIPMENT_STATUS)) },
    ...(can('write') ? [{ label:'จัดการ', sortable:false, format:(_,row) => statusAction(row,TABLE.shipments,SHIPMENT_FLOW,SHIPMENT_STATUS,refresh) }] : []),
  ];
}

async function orderDetail(root, ctx, id, refresh) {
  const [row, shipments] = await Promise.all([
    byId(TABLE.orders, id, `${ORDER_SELECT}, lines:erp_po_items(*)`),
    orderShipments(id),
  ]);
  if (!root.isConnected) return;
  row.lines.sort((a, b) => a.line_no - b.line_no);
  const listRoute = orderListRoute(row.purchase_type);
  ctx.onOrderMenu?.(listRoute);
  root.replaceChildren();
  pageHeader(root, { title: orderNumber(row), subtitle: vendorName(row) || 'ใบสั่งซื้อ' });
  toolsBar(root, listRoute || 'purchase/orders', [
    quoteLink(row),
    canEditPo(row, can('write')) &&
      action('แก้ไขใบสั่งซื้อ', () => ctx.navigate('quotation-purchase/create/' + row.id)),
    !row.deleted_at && action('พิมพ์ใบสั่งซื้อ', () => ctx.navigate('quotation-purchase/list/' + row.id)),
    statusAction(row, TABLE.orders, ORDER_FLOW, ORDER_STATUS, refresh),
  ]);
  // where the order is: worked out from its status and its shipments, read-only (erp/project-stations.js)
  if (!row.deleted_at) root.append(stationStrip(poStations({ order: row, shipments, today: fmt.today() }), {
    title: 'สถานะใบสั่งซื้อ', rules: PO_STATION_RULE,
    href: doc => doc.kind === 'shipment' ? `#/purchase/shipments/${doc.id}` : null,
  }));
  const overview = h('div', { class: 'purchase-overview' });
  root.append(overview);
  section(overview, 'รายละเอียดใบสั่งซื้อ').append(details([
    ['สถานะ', row.deleted_at ? 'อยู่ในถังขยะ · ' + ORDER_STATUS[row.status][0] : statusAction(row, TABLE.orders, ORDER_FLOW, ORDER_STATUS, refresh, statusBadge(row.status, ORDER_STATUS))],
    ['ประเภทการซื้อ',typeBadge(row.purchase_type)],
    ['วันที่เอกสาร', fmt.date(row.doc_date)],
    ['ผู้ขาย', row.supplier && !row.supplier.deleted_at ? link('suppliers/' + row.supplier_id, vendorName(row)) : vendorName(row)],
    ['ที่อยู่ผู้ขาย', row.form_data?.vendorAddress ?? row.supplier?.address],
    ['เลขประจำตัวผู้เสียภาษี', row.form_data?.vendorTax ?? row.supplier?.tax_id],
    ['ผู้ติดต่อ', row.form_data?.vendorContact ?? row.supplier?.contact_name],
    ['โทรศัพท์', row.form_data?.vendorPhone ?? row.supplier?.phone],
    ['โครงการ', row.project ? identity(row.project) : '—'],
    ['กำหนดรับสินค้า', row.expected_date ? fmt.date(row.expected_date) : '—'],
    ['สกุลเงิน', row.currency],
    ...(row.purchase_type==='import'?[['อัตราแลกเปลี่ยนเป็นบาท', fmt.num(row.exchange_rate, 6)]]:[]),
    ['การคิด VAT', { inclusive: 'ราคารวม VAT', exclusive: 'บวก VAT ต่างหาก', none: 'ไม่มี VAT' }[row.vat_mode]],
    ['ภาษีมูลค่าเพิ่ม', row.vat_rate == null ? 'ไม่มีข้อมูล' : `${fmt.num(row.vat_rate, 2)}%`],
    ['หมายเหตุ', row.note],
  ]));
  if(row.purchase_type==='import') section(overview, 'ต้นทุนนำเข้า').append(peekTotals(details(landedCost(row, shipments)), 'ต้นทุนนำเข้า'),
    h('p', { class: 'muted purchase-note' }, 'รวมค่าใช้จ่ายจากรายการขนส่งที่ยังใช้งานอยู่'));
  else section(overview,'ต้นทุนตามใบสั่งซื้อ').append(peekTotals(details(landedCost(row,[]).slice(0,3)), 'ต้นทุนตามใบสั่งซื้อ'));
  const items = section(root, 'รายการสั่งซื้อ');
  const columns = itemColumns(row.currency);
  dataTable(tableContainer(items, columns), { columns, rows: row.lines, empty: 'ยังไม่มีรายการสั่งซื้อ', pageSize: 15 });
  items.append(peekTotals(details([
    orderAmount('มูลค่ารายการ', row.goods_amount, row.currency),
    orderAmount('ส่วนลด', row.discount, row.currency),
    orderAmount('ยอดก่อนภาษี', row.subtotal, row.currency),
    orderAmount('ภาษีมูลค่าเพิ่ม', row.vat_amount, row.currency),
    orderAmount('ค่าจัดส่งในใบสั่งซื้อ', row.shipping, row.currency),
    orderAmount('ยอดรวม', row.total, row.currency),
    ['เทียบเป็นเงินบาท', money(converted([row.total], row.exchange_rate), '')],
  ]), 'ยอดรวมใบสั่งซื้อ'));
  // edits made after the order was issued (written by erp_save_document, migration 0030)
  const edits = editEntries(row.history);
  if (edits.length) {
    const list = h('ul', { class: 'purchase-edit-list' });
    const labels = Object.fromEntries(Object.entries(ORDER_STATUS).map(([key, value]) => [key, value[0]]));
    const draw = (names) => list.replaceChildren(...edits.map((entry) => h('li', {},
      editLine(entry, { names, labels, money: (n) => fmt.money(n) + ' ' + row.currency, when: fmt.dateTime }))));
    draw(new Map());
    // names are extra: without the list of users each line still says when, in which status and the totals
    lookup('users').then((users) => { if (list.isConnected) draw(new Map(users.map((u) => [u.id, u.name]))); }).catch(() => {});
    section(root, 'ประวัติการแก้ไขหลังออกใบ').append(list,
      h('p', { class: 'muted purchase-note' }, 'แก้ไขแล้ว ' + edits.length + ' ครั้ง · การแก้ไขไม่เปลี่ยนสถานะของใบ'));
  }
  if(row.purchase_type!=='import')return;
  const related = section(root, 'การขนส่งนำเข้า');
  if (can('write') && !row.deleted_at && row.status !== 'cancelled') {
    related.append(h('div', { class: 'purchase-actions' },
      action('เพิ่มรายการขนส่ง', () => shipmentForm(null, row, saved => ctx.navigate(`purchase/shipments/${saved.id}`)), 'primary'),
    ));
  }
  const shipmentFields = shipmentColumns(false, refresh);
  dataTable(tableContainer(related, shipmentFields), {
    columns: shipmentFields,
    rows: shipments,
    empty: 'ยังไม่มีรายการขนส่งสำหรับใบสั่งซื้อนี้',
    onRow: shipment => ctx.navigate(`purchase/shipments/${shipment.id}`),
    pageSize: 15,
  });
}

async function ordersPage(root, ctx, refresh) {
  const id = yearParams(ctx.params)[0];
  if (id) return orderDetail(root, ctx, id, refresh);
  const year=await documentYear('purchase/orders','po');
  const raw = await readPages(() => year.apply(sb.from(TABLE.orders).select(ORDER_LIST_SELECT).is('deleted_at', null))
    .order('doc_date', { ascending: false }).order('created_at', { ascending: false }).order('id'));
  if (!root.isConnected) return;
  root.replaceChildren();
  pageHeader(root, {
    title: 'ต้นทุนตามใบสั่งซื้อ',
    subtitle: 'เลือกใบสั่งซื้อเพื่อดูเที่ยวขนส่งและต้นทุนจริง',
    actions: can('write') ? [{
      label: 'สร้างใบสั่งซื้อ',
      primary: true,
      onClick: () => ctx.navigate('quotation-purchase/create'),
    }] : [],
  });
  root.append(manageLink('quotation-purchase/list', 'จัดการใบสั่งซื้อทั้งหมด'),year.control);
  const rows = raw.map(row => ({
    ...row, poNo: orderNumber(row), supplierName: vendorName(row), projectName: row.project ? identity(row.project) : '',
  }));
  listing(root, {
    columns: [
      { key: 'poNo', label: 'บริษัท · เลขที่ใบสั่งซื้อ',format:(v,r)=>h('span',{},v,' ',typeBadge(r.purchase_type),' ',quoteLink(r)) },
      { key: 'doc_date', label: 'วันที่', format: value => fmt.date(value) },
      { key: 'supplierName', label: 'ผู้ขาย', format: display },
      { key: 'projectName', label: 'โครงการ', format: display },
      { key: 'total', label: 'ยอดรวม', align: 'right', format: (value, row) => money(value, row.currency) },
      { key: 'status', label: 'สถานะ', format: (v,row) => h('span', { 'data-status-row':row.id },statusBadge(v, ORDER_STATUS)) },
      ...(can('write') ? [{ label:'จัดการ', sortable:false, format:(_,row) => statusAction(row,TABLE.orders,ORDER_FLOW,ORDER_STATUS,refresh) }] : []),
    ],
    rows, filter: ORDER_STATUS,typeOf:r=>r.purchase_type,sum:poBaht,total:year.total, search: ['poNo', 'supplierName', 'projectName', 'currency'],
    empty: 'ยังไม่มีใบสั่งซื้อ',
    onRow: row => ctx.navigate(`purchase/orders/${row.id}`),
  });
}

async function shipmentForm(row, selectedOrder, onSaved) {
  if (!can('write') || row?.status === 'cancelled') return;
  const orders = await readPages(() => sb.from(TABLE.orders)
    .select(ORDER_IDENTITY + ',storedVendor:form_data->>vendorName,supplier:erp_suppliers(name)')
    .is('deleted_at', null).eq('purchase_type','import').neq('status', 'cancelled').order('doc_date', { ascending: false }).order('id'));
  if(!row && !orders.length) throw new PurchaseError('กรุณาสร้างใบสั่งซื้อต่างประเทศก่อนเพิ่มรายการขนส่ง');
  const options = optionsFor(orders, order => [orderNumber(order), vendorName(order)].filter(Boolean).join(' · '));
  const keepExisting = row?.po_id && !orders.some(order => order.id === row.po_id);
  if (keepExisting) options.unshift({ value: 'keep', label: 'คงใบสั่งซื้อเดิมที่อ้างอิง' });
  if (selectedOrder && !orders.some(order => order.id === selectedOrder.id)) throw new PurchaseError('ใบสั่งซื้อนี้ไม่พร้อมใช้แล้ว กรุณาเปิดข้อมูลล่าสุด');
  const fields = [
    {
      key: 'po_id', label: 'ใบสั่งซื้อต่างประเทศ', type: 'select', options,
      required: !row || !!row.po_id, placeholder: 'เลือกใบสั่งซื้อต่างประเทศ',
      help: row && !row.po_id ? 'รายการเดิมนี้ยังไม่ผูกใบสั่งซื้อ' : 'รายการขนส่งต้องอ้างอิงใบสั่งซื้อนำเข้าที่ใช้งานอยู่',
    },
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
    values: row ? { ...row, po_id: keepExisting ? 'keep' : row.po_id } : { po_id: selectedOrder?.id, freight_cost: 0, duty_cost: 0, other_cost: 0 },
    onSubmit: values => saveForm(async () => {
      const { etd, eta, arrived_date } = values;
      if (etd && eta && eta < etd) throw new PurchaseError('กำหนดถึงต้องไม่อยู่ก่อนกำหนดออก');
      const poId = keepExisting && values.po_id === 'keep' ? row.po_id : values.po_id || null;
      if (poId && poId !== row?.po_id) {
        const current = await request(sb.from(TABLE.orders).select('id').eq('id', poId)
          .is('deleted_at', null).eq('purchase_type','import').neq('status','cancelled').maybeSingle());
        if (!current) throw new PurchaseError('ใบสั่งซื้อนี้ไม่พร้อมใช้แล้ว กรุณาเลือกใบอื่น');
      }
      const patch = {
        po_id: poId,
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
    documentListsChanged('purchase');
    await onSaved(saved);
  }
}

async function shipmentDetail(root, ctx, id, refresh) {
  const row = await byId(TABLE.shipments, id, SHIPMENT_SELECT);
  if (!root.isConnected) return;
  root.replaceChildren();
  pageHeader(root, { title: row.ref_no, subtitle: row.forwarder || 'การขนส่งนำเข้า' });
  toolsBar(root, 'purchase/shipments', [
    can('write') && row.status !== 'cancelled' && action('แก้ไขรายการขนส่ง', () => shipmentForm(row, null, refresh)),
    statusAction(row, TABLE.shipments, SHIPMENT_FLOW, SHIPMENT_STATUS, refresh),
  ]);
  const overview = h('div', { class: 'purchase-overview' });
  root.append(overview);
  section(overview, 'รายละเอียดการขนส่ง').append(details([
    ['สถานะ', statusAction(row, TABLE.shipments, SHIPMENT_FLOW, SHIPMENT_STATUS, refresh, statusBadge(row.status, SHIPMENT_STATUS))],
    ['ใบสั่งซื้อ', row.purchase_order ? link(`orders/${row.po_id}`, orderNumber(row.purchase_order) + (row.purchase_order.deleted_at ? ' (อยู่ในถังขยะ)' : '')) : '—'],
    ...(row.purchase_order?[['ประเภทการซื้อ',typeBadge(row.purchase_order.purchase_type)]]:[]),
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
    ['รวม', h('strong', {}, money(sumKnown(SHIPMENT_COSTS.map(key => row[key]))))],
  ]));
}

async function shipmentsPage(root, ctx, refresh) {
  const id = ctx.params[0];
  if (id) return shipmentDetail(root, ctx, id, refresh);
  const raw = await readPages(() => selectShipmentList(SHIPMENT_SELECT)
    .order('created_at', { ascending: false }).order('id'));
  if (!root.isConnected) return;
  root.replaceChildren();
  pageHeader(root, {
    title: 'การขนส่งนำเข้า',
    subtitle: 'ติดตามกำหนดรับสินค้าและค่าใช้จ่ายของแต่ละเที่ยว',
    actions: can('write') ? [{
      label: 'เพิ่มรายการขนส่ง',
      primary: true,
      onClick: runAction(() => shipmentForm(null, null, saved => ctx.navigate(`purchase/shipments/${saved.id}`))),
    }] : [],
  });
  const rows = raw.map(row => ({ ...row, poNo: row.purchase_order ? orderNumber(row.purchase_order) + (row.purchase_order.deleted_at ? ' (อยู่ในถังขยะ)' : '') : '' }));
  listing(root, {
    columns: shipmentColumns(true, refresh),
    rows, filter: SHIPMENT_STATUS, search: ['ref_no', 'poNo', 'forwarder', 'tracking_no'],
    empty: 'ยังไม่มีรายการขนส่ง',
    onRow: row => ctx.navigate(`purchase/shipments/${row.id}`),
  });
}

export default {
  id: 'purchase',
  title: 'จัดซื้อและนำเข้า',
  icon: 'truck',
  order: 30,
  pages: [
    { id: 'orders', title: 'ใบสั่งซื้อ', mount: mount(ordersPage) },
    { id: 'shipments', title: 'การขนส่งนำเข้า', mount: mount(shipmentsPage) },
    { id: 'simulate', title: 'จำลองค่าขนส่ง', mount: mountPurchaseSimulator },
    { id: 'tracking', title: 'ติดตามสั่งของต่างประเทศ', mount: (el, ctx) => mountImportTracking(el, ctx, { orderStatus: ORDER_STATUS }) },
    { id: 'suppliers', title: 'ผู้ขาย', mount: mount(suppliersPage) },
  ],
};
