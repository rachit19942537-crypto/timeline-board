// Buttons the sales register can drop in. The host passes the rows it already filtered.
// mountExportButton(host, api) and mountPrintButton(host, api).
// api = { getRows(), getFilters(), getTotals(), classify(row) }.

import { exportFileName, printModel, workbookBytes } from '../sales-export-data.js';

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
      else if (key === 'hidden') el.hidden = !!value;
      else el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function useStyle() {
  const href = new URL('./sales-tools.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + href + '"]')) {
    document.head.append(h('link', { rel: 'stylesheet', href }));
  }
}

function fit(host) {
  host.style.minWidth = '0';
  host.style.maxWidth = '100%';
}

function readApi(api) {
  const safe = api || {};
  let rows = [];
  try { rows = safe.getRows?.() || []; } catch { rows = []; }
  if (!Array.isArray(rows)) rows = [];
  let filters = null;
  try { filters = safe.getFilters?.(); } catch { filters = null; }
  let totals = null;
  try { totals = safe.getTotals?.(); } catch { totals = null; }
  return { rows, filters, totals, classify: safe.classify };
}

function download(name, bytes) {
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountExportButton(host, api) {
  useStyle();
  const note = h('p', { class: 'st-note', role: 'status' });
  const button = h('button', { type: 'button', class: 'st-primary' }, 'ดาวน์โหลด Excel');
  button.addEventListener('click', () => {
    try {
      const data = readApi(api);
      const name = exportFileName(new Date());
      download(name, workbookBytes(data.rows, data.filters, data.totals, data.classify));
      note.textContent = 'บันทึกไฟล์ ' + name;
    } catch {
      note.textContent = 'สร้างไฟล์ไม่สำเร็จ';
    }
  });
  const bar = h('div', { class: 'st-tools' }, button, note);
  fit(host);
  host.append(bar);
  return () => bar.remove();
}

function money(value) {
  if (value == null || value === '—') return '—';
  const n = Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function table(caption, headers, records) {
  return h('table', {},
    h('caption', {}, caption),
    h('thead', {}, h('tr', {}, headers.map((label, i) => h('th', { class: i ? 'num' : '', scope: 'col' }, label)))),
    h('tbody', {}, records.length
      ? records.map((row) => h('tr', {}, row.map((value, i) => h('td', { class: i ? 'num' : '' }, value))))
      : [h('tr', {}, h('td', { colspan: String(headers.length) }, 'ไม่มีข้อมูล'))]));
}

let sheet;

function printSheet() {
  if (sheet && sheet.isConnected) return sheet;
  sheet = h('section', { class: 'st-sheet', 'aria-hidden': 'true' });
  document.body.append(sheet);
  return sheet;
}

export function mountPrintButton(host, api) {
  useStyle();
  const button = h('button', { type: 'button' }, 'พิมพ์สรุป');
  button.addEventListener('click', () => {
    const data = readApi(api);
    const model = printModel(data.rows, data.filters, data.totals, data.classify);
    const page = printSheet();
    const when = new Date();
    const stamp = when.getFullYear() + '-' + String(when.getMonth() + 1).padStart(2, '0') + '-' + String(when.getDate()).padStart(2, '0');
    page.replaceChildren(
      h('h1', {}, model.title),
      h('p', {}, model.filter),
      h('p', {}, 'วันที่พิมพ์ ' + stamp),
      h('div', { class: 'st-cards' }, model.cards.map((card) => h('div', {}, h('span', {}, card.label), h('b', {}, card.label === 'จำนวนบิล' ? card.value : money(card.value))))),
      table('ยอดก่อน VAT ตามปี', ['ปี', 'ก่อน VAT', 'บิล'], model.years.map((row) => [row.label, money(row.amount), String(row.count)])),
      table('10 กลุ่มสินค้าที่มียอดสูงสุด', ['กลุ่มสินค้า', 'ก่อน VAT', 'บิล'], model.groups.map((row) => [row.label, money(row.amount), String(row.count)])),
      table('ตามบริษัท', ['บริษัท', 'ก่อน VAT', 'บิล'], model.companies.map((row) => [row.label, money(row.amount), String(row.count)])),
    );
    document.body.classList.add('st-printing');
    if (window.__ST_NOPRINT) return;
    const done = () => document.body.classList.remove('st-printing');
    window.addEventListener('afterprint', done, { once: true });
    window.print();
    setTimeout(done, 1500);
  });
  fit(host);
  host.classList.add('st-tools');
  host.append(button);
  return () => {
    button.remove();
    document.body.classList.remove('st-printing');
  };
}
