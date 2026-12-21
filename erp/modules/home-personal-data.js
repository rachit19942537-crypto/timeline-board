export const WORK = [
  ['projects', 'สถานะโครงการ'],
  ['todoQuotes', 'ใบเสนอราคาที่ต้องทำ'],
  ['importOrders', 'สถานะของต่างประเทศ'],
];

const CHARTS = [
  ['project-customers', 'โครงการตามลูกค้า', 'projects'],
  ['project-status', 'โครงการตามสถานะ', 'projects'],
  ['sales-month', 'ยอดเสนอราคารายเดือน', 'sales', 'แต่ละเดือนเราเสนอราคาไปเท่าไร?'],
  ['sales-results', 'ผลใบเสนอราคา', 'sales', 'ใบเสนอราคาช่วงนี้ได้งานกี่ใบ?'],
  ['sales-customers', 'ยอดเสนอราคาแยกลูกค้า', 'sales', 'เราเสนอราคาให้ลูกค้ารายไหนมากที่สุด?'],
  ['cash-trend', 'แนวโน้มรับและจ่ายเงินจริง', 'cash'],
  ['invoice-aging', 'อายุยอดค้างชำระ', 'aging', 'ลูกค้าค้างชำระนานแค่ไหน?'],
  ['purchase-stages', 'ใบสั่งซื้อแยกขั้นตอน', 'purchase', 'ใบสั่งซื้อที่รอของอยู่ขั้นตอนไหน?'],
  ['profit-year', 'ผลกำไรรายปีงบ', 'profit', 'แต่ละปีขายได้เท่าไร และเหลือกำไรเท่าไร?'],
  ['profit-margin', 'อัตรากำไรแยกงาน', 'profit', 'งานไหนเหลือกำไรมากหรือน้อยเมื่อเทียบกับยอดขาย?'],
];

const workKeys = WORK.map(([key]) => key);
const chartKeys = CHARTS.map(([key]) => key);
const known = (values, keys) => Array.isArray(values) ? [...new Set(values.filter(key => keys.includes(key)))] : [];

export function cleanLayout(input) {
  const order = known(input?.order, workKeys);
  return {
    order: [...order, ...workKeys.filter(key => !order.includes(key))],
    hidden: known(input?.hidden, chartKeys),
  };
}

export function personalCharts(show, visible) {
  const allowed = {
    projects: show.projects, sales: show.quotation, purchase: show.purchase, profit: show.cost,
    cash: show.invoices && show.receipts && show.expenses,
    aging: show.invoices && visible('finance/receipts'),
  };
  return CHARTS.filter(([, , group]) => allowed[group]);
}

// Reorder the visible cards within their existing slots. Keep choices for cards the account cannot see today.
export function moveWork(order, visibleKeys, from, to) {
  const visible = order.filter(key => visibleKeys.includes(key));
  const start = visible.indexOf(from), end = visible.indexOf(to);
  if (start < 0 || end < 0 || start === end) return order;
  visible.splice(end, 0, visible.splice(start, 1)[0]);
  let i = 0;
  return order.map(key => visibleKeys.includes(key) ? visible[i++] : key);
}

export function layoutStorageKey(id) {
  const valid = typeof id === 'string' ? Boolean(id.trim()) : Number.isFinite(id);
  return valid
    ? 'erp-home-layout-v1:' + encodeURIComponent(id) : null;
}
