import { pageControl } from '../pagination.js';
import { activeMenu, flashStatus } from '../status-menu.js';
import {documentYear,documentPages,documentSummary} from '../document-year.js';
import { documentListsChanged, selectLegacyQuotations, selectQuotationArchives } from '../document-lists.js';
import { heading, manageLink, loadFailed, savingNote } from './module-layout.js';
import { routeAllowed } from '../nav.js';
import { companyChip, companyColours, companySelect, colourCompanyRow } from '../company-colour.js';
// Masters and archive for the four-company quotation module: legacy sheet, file archive, customer/product library, company settings.
import { icon, sb, h, can, fmt, toast, dbError, confirmBox, lookup, company, user, loadingBox } from '../core.js';
import { renderQuotationPreview } from '../quotation-print.js';

const sheet = new URL('./quotation-library.css', import.meta.url).href;
if (![...document.querySelectorAll('link[rel=stylesheet]')].some((link) => link.href === sheet)) {
  document.head.append(h('link', { rel: 'stylesheet', href: sheet }));
}

const BUCKET = 'erp-quotation-files';
const CODES = ['SEI', 'BDS', 'SH', 'SWE'];
const MAX_FILE = 3000000;
const MAX_PNG = 2000000;
const AI_NOTE = 'ยังไม่เปิดใช้การแยกข้อมูลด้วย AI';
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs';
const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';
const DEFAULT_POSITIONS = {
  SEI: { stamp: { x: 52.5, y: 72.2, w: 37.5, h: 20 }, signature: { x: 56, y: 75.8, w: 40, h: 12.4 } },
  BDS: { stamp: { x: 37.3, y: 74.8, w: 38.9, h: 20 }, signature: { x: 43, y: 83, w: 40, h: 10.5 } },
  SH: { stamp: { x: 19, y: 84, w: 62, h: 10 }, signature: { x: 32, y: 82, w: 36, h: 14 } },
  SWE: { stamp: { x: 38, y: 84.8, w: 44, h: 10 }, signature: { x: 46, y: 87.2, w: 50, h: 12 } },
};

