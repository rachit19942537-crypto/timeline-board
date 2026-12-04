import { h } from './core.js';
export const typeNames={domestic:'ซื้อในประเทศ',import:'ซื้อต่างประเทศ (นำเข้า)'};
export function supplierType(country) {
  return ['','th','thailand','ไทย','ประเทศไทย'].includes(String(country||'').trim().toLowerCase())?'domestic':'import';
}
export function typeBadge(type, supplier=false) {
  return h('span',{class:'badge '+(type==='import'?'blue':'gray')},supplier?(type==='import'?'ต่างประเทศ':'ในประเทศ'):typeNames[type]||'ไม่ระบุ');
}
export function typeSelector(label='ประเภทการซื้อ',suppliers=false) {
  return h('select',{class:'input','aria-label':label}, h('option',{value:''},'ทุกประเภท'),
    Object.entries(typeNames).map(([key,name])=>h('option',{value:key},suppliers?(key==='import'?'ต่างประเทศ':'ในประเทศ'):name)));
}

