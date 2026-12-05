// Printed quotation and purchase-order forms, ported from the old "Quotation 4 Companies" app
// (app.js exactTemplate/paginateItems, po.js sheetHtml/paginate). The look lives in quotation-print.css, which is
// the old app's own cascade; the four quotation forms are the old background images in quotation-assets/.
//
// Public API (see ERP-DEV.md "Quotation preview interface"):
//   await renderQuotationPreview(host, { company, document, items, provisional })
//   await renderPurchaseOrderPreview(host, { company, document, items, provisional })
//   sendQuotationToLine  -> null (disabled: needs an edge function and secrets that do not exist yet)
//
// Rules kept by this file: it never saves, never navigates and never reads the database. Every data value is
// escaped before it enters HTML. Stored amounts are printed as stored; null prints as a blank, never as 0.

const ASSETS = new URL('./quotation-assets/', import.meta.url);
const CSS_URL = new URL('./quotation-print.css', import.meta.url).href;
const asset = (name) => new URL(name, ASSETS).href;

const PAPER_WIDTH = 760;                      // the old app lays every sheet out at 760 CSS px
const TEMPLATES = { SEI: 'sei', BDS: 'bds', SH: 'sh', SWE: 'swe' };
const QUOTE_FONTS = { SEI: ['QTN Cordia New', 'QTN Angsana Embedded'], BDS: ['QTN Browallia New'], SH: ['QTN Angsana Embedded'], SWE: ['QTN Angsana Embedded'] };
// Old defaults for the stamp and signature boxes, in percent of the sheet (used when the company row has none).
const DEFAULT_POSITIONS = {
  SEI: { stamp: { x: 52.5, y: 72.2, w: 37.5, h: 20 }, signature: { x: 56, y: 75.8, w: 40, h: 12.4 } },
  BDS: { stamp: { x: 37.3, y: 74.8, w: 38.9, h: 20 }, signature: { x: 43, y: 83, w: 40, h: 10.5 } },
  SH: { stamp: { x: 19, y: 84, w: 62, h: 10 }, signature: { x: 32, y: 82, w: 36, h: 14 } },
  SWE: { stamp: { x: 38, y: 84.8, w: 44, h: 10 }, signature: { x: 46, y: 87.2, w: 50, h: 12 } },
};
// Purchase-order letterhead facts of the old forms (po.js FORMS). `company.po_settings` wins when it has the key.
const PO_FORMS = {
  SEI: { layout: 'sei', ink: '#1f2a8a', logo: 'sei-logo.png', phone: '02 416 7172-4', fax: '02 416 7175', email: 'sales@survey-engineer.com' },
  BDS: { layout: 'std', ink: '#111', logo: 'bds-logo.jpg', phone: '02-896-0068', email: 'bds.geotech@gmail.com', tax: '0123548002420', signLabel: 'ผู้มีอำนาจลงนาม' },
  SH: { layout: 'std', ink: '#111', phone: '080-2065988', email: 'SalesSeahawks@gmail.com', tax: '0103564010008', signLabel: 'ผู้มีอำนาจลงนาม' },
  SWE: { layout: 'std', ink: '#1f4e9a', phone: '097-276-4438', email: 'sirawuth.eng@gmail.com', tax: '0103558013891',
    addressEn: '625/64 Rama II Road, Bangmod, Jomthong, Bangkok 10150', signLabel: 'ผู้มีอำนาจอนุมัติ/Authorized Signature' },
};

// ---------------------------------------------------------------- small helpers
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const text = (v) => (v === null || v === undefined ? '' : String(v));
const fmt = (n) => new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);
const known = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
// Money for print: an unknown amount is a blank, never 0.00.
const money = (v) => (known(v) ? fmt(Number(v)) : '');
const satang = (v) => Math.round(Number(((Number(v) || 0) * 100).toPrecision(13)));
const lineAmount = (qty, price) => satang((Number(qty) || 0) * (Number(price) || 0)) / 100;
const rateText = (v) => String(known(v) ? Number(v) : 7);
const isoDay = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text(v)); return m ? `${m[1]}-${m[2]}-${m[3]}` : ''; };
const dateOf = (v) => new Date(isoDay(v) + 'T00:00:00');
const thaiDate = (v) => (isoDay(v) ? dateOf(v).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const thaiDateShort = (v) => (isoDay(v) ? dateOf(v).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) : '');
const safeName = (v) => text(v).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
// Only real image addresses reach an <img>: the caller passes short-lived signed URLs (or blob:/data: for a local preview).
const imageUrl = (v) => { const s = text(v).trim(); return /^(https?:|blob:|data:image\/(png|jpeg|gif|webp|svg\+xml)[;,])/i.test(s) ? s : ''; };

function thaiIntegerText(value) {
  const nums = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'], units = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
  const readSix = (n) => {
    const s = String(n), out = [];
    for (let i = 0; i < s.length; i++) {
      const d = +s[i], pos = s.length - i - 1;
      if (!d) continue;
      if (pos === 1 && d === 1) out.push('สิบ');
      else if (pos === 1 && d === 2) out.push('ยี่สิบ');
      else if (pos === 0 && d === 1 && s.length > 1 && +s.slice(0, -1) > 0) out.push('เอ็ด');
      else out.push(nums[d] + units[pos]);
    }
    return out.join('');
  };
  value = Math.floor(Math.abs(value));
  if (value === 0) return nums[0];
  if (value >= 1000000) {
    const rest = value % 1000000;
    return thaiIntegerText(Math.floor(value / 1000000)) + 'ล้าน' + (rest === 1 ? 'เอ็ด' : rest ? readSix(rest) : '');
  }
  return readSix(value);
}
// Same wording as the old app (thaiBahtText). An unknown total gives no words.
export function thaiBahtText(value) {
  if (!known(value)) return '';
  const parts = new Intl.NumberFormat('en-US', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2 }).formatToParts(Math.abs(Number(value))),
    baht = Number(parts.find((p) => p.type === 'integer')?.value || 0), st = Number(parts.find((p) => p.type === 'fraction')?.value || 0);
  return (Number(value) < 0 ? 'ลบ' : '') + thaiIntegerText(baht) + 'บาท' + (st ? thaiIntegerText(st) + 'สตางค์' : 'ถ้วน');
}

// ---- currency of a purchase order (quotations are always in baht: erp_quotations has no currency column)
// Thai name of the unit and of its 1/100; one name only = the currency has no minor unit.
const CURRENCIES = {
  USD: ['ดอลลาร์สหรัฐ', 'เซนต์'], EUR: ['ยูโร', 'เซนต์'], GBP: ['ปอนด์สเตอร์ลิง', 'เพนนี'], CNY: ['หยวน', 'เฟิน'], JPY: ['เยน'], KRW: ['วอน'],
  SGD: ['ดอลลาร์สิงคโปร์', 'เซนต์'], HKD: ['ดอลลาร์ฮ่องกง', 'เซนต์'], AUD: ['ดอลลาร์ออสเตรเลีย', 'เซนต์'], CAD: ['ดอลลาร์แคนาดา', 'เซนต์'], CHF: ['ฟรังก์สวิส', 'ซองตีม'], MYR: ['ริงกิต', 'เซ็น'],
};
// '' for baht (missing or THB): the baht paper stays exactly as it was. Anything else is printed as that currency.
const currencyOf = (doc) => { const code = text(doc.currency).trim().toUpperCase().slice(0, 8); return code === 'THB' ? '' : code; };
function currencyDigits(code) {
  if (CURRENCIES[code]) return CURRENCIES[code][1] ? 2 : 0;
  try { return Math.min(2, new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits); } catch (_) { return 2; }
}
// Amounts are stored with two decimals. A currency without a minor unit (JPY) prints whole numbers; a stored fraction is still shown.
const moneyIn = (code) => (!code || currencyDigits(code) === 2 ? money
  : (v) => (!known(v) ? '' : satang(v) % 100 ? fmt(Number(v)) : new Intl.NumberFormat('th-TH', { maximumFractionDigits: 0 }).format(Number(v))));