const write = () => can('write');
const manage = () => can('delete');
const text = (value) => String(value ?? '').trim();
const shown = (error) => {
  const message = error?.message || '';
  return /[฀-๿]/.test(message) ? message : dbError(error);
};
function fail(message) {
  throw new Error(message);
}
function button(label, action, className = 'btn small') {
  return h('button', {
    type: 'button',
    class: className,
    onclick: async (event) => {
      const el = event.currentTarget;
      if (el.disabled) return;
      el.disabled = true;
      try {
        await action();
      } catch (error) {
        toast(shown(error), 'err');
      } finally {
        if (el.isConnected) el.disabled = false;
      }
    },
  }, label);
}
function panel(title, extra, ...body) {
  return h('section', { class: 'card ql-card' }, h('div', { class: 'ql-head' }, h('div', null, h('h2', null, title), extra), ), ...body);
}
function field(label, control, wide = false) {
  return h('label', { class: 'field' + (wide ? ' wide' : '') }, label, control);
}
function input(attrs) {
  return h('input', attrs);
}
function table(headers, rows, empty) {
  if (!rows.length) return h('div', { class: 'ql-empty' }, empty);
  rows.forEach((row) => Array.from(row.cells).forEach((cell, i) => { cell.dataset.label = headers[i] || ''; }));
  return h('div', { class: 'ql-wrap' }, h('table', { class: 'dt ql-table' },
    h('thead', null, h('tr', null, headers.map((name) => h('th', { scope: 'col' }, name)))),
    h('tbody', null, rows)));
}
async function query(promise) {
  const { data, error } = await promise;
  if (error) fail(dbError(error));
  return data;
}
function storagePath(value) {
  const path = text(value);
  return /^(archives|companies)\/[A-Za-z0-9._/-]+$/.test(path) && !path.includes('..') ? path : '';
}
async function signed(path) {
  const key = storagePath(path);
  if (!key) return '';
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(key, 300);
  const url = data?.signedUrl || '';
  return !error && /^https:\/\//i.test(url) ? url : '';
}
function imageUrl(value) {
  const url = text(value);
  return /^(https:|blob:|data:image\/png[;,])/i.test(url) ? url : '';
}
async function sha256(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
function bytesOf(buffer, count) {
  return [...new Uint8Array(buffer).slice(0, count)];
}
function sameBytes(buffer, expected) {
  const head = bytesOf(buffer, expected.length);
  return expected.every((byte, index) => head[index] === byte);
}

let pdfjsPromise;
function loadPdfjs() {
  pdfjsPromise ||= import(PDFJS).then((mod) => {
    const pdfjs = mod.getDocument ? mod : mod.default;
    if (!pdfjs?.getDocument) fail('โหลดตัวอ่าน PDF ไม่สำเร็จ');
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    return pdfjs;
  }).catch((error) => {
    pdfjsPromise = null;
    fail(/[฀-๿]/.test(error?.message || '') ? error.message : 'โหลดตัวอ่าน PDF ไม่สำเร็จ ตรวจสอบการเชื่อมต่อแล้วลองใหม่');
  });
  return pdfjsPromise;
}
let xlsxPromise;
function loadXlsx() {
  xlsxPromise ||= import(XLSX_URL).then((mod) => {
    const lib = mod.read ? mod : mod.default;
    if (!lib?.read || !lib.utils) fail('โหลดตัวอ่าน Excel ไม่สำเร็จ');
    return lib;
  }).catch((error) => {
    xlsxPromise = null;
    fail(/[฀-๿]/.test(error?.message || '') ? error.message : 'โหลดตัวอ่าน Excel ไม่สำเร็จ ตรวจสอบการเชื่อมต่อแล้วลองใหม่');
  });
  return xlsxPromise;
}

function detectCompany(name) {
  const upper = String(name || '').toUpperCase();
  const matches = CODES.filter((code) => new RegExp('(^|[^A-Z])' + code + '(?=$|[^A-Z])').test(upper));
  if (matches.length === 1) return matches[0];
  if (!matches.length && /(^|[^A-Z])QTN(?=$|[^A-Z])/.test(upper)) return 'SEI';
  return '';
}
function guessNo(name, code) {
  const match = String(name || '').match(/(?:QTN|N)?\s*(\d{2})\s*[-_/]\s*(\d{2,3})(?!\d)/i);
  if (!match) return 'รอตรวจสอบ';
  const seq = match[2].padStart(3, '0');
  if (code === 'SEI') return `QTN${match[1]}-${seq}`;
  if (code === 'BDS') return `N ${match[1]}/${seq}`;
  return `${match[1]}/${seq}`;
}
const months = { 'มค': 1, 'กพ': 2, 'มีค': 3, 'เมย': 4, 'พค': 5, 'มิย': 6, 'กค': 7, 'สค': 8, 'กย': 9, 'ตค': 10, 'พย': 11, 'ธค': 12, 'มกราคม': 1, 'กุมภาพันธ์': 2, 'มีนาคม': 3, 'เมษายน': 4, 'พฤษภาคม': 5, 'มิถุนายน': 6, 'กรกฎาคม': 7, 'สิงหาคม': 8, 'กันยายน': 9, 'ตุลาคม': 10, 'พฤศจิกายน': 11, 'ธันวาคม': 12, jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function importedYear(value) {
  const year = Number(value);
  if (year >= 2400) return year - 543;
  if (year >= 1900) return year;
  if (year >= 60) return 2500 + year - 543;
  return 2000 + year;
}
function isoFromParts(day, month, year) {
  let dd = Number(day);
  let mm = Number(month);
  const yy = importedYear(year);
  if (mm > 12 && dd <= 12) [dd, mm] = [mm, dd];
  if (!(dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12 && yy >= 1990 && yy <= 2100)) return '';
  return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}
function parseImportedDate(value) {
  const source = String(value || '').normalize('NFC').replace(/\s*\.\s*/g, '.').replace(/\s+/g, ' ');
  let match;
  if ((match = source.match(/(\d{1,2})[\s-]*(ม\.?\s?ค|ก\.?\s?พ|มี\.?\s?ค|เม\.?\s?ย|พ\.?\s?ค|มิ\.?\s?ย|ก\.?\s?ค|ส\.?\s?ค|ก\.?\s?ย|ต\.?\s?ค|พ\.?\s?ย|ธ\.?\s?ค|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม)\.?[\s-]*(?:พ\.?ศ\.?\s*)?(\d{2,4})/))) {
    const month = months[match[2].replace(/[.\s]/g, '')];
    if (month) return isoFromParts(match[1], month, match[3]);
  }
  if ((match = source.match(/(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*\.?[-\s/,]*(\d{2,4})/))) {
    const month = months[match[2].toLowerCase()];
    if (month) return isoFromParts(match[1], month, match[3]);
  }
  if ((match = source.match(/([A-Za-z]{3})[A-Za-z]*\.?\s*(\d{1,2}),?\s+(\d{2,4})/))) {
    const month = months[match[1].toLowerCase()];
    if (month) return isoFromParts(match[2], month, match[3]);
  }
  if ((match = source.match(/(\d{4})-(\d{1,2})-(\d{1,2})/))) return isoFromParts(match[3], match[2], match[1]);
  if ((match = source.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/))) return isoFromParts(match[1], match[2], match[3]);
  return '';
}
function excelSerialToIso(value) {
  const serial = Number(value);
  if (!(serial > 20000 && serial < 80000)) return '';
  return new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000).toISOString().slice(0, 10);
}
function findImportedDate(lines) {
  const texts = lines.map((value) => String(value ?? ''));
  for (const line of texts.filter((line) => /วันที่|date/i.test(line))) {
    const iso = parseImportedDate(line.replace(/^.*?(วันที่|date)\s*[:/]?\s*/i, '')) || parseImportedDate(line);
    if (iso) return iso;
  }
  for (const line of texts) {
    if (!/\d{4}|[ก-๙]\.?\s*[ก-๙]/.test(line)) continue;
    const iso = parseImportedDate(line);
    if (iso) return iso;
  }
  return '';
}
function findAfter(rows, labels) {
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      const value = text(row[i]);
      if (!labels.some((label) => value.includes(label))) continue;
      for (let j = i + 1; j < row.length; j++) if (text(row[j])) return text(row[j]);
    }
  }
  return '';
}
function parseNumber(value) {
  const cleaned = String(value ?? '').replace(/,/g, '').replace(/[^0-9.-]/g, '');
  const number = Number(cleaned);
  return cleaned && Number.isFinite(number) ? number : 0;
}
function findLast(list, pred) {
  for (let i = list.length - 1; i >= 0; i--) if (pred(list[i])) return list[i];
  return undefined;
}
function inferItems(rows, code) {
  const headerIndex = rows.findIndex((row) => row.some((cell) => /(รายการสินค้า|รายการ|description)/i.test(String(cell))) && row.some((cell) => /(จำนวน|quantity)/i.test(String(cell))));
  if (headerIndex < 0) return [];
  const header = rows[headerIndex].map((cell) => text(cell));
  const column = (patterns) => header.findIndex((cell) => patterns.some((pattern) => pattern.test(cell)));
  const nameCol = column([/รายการสินค้า/i, /^รายการ$/i, /description/i]);
  const qtyCol = column([/จำนวน/i, /quantity/i]);
  let unitPriceCol = column([/ราคาต่อหน่วย/i, /หน่วยละ/i, /unit price/i]);
  const totalCol = column([/ราคารวม/i, /จำนวนเงิน/i, /amount/i]);
  if (unitPriceCol < 0 && totalCol > qtyCol + 1) unitPriceCol = totalCol - 1;
  const unitCol = unitPriceCol > qtyCol ? unitPriceCol - 1 : qtyCol + 1;
  const items = [];
  for (let index = headerIndex + 1; index < rows.length; index++) {
    const row = rows[index] || [];
    const joined = row.map((cell) => text(cell)).filter(Boolean).join(' ');
    if (/(รวมเงินสุทธิ|จำนวนเงินสุทธิ|รวมเป็นเงิน|ภาษีมูลค่า|รวมทั้งสิ้น|จำนวนเงินทั้งสิ้น|เงื่อนไข\s*\/|terms and)/i.test(joined)) break;
    let order = text(row[0]);
    const name = text(row[nameCol]);
    if (/^\d+(\.\d+)+$/.test(order)) {
      const prev = text(findLast(items, (item) => item.no)?.no);
      const cut = order.lastIndexOf('.');
      const head = order.slice(0, cut + 1);
      const tail = Number(order.slice(cut + 1));
      if (prev.startsWith(head) && /^\d+$/.test(prev.slice(head.length)) && tail * 10 === Number(prev.slice(head.length)) + 1) {
        order = head + (Number(prev.slice(head.length)) + 1);
      }
    }
    const prices = () => ({ SEI: 0, BDS: 0, SH: 0, SWE: 0 });
    if (/^\d+(\.\d+)*$/.test(order) && name) {
      const qtyRaw = text(row[qtyCol]);
      const hasPrice = unitPriceCol >= 0 && text(row[unitPriceCol]) !== '';
      const lastAmount = row.slice(qtyCol + 1, totalCol >= 0 ? totalCol + 3 : undefined).map(parseNumber).filter(Boolean).at(-1) || 0;
      const total = parseNumber(row[totalCol]) || lastAmount;
      const itemPrices = prices();
      if (qtyRaw === '' && !hasPrice && !total) {
        items.push({ no: order, name, qty: 0, unit: '', prices: itemPrices });
        continue;
      }
      const qty = qtyRaw === '' ? 1 : parseNumber(qtyRaw);
      itemPrices[code] = hasPrice ? parseNumber(row[unitPriceCol]) : (qty ? total / qty : 0);
      items.push({ no: order, name, qty, unit: text(row[unitCol]) || 'หน่วย', prices: itemPrices });
      continue;
    }
    if (!name || /^(item|description|รายการ|รายการสินค้า)$/i.test(name)) continue;
    const qtyRaw = text(row[qtyCol]);
    const price = unitPriceCol >= 0 ? parseNumber(row[unitPriceCol]) : 0;
    const total = totalCol >= 0 ? parseNumber(row[totalCol]) : 0;
    const qty = parseNumber(qtyRaw);
    if (qtyRaw !== '' && qty > 0 && (price || total)) {
      const itemPrices = prices();
      itemPrices[code] = price || total / qty;
      items.push({ name, qty, unit: text(row[unitCol]) || 'หน่วย', prices: itemPrices });
      continue;
    }
    if (items.length) items.at(-1).name += `\n${name}`;
    else items.push({ isTitle: true, name, qty: 0, unit: '', prices: prices() });
  }
  return items;
}
function excelImportedDate(rows) {
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      const value = String(row[i] ?? '');
      if (!/วันที่|date/i.test(value)) continue;
      const inline = parseImportedDate(value.replace(/^.*?(วันที่|date)\s*[:/]?\s*/i, ''));
      if (inline) return inline;
      for (let j = i + 1; j < row.length; j++) {
        if (!text(row[j])) continue;
        return excelSerialToIso(row[j]) || parseImportedDate(row[j]);
      }
    }
  }
  return findImportedDate(rows.flat());
}
function trimHeader(value) {
  return String(value || '').replace(/^[:\s]+/, '').replace(/\s*\.\s*(?=[ก-๙A-Za-z])/g, '. ').replace(/\s*(อ้างถึง|อ\s*้\s*างถึง|Your\s*ref|Our\s*ref|ที่\s*\/|วันที่|Date\b|เลขที่|Quo\.?\s*No|เงื่อนไข|Terms\s*of|กำหนดส่ง|กำหนดยืน|Due\s*date|Fixed\s*price).*$/i, '').trim();
}
function importedTerms(rows) {
  const head = rows.findIndex((row) => row.some((cell) => /(รายการสินค้า|รายการ|description)/i.test(String(cell))) && row.some((cell) => /(จำนวน|quantity)/i.test(String(cell))));
  const top = head < 0 ? rows : rows.slice(0, head);
  const foot = head < 0 ? [] : rows.slice(head + 1).map((row) => row.filter((cell) => text(cell))).filter((row) => row.length > 1);
  const after = (labels) => findAfter(top, labels) || findAfter(foot.filter((row) => labels.some((label) => text(row[0]).startsWith(label))), labels);
  const days = (labels) => String(after(labels)).match(/\d+/)?.[0] || '';
  const payment = text(after(['เงื่อนไขการชำระเงิน', 'กำหนดชำระเงิน', 'Terms of Payment']));
  return { delivery: days(['กำหนดส่งมอบ', 'Due date to deliver']), validity: days(['กำหนดยืนราคา', 'ยืนราคา', 'Fixed price']), payment: /^[.\-–\s]*$/.test(payment) ? '' : payment.slice(0, 300) };
}
function importedVatMode(sheetRows, sum) {
  if (!(sum > 0)) return '';
  const nums = sheetRows.flat().filter((row) => /(รวมเงิน|รวมเป็นเงิน|รวมทั้งสิ้น|จำนวนเงินทั้งสิ้น|ภาษีมูลค่า|net total|sub total|grand total|value added)/i.test(row.join(' '))).flatMap((row) => row.map(parseNumber).filter((n) => n > 0));
  const near = (a, b) => Math.abs(a - b) <= Math.max(0.6, b * 0.0002);
  if (nums.some((n) => near(n, sum * 1.07))) return 'exclusive';
  if (nums.some((n) => near(n, sum)) && nums.some((n) => near(n, sum * 7 / 107))) return 'inclusive';
  return '';
}
function findProject(rows) {
  const head = rows.findIndex((row) => row.some((cell) => /(รายการสินค้า|รายการ|description)/i.test(String(cell))) && row.some((cell) => /(จำนวน|quantity)/i.test(String(cell))));
  for (const row of (head < 0 ? rows : rows.slice(0, head))) {
    for (let i = 0; i < row.length; i++) {
      const value = text(row[i]);
      const inline = value.match(/^(?:ชื่อ)?โครงการ\s*(?:\/\s*project\s*(?:name)?)?\s*[:：]\s*(.+)$/i);
      if (inline) return inline[1].trim();
      if (/^(?:ชื่อ)?โครงการ\s*(?:\/\s*project\s*(?:name)?)?\s*[:：]?$/i.test(value)) {
        for (let j = i + 1; j < row.length; j++) if (text(row[j])) return text(row[j]);
      }
    }
  }
  return '';
}
function archiveDetail(source) {
  const code = CODES.includes(source.company) ? source.company : 'SEI';
  const items = source.items?.length ? source.items : [{ name: `ข้อมูลจากไฟล์ต้นฉบับ ${source.name} กรุณาตรวจสอบและแก้ไขรายละเอียด`, qty: 1, unit: 'รายการ', prices: { SEI: 0, BDS: 0, SH: 0, SWE: 0 } }];
  return {
    customer: source.customer || 'ลูกค้าจากเอกสารนำเข้า', address: source.address || '', project: source.project || '',
    date: source.isoDate || source.date || fmt.today(), dateFromDocument: source.dateFromDocument ?? Boolean(source.isoDate),
    validity: source.validity || '120', delivery: source.delivery || '90', payment: source.payment || '',
    ...(source.vatMode === 'exclusive' || source.vatMode === 'inclusive' ? { vatMode: source.vatMode } : {}),
    companies: [code], items,
  };
}
function sheetDetail(sheet, code) {
  const rows = sheet.rows;
  return { customer: trimHeader(findAfter(rows, ['ชื่อลูกค้า', 'เรียน'])), address: trimHeader(findAfter(rows, ['ที่อยู่'])), project: findProject(rows), isoDate: excelImportedDate(rows), items: inferItems(rows, code), ...importedTerms(rows) };
}
function combineSheets(sheets, names, fileName, code) {
  const selected = sheets.filter((sheet) => names.includes(sheet.name));
  if (!selected.length) fail('กรุณาเลือกอย่างน้อยหนึ่งชีต');
  const details = selected.map((sheet) => sheetDetail(sheet, code));
  const fields = {};
  for (const key of ['customer', 'address', 'project']) {
    const values = [...new Set(details.map((detail) => text(detail[key])).filter(Boolean))];
    if (values.length > 1) fail('ชีตที่เลือกมีลูกค้า ที่อยู่ หรือโครงการต่างกัน กรุณานำเข้าแยกครั้งโดยเลือกทีละชุดที่ตรงกัน');
    fields[key] = values[0] || '';
  }
  const items = details.flatMap((detail) => detail.items);
  if (!items.length) fail('ไม่พบรายการที่อ่านได้ในชีตที่เลือก กรุณาตรวจหัวตาราง ลำดับ รายการ และจำนวนก่อนนำเข้า');
  for (const key of ['validity', 'delivery', 'payment']) fields[key] = details.map((detail) => detail[key]).find(Boolean) || '';
  const sum = items.reduce((total, item) => total + (Number(item.qty) || 0) * (Number(item.prices?.[code]) || 0), 0);
  return archiveDetail({ name: fileName, company: code, ...fields, items, isoDate: details.map((detail) => detail.isoDate).find(Boolean) || '', vatMode: importedVatMode(selected.map((sheet) => sheet.rows), sum) });
}
function normalizeThai(value) {
  return String(value ?? '').normalize('NFC').replace(/([\u0E00-\u0E7F])\s+([\u0E31-\u0E3A\u0E47-\u0E4E])/g, '$1$2').replace(/([\u0E31-\u0E3A\u0E47-\u0E4E])\s+([\u0E31-\u0E3A\u0E47-\u0E4E])/g, '$1$2')
    .replaceAll('โครงข่ำย', 'โครงข่าย').replaceAll('น้ำท่ำ', 'น้ำท่า').replaceAll('ประสิทธิภำพ', 'ประสิทธิภาพ').replaceAll('หำดใหญ่', 'หาดใหญ่')
    .replaceAll('อุทกวิทยำ', 'อุทกวิทยา').replaceAll('สำมเสน', 'สามเสน').replaceAll('มหำนคร', 'มหานคร').replaceAll('กำยภำพ', 'กายภาพ')
    .replaceAll('ถ่ำยทอด', 'ถ่ายทอด').replaceAll('รูปตัดขวำง', 'รูปตัดขวาง').replaceAll('เสำ', 'เสา').replaceAll('เช่ำ', 'เช่า')
    .replaceAll('กว่ำ', 'กว่า').replaceAll('พยำกรณ์', 'พยากรณ์').replaceAll('โครงกำร', 'โครงการ').replaceAll('รำยกำร', 'รายการ')
    .replaceAll('รำยงาน', 'รายงาน').replaceAll('รำคำ', 'ราคา').replaceAll('รำยงำน', 'รายงาน').replaceAll('สถำนี', 'สถานี')
    .replaceAll('สำธำรณะ', 'สาธารณะ').replaceAll('จัดหำ', 'จัดหา').replaceAll('สนำม', 'สนาม').replaceAll('โทรมำตร', 'โทรมาตร')
    .replaceAll('ประทำน', 'ประทาน').replaceAll('ปริมำณ', 'ปริมาณ').replaceAll('สำย', 'สาย').replaceAll('ไฟฟ้ำ', 'ไฟฟ้า')
    .replaceAll('ขนำด', 'ขนาด').replaceAll('ค่ำ', 'ค่า').replaceAll('สารวจ', 'สำรวจ').replaceAll('กำร', 'การ').replaceAll('ทำง', 'ทาง').replaceAll('งำน', 'งาน');
}
function normalizeDetail(detail) {
  for (const key of ['customer', 'address', 'project', 'payment']) detail[key] = normalizeThai(detail[key]);
  detail.items = (detail.items || []).map((item) => {
    const prices = { SEI: 0, BDS: 0, SH: 0, SWE: 0, ...item.prices };
    const fallback = CODES.map((code) => Number(prices[code]) || 0).find((value) => value > 0) || 0;
    for (const code of CODES) if (!(Number(prices[code]) > 0)) prices[code] = fallback;
    return { ...item, name: normalizeThai(item.name), unit: normalizeThai(item.unit), prices };
  });
  return detail;
}
function cleanPdfText(value) {
  return String(value ?? '').replace(/É|ѷ/g, '\u0E48').replace(/Ê/g, '\u0E49').replace(/Ë/g, '\u0E4A').replace(/Ì/g, '\u0E4B').replace(/Í/g, '\u0E4C')
    .replace(/[\u0E31-\u0E3A\u0E47-\u0E4E]\s+(?=[\u0E31-\u0E3A\u0E47-\u0E4E])/g, (mark) => mark.trim()).replace(/\u0E4D\s*\u0E32/g, '\u0E33')
    .replace(/\u0E4D\s*([\u0E48-\u0E4B])\s*\u0E32/g, '$1\u0E33').replace(/น\s*้\s*ำ/g, 'น้ำ').replace(/([ก-ฮ])\s+([\u0E48-\u0E4B])\s*า/g, '$1$2ำ')
    .replace(/จากัด/g, 'จำกัด').replace(/ลาดับ/g, 'ลำดับ').replace(/จานวน/g, 'จำนวน').replace(/กาหนด/g, 'กำหนด').replace(/ชาระ/g, 'ชำระ')
    .replace(/สาหรับ/g, 'สำหรับ').replace(/สานัก/g, 'สำนัก').replace(/ประจาตัว/g, 'ประจำตัว').replace(/อาเภอ/g, 'อำเภอ').replace(/ตาบล/g, 'ตำบล')
    .replace(/\s+/g, ' ').trim().replaceAll('รำยกำร', 'รายการ').replaceAll('รำคำ', 'ราคา').replaceAll('โครงกำร', 'โครงการ')
    .replaceAll('สถำนี', 'สถานี').replaceAll('รำยงำน', 'รายงาน').replaceAll('สำธำรณะ', 'สาธารณะ').replaceAll('จัดหำ', 'จัดหา')
    .replaceAll('สนำม', 'สนาม').replaceAll('โทรมำตร', 'โทรมาตร').replaceAll('พยำกรณ์', 'พยากรณ์').replaceAll('ประทำน', 'ประทาน')
    .replaceAll('ปริมำณ', 'ปริมาณ').replaceAll('สำย', 'สาย').replaceAll('ไฟฟ้ำ', 'ไฟฟ้า').replaceAll('ขนำด', 'ขนาด')
    .replaceAll('ค่ำ', 'ค่า').replaceAll('สารวจ', 'สำรวจ').replaceAll('กำร', 'การ').replaceAll('ทำง', 'ทาง').replaceAll('งำน', 'งาน');
}
async function pdfTextRows(buffer) {
  const pdfjs = await loadPdfjs();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise;
  const pages = [];
  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();
    const groups = [];
    for (const token of content.items.filter((item) => item.str?.trim()).sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])) {
      let group = groups.find((row) => Math.abs(row.y - token.transform[5]) < 2.5);
      if (!group) {
        group = { y: token.transform[5], tokens: [] };
        groups.push(group);
      }
      group.tokens.push({ x: token.transform[4], text: cleanPdfText(token.str) });
    }
    pages.push(...groups.map((row) => ({ ...row, page: pageNo, tokens: row.tokens.sort((a, b) => a.x - b.x) })));
  }
  return pages;
}
function pdfRowsToDetail(rows, name, code) {
  const line = (row) => cleanPdfText(row.tokens.map((token) => token.text).join(' '));
  const plain = rows.map(line);
  const headerIndex = plain.findIndex((value) => /(ลำดับ|ลาดับ)/.test(value) && /(รายการ|รำยกำร)/.test(value) && /(จำนวน|จานวน)/.test(value));
  const pricesZero = () => ({ SEI: 0, BDS: 0, SH: 0, SWE: 0 });
  const items = [];
  let customer = '';
  let address = '';
  let project = '';
  let current = null;
  const isoDate = findImportedDate(headerIndex >= 0 ? plain.slice(0, headerIndex) : plain);
  for (const value of plain.slice(0, Math.max(0, headerIndex))) {
    if (!customer && /^(เรียน|ชื่อลูกค้า)/.test(value)) customer = value.replace(/^(เรียน|ชื่อลูกค้า)\s*/, '');
    if (!address && /^ที่อยู่/.test(value)) address = value.replace(/^ที่อยู่\s*/, '');
  }
  if (headerIndex >= 0) {
    const header = rows[headerIndex];
    const findX = (patterns) => header.tokens.find((token) => patterns.some((pattern) => pattern.test(token.text)))?.x;
    const orderX = findX([/ลำดับ/, /ลาดับ/]) ?? header.tokens[0]?.x ?? 0;
    const descX = findX([/รายการ/, /รำยกำร/]) ?? orderX + 80;
    const qtyX = findX([/จำนวน/, /จานวน/]) ?? descX + 180;
    const priceX = findX([/ราคาต่อหน่วย/, /รำคำต่อหน่วย/]) ?? qtyX + 70;
    const totalX = findX([/ราคารวม/, /รำคำรวม/]) ?? priceX + 70;
    const bounds = [orderX + 22, (descX + qtyX) / 2, (qtyX + priceX) / 2, (priceX + totalX) / 2];
    const headerRe = (value) => /(ลำดับ|ลาดับ)/.test(value) && /(รายการ|รำยกำร)/.test(value) && /(จำนวน|จานวน)/.test(value);
    const beforeFirst = [];
    const firstPage = rows[headerIndex].page;
    let page = firstPage;
    let skipping = false;
    let sawItemOnPage = false;
    for (const row of rows.slice(headerIndex + 1)) {
      const value = line(row);
      if (row.page !== page) {
        page = row.page;
        skipping = true;
        sawItemOnPage = false;
        current = null;
      }
      if (skipping) {
        if (headerRe(value)) skipping = false;
        continue;
      }
      if (/^Item\s+Description/i.test(value)) continue;
      if (/(ผู้เสนอราคา|Proposed by|ผู้มีอำนาจ|Authorized|บันทึก\s*:|^NOTE)/i.test(value)) {
        skipping = true;
        continue;
      }
      const cells = ['', '', '', '', ''];
      for (const token of row.tokens) {
        const column = token.x < bounds[0] ? 0 : token.x < bounds[1] ? 1 : token.x < bounds[2] ? 2 : token.x < bounds[3] ? 3 : 4;
        cells[column] += (cells[column] ? ' ' : '') + token.text;
      }
      const joined = cleanPdfText(cells.join(' '));
      if (/(รวมเป็นเงิน|จำนวนเงินสุทธิ|ภาษีมูลค่า|รวมทั้งสิ้น|จำนวนเงินทั้งสิ้น|Net Total|Value Added Tax)/.test(joined)) break;
      const order = cleanPdfText(cells[0]);
      const description = cleanPdfText(cells[1]);
      if (!/^\d+(\.\d+)*$/.test(order) && /(รวมราคา|รวมเงิน|Station Total|Sub\s?Total|Total$|บาทถ้วน|ตัวอักษร)/i.test(joined)) {
        current = null;
        continue;
      }
      if (/^\d+(\.\d+)*$/.test(order) && description) {
        const qtyMatch = cleanPdfText(cells[2]).match(/^([\d,.]+)\s*(.*)$/);
        const unitPrice = parseNumber(cells[3]);
        const total = parseNumber(cells[4]);
        const prices = pricesZero();
        if (qtyMatch || unitPrice || total) {
          const qty = parseNumber(qtyMatch?.[1]) || 1;
          prices[code] = unitPrice || total / qty;
          current = { name: description, qty, unit: qtyMatch?.[2] || 'หน่วย', prices };
        } else current = { name: description, qty: 0, unit: '', prices };
        items.push(current);
        sawItemOnPage = true;
        continue;
      }
      if (!description) continue;
      if (current) current.name += `\n${description}`;
      else if (page === firstPage && !sawItemOnPage) beforeFirst.push(description);
      else {
        const last = items[items.length - 1];
        if (last?._loose) last.name += `\n${description}`;
        else items.push({ name: description, qty: 0, unit: '', prices: pricesZero(), _loose: true });
      }
    }
    project = beforeFirst.filter((value) => !/(งานจ้างเหมา|กิจกรรมที่|งานสถานี|รายการ)/.test(value)).join(' ').trim();
  }
  items.forEach((item) => delete item._loose);
  const days = (pattern) => {
    for (const value of plain) {
      const match = value.match(pattern);
      if (match) return match[1];
    }
    return '';
  };
  const sum = items.reduce((total, item) => total + (Number(item.qty) || 0) * (Number(item.prices?.[code]) || 0), 0);
  return archiveDetail({
    name, company: code, customer: trimHeader(customer), address: trimHeader(address), project, items, isoDate,
    delivery: days(/กำหนดส่งมอบ\s*[:(][^\d]{0,40}(\d{1,4})\s*วัน/), validity: days(/กำหนดยืนราคา\s*[:(][^\d]{0,40}(\d{1,4})\s*วัน/),
    vatMode: importedVatMode([rows.map((row) => row.tokens.map((token) => cleanPdfText(token.text)))], sum),
  });
}
async function extractPdf(buffer, name, code) {
  const rows = await pdfTextRows(buffer);
  return { extracted: { kind: 'pdf', parserVersion: 3, rows: rows.slice(0, 500).map((row) => ({ page: row.page, y: row.y, tokens: row.tokens })) }, detail: pdfRowsToDetail(rows, name, code) };
}
async function extractExcel(buffer, name, code) {
  const XLSX = await loadXlsx();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  let cells = 0;
  const sheets = workbook.SheetNames.map((sheetName) => {
    const ws = workbook.Sheets[sheetName];
    const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
    if (range && (range.e.r >= 20000 || range.e.c > 199)) fail('ชีต ' + sheetName + ' เกินขนาดที่รองรับ (20,000 แถว / 200 คอลัมน์) กรุณาแบ่งไฟล์');
    if (range && (range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1) + cells > 200000) fail('พื้นที่ข้อมูล Excel เกิน 200,000 ช่อง กรุณาแบ่งไฟล์');
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }).map((row) => row.map((cell) => {
      const value = String(cell ?? '');
      cells += 1;
      if (value.length > 50000 || cells > 200000) fail('ข้อมูล Excel มากเกินขนาดที่รองรับ กรุณาแบ่งไฟล์');
      return value;
    }));
    return { name: sheetName, rows };
  });
  const readable = sheets.filter((sheet) => inferItems(sheet.rows, code).length).map((sheet) => sheet.name);
  if (!readable.length) fail('ไม่พบตารางรายการที่อ่านได้ในไฟล์ Excel');
  const initial = readable.length === 1 ? readable : [readable[0]];
  return { extracted: { kind: 'excel', parserVersion: 4, sheets, selectedSheetNames: initial }, detail: combineSheets(sheets, initial, name, code) };
}
function fileKind(file, buffer) {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) {
    if (!sameBytes(buffer, [0x25, 0x50, 0x44, 0x46])) fail('ไฟล์ PDF ไม่ถูกต้อง');
    return 'PDF';
  }
  if (lower.endsWith('.xlsx')) {
    if (!sameBytes(buffer, [0x50, 0x4b])) fail('ไฟล์ Excel ไม่ถูกต้อง');
    return 'Excel';
  }
  if (lower.endsWith('.xls')) {
    if (!sameBytes(buffer, [0xd0, 0xcf, 0x11, 0xe0])) fail('ไฟล์ Excel ไม่ถูกต้อง');
    return 'Excel';
  }
  fail('รองรับเฉพาะไฟล์ .xls .xlsx และ .pdf');
}
async function extractUpload(file, companies) {
  const code = detectCompany(file.name);
  const issuer = companies.find((row) => row.code === code);
  if (!issuer) fail('ไม่รู้ว่าไฟล์นี้เป็นของบริษัทใด กรุณาใส่รหัสบริษัทเดียวในชื่อไฟล์ เช่น SEI (หรือ QTN), BDS, SH หรือ SWE');
  if (file.size > MAX_FILE) fail('ไฟล์ต้องมีขนาดไม่เกิน 3 MB');
  if (!file.size) fail('ไฟล์ว่าง');
  const buffer = await file.arrayBuffer();
  const kind = fileKind(file, buffer);
  const parsed = kind === 'PDF' ? await extractPdf(buffer, file.name, code) : await extractExcel(buffer, file.name, code);
  return { ...parsed, issuer, kind, buffer, detail: normalizeDetail(parsed.detail) };
}

