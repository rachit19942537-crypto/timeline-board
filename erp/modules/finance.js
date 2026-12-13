import { cardPeek } from '../card-peek.js';
import { mountIncomeRegister } from './income-register.js';
import { mountGuarantees } from './guarantees.js';
import { mountCompanyCosts } from './company-costs.js';
import { overviewPeriod, periodChip, overviewChip } from '../overview-period.js';
import { monthlyFinance, agingIndex } from '../exec-data.js';
import { chartSlot, labelResponsiveTables } from './module-layout.js';
import { routeAllowed } from '../nav.js';
import { MILESTONES_ON } from '../features.js';
// Finance module: invoices, receipts & receivables, expenses, profit report. Owner: Claude 1.
// Money rules (ERP-DEV.md): invoices are saved only through erp_save_document (totals come from the database),
// receipts are plain rows (a database trigger keeps invoice.paid_amount / status), this module keeps the
// milestone status in step (invoiced when issued, paid when fully paid, back when voided / receipt removed).
import {
  icon, sb, user, can, h, toast, confirmBox, pageHeader, dataTable, openForm, itemsEditor, lookup, nextDocNo,
  company, printDoc, fmt, statusBadge, dbError, round2, esc, loadingBox, emptyBox, saveDocument, setLeaveGuard, formDraft,
} from '../core.js';