// Amount in words in the document's own currency (Thai wording, as on the forms). Nothing is converted to baht.
export function thaiAmountText(value, currency) {
  const code = currencyOf({ currency });
  if (!code) return thaiBahtText(value);
  if (!known(value)) return '';
  const cents = Math.abs(satang(value)), whole = Math.floor(cents / 100), part = cents % 100, [name, minor] = CURRENCIES[code] || [];
  const sign = Number(value) < 0 ? 'ลบ' : '';
  if (name && (minor || !part)) return sign + thaiIntegerText(whole) + name + (part ? thaiIntegerText(part) + minor : 'ถ้วน');
  // No Thai name for the currency or for its minor unit: the decimals are read digit by digit.
  const digits = String(part).padStart(2, '0').replace(/0$/, '').split('').map((d) => thaiIntegerText(Number(d))).join('');
  return sign + thaiIntegerText(whole) + (part ? 'จุด' + digits : '') + (name || ` ${code}`);
}

// ---------------------------------------------------------------- stylesheet and fonts
let sheetPromise = null;
const fontFaces = new Map();   // family -> FontFace objects registered on the page
// One constructed stylesheet shared by every shadow root, so the old rules never touch the ERP page.
// Browsers ignore @font-face inside a shadow root, so those rules are taken out and registered on the page itself.
function styleSheet() {
  sheetPromise ||= fetch(CSS_URL).then((r) => {
    if (!r.ok) throw new Error('โหลดรูปแบบเอกสารไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    return r.text();
  }).then((css) => {
    const sheet = new CSSStyleSheet();
    const first = !fontFaces.size;
    sheet.replaceSync(css.replace(/@font-face\s*\{([^}]*)\}/g, (_, body) => { if (first) registerFace(body); return ''; }));
    return sheet;
  }).catch((e) => { sheetPromise = null; throw e; });
  return sheetPromise;
}