const dialogs = new Set();
function openDialog(title, body, foot) {
  const el = h('dialog', { class: 'ql-dialog', 'aria-label': title },
    h('header', null, h('h3', null, title), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'ปิด', onclick: () => el.close() }, icon('close'))),
    h('div', { class: 'ql-dialog-body' }, body),
    foot ? h('footer', null, foot) : null);
  document.body.append(el);
  dialogs.add(el);
  el.addEventListener('close', () => { dialogs.delete(el); el.remove(); });
  el.showModal();
  return el;
}
function closeDialogs() {
  for (const el of [...dialogs]) el.close();
}
function chooseSheets(parsed, fileName) {
  if (parsed.extracted.kind !== 'excel' || parsed.extracted.sheets.length < 2) return Promise.resolve(parsed);
  const code = parsed.issuer.code;
  const list = h('div', { class: 'ql-stack' }, parsed.extracted.sheets.map((sheet, index) => {
    const detail = sheetDetail(sheet, code);
    return h('label', { class: 'ql-row' },
      h('input', { type: 'checkbox', value: String(index), checked: detail.items.length > 0, disabled: !detail.items.length }),
      h('span', null, h('b', null, sheet.name), ' — ', String(detail.items.length), ' รายการ', h('br'), h('small', { class: 'ql-note' }, [detail.customer, detail.project].filter(Boolean).join(' · ') || 'ไม่มีหัวข้อมูลลูกค้า/โครงการ')));
  }));
  const error = h('p', { class: 'ql-warn', hidden: true });
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn) => { if (settled) return; settled = true; fn(); };
    const el = openDialog('เลือกชีตจาก ' + fileName, h('div', { class: 'ql-stack' }, h('p', null, 'เลือกเฉพาะชีตของใบเสนอราคาเดียวกัน รายการจะเรียงตามลำดับชีตในไฟล์ ต้นฉบับทุกชีตยังเก็บครบ'), list, error), h('div', { class: 'ql-actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => { finish(() => reject(new Error('ยกเลิกการนำเข้าไฟล์ ยังไม่ได้บันทึกไฟล์นี้'))); el.close(); } }, 'ยกเลิก'),
      h('button', { type: 'button', class: 'btn primary', onclick: () => {
        try {
          const names = [...list.querySelectorAll('input:checked')].map((box) => parsed.extracted.sheets[Number(box.value)].name);
          parsed.detail = normalizeDetail(combineSheets(parsed.extracted.sheets, names, fileName, code));
          parsed.extracted.selectedSheetNames = names;
          finish(() => resolve(parsed));
          el.close();
        } catch (cause) {
          error.hidden = false;
          error.textContent = shown(cause);
        }
      } }, 'ยืนยันชีตและนำเข้า')));
    el.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(() => reject(new Error('ยกเลิกการนำเข้าไฟล์ ยังไม่ได้บันทึกไฟล์นี้')));
      el.close();
    });
    el.addEventListener('close', () => finish(() => reject(new Error('ยกเลิกการนำเข้าไฟล์ ยังไม่ได้บันทึกไฟล์นี้'))));
  });
}

