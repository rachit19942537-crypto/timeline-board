// Map a supplier quotation (the cost-page AI shape) onto a purchase-order form.
// Pure: no network, no DOM. The form applies the plan and still saves only when the person saves.

const LEGAL_PHRASES = ['ห้างหุ้นส่วนจำกัด', 'บริษัทจำกัด', 'จำกัดมหาชน', 'ห้างหุ้นส่วน', 'บริษัท', 'จำกัด', 'มหาชน'];
const LEGAL_WORDS = new Set(['co', 'ltd', 'limited', 'company', 'inc', 'corp', 'corporation', 'llc', 'plc', 'pte', 'bhd', 'the', 'บจก', 'บมจ', 'หจก']);

export function normaliseVendorName(name) {
  let s = String(name ?? '').normalize('NFKC').toLowerCase();
  s = s.replace(/[.,&'"“”()（）\-_/\\]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  for (const phrase of LEGAL_PHRASES) s = s.split(phrase.normalize('NFKC')).join(' ');
  s = s.replace(/co\s*ltd/g, ' ');
  const words = s.split(/\s+/).filter((word) => word && !LEGAL_WORDS.has(word));
  return words.join('');
}

/** One exact normalised name selects that vendor. Several or none stay unselected. */
export function matchVendors(name, vendors) {
  const key = normaliseVendorName(name);
  const list = Array.isArray(vendors) ? vendors : [];
  if (!key) return { status: 'none', key, matches: [] };
  const matches = list.filter((vendor) => vendor && normaliseVendorName(vendor.name) === key);
  if (matches.length === 1) return { status: 'one', key, matches };
  if (matches.length > 1) return { status: 'several', key, matches };
  return { status: 'none', key, matches };
}

export function classifyCurrency(raw) {
  const code = String(raw ?? '').trim().toUpperCase();
  if (!code) return { kind: 'missing', code: '' };
  if (code === 'THB' || code === 'BAHT' || code === 'บาท') return { kind: 'domestic', code: 'THB' };
  if (/^[A-Z]{3}$/.test(code)) return { kind: 'foreign', code };
  return { kind: 'unknown', code };
}

function parts(v) {
  const [a, b = ''] = String(v ?? 0).split('.');
  if (!/^-?\d+$/.test(a) || (b && !/^\d+$/.test(b))) return null;
  return [BigInt(a + b), 10n ** BigInt(b.length)];
}
function roundRatio(n, d) {
  return n < 0n ? -roundRatio(-n, d) : (2n * n + d) / (2n * d);
}
/** Satang, same rounding as the purchase-order form. Null when the text is not a decimal. */
export function lineSatang(qty, price = 1) {
  const left = parts(qty);
  const right = parts(price);
  if (!left || !right) return null;
  return roundRatio(left[0] * right[0] * 100n, left[1] * right[1]);
}

function finite(value) {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

export function mapQuoteItems(items) {
  const lines = [];
  const notes = [];
  const list = Array.isArray(items) ? items : [];
  for (const raw of list) {
    if (lines.length >= 300) {
      notes.push('ใช้ได้ไม่เกิน 300 รายการ ที่เหลือถูกตัดออก');
      break;
    }
    if (!raw || typeof raw !== 'object') continue;
    const description = String(raw.name || '').trim().slice(0, 2000);
    const qty = finite(raw.qty);
    const unitPrice = finite(raw.unitPrice);
    const lineTotal = finite(raw.lineTotal);
    if (!description && qty == null && unitPrice == null && lineTotal == null) continue;
    const review = [];
    if (!description) review.push('ไม่มีชื่อรายการ');
    if (!(qty > 0)) review.push('จำนวนไม่ชัด');
    let price = '';
    if (unitPrice != null && unitPrice >= 0) price = unitPrice;
    if (unitPrice != null && unitPrice < 0) review.push('ราคาติดลบ');
    if (lineTotal != null && qty != null && unitPrice != null) {
      const calc = lineSatang(qty, unitPrice);
      const doc = lineSatang(lineTotal, 1);
      if (calc == null || doc == null || calc !== doc) review.push('ยอดบรรทัดไม่เท่ากับจำนวน×ราคา');
    } else if (unitPrice == null && lineTotal != null) {
      review.push('มีแต่ยอดบรรทัด ไม่ได้ใส่ราคาต่อหน่วย');
    }
    lines.push({
      description,
      qty: qty == null ? '' : qty,
      unit: 'ชุด',
      unit_price: price,
      review,
    });
  }
  return { lines, notes };
}

export function rowsHaveContent(rows) {
  return (rows || []).some((row) => String(row?.description || '').trim() || String(row?.unit_price ?? '').trim());
}

/**
 * formType is the form the person opened: 'domestic' or 'import'.
 * applyCurrency is set only when it belongs on that form. No exchange rate is ever produced.
 */
export function planQuoteFill({ fields, formType, vendors } = {}) {
  const src = fields && typeof fields === 'object' ? fields : {};
  const supplierName = String(src.supplier || '').trim().slice(0, 300);
  const match = matchVendors(supplierName, vendors);
  const currency = classifyCurrency(src.currency);
  const mapped = mapQuoteItems(src.items);
  const notes = [...mapped.notes];
  const unmapped = [];
  let applyCurrency = null;
  if (currency.kind === 'domestic') {
    if (formType === 'import') notes.push('เอกสารเป็นเงินบาท ให้ใช้ใบสั่งซื้อในประเทศ ใบนี้ยังไม่เปลี่ยนสกุลเงิน');
    else applyCurrency = 'THB';
  } else if (currency.kind === 'foreign') {
    if (formType === 'domestic') notes.push('เอกสารเป็นสกุล ' + currency.code + ' ให้ใช้เมนูสั่งซื้อต่างประเทศ ใบนี้ยังเป็นเงินบาท');
    else applyCurrency = currency.code;
  } else if (currency.kind === 'unknown') {
    notes.push('อ่านรหัสสกุลเงินไม่ได้');
    unmapped.push('สกุลเงิน');
  }
  if (!supplierName) unmapped.push('ชื่อผู้ขาย');
  else if (match.status === 'none') notes.push('ไม่พบผู้ขายในทะเบียน ชื่อจากเอกสารแสดงไว้ให้เลือกหรือสร้างเอง');
  else if (match.status === 'several') notes.push('พบผู้ขายที่ชื่อตรงกัน ' + match.matches.length + ' ราย ไม่ได้เลือกให้');
  if (!mapped.lines.length) unmapped.push('รายการสินค้า');
  const shipping = finite(src.shipping);
  const grandTotal = finite(src.grandTotal);
  return {
    supplierName,
    match,
    currency,
    applyCurrency,
    lines: mapped.lines,
    notes,
    unmapped,
    shipping: shipping != null && shipping >= 0 ? shipping : null,
    grandTotal,
  };
}