const FACE_OPTIONS = { 'unicode-range': 'unicodeRange', 'size-adjust': 'sizeAdjust', 'ascent-override': 'ascentOverride', 'descent-override': 'descentOverride', 'line-gap-override': 'lineGapOverride' };
// One @font-face rule of the stylesheet -> the same face on the page. The fonts of the old forms come from the
// computer (local()); the bundled free font is their fallback, scaled in the stylesheet to the same widths.
function registerFace(body) {
  const rule = {};
  for (const part of body.split(';')) { const i = part.indexOf(':'); if (i > 0) rule[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  const family = text(rule['font-family']).replace(/^["']|["']$/g, '');
  const src = text(rule.src).replace(/url\(\s*["']?([^"')]+)["']?\s*\)/g, (_, path) => `url("${new URL(path, CSS_URL).href}")`);
  if (!family || !src) return;
  const options = { weight: rule['font-weight'] || '400', style: 'normal', display: 'block' };
  for (const [name, key] of Object.entries(FACE_OPTIONS)) if (rule[name]) options[key] = rule[name];
  try {
    const face = new FontFace(family, src, options);
    document.fonts.add(face);
    fontFaces.set(family, [...(fontFaces.get(family) || []), face]);
  } catch (_) { /* a face that this browser cannot take is skipped: the stack falls back */ }
}
// Loads the form's font before rows are measured. When the computer does not have it, the scaled free fallback is
// loaded instead. A font that cannot load never blocks the preview: the stack ends in Tahoma.
async function loadFont(family) {
  const load = (name) => Promise.all((fontFaces.get(name) || []).map((face) => face.load().catch(() => null)));
  await load(family);
  if (!(fontFaces.get(family) || []).some((face) => face.status === 'loaded')) await load(`${family} Fallback`);
}

// An off-screen shadow root with the same stylesheet: rows are measured here, so a hidden tab can still be laid out.
function openMeasure(sheet) {
  const holder = document.createElement('div');
  holder.setAttribute('aria-hidden', 'true');
  holder.style.cssText = `position:fixed;left:-10000px;top:0;width:${PAPER_WIDTH}px;visibility:hidden;pointer-events:none`;
  const root = holder.attachShadow({ mode: 'open' });
  root.adoptedStyleSheets = [sheet];
  const base = document.createElement('div');
  base.className = 'qp-old';
  root.append(base);
  document.body.append(holder);
  return { base, close: () => holder.remove() };
}

// ---------------------------------------------------------------- issuer
function issuerOf(company) {
  const code = text(company?.code).trim().toUpperCase();
  if (!TEMPLATES[code]) throw new Error(`ยังไม่มีแบบฟอร์มสำหรับบริษัทรหัส "${code || '-'}"`);
  const box = (p, d) => (p && ['x', 'y', 'w', 'h'].every((k) => known(p[k])) ? { x: +p.x, y: +p.y, w: +p.w, h: +p.h } : d);
  return {
    id: code, key: TEMPLATES[code],
    name: text(company.name), en: text(company.name_en), address: text(company.address), tax: text(company.tax_id),
    phone: text(company.phone), email: text(company.email), color: text(company.color),
    approver: text(company.approver), approverRole: text(company.approver_role), vatMode: text(company.vat_mode),
    stamp: imageUrl(company.stamp_url), signature: imageUrl(company.signature_url),
    positions: { stamp: box(company.stamp_position, DEFAULT_POSITIONS[code].stamp), signature: box(company.signature_position, DEFAULT_POSITIONS[code].signature) },
    po: company.po_settings && typeof company.po_settings === 'object' ? company.po_settings : {},
  };
}

// ================================================================ QUOTATION
// The old detail object, rebuilt from the ERP row. form_data holds the document-time values and wins.
function quoteData(doc) {
  const f = doc.form_data && typeof doc.form_data === 'object' ? doc.form_data : {};
  const pick = (...values) => text(values.find((v) => v !== null && v !== undefined && String(v).trim() !== ''));
  const day = isoDay(f.date) || isoDay(doc.doc_date);
  return {
    customer: pick(f.customer, doc.customer?.name), address: pick(f.address, doc.customer?.address), phone: pick(f.phone),
    project: pick(f.project, doc.title).trim(), payment: pick(f.payment, doc.terms),
    validity: pick(f.validity), delivery: pick(f.delivery),
    date: day, dateLabel: pick(doc.date_label, typeof f.date === 'string' && !day ? f.date : ''),
  };
}
const quoteItem = (line) => {
  const d = line.item_data && typeof line.item_data === 'object' ? line.item_data : {};
  const hasAmount = line.amount !== undefined;
  return {
    name: text(line.description ?? d.name), qty: line.qty, unit: text(line.unit ?? d.unit), price: line.unit_price,
    // A stored amount is printed as stored (null = unknown = blank). Only a line that has no amount key yet is calculated.
    amount: hasAmount ? line.amount : lineAmount(line.qty, line.unit_price),
    no: text(d.no).trim(), isTitle: !!d.isTitle,
  };
};
// Totals: stored figures when the document carries them, otherwise (an unsaved form) the save RPC's formula.
function quoteTotals(doc, items, issuer) {
  if (['subtotal', 'vat_amount', 'total'].some((k) => doc[k] !== undefined)) return { net: doc.subtotal, vat: doc.vat_amount, total: doc.total };
  const rate = known(doc.vat_rate) ? Number(doc.vat_rate) : 7;
  const raw = items.reduce((s, i) => s + (i.isTitle ? 0 : satang(i.amount)), 0) - satang(doc.discount);
  if ((doc.vat_mode || issuer.vatMode || 'exclusive') === 'inclusive') {
    const vat = Math.round(Number(((raw * rate) / (100 + rate)).toPrecision(14)));
    return { net: (raw - vat) / 100, vat: vat / 100, total: raw / 100 };
  }
  const vat = Math.round(Number(((raw * rate) / 100).toPrecision(14)));
  return { net: raw / 100, vat: vat / 100, total: (raw + vat) / 100 };
}
function quoteFormDate(issuer, d) {
  if (!d.date) return d.dateLabel || '-';
  if (issuer.id === 'BDS') return dateOf(d.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }).replaceAll(' ', '-');
  return thaiDate(d.date);
}
const previewItemName = (value) => text(value).replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim().replace(/[ \t]+/g, ' ')).filter(Boolean).join('\n');

function quoteRows(items, startIndex = 0) {
  return items.map((item, index) => {
    const name = item._displayName ?? (item.isHeader ? text(item.name) : previewItemName(item.name));
    // Zero values stay blank on the document, as in the old app: no "0" quantity, no "0.00" price or amount.
    const numbered = !item.isProject && !item.isHeader && !item._continued && !item.isTitle && !item.isDiscount;
    const qty = Number(item.qty) || 0, price = numbered && known(item.price) ? Number(item.price) : 0, amount = numbered && known(item.amount) ? Number(item.amount) : 0;
    const cells = [
      numbered ? (item._number ?? startIndex + index + 1) : '',
      name,
      numbered && qty !== 0 ? { qty: item.qty, unit: item.unit } : '',
      numbered && price !== 0 ? fmt(price) : '',
      item.isDiscount && !item._continued ? item._amountText : numbered && amount !== 0 ? fmt(amount) : '',
    ];
    const cls = `qtn-item${item.isProject ? ' qtn-project' : ''}${item._continued ? ' qtn-continuation' : ''}${item.isHeader ? ' qtn-header-detail' : ''}${item.isTitle && !item._continued ? ' qtn-title' : ''}${item.isDiscount ? ' qtn-discount' : ''}`;
    return `<div class="${cls}">${cells.map((cell, n) => `<span class="qtn-cell qtn-cell-${n}">${cell && typeof cell === 'object'
      ? `<span class="qtn-qty">${esc(known(cell.qty) ? Number(cell.qty) : cell.qty)}</span><span class="qtn-unit${text(cell.unit).length > 7 ? ' is-long' : ''}">${esc(cell.unit)}</span>` : esc(cell)}</span>`).join('')}</div>`;
  }).join('');
}

function cleanLayer(id) {
  if (id === 'sei') return '<svg class="pdf-clean-layer" viewBox="0 0 1308 1693" aria-hidden="true"><rect x="177" y="340" width="575" height="146" fill="#fff"/></svg>';
  if (id === 'bds') return `<svg class="pdf-clean-layer" viewBox="0 0 1190 1540" aria-hidden="true">
  <g fill="#fff"><rect x="140" y="454" width="965" height="510"/><rect x="195" y="965" width="603" height="123"/><rect x="955" y="965" width="150" height="123"/></g>
  <g fill="none" stroke="#111" stroke-width="2"><path d="M139.5 453.5H1105.5V1089H139.5Z M193.5 453.5V1089 M683.5 453.5V964.5 M798 453.5V1089 M954 453.5V1089 M139.5 964.5H1105.5 M798 1005.5H1105.5 M798 1048.5H1105.5"/></g>
 </svg>`;
  if (id === 'sh') return `<svg class="pdf-clean-layer" viewBox="0 0 1158 1637" aria-hidden="true">
  <g fill="#fff"><rect x="840" y="65" width="145" height="38"/><rect x="840" y="141" width="202" height="39"/><rect x="788" y="205" width="321" height="75"/><rect x="40" y="313" width="1069" height="103"/><rect x="40" y="465" width="1069" height="810"/><rect x="40" y="1277" width="746" height="112"/><rect x="788" y="1315" width="162" height="36"/><rect x="952" y="1277" width="157" height="112"/><rect x="74" y="1436" width="568" height="86"/><rect x="496" y="1513" width="166" height="47"/></g>
  <g fill="none" stroke="#111" stroke-width="2"><path d="M787.5 204.5H1109.5V279.5H787.5Z M39.5 312.5H1109.5V415.5H39.5Z M39.5 464.5H1109.5V1275.5H39.5Z M89.5 464.5V1275.5 M657 464.5V1275.5 M787 464.5V1389.5 M950.5 464.5V1389.5 M1109.5 464.5V1389.5 M39.5 1275.5H1109.5 M39.5 1389.5H1109.5 M787 1313.5H1109.5 M787 1351.5H1109.5"/></g>
 </svg>`;
  return `<svg class="pdf-clean-layer" viewBox="0 0 1434 1856" aria-hidden="true">
  <g fill="#fff"><rect x="1144" y="274" width="155" height="40"/><rect x="1129" y="317" width="197" height="40"/><rect x="211" y="418" width="1120" height="120"/><rect x="96" y="665" width="1239" height="790"/><rect x="97" y="1457" width="891" height="123"/><rect x="986" y="1457" width="5" height="123"/><rect x="1030" y="1493" width="155" height="42"/><rect x="1187" y="1457" width="148" height="123"/><rect x="506" y="1661" width="824" height="100"/><rect x="918" y="1740" width="414" height="84"/></g>
  <g fill="none" stroke="#111" stroke-width="1.5"><path d="M95.5 663.5H1335.5V1455.5H95.5Z M154 663.5V1455.5 M875 663.5V1455.5 M1028.5 663.5V1580.5 M1185.5 663.5V1580.5 M1335.5 663.5V1580.5 M95.5 1455.5H1335.5 M95.5 1580.5H1335.5 M1028.5 1491.5H1335.5 M1028.5 1536.5H1335.5"/></g>
 </svg>`;
}
function continuationLayer(id) {
  if (id === 'bds') return '<svg class="pdf-continuation-layer" viewBox="0 0 1190 1540" aria-hidden="true"><rect x="138" y="452" width="970" height="1029" fill="#fff"/><g fill="none" stroke="#111" stroke-width="2"><path d="M139.5 453.5H1105.5V1478.5H139.5Z M193.5 453.5V1478.5 M683.5 453.5V1478.5 M798 453.5V1478.5 M954 453.5V1478.5"/></g></svg>';
  if (id === 'sh') return '<svg class="pdf-continuation-layer" viewBox="0 0 1158 1637" aria-hidden="true"><rect x="38" y="463" width="1074" height="1111" fill="#fff"/><g fill="none" stroke="#111" stroke-width="2"><path d="M39.5 464.5H1109.5V1571.5H39.5Z M89.5 464.5V1571.5 M657 464.5V1571.5 M787 464.5V1571.5 M950.5 464.5V1571.5"/></g></svg>';
  if (id === 'swe') return '<svg class="pdf-continuation-layer" viewBox="0 0 1434 1856" aria-hidden="true"><rect x="94" y="662" width="1244" height="1122" fill="#fff"/><g fill="none" stroke="#111" stroke-width="1.5"><path d="M95.5 663.5H1335.5V1781.5H95.5Z M154 663.5V1781.5 M875 663.5V1781.5 M1028.5 663.5V1781.5 M1185.5 663.5V1781.5"/></g></svg>';
  return '';
}
const positionStyle = (p) => `left:${p.x}%;top:${p.y}%;width:${p.w}%;height:${p.h}%`;
// Stamp and signature at the company's stored boxes. Nothing is drawn for an image the caller did not supply.
function signatureOverlay(c) {
  if (!c.stamp && !c.signature) return '';
  return `<div class="document-signature-overlay signature-${c.key}" style="inset:0;width:100%;height:100%">${
    c.stamp ? `<img class="document-stamp" style="${positionStyle(c.positions.stamp)}" src="${esc(c.stamp)}" alt="ตราประทับ">` : ''}${
    c.signature ? `<img class="document-signature" style="${positionStyle(c.positions.signature)}" src="${esc(c.signature)}" alt="ลายเซ็น">` : ''}</div>`;
}
const markHtml = (q) => (q.mark ? `<div class="qp-mark">${esc(q.mark)}</div>` : '');

// One sheet. `q` = { c, d, t, no, mark, vatRate, plan }.
// .pdf-sheet is the old form in its own proportions (SEI, BDS and SWE were drawn on US Letter) and every position in
// it is a percentage of that box. .pdf-page around it is the A4 page: the form stands in the middle of its height
// at full width and is never stretched (see "A4 pages" in quotation-print.css).
function quoteSheet(q, pageItems, startIndex, pageIndex, pageCount, compact = false, tight = false) {
  const { c, d, t, plan } = q, id = c.key, isLast = pageIndex === pageCount - 1;
  const headerStyle = (field) => (plan?.styles?.[field] ? ` style="${plan.styles[field]}"` : '');
  const headerText = (field) => (plan && Object.hasOwn(plan.fields, field) ? plan.fields[field] : d[field]);
  return `<div class="pdf-page"><div class="pdf-sheet pdf-${id} ${isLast ? 'is-last-page' : 'has-next-page'}${compact ? ' qtn-compact' : ''}${tight && isLast ? ' block-tight' : ''}">
  <img src="${esc(asset(`template-${id}.png`))}" alt="">
  ${cleanLayer(id)}
  ${isLast ? '' : continuationLayer(id)}
  ${markHtml(q)}
  <div class="pdf-fill fill-no">${esc(q.no)}</div>
  <div class="pdf-fill fill-date">${esc(quoteFormDate(c, d))}</div>
  ${c.id === 'SH' ? '<div class="pdf-fill fill-customer-title">ชื่อลูกค้า</div><div class="pdf-fill fill-address-title">ที่อยู่</div><div class="pdf-fill fill-validity-title">กำหนดยืนราคา</div><div class="pdf-fill fill-delivery-title">กำหนดส่งของ</div>' : ''}
  ${c.id === 'SWE' ? '<div class="pdf-fill fill-validity-title">กำหนดยืนราคา</div><div class="pdf-fill fill-delivery-title">กำหนดส่งของ</div>' : ''}
  <div class="pdf-fill fill-customer"${headerStyle('customer')}>${esc(headerText('customer'))}</div>
  <div class="pdf-fill fill-address"${headerStyle('address')}>${esc(headerText('address'))}</div>
  <div class="pdf-fill fill-project"></div>
  ${c.id === 'BDS' ? '<div class="pdf-fill fill-cover"></div>' : ''}
  ${d.phone ? `<div class="pdf-fill fill-phone">โทร. ${esc(d.phone)}</div>` : ''}
  <div class="pdf-fill fill-payment">${esc(d.payment || '-')}</div>
  <div class="pdf-fill fill-delivery">${esc(d.delivery || '-')} วัน</div>
  <div class="pdf-fill fill-validity">${esc(d.validity || '-')} วัน</div>
  <div class="pdf-fill fill-items"><div class="pdf-grid-clear">${'<i></i>'.repeat(5)}</div><div class="qtn-item-list">${quoteRows(pageItems, startIndex)}</div></div>
  <div class="pdf-block">${c.id === 'SEI' ? `<div class="pdf-block-copy"><img src="${esc(asset(`template-${id}.png`))}" alt=""></div><div class="pdf-sign-row"><div class="fill-proposer">ผู้เสนอราคา : Proposed by</div></div>` : ''}
  <div class="pdf-fill fill-words">${esc(thaiBahtText(t.total))}</div>
  ${c.id === 'SEI' ? '<div class="pdf-fill fill-net-label"><span>รวมเงิน</span><span>Sub Total</span></div><div class="pdf-fill fill-total-label"><span>รวมเงินสุทธิ</span><span>Net Total</span></div>' : ''}
  <div class="pdf-fill fill-net">${money(t.net)}</div>
  <div class="pdf-fill fill-vat-label">ภาษีมูลค่าเพิ่ม ${esc(q.vatRate)}%</div>
  <div class="pdf-fill fill-vat">${money(t.vat)}</div>
  <div class="pdf-fill fill-total">${money(t.total)}</div>
  <div class="pdf-fill fill-stamp"></div>
  <div class="pdf-fill fill-signature"></div>
  <div class="pdf-fill fill-approver">(${esc(c.approver)})<br><span>${esc(c.approverRole)}</span></div>
  ${isLast ? signatureOverlay(c) : ''}</div>
  ${pageCount > 1 ? `<div class="pdf-page-badge">หน้า ${pageIndex + 1} / ${pageCount}</div>` : ''}
 </div></div>`;
}

// A customer name or address that does not fit its box: shrink, then squeeze one line, then move it into the item list.
function planHeaderOverflow(q, measure) {
  const host = document.createElement('div');
  host.className = 'quotation-measure';
  host.innerHTML = quoteSheet({ ...q, plan: null }, [], 0, 0, 1);
  measure.base.append(host);
  const fields = {}, items = [], styles = {};
  try {
    for (const [field, label] of [['customer', 'ชื่อลูกค้า'], ['address', 'ที่อยู่']]) {
      const el = host.querySelector('.fill-' + field), value = text(q.d[field]).replace(/\r\n?/g, '\n');
      if (!value || !el || getComputedStyle(el).display === 'none') continue;
      const fits = () => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
      if (fits()) continue;
      const base = parseFloat(getComputedStyle(el).fontSize) || 12, min = Math.max(8, base * 0.6);
      let size = base, done = false;
      while (size > min) {
        size = Math.max(min, size - 0.5);
        el.style.fontSize = size + 'px';
        if (fits()) { styles[field] = `font-size:${size}px`; done = true; break; }
      }
      if (!done) {
        el.style.whiteSpace = 'nowrap';
        el.style.lineHeight = '1';
        if (el.scrollHeight <= el.clientHeight + 1) {
          const scale = el.clientWidth / el.scrollWidth;
          if (scale >= 0.62) { styles[field] = `font-size:${size}px;white-space:nowrap;line-height:1;transform:scaleX(${scale.toFixed(3)});transform-origin:left center`; done = true; }
        }
        el.style.whiteSpace = '';
        el.style.lineHeight = '';
      }
      el.style.fontSize = '';
      if (!done) {
        fields[field] = 'ดูในรายการ';
        items.push({ isHeader: true, name: label + ' :\n' + value });
      }
    }
  } finally { host.remove(); }
  return { fields, items, styles };
}

// Same pagination as the old app: measure the real rows, keep the totals block on the last page only, let a long
// description continue on the next page, and prefer the layout candidate that needs the fewest pages.
function paginateQuote(q, items, measure) {
  const host = document.createElement('div');
  host.className = 'quotation-measure';
  host.innerHTML = quoteSheet(q, [], 0, 0, 1) + quoteSheet(q, [], 0, 0, 1, false, true) + quoteSheet(q, [], 0, 0, 2);
  measure.base.append(host);
  try {
    const [lastArea, tightArea] = host.querySelectorAll('.is-last-page .fill-items');
    const fullArea = host.querySelector('.has-next-page .fill-items');
    const list = lastArea.querySelector('.qtn-item-list');
    const finalBudget = lastArea.clientHeight - 2, fullBudget = fullArea.clientHeight - 2, tightBudget = tightArea.clientHeight - 2;
    if (finalBudget <= 0 || fullBudget <= 0) throw new Error('วัดพื้นที่เอกสารไม่สำเร็จ กรุณาเปิดพรีวิวอีกครั้ง');
    const setCompact = (on) => host.querySelectorAll('.pdf-sheet').forEach((sheet) => sheet.classList.toggle('qtn-compact', on));
    const measureRow = (item) => { list.innerHTML = quoteRows([item]); return list.firstElementChild.getBoundingClientRect().height; };
    const makeQueue = () => items.map((item) => ({ ...item, _displayName: item.isHeader ? text(item.name) : previewItemName(item.name) }));
    const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('th', { granularity: 'grapheme' }) : null;
    const split = (s) => (segmenter ? Array.from(segmenter.segment(s), (part) => part.segment) : Array.from(s));
    const plan = (lastBudget, compact, tight) => {
      setCompact(compact);
      const queue = makeQueue(), pages = [];
      while (queue.length) {
        const remaining = queue.map(measureRow).reduce((sum, height) => sum + height, 0);
        const isLast = remaining <= lastBudget, budget = isLast ? lastBudget : fullBudget;
        const page = { items: [], startIndex: 0, used: 0, compact, tight };
        while (queue.length) {
          const item = queue[0], height = measureRow(item);
          let room = budget - page.used;
          // Keep real item content with the totals; never create a totals-only page.
          if (!isLast && queue.length === 1) {
            if (height <= lastBudget && page.items.length) break;
            if (height <= room) room = Math.max(18, height - lastBudget + 18);
          }
          if (height <= room) { page.items.push(queue.shift()); page.used += height; continue; }
          const graphemes = split(item._displayName);
          let low = 0, high = graphemes.length - 1;
          while (low < high) {
            const mid = Math.ceil((low + high) / 2);
            if (measureRow({ ...item, _displayName: graphemes.slice(0, mid).join('') }) <= room) low = mid; else high = mid - 1;
          }
          if (low > 0 && measureRow({ ...item, _displayName: graphemes.slice(0, low).join('') }) <= room) {
            const first = { ...item, _displayName: graphemes.slice(0, low).join('') };
            page.items.push(first);
            page.used += measureRow(first);
            queue[0] = { ...item, _continued: true, _displayName: graphemes.slice(low).join('') };
          }
          break;
        }
        if (!page.items.length) throw new Error('พื้นที่รายการไม่เพียงพอสำหรับแสดงข้อความ');
        pages.push(page);
      }
      return pages;
    };
    const candidates = [[finalBudget, false, false], [finalBudget, true, false]];
    if (tightBudget > finalBudget + 10) candidates.push([tightBudget, false, true], [tightBudget, true, true]);
    let best = null;
    for (const [budget, compact, tight] of candidates) {
      const pages = plan(budget, compact, tight);
      if (!best || pages.length < best.length) best = pages;
      if (best.length === 1) break;
    }
    return best.length ? best : [{ items: [], startIndex: 0, used: 0 }];
  } finally { host.remove(); }
}

const FIT_FIELDS = ['.fill-no', '.fill-date', '.fill-project', '.fill-payment', '.fill-delivery', '.fill-validity', '.fill-net', '.fill-vat-label', '.fill-vat', '.fill-total',
  '.fill-approver', '.fill-customer-title', '.fill-address-title', '.fill-validity-title', '.fill-delivery-title'].join(',');
function fitFieldText(el) {
  if (getComputedStyle(el).display === 'none' || !el.clientWidth || !el.clientHeight) return;
  const style = getComputedStyle(el);
  let size = parseFloat(style.fontSize) || 12;
  const configuredMin = parseFloat(style.getPropertyValue('--fit-min')), min = Number.isFinite(configuredMin) ? configuredMin : Math.max(8, size * 0.55);
  const fitHeight = el.classList.contains('fill-project') || (el.classList.contains('fill-approver') && !el.closest('.pdf-sei'));
  while (size > min && (el.scrollWidth > el.clientWidth + 1 || (fitHeight && el.scrollHeight > el.clientHeight + 1))) {
    size = Math.max(min, size - 0.5);
    el.style.fontSize = `${size}px`;
  }
  if (!fitHeight && el.scrollWidth > el.clientWidth + 1) {
    el.style.transform = `scaleX(${Math.max(0.72, el.clientWidth / el.scrollWidth)})`;
    el.style.transformOrigin = getComputedStyle(el).textAlign === 'right' ? 'right center' : 'left center';
  }
}

function buildQuotation(payload, measure) {
  const doc = payload.document || {}, c = issuerOf(payload.company), d = quoteData(doc);
  const lines = (payload.items || []).map(quoteItem).filter((i) => i.name || i.isTitle || known(i.amount));
  const no = text(doc.doc_no).trim();
  const q = {
    c, d, no, t: quoteTotals(doc, lines, c), vatRate: rateText(doc.vat_rate),
    mark: payload.provisional ? 'ตัวอย่าง · เลขที่เอกสารยังไม่ยืนยัน จะออกเมื่อบันทึก' : no ? '' : 'ตัวอย่าง · ยังไม่มีเลขที่เอกสาร',
    plan: null,
  };
  q.plan = planHeaderOverflow(q, measure);
  let seq = 0;
  const numbered = lines.map((item) => {
    if (item.isTitle) { seq = 0; return { ...item }; }
    if (item.no) { const lead = parseInt(item.no, 10); if (Number.isFinite(lead)) seq = lead; return { ...item, _number: item.no }; }
    return { ...item, _number: ++seq };
  });
  // The old quotation forms have no discount box: a discount is shown as its own line under the items.
  const discount = known(doc.discount) && Number(doc.discount) !== 0 ? [{ isDiscount: true, name: 'ส่วนลด', _amountText: '-' + fmt(Math.abs(Number(doc.discount))) }] : [];
  const all = [...q.plan.items, ...(d.project ? [{ isProject: true, name: d.project }] : []), ...numbered, ...discount];
  const pages = paginateQuote(q, all, measure);
  const html = pages.map((page, index) => quoteSheet(q, page.items, page.startIndex, index, pages.length, page.compact, page.tight)).join('');
  const job = d.project || text(lines.find((i) => !i.isTitle && i.name.trim())?.name).split(/\r?\n/).map((s) => s.trim()).find(Boolean) || '';
  return { html, pageCount: pages.length, kind: 'quotation', color: c.color, fileName: [safeName(no), safeName(job).slice(0, 60), c.id].filter(Boolean).join(' ') || 'ใบเสนอราคา' };
}

// ================================================================ PURCHASE ORDER
function poData(doc, issuer) {
  const f = doc.form_data && typeof doc.form_data === 'object' ? doc.form_data : {};
  const pick = (...values) => text(values.find((v) => v !== null && v !== undefined && String(v).trim() !== ''));
  const s = doc.supplier && typeof doc.supplier === 'object' ? doc.supplier : {};
  return {
    no: text(doc.doc_no).trim(),
    vendorName: pick(f.vendorName, s.name), vendorAddress: pick(f.vendorAddress, s.address), vendorTax: pick(f.vendorTax, s.tax_id),
    vendorContact: pick(f.vendorContact, s.contact_name), vendorPhone: pick(f.vendorPhone, s.phone),
    date: isoDay(doc.doc_date) || isoDay(f.date), deliveryDate: isoDay(doc.expected_date) || isoDay(f.deliveryDate),
    place: pick(f.place), payment: pick(f.payment), ref: pick(f.ref), refDate: isoDay(f.refDate), note: pick(doc.note, f.note),
    orderedBy: pick(f.orderedBy), approver: pick(f.approver, issuer.approver),
    vatMode: pick(doc.vat_mode, f.vatMode) || 'exclusive',
    currency: currencyOf(doc),
  };
}
const poItem = (line) => {
  const d = line.item_data && typeof line.item_data === 'object' ? line.item_data : {};
  return { name: text(line.description ?? d.name), qty: line.qty, unit: text(line.unit ?? d.unit), price: line.unit_price,
    amount: line.amount !== undefined ? line.amount : lineAmount(line.qty, line.unit_price) };
};
// Stored figures when present; otherwise the old order: discount off the goods, VAT on the remainder, shipping after VAT.
function poTotals(doc, items, o) {
  const keys = ['goods_amount', 'after_discount', 'subtotal', 'vat_amount', 'total'];
  if (keys.some((k) => doc[k] !== undefined)) {
    return { subtotal: doc.goods_amount, discount: doc.discount, after: doc.after_discount, net: doc.subtotal, vat: doc.vat_amount, shipping: doc.shipping, total: doc.total };
  }
  const rate = known(doc.vat_rate) ? Number(doc.vat_rate) : 7;
  const sub = items.reduce((s, i) => s + satang(i.amount), 0), discount = Math.min(sub, satang(doc.discount)), after = sub - discount, shipping = satang(doc.shipping);
  let vat = 0, base = after;
  if (o.vatMode === 'exclusive') vat = Math.round(Number(((after * rate) / 100).toPrecision(14)));
  else if (o.vatMode === 'inclusive') { vat = Math.round(Number(((after * rate) / (100 + rate)).toPrecision(14))); base = after - vat; }
  return { subtotal: sub / 100, discount: discount / 100, after: after / 100, net: base / 100, vat: vat / 100, shipping: shipping / 100, total: (base + vat + shipping) / 100 };
}
const nonZero = (v) => known(v) && Number(v) !== 0;
function poFacts(c) {
  const f = PO_FORMS[c.id], s = c.po;
  return {
    layout: f.layout, ink: f.ink, logo: f.logo ? asset(f.logo) : '', signLabel: f.signLabel || 'ผู้มีอำนาจลงนาม',
    name: c.name, en: c.en, address: c.address, addressEn: text(s.addressEn || f.addressEn),
    tax: c.tax && c.tax !== '-' ? c.tax : text(s.tax || f.tax), phone: text(s.phone || f.phone || c.phone), fax: text(s.fax || f.fax), email: text(c.email || s.email || f.email),
  };
}
function poRows(items, start, money) {
  return items.map((i, k) => `<tr><td class="c">${start + k + 1}</td><td>${esc(i.name)}</td><td class="q"><span>${nonZero(i.qty) ? esc(Number(i.qty)) : ''}</span><span>${esc(i.unit)}</span></td><td class="r">${nonZero(i.price) ? money(i.price) : ''}</td><td class="r">${nonZero(i.amount) ? money(i.amount) : ''}</td></tr>`).join('');
}
function poStdHead(p, pageIndex, pageCount) {
  const { c, o, k } = p;
  const header = c.id === 'SWE'
    ? `<div class="po-std-head swe"><h2>${esc(k.name)}</h2><div class="en">${esc(k.en)}</div><div>${esc(k.address)}</div><div>${esc(k.addressEn)}</div><div>Tel. &nbsp;${esc(k.phone)} &nbsp;&nbsp;&nbsp; E-mail : ${esc(k.email)}</div><div>เลขประจำตัวผู้เสียภาษี ${esc(k.tax)}</div></div>`
    : `<div class="po-std-head"><div class="l"><h2>${esc(k.name)}</h2><div class="en">${esc(k.en)}</div><div class="two"><div>Tel: ${esc(k.phone)}<br>E-mail: ${esc(k.email)}<br>เลขประจำตัวผู้เสียภาษี ${esc(k.tax)}</div><div>${esc(k.address)}</div></div></div>${k.logo ? `<img class="po-std-logo" src="${esc(k.logo)}" alt="">` : ''}</div>`;
  return `${header}<div class="po-std-title">ใบสั่งซื้อ / Purchase order${pageCount > 1 ? ` <small>(หน้า ${pageIndex + 1}/${pageCount})</small>` : ''}</div>
    <div class="po-std-meta"><div class="vbox"><div><b>บริษัทผู้ขาย</b><span>${esc(o.vendorName)}</span></div><div><b>ที่อยู่</b><span>${esc(o.vendorAddress)}</span></div><div><b>เลขผู้เสียภาษี :</b><span>${esc(o.vendorTax)}</span></div><div><b>โทร.</b><span>${esc(o.vendorPhone || o.vendorContact)}</span></div></div>
    <div class="nbox"><div><b>ใบสั่งซื้อเลขที่ :</b><span class="no">${esc(o.no)}</span></div><div><b>วันที่</b><span>${esc(thaiDateShort(o.date))}</span></div><div><b>อ้างถึงใบเสนอราคาเลขที่</b><span>${esc(o.ref)}</span></div><div><b>ลงวันที่</b><span>${esc(thaiDateShort(o.refDate))}</span></div><div><b>เงื่อนไขชำระเงิน</b><span>${esc(o.payment)}</span></div></div></div>`;
}
const poStdTable = (p, items, start) => `<div class="po-items-area std"><div class="po-fill-cols"><i></i><i></i><i></i><i></i><i></i><i></i></div><table class="po-table std"><colgroup><col style="width:44px"><col style="width:392px"><col style="width:76px"><col style="width:90px"><col style="width:90px"></colgroup><thead><tr><th>ลำดับ</th><th>รายการ</th><th>จำนวน</th><th>ราคาต่อหน่วย${p.unitNote}</th><th>ราคารวม${p.unitNote}</th></tr></thead><tbody>${poRows(items, start, p.money)}</tbody></table></div>`;
function poStdFoot(p) {
  const { c, o, k, t, rate, money } = p, rows = [];
  rows.push(['รวมเงิน', money(t.subtotal)]);
  if (nonZero(t.discount)) { rows.push(['ส่วนลด', money(t.discount)]); rows.push(['คงเหลือ', money(t.after)]); }
  if (o.vatMode === 'inclusive') rows.push([`ภาษีมูลค่าเพิ่ม ${rate}% (รวมในราคา)`, money(t.vat)]);
  else rows.push([c.id === 'SWE' ? `Vat ${rate}%` : `ภาษีมูลค่าเพิ่ม ${rate}%`, o.vatMode === 'none' ? '-' : money(t.vat)]);
  if (nonZero(t.shipping)) rows.push(['ค่าจัดส่ง', money(t.shipping)]);
  return `<div class="po-std-foot"><div class="rows">${rows.map(([a, b]) => `<div><span>${esc(a)}</span><span>${esc(b)}</span></div>`).join('')}</div><div class="grand"><div class="words">${esc(thaiAmountText(t.total, o.currency))}</div><div class="lab">จำนวนเงินทั้งสิ้น</div><div class="val">${esc(p.total)}</div></div></div>
    <div class="po-std-note"><b>หมายเหตุ :</b> ${esc(o.note)}${o.deliveryDate || o.place ? `<br><b>Delivery :</b> ${esc(thaiDate(o.deliveryDate))}${o.place ? ` ${o.deliveryDate ? '· ' : ''}${esc(o.place)}` : ''}` : ''}</div>
    <div class="po-std-sign"><div class="s"><div class="t">ผู้สั่งซื้อ</div><div class="n">${esc(o.orderedBy)}</div><div class="line">................................................</div></div><div class="stamp"><span>ประทับตรา</span>${c.stamp ? `<img src="${esc(c.stamp)}" alt="">` : ''}</div><div class="s"><div class="t">${esc(k.signLabel)}</div>${c.signature ? `<img class="sig" src="${esc(c.signature)}" alt="">` : ''}<div class="line">.....................................................</div><div class="n">(${esc(o.approver)})</div></div></div>`;
}
function poSeiHead(p, pageIndex, pageCount) {
  const { o, k } = p;
  return `<div class="po-sei-head">${k.logo ? `<img class="po-sei-logo" src="${esc(k.logo)}" alt="">` : '<div></div>'}<div class="co"><h2>${esc(k.name)}</h2><div>${esc(k.address)}</div><div>โทร.${esc(k.phone)} &nbsp;แฟกซ์. ${esc(k.fax)}</div><div>e-mail: ${esc(k.email)}</div></div><div class="side"><div class="tax">เลขประจำตัวผู้เสียภาษี<br>${esc(k.tax)}</div><div class="nobox"><b>เลขที่ใบสั่งซื้อ</b><span>${esc(o.no)}</span></div></div></div>
    <div class="po-sei-title">ใบสั่งซื้อ${pageCount > 1 ? ` <small>(หน้า ${pageIndex + 1}/${pageCount})</small>` : ''}</div>
    <div class="po-sei-meta"><div class="vbox"><div><b>ชื่อผู้ขาย :</b><span>${esc(o.vendorName)}</span></div><div><b>ที่อยู่ :</b><span>${esc(o.vendorAddress)}</span></div><div><b>เลขผู้เสียภาษี :</b><span>${esc(o.vendorTax)}</span></div><div class="tel"><b>โทร. TEL.</b><span>${esc(o.vendorPhone)}</span><b>Fax :</b><span></span></div></div>
    <div class="kv"><div>วันที่</div><div>${esc(thaiDate(o.date))}</div><div>วันที่ขอรับสินค้า</div><div>${esc(thaiDate(o.deliveryDate))}</div><div>เงื่อนไขการชำระเงิน</div><div>${esc(o.payment)}</div><div>ชื่อผู้ติดต่อ</div><div>${esc(o.vendorContact)}</div></div></div>`;
}
const poSeiTable = (p, items, start) => `<div class="po-items-area sei"><div class="po-fill-cols"><i></i><i></i><i></i><i></i><i></i><i></i></div><table class="po-table sei"><colgroup><col style="width:44px"><col style="width:378px"><col style="width:80px"><col style="width:90px"><col style="width:100px"></colgroup><thead><tr><th>ลำดับ<small>Item</small></th><th>รายการสินค้า<small>Description</small></th><th>จำนวน<small>Quantity</small></th><th>หน่วยละ<small>Unit${p.unitTag}</small></th><th>จำนวนเงิน<small>Amount${p.unitTag}</small></th></tr></thead><tbody>${poRows(items, start, p.money)}</tbody></table></div>`;
function poSeiFoot(p) {
  const { c, o, t, rate, money } = p;
  const r = (th, en, v) => `<div><span>${th}<small>${en}</small></span><span>${esc(v)}</span></div>`;
  return `<div class="po-sei-foot"><div class="l"><div class="pay"><b>เงื่อนไขการชำระเงิน</b> ${esc(o.payment)}<br><b>Job No :</b> ${esc(o.ref)}${o.place ? `<br><b>สถานที่ส่งของ :</b> ${esc(o.place)}` : ''}</div><div class="words"><small>จำนวนเงิน (ตัวอักษร) : Amount</small><div>${esc(thaiAmountText(t.total, o.currency))}</div></div></div>
    <div class="r">${r('จำนวนเงิน', 'Sub Total', money(t.subtotal))}${r('ส่วนลด', 'Discount', nonZero(t.discount) ? money(t.discount) : '')}${r('รวมเงินทั้งสิ้น', 'Total', money(t.after))}${r(`ภาษีมูลค่าเพิ่ม ${esc(rate)} %`, 'Value Added Tax', o.vatMode === 'none' ? '' : money(t.vat))}${r('ค่าจัดส่ง', 'Shipping cost', nonZero(t.shipping) ? money(t.shipping) : '')}${r('จำนวนเงินสุทธิ', 'Net Total', p.total)}</div></div>
    <div class="po-sei-sign"><div><b>ผู้สั่งซื้อ</b><i>${esc(o.orderedBy)}</i></div><div><b>ฝ่ายบัญชี</b><i>( &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; )<br>วันที่/Date……………………</i></div><div><b>ผู้มีอำนาจลงนาม : Authorized</b>${c.stamp ? `<img class="stamp" src="${esc(c.stamp)}" alt="">` : ''}${c.signature ? `<img class="sig" src="${esc(c.signature)}" alt="">` : ''}<i>(${esc(o.approver)})</i></div></div>
    ${o.note ? `<div class="po-sei-note">หมายเหตุ: ${esc(o.note)}</div>` : ''}`;
}
// One purchase-order sheet. `p` = { c, o, k, t, rate, mark, money, total, unitNote, unitTag }.
function poSheet(p, items, start, pageIndex, pageCount) {
  const last = pageIndex === pageCount - 1, sei = p.k.layout === 'sei';
  const head = sei ? poSeiHead(p, pageIndex, pageCount) : poStdHead(p, pageIndex, pageCount);
  const table = sei ? poSeiTable(p, items, start) : poStdTable(p, items, start);
  const foot = last ? (sei ? poSeiFoot(p) : poStdFoot(p)) : '<div class="po-cont">มีต่อหน้าถัดไป →</div>';
  return `<div class="pdf-sheet po-sheet lay-${p.k.layout} co-${p.c.key} ${last ? 'is-last' : 'is-cont'}" style="--po-ink:${esc(p.k.ink)}">${markHtml(p)}${head}${table}${foot}<div class="po-page">${esc(p.o.no)} · หน้า ${pageIndex + 1} / ${pageCount}</div></div>`;
}
function paginatePo(p, items, measure) {
  const host = document.createElement('div');
  host.className = 'po-measure';
  host.innerHTML = poSheet(p, [], 0, 0, 1) + poSheet(p, [], 0, 0, 2);
  measure.base.append(host);
  try {
    const [lastArea, contArea] = [...host.querySelectorAll('.po-items-area')], lastBody = host.querySelector('.po-table tbody');
    const budgetOf = (area) => area.clientHeight - area.querySelector('thead').getBoundingClientRect().height - 2;
    const lastBudget = budgetOf(lastArea), contBudget = budgetOf(contArea);
    if (contBudget <= 0) throw new Error('วัดพื้นที่เอกสารไม่สำเร็จ กรุณาเปิดพรีวิวอีกครั้ง');
    const heights = items.map((it, k) => { lastBody.innerHTML = poRows([it], k, p.money); return lastBody.firstElementChild.getBoundingClientRect().height; });
    const pages = [];
    let i = 0;
    while (i < items.length) {
      const remaining = heights.slice(i).reduce((a, b) => a + b, 0), isLast = remaining <= lastBudget, budget = isLast ? lastBudget : contBudget;
      const page = { start: i, items: [] };
      let used = 0;
      while (i < items.length) {
        if (!isLast && items.length - i === 1 && heights[i] <= lastBudget && page.items.length) break;   // keep the last line with the totals
        if (used + heights[i] > budget && page.items.length) break;
        page.items.push(items[i]);
        used += heights[i];
        i++;
      }
      pages.push(page);
    }
    return pages.length ? pages : [{ start: 0, items: [] }];
  } finally { host.remove(); }
}
function buildPurchaseOrder(payload, measure) {
  const doc = payload.document || {}, c = issuerOf(payload.company), o = poData(doc, c);
  const lines = (payload.items || []).map(poItem).filter((i) => i.name || known(i.amount));
  // A foreign currency is named in the two price column headings and before the grand total; baht prints as before.
  const code = esc(o.currency), money = moneyIn(o.currency), t = poTotals(doc, lines, o);
  const p = {
    c, o, k: poFacts(c), t, rate: rateText(doc.vat_rate), money,
    total: code && known(t.total) ? `${o.currency} ${money(t.total)}` : money(t.total), unitNote: code ? `<br>(${code})` : '', unitTag: code ? ` (${code})` : '',
    mark: payload.provisional ? 'ตัวอย่าง · เลขที่เอกสารยังไม่ยืนยัน จะออกเมื่อบันทึก' : o.no ? '' : 'ตัวอย่าง · ยังไม่มีเลขที่เอกสาร',
  };
  const pages = paginatePo(p, lines, measure);
  return { html: pages.map((page, k) => poSheet(p, page.items, page.start, k, pages.length)).join(''), pageCount: pages.length, kind: 'po', color: '',
    fileName: [safeName(o.no), safeName(o.vendorName).slice(0, 40), c.id].filter(Boolean).join(' ') || 'ใบสั่งซื้อ' };
}

// ================================================================ preview host, print
const el = (tag, props, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) { if (k === 'class') node.className = v; else if (k.startsWith('on')) node.addEventListener(k.slice(2), v); else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : v); }
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};
const state = new WeakMap();   // host -> { revision, observer }