function projectLegacy(rows, queryText, companyCode, requestedPage) {
  const key = (row) => JSON.stringify([text(row.company), text(row.no)]);
  const counts = new Map();
  rows.forEach((row) => { if (text(row.no)) counts.set(key(row), (counts.get(key(row)) || 0) + 1); });
  const term = text(queryText).toLocaleLowerCase('th');
  const matches = rows.map((row, index) => ({ row, index, repeated: counts.get(key(row)) || 0 }))
    .filter(({ row }) => (!companyCode || text(row.company) === companyCode) && [row.no, row.company, row.customer, row.id].map(text).join(' ').toLocaleLowerCase('th').includes(term));
  const pages = Math.max(1, Math.ceil(matches.length / 25));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(requestedPage)) || 1));
  return { summary:documentSummary(matches.map(m=>m.row),rows.length), total: rows.length, matched: matches.length, pages, page, entries: matches.slice((page - 1) * 25, page * 25) };
}
function legacyAmount(value) {
  if (value == null || value === '') return 'ไม่ระบุ';
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(number) : 'ไม่ระบุ';
}
function codeOf(companies, id) {
  return companies.find((row) => row.id === id)?.code || 'ไม่ทราบ';
}
function archiveBlob(row, code) {
  const detail = row.detail && typeof row.detail === 'object' ? row.detail : {};
  const items = Array.isArray(detail.items) ? detail.items.map((item) => item?.name).join(' ') : '';
  return [row.name, code, row.doc_no, row.file_type, detail.customer, detail.address, detail.project, items].join(' ');
}

async function renderPdfPages(buffer, host) {
  const pdfjs = await loadPdfjs();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise;
  host.replaceChildren();
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    const width = Math.max(host.clientWidth - 24, 280);
    const viewport = page.getViewport({ scale: Math.min(2, Math.max(1, width / page.getViewport({ scale: 1 }).width)) });
    const canvas = h('canvas', { class: 'ql-page' });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = '100%';
    canvas.style.height = 'auto';
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    host.append(canvas);
  }
  return pdf.numPages;
}
async function excelTables(buffer) {
  const XLSX = await loadXlsx();
  const workbook = XLSX.read(buffer, { type: 'array', cellStyles: true });
  return workbook.SheetNames.map((name) => {
    const html = XLSX.utils.sheet_to_html(workbook.Sheets[name], { editable: false, header: '', footer: '' });
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const table = parsed.querySelector('table');
    const out = h('table', { class: 'ql-table' });
    if (!table) return h('section', null, h('h3', null, name), h('p', { class: 'ql-empty' }, 'ไม่พบตาราง'));
    for (const tr of table.rows) {
      const row = h('tr');
      for (const cell of tr.cells) {
        row.append(h(cell.tagName.toLowerCase() === 'th' ? 'th' : 'td', {
          colspan: cell.colSpan > 1 ? String(cell.colSpan) : null,
          rowspan: cell.rowSpan > 1 ? String(cell.rowSpan) : null,
        }, cell.textContent || ''));
      }
      out.append(row);
    }
    return h('section', { class: 'ql-stack' }, h('h3', null, name), h('div', { class: 'ql-wrap' }, out));
  });
}
function plainSheets(extracted) {
  const sheets = extracted?.sheets || [];
  if (!sheets.length) return [];
  return sheets.map((sheet) => h('section', { class: 'ql-stack' }, h('h3', null, sheet.name || 'ชีต'), h('div', { class: 'ql-wrap' }, h('table', { class: 'ql-table' },
    (sheet.rows || []).map((row) => h('tr', null, row.map((cell) => h('td', null, String(cell ?? '')))))))));
}
async function loadExtracted(row) {
  const url = await signed(row.extracted_path);
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) return null;
  return response.json();
}

