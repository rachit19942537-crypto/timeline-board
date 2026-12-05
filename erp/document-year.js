import { sb, h, fmt } from './core.js';

const validYear = value => /^(all|unknown|\d{4})$/.test(value || '');
const yearKey = page => 'erp:document-year:' + page;
export const DOCUMENT_YEAR_CHANGED = 'erp:document-year-changed';
export const currentDocumentYear = () => fmt.today().slice(0, 4);

export function rememberedDocumentYear(page) {
  const saved = sessionStorage.getItem(yearKey(page));
  return validYear(saved) ? saved : null;
}

function rememberYear(page, value, notify) {
  const changed = rememberedDocumentYear(page) !== value;
  sessionStorage.setItem(yearKey(page), value);
  if (changed && notify) window.dispatchEvent(new CustomEvent(DOCUMENT_YEAR_CHANGED, { detail: page }));
}

function yearLabel(value) {
  if (value === 'all') return 'ทุกปี';
  if (value === 'unknown') return 'ไม่ระบุปี';
  return 'ปี ' + (Number(value) + 543);
}

// A year follows the ordinary route parameters, including a linked document's UUID.
export function yearParams(params = []) {
  const index = params.indexOf('year');
  return index < 0 ? params : params.slice(0, index);
}

export function filterYear(query, value) {
  if (!value || value === 'all') return query;
  return value === 'unknown' ? query.is('printed_year', null) : query.eq('printed_year', Number(value));
}

export async function documentYear(page, kind, {scope = 'live', type = null, extraKinds = []} = {}) {
  const currentPath = () => location.hash.replace(/^#\/?/, '');
  const path = currentPath();
  const base = path.replace(/\/year\/[^/]+$/, '');
  const urlValue = path.match(/\/year\/([^/]+)$/)?.[1];
  const onPage = base === page || base.startsWith(page + '/') || page === base + '/dashboard';
  const counts = new Map();
  const queries = [kind, ...extraKinds].map(k => sb.rpc('erp_document_year_counts', {
    p_kind: k, p_scope: scope, p_type: type,
  }));
  for (const {data, error} of await Promise.all(queries)) {
    if (error) throw error;
    for (const row of data) {
      const year = String(row.doc_year ?? 'unknown');
      counts.set(year, (counts.get(year) || 0) + Number(row.n));
    }
  }
  const current = currentDocumentYear();
  const saved = rememberedDocumentYear(page);
  let value = counts.has(current) ? current : 'all';
  if (saved) value = saved;
  if (validYear(urlValue)) value = urlValue;

  // A slow count must never change the bookmark after the user has navigated away.
  if (onPage && currentPath() === path) {
    rememberYear(page, value, validYear(urlValue));
    if (urlValue !== value) history.replaceState(history.state, '', '#/' + base + '/year/' + value);
  }

  const years = [...counts.keys()].filter(k => k !== 'unknown');
  if (!['all', 'unknown'].includes(value) && !counts.has(value)) years.push(value);
  years.sort((a, b) => Number(b) - Number(a));
  if (counts.has('unknown') || value === 'unknown') years.push('unknown');
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const options = ['all', ...years].map(y => {
    const n = y === 'all' ? total : counts.get(y) || 0;
    return h('option', {value: y}, yearLabel(y) + ' (' + fmt.num(n) + ')');
  });
  const select = h('select', {class: 'input', 'aria-label': 'ปีเอกสาร'}, options);
  select.value = value;
  select.onchange = () => {
    rememberYear(page, select.value, true);
    location.hash = '#/' + base + '/year/' + select.value;
  };
  const control = h('div', {class: 'filter-bar doc-year'},
    h('label', {class: 'field'}, h('span', {}, 'ปีเอกสาร'), select),
    h('span', {class: 'chip'}, yearLabel(value)));
  return {value, total, apply: query => filterYear(query, value), control};
}

export function documentSummary(rows, total, amount = row => row.total) {
  let cents = 0;
  for (const row of rows) {
    const value = amount(row);
    if (value == null || value === '' || !Number.isFinite(Number(value))) {
      cents = null;
      break;
    }
    cents += Math.round(Number(value) * 100);
  }
  const sum = cents == null ? 'ยอดรวมไม่ครบ' : 'รวม ' + fmt.money(cents / 100) + ' บาท';
  return 'แสดง ' + fmt.num(rows.length) + ' จาก ' + fmt.num(total) + ' ใบ · ' + sum;
}

export async function documentPages(build) {
  const rows = [];
  for (let start = 0; ; start += 500) {
    const {data, error} = await build().range(start, start + 499);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}