// The complete document that is printed: only the sheets and this module's stylesheet.
export function printDocumentHtml(sheetsHtml, kind, fileName) {
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${esc(fileName)}</title><link rel="stylesheet" href="${esc(CSS_URL)}"></head>` +
    `<body class="qp-old"><div id="${kind === 'po' ? 'po-paper' : 'paper'}" class="paper exact-paper multipage-paper${kind === 'po' ? ' po-paper' : ''}">${sheetsHtml}</div></body></html>`;
}
// Print / save as PDF: the finished sheets go into a hidden iframe with the same stylesheet and through the
// browser's print dialog. @page has no margin, so the browser prints no header or footer of its own.
function printSheets(sheetsHtml, kind, fileName) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    let finished = false;
    const cleanup = () => { if (finished) return; finished = true; setTimeout(() => frame.remove(), 500); };
    frame.addEventListener('load', async () => {
      const win = frame.contentWindow, doc = frame.contentDocument;
      if (!doc || !doc.getElementById(kind === 'po' ? 'po-paper' : 'paper')) return;   // the first about:blank load
      const title = document.title;
      try {
        await doc.fonts.ready;
        await Promise.all([...doc.images].map((img) => (img.complete ? null : new Promise((done) => { img.onload = img.onerror = done; }))));
        win.addEventListener('afterprint', cleanup, { once: true });
        document.title = fileName;       // browsers name the saved PDF after the page title
        win.focus();
        win.print();
        resolve();
      } catch (e) { cleanup(); reject(e); } finally {
        setTimeout(() => { document.title = title; }, 1500);
        setTimeout(cleanup, 60000);
      }
    }, { once: false });
    frame.srcdoc = printDocumentHtml(sheetsHtml, kind, fileName);
    document.body.append(frame);
  });
}

async function render(host, payload, build) {
  if (!(host instanceof Element)) throw new Error('ไม่พบพื้นที่แสดงตัวอย่างเอกสาร');
  const previous = state.get(host);
  previous?.observer?.disconnect();
  const mine = { revision: (previous?.revision || 0) + 1, observer: null };
  state.set(host, mine);
  const current = () => state.get(host) === mine;

  const holder = el('div', { class: 'qp-holder' });
  const root = holder.attachShadow({ mode: 'open' });
  const info = el('span', { class: 'qp-info' }, 'กำลังจัดหน้าเอกสาร…');
  const printButton = el('button', { type: 'button', class: 'qp-btn qp-primary', disabled: true }, 'พิมพ์ / บันทึก PDF');
  const zoomOut = el('button', { type: 'button', class: 'qp-btn', 'aria-label': 'ย่อ' }, '−'), zoomIn = el('button', { type: 'button', class: 'qp-btn', 'aria-label': 'ขยาย' }, '+');
  const paper = el('div', { class: 'paper exact-paper multipage-paper', 'aria-busy': 'true' });
  const scroll = el('div', { class: 'qp-scroll' }, paper), ruler = el('div', { class: 'qp-ruler' });
  const notes = el('div');
  const base = el('div', { class: 'qp-root' }, el('div', { class: 'qp-bar' }, info, el('div', { class: 'qp-tools' }, zoomOut, zoomIn, printButton)), notes, el('div', { class: 'qp-old' }, ruler, scroll));
  root.append(base);
  host.replaceChildren(holder);

  const fail = (error) => {
    const message = error?.message || 'แสดงตัวอย่างไม่สำเร็จ กรุณาเปิดพรีวิวอีกครั้ง';
    info.textContent = 'แสดงตัวอย่างไม่สำเร็จ';
    paper.removeAttribute('aria-busy');
    paper.replaceChildren();
    notes.replaceChildren(el('div', { class: 'qp-error', role: 'alert' }, message));
  };

  let measure = null;
  try {
    const sheet = await styleSheet();
    root.adoptedStyleSheets = [sheet];
    const code = text(payload?.company?.code).trim().toUpperCase();
    if (build === buildQuotation) await Promise.all((QUOTE_FONTS[code] || []).map(loadFont));   // the PO forms use system fonts
    if (!current()) return null;
    measure = openMeasure(sheet);
    const result = build(payload, measure);

    // Fit the short fields on the finished sheets while they are still in the measuring root (always laid out).
    const stage = el('div', { class: 'quotation-measure' });
    stage.innerHTML = result.html;
    measure.base.append(stage);
    stage.querySelectorAll(FIT_FIELDS).forEach(fitFieldText);
    await Promise.all([...stage.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((done) => { img.onload = img.onerror = done; }))));
    if (!current()) return null;

    if (result.kind === 'po') { paper.id = 'po-paper'; paper.classList.add('po-paper'); } else { paper.id = 'paper'; if (result.color) paper.style.setProperty('--company', result.color); }
    paper.replaceChildren(...stage.children);
    paper.removeAttribute('aria-busy');

    let zoom = 1;
    const rescale = () => {
      const available = ruler.clientWidth;
      if (!available) return;                      // hidden tab: the observer runs again when it is shown
      const scale = Math.min(1, available / PAPER_WIDTH) * zoom;
      paper.style.setProperty('--preview-scale', String(scale));
      paper.style.width = `${Math.ceil(PAPER_WIDTH * scale)}px`;
    };
    const setZoom = (next) => { zoom = Math.min(2, Math.max(0.5, Math.round(next * 100) / 100)); rescale(); };
    zoomOut.addEventListener('click', () => setZoom(zoom - 0.1));
    zoomIn.addEventListener('click', () => setZoom(zoom + 0.1));
    // The zero-height ruler is observed instead of the paper: scaling changes the paper's height, never the ruler's size.
    if (typeof ResizeObserver === 'function') { mine.observer = new ResizeObserver(rescale); mine.observer.observe(ruler); }
    rescale();

    const print = async () => {
      printButton.disabled = true;
      try { await printSheets(paper.innerHTML, result.kind, result.fileName); }
      catch (e) { notes.replaceChildren(el('div', { class: 'qp-error', role: 'alert' }, 'เปิดหน้าต่างพิมพ์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง')); }
      finally { printButton.disabled = false; }
    };
    printButton.addEventListener('click', print);
    printButton.disabled = false;
    info.textContent = `${result.kind === 'po' ? 'ใบสั่งซื้อ' : 'ใบเสนอราคา'} · ${result.pageCount} หน้า`;
    if (payload.provisional) notes.replaceChildren(el('div', { class: 'qp-note' }, 'เลขที่เอกสารนี้เป็นเลขตัวอย่าง ระบบจะยืนยันเลขที่จริงเมื่อบันทึก'));
    return { pageCount: result.pageCount, fileName: result.fileName, kind: result.kind, print };
  } catch (error) {
    if (current()) fail(error);
    throw error;
  } finally { measure?.close(); }
}

// Quotation preview for one issuing company in `host`. Returns { pageCount, fileName, print }.
export function renderQuotationPreview(host, payload) { return render(host, payload || {}, buildQuotation); }
// Purchase-order preview, same conventions (document = erp_purchase_orders row, items = erp_po_items rows).
export function renderPurchaseOrderPreview(host, payload) { return render(host, payload || {}, buildPurchaseOrder); }

// LINE delivery is NOT available: it needs a server-side function that holds the LINE token, renders the PDF and
// records the delivery (see ERP-DEV.md). It is deliberately not a function, so the quotation workflow keeps
// its manual "ส่งแล้ว · ปิดงาน" action. Replace this with the real async function when the edge function exists.
export const sendQuotationToLine = null;