function mountLegacy(root) {
  root.classList.add('ql');
  root.dataset.ql = 'legacy';
  let token = 0;
  let closed = false;
  const queue = [];
  const view = { rows: [], page: 1, query: '', company: '' };
  let companies = [];
  let archives = [];
  const legacyBody = h('div');
  const archiveBody = h('div'), yearBox=h('div', { style: 'min-height:85px' }); // the year control arrives with the rows: keep its place
  const count = h('p', { class: 'ql-note' }, 'กำลังโหลดข้อมูลเดิม…');
  const pageLabel = h('span');
  let pages = 1;
  const pagerButton = (key, target) => pageControl(key, (text) => h('button', {
    type: 'button', class: 'btn ghost small', disabled: true, onclick: (event) => {
      const control = event.currentTarget;
      view.page = target();
      drawLegacy();
      (control.disabled ? (view.page === 1 ? next : prev) : control).focus();
    },
  }, text));
  const first = pagerButton('first', () => 1);
  const prev = pagerButton('previous', () => view.page - 1);
  const next = pagerButton('next', () => view.page + 1);
  const last = pagerButton('last', () => pages);
  first.hidden = last.hidden = true;
  const result = h('small', { class: 'ql-note' }, 'แสดงเอกสารทั้งหมด');
  const queueHost = h('div', { class: 'ql-queue' });
  const search = input({ class: 'ql-search', type: 'search', 'aria-label': 'ค้นหาข้อมูลเดิม', placeholder: 'เลขที่ ลูกค้า บริษัท หรือรหัสเดิม', oninput: (event) => { view.query = event.target.value; view.page = 1; drawLegacy(); } });
  const companyByCode = code => companies.find(company => company.code === code) || { code };
  const companyPick = companySelect(CODES.map(companyByCode), { label: 'บริษัท', key: 'code', onChange: event => {
    view.company = event.target.value; view.page = 1; drawLegacy();
  } });
  const archiveSearch = input({ class: 'ql-search', type: 'search', 'aria-label': 'ค้นหาประวัติเก่า', placeholder: 'เลขที่ บริษัท ลูกค้า โครงการ สินค้า หรือชื่อไฟล์', oninput: () => drawArchives() });
  const fileInput = input({ type: 'file', accept: '.xls,.xlsx,.pdf', multiple: true });
  const importButton = h('button', { type: 'button', class: 'btn primary', disabled: true }, 'นำเข้า');
  const drop = h('label', { class: 'ql-drop' }, h('strong', null, 'เลือกหรือลากไฟล์มาวาง'), h('small', null, '.xls, .xlsx และ .pdf · เลือกได้หลายไฟล์ · ไม่เกิน 3 MB'), fileInput);
  function drawQueue() {
    importButton.disabled = !queue.length;
    importButton.textContent = queue.length ? `นำเข้า ${queue.length} ไฟล์` : 'นำเข้า';
    queueHost.replaceChildren(...queue.map((file) => h('div', null,
      h('span', null, h('b', null, file.name), h('br'), h('small', { class: 'ql-note' }, `${(file.size / 1024).toFixed(1)} KB`)),
      h('span', null, detectCompany(file.name) || 'ไม่ทราบ'),
      h('span', { class: 'ql-badge' }, file.name.toLowerCase().endsWith('.pdf') ? 'PDF' : 'Excel'),
      h('span', null, 'พร้อมอัพโหลด'))));
  }
  function addFiles(list) {
    const files = [...list].filter((file) => /\.(xlsx?|pdf)$/i.test(file.name));
    if (!files.length) { toast('รองรับเฉพาะไฟล์ .xls .xlsx และ .pdf', 'err'); return; }
    queue.push(...files);
    drawQueue();
  }
  fileInput.addEventListener('change', () => { addFiles(fileInput.files || []); fileInput.value = ''; });
  drop.addEventListener('dragover', (event) => { event.preventDefault(); drop.classList.add('is-over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', (event) => { event.preventDefault(); drop.classList.remove('is-over'); addFiles(event.dataTransfer?.files || []); });
  function drawLegacy() {
    const projected = projectLegacy(view.rows, view.query, view.company, view.page);
    view.page = projected.page;
    count.textContent = projected.summary;
    pages = projected.pages;
    pageLabel.textContent = `หน้า ${view.page} จาก ${pages} · หน้าละ 25 แถว`;
    legacyBody.replaceChildren(table(['ลำดับข้อมูล', 'เลขที่ / รหัสเดิม', 'บริษัท', 'ลูกค้า', 'ยอดสุทธิตามชีต', 'หมายเหตุ'], projected.entries.map(({ row, index, repeated }) => colourCompanyRow(h('tr', null,
      h('td', null, String(index + 1)),
      h('td', null, row.no || 'ไม่ระบุ', h('br'), h('small', { class: 'ql-note' }, 'รหัสเดิม: ' + (row.id || 'ไม่ระบุ'))),
      h('td', null, companyChip(companyByCode(row.company), 'ไม่ระบุ')),
      h('td', null, row.customer || 'ไม่ระบุ'),
      h('td', { class: 'ql-num' }, legacyAmount(row.total)),
      h('td', null, repeated > 1 ? h('span', { class: 'ql-dup' }, `เลขที่เดียวกัน ${repeated} แถว · ยังไม่รวมข้อมูล`) : 'ดูอย่างเดียว')), [companyByCode(row.company)])), view.rows.length ? 'ไม่พบข้อมูลที่ตรงกับการค้นหา' : 'ยังไม่มีประวัติที่นำเข้า'));
    first.hidden = last.hidden = pages <= 1;
    first.disabled = prev.disabled = view.page <= 1;
    last.disabled = next.disabled = view.page >= pages;
  }
  function drawArchives() {
    const term = text(archiveSearch.value).toLocaleLowerCase('th');
    const list = archives.filter((row) => archiveBlob(row, codeOf(companies, row.company_id)).toLocaleLowerCase('th').includes(term));
    result.textContent = documentSummary(list,archives.length,r=>r.detail?.total ?? null);
    archiveBody.replaceChildren(table(['ไฟล์ต้นฉบับ', 'บริษัท', 'เลขที่', 'ประเภท', 'สถานะข้อมูล', 'วันที่นำเข้า', 'จัดการ'], list.map((row) => {
      const company = companies.find(company => company.id === row.company_id);
      return colourCompanyRow(h('tr', null,
      h('td', null, h('b', null, row.name || ''), row.size_bytes ? h('div', { class: 'ql-note' }, `${(Number(row.size_bytes) / 1024).toFixed(1)} KB · เก็บไฟล์ต้นฉบับแล้ว`) : null),
      h('td', null, companyChip(company, 'ไม่ทราบ')),
      h('td', null, row.doc_no || 'รอตรวจสอบ'),
      h('td', null, h('span', { class: 'ql-badge' }, row.file_type || '')),
      h('td', null, row.file_path ? 'อัพโหลดข้อมูลเรียบร้อยแล้ว' : 'บันทึกรายการแล้ว'),
      h('td', null, fmt.dateTime(row.created_at)),
      h('td', null, h('div', { class: 'ql-actions' },
        button('เปิดต้นฉบับ', () => openOriginal(row), 'btn small'),
        button(write() ? 'แก้ไขข้อมูล' : 'ดูข้อมูลที่อ่านได้', () => openReview(row, false), 'btn ghost small'),
        h('button', { type: 'button', class: 'btn ghost small', disabled: true, title: AI_NOTE }, 'AI แยกช่อง'),
        write() ? button('ทำใบใหม่', () => openReview(row, true), 'btn ghost small') : null,
        manage() ? button('ลบ', () => removeArchive(row), 'btn ghost small danger') : null))), [company]);
    }), term ? 'ไม่พบประวัติเก่าที่ตรงกับคำค้น' : 'ยังไม่มีเอกสารเก่า กรุณาเลือกไฟล์ Excel หรือ PDF เพื่อนำเข้า'));
  }
  async function openOriginal(row) {
    const body = h('div', { class: 'ql-stack' }, h('p', { class: 'ql-note' }, 'กำลังโหลดไฟล์ต้นฉบับ…'));
    const link = h('a', { class: 'btn small', hidden: true }, 'ดาวน์โหลดไฟล์ต้นฉบับ');
    const dialog = openDialog(row.name || 'เอกสารเก่า', body, h('div', { class: 'ql-actions' }, link, h('button', { type: 'button', class: 'btn primary', onclick: () => dialog.close() }, 'ปิด')));
    try {
      const url = await signed(row.file_path);
      if (url) {
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener';
        link.hidden = false;
      }
      const response = url ? await fetch(url) : null;
      if (!response?.ok) throw new Error('เปิดไฟล์ต้นฉบับไม่สำเร็จ');
      const buffer = await response.arrayBuffer();
      if (!dialog.open) return;
      if (row.file_type === 'PDF') {
        const pages = await renderPdfPages(buffer, body);
        if (dialog.open) dialog.querySelector('h3').textContent = `${row.name} · ${pages} หน้า`;
      } else body.replaceChildren(...await excelTables(buffer));
    } catch (error) {
      if (!dialog.open) return;
      const extracted = await loadExtracted(row).catch(() => null);
      const fallback = plainSheets(extracted);
      body.replaceChildren(h('p', { class: 'ql-warn' }, shown(error) + (fallback.length ? ' · แสดงตารางที่อ่านไว้ตอนนำเข้าแทน' : '')), ...fallback);
    }
  }
  function detailItems(detail, code) {
    const items = Array.isArray(detail.items) ? detail.items : [];
    return table(['ลำดับ', 'รายการ', 'จำนวน', 'หน่วย', 'ราคา'], items.map((item) => h('tr', null,
      h('td', null, item.no || (item.isTitle ? 'หัวข้อ' : '')),
      h('td', null, item.name || ''),
      h('td', { class: 'ql-num' }, item.isTitle ? '' : String(item.qty ?? '')),
      h('td', null, item.unit || ''),
      h('td', { class: 'ql-num' }, item.isTitle ? '' : fmt.money(item.prices?.[code])))), 'ไม่พบรายการที่อ่านได้');
  }
  function openReview(row, asNew) {
    const detail = row.detail && typeof row.detail === 'object' ? structuredClone(row.detail) : {};
    const code = codeOf(companies, row.company_id);
    const editable = write() && !asNew;
    const title = asNew ? 'ทำใบใหม่จาก' : editable ? 'แก้ไขข้อมูล' : 'ข้อมูลที่อ่านได้';
    const note = editable
      ? 'แก้หัวเอกสารที่อ่านได้ รายการสินค้าแก้ต่อในหน้าสร้างใบเสนอราคา'
      : 'แสดงหัวเอกสารและรายการที่อ่านได้จากต้นฉบับ';
    const values = {};
    const control = (key, label, wide = false) => {
      const el = key === 'address' || key === 'payment' ? h('textarea', { rows: '2' }, detail[key] || '') : input({ value: detail[key] || '' });
      if (!editable) el.disabled = true;
      values[key] = el;
      return field(label, el, wide);
    };
    const form = h('div', { class: 'ql-stack' },
      asNew ? h('p', { class: 'ql-warn' }, 'หน้าสร้างใบเสนอราคายังไม่รับข้อมูลจากไฟล์นี้เข้าฟอร์มให้อัตโนมัติ ใช้รายการด้านล่างเป็นต้นแบบ แล้วเลือกลูกค้าจากทะเบียน') : h('p', { class: 'ql-note' }, note),
      h('p', null, 'บริษัท ', h('b', null, code), ' · เลขที่ ', h('b', null, row.doc_no || 'รอตรวจสอบ')),
      h('div', { class: 'ql-form' }, control('customer', 'ชื่อลูกค้า', true), control('address', 'ที่อยู่', true), control('project', 'โครงการ', true), control('phone', 'โทรศัพท์'), control('date', 'วันที่ในเอกสาร'), control('validity', 'กำหนดยืนราคา (วัน)'), control('delivery', 'กำหนดส่งมอบ (วัน)'), control('payment', 'เงื่อนไขการชำระเงิน', true)),
      detailItems(detail, code));
    const foot = h('div', { class: 'ql-actions' });
    const dialog = openDialog(title + ' ' + (row.doc_no || row.name), form, foot);
    if (asNew && write()) foot.append(button('ไปหน้าสร้างใบเสนอราคา', () => { dialog.close(); location.hash = '#/quotation/create'; }, 'btn primary'));
    if (editable) foot.append(button('บันทึกข้อมูลที่อ่านได้', async () => {
      const next = { ...detail };
      for (const [key, el] of Object.entries(values)) next[key] = el.value.trim();
      const saved = await query(sb.from('erp_quotation_archives').update({ detail: next, date_label: next.date || null }).eq('id', row.id).select('id,detail,date_label'));
      if (!saved?.length) fail('คุณไม่มีสิทธิ์แก้ไขเอกสารนี้');
      documentListsChanged('quotation');
      row.detail = next;
      row.date_label = next.date || null;
      toast('บันทึกข้อมูลที่อ่านได้แล้ว');
      dialog.close();
      await loadYearRows();
    }, 'btn primary'));
    foot.append(h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'ปิด'));
  }
  async function removeArchive(row) {
    if (!(await confirmBox(`ลบเอกสารเก่า "${row.name || ''}" ออกจากระบบหรือไม่?`, { danger: true, okText: 'ลบ' }))) return;
    const removed = await query(sb.from('erp_quotation_archives').delete().eq('id', row.id).select('id'));
    if (!removed?.length) fail('คุณไม่มีสิทธิ์ลบเอกสารนี้');
    documentListsChanged('quotation');
    const paths = [row.file_path, row.extracted_path].map(storagePath).filter(Boolean);
    if (paths.length) await sb.storage.from(BUCKET).remove(paths);
    archives = archives.filter((item) => item.id !== row.id);
    await loadYearRows();
    toast('ลบเอกสารเก่าแล้ว');
  }
  importButton.addEventListener('click', async () => {
    if (!queue.length || importButton.disabled) return;
    importButton.disabled = true;
    let done = 0;
    let skipped = 0;
    try {
      for (const file of [...queue]) {
        if (closed) return;
        const parsed = await chooseSheets(await extractUpload(file, companies), file.name);
        if (closed) return;
        const hash = await sha256(parsed.buffer);
        const docNo = guessNo(file.name, parsed.issuer.code);
        const byHash = await query(sb.from('erp_quotation_archives').select('id,doc_no').eq('sha256', hash).limit(1));
        if (byHash?.length) {
          skipped += 1;
          toast(`${file.name} เคยนำเข้าแล้ว (เลขที่ ${byHash[0].doc_no || 'รอตรวจสอบ'}) จึงไม่สร้างซ้ำ`, 'info');
          queue.splice(queue.indexOf(file), 1);
          continue;
        }
        if (docNo !== 'รอตรวจสอบ') {
          const byNo = await query(sb.from('erp_quotation_archives').select('id').eq('company_id', parsed.issuer.id).eq('doc_no', docNo).limit(1));
          if (byNo?.length) {
            skipped += 1;
            toast(`${file.name} เลขที่ ${docNo} มีในคลังแล้ว จึงไม่สร้างซ้ำ`, 'info');
            queue.splice(queue.indexOf(file), 1);
            continue;
          }
        }
        const id = crypto.randomUUID();
        const filePath = `archives/${id}/file/${hash}.${parsed.kind === 'PDF' ? 'pdf' : 'xlsx'}`;
        const uploaded = await sb.storage.from(BUCKET).upload(filePath, new Blob([parsed.buffer], { type: file.type || 'application/octet-stream' }), { contentType: file.type || 'application/octet-stream', upsert: false });
        if (uploaded.error) fail(dbError(uploaded.error));
        let extractedPath = null;
        const extractedBody = JSON.stringify(parsed.extracted);
        const extractedHash = await sha256(new TextEncoder().encode(extractedBody));
        const extractedKey = `archives/${id}/extracted/${extractedHash}.json`;
        const extracted = await sb.storage.from(BUCKET).upload(extractedKey, new Blob([extractedBody], { type: 'application/json' }), { contentType: 'application/json', upsert: false });
        if (!extracted.error) extractedPath = extractedKey;
        const inserted = await query(sb.from('erp_quotation_archives').insert({
          id, company_id: parsed.issuer.id, name: file.name, doc_no: docNo, date_label: parsed.detail.date || null,
          file_type: parsed.kind, mime: file.type || '', size_bytes: file.size, state: 'uploaded', sha256: hash,
          file_path: filePath, extracted_path: extractedPath, source_refs: {}, detail: parsed.detail, has_extracted: Boolean(extractedPath),
        }).select('id,company_id,name,doc_no,date_label,file_type,mime,size_bytes,state,sha256,file_path,extracted_path,detail,has_extracted,created_at'));
        if (!inserted?.length) fail('บันทึกเอกสารไม่สำเร็จ');
        archives.unshift(inserted[0]);
        queue.splice(queue.indexOf(file), 1);
        done += 1;
      }
      if (!closed && done) toast(`นำเข้า ${done} ไฟล์แล้ว`);
      else if (!closed && !skipped) toast('ไม่มีไฟล์ใหม่');
    } catch (error) {
      if (!closed) toast(shown(error), 'err');
    } finally {
      if (done) documentListsChanged('quotation');
      if (!closed) {
        drawQueue();
        if(done)await loadYearRows(); else drawArchives();
      }
    }
  });
  root.replaceChildren(h('div', { class: 'ql-stack' },
    heading('ข้อมูลเก่า', 'ค้นประวัติ เปิดไฟล์ต้นฉบับ หรือนำเข้าเอกสารเพื่อใช้ทำใบเสนอราคาใหม่'), yearBox,
    h('section', { class: 'card ql-card' },
      h('div', { class: 'ql-head' }, h('div', null, h('h2', null, 'ประวัติใบเสนอราคาที่นำเข้า'), h('p', { class: 'ql-note' }, 'แสดงทุกแถวแยกกัน ไม่รวมเลขที่ซ้ำ และไม่นับรวมกับยอดใบเสนอราคาปัจจุบัน'))),
      h('div', { class: 'ql-row' }, field('ค้นหาข้อมูลเดิม', search), field('บริษัท', companyPick.select)),
      count, legacyBody, h('nav', { class: 'ql-pager erp-pager', 'aria-label': 'เปลี่ยนหน้าประวัติใบเสนอราคา' }, first, prev, pageLabel, next, last),
      h('p', { class: 'ql-note' }, 'ประวัติที่นำเข้ามีเฉพาะเลขที่ บริษัท ลูกค้า ยอดสุทธิ และรหัสเดิม จึงดูอย่างเดียว ไม่สร้างใบเสนอราคาจากแถวเหล่านี้')),
    write() ? h('section', { class: 'card ql-card' },
      h('div', { class: 'ql-head' }, h('div', null, h('h2', null, 'นำเข้าใบเสนอราคาเก่า'), h('p', { class: 'ql-note' }, 'เลือกไฟล์ Excel หรือ PDF เพื่อตรวจข้อมูลก่อนนำเข้า'))),
      drop, h('div', { class: 'ql-row' }, h('small', { class: 'ql-note' }, 'ระบบตรวจบริษัทจากชื่อไฟล์ และไม่นำเข้าไฟล์หรือเลขที่ซ้ำ'), importButton), queueHost) : h('p', { class: 'ql-note' }, 'บัญชีนี้ดูรายการได้อย่างเดียว'),
    h('section', { class: 'card ql-card' },
      h('div', { class: 'ql-head' }, h('div', null, h('h2', null, 'เอกสารที่นำเข้า'), h('p', { class: 'ql-note' }, 'เปิดไฟล์ต้นฉบับ แก้ไขข้อมูลที่อ่านได้ หรือนำไปสร้างใบเสนอราคาใหม่')), h('div', null, archiveSearch, h('div', null, result))),
      archiveBody)));
  drawQueue();
  async function loadYearRows() {
    const mine = ++token;
    try {
      const year=await documentYear('quotation/legacy','archive',{extraKinds:['legacy']});
      const [legacyRows, archiveRows, companyRows] = await Promise.all([
        documentPages(()=>year.apply(selectLegacyQuotations('source_row,legacy_id,doc_no,company_code,customer,total')).order('source_row')),
        documentPages(()=>year.apply(selectQuotationArchives('id,company_id,name,doc_no,date_label,file_type,mime,size_bytes,state,sha256,file_path,extracted_path,detail,has_extracted,created_at')).order('created_at', { ascending: false }).order('id')),
        query(sb.from('erp_company').select('id,code,color').order('id')),
      ]);
      if (mine !== token) return;
      yearBox.replaceChildren(year.control);
      view.rows = (legacyRows || []).map((row) => ({ id: row.legacy_id, no: row.doc_no, company: row.company_code, customer: row.customer, total: row.total }));
      archives = archiveRows || [];
      companies = companyRows || [];
      companyPick.refresh(CODES.map(companyByCode));
      drawLegacy();
      drawArchives();
    } catch (error) {
      if (mine === token) count.textContent = shown(error);
    }
  }
  loadYearRows();
  return () => { closed = true; token++; closeDialogs(); };
}

function mountLibrary(root, ctx) {
  root.classList.add('ql');
  root.dataset.ql = 'library';
  let token = 0;
  let tab = 'customers';
  const host = h('div', { class: 'ql-stack' });
  root.replaceChildren(host);
  function paneButton(id, label) {
    return h('button', { type: 'button', class: 'tab btn small', 'aria-selected': tab === id ? 'true' : 'false', onclick: () => { tab = id; draw(lastRows); } }, label);
  }
  let lastRows = { customers: [], products: [] };
  function formValue(form, name) {
    return new FormData(form).get(name);
  }
  async function saveCustomer(form, editing) {
    const name = text(formValue(form, 'name'));
    if (!name) fail('กรุณากรอกชื่อลูกค้า');
    const patch = { name, tax_id: text(formValue(form, 'tax')), phone: text(formValue(form, 'phone')), address: text(formValue(form, 'address')) };
    if (editing) {
      const saved = await query(sb.from('erp_customers').update(patch).eq('id', editing.id).eq('updated_at', editing.updated_at).is('deleted_at', null).select('id'));
      if (!saved?.length) fail('ข้อมูลเปลี่ยนไปแล้ว กรุณาโหลดใหม่ก่อนบันทึก ข้อมูลที่กรอกยังอยู่');
    } else await query(sb.from('erp_customers').insert(patch).select('id'));
    lookup.clear('customers');
    toast(editing ? 'แก้ไขข้อมูลลูกค้าแล้ว' : 'เพิ่มข้อมูลลูกค้าแล้ว');
    await load();
  }
  async function saveProduct(form, editing) {
    const name = text(formValue(form, 'name'));
    const unit = text(formValue(form, 'unit'));
    const price = Number(formValue(form, 'price') || 0);
    if (!name) fail('กรุณากรอกชื่อสินค้า');
    if (!unit) fail('กรุณากรอกหน่วย');
    if (!Number.isFinite(price) || price < 0) fail('กรุณากรอกราคาที่ไม่ติดลบ');
    const patch = { name, unit, price };
    if (editing) {
      const saved = await query(sb.from('erp_products').update(patch).eq('id', editing.id).eq('updated_at', editing.updated_at).is('deleted_at', null).select('id'));
      if (!saved?.length) fail('ข้อมูลเปลี่ยนไปแล้ว กรุณาโหลดใหม่ก่อนบันทึก ข้อมูลที่กรอกยังอยู่');
    } else await query(sb.from('erp_products').insert(patch).select('id'));
    lookup.clear('products');
    toast(editing ? 'แก้ไขสินค้าแล้ว' : 'เพิ่มสินค้าแล้ว');
    await load();
  }
  async function soft(table, row) {
    if (!(await confirmBox(`ย้าย ${row.name} ไปถังขยะหรือไม่?`, { okText: 'ย้ายไปถังขยะ' }))) return;
    const saved = await query(sb.from(table).update({ deleted_at: new Date().toISOString(), active: false }).eq('id', row.id).eq('updated_at', row.updated_at).is('deleted_at', null).select('id'));
    if (!saved?.length) fail('ข้อมูลเปลี่ยนไปแล้ว กรุณาโหลดใหม่');
    lookup.clear(table === 'erp_customers' ? 'customers' : 'products');
    toast(`ย้าย ${row.name} ไปถังขยะแล้ว กู้คืนได้จากรายการด้านล่าง`);
    await load();
  }
  async function restore(table, row) {
    const saved = await query(sb.from(table).update({ deleted_at: null, active: true }).eq('id', row.id).eq('updated_at', row.updated_at).not('deleted_at', 'is', null).select('id'));
    if (!saved?.length) fail('ข้อมูลเปลี่ยนไปแล้ว กรุณาโหลดใหม่');
    lookup.clear(table === 'erp_customers' ? 'customers' : 'products');
    toast(`กู้คืน ${row.name} แล้ว`);
    await load();
  }
  async function purge(table, row) {
    if (!(await confirmBox(`ลบ ${row.name} ถาวรหรือไม่? การลบนี้ย้อนกลับไม่ได้`, { danger: true, okText: 'ลบถาวร' }))) return;
    const removed = await query(sb.from(table).delete().eq('id', row.id).not('deleted_at', 'is', null).select('id'));
    if (!removed?.length) fail('ลบถาวรไม่ได้ บัญชีนี้ไม่มีสิทธิ์ หรือมีเอกสารอื่นอ้างถึง');
    lookup.clear(table === 'erp_customers' ? 'customers' : 'products');
    toast(`ลบ ${row.name} ถาวรแล้ว`);
    await load();
  }
  function editor(kind, editing) {
    if (!write()) return h('p', { class: 'ql-note' }, 'บัญชีนี้ดูรายการได้อย่างเดียว');
    const customer = kind === 'customers';
    const form = h('form', { class: 'ql-form' },
      field(customer ? 'ชื่อลูกค้า' : 'ชื่อสินค้าและบริการ', input({ name: 'name', required: true, value: editing?.name || '' }), true),
      customer ? field('เลขประจำตัวผู้เสียภาษี', input({ name: 'tax', value: editing?.tax_id || '' })) : field('หน่วย', input({ name: 'unit', required: true, value: editing?.unit || '' })),
      customer ? field('โทรศัพท์', input({ name: 'phone', value: editing?.phone || '' })) : field('ราคาหลัก', input({ name: 'price', type: 'number', min: '0', step: '0.01', value: editing ? String(editing.price ?? 0) : '' })),
      customer ? field('ที่อยู่', h('textarea', { name: 'address', rows: '2' }, editing?.address || ''), true) : null,
      h('div', { class: 'ql-actions wide' },
        editing ? h('button', { type: 'button', class: 'btn', onclick: () => draw(lastRows, null) }, 'ยกเลิก') : null,
        h('button', { type: 'submit', class: 'btn primary' }, editing ? 'บันทึกการแก้ไข' : (customer ? 'บันทึกลูกค้า' : 'บันทึกสินค้า'))));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        if (customer) await saveCustomer(form, editing);
        else await saveProduct(form, editing);
      } catch (error) {
        toast(shown(error), 'err');
        if (submit.isConnected) submit.disabled = false;
      }
    });
    return form;
  }
  function activeBadge(row) {
    return h('span', { class: 'badge ' + (row.active ? 'green' : 'gray'), 'data-status-row': row.id },
      row.active ? 'ใช้งาน' : 'ปิดใช้งาน');
  }
  function actions(table, row, trashed) {
    if (!write()) return '—';
    if (trashed) return h('div', { class: 'ql-actions' }, button('กู้คืน', () => restore(table, row), 'btn small'), manage() ? button('ลบถาวร', () => purge(table, row), 'btn ghost small danger') : null);
    return h('div', { class: 'ql-actions' },
      table === 'erp_customers' && row.active ? button('ใช้ทำใบเสนอราคา', () => { ctx.navigate('quotation/create/customer/' + encodeURIComponent(row.id)); }, 'btn primary small') : null,
      button('แก้ไข', () => draw(lastRows, row), 'btn ghost small'),
      activeMenu(row, ['ใช้งาน', 'ปิดใช้งาน'], async active => {
        const saved = await query(sb.from(table).update({ active }).eq('id', row.id).eq('updated_at', row.updated_at)
          .is('deleted_at', null).select('id'));
        if (!saved.length) throw Error('รายการเปลี่ยนไปแล้ว กรุณาเปิดข้อมูลล่าสุด');
        lookup.clear(table === 'erp_customers' ? 'customers' : 'products');
        await load();
        flashStatus(row.id);
      }),
      button('ลบ', () => soft(table, row), 'btn ghost small danger'));
  }
  function draw(rows, editing = null) {
    lastRows = rows;
    const customers = rows.customers.filter((row) => !row.deleted_at);
    const products = rows.products.filter((row) => !row.deleted_at);
    const customerTrash = rows.customers.filter((row) => row.deleted_at);
    const productTrash = rows.products.filter((row) => row.deleted_at);
    const customerPane = h('div', { class: 'ql-stack', hidden: tab !== 'customers' },
      write() ? h('details', { class: 'card ql-register-form', open: Boolean(editing && tab === 'customers') },
        h('summary', null, editing && tab === 'customers' ? 'แก้ไขลูกค้า' : 'เพิ่มลูกค้า'),
        editor('customers', tab === 'customers' ? editing : null)) : null,
      h('section', { class: 'card' }, h('h2', null, 'รายชื่อลูกค้า'), h('p', { class: 'ql-note' }, 'รายการที่ลบไปอยู่ด้านล่าง กู้คืนได้'),
        table(['ชื่อลูกค้า', 'ที่อยู่', 'เลขประจำตัวผู้เสียภาษี', 'โทรศัพท์', 'สถานะ', 'จัดการ'], customers.map((row) => h('tr', null, h('td', null, h('b', null, row.name)), h('td', null, row.address || '—'), h('td', null, row.tax_id || '—'), h('td', null, row.phone || '—'), h('td', null, activeBadge(row)), h('td', null, actions('erp_customers', row, false)))), 'ยังไม่มีข้อมูลลูกค้า')),
      h('section', { class: 'card' }, h('h2', null, 'ลูกค้าที่ลบ'), table(['ชื่อลูกค้า', 'ที่อยู่', 'เลขประจำตัวผู้เสียภาษี', 'วันที่ลบ', 'จัดการ'], customerTrash.map((row) => h('tr', null, h('td', null, row.name), h('td', null, row.address || '—'), h('td', null, row.tax_id || '—'), h('td', null, fmt.dateTime(row.deleted_at)), h('td', null, actions('erp_customers', row, true)))), 'ไม่มีลูกค้าในถังขยะ')));
    const productPane = h('div', { class: 'ql-stack', hidden: tab !== 'products' },
      write() ? h('details', { class: 'card ql-register-form', open: Boolean(editing && tab === 'products') },
        h('summary', null, editing && tab === 'products' ? 'แก้ไขสินค้า' : 'เพิ่มสินค้า'),
        editor('products', tab === 'products' ? editing : null)) : null,
      h('section', { class: 'card' }, h('h2', null, 'รายการสินค้าและบริการ'), table(['สินค้าและบริการ', 'หน่วย', 'ราคาหลัก', 'สถานะ', 'จัดการ'], products.map((row) => h('tr', null, h('td', null, h('b', null, row.name)), h('td', null, row.unit || '—'), h('td', { class: 'ql-num' }, fmt.money(row.price)), h('td', null, activeBadge(row)), h('td', null, actions('erp_products', row, false)))), 'ยังไม่มีสินค้าและบริการ')),
      h('section', { class: 'card' }, h('h2', null, 'สินค้าที่ลบ'), table(['สินค้าและบริการ', 'หน่วย', 'ราคาหลัก', 'วันที่ลบ', 'จัดการ'], productTrash.map((row) => h('tr', null, h('td', null, row.name), h('td', null, row.unit || '—'), h('td', { class: 'ql-num' }, fmt.money(row.price)), h('td', null, fmt.dateTime(row.deleted_at)), h('td', null, actions('erp_products', row, true)))), 'ไม่มีสินค้าในถังขยะ')));
    const search = h('input', { type: 'search', class: 'input grow', placeholder: 'ค้นหาชื่อหรือข้อมูลในทะเบียน', 'aria-label': 'ค้นหาในทะเบียน' });
    const count = h('span', { class: 'count muted', role: 'status' });
    const pane = tab === 'customers' ? customerPane : productPane;
    const list = pane.querySelector('section table');
    function filter() {
      const term = search.value.trim().toLocaleLowerCase('th');
      let visible = 0;
      for (const row of list?.tBodies[0]?.rows || []) {
        row.hidden = !Array.from(row.cells).slice(0, -1).some((cell) => cell.textContent.toLocaleLowerCase('th').includes(term));
        if (!row.hidden) visible++;
      }
      count.textContent = term && !visible ? 'ไม่พบรายการที่ตรงกับคำค้น' : visible + ' รายการ';
    }
    search.addEventListener('input', filter);
    filter();
    host.replaceChildren(heading('ลูกค้าและสินค้า', 'เลือกข้อมูลจากทะเบียนมาใช้ในใบเสนอราคา',
      tab === 'customers' ? manageLink('sales/customers', 'จัดการทะเบียนลูกค้า') : manageLink('sales/products', 'จัดการทะเบียนสินค้า')),
      h('div', { class: 'tabs ql-tabs' }, paneButton('customers', 'ลูกค้า'), paneButton('products', 'สินค้า')),
      h('div', { class: 'filter-bar ql-row' }, search, count), customerPane, productPane);
    if (editing) pane.querySelector('details input')?.focus();
  }
  async function load() {
    const mine = ++token;
    host.replaceChildren(h('p', { class: 'ql-note' }, 'กำลังโหลด…'));
    try {
      const [customers, products] = await Promise.all([
        query(sb.from('erp_customers').select('id,name,tax_id,address,phone,active,deleted_at,updated_at').order('name').limit(2000)),
        query(sb.from('erp_products').select('id,name,unit,price,active,deleted_at,updated_at').order('name').limit(2000)),
      ]);
      if (mine !== token) return;
      draw({ customers: customers || [], products: products || [] });
    } catch (error) {
      if (mine === token) host.replaceChildren(h('p', { class: 'ql-warn' }, shown(error)), button('ลองใหม่', load));
    }
  }
  load();
  return () => { token++; closeDialogs(); };
}