/* ============================================================ constants */
const INV_STATUS = {
  draft: ['ฉบับร่าง', 'gray'], issued: ['ออกแล้ว', 'blue'], partial: ['ชำระบางส่วน', 'amber'],
  paid: ['ชำระครบ', 'green'], void: ['ยกเลิก', 'red'],
};
const MS_STATUS = {
  pending: ['รอดำเนินการ', 'gray'], delivered: ['ส่งมอบแล้ว', 'blue'], invoiced: ['วางบิลแล้ว', 'amber'], paid: ['รับเงินแล้ว', 'green'],
};
const PROJECT_STATUS = {
  planning: ['เสนอราคา', 'gray'], active: ['ได้รับงาน', 'blue'], on_hold: ['พักไว้', 'amber'],
  done: ['ปิดงาน', 'green'], cancelled: ['ยกเลิก', 'red'],
};
const METHOD = { transfer: 'โอนเงิน', cheque: 'เช็ค', cash: 'เงินสด', other: 'อื่น ๆ' };
const METHOD_OPTIONS = Object.entries(METHOD).map(([value, label]) => ({ value, label }));
const WHT_RATES = [0, 1, 3, 5];
const OPEN = ['issued', 'partial'];              // invoices that still wait for money
const BILLED = ['issued', 'partial', 'paid'];    // invoices that count as revenue
const LIST_LIMIT = 500;
const EXPENSE_CATEGORIES = [
  'ทั่วไป', 'ค่าเดินทาง', 'ค่าที่พัก', 'ค่าน้ำมัน/ยานพาหนะ', 'ค่าแรง/ค่าจ้าง', 'ค่าวัสดุอุปกรณ์', 'ค่าขนส่ง',
  'ค่าเช่า', 'ค่าสาธารณูปโภค', 'ค่าธรรมเนียม/ภาษี', 'ค่าซ่อมบำรุง', 'ค่าการตลาด', 'เงินเดือน', 'อื่น ๆ',
];
const BUCKETS = [
  { id: 'current', label: 'ยังไม่ครบกำหนด', color: 'green' },
  { id: 'd30', label: 'เกิน 1–30 วัน', color: 'amber' },
  { id: 'd60', label: 'เกิน 31–60 วัน', color: 'amber' },
  { id: 'd90', label: 'เกิน 61–90 วัน', color: 'red' },
  { id: 'd90p', label: 'เกิน 90 วัน', color: 'red' },
  { id: 'undated', label: 'ไม่กำหนดวันครบ', color: 'gray' },
];
const BUCKET_BADGE = Object.fromEntries(BUCKETS.map((b) => [b.id, [b.label, b.color]]));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Company ids fixed by migration 0007. Document numbers repeat across these issuers.
const ISSUER_CODES = new Map([[1, 'SEI'], [2, 'BDS'], [3, 'SH'], [4, 'SWE']]);
export function issuerCode(id) { return ISSUER_CODES.get(Number(id)) || '—'; }
export function issuerBadge(id) {
  return h('span', { class: 'badge gray', title: 'บริษัทผู้ออกเอกสาร' }, issuerCode(id));
}
export function moneyOrDash(value) {
  if (value == null || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? fmt.money(n) : '—';
}
function companyOptions() {
  return [{ value: '', label: 'ทุกบริษัท' }, ...[...ISSUER_CODES].map(([id, label]) => ({ value: String(id), label }))];
}
function docWithIssuer(docNo, companyId) {
  return h('span', { class: 'num nowrap' }, issuerBadge(companyId), ' ', docNo || '—');
}

function scaledInteger(value, decimalPlaces = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0n;
  return BigInt(Math.round(Number(n.toFixed(decimalPlaces)) * (10 ** decimalPlaces)));
}
function roundRatio(numerator, denominator) {
  if (denominator === 0n) return 0n;
  if (numerator < 0n) return -roundRatio(-numerator, denominator);
  return (2n * numerator + denominator) / (2n * denominator);
}

/**
 * Lines for an invoice created from a quotation.
 * Preserve stored line prices where possible and reconcile rounding to the quotation's total.
 * Inclusive converts stored (VAT-included) amounts back to an exclusive base so VAT is not added twice.
 * None copies the amounts and forces the invoice VAT rate to 0.
 */
export function invoiceItemsFromQuotation(quote, items) {
  const mode = quote?.vat_mode === 'inclusive' ? 'inclusive' : quote?.vat_mode === 'none' ? 'none' : 'exclusive';
  if (!items?.length) throw new Error('ใบเสนอราคานี้ไม่มีรายการ');
  const doc = quote.doc_no || '';
  const label = (item) => text(item.description) || 'รายการตามใบเสนอราคา ' + doc;
  if (quote.total == null || !Number.isFinite(Number(quote.total))) throw new Error('ใบเสนอราคานี้ไม่มียอดรวมที่ใช้สร้างใบแจ้งหนี้ได้');
  const vatRate = mode === 'none' ? 0 : num(quote.vat_rate);
  const vat = scaledInteger(vatRate);
  const divisor = 10_000n + vat;
  const total = scaledInteger(quote.total);
  const grand = (base) => base + roundRatio(base * vat, 10_000n);
  const stored = quote.subtotal == null ? null : scaledInteger(quote.subtotal);
  const closest = roundRatio(total * 10_000n, divisor);
  const base = stored !== null && grand(stored) === total ? stored : closest;
  if (base < 0n || grand(base) !== total) {
    throw new Error('ยอดใบเสนอราคาแปลงเป็น VAT แบบบวกเพิ่มที่อัตราเดิมให้ตรงถึงสตางค์ไม่ได้ กรุณาตรวจสอบยอดกับฝ่ายการเงิน');
  }
  const exclusive = (amount) => mode === 'inclusive' ? roundRatio(amount * 10_000n, divisor) : amount;
  const amounts = items.map((item) => ({
    ...item,
    cents: exclusive(item.amount != null && item.amount !== '' ? scaledInteger(item.amount)
      : roundRatio(scaledInteger(item.qty, 3) * scaledInteger(item.unit_price), 1000n)),
  }));
  const lastBillable = amounts.findLast((item) => item.cents > 0n) || amounts.findLast((item) => item.cents !== 0n) || amounts.at(-1);
  const discount = num(quote.discount);
  if (discount > 0) amounts.push({ description: 'ส่วนลดตามใบเสนอราคา ' + doc, qty: 1, unit: '', cents: -exclusive(scaledInteger(discount)) });
  const remainder = base - amounts.reduce((sum, item) => sum + item.cents, 0n);
  // Rounding each extension and the aggregate can differ by at most half a cent per rounding.
  const roundingLimit = BigInt(Math.floor((amounts.length + 1) / 2));
  if (remainder < -roundingLimit || remainder > roundingLimit) {
    throw new Error('ยอดรายการกับยอดรวมใบเสนอราคาต่างกันเกินส่วนต่างจากการปัดเศษ กรุณาตรวจต้นฉบับก่อนออกใบแจ้งหนี้');
  }
  lastBillable.cents += remainder;
  const converted = amounts.map((item) => {
    const originalQty = scaledInteger(item.qty, 3);
    const qty = originalQty < 0n ? -originalQty : originalQty;
    const originalPrice = scaledInteger(item.unit_price);
    const keepPrice = mode !== 'inclusive' && roundRatio(qty * originalPrice, 1000n) === item.cents;
    const price = keepPrice ? originalPrice : qty ? roundRatio(item.cents * 1000n, qty) : 0n;
    const description = label(item);
    if (roundRatio(qty * price, 1000n) === item.cents && price >= -99_999_999_900n && price <= 99_999_999_900n) {
      return { description, qty: Number(qty) / 1000, unit: item.unit || '', unit_price: Number(price) / 100 };
    }
    if (item.cents < -99_999_999_900n || item.cents > 99_999_999_900n) throw new Error('ยอดต่อรายการหลังแปลงภาษีเกินวงเงินของใบแจ้งหนี้');
    const qtyLabel = Number.isFinite(Number(item.qty)) ? Number(item.qty).toFixed(3) : '';
    return {
      description: description + (qtyLabel ? ' (' + qtyLabel + (item.unit ? ' ' + item.unit : '') + ')' : ''),
      qty: 1, unit: 'รายการ', unit_price: Number(item.cents) / 100,
    };
  });
  return { items: converted, vatRate };
}

/* ============================================================ small helpers */
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const sumBy = (rows, f) => round2(rows.reduce((s, r) => s + num(f(r)), 0));
function uuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
const text = (v) => String(v ?? '').trim();

/** Await a Supabase query; throw its error so one try/catch per action can show it. */
async function run(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

/**
 * Insert a row under an id chosen when the form opened. If an earlier try did reach the database (the answer was
 * lost on the way back), the same row is updated instead, so pressing save again never creates a second row.
 */
async function insertOnce(table, id, rec, patch) {
  const { data, error } = await sb.from(table).insert({ ...rec, id }).select('id').maybeSingle();
  if (!error && data) return data.id;
  if (error && error.code !== '23505') throw error;
  const up = await run(sb.from(table).update(patch).eq('id', id).select('id'));
  if (!up.length) throw error || new Error('บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
  return id;
}

/** Load every row of a query in pages of 1000 (reports). `make` must return a fresh, stably ordered query. */
async function fetchAll(make, max = 20000) {
  const out = [];
  for (let from = 0; from < max; from += 1000) {
    const rows = await run(make().range(from, from + 999));
    out.push(...(rows || []));
    if (!rows || rows.length < 1000) break;
  }
  return out;
}

/** Sum cash by project. Invoice paid_amount includes withholding, and received_net removes VAT instead. */
export async function projectCashReceipts(projectId) {
  const rows = await fetchAll(() => {
    const receipts = sb.from('erp_receipts').select('amount,invoice:erp_invoices!inner(project_id)')
      .in('invoice.status', BILLED).order('id');
    return projectId ? receipts.eq('invoice.project_id', projectId) : receipts.not('invoice.project_id', 'is', null);
  }, Infinity);
  const centsByProject = new Map();
  for (const row of rows) {
    const id = row.invoice.project_id;
    const cents = Math.round(num(row.amount) * 100);
    centsByProject.set(id, (centsByProject.get(id) ?? 0) + cents);
  }
  return new Map([...centsByProject].map(([id, cents]) => [id, cents / 100]));
}

function addDays(ymd, days) {
  const t = new Date(ymd + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}
/** Whole days from b to a (a − b). */
const dayDiff = (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
const monthLabel = (ym) => fmt.date(ym + '-01').replace(/^\d+\s/, '');
const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
function recentMonths(count) {
  const [y, m] = fmt.today().split('-').map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
}

/** Percentage of a 2-decimal amount, rounded half away from zero like the database's round(numeric, 2). */
function pct(base, rate) {
  const cents = Math.round(Math.abs(num(base)) * 100) * Math.round(num(rate) * 100) / 10000;
  return Math.sign(num(base)) * Math.round(cents) / 100 || 0;
}
/** Same formulas as erp_save_document: subtotal = Σ amount, VAT and WHT on the subtotal, total = subtotal + VAT. */
function calcTotals(items, vatRate, whtRate) {
  const subtotal = sumBy(items, (i) => i.amount);
  const vat_amount = pct(subtotal, vatRate);
  const wht_amount = pct(subtotal, whtRate);
  const total = round2(subtotal + vat_amount);
  return { subtotal, vat_amount, wht_amount, total, net: round2(total - wht_amount) };
}
/** Lines exactly as the database will store them: qty 3 decimals, price 2 decimals, amount = round(qty × price, 2). */
function cleanLines(items) {
  return (items || []).map((it) => {
    const qty = Math.round(num(it.qty) * 1000) / 1000;
    const unit_price = round2(it.unit_price);
    return { description: text(it.description), qty, unit: text(it.unit), unit_price, amount: Number(roundRatio(scaledInteger(qty, 3) * scaledInteger(unit_price), 1000n)) / 100 };
  });
}

const TH_DIGIT = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const TH_PLACE = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
function thaiGroup(digits) {
  const s = digits.replace(/^0+/, '');
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const d = Number(s[i]), place = s.length - i - 1;
    if (!d) continue;
    if (place === 0 && d === 1 && s.length > 1) out += 'เอ็ด';
    else if (place === 1 && d === 2) out += 'ยี่สิบ';
    else if (place === 1 && d === 1) out += 'สิบ';
    else out += TH_DIGIT[d] + TH_PLACE[place];
  }
  return out;
}
function thaiInteger(s) {
  if (s.length <= 6) return thaiGroup(s);
  return thaiInteger(s.slice(0, -6)) + 'ล้าน' + thaiGroup(s.slice(-6));
}
/** 1000 → 'หนึ่งพันบาทถ้วน', 1234.5 → 'หนึ่งพันสองร้อยสามสิบสี่บาทห้าสิบสตางค์'. */
export function bahtText(value) {
  const cents = Math.round(Math.abs(num(value)) * 100);
  const baht = Math.floor(cents / 100), satang = cents % 100;
  if (!baht && !satang) return 'ศูนย์บาทถ้วน';
  return (num(value) < 0 ? 'ลบ' : '') + (baht ? thaiInteger(String(baht)) + 'บาท' : '') + (satang ? thaiGroup(String(satang)) + 'สตางค์' : 'ถ้วน');
}

function invoiceTotalWords(total) {
  return h('div', { class: 'muted fin-note right', style: 'grid-column:1/-1;overflow-wrap:anywhere' }, `(${bahtText(total)})`);
}

/** CSV download, UTF-8 with BOM so Excel shows Thai. rows: array of arrays (first row = header). */
function downloadCsv(filename, rows) {
  const cell = (v) => {
    if (v == null) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   // keep Excel from running text as a formula
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const body = '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: filename, style: 'display:none' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

let cssReady = false;
function ensureCss() {
  if (cssReady || document.querySelector('link[data-erp-finance]')) { cssReady = true; return; }
  document.head.append(h('link', { rel: 'stylesheet', href: new URL('./finance.css', import.meta.url).href, 'data-erp-finance': '1' }));
  cssReady = true;
}

const mqNarrow = window.matchMedia('(max-width: 900px)');

/**
 * Page wrapper. `fn(el, ctx, scope)` may be async; errors while loading show a retry card (never an uncaught error).
 * scope.live(v) throws a silent "stale" marker when the user already left the page, so late answers are dropped.
 */
const STALE = Symbol('stale');
function page(fn) {
  return function mount(el, ctx) {
    ensureCss();
    el.classList.add('fin-page');
    const scope = {
      alive: true, off: [],
      live(v) { if (!scope.alive) throw STALE; return v; },
      onNarrowChange(f) {
        const g = () => { if (scope.alive) f(mqNarrow.matches); };
        mqNarrow.addEventListener('change', g);
        scope.off.push(() => mqNarrow.removeEventListener('change', g));
      },
    };
    const start = () => {
      let p;
      try { p = fn(el, ctx, scope); } catch (e) { p = Promise.reject(e); }
      Promise.resolve(p).catch((e) => {
        if (e === STALE || !scope.alive) return;
        el.replaceChildren();
        pageHeader(el, { title: 'การเงิน' });
        el.append(h('div', { class: 'card empty' },
          h('div', { class: 'big' }, icon('alert')), h('div', { class: 't' }, 'โหลดข้อมูลไม่สำเร็จ'), h('div', null, dbError(e)),
          h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { el.replaceChildren(); start(); } }, 'ลองใหม่'))));
      });
    };
    scope.off.push(labelResponsiveTables(el));
    start();
    return () => { scope.alive = false; for (const f of scope.off.splice(0)) { try { f(); } catch { /* ignore */ } } };
  };
}

/** Run a user action; show the Thai error and never throw. Returns the action's result or undefined. */
async function attempt(fn, btn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (e) { if (e !== STALE) toast(dbError(e), 'err'); return undefined; } finally { if (btn) btn.disabled = false; }
}

function selectEl(options, value, attrs) {
  const s = h('select', { class: 'input', ...(attrs || {}) }, options.map((o) => h('option', { value: String(o.value) }, o.label)));
  s.value = value == null ? '' : String(value);
  if (s.selectedIndex < 0) s.selectedIndex = 0;
  return s;
}
let fieldSeq = 0;
function field(label, input, { required = false, full = false, help = '' } = {}) {
  const id = input.id || (input.id = 'fin-f' + (++fieldSeq));
  return h('div', { class: 'field' + (full ? ' full' : '') },
    h('label', { for: id }, label, required ? h('span', { class: 'req' }, '*') : null), input,
    help ? h('div', { class: 'help' }, help) : null);
}
function statCard({ label, value, detail, tone, onClick, active, source = [], field }) {
  const kids = [h('div', { class: 'k' }, label), h('div', { class: 'v' + (tone ? ' fin-' + tone : '') }, value), h('div', { class: 'd' }, detail || ' ')];
  const card = onClick
    ? h('button', { class: 'card stat fin-stat' + (active ? ' active' : ''), type: 'button', onclick: onClick, 'aria-pressed': active ? 'true' : 'false' }, kids)
    : h('div', { class: 'card stat fin-stat' }, kids);
  if (value === '…') return card;
  return cardPeek(card,()=>({ title:label,value,detail,original:!!onClick,
    rows:source.map(r=>[r.doc_no || r.description || r.name || r.code || (r.ym && monthLabel(r.ym)) || (r.doc_date ? fmt.date(r.doc_date) : 'รายการ'),
      field && r[field] != null ? fmt.money(r[field])+' บาท' : r.doc_date ? fmt.date(r.doc_date) : ''])
  }));
}
function tabBar(items, active, onPick) {
  return h('div', { class: 'tabs fin-tabs', role: 'tablist' }, items.map(([id, label]) =>
    h('button', { class: 'tab fin-tab' + (id === active ? ' active' : ''), type: 'button', role: 'tab', 'aria-selected': id === active ? 'true' : 'false', onclick: () => { if (id !== active) onPick(id); } }, label)));
}
const sub = (...kids) => h('div', { class: 'fin-sub' }, kids);
const moneyCell = (v, cls) => h('span', { class: cls || '' }, fmt.money(v));
const signClass = (v) => (num(v) < 0 ? 'fin-neg' : num(v) > 0 ? 'fin-pos' : '');

/* ============================================================ shared data operations */
const ISSUER_FIELDS = 'id,code,name,name_en,address,phone,email,tax_id';
function issuerDetails(row) {
  return row && h('div', null, h('strong', null, row.name || row.code),
    row.address && sub(row.address), row.tax_id && sub('เลขประจำตัวผู้เสียภาษี ' + row.tax_id));
}
const INV_FULL = `*, issuer:erp_company(${ISSUER_FIELDS}), customer:erp_customers(id,name,tax_id,address,contact_name,phone), project:erp_projects(id,code,name,company_id), ${MILESTONES_ON ? 'milestone:erp_milestones(id,seq,title,status,delivered_date), ' : ''}quotation:erp_quotations(id,doc_no,company_id,deleted_at)`;

async function loadInvoice(id) {
  const [inv, items, receipts] = await Promise.all([
    run(sb.from('erp_invoices').select(INV_FULL).eq('id', id).maybeSingle()),
    run(sb.from('erp_invoice_items').select('line_no,description,qty,unit,unit_price,amount').eq('invoice_id', id).order('line_no')),
    run(sb.from('erp_receipts').select(`*,issuer:erp_company(${ISSUER_FIELDS})`).eq('invoice_id', id).order('doc_date').order('doc_no')),
  ]);
  return { inv, items: items || [], receipts: receipts || [] };
}

/** Status a milestone should have, given the invoices that point at it (null = leave it alone). */
async function milestoneTarget(milestoneId) {
  if (!MILESTONES_ON || !milestoneId) return null;
  const [ms, invs] = await Promise.all([
    run(sb.from('erp_milestones').select('id,status,delivered_date').eq('id', milestoneId).maybeSingle()),
    run(sb.from('erp_invoices').select('status').eq('milestone_id', milestoneId).in('status', BILLED)),
  ]);
  if (!ms) return null;
  let next = ms.status;
  if (!invs.length) { if (ms.status === 'invoiced' || ms.status === 'paid') next = ms.delivered_date ? 'delivered' : 'pending'; }
  else next = invs.every((i) => i.status === 'paid') ? 'paid' : 'invoiced';
  return next === ms.status ? null : next;
}
/** Bring the milestone in step with its invoices: invoiced when one is issued, paid when all are paid, back otherwise. */
async function syncMilestone(milestoneId) {
  if (!MILESTONES_ON || !milestoneId) return;
  const next = await milestoneTarget(milestoneId);
  if (!next) return;
  const rows = await run(sb.from('erp_milestones').update({ status: next }).eq('id', milestoneId).select('id'));
  if (!rows.length) throw new Error('ปรับสถานะงวดงานไม่สำเร็จ (ไม่มีสิทธิ์แก้ไขงวดงาน)');
}
/** After a status / receipt change: sync the milestone, but report a failure softly (the money part is already saved). */
async function syncMilestoneSoft(milestoneId) {
  if (!MILESTONES_ON || !milestoneId) return;
  try { await syncMilestone(milestoneId); } catch (e) {
    toast('บันทึกแล้ว แต่ปรับสถานะงวดงานของโครงการไม่สำเร็จ: ' + dbError(e) + ' — เปิดใบแจ้งหนี้แล้วกด "ปรับสถานะงวดงาน" ได้ภายหลัง', 'err');
  }
}

/** Fresh numbers for a receipt on this invoice (excluding the receipt being edited). */
async function receiptContext(invoiceId, excludeReceiptId) {
  const [inv, recs] = await Promise.all([
    run(sb.from('erp_invoices').select(`id,company_id,doc_no,doc_date,status,total,wht_amount,paid_amount,milestone_id,issuer:erp_company(${ISSUER_FIELDS}),customer:erp_customers(name)`).eq('id', invoiceId).single()),
    run(sb.from('erp_receipts').select('id,amount,wht_amount').eq('invoice_id', invoiceId)),
  ]);
  const others = recs.filter((r) => r.id !== excludeReceiptId);
  const paidOther = sumBy(others, (r) => num(r.amount) + num(r.wht_amount));
  const whtOther = sumBy(others, (r) => r.wht_amount);
  const outstanding = Math.max(0, round2(num(inv.total) - paidOther));
  const whtLeft = Math.min(outstanding, Math.max(0, round2(num(inv.wht_amount) - whtOther)));
  return { inv, paidOther, outstanding, whtLeft, whtOther };
}

/**
 * Record (or edit) a receipt. Resolves true when something was saved.
 * The database trigger updates invoice.paid_amount / status; here we validate first, save, then sync the milestone.
 */
async function receiptForm(invoiceId, receipt) {
  if (!can('write')) return false;
  let info;
  try { info = await receiptContext(invoiceId, receipt?.id); } catch (e) { toast(dbError(e), 'err'); return false; }
  const { inv } = info;
  const receiptIssuer = receipt ? receipt.issuer : inv.issuer;
  if (!receipt && !OPEN.includes(inv.status)) {
    toast(inv.status === 'paid' ? 'ใบแจ้งหนี้นี้ชำระครบแล้ว' : 'รับชำระได้เฉพาะใบแจ้งหนี้ที่ออกแล้ว', 'info');
    return false;
  }
  const state = { id: receipt?.id || null, newId: receipt ? null : uuid(), docNo: receipt?.doc_no || null, touched: false };
  const full = () => ({ amount: round2(info.outstanding - info.whtLeft), wht_amount: info.whtLeft });
  const saved = await openForm({
    title: receipt ? `แก้ไขใบรับชำระ ${issuerCode(receipt?.company_id ?? inv.company_id)} ${receipt.doc_no}` : `รับชำระเงิน · ${issuerCode(inv.company_id)} ${inv.doc_no}`,
    submitText: receipt ? 'บันทึกการแก้ไข' : 'บันทึกรับชำระ',
    values: receipt
      ? { doc_date: receipt.doc_date, method: receipt.method, amount: num(receipt.amount), wht_amount: num(receipt.wht_amount), bank_ref: receipt.bank_ref || '', note: receipt.note || '' }
      : { doc_date: fmt.today(), method: 'transfer', ...full(), bank_ref: '', note: '' },
    fields: [
      { key: 'doc_date', label: 'วันที่รับชำระ', type: 'date', required: true },
      { key: 'method', label: 'วิธีชำระ', type: 'select', required: true, options: METHOD_OPTIONS },
      { key: 'amount', label: 'เงินที่ได้รับจริง (บาท)', type: 'money', required: true, min: 0, help: 'ยอดที่เข้าบัญชี / รับเป็นเงินสดหรือเช็ค' },
      { key: 'wht_amount', label: 'ภาษีที่ลูกค้าหัก ณ ที่จ่าย (บาท)', type: 'money', min: 0, help: 'ตามหนังสือรับรองการหักภาษี (ถ้ามี)' },
      { key: 'bank_ref', label: 'เลขอ้างอิงธนาคาร / เลขที่เช็ค', type: 'text', maxlength: 100, full: true },
      { key: 'note', label: 'หมายเหตุ', type: 'textarea', maxlength: 1000 },
    ],
    extra(host, api) {
      const live = h('div', { class: 'fin-live' });
      const draw = () => {
        const v = api.getValues();
        const applied = round2(num(v.amount) + num(v.wht_amount));
        const left = round2(info.outstanding - applied);
        const excess = round2(info.whtOther + num(v.wht_amount) - num(info.inv.wht_amount));
        live.replaceChildren(
          h('span', null, 'ตัดชำระครั้งนี้ ', h('b', null, fmt.money(applied)), ' บาท'),
          left < 0
            ? h('span', { class: 'fin-neg' }, `เกินยอดค้างชำระ ${fmt.money(-left)} บาท`)
            : excess > 0 ? h('span', { class: 'fin-neg' }, `ภาษีหักสะสมเกินยอดตามบิล ${fmt.money(excess)} บาท ต้องยืนยันก่อนบันทึก`)
            : h('span', { class: left === 0 ? 'fin-pos' : 'muted' }, left === 0 ? 'ชำระครบพอดี' : `คงค้างหลังรับ ${fmt.money(left)} บาท`));
      };
      host.append(h('div', { class: 'fin-box' },
        h('dl', { class: 'kv' },
          h('dt', null, 'ลูกค้า'), h('dd', null, inv.customer?.name || '—'),
          h('dt', null, 'บริษัทผู้ออก'), h('dd', null, issuerDetails(receiptIssuer)),
          h('dt', null, 'ยอดใบแจ้งหนี้ (รวม VAT)'), h('dd', null, fmt.money(inv.total)),
          h('dt', null, receipt ? 'ชำระแล้ว (รายการอื่น)' : 'ชำระแล้ว'), h('dd', null, fmt.money(info.paidOther)),
          h('dt', null, 'ค้างชำระ'), h('dd', null, h('b', null, fmt.money(info.outstanding)), num(inv.wht_amount) ? h('span', { class: 'muted' }, `  (ภาษีหัก ณ ที่จ่ายตามใบแจ้งหนี้ ${fmt.money(inv.wht_amount)})`) : null)),
        h('div', { class: 'row', style: 'margin-top:10px' }, live, h('span', { class: 'spacer' }),
          h('button', { class: 'btn small', type: 'button', onclick: () => { const f = full(); api.setValue('amount', f.amount); api.setValue('wht_amount', f.wht_amount); api.markDirty?.(); draw(); } }, 'ใส่ยอดค้างทั้งหมด'))));
      api.onChange(draw);
      draw();
    },
    async onSubmit(v) {
      const amount = round2(v.amount), wht = round2(v.wht_amount);
      if (amount < 0 || wht < 0) throw new Error('จำนวนเงินต้องไม่ติดลบ');
      if (round2(amount + wht) <= 0) throw new Error('กรุณากรอกจำนวนเงินที่ได้รับ');
      info = await receiptContext(invoiceId, state.id || state.newId);   // fresh numbers (not counting this receipt if an earlier try did get through): someone else may have recorded a receipt meanwhile
      if (!BILLED.includes(info.inv.status)) throw new Error('ใบแจ้งหนี้นี้ยังไม่ออกหรือถูกยกเลิก จึงรับชำระไม่ได้');
      if (round2(amount + wht) > info.outstanding) {
        throw new Error(`ยอดตัดชำระ ${fmt.money(amount + wht)} บาท เกินยอดค้างชำระ ${fmt.money(info.outstanding)} บาท`);
      }
      const cumulative = round2(info.whtOther + wht);
      const excess = round2(cumulative - num(info.inv.wht_amount));
      if (excess > 0) {
        const confirmed = await confirmBox(
          `ภาษีหัก ณ ที่จ่ายสะสม ${fmt.money(cumulative)} บาท สูงกว่ายอดตามใบแจ้งหนี้ ${fmt.money(info.inv.wht_amount)} บาท อยู่ ${fmt.money(excess)} บาท ต้องการบันทึกยอดนี้หรือไม่?`,
          { title: 'ตรวจยอดภาษีหัก ณ ที่จ่าย', okText: 'ยืนยันยอดภาษีส่วนเกิน', cancelText: 'กลับไปแก้ไข', danger: true });
        if (!confirmed) throw new Error('ยังไม่ได้บันทึก กรุณาตรวจสอบยอดภาษีที่ลูกค้าหัก');
      }
      const row = { doc_date: v.doc_date, amount, wht_amount: wht, method: v.method, bank_ref: text(v.bank_ref), note: text(v.note) };
      if (!state.id) {
        if (!state.docNo) state.docNo = await nextDocNo('RC');   // kept for a retry, so a failed save does not burn two numbers
        state.id = await insertOnce('erp_receipts', state.newId, { ...row, doc_no: state.docNo, invoice_id: invoiceId }, row);
      } else {
        const up = await run(sb.from('erp_receipts').update(row).eq('id', state.id).select('id'));
        if (!up.length) throw new Error('แก้ไขไม่ได้: ไม่พบใบรับชำระนี้ หรือคุณไม่มีสิทธิ์');
      }
      state.touched = true;
    },
  });
  if (!saved && !state.touched) return false;
  await syncMilestoneSoft(inv.milestone_id);
  if (saved) toast(receipt ? `แก้ไขใบรับชำระ ${state.docNo} แล้ว` : `บันทึกรับชำระ ${state.docNo} แล้ว`);
  return true;
}

async function deleteReceipt(receipt, invoiceDocNo, milestoneId) {
  if (!can('delete')) return false;
  const ok = await confirmBox(
    `ลบใบรับชำระ ${receipt.doc_no} จำนวน ${fmt.money(num(receipt.amount) + num(receipt.wht_amount))} บาท?\nยอดชำระของใบแจ้งหนี้ ${invoiceDocNo || ''} จะถูกคำนวณใหม่`,
    { okText: 'ลบใบรับชำระ', danger: true });
  if (!ok) return false;
  try {
    const gone = await run(sb.from('erp_receipts').delete().eq('id', receipt.id).select('id'));
    if (!gone.length) throw new Error('ลบไม่ได้: ไม่พบใบรับชำระนี้ หรือคุณไม่มีสิทธิ์ลบ');
  } catch (e) { toast(dbError(e), 'err'); return false; }
  await syncMilestoneSoft(milestoneId);
  toast(`ลบใบรับชำระ ${receipt.doc_no} แล้ว`);
  return true;
}

/* ============================================================ printing */
const PRINT_EXTRA_CSS = `
table.doc th.right { text-align: right; } table.doc th.center { text-align: center; }
table.doc td.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.fin-copy { text-align: right; font-size: 13px; color: #555; margin: -8px 0 8px; }
.fin-stamp { display: inline-block; border: 2px solid #b91c1c; color: #b91c1c; font-weight: 700; padding: 2px 12px; border-radius: 6px; margin-bottom: 8px; }
.fin-kv { width: 100%; } .fin-kv td { padding: 1px 0; vertical-align: top; } .fin-kv td:first-child { color: #555; width: 42%; }
.fin-bottom { display: grid; grid-template-columns: 1fr 46%; gap: 16px; align-items: start; margin-top: 10px; break-inside: avoid; }
.fin-bottom .totals { width: 100%; margin: 0; }
.fin-words { border: 1px solid #d5dcec; border-radius: 6px; padding: 7px 10px; background: #f6f8ff; }
.fin-words .k { color: #555; font-size: 13px; }
.fin-pre { white-space: pre-line; }
`;
const kvRow = (k, v) => (v ? `<tr><td>${esc(k)}</td><td>${v}</td></tr>` : '');

function customerBoxHtml(c) {
  return `<div class="box"><div class="k">ลูกค้า</div><div><b>${esc(c?.name || '—')}</b></div>
${c?.address ? `<div class="fin-pre">${esc(c.address)}</div>` : ''}
<div>เลขประจำตัวผู้เสียภาษี ${esc(c?.tax_id || '—')}</div>
${c?.contact_name || c?.phone ? `<div class="muted">ผู้ติดต่อ ${esc([c.contact_name, c.phone].filter(Boolean).join('  โทร. '))}</div>` : ''}</div>`;
}

function invoicePrintHtml(inv, items, { copyLabel }) {
  const rows = items.map((it, i) => `<tr><td class="center">${i + 1}</td><td class="fin-pre">${esc(it.description)}</td>
<td class="num">${esc(fmt.num(it.qty, 3))}</td><td>${esc(it.unit || '')}</td><td class="num">${esc(fmt.money(it.unit_price))}</td><td class="num">${esc(fmt.money(it.amount))}</td></tr>`).join('');
  const wht = num(inv.wht_amount);
  const stamp = inv.status === 'draft' ? 'ฉบับร่าง — ยังไม่ได้ออกเอกสาร' : inv.status === 'void' ? 'ยกเลิก' : '';
  return `<style>${PRINT_EXTRA_CSS}</style>
<div class="fin-copy">${esc(copyLabel || '')}</div>
${stamp ? `<div class="fin-stamp">${esc(stamp)}</div>` : ''}
<div class="meta">
${customerBoxHtml(inv.customer)}
<div class="box"><table class="fin-kv">
${kvRow('เลขที่', `<b>${esc(inv.doc_no)}</b>`)}
${kvRow('วันที่', esc(fmt.date(inv.doc_date)))}
${kvRow('ครบกำหนดชำระ', inv.due_date ? esc(fmt.date(inv.due_date)) : '')}
${kvRow('โครงการ', inv.project ? esc(`${inv.project.code} ${inv.project.name}`) : '')}
${MILESTONES_ON ? kvRow('งวดงาน', inv.milestone ? esc(`งวดที่ ${inv.milestone.seq} ${inv.milestone.title}`) : '') : ''}
${kvRow('บริษัท', esc(issuerCode(inv.company_id)))}
${kvRow('อ้างอิงใบเสนอราคา', inv.quotation && !inv.quotation.deleted_at ? esc(issuerCode(inv.quotation.company_id) + ' ' + inv.quotation.doc_no) : '')}
</table></div></div>
<table class="doc"><thead><tr><th class="center" style="width:44px">ลำดับ</th><th>รายการ</th><th class="right" style="width:74px">จำนวน</th>
<th style="width:62px">หน่วย</th><th class="right" style="width:104px">ราคา/หน่วย</th><th class="right" style="width:116px">จำนวนเงิน (บาท)</th></tr></thead>
<tbody>${rows || '<tr><td colspan="6" class="center muted">ไม่มีรายการ</td></tr>'}</tbody></table>
<div class="fin-bottom"><div>
${text(inv.note) ? `<div class="note"><span class="muted">หมายเหตุ:</span> ${esc(inv.note)}</div>` : ''}
</div>
<table class="totals">
<tr><td>รวมเป็นเงิน</td><td class="right">${esc(fmt.money(inv.subtotal))}</td></tr>
<tr><td>ภาษีมูลค่าเพิ่ม ${esc(fmt.num(inv.vat_rate, 2))}%</td><td class="right">${esc(fmt.money(inv.vat_amount))}</td></tr>
<tr class="grand"><td>จำนวนเงินรวมทั้งสิ้น</td><td class="right">${esc(fmt.money(inv.total))}</td></tr>
<tr><td colspan="2"><div class="fin-words"><div class="k">จำนวนเงินรวมทั้งสิ้น (ตัวอักษร)</div><b>${esc(bahtText(inv.total))}</b></div></td></tr>
${wht ? `<tr><td>หักภาษี ณ ที่จ่าย ${esc(fmt.num(inv.wht_rate, 2))}%</td><td class="right">−${esc(fmt.money(wht))}</td></tr>
<tr><td><b>ยอดชำระสุทธิ</b></td><td class="right"><b>${esc(fmt.money(round2(num(inv.total) - wht)))}</b></td></tr>` : ''}
</table></div>
<div class="sign"><div><div class="line">ผู้รับเอกสาร / ผู้รับวางบิล</div><div class="muted">วันที่ ......../......../........</div></div>
<div><div class="line">ผู้มีอำนาจลงนาม</div><div class="muted">วันที่ ......../......../........</div></div></div>`;
}

const PRINT_TITLES = ['ใบแจ้งหนี้', 'ใบแจ้งหนี้ / ใบกำกับภาษี', 'ใบวางบิล / ใบแจ้งหนี้'];
const PRINT_COPIES = ['ต้นฉบับ', 'สำเนา'];
async function printInvoice(inv, items) {
  let last = PRINT_TITLES[0];
  try { const s = localStorage.getItem('erp-fin-print-title'); if (PRINT_TITLES.includes(s)) last = s; } catch { /* storage blocked */ }
  await openForm({
    title: `พิมพ์ ${inv.doc_no}`,
    submitText: 'พิมพ์',
    values: { title: last, copy: PRINT_COPIES[0] },
    fields: [
      { key: 'title', label: 'หัวเอกสาร', type: 'select', required: true, full: true, options: PRINT_TITLES.map((t) => ({ value: t, label: t })),
        help: 'เลือก "ใบกำกับภาษี" เมื่อใช้เอกสารนี้เป็นใบกำกับภาษีด้วยเท่านั้น' },
      { key: 'copy', label: 'ฉบับ', type: 'select', required: true, full: true, options: PRINT_COPIES.map((t) => ({ value: t, label: t })) },
    ],
    async onSubmit(v) {
      try { localStorage.setItem('erp-fin-print-title', v.title); } catch { /* storage blocked */ }
      if (!inv.issuer) throw new Error('ไม่พบข้อมูลบริษัทผู้ออกใบแจ้งหนี้');
      await printDoc({ issuer: inv.issuer, title: v.title, pageLabel: [v.title, inv.doc_no, '·', issuerCode(inv.company_id)].filter(Boolean).join(' '), bodyHtml: invoicePrintHtml(inv, items, { copyLabel: v.copy }) });
    },
  });
}

function receiptPrintHtml(rc, inv) {
  const applied = round2(num(rc.amount) + num(rc.wht_amount));
  return `<style>${PRINT_EXTRA_CSS}</style>
<div class="meta">
${customerBoxHtml(inv.customer)}
<div class="box"><table class="fin-kv">
${kvRow('เลขที่', `<b>${esc(rc.doc_no)}</b>`)}
${kvRow('วันที่รับชำระ', esc(fmt.date(rc.doc_date)))}
${kvRow('อ้างอิงใบแจ้งหนี้', esc(inv.doc_no))}
${kvRow('วิธีชำระ', esc(METHOD[rc.method] || rc.method))}
${kvRow('เลขอ้างอิง', text(rc.bank_ref) ? esc(rc.bank_ref) : '')}
</table></div></div>
<table class="doc"><thead><tr><th>รายการ</th><th class="right" style="width:140px">จำนวนเงิน (บาท)</th></tr></thead><tbody>
<tr><td>รับชำระตามใบแจ้งหนี้เลขที่ ${esc(inv.doc_no)} ลงวันที่ ${esc(fmt.date(inv.doc_date))}<div class="muted">ยอดใบแจ้งหนี้รวมภาษีมูลค่าเพิ่ม ${esc(fmt.money(inv.total))} บาท</div></td><td class="num">${esc(fmt.money(applied))}</td></tr>
</tbody></table>
<div class="fin-bottom"><div>
<div class="fin-words"><div class="k">จำนวนเงินที่ได้รับ (ตัวอักษร)</div><b>${esc(bahtText(rc.amount))}</b></div>
${text(rc.note) ? `<div class="note"><span class="muted">หมายเหตุ:</span> ${esc(rc.note)}</div>` : ''}
</div>
<table class="totals">
<tr><td>ยอดตัดชำระ</td><td class="right">${esc(fmt.money(applied))}</td></tr>
${num(rc.wht_amount) ? `<tr><td>หักภาษี ณ ที่จ่าย</td><td class="right">−${esc(fmt.money(rc.wht_amount))}</td></tr>` : ''}
<tr class="grand"><td>จำนวนเงินที่ได้รับ</td><td class="right">${esc(fmt.money(rc.amount))}</td></tr>
</table></div>
<div class="sign"><div><div class="line">ผู้จ่ายเงิน</div><div class="muted">วันที่ ......../......../........</div></div>
<div><div class="line">ผู้รับเงิน</div><div class="muted">วันที่ ......../......../........</div></div></div>`;
}
async function printReceipt(rc) {
  await attempt(async () => {
    const row = await run(sb.from('erp_receipts').select(
      `*, issuer:erp_company(${ISSUER_FIELDS}), invoice:erp_invoices(id,doc_no,doc_date,total,customer:erp_customers(id,name,tax_id,address,contact_name,phone))`
    ).eq('id', rc.id).single());
    if (!row.issuer || !row.invoice) throw new Error('ไม่พบข้อมูลบริษัทผู้ออกหรือใบแจ้งหนี้ของใบเสร็จนี้');
    await printDoc({ issuer: row.issuer, title: 'ใบเสร็จรับเงิน', bodyHtml: receiptPrintHtml(row, row.invoice) });
  });
}

/* ============================================================ invoices: list */
function invoiceRow(r, today) {
  const total = num(r.total), paid = num(r.paid_amount);
  const outstanding = OPEN.includes(r.status) ? Math.max(0, round2(total - paid)) : 0;
  return {
    ...r, total, paid_amount: paid, outstanding,
    company_code: issuerCode(r.company_id),
    customer_name: r.customer?.name || '', project_name: r.project ? `${r.project.code} ${r.project.name}` : '',
    overdue_days: outstanding > 0 && r.due_date && r.due_date < today ? dayDiff(today, r.due_date) : 0,
  };
}
const dueCell = (v, r) => (!v ? 'ไม่กำหนดวันครบ' : r.overdue_days > 0
  ? h('span', { class: 'fin-overdue' }, fmt.date(v), h('span', { class: 'badge red' }, `เกิน ${r.overdue_days} วัน`))
  : fmt.date(v));

async function invoiceList(el, ctx, scope) {
  pageHeader(el, {
    title: 'ใบแจ้งหนี้',
    subtitle: 'ออกใบแจ้งหนี้ / ใบกำกับภาษี และติดตามยอดค้างชำระ',
    actions: can('write') ? [{ label: 'สร้างใบแจ้งหนี้', icon: 'plus', primary: true, onClick: () => ctx.navigate('finance/invoices/new') }] : [],
  });
  const body = h('div', { class: 'stack' });
  // the chart sits under the list: it is shown once the list has its height, so it never jumps down
  const range = overviewPeriod(ctx.params);
  const charts = range || !routeAllowed(user(),'finance/income-register') ? null : chartSlot(() => import('./charts-finance.js'), { ...ctx, part: 'invoiced' });
  el.append(body);
  if (charts) { charts.hidden = true; el.append(charts); }
  loadingBox(body);

  const invoices = () => sb.from('erp_invoices')
    .select('id,company_id,doc_no,doc_date,due_date,status,total,paid_amount,customer:erp_customers(name),project:erp_projects(code,name)')
    .order('doc_date', { ascending: false }).order('doc_no', { ascending: false }).order('id');
  const raw = scope.live(range
    ? await fetchAll(() => invoices().in('status', BILLED).gte('doc_date', range.from).lt('doc_date', range.to), Infinity)
    : await run(invoices().limit(LIST_LIMIT)));
  if (range) body.before(periodChip(range, 'finance/invoices', 'เฉพาะใบแจ้งหนี้ที่ออกแล้ว'));
  const today = fmt.today();
  const rows = raw.map((r) => invoiceRow(r, today));
  let filter = 'all', companyFilter = '';

  const FILTERS = [
    ['all', 'ทุกสถานะ'], ['open', 'ค้างชำระ (ออกแล้ว + ชำระบางส่วน)'], ['overdue', 'เกินกำหนดชำระ'], ['draft', 'ฉบับร่าง'],
    ['issued', 'ออกแล้ว'], ['partial', 'ชำระบางส่วน'], ['paid', 'ชำระครบ'], ['void', 'ยกเลิก'],
  ];
  const pick = (r) => (companyFilter === '' || String(r.company_id) === companyFilter)
    && (filter === 'all' || (filter === 'open' ? r.outstanding > 0 : filter === 'overdue' ? r.overdue_days > 0 : r.status === filter));
  const filterSel = selectEl(FILTERS.filter(([value]) => !range || !['draft', 'void'].includes(value)).map(([value, label]) => ({ value, label })), filter, { 'aria-label': 'กรองตามสถานะ', class: 'input fin-filter' });
  const companySel = selectEl(companyOptions(), companyFilter, { 'aria-label': 'กรองตามบริษัท', class: 'input fin-filter' });
  const statsEl = h('div', { class: 'fin-stats' });
  const tableHost = h('div');
  let table = null;

  const open = rows.filter((r) => r.outstanding > 0), overdue = rows.filter((r) => r.overdue_days > 0), drafts = rows.filter((r) => r.status === 'draft');
  const month = today.slice(0, 7);
  const thisMonth = rows.filter((r) => BILLED.includes(r.status) && String(r.doc_date).startsWith(month));
  const setFilter = (f) => { filter = filter === f ? 'all' : f; filterSel.value = filter; drawStats(); table.update(rows.filter(pick)); };
  function drawStats() {
    if (range) {
      const shown = rows.filter(pick);
      statsEl.replaceChildren(statCard({ source:shown, field:'total', label: 'ยอดวางบิลรวม VAT', value: fmt.money(sumBy(shown, r => r.total)), detail: shown.length + ' ใบ' }));
      return;
    }
    statsEl.replaceChildren(
      statCard({ source:open, field:'outstanding', label: 'ค้างรับทั้งหมด', value: fmt.money(sumBy(open, (r) => r.outstanding)), detail: `${open.length} ใบ`, onClick: () => setFilter('open'), active: filter === 'open' }),
      statCard({ source:overdue, field:'outstanding', label: 'เกินกำหนดชำระ', value: fmt.money(sumBy(overdue, (r) => r.outstanding)), detail: `${overdue.length} ใบ`, tone: overdue.length ? 'neg' : '', onClick: () => setFilter('overdue'), active: filter === 'overdue' }),
      statCard({ source:drafts, field:'total', label: 'ฉบับร่าง (ยังไม่ออก)', value: String(drafts.length), detail: drafts.length ? `รวม ${fmt.money(sumBy(drafts, (r) => r.total))} บาท` : 'ไม่มีร่างค้าง', onClick: () => setFilter('draft'), active: filter === 'draft' }),
      statCard({ source:thisMonth, field:'total', label: `ออกใบแจ้งหนี้ ${monthLabel(month)}`, value: fmt.money(sumBy(thisMonth, (r) => r.total)), detail: `${thisMonth.length} ใบ (รวม VAT)` }));
  }
  filterSel.addEventListener('change', () => { filter = filterSel.value; drawStats(); table.update(rows.filter(pick)); });
  companySel.addEventListener('change', () => { companyFilter = companySel.value; drawStats(); table.update(rows.filter(pick)); });

  function drawTable(narrow) {
    const columns = narrow ? [
      { key: 'doc_no', label: 'เอกสาร', format: (v, r) => h('div', null, docWithIssuer(v, r.company_id), sub(r.customer_name || '—'),
        sub(r.due_date ? 'ครบกำหนด ' + fmt.date(r.due_date) : 'ไม่กำหนดวันครบ', r.overdue_days > 0 ? h('span', { class: 'badge red', style: 'margin-left:6px' }, `เกิน ${r.overdue_days} วัน`) : null)) },
      { key: 'total', label: 'ยอดเงิน', align: 'right', format: (v, r) => h('div', null, h('div', null, fmt.money(v)),
        r.outstanding > 0 && r.outstanding !== v ? sub('ค้าง ' + fmt.money(r.outstanding)) : null, h('div', { style: 'margin-top:3px' }, statusBadge(r.status, INV_STATUS))) },
    ] : [
      { key: 'doc_no', label: 'เลขที่', format: (v, r) => docWithIssuer(v, r.company_id) },
      { key: 'doc_date', label: 'วันที่', format: (v) => h('span', { class: 'nowrap' }, fmt.date(v)) },
      { key: 'due_date', label: 'ครบกำหนด', format: dueCell },
      { key: 'customer_name', label: 'ลูกค้า' },
      { key: 'project_name', label: 'โครงการ' },
      { key: 'total', label: 'ยอดรวม', align: 'right', format: (v) => fmt.money(v) },
      { key: 'paid_amount', label: 'ชำระแล้ว', align: 'right', format: (v, r) => (r.status === 'draft' || r.status === 'void' ? null : fmt.money(v)) },
      { key: 'outstanding', label: 'ค้างชำระ', align: 'right', format: (v, r) => (v > 0 ? moneyCell(v, r.overdue_days > 0 ? 'fin-neg' : '') : null) },
      { key: 'status', label: 'สถานะ', format: (v) => statusBadge(v, INV_STATUS) },
    ];
    tableHost.replaceChildren();
    table = dataTable(tableHost, {
      columns, rows: rows.filter(pick), search: ['doc_no', 'company_code', 'customer_name', 'project_name'],
      empty: rows.length ? 'ไม่พบใบแจ้งหนี้ตามตัวกรอง ลองเลือกทุกบริษัทและทุกสถานะ' : (can('write') ? 'ยังไม่มีใบแจ้งหนี้ — กด "สร้างใบแจ้งหนี้" เพื่อเริ่มใบแรก' : 'ยังไม่มีใบแจ้งหนี้'),
      onRow: (r) => ctx.navigate('finance/invoices/' + r.id),
    });
    const tools = tableHost.querySelector('.dt-tools');
    const searchBox = tools?.querySelector('.dt-search');
    if (searchBox) { searchBox.placeholder = 'ค้นหาเลขที่ บริษัท ลูกค้า โครงการ…'; searchBox.after(filterSel, companySel); } else tableHost.prepend(companySel, filterSel);
  }

  body.replaceChildren(statsEl, tableHost);
  if (charts) charts.hidden = false;
  drawStats();
  drawTable(mqNarrow.matches);
  scope.onNarrowChange(drawTable);
  if (!range && raw.length >= LIST_LIMIT) body.append(h('div', { class: 'muted fin-note' }, `แสดง ${LIST_LIMIT} ใบล่าสุด — ใช้ช่องค้นหาเพื่อหาเอกสารในชุดนี้`));
}

/* ============================================================ invoices: detail */
function notFound(el, ctx) {
  emptyBox(el, { icon: 'quote', title: 'ไม่พบใบแจ้งหนี้นี้', text: 'อาจถูกลบไปแล้ว หรือลิงก์ไม่ถูกต้อง', action: { label: 'กลับไปรายการใบแจ้งหนี้', onClick: () => ctx.navigate('finance/invoices') } });
}

async function invoiceDetail(el, ctx, scope, id) {
  const holder = h('div');
  el.append(holder);
  loadingBox(holder);
  if (!UUID_RE.test(id)) { holder.replaceChildren(); pageHeader(holder, { title: 'ใบแจ้งหนี้' }); notFound(holder, ctx); return; }

  async function load() {
    const { inv, items, receipts } = scope.live(await loadInvoice(id));
    holder.replaceChildren();
    if (!inv) { pageHeader(holder, { title: 'ใบแจ้งหนี้' }); notFound(holder, ctx); return; }
    let msHint = null;
    if (MILESTONES_ON && inv.milestone_id && inv.status !== 'draft' && can('write')) {
      try { msHint = scope.live(await milestoneTarget(inv.milestone_id)); } catch (e) { if (e === STALE) throw e; }
    }
    render(inv, items, receipts, msHint);
  }
  const reload = () => attempt(load);

  function render(inv, items, receipts, msHint) {
    const total = num(inv.total), paid = num(inv.paid_amount);
    const isOpen = OPEN.includes(inv.status);
    const outstanding = BILLED.includes(inv.status) ? Math.max(0, round2(total - paid)) : 0;
    const today = fmt.today();
    const overdueDays = isOpen && outstanding > 0 && inv.due_date && inv.due_date < today ? dayDiff(today, inv.due_date) : 0;
    const w = can('write');

    const actions = [{ label: 'กลับรายการ', icon: 'back', onClick: () => ctx.navigate('finance/invoices') }];
    if (w && inv.status === 'draft') {
      actions.push({ label: 'แก้ไข', icon: 'edit', onClick: () => ctx.navigate(`finance/invoices/${inv.id}/edit`) });
      actions.push({ label: 'ออกใบแจ้งหนี้', icon: 'check', primary: true, onClick: issue });
    }
    if (w && isOpen) actions.push({ label: 'รับชำระเงิน', icon: 'plus', primary: true, onClick: async () => { if (await receiptForm(inv.id)) reload(); } });
    actions.push({ label: 'พิมพ์', icon: 'print', onClick: () => printInvoice(inv, items) });
    if (w) actions.push({ label: 'คัดลอก', onClick: () => ctx.navigate('finance/invoices/new/' + inv.id) });
    // void: issued / partly paid documents (with receipts it explains why not); a draft is voided by staff, deleted by managers
    if (w && (isOpen || (inv.status === 'draft' && !can('delete')))) actions.push({ label: 'ยกเลิกเอกสาร', danger: true, onClick: voidIt });
    if (inv.status === 'draft' && can('delete')) actions.push({ label: 'ลบร่าง', danger: true, onClick: removeDraft });
    pageHeader(holder, { title: `ใบแจ้งหนี้ ${issuerCode(inv.company_id)} ${inv.doc_no}`, subtitle: inv.customer?.name || '', actions });

    async function issue() {
      await attempt(async () => {
        if (!items.length || total <= 0) throw new Error('ออกใบแจ้งหนี้ไม่ได้: ต้องมีรายการ และยอดรวมต้องมากกว่า 0');
        const ok = await confirmBox(`ออกใบแจ้งหนี้ ${inv.doc_no} ยอดรวม ${fmt.money(total)} บาท?\nหลังออกแล้วจะแก้ไขรายการไม่ได้ (ทำได้เพียงยกเลิกเอกสาร)`, { okText: 'ออกใบแจ้งหนี้' });
        if (!ok) return;
        const up = await run(sb.from('erp_invoices').update({ status: 'issued' }).eq('id', inv.id).eq('status', 'draft').eq('updated_at', inv.updated_at).select('id'));
        if (!up.length) throw new Error('ออกใบแจ้งหนี้ไม่ได้: เอกสารถูกแก้ไขหรือเปลี่ยนสถานะไปแล้ว กรุณาตรวจสอบอีกครั้ง');
        await syncMilestoneSoft(inv.milestone_id);
        toast(`ออกใบแจ้งหนี้ ${inv.doc_no} แล้ว`);
      });
      reload();
    }
    async function voidIt() {
      await attempt(async () => {
        if (receipts.length) throw new Error('ยกเลิกไม่ได้: เอกสารนี้มีการรับชำระแล้ว ต้องลบใบรับชำระก่อน (ผู้จัดการ / ผู้ดูแลระบบ)');
        const ok = await confirmBox(`ยกเลิกใบแจ้งหนี้ ${inv.doc_no}?\nเลขที่เอกสารจะคงอยู่ในระบบโดยมีสถานะ "ยกเลิก" และย้อนกลับไม่ได้`, { okText: 'ยกเลิกเอกสาร', cancelText: 'ไม่ยกเลิก', danger: true });
        if (!ok) return;
        const recs = await run(sb.from('erp_receipts').select('id').eq('invoice_id', inv.id).limit(1));
        if (recs.length) throw new Error('ยกเลิกไม่ได้: เอกสารนี้มีการรับชำระแล้ว');
        const up = await run(sb.from('erp_invoices').update({ status: 'void' }).eq('id', inv.id).in('status', ['draft', 'issued']).select('id'));
        if (!up.length) throw new Error('ยกเลิกไม่ได้: เอกสารถูกเปลี่ยนสถานะไปแล้ว กรุณาตรวจสอบอีกครั้ง');
        await syncMilestoneSoft(inv.milestone_id);
        toast(`ยกเลิกใบแจ้งหนี้ ${inv.doc_no} แล้ว`);
      });
      reload();
    }
    async function removeDraft() {
      const done = await attempt(async () => {
        const ok = await confirmBox(`ลบร่างใบแจ้งหนี้ ${inv.doc_no} ถาวร?\nลบได้เฉพาะเอกสารที่ยังเป็นร่าง`, { okText: 'ลบร่าง', danger: true });
        if (!ok) return false;
        const gone = await run(sb.from('erp_invoices').delete().eq('id', inv.id).eq('status', 'draft').select('id'));
        if (!gone.length) throw new Error('ลบไม่ได้: เอกสารนี้ไม่ใช่ร่างแล้ว หรือคุณไม่มีสิทธิ์ลบ');
        toast(`ลบร่าง ${inv.doc_no} แล้ว`);
        return true;
      });
      if (done) ctx.navigate('finance/invoices'); else if (done === undefined) reload();
    }

    // ---- left: document
    const info = h('dl', { class: 'kv' },
      h('dt', null, 'บริษัท'), h('dd', null, issuerBadge(inv.company_id), issuerDetails(inv.issuer)),
      h('dt', null, 'สถานะ'), h('dd', null, statusBadge(inv.status, INV_STATUS), overdueDays ? h('span', { class: 'badge red', style: 'margin-left:6px' }, `เกินกำหนด ${overdueDays} วัน`) : null),
      h('dt', null, 'ลูกค้า'), h('dd', null, inv.customer?.name || '—', inv.customer?.tax_id ? sub('เลขผู้เสียภาษี ' + inv.customer.tax_id) : null),
      h('dt', null, 'วันที่เอกสาร'), h('dd', null, fmt.date(inv.doc_date)),
      h('dt', null, 'ครบกำหนดชำระ'), h('dd', null, inv.due_date ? fmt.date(inv.due_date) : 'ไม่กำหนดวันครบ'),
      inv.project ? [h('dt', null, 'โครงการ'), h('dd', null, `${inv.project.code} ${inv.project.name}`)] : null,
      MILESTONES_ON && inv.milestone ? [h('dt', null, 'งวดงาน'), h('dd', null, `งวดที่ ${inv.milestone.seq} ${inv.milestone.title} `, statusBadge(msHint || inv.milestone.status, MS_STATUS))] : null,
      inv.quotation && !inv.quotation.deleted_at ? [h('dt', null, 'อ้างอิงใบเสนอราคา'), h('dd', null, issuerBadge(inv.quotation.company_id), ' ', inv.quotation.doc_no)] : null,
      text(inv.note) ? [h('dt', null, 'หมายเหตุ'), h('dd', { style: 'white-space:pre-line' }, inv.note)] : null);

    const itemsHost = h('div');
    itemsEditor(itemsHost, { items, readOnly: true });
    const wht = num(inv.wht_amount);
    const totals = h('div', { class: 'totals' },
      h('div', { class: 'l' }, 'รวมเป็นเงิน'), h('div', { class: 'v' }, fmt.money(inv.subtotal)),
      h('div', { class: 'l' }, `ภาษีมูลค่าเพิ่ม ${fmt.num(inv.vat_rate, 2)}%`), h('div', { class: 'v' }, fmt.money(inv.vat_amount)),
      h('div', { class: 'l grand' }, 'รวมทั้งสิ้น'), h('div', { class: 'v grand' }, fmt.money(total)),
      invoiceTotalWords(total),
      wht ? [h('div', { class: 'l' }, `หักภาษี ณ ที่จ่าย ${fmt.num(inv.wht_rate, 2)}%`), h('div', { class: 'v' }, '−' + fmt.money(wht)),
        h('div', { class: 'l' }, 'ยอดที่ลูกค้าต้องชำระ'), h('div', { class: 'v' }, h('b', null, fmt.money(round2(total - wht))))] : null);
    const docCard = h('div', { class: 'card stack' }, info, h('div', null, h('h3', null, 'รายการ'), itemsHost), totals);

    // ---- right: payment
    const side = h('div', { class: 'stack' });
    if (MILESTONES_ON && msHint && inv.milestone) {
      side.append(h('div', { class: 'card fin-warn' },
        h('div', null, `สถานะงวดงานของโครงการยังเป็น "${(MS_STATUS[inv.milestone.status] || [inv.milestone.status])[0]}" ซึ่งไม่ตรงกับใบแจ้งหนี้นี้ (ควรเป็น "${(MS_STATUS[msHint] || [msHint])[0]}")`),
        h('button', { class: 'btn small', type: 'button', style: 'margin-top:8px', onclick: async (ev) => { await attempt(async () => { await syncMilestone(inv.milestone_id); toast('ปรับสถานะงวดงานแล้ว'); }, ev.currentTarget); reload(); } }, 'ปรับสถานะงวดงาน')));
    }
    if (inv.status === 'draft') {
      side.append(h('div', { class: 'card' }, h('h3', null, 'การชำระเงิน'),
        h('div', { class: 'muted' }, w ? 'เอกสารยังเป็นร่าง — ตรวจรายการให้เรียบร้อยแล้วกด "ออกใบแจ้งหนี้" จึงจะรับชำระได้' : 'เอกสารยังเป็นร่าง ยังไม่ได้ออกให้ลูกค้า')));
    } else if (inv.status === 'void') {
      side.append(h('div', { class: 'card' }, h('h3', null, 'การชำระเงิน'), h('div', { class: 'muted' }, 'เอกสารนี้ถูกยกเลิกแล้ว')));
    } else {
      const ratio = total > 0 ? Math.min(100, Math.round(paid / total * 100)) : 0;
      const payCard = h('div', { class: 'card' }, h('h3', null, 'การชำระเงิน'),
        h('div', { class: 'fin-pay' },
          h('div', null, h('div', { class: 'muted' }, 'ยอดตัดชำระสะสม'), h('div', { class: 'fin-big fin-pos' }, fmt.money(paid))),
          h('div', { class: 'right' }, h('div', { class: 'muted' }, 'ค้างชำระ'), h('div', { class: 'fin-big' + (overdueDays ? ' fin-neg' : '') }, fmt.money(outstanding)))),
        h('div', { class: 'fin-bar', role: 'progressbar', 'aria-valuenow': ratio, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': 'สัดส่วนที่ชำระแล้ว' }, h('div', { style: `width:${ratio}%` })),
        h('div', { class: 'muted fin-note' }, `ชำระแล้ว ${ratio}% ของยอดรวม ${fmt.money(total)} บาท`));
      const list = h('div', { class: 'fin-list' });
      if (!receipts.length) list.append(h('div', { class: 'muted', style: 'padding:10px 0' }, 'ยังไม่มีการรับชำระ'));
      for (const rc of receipts) {
        const cash = num(rc.amount), withholding = num(rc.wht_amount);
        list.append(h('div', { class: 'fin-list-row' },
          h('div', { style: 'min-width:0' }, h('div', null, h('span', { class: 'num' }, rc.doc_no), ' · ', fmt.date(rc.doc_date)),
            sub(METHOD[rc.method] || rc.method, text(rc.bank_ref) ? ' · ' + rc.bank_ref : ''),
            text(rc.note) ? sub(rc.note) : null),
          h('div', { class: 'right' },
            sub('เงินที่ได้รับจริง ', h('span', { class: 'nowrap' }, fmt.money(cash))),
            sub('หัก ณ ที่จ่าย ', h('span', { class: 'nowrap' }, fmt.money(withholding))),
            h('div', null, 'ยอดตัดชำระ ', h('b', { class: 'nowrap' }, fmt.money(round2(cash + withholding)))),
            h('div', { class: 'fin-row-acts' },
              h('button', { class: 'icon-btn', type: 'button', title: 'พิมพ์ใบเสร็จรับเงิน', 'aria-label': `พิมพ์ใบเสร็จ ${rc.doc_no}`, onclick: () => printReceipt(rc) }, icon('print')),
              w ? h('button', { class: 'icon-btn', type: 'button', title: 'แก้ไข', 'aria-label': `แก้ไข ${rc.doc_no}`, onclick: async () => { if (await receiptForm(inv.id, rc)) reload(); } }, icon('edit')) : null,
              can('delete') ? h('button', { class: 'icon-btn', type: 'button', title: 'ลบ', 'aria-label': `ลบ ${rc.doc_no}`, onclick: async () => { if (await deleteReceipt(rc, inv.doc_no, inv.milestone_id)) reload(); } }, icon('trash')) : null))));
      }
      payCard.append(h('h3', { style: 'margin-top:16px' }, `ใบรับชำระ (${receipts.length})`), list);
      if (w && isOpen) payCard.append(h('button', { class: 'btn primary', type: 'button', style: 'margin-top:10px;width:100%', onclick: async () => { if (await receiptForm(inv.id)) reload(); } }, icon('plus'), 'รับชำระเงิน'));
      side.append(payCard);
    }
    holder.append(h('div', { class: 'fin-detail' }, docCard, side));
  }

  await load();
}

/* ============================================================ invoices: editor (new / edit draft / copy) */
async function invoiceEditor(el, ctx, scope, id, copyFrom) {
  const isNew = !id;
  const back = () => ctx.navigate(id ? 'finance/invoices/' + id : 'finance/invoices');
  pageHeader(el, {
    title: isNew ? 'สร้างใบแจ้งหนี้' : 'แก้ไขใบแจ้งหนี้',
    subtitle: isNew ? 'บันทึกเป็นร่างก่อน เลขที่เอกสารจะออกให้เมื่อบันทึก' : '',
    actions: [{ label: 'กลับ', icon: 'back', onClick: back }],
  });
  const body = h('div', { class: 'stack' });
  el.append(body);
  if (!can('write')) { emptyBox(body, { icon: 'lock', title: 'คุณไม่มีสิทธิ์สร้างหรือแก้ไขใบแจ้งหนี้', text: 'บัญชีนี้ดูข้อมูลได้อย่างเดียว' }); return; }
  if ((id && !UUID_RE.test(id)) || (copyFrom && !UUID_RE.test(copyFrom))) { notFound(body, ctx); return; }
  loadingBox(body);

  const [customers, projects, co] = scope.live(await Promise.all([lookup('customers'), lookup('projects'), company()]));
  let src = null, srcItems = [];
  if (id || copyFrom) {
    const got = scope.live(await loadInvoice(id || copyFrom));
    if (!got.inv) { body.replaceChildren(); notFound(body, ctx); return; }
    if (id && got.inv.status !== 'draft') { toast('แก้ไขได้เฉพาะใบแจ้งหนี้ที่ยังเป็นร่าง', 'info'); ctx.navigate('finance/invoices/' + id); return; }
    src = got.inv; srcItems = got.items;
  }

  const today = fmt.today();
  const st = {
    // a new invoice gets its id here, once: saving again after a lost answer updates that row instead of creating a second one
    id: id || uuid(), docNo: id ? src.doc_no : null, updatedAt: id ? src.updated_at : null,
    quotationId: src?.quotation_id || null, quotationNo: src?.quotation?.doc_no || null,
    quotationIssuer: src?.quotation?.company_id ?? null,
    dirty: false, saved: false, busy: false,
  };
  let init = {
    customer_id: src?.customer_id || '', doc_date: id ? src.doc_date : today,
    due_date: id ? (src.due_date || '') : addDays(today, src?.due_date ? Math.max(0, dayDiff(src.due_date, src.doc_date)) : 30),
    project_id: src?.project_id || '', milestone_id: id ? (src.milestone_id || '') : '',
    vat_rate: src ? num(src.vat_rate) : num(co?.vat_rate ?? 7), wht_rate: src ? num(src.wht_rate) : 0, note: src?.note || '',
    items: srcItems.map((i) => ({ description: i.description, qty: i.qty, unit: i.unit, unit_price: i.unit_price })),
  };
  if (copyFrom) {
    st.dirty = true;
    if (src.quotation?.deleted_at) {
      st.quotationId = null; st.quotationNo = null; st.quotationIssuer = null;
    }
  }

  // typed-but-unsaved input survives leaving the page (kept per tab until saved or discarded)
  const openRecovery = () => formDraft('invoice', id || 'new', { perTab: true });
  let recovery = openRecovery();
  const version = src?.updated_at || null;
  const dropStash = () => recovery.drop();
  const stash = !copyFrom ? recovery.read(version)?.state : null;
  if (stash && typeof stash === 'object' && Array.isArray(stash.items)) {
    const keep = scope.live(await confirmBox('พบข้อมูลที่กรอกค้างไว้และยังไม่ได้บันทึก ต้องการนำกลับมาใช้ต่อหรือไม่?', { okText: 'นำกลับมา', cancelText: 'ทิ้งข้อมูลเดิม', title: 'กู้คืนข้อมูล' }));
    if (keep) {
      init = { ...init, ...stash.values, items: stash.items };
      st.quotationId = stash.quotationId || null; st.quotationNo = stash.quotationNo || null; st.dirty = true;
      st.quotationIssuer = stash.quotationIssuer ?? null;
      if (st.quotationId && !st.quotationIssuer) {
        const quote = scope.live(await run(sb.from('erp_quotations').select('company_id').eq('id', st.quotationId).maybeSingle()));
        st.quotationIssuer = quote?.company_id ?? null;
        if (!quote) {
          st.quotationId = null; st.quotationNo = null;
          toast('ใบเสนอราคาที่เคยเลือกไม่มีในระบบแล้ว รายการที่กรอกไว้ยังอยู่', 'info');
        }
      }
      if (!id && UUID_RE.test(stash.newId || '')) st.id = stash.newId;   // same id as the interrupted attempt: no duplicate if it did get through
    }
    else { dropStash(); recovery = openRecovery(); }
  }

  // ---- fields
  const custOptions = [{ value: '', label: '— เลือกลูกค้า —' }, ...customers.filter((c) => c.active !== false || c.id === init.customer_id).map((c) => ({ value: c.id, label: (c.code ? c.code + ' · ' : '') + c.name }))];
  const projOptions = [{ value: '', label: '— ไม่ผูกโครงการ —' }, ...projects.filter((p) => p.status !== 'cancelled' || p.id === init.project_id).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))];
  const f = {
    customer: selectEl(custOptions, init.customer_id),
    date: h('input', { type: 'date', value: fmt.dateInput(init.doc_date) }),
    due: h('input', { type: 'date', value: fmt.dateInput(init.due_date) }),
    project: selectEl(projOptions, init.project_id),
    milestone: selectEl([{ value: '', label: '— เลือกโครงการก่อน —' }], ''),
    vat: h('input', { type: 'number', inputmode: 'decimal', min: '0', max: '100', step: '0.01', value: String(init.vat_rate) }),
    wht: selectEl([...new Set([...WHT_RATES, init.wht_rate])].sort((a, b) => a - b).map((r) => ({ value: r, label: r ? `${r}%` : 'ไม่หัก (0%)' })), init.wht_rate),
    note: h('textarea', { rows: 2, maxlength: 2000, placeholder: 'เช่น เงื่อนไขการชำระเงิน บัญชีธนาคารสำหรับโอน' }),
  };
  f.note.value = init.note;
  const wrap = {
    customer: field('ลูกค้า', f.customer, { required: true }),
    date: field('วันที่เอกสาร', f.date, { required: true }),
    due: field('ครบกำหนดชำระ', f.due),
    project: field('โครงการ (ถ้ามี)', f.project),
    ...(MILESTONES_ON ? { milestone: field('งวดงานของโครงการ (ถ้ามี)', f.milestone, { help: 'เลือกแล้วระบบจะเติมรายการจากชื่อและมูลค่างวด' }) } : {}),
    vat: field('อัตรา VAT (%)', f.vat),
    wht: field('ลูกค้าหักภาษี ณ ที่จ่าย', f.wht, { help: 'คิดจากยอดก่อน VAT' }),
    note: field('หมายเหตุ', f.note, { full: true }),
  };
  if (customers.length === 0) wrap.customer.append(h('div', { class: 'help' }, 'ยังไม่มีลูกค้าในระบบ — เพิ่มลูกค้าที่ทะเบียนลูกค้า'));

  const errBox = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const showError = (msg) => { errBox.textContent = msg || ''; errBox.hidden = !msg; if (msg) errBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
  const markDirty = () => { st.dirty = true; if (!errBox.hidden) showError(''); };   // an old message must not outlive the fix

  // ---- items + totals
  const itemsHost = h('div');
  const totalsEl = h('div', { class: 'totals' });
  const lines = () => cleanLines(ed.getItems());
  function drawTotals() {
    const vat = num(f.vat.value), wht = num(f.wht.value);
    const t = calcTotals(lines(), vat, wht);
    totalsEl.replaceChildren(
      h('div', { class: 'l' }, 'รวมเป็นเงิน'), h('div', { class: 'v' }, fmt.money(t.subtotal)),
      h('div', { class: 'l' }, `ภาษีมูลค่าเพิ่ม ${fmt.num(vat, 2)}%`), h('div', { class: 'v' }, fmt.money(t.vat_amount)),
      h('div', { class: 'l grand' }, 'รวมทั้งสิ้น'), h('div', { class: 'v grand' }, fmt.money(t.total)),
      ...(t.total > 0 ? [invoiceTotalWords(t.total)] : []),
      h('div', { class: 'l' }, `หักภาษี ณ ที่จ่าย ${fmt.num(wht, 2)}%`), h('div', { class: 'v' }, wht ? '−' + fmt.money(t.wht_amount) : fmt.money(0)),
      h('div', { class: 'l' }, h('b', null, 'ยอดที่ลูกค้าต้องชำระ')), h('div', { class: 'v' }, h('b', null, fmt.money(t.net))));
  }
  const ed = itemsEditor(itemsHost, { items: init.items, onChange: () => { markDirty(); drawTotals(); } });
  const setItems = (items) => { ed.setItems(items); markDirty(); drawTotals(); };

  // ---- quotation reference
  const quoteChip = h('span');
  const issuerField = h('output', { class: 'badge gray', 'aria-label': 'บริษัทผู้ออกเอกสาร' });
  const projectIssuer = () => projects.find((row) => row.id === f.project.value)?.company_id;
  const invoiceIssuer = () => (id && src?.company_id) || st.quotationIssuer || projectIssuer() || src?.company_id || 1;
  function drawQuote() {
    issuerField.textContent = issuerCode(invoiceIssuer());
    quoteChip.replaceChildren(st.quotationId
      ? h('span', { class: 'badge blue' }, 'อ้างอิง ' + (st.quotationNo || 'ใบเสนอราคา'),
        h('button', { class: 'fin-x', type: 'button', title: 'เลิกอ้างอิงใบเสนอราคา', 'aria-label': 'เลิกอ้างอิงใบเสนอราคา', onclick: () => { st.quotationId = null; st.quotationNo = null; st.quotationIssuer = null; markDirty(); drawQuote(); } }, icon('close')))
      : '');
  }
  async function pullQuotation(ev) {
    await attempt(async () => {
      let q = sb.from('erp_quotations').select('id,company_id,doc_no,doc_date,title,total,subtotal,discount,vat_rate,vat_mode,status,customer_id,customer:erp_customers(name)')
        .is('deleted_at', null).not('status', 'in', '(cancelled,lost)').order('doc_date', { ascending: false }).order('doc_no', { ascending: false }).limit(200);
      if (f.customer.value) q = q.eq('customer_id', f.customer.value);
      const quotes = await run(q);
      if (!quotes.length) { toast(f.customer.value ? 'ลูกค้ารายนี้ยังไม่มีใบเสนอราคาที่ใช้ได้' : 'ยังไม่มีใบเสนอราคาในระบบ', 'info'); return; }
      await openForm({
        title: 'ดึงรายการจากใบเสนอราคา',
        submitText: 'ดึงรายการ',
        values: { quotation_id: st.quotationId && quotes.some((x) => x.id === st.quotationId) ? st.quotationId : null },
        fields: [{ key: 'quotation_id', label: f.customer.value ? 'ใบเสนอราคาของลูกค้ารายนี้' : 'ใบเสนอราคา', type: 'select', required: true, full: true,
          options: quotes.map((x) => ({ value: x.id, label: `${issuerCode(x.company_id)} · ${x.doc_no} · ${fmt.date(x.doc_date)} · ${x.customer?.name || ''}${x.title ? ' · ' + x.title : ''} · ${moneyOrDash(x.total)}` })),
          help: 'รายการในใบแจ้งหนี้จะถูกแทนที่ด้วยรายการของใบเสนอราคา (แก้ไขต่อได้)' }],
        async onSubmit(v) {
          const quote = await run(sb.from('erp_quotations').select(
            'id,company_id,doc_no,customer_id,vat_mode,vat_rate,discount,subtotal,total,erp_quotation_items(line_no,description,qty,unit,unit_price,amount)'
          ).eq('id', v.quotation_id).is('deleted_at', null).not('status', 'in', '(cancelled,lost)').maybeSingle());
          if (!quote) throw new Error('ใบเสนอราคานี้ถูกลบหรือปิดแล้ว กรุณาเลือกใบอื่น');
          if ((id && src.company_id !== quote.company_id) || (projectIssuer() && projectIssuer() !== quote.company_id)) {
            throw new Error('กรุณาเลือกใบเสนอราคาของบริษัทเดียวกับโครงการและใบแจ้งหนี้');
          }
          const pulled = invoiceItemsFromQuotation(quote, quote.erp_quotation_items.sort((a, b) => a.line_no - b.line_no));
          setItems(pulled.items);
          st.quotationId = quote.id; st.quotationNo = quote.doc_no; st.quotationIssuer = quote.company_id;
          if (!f.customer.value && quote.customer_id) f.customer.value = quote.customer_id;
          f.vat.value = String(pulled.vatRate);
          drawQuote(); drawTotals();
        },
      });
    }, ev?.currentTarget);
  }

  // ---- project → milestones
  let milestones = [];
  async function loadMilestones(selected) {
    if (!MILESTONES_ON) return;
    const pid = f.project.value;
    milestones = [];
    f.milestone.replaceChildren(h('option', { value: '' }, pid ? 'กำลังโหลดงวดงาน…' : '— เลือกโครงการก่อน —'));
    f.milestone.disabled = true;
    if (!pid) return;
    try {
      const rows = await run(sb.from('erp_milestones').select('id,seq,title,amount,status').eq('project_id', pid).order('seq'));
      if (!scope.alive || f.project.value !== pid) return;
      milestones = rows;
      f.milestone.replaceChildren(h('option', { value: '' }, rows.length ? '— ไม่ระบุงวด —' : '— โครงการนี้ยังไม่มีงวดงาน —'),
        ...rows.map((m) => h('option', { value: m.id }, `งวดที่ ${m.seq} ${m.title} · ${fmt.money(m.amount)}${m.status === 'invoiced' || m.status === 'paid' ? ` (${MS_STATUS[m.status][0]})` : ''}`)));
      f.milestone.disabled = !rows.length;
      f.milestone.value = selected && rows.some((m) => m.id === selected) ? selected : '';
    } catch (e) {
      if (!scope.alive) return;
      f.milestone.replaceChildren(h('option', { value: '' }, 'โหลดงวดงานไม่สำเร็จ'));
      toast(dbError(e), 'err');
    }
  }
  f.project.addEventListener('change', () => {
    markDirty();
    drawQuote();
    const p = projects.find((x) => x.id === f.project.value);
    if (p?.customer_id && !f.customer.value && [...f.customer.options].some((o) => o.value === p.customer_id)) f.customer.value = p.customer_id;
    if (MILESTONES_ON) loadMilestones('');
  });
  f.milestone.addEventListener('change', async () => {
    markDirty();
    const m = milestones.find((x) => x.id === f.milestone.value);
    if (!m) return;
    const line = { description: `งวดที่ ${m.seq} ${m.title}`, qty: 1, unit: 'งวด', unit_price: num(m.amount) };
    const cur = ed.getItems();
    if (cur.length && !(await confirmBox(`เติมรายการจากงวดที่ ${m.seq} (${fmt.money(m.amount)} บาท)\nแทนที่รายการที่กรอกไว้ หรือเพิ่มต่อท้าย?`, { okText: 'แทนที่รายการเดิม', cancelText: 'เพิ่มต่อท้าย', title: 'เติมรายการจากงวดงาน' }))) setItems([...cur, line]);
    else setItems([line]);
  });
  for (const k of ['customer', 'date', 'due', 'note']) f[k].addEventListener('input', markDirty);
  f.customer.addEventListener('change', markDirty);
  f.date.addEventListener('change', () => { if (isNew && !st.dirty && f.date.value) f.due.value = addDays(f.date.value, 30); markDirty(); });
  f.vat.addEventListener('input', () => { markDirty(); drawTotals(); });
  f.wht.addEventListener('change', () => { markDirty(); drawTotals(); });

  // ---- save
  const values = () => ({
    customer_id: f.customer.value, doc_date: f.date.value, due_date: f.due.value, project_id: f.project.value,
    milestone_id: MILESTONES_ON ? f.milestone.value : '', vat_rate: f.vat.value, wht_rate: f.wht.value, note: f.note.value,
  });
  const saveStash = () => {
    if (!st.dirty || st.saved) return;
    recovery.write({ values: values(), items: ed.getItems(), quotationId: st.quotationId, quotationNo: st.quotationNo,
      quotationIssuer: st.quotationIssuer, newId: id ? null : st.id }, version);
  };
  window.addEventListener('pagehide', saveStash);
  scope.off.push(() => { window.removeEventListener('pagehide', saveStash); saveStash(); });
  setLeaveGuard(async () => {
    if (!st.dirty || st.saved) return true;
    return confirmBox('ออกจากหน้านี้โดยไม่บันทึก? สามารถนำข้อมูลที่กรอกไว้กลับมาใช้เมื่อเปิดฟอร์มอีกครั้ง', {
      title: 'ยังไม่ได้บันทึก', okText: 'ออกจากหน้านี้', cancelText: 'กรอกต่อ', danger: true,
    });
  });

  const saveBtn = h('button', { class: 'btn primary', type: 'button', onclick: save }, isNew ? 'บันทึกร่าง' : 'บันทึกการแก้ไข');
  const cancelBtn = h('button', { class: 'btn', type: 'button', onclick: async () => {
    if (st.dirty && !(await confirmBox('ออกจากหน้านี้โดยไม่บันทึก?\nข้อมูลที่กรอกไว้จะหายไป', { okText: 'ออกโดยไม่บันทึก', cancelText: 'กลับไปแก้ไข', danger: true }))) return;
    st.saved = true; dropStash(); back();
  } }, 'ยกเลิก');

  function validate() {
    for (const k of Object.keys(wrap)) wrap[k].classList.remove('invalid');
    const bad = (k, msg) => { wrap[k]?.classList.add('invalid'); f[k]?.focus(); return msg; };
    if ((projectIssuer() && projectIssuer() !== invoiceIssuer()) || (st.quotationIssuer && st.quotationIssuer !== invoiceIssuer())) {
      return bad('project', 'บริษัทของโครงการ ใบเสนอราคา และใบแจ้งหนี้ต้องตรงกัน');
    }
    if (!f.customer.value) return bad('customer', 'กรุณาเลือกลูกค้า');
    if (!f.date.value) return bad('date', 'กรุณาระบุวันที่เอกสาร');
    if (f.due.value && f.due.value < f.date.value) return bad('due', 'วันครบกำหนดชำระต้องไม่ก่อนวันที่เอกสาร');
    const vat = f.vat.value.trim() === '' ? NaN : Number(f.vat.value);
    if (!Number.isFinite(vat) || vat < 0 || vat > 100) return bad('vat', 'อัตรา VAT ต้องอยู่ระหว่าง 0–100');
    const ls = lines();
    if (!ls.length) return 'กรุณาเพิ่มรายการอย่างน้อย 1 รายการ';
    if (ls.length > 300) return 'รายการมากเกินไป (ไม่เกิน 300 รายการ)';
    const i = ls.findIndex((l) => !l.description);
    if (i >= 0) return `รายการที่ ${i + 1} ยังไม่ได้กรอกรายละเอียด`;
    if (ls.some((l) => l.qty < 0)) return 'จำนวนต้องไม่ติดลบ (ส่วนลดให้ใส่ราคาต่อหน่วยติดลบแทน)';
    if (ls.some((l) => Math.abs(l.qty) > 99999999 || Math.abs(l.unit_price) > 999999999)) return 'จำนวนหรือราคาสูงเกินกว่าที่ระบบรองรับ';
    if (calcTotals(ls, vat, num(f.wht.value)).total < 0) return 'ยอดรวมของใบแจ้งหนี้ต้องไม่ติดลบ';
    return '';
  }

  async function save() {
    if (st.busy) return;
    const problem = validate();
    showError(problem);
    if (problem) return;
    st.busy = true;
    saveBtn.disabled = true; cancelBtn.disabled = true;
    const label = saveBtn.textContent;
    saveBtn.replaceChildren(h('span', { class: 'spinner', style: 'width:14px;height:14px;border-top-color:#fff' }), ' กำลังบันทึก…');
    try {
      const v = values();
      const data = await saveDocument('invoice', {
        id: st.id,
        header: {
          company_id: invoiceIssuer(), customer_id: v.customer_id, doc_date: v.doc_date, due_date: v.due_date || null, project_id: v.project_id || null,
          milestone_id: v.milestone_id || null, quotation_id: st.quotationId || null,
          vat_rate: Number(v.vat_rate), wht_rate: num(v.wht_rate), note: text(v.note),
        },
        items: lines().map((l) => ({ description: l.description, qty: l.qty, unit: l.unit, unit_price: l.unit_price })),
        expectedUpdatedAt: st.updatedAt ?? null,
      });
      if (!data?.id) throw new Error('บันทึกไม่สำเร็จ: ระบบไม่ได้ส่งเลขที่เอกสารกลับมา กรุณาลองใหม่');
      st.id = data.id; st.docNo = data.doc_no; st.updatedAt = data.updated_at; st.saved = true; st.dirty = false;
      dropStash();
      toast(`บันทึกใบแจ้งหนี้ ${data.doc_no} แล้ว · ยอดรวม ${fmt.money(data.total)} บาท`);
      ctx.navigate('finance/invoices/' + data.id);
    } catch (e) {
      showError(dbError(e));
      toast('บันทึกไม่สำเร็จ ข้อมูลที่กรอกยังอยู่ครบ', 'err');
    } finally {
      st.busy = false;
      saveBtn.disabled = false; cancelBtn.disabled = false;
      saveBtn.textContent = label;
    }
  }

  body.replaceChildren(
    h('div', { class: 'card' }, st.docNo ? h('div', { class: 'row', style: 'margin-bottom:12px' }, h('span', { class: 'num' }, st.docNo), statusBadge('draft', INV_STATUS)) : null,
      h('div', { class: 'fin-form' }, field('บริษัทผู้ออกเอกสาร', issuerField), wrap.customer, wrap.date, wrap.due, wrap.project, ...(MILESTONES_ON ? [wrap.milestone] : []), wrap.vat, wrap.wht, wrap.note)),
    h('div', { class: 'card' },
      h('div', { class: 'row', style: 'margin-bottom:12px' }, h('h3', { style: 'margin:0' }, 'รายการ'), quoteChip, h('span', { class: 'spacer' }),
        h('button', { class: 'btn small', type: 'button', onclick: pullQuotation }, icon('quote'), 'ดึงรายการจากใบเสนอราคา')),
      itemsHost),
    h('div', { class: 'card stack' }, errBox, totalsEl,
      h('div', { class: 'action-bar fin-actions' }, cancelBtn, saveBtn)));
  drawQuote();
  drawTotals();
  if (MILESTONES_ON && f.project.value) loadMilestones(init.milestone_id);
  if (!id) f.customer.focus();
}

const invoicesPage = page((el, ctx, scope) => {
  const [a, b] = ctx.params;
  if (a === 'new') return invoiceEditor(el, ctx, scope, null, b || null);
  if (a && b === 'edit') return invoiceEditor(el, ctx, scope, a, null);
  if (a && a !== 'period') return invoiceDetail(el, ctx, scope, a);
  return invoiceList(el, ctx, scope);
});

/* ============================================================ receipts & receivables */
const bucketOf = days => BUCKETS[agingIndex(days)].id;

async function receiptsPage(el, ctx, scope) {
  const tab = ctx.params[0] === 'history' ? 'history' : 'open';
  const w = can('write');
  let openRows = [];
  pageHeader(el, {
    title: 'รับชำระเงิน',
    subtitle: 'ลูกหนี้ค้างชำระตามอายุหนี้ และประวัติการรับเงิน',
    actions: w ? [{ label: 'บันทึกรับชำระ', icon: 'plus', primary: true, onClick: pickAndReceive }] : [],
  });
  const agingHost = h('div');
  function drawAgingChart() { agingHost.replaceChildren(chartSlot(() => import('./charts-finance.js'), { ...ctx, part: 'aging' }, { reserve: 'one' })); }
  if (ctx.params[0] === 'outstanding') el.append(overviewChip('ยอดค้างชำระ ณ วันนี้ · ทุกวันที่ออกใบแจ้งหนี้', 'finance/invoices'));
  if (tab === 'open') { el.append(agingHost); drawAgingChart(); }
  el.append(tabBar([['open', 'ลูกหนี้ค้างชำระ'], ['history', 'ประวัติรับชำระ']], tab, (t) => ctx.navigate(t === 'history' ? 'finance/receipts/history' : 'finance/receipts')));
  const body = h('div', { class: 'stack' });
  el.append(body);

  async function loadOpen() {
    const raw = await fetchAll(() => sb.from('erp_invoices')
      .select('id,company_id,doc_no,doc_date,due_date,status,total,paid_amount,customer_id,customer:erp_customers(name),project:erp_projects(code,name)')
      .in('status', OPEN).order('due_date', { ascending: true, nullsFirst: false }).order('doc_no').order('id'), Infinity);
    const today = fmt.today();
    return raw.map((r) => {
      const base = invoiceRow(r, today);
      const days = r.due_date ? dayDiff(today, r.due_date) : null;
      return { ...base, days, bucket: bucketOf(days) };
    }).filter((r) => r.outstanding > 0);
  }

  async function pickAndReceive() {
    await attempt(async () => {
      const rows = tab === 'open' && openRows.length ? openRows : await loadOpen();
      if (!rows.length) { toast('ไม่มีใบแจ้งหนี้ที่ค้างชำระ — ต้องออกใบแจ้งหนี้ก่อนจึงจะรับชำระได้', 'info'); return; }
      const picked = await openForm({
        title: 'เลือกใบแจ้งหนี้ที่รับชำระ',
        submitText: 'ถัดไป',
        fields: [{ key: 'invoice_id', label: 'ใบแจ้งหนี้ที่ค้างชำระ', type: 'select', required: true, full: true,
          options: rows.map((r) => ({ value: r.id, label: `${issuerCode(r.company_id)} · ${r.doc_no} · ${r.customer_name || '—'} · ค้าง ${fmt.money(r.outstanding)}` })) }],
      });
      if (picked?.invoice_id && await receiptForm(picked.invoice_id)) await refresh();
    });
  }

  async function drawOpen() {
    body.replaceChildren();
    loadingBox(body);
    openRows = scope.live(await loadOpen());
    let bucket = 'all', view = 'invoice', companyFilter = '';
    const statsEl = h('div', { class: 'fin-stats fin-aging' });
    const tableHost = h('div');
    const pick = (r) => (companyFilter === '' || String(r.company_id) === companyFilter) && (bucket === 'all' || r.bucket === bucket);
    const companySel = selectEl(companyOptions(), '', { 'aria-label': 'กรองตามบริษัท', class: 'input fin-filter' });
    const viewSel = selectEl([{ value: 'invoice', label: 'แสดงรายใบแจ้งหนี้' }, { value: 'customer', label: 'สรุปตามลูกค้า' }], view, { 'aria-label': 'มุมมอง', class: 'input fin-filter' });
    const csvBtn = h('button', { class: 'btn', type: 'button', onclick: exportCsv }, icon('download'), 'ส่งออก CSV');

    function drawStats() {
      const all = sumBy(openRows, (r) => r.outstanding);
      statsEl.replaceChildren(
        statCard({ source:openRows, field:'outstanding', label: 'ค้างรับทั้งหมด', value: fmt.money(all), detail: `${openRows.length} ใบ`, onClick: () => setBucket('all'), active: bucket === 'all' }),
        ...BUCKETS.map((b) => {
          const rs = openRows.filter((r) => r.bucket === b.id);
          return statCard({ source:rs, field:'outstanding', label: b.label, value: fmt.money(sumBy(rs, (r) => r.outstanding)), detail: `${rs.length} ใบ`, tone: rs.length && b.color === 'red' ? 'neg' : '', onClick: () => setBucket(b.id), active: bucket === b.id });
        }));
    }
    function setBucket(b) { bucket = bucket === b ? 'all' : b; drawStats(); drawTable(); }
    function byCustomer() {
      const map = new Map();
      for (const r of openRows.filter(pick)) {
        const key = r.customer_id || '-';
        if (!map.has(key)) map.set(key, { id: key, customer_name: r.customer_name || '—', count: 0, total: 0, current: 0, d30: 0, d60: 0, d90: 0, d90p: 0, undated: 0 });
        const g = map.get(key);
        g.count += 1; g.total = round2(g.total + r.outstanding); g[r.bucket] = round2(g[r.bucket] + r.outstanding);
      }
      return [...map.values()].sort((a, b) => b.total - a.total);
    }
    function drawTable() {
      const narrow = mqNarrow.matches;
      tableHost.replaceChildren();
      const receiveBtn = (r) => (w ? h('button', { class: 'btn small', type: 'button', onclick: async () => { if (await receiptForm(r.id)) await refresh(); } }, 'รับชำระ') : null);
      const ageCell = (r) => (r.days > 0 ? h('span', { class: 'badge ' + BUCKET_BADGE[r.bucket][1] }, `เกิน ${r.days} วัน`) : h('span', { class: 'badge ' + BUCKET_BADGE[r.bucket][1] }, r.days == null ? 'ไม่กำหนดวันครบ' : r.days === 0 ? 'ครบกำหนดวันนี้' : `อีก ${-r.days} วัน`));
      let columns, rows, search, onRow;
      if (view === 'customer') {
        rows = byCustomer(); search = ['customer_name']; onRow = null;
        const m = (key, label) => ({ key, label, align: 'right', format: (v) => (v ? fmt.money(v) : null) });
        columns = narrow
          ? [{ key: 'customer_name', label: 'ลูกค้า', format: (v, r) => h('div', null, v, sub(`${r.count} ใบ`)) }, m('total', 'ค้างชำระ')]
          : [{ key: 'customer_name', label: 'ลูกค้า' }, { key: 'count', label: 'จำนวนใบ', align: 'right' }, ...BUCKETS.map((b) => m(b.id, b.label)), { key: 'total', label: 'รวมค้างชำระ', align: 'right', format: (v) => h('b', null, fmt.money(v)) }];
      } else {
        rows = openRows.filter(pick); search = ['doc_no', 'company_code', 'customer_name', 'project_name'];
        if (routeAllowed(user(), 'finance/invoices')) onRow = (r) => ctx.navigate('finance/invoices/' + r.id);
        columns = narrow ? [
          { key: 'doc_no', label: 'ใบแจ้งหนี้', format: (v, r) => h('div', null, docWithIssuer(v, r.company_id), sub(r.customer_name || '—'), h('div', { style: 'margin-top:3px' }, ageCell(r))) },
          { key: 'outstanding', label: 'ค้างชำระ', align: 'right', format: (v, r) => h('div', null, h('div', null, h('b', null, fmt.money(v))), h('div', { style: 'margin-top:5px' }, receiveBtn(r))) },
        ] : [
          { key: 'doc_no', label: 'เลขที่', format: (v, r) => docWithIssuer(v, r.company_id) },
          { key: 'customer_name', label: 'ลูกค้า' },
          { key: 'project_name', label: 'โครงการ' },
          { key: 'due_date', label: 'ครบกำหนด', format: (v) => h('span', { class: 'nowrap' }, v ? fmt.date(v) : 'ไม่กำหนดวันครบ') },
          { key: 'days', label: 'อายุหนี้', format: (_, r) => ageCell(r) },
          { key: 'total', label: 'ยอดรวม', align: 'right', format: (v) => fmt.money(v) },
          { key: 'paid_amount', label: 'ชำระแล้ว', align: 'right', format: (v) => fmt.money(v) },
          { key: 'outstanding', label: 'ค้างชำระ', align: 'right', format: (v, r) => h('b', { class: r.days > 0 ? 'fin-neg' : '' }, fmt.money(v)) },
          ...(w ? [{ label: '', align: 'right', sortable: false, format: (_, r) => receiveBtn(r) }] : []),
        ];
      }
      dataTable(tableHost, { columns, rows, search, onRow, empty: openRows.length ? 'ไม่มีรายการในช่วงอายุหนี้นี้' : 'ไม่มีลูกหนี้ค้างชำระ' });
      const tools = tableHost.querySelector('.dt-tools');
      const box = tools?.querySelector('.dt-search');
      if (box) { box.placeholder = view === 'customer' ? 'ค้นหาลูกค้า…' : 'ค้นหาเลขที่ บริษัท ลูกค้า โครงการ…'; box.after(companySel, viewSel, csvBtn); } else tableHost.prepend(h('div', { class: 'dt-tools' }, companySel, viewSel, csvBtn));
    }
    function exportCsv() {
      const today = fmt.today();
      if (view === 'customer') {
        const rows = byCustomer();
        downloadCsv(`ลูกหนี้ค้างชำระ-ตามลูกค้า-${today}.csv`, [
          ['ลูกค้า', 'จำนวนใบ', ...BUCKETS.map((b) => b.label), 'รวมค้างชำระ'],
          ...rows.map((r) => [r.customer_name, r.count, ...BUCKETS.map((b) => r[b.id]), r.total]),
          ['รวม', rows.reduce((s, r) => s + r.count, 0), ...BUCKETS.map((b) => sumBy(rows, (r) => r[b.id])), sumBy(rows, (r) => r.total)],
        ]);
      } else {
        const rows = openRows.filter(pick);
        downloadCsv(`ลูกหนี้ค้างชำระ-${today}.csv`, [
          ['เลขที่ใบแจ้งหนี้', 'ลูกค้า', 'โครงการ', 'วันที่เอกสาร', 'ครบกำหนด', 'เกินกำหนด (วัน)', 'ช่วงอายุหนี้', 'ยอดรวม', 'ชำระแล้ว', 'ค้างชำระ'],
          ...rows.map((r) => [r.doc_no, r.customer_name, r.project_name, r.doc_date, r.due_date || '', r.days == null ? '' : Math.max(0, r.days), BUCKET_BADGE[r.bucket][0], r.total, r.paid_amount, r.outstanding]),
          ['รวม', '', '', '', '', '', '', sumBy(rows, (r) => r.total), sumBy(rows, (r) => r.paid_amount), sumBy(rows, (r) => r.outstanding)],
        ]);
      }
      toast('ส่งออกไฟล์ CSV แล้ว');
    }
    companySel.addEventListener('change', () => { companyFilter = companySel.value; drawStats(); drawTable(); });
    viewSel.addEventListener('change', () => { view = viewSel.value; drawTable(); });
    body.replaceChildren(statsEl, tableHost);
    drawStats();
    drawTable();
    scope.redraw = drawTable;
  }

  async function drawHistory() {
    body.replaceChildren();
    loadingBox(body);
    const range = overviewPeriod(ctx.params);
    const receipts = () => sb.from('erp_receipts')
      .select(`*, issuer:erp_company(${ISSUER_FIELDS}), invoice:erp_invoices(id,doc_no,total,status,milestone_id,customer:erp_customers(name))`)
      .order('doc_date', { ascending: false }).order('doc_no', { ascending: false }).order('id');
    const raw = scope.live(range
      ? await fetchAll(() => receipts().gte('doc_date', range.from).lt('doc_date', range.to), Infinity)
      : await run(receipts().limit(LIST_LIMIT)));
    const rows = raw.map((r) => ({
      ...r, amount: num(r.amount), wht_amount: num(r.wht_amount), applied: round2(num(r.amount) + num(r.wht_amount)),
      company_code: issuerCode(r.company_id),
      invoice_no: r.invoice?.doc_no || '', customer_name: r.invoice?.customer?.name || '', method_label: METHOD[r.method] || r.method,
    }));
    let companyFilter = '';
    const companySel = selectEl(companyOptions(), '', { 'aria-label': 'กรองตามบริษัท', class: 'input fin-filter' });
    const shown = () => rows.filter((r) => companyFilter === '' || String(r.company_id) === companyFilter);
    const month = fmt.today().slice(0, 7);
    const statsEl = h('div', { class: 'fin-stats' });
    function historyStats() {
      const inMonth = shown().filter(r => range || String(r.doc_date).startsWith(month));
      statsEl.replaceChildren(
        statCard({ source:inMonth, field:'amount', label: range ? 'เงินที่ได้รับในช่วงที่เลือก' : `รับเงิน ${monthLabel(month)}`, value: fmt.money(sumBy(inMonth, (r) => r.amount)), detail: `${inMonth.length} รายการ` }),
        statCard({ source:inMonth, field:'wht_amount', label: range ? 'ภาษีหัก ณ ที่จ่ายในช่วงที่เลือก' : `ถูกหัก ณ ที่จ่าย ${monthLabel(month)}`, value: fmt.money(sumBy(inMonth, (r) => r.wht_amount)), detail: 'ตามใบรับชำระ' }));
    }
    historyStats();
    const tableHost = h('div');
    const acts = (r) => h('div', { class: 'row', style: 'justify-content:flex-end;flex-wrap:nowrap;gap:2px' },
      h('button', { class: 'icon-btn', type: 'button', title: 'พิมพ์ใบเสร็จรับเงิน', 'aria-label': `พิมพ์ใบเสร็จ ${r.doc_no}`, onclick: () => printReceipt(r) }, icon('print')),
      w ? h('button', { class: 'icon-btn', type: 'button', title: 'แก้ไข', 'aria-label': `แก้ไข ${r.doc_no}`, onclick: async () => { if (await receiptForm(r.invoice_id, r)) await refresh(); } }, icon('edit')) : null,
      can('delete') ? h('button', { class: 'icon-btn', type: 'button', title: 'ลบ', 'aria-label': `ลบ ${r.doc_no}`, onclick: async () => { if (await deleteReceipt(r, r.invoice_no, r.invoice?.milestone_id)) await refresh(); } }, icon('trash')) : null);
    function drawTable() {
      const narrow = mqNarrow.matches;
      tableHost.replaceChildren();
      const columns = narrow ? [
        { key: 'doc_no', label: 'ใบรับชำระ', format: (v, r) => h('div', null, docWithIssuer(v, r.company_id), sub(fmt.date(r.doc_date) + ' · ' + r.method_label), sub(r.invoice_no + ' · ' + (r.customer_name || '—'))) },
        { key: range ? 'amount' : 'applied', label: range ? 'เงินที่ได้รับ' : 'ยอดตัดชำระ', align: 'right', format: (v, r) => h('div', null, h('b', null, fmt.money(v)), r.wht_amount ? sub('หัก ณ ที่จ่าย ' + fmt.money(r.wht_amount)) : null, acts(r)) },
      ] : [
        { key: 'doc_no', label: 'เลขที่', format: (v, r) => docWithIssuer(v, r.company_id) },
        { key: 'doc_date', label: 'วันที่รับ', format: (v) => h('span', { class: 'nowrap' }, fmt.date(v)) },
        { key: 'invoice_no', label: 'ใบแจ้งหนี้', format: (v) => h('span', { class: 'num nowrap' }, v) },
        { key: 'customer_name', label: 'ลูกค้า' },
        { key: 'method_label', label: 'วิธีชำระ', format: (v, r) => h('div', null, v, text(r.bank_ref) ? sub(r.bank_ref) : null) },
        { key: 'amount', label: 'เงินที่ได้รับ', align: 'right', format: (v) => fmt.money(v) },
        { key: 'wht_amount', label: 'หัก ณ ที่จ่าย', align: 'right', format: (v) => (v ? fmt.money(v) : null) },
        { key: 'applied', label: 'ยอดตัดชำระ', align: 'right', format: (v) => h('b', null, fmt.money(v)) },
        { label: '', align: 'right', sortable: false, format: (_, r) => acts(r) },
      ];
      dataTable(tableHost, {
        columns, rows: shown(), search: ['doc_no', 'company_code', 'invoice_no', 'customer_name', 'bank_ref'], empty: 'ยังไม่มีการรับชำระ',
        onRow: routeAllowed(user(), 'finance/invoices') ? (r) => ctx.navigate('finance/invoices/' + r.invoice_id) : null,
      });
      const box = tableHost.querySelector('.dt-search');
      if (box) { box.placeholder = 'ค้นหาเลขที่ บริษัท ลูกค้า เลขอ้างอิง…'; box.after(companySel); }
    }
    companySel.addEventListener('change', () => { companyFilter = companySel.value; historyStats(); drawTable(); });
    body.replaceChildren(statsEl, tableHost);
    drawTable();
    scope.redraw = drawTable;
    if (range) body.prepend(periodChip(range, 'finance/receipts/history', 'ตามวันที่รับเงิน'));
    if (!range && raw.length >= LIST_LIMIT) body.append(h('div', { class: 'muted fin-note' }, `แสดง ${LIST_LIMIT} รายการล่าสุด`));
  }

  const draw = () => (tab === 'history' ? drawHistory() : drawOpen());
  async function refresh() { try { await draw(); if (tab === 'open' && scope.alive) drawAgingChart(); } catch (e) { if (e !== STALE) toast(dbError(e), 'err'); } }
  scope.onNarrowChange(() => scope.redraw?.());
  await draw();
}

/* ============================================================ expenses */
async function expensesPage(el, ctx, scope) {
  const range = overviewPeriod(ctx.params);
  const documentId = UUID_RE.test(ctx.params[0] || '') ? ctx.params[0] : null;
  const unpaidOnly = ctx.params[0] === 'unpaid';   // from the overview ("เรายังต้องจ่าย"): everything not paid yet, whatever its date
  const w = can('write');
  pageHeader(el, {
    title: 'ค่าใช้จ่าย',
    subtitle: 'เอกสารค่าใช้จ่ายที่จ่ายแล้วใช้คำนวณเงินออกของระบบ ส่วนหน้า «ค่าใช้จ่ายบริษัท» สรุปยอดรายเดือนตามหมวด',
    actions: w ? [{ label: 'เพิ่มค่าใช้จ่าย', icon: 'plus', primary: true, onClick: () => edit(null) }] : [],
  });
  const body = h('div', { class: 'stack' });
  const expenseChart = h('div', { hidden: true }); // shown after the first rows are in (see the invoice list)
  function drawExpenseChart() { if (range || documentId || unpaidOnly) return; expenseChart.replaceChildren(chartSlot(() => import('./charts-finance.js'), { ...ctx, part: 'expenses' })); }
  if (documentId) el.append(overviewChip('ค่าใช้จ่ายที่เลือกจากเอกสารอ้างอิง', 'finance/expenses'));
  el.append(body, expenseChart);
  drawExpenseChart();
  loadingBox(body);

  const [projects, suppliers] = scope.live(await Promise.all([lookup('projects'), lookup('suppliers')]));
  const projName = (id) => { const p = projects.find((x) => x.id === id); return p ? `${p.code} ${p.name}` : ''; };
  const supName = (id) => suppliers.find((x) => x.id === id)?.name || '';
  let poList = null;   // loaded when the form first opens
  let rows = [], month = '', category = '', paidFilter = '', companyFilter = '', q = '';

  const monthSel = selectEl([{ value: '', label: `ทุกเดือน (${LIST_LIMIT} รายการล่าสุด)` }, ...recentMonths(36).map((m) => ({ value: m, label: monthLabel(m) }))], month, { 'aria-label': 'กรองตามเดือน', class: 'input fin-filter' });
  const catSel = selectEl([{ value: '', label: 'ทุกหมวด' }], '', { 'aria-label': 'กรองตามหมวด', class: 'input fin-filter' });
  const paidSel = selectEl([{ value: '', label: 'จ่ายแล้ว + ค้างจ่าย' }, { value: 'paid', label: 'จ่ายแล้ว' }, { value: 'unpaid', label: 'ค้างจ่าย' }], '', { 'aria-label': 'กรองตามสถานะจ่าย', class: 'input fin-filter' });
  const companySel = selectEl(companyOptions(), '', { 'aria-label': 'กรองตามบริษัท', class: 'input fin-filter' });
  const searchBox = h('input', { class: 'input dt-search', type: 'search', placeholder: 'ค้นหารายละเอียด เลขที่ โครงการ ผู้ขาย…', 'aria-label': 'ค้นหา' });
  const csvBtn = h('button', { class: 'btn', type: 'button', onclick: exportCsv }, icon('download'), 'ส่งออก CSV');
  const sumEl = h('div', { class: 'fin-stats' });
  const tableHost = h('div');
  let table = null;

  const filtered = () => rows.filter((r) => (!category || r.category === category)
    && (!companyFilter || String(r.company_id) === companyFilter)
    && (!paidFilter || (paidFilter === 'paid') === !!r.paid)
    && (!q || [r.doc_no, r.company_code, r.description, r.category, r.project_name, r.supplier_name, r.po_no, r.note].some((s) => String(s || '').toLowerCase().includes(q))));

  // pending = first paint before the rows arrive: the same three cards, so the tools and the table below do not jump.
  function drawSummary(list, pending = false) {
    if (pending) {
      sumEl.replaceChildren(...['ค่าใช้จ่ายตามตัวกรอง', 'VAT ซื้อ', 'ค้างจ่าย'].map((label) => statCard({ label, value: '…', detail: 'กำลังโหลด…' })));
      return;
    }
    const unpaid = list.filter((r) => !r.paid);
    sumEl.replaceChildren(
      statCard({ source:list, field:(range ? 'gross' : 'amount'), label: range ? 'จ่ายเงินจริงรวม VAT' : month ? `ค่าใช้จ่าย ${monthLabel(month)}` : 'ค่าใช้จ่ายตามตัวกรอง', value: fmt.money(sumBy(list, r => range ? r.gross : r.amount)), detail: range ? list.length + ' รายการ' : `${list.length} รายการ (ก่อน VAT)` }),
      statCard({ source:list, field:'vat_amount', label: 'VAT ซื้อ', value: fmt.money(sumBy(list, (r) => r.vat_amount)), detail: `รวมจ่าย ${fmt.money(sumBy(list, (r) => r.gross))} บาท` }),
      statCard({ source:unpaid, field:'gross', label: 'ค้างจ่าย', value: fmt.money(sumBy(unpaid, (r) => r.gross)), detail: `${unpaid.length} รายการ`, tone: unpaid.length ? 'neg' : '' }));
  }
  function apply() { const list = filtered(); drawSummary(list); table?.update(list); }

  function drawTable() {
    const narrow = mqNarrow.matches;
    const paidBadge = (r) => (r.paid ? h('span', { class: 'badge green' }, 'จ่ายแล้ว') : h('span', { class: 'badge amber' }, 'ค้างจ่าย'));
    const delBtn = (r) => (can('delete') ? h('button', { class: 'icon-btn', type: 'button', title: 'ลบ', 'aria-label': `ลบ ${r.doc_no || r.description}`, onclick: () => remove(r) }, icon('trash')) : null);
    const columns = narrow ? [
      { key: 'doc_date', label: 'รายการ', format: (v, r) => h('div', null, h('div', null, issuerBadge(r.company_id), ' ', r.description || '—'), sub((range ? 'จ่าย ' + fmt.date(r.paid_date) : fmt.date(v)) + ' · ' + r.category), r.project_name ? sub(r.project_name) : null) },
      { key: range ? 'gross' : 'amount', label: range ? 'จ่ายรวม VAT' : 'จำนวนเงิน', align: 'right', format: (v, r) => h('div', null, h('b', null, fmt.money(v)), h('div', { style: 'margin-top:3px' }, paidBadge(r)), delBtn(r)) },
    ] : [
      { key: range ? 'paid_date' : 'doc_date', label: range ? 'วันที่จ่าย' : 'วันที่', format: (v) => h('span', { class: 'nowrap' }, fmt.date(v)) },
      { key: 'doc_no', label: 'เลขที่', format: (v, r) => (v ? docWithIssuer(v, r.company_id) : issuerBadge(r.company_id)) },
      { key: 'category', label: 'หมวด', format: (v) => h('span', { class: 'badge gray' }, v) },
      { key: 'description', label: 'รายละเอียด', format: (v, r) => h('div', null, v || '—', r.po_no ? sub('ใบสั่งซื้อ ' + r.po_no) : null) },
      { key: 'project_name', label: 'โครงการ' },
      { key: 'supplier_name', label: 'ผู้ขาย' },
      { key: 'amount', label: 'จำนวนเงิน', align: 'right', format: (v) => fmt.money(v) },
      { key: 'vat_amount', label: 'VAT', align: 'right', format: (v) => (v ? fmt.money(v) : null) },
      { key: 'paid', label: 'การจ่าย', format: (_, r) => h('div', { class: 'nowrap' }, paidBadge(r), r.paid && r.paid_date ? sub(fmt.date(r.paid_date)) : null) },
      ...(can('delete') ? [{ label: '', align: 'right', sortable: false, format: (_, r) => delBtn(r) }] : []),
    ];
    tableHost.replaceChildren();
    table = dataTable(tableHost, {
      columns, rows: filtered(), onRow: w ? edit : null,
      empty: rows.length ? 'ไม่มีค่าใช้จ่ายที่ตรงกับตัวกรอง' : unpaidOnly ? 'ตอนนี้ไม่มีค่าใช้จ่ายค้างจ่าย' : (month ? `ยังไม่มีค่าใช้จ่ายในเดือน ${monthLabel(month)}` : 'ยังไม่มีค่าใช้จ่าย'),
    });
  }

  async function load() {
    const expenses = () => sb.from('erp_expenses').select('*, po:erp_purchase_orders(doc_no)').order('doc_date', { ascending: false }).order('created_at', { ascending: false }).order('id');
    const raw = scope.live(documentId ? await run(expenses().eq('id', documentId)) : range
      ? await fetchAll(() => expenses().eq('paid', true).gte('paid_date', range.from).lt('paid_date', range.to), Infinity)
      : unpaidOnly ? await fetchAll(() => expenses().eq('paid', false), Infinity)
      : await run(month ? expenses().gte('doc_date', month + '-01').lte('doc_date', monthEnd(month)).limit(2000) : expenses().limit(LIST_LIMIT)));
    rows = raw.map((r) => ({
      ...r, amount: num(r.amount), vat_amount: num(r.vat_amount), gross: round2(num(r.amount) + num(r.vat_amount)),
      company_code: issuerCode(r.company_id),
      project_name: projName(r.project_id), supplier_name: supName(r.supplier_id), po_no: r.po?.doc_no || '',
    }));
    const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));
    if (category && !cats.includes(category)) category = '';
    catSel.replaceChildren(h('option', { value: '' }, 'ทุกหมวด'), ...cats.map((c) => h('option', { value: c }, c)));
    catSel.value = category;
    apply();
  }
  const reload = () => attempt(load);

  async function loadPoList() {
    if (!poList) poList = await run(sb.from('erp_purchase_orders').select('id,company_id,doc_no,supplier_id,project_id,status').is('deleted_at', null).order('doc_date', { ascending: false }).order('doc_no', { ascending: false }).limit(LIST_LIMIT));
    return poList;
  }

  async function edit(row) {
    if (!w) return;
    let pos;
    try { pos = await loadPoList(); } catch (e) { toast(dbError(e), 'err'); return; }
    let vatRate = 7;
    try { vatRate = num((await company())?.vat_rate ?? 7); } catch { /* keep default */ }
    const state = { id: row?.id || null, newId: row ? null : uuid(), docNo: row?.doc_no || null };
    const cats = [...new Set([...EXPENSE_CATEGORIES, ...rows.map((r) => r.category), row?.category].filter(Boolean))];
    let initialValues, formApi;
    let version = row?.updated_at;
    let companyChosen = Boolean(row) || Boolean(companyFilter);
    const saved = await openForm({
      title: row ? `แก้ไขค่าใช้จ่าย ${row.doc_no || ''}` : 'เพิ่มค่าใช้จ่าย',
      wide: true,
      values: row
        ? { company_id: row.company_id, doc_date: row.doc_date, category: row.category, description: row.description, project_id: row.project_id, supplier_id: row.supplier_id, po_id: row.po_id, amount: row.amount, vat_amount: row.vat_amount, paid: row.paid, paid_date: row.paid_date, note: row.note || '' }
        : { company_id: companyFilter || '1', doc_date: fmt.today(), category: 'ทั่วไป', description: '', amount: null, vat_amount: 0, paid: false, paid_date: null, note: '' },
      fields: [
        { key: 'doc_date', label: 'วันที่', type: 'date', required: true },
        { key: 'company_id', label: 'บริษัทผู้จ่าย', type: 'select', required: true, options: companyOptions().slice(1) },
        { key: 'category', label: 'หมวด', type: 'select', required: true, options: cats.map((c) => ({ value: c, label: c })) },
        { key: 'description', label: 'รายละเอียด', type: 'text', required: true, full: true, maxlength: 500, placeholder: 'เช่น ค่าเดินทางสำรวจภาคสนาม จ.เชียงใหม่' },
        { key: 'amount', label: 'จำนวนเงินก่อน VAT (บาท)', type: 'money', required: true, min: 0.01, max: 999999999999 },
        { key: 'vat_amount', label: 'VAT (บาท)', type: 'money', min: 0, max: 999999999999, help: 'ใส่ 0 ถ้าไม่มีใบกำกับภาษี' },
        { key: 'project_id', label: 'โครงการ (ถ้ามี)', type: 'select', placeholder: '— ไม่ผูกโครงการ —', options: projects.filter((p) => p.status !== 'cancelled' || p.id === row?.project_id).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` })) },
        { key: 'supplier_id', label: 'ผู้ขาย (ถ้ามี)', type: 'select', placeholder: '— ไม่ระบุ —', options: suppliers.filter((s) => s.active !== false || s.id === row?.supplier_id).map((s) => ({ value: s.id, label: s.name })) },
        { key: 'po_id', label: 'ใบสั่งซื้อที่เกี่ยวข้อง (ถ้ามี)', type: 'select', full: true, placeholder: '— ไม่อ้างอิงใบสั่งซื้อ —',
          options: pos.filter((p) => p.status !== 'cancelled' || p.id === row?.po_id).map((p) => ({ value: p.id, label: `${issuerCode(p.company_id)} · ${p.doc_no}${supName(p.supplier_id) ? ' · ' + supName(p.supplier_id) : ''}${projName(p.project_id) ? ' · ' + projName(p.project_id) : ''}` })),
          help: 'ระบบรวมยอดใบสั่งซื้อนี้ในต้นทุนโครงการแล้ว' },
        { key: 'paid', label: 'จ่ายเงินแล้ว', type: 'checkbox' },
        { key: 'paid_date', label: 'วันที่จ่าย', type: 'date' },
        { key: 'note', label: 'หมายเหตุ', type: 'textarea', maxlength: 1000 },
      ],
      extra(host, api) {
        formApi = api;
        initialValues = api.getValues();
        host.append(h('div', { class: 'row' },
          h('button', { class: 'btn small', type: 'button', onclick: () => { api.setValue('vat_amount', pct(round2(api.getValues().amount), vatRate)); api.markDirty?.(); } }, `คิด VAT ${fmt.num(vatRate, 2)}% จากจำนวนเงิน`),
          h('span', { class: 'muted fin-note' }, 'จำนวนเงินที่บันทึกเป็นยอดก่อน VAT')));
        api.onChange((key, v) => {
          if (key === 'company_id') companyChosen = true;
          if (!companyChosen && (key === 'project_id' || key === 'po_id')) {
            const linked = key === 'project_id' ? projects.find(p => p.id === v.project_id) : pos.find(p => p.id === v.po_id);
            if (linked) api.setValue('company_id', String(linked.company_id));
          }
          if (key === 'paid' && v.paid && !v.paid_date) api.setValue('paid_date', v.doc_date || fmt.today());
          if (key === 'po_id' && v.po_id) {
            const po = pos.find((p) => p.id === v.po_id);
            if (po?.supplier_id && !v.supplier_id) api.setValue('supplier_id', po.supplier_id);
            if (po?.project_id && !v.project_id) api.setValue('project_id', po.project_id);
          }
        });
      },
      async onSubmit(v) {
        const issuer = Number(v.company_id);
        for (const [label, linked] of [['โครงการ', projects.find(p => p.id === v.project_id)], ['ใบสั่งซื้อ', pos.find(p => p.id === v.po_id)]]) {
          if (linked && linked.company_id !== issuer) {
            throw new Error(`${label}เป็นของบริษัท ${issuerCode(linked.company_id)} แต่บริษัทผู้จ่ายคือ ${issuerCode(issuer)} กรุณาเลือกให้ตรงกัน`);
          }
        }
        const rec = {
          company_id: issuer, doc_date: v.doc_date, category: v.category || 'ทั่วไป', description: text(v.description),
          project_id: v.project_id || null, supplier_id: v.supplier_id || null, po_id: v.po_id || null,
          amount: round2(v.amount), vat_amount: round2(v.vat_amount), paid: !!v.paid,
          paid_date: v.paid ? (v.paid_date || v.doc_date) : null, note: text(v.note),
        };
        if (rec.amount <= 0) throw new Error('จำนวนเงินต้องมากกว่า 0');
        if (rec.vat_amount > rec.amount) throw new Error('VAT ต้องไม่มากกว่าจำนวนเงิน');
        if (!state.id) {
          if (!state.docNo) state.docNo = await nextDocNo('EX');   // kept for a retry
          state.id = await insertOnce('erp_expenses', state.newId, { ...rec, doc_no: state.docNo }, rec);
        } else {
          const changes = Object.fromEntries(Object.entries(rec).filter(([key]) =>
            v[key] !== initialValues[key] || (key === 'paid_date' && v.paid !== initialValues.paid)));
          if (!Object.keys(changes).length) return;
          const up = await run(sb.from('erp_expenses').update(changes).eq('id', state.id)
            .eq('updated_at', version).select('id'));
          if (!up.length) {
            const latest = await run(sb.from('erp_expenses').select('*').eq('id', state.id).maybeSingle());
            if (!latest || latest.updated_at === version) throw new Error('บันทึกไม่ได้ รายการอาจถูกลบหรือสิทธิ์ของคุณเปลี่ยนไป');
            const previous = initialValues;
            for (const key of Object.keys(previous)) formApi.setValue(key, latest[key]);
            initialValues = formApi.getValues();
            version = latest.updated_at;
            const overlaps = [];
            for (const key of Object.keys(changes)) {
              if (initialValues[key] !== previous[key] && initialValues[key] !== v[key]) {
                const input = formApi.field(key);
                const label = input?.labels?.[0]?.textContent.replace(/\*$/, '') || key;
                const current = input?.selectedOptions?.[0]?.textContent ?? initialValues[key];
                overlaps.push(`${label} (ค่าล่าสุด ${current ?? '—'})`);
              }
              formApi.setValue(key, v[key]);
            }
            const warning = overlaps.length ? ' แก้ช่องเดียวกัน: ' + overlaps.join(', ') + ' หากบันทึกอีกครั้งจะใช้ค่าที่คุณกรอก' : '';
            throw new Error('มีคนอื่นแก้ไขรายการนี้ก่อนแล้ว ระบบโหลดข้อมูลล่าสุดและเก็บช่องที่คุณแก้ไว้ กรุณาตรวจแล้วกดบันทึกอีกครั้ง' + warning);
          }
        }
      },
    });
    if (saved) { toast(row ? 'บันทึกการแก้ไขแล้ว' : `เพิ่มค่าใช้จ่าย ${state.docNo} แล้ว`); await reload(); if (scope.alive) drawExpenseChart(); }
  }

  async function remove(r) {
    if (!can('delete')) return;
    if (!(await confirmBox(`ลบค่าใช้จ่าย ${r.doc_no || ''} "${r.description}" จำนวน ${fmt.money(r.amount)} บาท?`, { okText: 'ลบ', danger: true }))) return;
    const ok = await attempt(async () => {
      const gone = await run(sb.from('erp_expenses').delete().eq('id', r.id).select('id'));
      if (!gone.length) throw new Error('ลบไม่ได้: ไม่พบรายการนี้ หรือคุณไม่มีสิทธิ์ลบ');
      return true;
    });
    if (ok) { toast('ลบค่าใช้จ่ายแล้ว'); await reload(); if (scope.alive) drawExpenseChart(); }
  }

  function exportCsv() {
    const list = filtered();
    if (!list.length) { toast('ไม่มีรายการให้ส่งออก', 'info'); return; }
    downloadCsv(`ค่าใช้จ่าย-${month || fmt.today()}.csv`, [
      ['วันที่', 'เลขที่', 'หมวด', 'รายละเอียด', 'โครงการ', 'ผู้ขาย', 'ใบสั่งซื้อ', 'จำนวนเงินก่อน VAT', 'VAT', 'รวม', 'จ่ายแล้ว', 'วันที่จ่าย', 'หมายเหตุ'],
      ...list.map((r) => [r.doc_date, r.doc_no || '', r.category, r.description, r.project_name, r.supplier_name, r.po_no, r.amount, r.vat_amount, r.gross, r.paid ? 'จ่ายแล้ว' : 'ค้างจ่าย', r.paid_date || '', r.note || '']),
      ['รวม', '', '', '', '', '', '', sumBy(list, (r) => r.amount), sumBy(list, (r) => r.vat_amount), sumBy(list, (r) => r.gross), '', '', ''],
    ]);
    toast('ส่งออกไฟล์ CSV แล้ว');
  }

  monthSel.addEventListener('change', () => { month = monthSel.value; reload(); });
  catSel.addEventListener('change', () => { category = catSel.value; apply(); });
  paidSel.addEventListener('change', () => { paidFilter = paidSel.value; apply(); });
  companySel.addEventListener('change', () => { companyFilter = companySel.value; apply(); });
  searchBox.addEventListener('input', () => { q = searchBox.value.trim().toLowerCase(); apply(); });

  drawSummary([], true);
  if (range) body.before(periodChip(range, 'finance/expenses', 'จ่ายแล้วตามวันที่จ่าย'));
  if (unpaidOnly) body.before(overviewChip('ค่าใช้จ่ายที่ยังไม่ได้จ่าย ณ วันนี้ · ทุกวันที่บันทึก', 'finance/expenses'));
  body.replaceChildren(sumEl, h('div', { class: 'filter-bar fin-tools' }, searchBox, companySel, range || unpaidOnly ? null : monthSel, catSel, range || unpaidOnly ? null : paidSel, h('span', { class: 'spacer' }), csvBtn), tableHost);
  drawTable();
  scope.onNarrowChange(drawTable);
  try { await load(); } finally { expenseChart.hidden = Boolean(range || unpaidOnly); }
}

/* ============================================================ profit report */
async function profitPage(el, ctx, scope) {
  const tab = ctx.params[0] === 'monthly' ? 'monthly' : 'projects';
  pageHeader(el, { title: 'รายงานกำไร', subtitle: 'กำไรขั้นต้นรายโครงการ และสรุปรายเดือน' });
  const projectChart = chartSlot(() => import('./charts-finance.js'), { ...ctx, part: 'profit' }, { reserve: 'one' });
  el.append(tabBar([['projects', 'กำไรรายโครงการ'], ['monthly', 'สรุปรายเดือน']], tab, (t) => ctx.navigate(t === 'monthly' ? 'finance/profit/monthly' : 'finance/profit')));
  const body = h('div', { class: 'stack' });
  // Keep the selected monthly report above the separate project ranking.
  el.append(...(tab === 'monthly' ? [body, projectChart] : [projectChart, body]));
  loadingBox(body);
  const tfootCell = (v, cls) => h('td', { class: 'right ' + (cls || '') }, v);

  if (tab === 'projects') {
    const [raw, cashByProject] = scope.live(await Promise.all([
      fetchAll(() => sb.from('erp_project_summary').select('*').order('code', { ascending: false }).order('project_id')),
      projectCashReceipts(),
    ]));
    const base = raw.map((r) => {
      const po = round2(r.po_cost), imp = num(r.import_cost), exp = num(r.expense_cost);   // po_cost = Σ subtotal × rate: up to 8 decimals
      return { ...r, contract_value: num(r.contract_value), invoiced: num(r.invoiced), cashReceived: cashByProject.get(r.project_id) ?? 0,
        po_cost: po, import_cost: imp, expense_cost: exp, cost: round2(po + imp + exp) };
    });
    let basis = 'invoiced', status = '', company = '', q = '';
    const basisSel = selectEl([{ value: 'invoiced', label: 'คิดกำไรจาก: ยอดวางบิล (ก่อน VAT)' }, { value: 'contract_value', label: 'คิดกำไรจาก: มูลค่าสัญญา' }], basis, { 'aria-label': 'ฐานคิดกำไร', class: 'input fin-filter' });
    const statusSel = selectEl([{ value: '', label: 'ทุกสถานะโครงการ' }, ...Object.entries(PROJECT_STATUS).map(([value, [label]]) => ({ value, label }))], status, { 'aria-label': 'กรองตามสถานะโครงการ', class: 'input fin-filter' });
    const companySel = selectEl(companyOptions(), '', { 'aria-label': 'กรองตามบริษัท', class: 'input fin-filter' });
    const searchBox = h('input', { class: 'input dt-search', type: 'search', placeholder: 'ค้นหารหัสหรือชื่อโครงการ…', 'aria-label': 'ค้นหา' });
    const csvBtn = h('button', { class: 'btn', type: 'button', onclick: exportCsv }, icon('download'), 'ส่งออก CSV');
    const statsEl = h('div', { class: 'fin-stats' });
    const tableHost = h('div');
    const cashLabel = 'รับตามใบแจ้งหนี้โครงการ (รวม VAT)';

    const compute = () => base
      .filter((r) => (!status || r.status === status) && (!company || String(r.company_id) === company)
        && (!q || `${r.code} ${r.name} ${issuerCode(r.company_id)}`.toLowerCase().includes(q)))
      .map((r) => { const revenue = r[basis]; const profit = round2(revenue - r.cost); return { ...r, revenue, profit, margin: revenue > 0 ? profit / revenue * 100 : null }; });
    const totalsOf = (list) => {
      const t = { contract_value: 0, invoiced: 0, cashReceived: 0, po_cost: 0, import_cost: 0, expense_cost: 0, cost: 0, revenue: 0, profit: 0 };
      for (const k of Object.keys(t)) t[k] = sumBy(list, (r) => r[k]);
      t.margin = t.revenue > 0 ? t.profit / t.revenue * 100 : null;
      return t;
    };
    const marginText = (m) => (m == null ? '—' : fmt.num(m, 1) + '%');

    function draw() {
      const list = compute(), t = totalsOf(list);
      const narrow = mqNarrow.matches;
      statsEl.replaceChildren(
        statCard({ source:list, field:'revenue', label: basis === 'invoiced' ? 'รายได้ (วางบิลแล้ว ก่อน VAT)' : 'รายได้ (มูลค่าสัญญา)', value: fmt.money(t.revenue), detail: `${list.length} โครงการ` }),
        statCard({ source:list, field:'cost', label: 'ต้นทุนรวม', value: fmt.money(t.cost), detail: `สั่งซื้อ ${fmt.money(t.po_cost)} · นำเข้า ${fmt.money(t.import_cost)} · อื่น ๆ ${fmt.money(t.expense_cost)}` }),
        statCard({ source:list, field:'profit', label: 'กำไรขั้นต้น', value: fmt.money(t.profit), detail: 'อัตรากำไร ' + marginText(t.margin), tone: t.profit < 0 ? 'neg' : t.profit > 0 ? 'pos' : '' }),
        statCard({ source:list, field:'cashReceived', label: cashLabel, value: fmt.money(t.cashReceived), detail: 'เงินที่ได้รับจริงหลังหักภาษี ณ ที่จ่าย' }));
      const head = narrow
        ? ['โครงการ', 'รายได้ / ต้นทุน', 'กำไร']
        : ['โครงการ', 'สถานะ', 'มูลค่าสัญญา', 'วางบิลแล้ว (ก่อน VAT)', cashLabel, 'ต้นทุน', 'กำไร', '% กำไร'];
      const cashDetail = (value) => sub('รับจริง ' + fmt.money(value));
      const costParts = (r) => {
        const parts = [['สั่งซื้อ', r.po_cost], ['นำเข้า', r.import_cost], ['อื่น ๆ', r.expense_cost]].filter(([, v]) => v);
        return parts.length ? h('div', { class: 'fin-sub fin-wrap' }, parts.map(([k, v], i) => [i ? ' · ' : '', h('span', { class: 'nowrap' }, `${k} ${fmt.money(v)}`)])) : null;
      };
      const thead = h('thead', null, h('tr', null, head.map((t2, i) => h('th', { class: i === 0 || (!narrow && i === 1) ? '' : 'right' }, t2))));
      const tbody = h('tbody', null, list.length ? list.map((r) => (narrow
        ? h('tr', null,
          h('td', null, h('div', { class: 'num' }, issuerBadge(r.company_id), ' ', r.code), sub(r.name), h('div', { style: 'margin-top:3px' }, statusBadge(r.status, PROJECT_STATUS))),
          h('td', { class: 'right' }, fmt.money(r.revenue), sub('ต้นทุน ' + fmt.money(r.cost)), cashDetail(r.cashReceived)),
          h('td', { class: 'right' }, h('b', { class: signClass(r.profit) }, fmt.money(r.profit)), sub(marginText(r.margin))))
        : h('tr', null,
          h('td', null, h('span', { class: 'num nowrap' }, issuerBadge(r.company_id), ' ', r.code), sub(r.name)),
          h('td', null, statusBadge(r.status, PROJECT_STATUS)),
          h('td', { class: 'right' }, fmt.money(r.contract_value)), h('td', { class: 'right' }, fmt.money(r.invoiced)), h('td', { class: 'right' }, fmt.money(r.cashReceived)),
          h('td', { class: 'right' }, fmt.money(r.cost), costParts(r)), h('td', { class: 'right' }, h('b', { class: signClass(r.profit) }, fmt.money(r.profit))),
          h('td', { class: 'right ' + signClass(r.profit) }, marginText(r.margin)))))
        : h('tr', null, h('td', { colspan: head.length }, h('div', { class: 'empty' }, h('div', { class: 'big' }, icon('chart')), h('div', null, base.length ? 'ไม่มีโครงการที่ตรงกับตัวกรอง' : 'ยังไม่มีโครงการ — เพิ่มโครงการที่เมนู โครงการ ก่อน')))));
      const tfoot = list.length ? h('tfoot', null, narrow
        ? h('tr', null, h('td', null, `รวม ${list.length} โครงการ`), h('td', { class: 'right' }, fmt.money(t.revenue), sub('ต้นทุน ' + fmt.money(t.cost)), cashDetail(t.cashReceived)), h('td', { class: 'right ' + signClass(t.profit) }, fmt.money(t.profit), sub(marginText(t.margin))))
        : h('tr', null, h('td', { colspan: 2 }, `รวม ${list.length} โครงการ`), tfootCell(fmt.money(t.contract_value)), tfootCell(fmt.money(t.invoiced)), tfootCell(fmt.money(t.cashReceived)),
          h('td', { class: 'right' }, fmt.money(t.cost), costParts(t)),
          tfootCell(fmt.money(t.profit), signClass(t.profit)), tfootCell(marginText(t.margin), signClass(t.profit)))) : null;
      tableHost.replaceChildren(h('div', { class: 'dt-scroll' }, h('table', { class: 'dt fin-report' }, thead, tbody, tfoot)));
    }
    function exportCsv() {
      const list = compute(), t = totalsOf(list);
      if (!list.length) { toast('ไม่มีรายการให้ส่งออก', 'info'); return; }
      const m = (x) => (x == null ? '' : Math.round(x * 10) / 10);
      downloadCsv(`รายงานกำไรรายโครงการ-${fmt.today()}.csv`, [
        ['บริษัท', 'รหัสโครงการ', 'ชื่อโครงการ', 'สถานะ', 'มูลค่าสัญญา', 'วางบิลแล้ว (ก่อน VAT)', cashLabel, 'ต้นทุน PO', 'ต้นทุนนำเข้า', 'ค่าใช้จ่ายอื่น', 'ต้นทุนรวม', basis === 'invoiced' ? 'กำไร (จากยอดวางบิล)' : 'กำไร (จากมูลค่าสัญญา)', '% กำไร'],
        ...list.map((r) => [issuerCode(r.company_id), r.code, r.name, (PROJECT_STATUS[r.status] || [r.status])[0], r.contract_value, r.invoiced, r.cashReceived, r.po_cost, r.import_cost, r.expense_cost, r.cost, r.profit, m(r.margin)]),
        ['รวม', '', '', '', t.contract_value, t.invoiced, t.cashReceived, t.po_cost, t.import_cost, t.expense_cost, t.cost, t.profit, m(t.margin)],
      ]);
      toast('ส่งออกไฟล์ CSV แล้ว');
    }
    basisSel.addEventListener('change', () => { basis = basisSel.value; draw(); });
    statusSel.addEventListener('change', () => { status = statusSel.value; draw(); });
    companySel.addEventListener('change', () => { company = companySel.value; draw(); });
    searchBox.addEventListener('input', () => { q = searchBox.value.trim().toLowerCase(); draw(); });
    body.replaceChildren(statsEl, h('div', { class: 'filter-bar fin-tools' }, searchBox, companySel, statusSel, basisSel, h('span', { class: 'spacer' }), csvBtn), tableHost,
      h('div', { class: 'muted fin-note' }, 'ต้นทุน = ใบสั่งซื้อ (ไม่รวมร่าง/ยกเลิก แปลงเป็นบาท) + ค่าขนส่ง/ภาษีนำเข้า + ค่าใช้จ่ายของโครงการที่ไม่ได้อ้างอิงใบสั่งซื้อ · ยอดวางบิลไม่รวมร่างและเอกสารที่ยกเลิก'));
    draw();
    scope.onNarrowChange(draw);
    return;
  }

  if(!routeAllowed(user(),'finance/income-register')) {
    body.replaceChildren(h('p',{},'สรุปกระแสเงินสดรายเดือนต้องมีสิทธิ์ดูทะเบียนรับเงินตามงาน'));return;
  }
  // ---- monthly summary
  const thisYear = Number(fmt.today().slice(0, 4));
  let year = /^\d{4}$/.test(ctx.params[1] || '') ? Number(ctx.params[1]) : thisYear;
  const yearSel = selectEl(Array.from({ length: 7 }, (_, i) => thisYear + 1 - i).map((y) => ({ value: y, label: `ปี ${y + 543} (${y})` })), year, { 'aria-label': 'เลือกปี', class: 'input fin-filter' });
  if (!yearSel.value || Number(yearSel.value) !== year) { year = thisYear; yearSel.value = String(year); }
  const csvBtn = h('button', { class: 'btn', type: 'button' }, icon('download'), 'ส่งออก CSV');
  const statsEl = h('div', { class: 'fin-stats' });
  const tableHost = h('div');
  body.replaceChildren(statsEl, h('div', { class: 'filter-bar fin-tools' }, yearSel, h('span', { class: 'spacer' }), csvBtn), tableHost);
  let months = [];
  let missingSubtotal = 0;

  async function load() {
    tableHost.replaceChildren();
    loadingBox(tableHost);
    const from = `${year}-01-01`, to = `${year}-12-31`;
    const [invs, recs, exps, payments] = scope.live(await Promise.all([
      fetchAll(() => sb.from('erp_invoices').select('id,doc_date,subtotal,total').in('status', BILLED).gte('doc_date', from).lte('doc_date', to).order('doc_date').order('id')),
      fetchAll(() => sb.from('erp_income_cash').select('id,doc_date,amount').gte('doc_date', from).lte('doc_date', to).order('doc_date').order('id')),
      fetchAll(() => sb.from('erp_expenses').select('id,doc_date,amount').gte('doc_date', from).lte('doc_date', to).order('doc_date').order('id')),
      fetchAll(() => sb.from('erp_expenses').select('id,paid,paid_date,amount,vat_amount').eq('paid', true)
        .gte('paid_date', from).lte('paid_date', to).order('paid_date').order('id')),
    ]));
    if (from.slice(0, 4) !== String(year)) return;
    months = monthlyFinance(year, invs, recs, exps, payments);
    missingSubtotal = invs.filter(r => r.subtotal == null || r.subtotal === '').length;
    draw();
  }
  const totals = () => Object.fromEntries(['invoiced', 'received', 'wht', 'expenses', 'cashIn', 'cashOut', 'net']
    .map(key => [key, sumBy(months, m => m[key])]));
  function draw() {
    if (!months.length) return;
    const t = totals();
    const narrow = mqNarrow.matches;
    const peak = Math.max(1, ...months.map((m) => Math.max(m.invoiced, m.received, m.expenses)));
    statsEl.replaceChildren(
      statCard({ source:months, field:'invoiced', label: `วางบิล ปี ${year + 543}`, value: fmt.money(t.invoiced), detail: 'ก่อน VAT ไม่รวมร่าง/ยกเลิก' + (missingSubtotal ? ` · ไม่นับ ${missingSubtotal} ใบที่ไม่มียอดก่อนภาษี` : '') }),
      statCard({ source:months, field:'received', label: 'เงินรับตามทะเบียน', value: fmt.money(t.received), detail: 'ตามวันที่รับเงินจริง' }),
      statCard({ source:months, field:'expenses', label: 'ค่าใช้จ่าย', value: fmt.money(t.expenses), detail: 'ก่อน VAT' }),
      statCard({ source:months, field:'net', label: 'เงินสดรับสุทธิหลังจ่าย', value: fmt.money(t.net), detail: `รับเงินจริง ${fmt.money(t.cashIn)} − จ่ายจริง ${fmt.money(t.cashOut)} บาท`, tone: t.net < 0 ? 'neg' : t.net > 0 ? 'pos' : '' }));
    const bar = (v, cls) => h('div', { class: 'fin-mini ' + cls, style: `width:${Math.round(v / peak * 100)}%${v > 0 ? '' : ';visibility:hidden'}`, title: fmt.money(v) });
    const head = narrow ? ['เดือน', 'ตามเอกสาร', 'เงินสด'] :
      ['เดือน', 'วางบิลก่อน VAT', 'เงินรับตามทะเบียน', 'ค่าใช้จ่ายก่อน VAT', 'เงินรับหักค่าใช้จ่ายก่อน VAT', 'รับเงินจริง', 'จ่ายจริงรวม VAT', 'เงินสดสุทธิ', ''];
    const reportRow = (m, label, footer = false) => {
      const difference = round2(m.received - m.expenses);
      const cell = (v, cls = '') => h('td', { class: 'right ' + cls }, fmt.money(v));
      const numbers = narrow ? [
        h('td', { class: 'right' }, 'วางบิล ' + fmt.money(m.invoiced), sub('รับตามทะเบียน ' + fmt.money(m.received)),
          sub('ค่าใช้จ่ายก่อน VAT ' + fmt.money(m.expenses)), sub('เงินรับหักค่าใช้จ่ายก่อน VAT ' + fmt.money(difference))),
        h('td', { class: 'right' }, 'รับ ' + fmt.money(m.cashIn), sub('จ่าย ' + fmt.money(m.cashOut)), sub('สุทธิ ' + fmt.money(m.net))),
      ] : [cell(m.invoiced), cell(m.received), cell(m.expenses), cell(difference), cell(m.cashIn), cell(m.cashOut), cell(m.net, signClass(m.net)),
        footer ? h('td', { class: 'fin-legend' }, h('span', { class: 'a' }, 'วางบิล'), h('span', { class: 'b' }, 'รับตามทะเบียน'), h('span', { class: 'c' }, 'ค่าใช้จ่าย')) :
          h('td', { class: 'fin-mini-cell', 'aria-hidden': 'true' }, bar(m.invoiced, 'a'), bar(m.received, 'b'), bar(m.expenses, 'c'))];
      return h('tr', null, h('td', { class: 'nowrap' }, label), ...numbers);
    };
    tableHost.replaceChildren(h('div', { class: 'dt-scroll' }, h('table', { class: 'dt fin-report' },
      h('thead', null, h('tr', null, head.map(x => h('th', null, x)))),
      h('tbody', null, months.map(m => reportRow(m, monthLabel(m.ym)))),
      h('tfoot', null, reportRow(t, 'รวมทั้งปี', true)))));
  }
  csvBtn.addEventListener('click', () => {
    if (!months.length) return;
    const t = totals();
    downloadCsv(`สรุปรายเดือน-${year + 543}.csv`, [
      ['เดือน', 'วางบิล (ก่อน VAT)', 'ค่าใช้จ่าย (ก่อน VAT)', 'ส่วนต่างเงินรับตามทะเบียนกับค่าใช้จ่ายก่อน VAT', 'รับเงินจริง', 'จ่ายจริงรวม VAT', 'เงินสดสุทธิ'],
      ...months.map((m) => [monthLabel(m.ym), m.invoiced, m.expenses, round2(m.received - m.expenses), m.cashIn, m.cashOut, m.net]),
      ['รวมทั้งปี', t.invoiced, t.expenses, round2(t.received - t.expenses), t.cashIn, t.cashOut, t.net],
    ]);
    toast('ส่งออกไฟล์ CSV แล้ว');
  });
  yearSel.addEventListener('change', () => { year = Number(yearSel.value); attempt(load); });
  scope.onNarrowChange(draw);
  await load();
}

/* ============================================================ module */
export default {
  id: 'finance',
  title: 'การเงิน',
  icon: 'money',
  order: 40,
  pages: [
    { id: 'invoices', title: 'ใบแจ้งหนี้', mount: invoicesPage },
    { id: 'receipts', title: 'รับชำระเงิน', mount: page(receiptsPage) },
    { id: 'sales-history', title: 'ยอดขายย้อนหลัง', mount: async root => (await import('./sales-history.js')).mountSalesHistory(root) },
    { id: 'income-register', title: 'ทะเบียนรับเงินตามงาน', mount: (root,ctx) => mountIncomeRegister(root,downloadCsv,ctx.params) },
    { id: 'expenses', title: 'ค่าใช้จ่าย', mount: page(expensesPage) },
    { id: 'company-costs', title: 'ค่าใช้จ่ายบริษัท', mount: mountCompanyCosts },
    { id: 'guarantees', title: 'หนังสือค้ำประกัน (LG)', mount: mountGuarantees },
    { id: 'profit', title: 'รายงานกำไร', mount: page(profitPage) },
  ],
};
