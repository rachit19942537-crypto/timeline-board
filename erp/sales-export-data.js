// Pure helpers for the sales Excel file and the one-page summary.
// No network, no DOM, no sales figures of its own.

const COLUMNS = [
  { key: 'bill_year_be', label: 'ปี' },
  { key: 'company_code', label: 'บริษัท' },
  { key: 'dept', label: 'หน่วยงาน' },
  { key: 'job_no', label: 'เลขงาน' },
  { key: 'item', label: 'สินค้า' },
  { key: 'status', label: 'สถานะ' },
  { key: 'group', label: 'กลุ่มสินค้า' },
  { key: 'workKind', label: 'ลักษณะงาน' },
  { key: 'brand', label: 'ยี่ห้อ' },
  { key: 'amount_before_vat', label: 'ก่อน VAT', num: true },
  { key: 'amount_total', label: 'รวม VAT', num: true },
  { key: 'amount_net', label: 'สุทธิ', num: true },
];

const AMOUNT_KEY = /amount|total|price|money|baht|vat|net|outstanding/i;

export function exportColumns() {
  return COLUMNS.map((col) => ({ ...col }));
}

export function exportFileName(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return 'ยอดขาย-' + y + '-' + m + '-' + d + '.xlsx';
}

export function filterLine(filters) {
  if (filters == null || filters === '') return 'ตัวกรอง: ทั้งหมด';
  if (typeof filters === 'string') return 'ตัวกรอง: ' + filters.trim();
  if (Array.isArray(filters)) {
    const bits = filters.map((v) => String(v ?? '').trim()).filter(Boolean);
    return 'ตัวกรอง: ' + (bits.join(' · ') || 'ทั้งหมด');
  }
  if (typeof filters === 'object') {
    const bits = Object.entries(filters)
      .filter(([, v]) => v != null && v !== '' && v !== false)
      .map(([k, v]) => k + ' ' + (Array.isArray(v) ? v.map(String).join(', ') : String(v)));
    return 'ตัวกรอง: ' + (bits.join(' · ') || 'ทั้งหมด');
  }
  return 'ตัวกรอง: ทั้งหมด';
}

function numericText(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return String(value);
  }
  const s = String(value ?? '').trim().replace(/^\+/, '').replace(/,/g, '');
  return /^[+-]?\d+(\.\d+)?$/.test(s) ? s : null;
}

function addDecimals(values) {
  const texts = [];
  let places = 0;
  for (const value of values) {
    if (value == null || value === '') continue;
    const text = numericText(value);
    if (!text) continue;
    places = Math.max(places, (text.split('.')[1] || '').length);
    texts.push(text);
  }
  if (!texts.length) return null;
  places = Math.min(places, 6);
  let sum = 0n;
  for (const text of texts) {
    const neg = text.startsWith('-');
    const [whole, dec = ''] = text.replace('-', '').split('.');
    const bi = BigInt(whole + dec.padEnd(places, '0').slice(0, places));
    sum += neg ? -bi : bi;
  }
  const neg = sum < 0n;
  const digits = (neg ? -sum : sum).toString().padStart(places + 1, '0');
  return (neg ? '-' : '') + (places ? digits.slice(0, -places) + '.' + digits.slice(-places) : digits);
}

function classified(row, classify) {
  let extra = {};
  try {
    extra = (typeof classify === 'function' ? classify(row) : row && row.product) || {};
  } catch {
    extra = {};
  }
  return {
    group: extra.group == null ? '' : String(extra.group),
    workKind: extra.workKind == null ? '' : String(extra.workKind),
    brand: extra.brand == null ? '' : String(extra.brand),
  };
}

export function tableRows(rows, classify) {
  const list = Array.isArray(rows) ? rows : [];
  return list.map((row) => ({ ...(row || {}), ...classified(row, classify) }));
}

function totalsMap(totals) {
  if (!totals || typeof totals !== 'object') return { count: null, amounts: {} };
  const amounts = {};
  const source = totals.totals && typeof totals.totals === 'object' ? totals.totals : totals;
  for (const col of COLUMNS) if (col.num && source[col.key] != null) amounts[col.key] = source[col.key];
  const count = Number.isFinite(Number(totals.count)) ? Number(totals.count) : null;
  return { count, amounts };
}