function positionOf(value, fallback) {
  if (value && ['x', 'y', 'w', 'h'].every((key) => Number.isFinite(Number(value[key])))) return { x: +value.x, y: +value.y, w: +value.w, h: +value.h };
  return { ...fallback };
}
function round1(value) {
  return Math.round(Number(value) * 10) / 10;
}
function snapBox(box) {
  let x = round1(Math.max(0, Math.min(100, box.x)));
  let y = round1(Math.max(0, Math.min(100, box.y)));
  let w = round1(Math.max(5, box.w));
  let h = round1(Math.max(3, box.h));
  if (x + w > 100) x = round1(Math.max(0, 100 - w));
  if (y + h > 100) y = round1(Math.max(0, 100 - h));
  if (x + w > 100) w = round1(Math.max(5, 100 - x));
  if (y + h > 100) h = round1(Math.max(3, 100 - y));
  return { x, y, w, h };
}
function styleBox(box) {
  return `left:${box.x}%;top:${box.y}%;width:${box.w}%;height:${box.h}%`;
}
async function pngFile(file) {
  if (!file) return null;
  if (file.type !== 'image/png' && !file.name.toLowerCase().endsWith('.png')) fail('กรุณาเลือกไฟล์ PNG เท่านั้น');
  if (file.size > MAX_PNG) fail('ไฟล์ PNG ต้องมีขนาดไม่เกิน 2 MB');
  const buffer = await file.arrayBuffer();
  if (!sameBytes(buffer, [0x89, 0x50, 0x4e, 0x47])) fail('กรุณาเลือกไฟล์ PNG เท่านั้น');
  return { file, buffer };
}

