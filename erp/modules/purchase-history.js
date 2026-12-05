import { h, sb, can, fmt, openForm, toast, dbError, loadingBox } from '../core.js';
import { heading, loadFailed } from './module-layout.js';
import { historyTable, historyListFields, filterHistory } from '../purchase-history-data.js';

document.head.append(h('link',{rel:'stylesheet',href:new URL('./purchase-history.css',import.meta.url).href}));
const base='#/quotation-purchase/domestic/history';
const pageSize=25;
const badge=()=>h('span',{class:'ph-badge'},'นำเข้าจากรายงานเก่า');
const value=v=>v==null || v==='' ? 'ไม่ระบุ' : v;
const amount=v=>v==null ? 'ไม่ระบุ' : fmt.money(v);
const sourceDate=r=>r.doc_date ? fmt.date(r.doc_date) : r.source_date ? r.source_date+' (ตรวจสอบวันที่)' : 'ไม่ระบุ';
const link=(label,href)=>h('a',{class:'btn',href},label);
const tags={year:'ปีรายงาน พ.ศ.',buyer:'บริษัทผู้ซื้อ',vendor:'ผู้ขาย',po:'เลข PO',item_names:'ชื่อสินค้า',job:'JOB'};
const backQuery=q=>q.toString() ? '/find/'+encodeURIComponent(q.toString()) : '';

function detail(root,r,q,reload) {
  const row=(label,v)=>h('div',null,h('dt',null,label),h('dd',null,value(v)));
  const fields=h('dl',{class:'ph-facts'},row('บริษัทผู้ซื้อ',r.buyer),row('ผู้ขายตามรายงาน',r.vendor),
    row('ปีรายงาน พ.ศ.',r.report_year),row('วันที่ตามรายงาน',sourceDate(r)),row('JOB',r.job),
    row('ผู้ขายจากชื่อไฟล์',r.vendor_from_file),row('เอกสารผู้ขาย',r.vendor_document),row('หมายเหตุใน ERP',r.note));
  const edit=can('write') && h('button',{class:'btn',type:'button',onClick:async()=>{
    const saved=await openForm({title:'แก้ไขข้อมูลกำกับใบประวัติ',values:{job:r.job,note:r.note},
      fields:[{key:'job',label:'JOB',type:'text',nullable:true},{key:'note',label:'หมายเหตุใน ERP',type:'textarea'}],
      onSubmit:async({job,note})=>{
        let cmd=sb.from(historyTable).update({job,note:note||''}).eq('id',r.id).eq('imported_at',r.imported_at);
        cmd=r.edited_at ? cmd.eq('edited_at',r.edited_at) : cmd.is('edited_at',null);
        const {data,error}=await cmd.select('id').maybeSingle();
        if(error) throw Error(dbError(error));
        if(!data) throw Error('ข้อมูลหรือสิทธิ์เปลี่ยนไป กรุณาโหลดใบประวัติใหม่');
      }});
    if(saved && root.isConnected) {toast('บันทึกข้อมูลกำกับแล้ว');reload();}
  }},'แก้ JOB / หมายเหตุ');
  const cols=['สินค้า / บริการ','จำนวน','หน่วย','ราคาต่อหน่วย','จำนวนเงิน'];
  const table=h('table',{class:'ph-lines'},h('thead',null,h('tr',null,cols.map(x=>h('th',{scope:'col'},x)))),
    h('tbody',null,r.lines.map(([name,qty,unit,price,total])=>h('tr',null,[value(name),qty==null?'ไม่ระบุ':String(qty),value(unit),amount(price),amount(total)].map((v,i)=>h('td',{'data-label':cols[i]},v))))));
  root.replaceChildren(heading(r.po||'ใบประวัติที่ไม่ระบุเลข PO','ประวัติการสั่งซื้อในประเทศ',link('กลับประวัติการสั่งซื้อ',base+backQuery(q))),
    h('section',{class:'card ph-card'},badge(),fields,edit),
    h('section',{class:'card ph-card'},h('h2',null,'รายการสินค้า · '+r.lines.length+' รายการ'),r.lines.length?table:h('p',null,'ไม่มีรายการสินค้า')),
    h('section',{class:'card ph-card'},h('h2',null,'ยอดที่บันทึกในรายงาน (บาท)'),h('dl',{class:'ph-facts'},
      [['ยอดก่อนภาษี',r.subtotal],['ภาษีมูลค่าเพิ่ม',r.vat],['หัก ณ ที่จ่าย',r.withheld],['ส่วนลด',r.discount],['ยอดสุทธิ',r.net]].map(([k,v])=>row(k,amount(v))))));
}
function list(root,rows,total,facets,q,page) {
  const inputs={};
  for(const [key,label] of Object.entries(tags)) {
    const opts=key==='year'?facets.years:key==='buyer'?facets.buyers:null;
    const field=opts?h('select',{name:key},h('option',{value:''},'ทั้งหมด'),opts.map(x=>h('option',{value:x},String(x)))):
      h('input',{type:'search',name:key,maxlength:120});
    field.value=q.get(key)||'';
    inputs[key]=h('label',null,h('span',null,label),field);
  }
  const filters=h('form',{class:'card ph-filters',onSubmit:e=>{
    e.preventDefault();const next=new URLSearchParams();
    for (const [k,v] of new FormData(e.currentTarget)) if(v.trim())next.set(k,v.trim());
    location.hash=base+backQuery(next);
  }},Object.values(inputs), h('div',{class:'ph-actions'},h('button',{class:'btn primary'},'ค้นหา'),link('ล้างตัวกรอง',base)));
  const pageLink=(name,n)=>{const next=new URLSearchParams(q);next.set('page',n);return link(name,base+backQuery(next));};
  const header=h('div',{class:'ph-list-head'},h('strong',{'aria-live':'polite'},'พบ '+fmt.num(total)+' ใบ'),badge());
  const columns=['เลข PO / วันที่','บริษัทผู้ซื้อ','ผู้ขาย / JOB','ยอดสุทธิ (บาท)'];
  const table=h('table',{class:'ph-list'},h('thead',null,h('tr',null,columns.map(c=>h('th',{scope:'col'},c)))),
    h('tbody',null,rows.map(r=>h('tr',null,
      h('td',null,h('a',{href:base+'/doc/'+r.id+backQuery(q)},r.po||'เปิดใบที่ไม่ระบุเลข PO'),h('small',null,sourceDate(r)+' · ปี '+r.report_year)),
      h('td',{'data-label':'ผู้ซื้อ'},r.buyer),h('td',{'data-label':'ผู้ขาย'},value(r.vendor),r.job&&h('small',null,r.job)),
      h('td',{'data-label':'ยอดสุทธิ (บาท)'},amount(r.net))))));
  root.replaceChildren(heading('ประวัติการสั่งซื้อ','ใบสั่งซื้อในประเทศจากรายงานเก่า · จัดตามปี พ.ศ. ที่ระบุในรายงาน',link('ใบสั่งซื้อในประเทศ','#/quotation-purchase/domestic')),filters,
    h('section',{class:'card ph-card'},header,rows.length?table:h('p',null,'ไม่พบประวัติที่ตรงกับตัวกรอง'),
      h('nav',{class:'ph-pages','aria-label':'หน้าประวัติ'},page>1 && pageLink('ก่อนหน้า',page-1),
        h('span',null,'หน้า '+page+' จาก '+Math.max(1,Math.ceil(total/pageSize))),page*pageSize<total&&pageLink('ถัดไป',page+1))));
}