export function workbookRows(rows, filters, totals, classify) {
  const body = tableRows(rows, classify);
  const head = COLUMNS.map((col) => col.label);
  const data = body.map((row) => COLUMNS.map((col) => (col.num ? numericText(row[col.key]) : row[col.key] == null ? '' : String(row[col.key]))));
  const { count, amounts } = totalsMap(totals);
  const total = COLUMNS.map((col, i) => {
    if (i === 0) return 'รวม';
    if (i === 1 && count != null) return String(count) + ' รายการ';
    if (col.num && amounts[col.key] != null) return numericText(amounts[col.key]);
    return '';
  });
  return { filter: filterLine(filters), head, data, total, numeric: COLUMNS.map((col) => !!col.num) };
}

function groupSum(rows, keyOf) {
  const buckets = new Map();
  for (const row of rows) {
    const key = keyOf(row) || 'ไม่ระบุ';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(row.amount_before_vat);
  }
  return [...buckets].map(([label, values]) => ({
    label,
    amount: addDecimals(values),
    count: values.length,
  })).sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0));
}

export function printModel(rows, filters, totals, classify) {
  const body = tableRows(rows, classify);
  const { count, amounts } = totalsMap(totals);
  const cards = [
    { label: 'จำนวนบิล', value: count == null ? '—' : String(count) },
    { label: 'ก่อน VAT', value: amounts.amount_before_vat == null ? '—' : String(amounts.amount_before_vat) },
    { label: 'รวม VAT', value: amounts.amount_total == null ? '—' : String(amounts.amount_total) },
    { label: 'สุทธิ', value: amounts.amount_net == null ? '—' : String(amounts.amount_net) },
  ];
  const years = groupSum(body, (row) => (row.bill_year_be == null || row.bill_year_be === '' ? '' : String(row.bill_year_be)))
    .sort((a, b) => Number(a.label) - Number(b.label));
  return {
    title: 'สรุปยอดขาย',
    filter: filterLine(filters),
    cards,
    years,
    groups: groupSum(body, (row) => row.group).slice(0, 10),
    companies: groupSum(body, (row) => (row.company_code == null ? '' : String(row.company_code))),
  };
}

function xml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colName(index) {
  let n = index + 1, out = '';
  while (n) {
    const m = (n - 1) % 26;
    out = String.fromCharCode(65 + m) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function cellXml(ref, value, numeric) {
  if (numeric && value !== '' && value != null && numericText(value)) {
    return '<c r="' + ref + '" s="1"><v>' + numericText(value) + '</v></c>';
  }
  const text = value == null ? '' : String(value);
  return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xml(text) + '</t></is></c>';
}

function sheetXml(model) {
  const rows = [];
  rows.push('<row r="1">' + cellXml('A1', model.filter, false) + '</row>');
  rows.push('<row r="2">' + model.head.map((label, i) => cellXml(colName(i) + '2', label, false)).join('') + '</row>');
  model.data.forEach((line, r) => {
    const n = r + 3;
    rows.push('<row r="' + n + '">' + line.map((value, i) => cellXml(colName(i) + n, value, model.numeric[i])).join('') + '</row>');
  });
  const last = model.data.length + 3;
  rows.push('<row r="' + last + '">' + model.total.map((value, i) => cellXml(colName(i) + last, value, model.numeric[i] && numericText(value))).join('') + '</row>');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<sheetData>' + rows.join('') + '</sheetData></worksheet>';
}

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u16(n) { return new Uint8Array([n & 255, (n >>> 8) & 255]); }
function u32(n) { return new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]); }

function zipStore(files) {
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.text);
    const crc = crc32(data);
    const local = [u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), name, data];
    const localBytes = concat(local);
    parts.push(localBytes);
    central.push(concat([
      u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name,
    ]));
    offset += localBytes.length;
  }
  const centralBytes = concat(central);
  const end = concat([u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(centralBytes.length), u32(offset), u16(0)]);
  return concat([...parts, centralBytes, end]);
}

function concat(chunks) {
  const size = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

export function workbookBytes(rows, filters, totals, classify) {
  const model = workbookRows(rows, filters, totals, classify);
  const files = [
    {
      name: '[Content_Types].xml',
      text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        + '</Types>',
    },
    {
      name: '_rels/.rels',
      text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        + '</Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        + '<sheets><sheet name="ยอดขาย" sheetId="1" r:id="rId1"/></sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        + '</Relationships>',
    },
    {
      name: 'xl/styles.xml',
      text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
        + '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>'
        + '<borders count="1"><border/></borders>'
        + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        + '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        + '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>'
        + '</styleSheet>',
    },
    { name: 'xl/worksheets/sheet1.xml', text: sheetXml(model) },
  ];
  return zipStore(files);
}