export function mountCompany(root) {
  root.classList.add('ql');
  root.dataset.ql = 'company';
  let token = 0;
  const pending = new Map();
  const urls = [];
  const host = h('div', { class: 'ql-stack' });
  root.replaceChildren(h('div', { class: 'ql-stack' },
    heading('บริษัท', 'กำหนดข้อมูลผู้ออกเอกสาร ลายเซ็น และตราประทับของแต่ละบริษัท'),
    h('section', { class: 'card' }, h('p', { class: 'ql-note' }, 'รองรับเฉพาะไฟล์ PNG และแนะนำให้ใช้พื้นหลังโปร่งใส'), manage() ? null : h('p', { class: 'ql-warn' }, 'แก้ไขข้อมูลบริษัทได้เฉพาะผู้ดูแลระบบและผู้จัดการ')),
    host));
  function remember(id, kind, file) {
    const current = pending.get(id) || {};
    if (current[kind + 'Url']) URL.revokeObjectURL(current[kind + 'Url']);
    current[kind] = file;
    current[kind + 'Url'] = URL.createObjectURL(file);
    pending.set(id, current);
  }
  function previewCompany(row, draft, images) {
    return {
      code: row.code, name: row.name, name_en: row.name_en, address: row.address, tax_id: row.tax_id, phone: row.phone, email: row.email,
      color: companyColours(row).colour, approver: row.approver, approver_role: row.approver_role, vat_mode: row.vat_mode || 'inclusive',
      vat_rate: Number(row.vat_rate) || 7, stamp_position: draft.stamp, signature_position: draft.signature,
      stamp_url: imageUrl(images.stamp), signature_url: imageUrl(images.signature),
    };
  }
  function sampleDocument(row) {
    return {
      doc_no: 'ตัวอย่าง-000', title: 'ตัวอย่างตำแหน่ง', vat_mode: row.vat_mode || 'inclusive', vat_rate: Number(row.vat_rate) || 7,
      form_data: { customer: 'ลูกค้าตัวอย่าง', address: 'ที่อยู่ตัวอย่าง', phone: '0000000000', project: 'งานตัวอย่างสำหรับจัดตำแหน่ง', validity: '30', delivery: '30', payment: 'ตัวอย่าง' },
    };
  }
  async function openEditor(row) {
    if (!DEFAULT_POSITIONS[row.code]) { toast('ยังไม่มีแบบฟอร์มสำหรับบริษัทนี้', 'err'); return; }
    const draft = { stamp: snapBox(positionOf(row.stamp_position, DEFAULT_POSITIONS[row.code].stamp)), signature: snapBox(positionOf(row.signature_position, DEFAULT_POSITIONS[row.code].signature)) };
    const local = pending.get(row.id) || {};
    const images = { signature: local.signatureUrl || await signed(row.signature_path), stamp: local.stampUrl || await signed(row.stamp_path) };
    const preview = h('div', { class: 'ql-preview' });
    const overlay = h('div', { class: 'ql-overlay' });
    const stage = h('div', { class: 'ql-stage' }, preview, overlay);
    const fields = h('div', { class: 'ql-stack' });
    const boxes = {};
    function paintOverlay() {
      const sheet = preview.querySelector('.qp-holder')?.shadowRoot?.querySelector('.pdf-sheet');
      if (!sheet) { overlay.hidden = true; return; }
      const hostRect = stage.getBoundingClientRect();
      const rect = sheet.getBoundingClientRect();
      overlay.hidden = false;
      overlay.style.left = rect.left - hostRect.left + 'px';
      overlay.style.top = rect.top - hostRect.top + 'px';
      overlay.style.width = rect.width + 'px';
      overlay.style.height = rect.height + 'px';
      for (const kind of ['stamp', 'signature']) {
        boxes[kind].style.cssText = styleBox(draft[kind]);
        const image = preview.querySelector('.qp-holder')?.shadowRoot?.querySelector(kind === 'stamp' ? '.document-stamp' : '.document-signature');
        if (image) image.style.cssText = styleBox(draft[kind]);
      }
    }
    function syncFields() {
      for (const el of fields.querySelectorAll('[data-field-type]')) el.value = Number(draft[el.dataset.fieldType][el.dataset.fieldKey]).toFixed(1);
    }
    for (const kind of ['stamp', 'signature']) {
      const box = h('div', { class: 'ql-box ' + kind, 'data-kind': kind }, h('b', null, kind === 'stamp' ? 'ตราประทับ' : 'ลายเซ็น'), h('i', { class: 'ql-resize' }));
      boxes[kind] = box;
      if (manage()) box.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        const resizing = event.target.classList.contains('ql-resize');
        const rect = overlay.getBoundingClientRect();
        const start = { px: event.clientX, py: event.clientY, ...draft[kind] };
        if (!rect.width || !rect.height) return;
        box.setPointerCapture(event.pointerId);
        const move = (pointer) => {
          if (!box.hasPointerCapture(pointer.pointerId)) return;
          const dx = (pointer.clientX - start.px) / rect.width * 100;
          const dy = (pointer.clientY - start.py) / rect.height * 100;
          const next = draft[kind];
          if (resizing) {
            next.w = Math.max(5, Math.min(100 - start.x, start.w + dx));
            next.h = Math.max(3, Math.min(100 - start.y, start.h + dy));
          } else {
            next.x = Math.max(0, Math.min(100 - start.w, start.x + dx));
            next.y = Math.max(0, Math.min(100 - start.h, start.y + dy));
          }
          paintOverlay();
          syncFields();
        };
        box.addEventListener('pointermove', move);
        box.addEventListener('pointerup', () => { box.removeEventListener('pointermove', move); Object.assign(draft[kind], snapBox(draft[kind])); paintOverlay(); syncFields(); }, { once: true });
      });
      overlay.append(box);
      const grid = h('div', { class: 'ql-pos-fields' });
      for (const [key, label] of [['x', 'ซ้าย'], ['y', 'บน'], ['w', 'กว้าง'], ['h', 'สูง']]) {
        const el = input({ type: 'number', min: '0', max: '100', step: '0.1', 'data-field-type': kind, 'data-field-key': key, value: Number(draft[kind][key]).toFixed(1), disabled: !manage() });
        el.addEventListener('input', () => {
          const value = el.valueAsNumber;
          if (!Number.isFinite(value)) return;
          const box = draft[kind];
          const limit = { x: 100 - box.w, y: 100 - box.h, w: 100 - box.x, h: 100 - box.y };
          const minimum = key === 'w' ? 5 : key === 'h' ? 3 : 0;
          box[key] = round1(Math.max(minimum, Math.min(limit[key], value)));
          paintOverlay();
        });
        el.addEventListener('change', syncFields);
        el.addEventListener('blur', syncFields);
        grid.append(field(label, el));
      }
      fields.append(h('div', null, h('strong', null, kind === 'stamp' ? 'ตราประทับ' : 'ลายเซ็น'), grid));
    }
    const foot = h('div', { class: 'ql-actions' },
      manage() ? button('คืนค่าตั้งต้น', () => { draft.stamp = { ...DEFAULT_POSITIONS[row.code].stamp }; draft.signature = { ...DEFAULT_POSITIONS[row.code].signature }; syncFields(); paintOverlay(); toast('คืนค่าตั้งต้นในตัวอย่างแล้ว กดบันทึกเพื่อใช้งาน', 'info'); }, 'btn ghost') : null,
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'ยกเลิก'));
    const dialog = openDialog('จัดตำแหน่งตราและลายเซ็น · ' + row.code, h('div', { class: 'ql-stack' }, h('p', { class: 'ql-note' }, 'ลากกรอบเพื่อย้ายตำแหน่ง และลากจุดมุมขวาล่างเพื่อปรับขนาด ตัวอย่างนี้คือแบบฟอร์มที่จะพิมพ์'), h('div', { class: 'ql-pos' }, stage, h('aside', null, h('h3', null, 'ค่าตำแหน่ง (%)'), fields))), foot);
    if (manage()) foot.append(button('บันทึกตำแหน่ง', async () => {
      const stamp = snapBox(draft.stamp);
      const signature = snapBox(draft.signature);
      const saved = await query(sb.from('erp_company').update({ stamp_position: stamp, signature_position: signature }).eq('id', row.id).select('id'));
      if (!saved?.length) fail('คุณไม่มีสิทธิ์แก้ไขข้อมูลบริษัท');
      row.stamp_position = stamp;
      row.signature_position = signature;
      if (row.id === 1) company.clear();
      toast(`บันทึกตำแหน่งตราและลายเซ็น ${row.code} แล้ว`);
      dialog.close();
    }, 'btn primary'));
    try {
      await renderQuotationPreview(preview, {
        company: previewCompany(row, draft, images), document: sampleDocument(row),
        items: [{ description: 'รายการตัวอย่าง', qty: 1, unit: 'รายการ', unit_price: 1000, item_data: { no: '1' } }],
      });
      paintOverlay();
      const watcher = new ResizeObserver(() => paintOverlay());
      const sheet = preview.querySelector('.qp-holder')?.shadowRoot?.querySelector('.pdf-sheet');
      if (sheet) watcher.observe(sheet);
      preview.addEventListener('click', () => requestAnimationFrame(paintOverlay));
      dialog.addEventListener('close', () => watcher.disconnect(), { once: true });
    } catch (error) {
      preview.replaceChildren(h('p', { class: 'ql-warn' }, shown(error)));
    }
  }
  function card(row, images) {
    const local = pending.get(row.id) || {};
    const form = h('form', { class: 'ql-stack' });
    const control = (name, label, value, wide = false, area = false) => field(label, area ? h('textarea', { name, rows: '2', disabled: !manage() }, value || '') : input({ name, value: value || '', disabled: !manage(), type: name === 'email' ? 'email' : 'text' }), wide);
    // The old admin/company page let managers set the shared VAT rate for SEI.
    const rate = row.id === 1 ? input({ name: 'vat_rate', type: 'number', value: row.vat_rate,
      required: true, min: 0, max: 100, step: '0.01', disabled: !manage() }) : null;
    const signature = input({ type: 'file', accept: 'image/png,.png', disabled: !manage() });
    const stamp = input({ type: 'file', accept: 'image/png,.png', disabled: !manage() });
    const media = (file, src, alt) => h('div', { class: 'ql-media' }, file, src ? h('img', { src, alt }) : h('small', { class: 'ql-note' }, 'ยังไม่มีไฟล์'));
    form.append(h('div', { class: 'ql-form' },
      control('name', 'ชื่อบริษัทภาษาไทย', row.name, true), control('name_en', 'ชื่อบริษัทภาษาอังกฤษ', row.name_en, true),
      control('address', 'ที่อยู่', row.address, true, true), control('tax_id', 'เลขประจำตัวผู้เสียภาษี', row.tax_id), control('phone', 'โทรศัพท์', row.phone),
      control('email', 'อีเมล', row.email), rate ? field('อัตรา VAT ตั้งต้น (%)', rate) : null,
      control('approver', 'ชื่อผู้ลงนาม', row.approver), control('approver_role', 'ตำแหน่งผู้ลงนาม', row.approver_role),
      field('ไฟล์ลายเซ็น PNG', media(signature, imageUrl(local.signatureUrl || images.signature), 'ลายเซ็น ' + row.code)),
      field('ไฟล์ตราประทับ PNG', media(stamp, imageUrl(local.stampUrl || images.stamp), 'ตราประทับ ' + row.code))));
    const readFile = async (inputEl, kind) => {
      const file = inputEl.files?.[0];
      if (!file) return;
      try {
        const checked = await pngFile(file);
        remember(row.id, kind, checked.file);
        const box = inputEl.parentElement;
        let img = box.querySelector('img');
        if (!img) {
          img = h('img');
          box.querySelector('small')?.remove();
          box.append(img);
        }
        img.src = pending.get(row.id)[kind + 'Url'];
        img.alt = (kind === 'signature' ? 'ลายเซ็น ' : 'ตราประทับ ') + row.code;
      } catch (error) {
        inputEl.value = '';
        toast(shown(error), 'err');
      }
    };
    signature.addEventListener('change', () => readFile(signature, 'signature'));
    stamp.addEventListener('change', () => readFile(stamp, 'stamp'));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!manage() || form.inert) return;
      form.inert = true;
      try {
        const data = new FormData(form);
        const patch = {
          name: text(data.get('name')), name_en: text(data.get('name_en')), address: text(data.get('address')), tax_id: text(data.get('tax_id')),
          phone: text(data.get('phone')), email: text(data.get('email')),
          approver: text(data.get('approver')), approver_role: text(data.get('approver_role')),
        };
        if (rate && Number(data.get('vat_rate')) !== Number(row.vat_rate)) patch.vat_rate = Number(data.get('vat_rate'));
        if (!patch.name) fail('กรุณากรอกชื่อบริษัท');
        const files = pending.get(row.id) || {};
        for (const kind of ['signature', 'stamp']) {
          if (!files[kind]) continue;
          const checked = await pngFile(files[kind]);
          const hash = await sha256(checked.buffer);
          const path = `companies/${row.code}/${kind}/${hash}.png`;
          const uploaded = await sb.storage.from(BUCKET).upload(path, checked.file, { contentType: 'image/png', upsert: false });
          const uploadError = uploaded.error;
          const duplicate = uploadError && (/already exists|duplicate/i.test(uploadError.message || '') || Number(uploadError.statusCode) === 409);
          if (uploadError && !duplicate) fail(dbError(uploadError));
          patch[kind + '_path'] = path;
        }
        const changes = Object.fromEntries(Object.entries(patch).filter(([key, value]) => value !== (row[key] ?? '')));
        if (Object.keys(changes).length) {
          let update = sb.from('erp_company').update(changes).eq('id', row.id);
          for (const key of Object.keys(changes)) {
            update = row[key] == null ? update.is(key, null) : update.eq(key, row[key]);
          }
          const saved = await query(update.select('*').maybeSingle());
          if (!saved) {
            const latest = await query(sb.from('erp_company').select('*').eq('id', row.id).single());
            for (const [key] of Object.entries(patch)) {
              const input = form.elements.namedItem(key);
              if (input && !(key in changes)) input.value = latest[key] ?? '';
            }
            Object.assign(row, latest);
            fail('ข้อมูลบริษัทมีการเปลี่ยนแปลง ข้อมูลที่คุณกรอกยังอยู่ กรุณาตรวจแล้วกดบันทึกอีกครั้ง');
          }
          Object.assign(row, saved);
        }
        pending.delete(row.id);
        if (row.id === 1) company.clear();
        toast(`บันทึกข้อมูลบริษัท ${row.code} แล้ว`);
        const [signatureSrc, stampSrc] = await Promise.all([signed(row.signature_path), signed(row.stamp_path)]);
        const article = form.closest('.ql-company');
        if (article && root.isConnected) article.replaceWith(card(row, { signature: signatureSrc, stamp: stampSrc }));
        if (files.signatureUrl) URL.revokeObjectURL(files.signatureUrl);
        if (files.stampUrl) URL.revokeObjectURL(files.stampUrl);
      } catch (error) {
        toast(shown(error), 'err');
      } finally {
        form.inert = false;
      }
    });
    if (manage()) form.append(h('div', { class: 'ql-actions' }, button('จัดตำแหน่งตรา/ลายเซ็น', () => openEditor(row), 'btn'), h('button', { type: 'submit', class: 'btn primary' }, 'บันทึกข้อมูล ' + row.code)));
    else form.append(h('p', { class: 'ql-note' }, row.signature_path || row.stamp_path ? 'มีไฟล์ PNG แล้ว' : 'ใช้ไฟล์ประจำบริษัท'));
    return h('article', { class: 'card ql-company' },
      h('div', { class: 'ql-mark', style: { background: companyColours(row).colour, color: companyColours(row).text } }, row.short_name || row.code),
      h('div', { class: 'ql-stack' }, h('div', { class: 'ql-head' }, h('h3', null, `${row.code} · ${row.name || ''}`), h('span', { class: 'ql-note' }, 'รหัสบริษัท ' + row.id)), form));
  }
  let rows = [];
  let images = new Map();
  function draw() {
    host.replaceChildren(...rows.map((row) => card(row, images.get(row.id) || {})));
  }
  async function load() {
    const mine = ++token;
    try {
      const data = await query(sb.from('erp_company').select('id,code,short_name,name,name_en,address,tax_id,phone,email,vat_mode,vat_rate,approver,approver_role,signature_path,stamp_path,signature_position,stamp_position,color').order('id'));
      if (mine !== token) return;
      rows = data || [];
      images = new Map();
      await Promise.all(rows.map(async (row) => {
        images.set(row.id, { signature: await signed(row.signature_path), stamp: await signed(row.stamp_path) });
      }));
      if (mine !== token) return;
      draw();
    } catch (error) {
      if (mine === token) host.replaceChildren(h('p', { class: 'ql-warn' }, shown(error)), button('ลองใหม่', load));
    }
  }
  load();
  return () => {
    token++;
    closeDialogs();
    for (const item of pending.values()) {
      if (item.signatureUrl) URL.revokeObjectURL(item.signatureUrl);
      if (item.stampUrl) URL.revokeObjectURL(item.stampUrl);
    }
    pending.clear();
    urls.splice(0);
  };
}