export function mountHistory(root,params) {
  const ctl=new AbortController();
  root.classList.add('ph');
  const i=params.indexOf('find'), q=new URLSearchParams(i<0?'':params[i+1]);
  const page=Math.min(100000,Math.max(1,parseInt(q.get('page'),10)||1));
  async function load(){
    loadingBox(root);
    try{
      if(params[0]==='doc'){
        const {data,error}=await sb.from(historyTable).select('id,po,report_year,buyer,vendor,job,source_date,doc_date,vendor_from_file,vendor_document,note,lines,subtotal,vat,discount,withheld,net,edited_at,imported_at').eq('id',params[1]).abortSignal(ctl.signal).maybeSingle();
        if(error) throw error;
        if(!data) throw Error('ไม่พบใบประวัตินี้');
        if(!ctl.signal.aborted) detail(root,data,q,load);
      }else{
        const [meta,result]=await Promise.all([sb.rpc('erp_po_history_filters').abortSignal(ctl.signal),
          filterHistory(sb.from(historyTable).select(historyListFields,{count:'exact'}),Object.fromEntries(q))
            .order('report_year',{ascending:false}).order('doc_date',{ascending:false,nullsFirst:false}).order('id')
            .range((page-1)*pageSize,page*pageSize-1).abortSignal(ctl.signal)]);
        if(meta.error || result.error)throw meta.error||result.error;
        if(!ctl.signal.aborted) list(root,result.data,result.count,meta.data,q,page);
      }
    }catch(e){if(!ctl.signal.aborted)root.replaceChildren(loadFailed(dbError(e),load));}
  }
  load();
  return ()=>ctl.abort();
}
