import { h } from './core.js';

export const typeNames = { domestic: 'ซื้อในประเทศ', import: 'ซื้อต่างประเทศ (นำเข้า)' };
const thaiCountries = new Set(['', 'th', 'thailand', 'ไทย', 'ประเทศไทย']);
const supplierLabels = { domestic: 'ในประเทศ', import: 'ต่างประเทศ' };

export function supplierType(country) {
  return thaiCountries.has(String(country || '').trim().toLowerCase()) ? 'domestic' : 'import';
}

export function typeBadge(type, supplier = false) {
  const labels = supplier ? supplierLabels : typeNames;
  return h('span', { class: 'badge ' + (type === 'import' ? 'blue' : 'gray') }, labels[type] || 'ไม่ระบุ');
}

export function typeSelector(label = 'ประเภทการซื้อ', suppliers = false) {
  const labels = suppliers ? supplierLabels : typeNames;
  return h('select', { class: 'input', 'aria-label': label },
    h('option', { value: '' }, 'ทุกประเภท'),
    Object.entries(labels).map(([value, name]) => h('option', { value }, name)),
  );
}