function mountQuotationSettings(root) {
  root.classList.add('ql');
  const editable = manage();
  const host = h('div', { class: 'ql-stack' });
  root.replaceChildren(heading('ตั้งค่าใบเสนอราคา', 'ดูรูปแบบเลขที่และกำหนดวิธีคิด VAT ตั้งต้นของแต่ละบริษัท',
    routeAllowed(user(), 'quotation/company') ? manageLink('quotation/company', 'ข้อมูลบริษัท ลายเซ็น และตราประทับ') : null), host);
  if (!editable) host.before(h('p', { class: 'ql-note' }, 'แก้ไขได้เฉพาะผู้ดูแลระบบและผู้จัดการ'));

  const year = String((Number(fmt.today().slice(0, 4)) + 543) % 100).padStart(2, '0');
  async function load() {
    host.replaceChildren();
    loadingBox(host);
    try {
      const rows = await query(sb.from('erp_company')
        .select('id,code,name,quote_prefix,quote_separator,vat_mode').order('id'));
      if (!host.isConnected) return;
      host.replaceChildren(...rows.map(card));
    } catch (error) {
      if (host.isConnected) host.replaceChildren(loadFailed(shown(error), load));
    }
  }
  function card(row) {
    const vat = h('select', { name: 'vat_mode', disabled: !editable },
      h('option', { value: 'exclusive' }, 'ราคาก่อน VAT'), h('option', { value: 'inclusive' }, 'ราคารวม VAT'));
    vat.value = row.vat_mode;
    const form = h('form', { class: 'ql-stack' },
      h('div', { class: 'ql-form' },
        field('ตัวอย่างรูปแบบเลขที่', input({ value: row.quote_prefix + year + row.quote_separator + '001', readOnly: true })),
        field('การคำนวณ VAT', vat)),
      editable ? h('div', { class: 'ql-actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'บันทึกการตั้งค่า ' + row.code)) : null);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!editable || form.inert || vat.value === row.vat_mode) return;
      form.inert = true;
      savingNote(form, true);
      try {
        const mode = vat.value;
        const saved = await query(sb.from('erp_company').update({ vat_mode: mode }).eq('id', row.id)
          .eq('vat_mode', row.vat_mode).select('vat_mode').maybeSingle());
        if (!saved) {
          const latest = await query(sb.from('erp_company').select('vat_mode').eq('id', row.id).single());
          row.vat_mode = latest.vat_mode;
          fail('การตั้งค่ามีการเปลี่ยนแปลง ข้อมูลที่คุณเลือกยังอยู่ กรุณาตรวจแล้วกดบันทึกอีกครั้ง');
        }
        row.vat_mode = saved.vat_mode;
        if (row.id === 1) company.clear();
        toast('บันทึกการตั้งค่า ' + row.code + ' แล้ว');
      } catch (error) {
        toast(shown(error), 'err');
      } finally {
        form.inert = false;
        savingNote(form, false);
      }
    });
    return panel(row.code + ' · ' + row.name, null, form);
  }
  return load();
}

export function libraryPages() {
  return [
    { id: 'legacy', title: 'ข้อมูลเก่า', mount: mountLegacy },
    { id: 'library', title: 'ลูกค้าและสินค้า', mount: mountLibrary },
    { id: 'company', title: 'บริษัท', mount: mountCompany },
    { id: 'settings', title: 'ตั้งค่าใบเสนอราคา', mount: mountQuotationSettings },
  ];
}
