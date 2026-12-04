import { sb, h, fmt } from './core.js';

const valid = value => /^(all|unknown|\d{4})$/.test(value || '');
const label = value => value === 'all' ? 'ทุกปี' : value === 'unknown' ? 'ไม่ระบุปี' : 'ปี ' + (Number(value) + 543);
export function yearParams(params = []) {
  const index = params.indexOf('year');
  return index < 0 ? params : params.slice(0,index);
}
export function filterYear(query,value) {
  if (!value || value==='all') return query;
  return value==='unknown' ? query.is('printed_year',null) : query.eq('printed_year',Number(value));
}
export async function documentYear(page, kind, {scope='live',type=null,extraKinds=[]}={}) {
  const path = location.hash.replace(/^#\/?/,'');
  const base = path.replace(/\/year\/[^/]+$/,'');
  const urlValue = path.match(/\/year\/([^/]+)$/)?.[1];
  const onPage = base===page || base.startsWith(page+'/') || page===base+'/dashboard';
  const key = 'erp:document-year:'+page;
  const counts=new Map();
  for (const {data,error} of await Promise.all([kind,...extraKinds].map(k=>sb.rpc('erp_document_year_counts',{p_kind:k,p_scope:scope,p_type:type})))) {
    if(error)throw error;
    for(const row of data) {
      const year=String(row.doc_year ?? 'unknown');
      counts.set(year,(counts.get(year)||0)+Number(row.n));
    }
  }
  const current=fmt.today().slice(0,4), saved=sessionStorage.getItem(key);
  const value=valid(urlValue)?urlValue:valid(saved)?saved:counts.has(current)?current:'all';
  // Never rewrite the next page if this lookup finished after navigation.
  if (onPage && location.hash.replace(/^#\/?/,'')===path) {
    sessionStorage.setItem(key,value);
    if(urlValue!==value)history.replaceState(history.state,'','#/'+base+'/year/'+value);
  }
  const years=[...counts.keys()].filter(k=>k!=='unknown').sort((a,b)=>Number(b)-Number(a));
  if(!years.includes(value)&&!['unknown','all'].includes(value))years.push(value);
  years.sort((a,b)=>Number(b)-Number(a));
  if(counts.has('unknown')||value==='unknown')years.push('unknown');
  const total=[...counts.values()].reduce((s,n)=>s+n,0);
  const select=h('select',{class:'input','aria-label':'ปีเอกสาร'},['all',...years].map(y=>
    h('option',{value:y},label(y)+' ('+fmt.num(y==='all'?total:counts.get(y)||0)+')')));
  select.value=value;
  select.onchange=()=>{sessionStorage.setItem(key,select.value);location.hash='#/'+base+'/year/'+select.value;};
  return {value, total, apply:q=>filterYear(q,value), control:h('div',{class:'filter-bar doc-year'},select,h('span',{class:'chip'},label(value)))};
}
export function documentSummary(rows,total,value=r=>r.total) {
  const vals=rows.map(value);
  const sum=vals.some(v=>v==null) ? 'ยอดรวมไม่ครบ' : 'รวม '+fmt.money(vals.reduce((n,v)=>n+Math.round(Number(v)*100),0)/100)+' บาท';
  return 'แสดง '+fmt.num(rows.length)+' จาก '+fmt.num(total)+' ใบ · '+sum;
}
export async function documentPages(build) {
  const rows=[];
  for(let start=0;;start+=500) {
    const {data,error}=await build().range(start,start+499);if(error)throw error;
    rows.push(...data);if(data.length<500)return rows;
  }
}
