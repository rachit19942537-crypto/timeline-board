import { h, sb, can, user, fmt, icon, openForm, toast, dbError, loadingBox } from '../core.js';
import { heading, loadFailed } from './module-layout.js';
import { routeAllowed } from '../nav.js';
import { historyTable, historyListFields, filterHistory, historyHref, overviewHref, missingLabels,
  historyKinds, historyKind, kindArg, netState } from '../purchase-history-data.js';

document.head.append(h('link',{rel:'stylesheet',href:new URL('./purchase-history.css',import.meta.url).href}));
const base=historyHref();   // '#/quotation-purchase/history': the register's own menu entry and right
const pageSize=25;
const badge=()=>h('span',{class:'ph-badge'},'นำเข้าจากรายงานเก่า');
const value=v=>v==null || v==='' ? 'ไม่ระบุ' : v;
const amount=v=>v==null ? 'ไม่ระบุ' : fmt.money(v);
const sourceDate=r=>r.doc_date ? fmt.date(r.doc_date) : r.source_date ? r.source_date+' (ตรวจสอบวันที่)' : 'ไม่ระบุ';
const link=(label,href)=>h('a',{class:'btn',href},label);
const tags={year:'ปีรายงาน พ.ศ.',buyer:'บริษัทผู้ซื้อ',currency:'สกุลเงิน',vendor:'ผู้ขาย',po:'เลข PO',item_names:'ชื่อสินค้า',job:'JOB',missing:'ข้อมูลที่ขาด'};
// the kinds of the history: the register opens on the domestic orders, the choice stands in the address (kind=import|all)
const kindTabs=[['domestic',historyKinds.domestic,'home'],['import',historyKinds.import,'compass'],['all','ทั้งหมด','database']];
const kindWord=kind=>historyKinds[kind] || 'ในประเทศและต่างประเทศ';
const foreign=(code,v)=>code+' '+fmt.money(v);
const rateText=v=>fmt.num(v,4);
// exact names a bar of the overview page asks for: shown as a chip, kept while the other filters change
const exactTags={vendor_is:'ผู้ขาย',item_is:'สินค้า'};
const overviewLink=q=>routeAllowed(user(),'quotation-purchase/history-overview') ? link('ภาพรวมประวัติการจัดซื้อ',overviewHref(Number(q.get('year'))||null,q.get('buyer')||'',historyKind(q.get('kind')))) : null;
const backQuery=q=>q.toString() ? '/find/'+encodeURIComponent(q.toString()) : '';

function detail(root,r,q,reload) {
  const row=(label,v)=>h('div',null,h('dt',null,label),h('dd',null,value(v)));
  const money=netState(r), code=money.currency;
  const fields=h('dl',{class:'ph-facts'},row('ประเภท',kindWord(r.kind)),row('บริษัทผู้ซื้อ',r.buyer),row('ผู้ขายตามรายงาน',r.vendor),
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
  const cols=['สินค้า / บริการ','จำนวน','หน่วย','ราคาต่อหน่วย'+(code?' ('+code+')':''),'จำนวนเงิน'+(code?' ('+code+')':'')];
  const table=h('table',{class:'ph-lines'},h('thead',null,h('tr',null,cols.map(x=>h('th',{scope:'col'},x)))),
    h('tbody',null,r.lines.map(([name,qty,unit,price,total])=>h('tr',null,[value(name),qty==null?'ไม่ระบุ':String(qty),value(unit),amount(price),amount(total)].map((v,i)=>h('td',{'data-label':cols[i]},v))))));
  // a foreign order: its own currency first, then the rate and the baht amount; without a rate there is no baht amount
  const sums=code ? [h('dl',{class:'ph-facts'},row('สกุลเงิน',code),row('ยอดสุทธิ ('+code+')',money.foreign===null?null:fmt.money(money.foreign)),
      row('อัตราแลกเปลี่ยน (บาทต่อ 1 '+code+')',money.rate===null?'ไม่มีในรายงานเก่า':rateText(money.rate)),
      row('ยอดสุทธิ (บาท)',money.net===null?'รวมเป็นบาทไม่ได้':fmt.money(money.net))),
    money.state==='no-rate' ? h('p',{class:'ph-warn',role:'note'},icon('alert'),h('span',null,'ใบนี้ไม่มีอัตราแลกเปลี่ยนในรายงานเก่า จึงไม่มียอดเป็นบาท ระบบนับใบนี้ในจำนวนใบ แต่ไม่รวมในยอดเงินบาทของภาพรวม')) : null,
    h('dl',{class:'ph-facts'},[['ยอดก่อนภาษี (บาท)',r.subtotal],['ภาษีมูลค่าเพิ่ม (บาท)',r.vat],['หัก ณ ที่จ่าย (บาท)',r.withheld],['ส่วนลด (บาท)',r.discount]].filter(([,v])=>v!=null).map(([k,v])=>row(k,amount(v))))]
    : [h('dl',{class:'ph-facts'},[['ยอดก่อนภาษี',r.subtotal],['ภาษีมูลค่าเพิ่ม',r.vat],['หัก ณ ที่จ่าย',r.withheld],['ส่วนลด',r.discount],['ยอดสุทธิ',r.net]].map(([k,v])=>row(k,amount(v))))];
  root.replaceChildren(heading(r.po||'ใบประวัติที่ไม่ระบุเลข PO','ประวัติการสั่งซื้อ'+kindWord(r.kind),link('กลับประวัติการสั่งซื้อ',base+backQuery(q))),
    h('section',{class:'card ph-card'},badge(),fields,edit),
    h('section',{class:'card ph-card'},h('h2',null,'รายการสินค้า · '+r.lines.length+' รายการ'),r.lines.length?table:h('p',null,'ไม่มีรายการสินค้า')),
    h('section',{class:'card ph-card'},h('h2',null,code?'ยอดที่บันทึกในรายงาน':'ยอดที่บันทึกในรายงาน (บาท)'),sums.filter(Boolean)));
}
function list(root,rows,total,facets,q,page) {
  const kind=historyKind(q.get('kind')), domestic=kind==='domestic';
  const perKind=facets.kinds || {}, everyKind=Object.values(perKind).reduce((n,v)=>n+v,0);
  const reset=base+(domestic?'':backQuery(new URLSearchParams({kind})));          // the same kind, no other filter
  // the other filters stay when the kind changes, except the two that only a foreign order can match
  const kindHref=k=>{const next=new URLSearchParams(q);next.delete('page');next.delete('kind');
    if(k==='domestic'){next.delete('currency');if(next.get('missing')==='rate')next.delete('missing');}else next.set('kind',k);
    return base+backQuery(next);};
  const tabs=h('nav',{class:'ph-kinds','aria-label':'ประเภทใบสั่งซื้อ'},kindTabs.map(([k,label,ico])=>h('a',{class:'ph-kind',href:kindHref(k),'aria-current':k===kind?'page':null},
    h('span',{class:'ph-kind-ico','aria-hidden':'true'},icon(ico)),h('span',{class:'ph-kind-text'},h('b',null,label),h('small',null,fmt.num(k==='all'?everyKind:perKind[k]||0)+' ใบ')))));
  const inputs={};
  for(const [key,label] of Object.entries(tags)) {
    if(key==='currency' && domestic) continue;
    const opts=key==='year'?facets.years:key==='buyer'?facets.buyers:key==='currency'?[...(facets.currencies||[]),'THB']
      :key==='missing'?Object.keys(missingLabels).filter(x=>x!=='rate' || !domestic):null;
    const text=x=>key==='missing'?missingLabels[x]:key==='currency'&&x==='THB'?'บาท (THB)':String(x);
    const field=opts?h('select',{name:key},h('option',{value:''},key==='missing'?'ไม่กรอง':'ทั้งหมด'),opts.map(x=>h('option',{value:x},text(x)))):
      h('input',{type:'search',name:key,maxlength:120});
    field.value=q.get(key)||'';
    inputs[key]=h('label',null,h('span',null,label),field);
  }
  const filters=h('form',{class:'card ph-filters',onSubmit:e=>{
    e.preventDefault();const next=new URLSearchParams();
    if(!domestic)next.set('kind',kind);
    for (const [k,v] of new FormData(e.currentTarget)) if(v.trim())next.set(k,v.trim());
    for (const k of Object.keys(exactTags)) if(q.get(k))next.set(k,q.get(k));
    location.hash=base+backQuery(next);
  }},Object.values(inputs), h('div',{class:'ph-actions'},h('button',{class:'btn primary'},'ค้นหา'),link('ล้างตัวกรอง',reset)));
  const without=key=>{const next=new URLSearchParams(q);next.delete(key);next.delete('page');return base+backQuery(next);};
  const chips=Object.entries(exactTags).filter(([key])=>q.get(key)).map(([key,label])=>h('span',{class:'ph-chip'},label+': '+q.get(key),
    h('a',{href:without(key),'aria-label':'เลิกกรอง'+label+' '+q.get(key)},'×')));
  const filtered=[...q.keys()].some(k=>k!=='page' && k!=='kind');
  // three different empties: nothing was ever imported, this kind was never imported, or the filters match nothing
  const other=kind==='import'?'domestic':'import';
  const none=!everyKind ? h('div',{class:'ph-empty'},h('b',null,'ยังไม่มีประวัติจากรายงานเก่า'),
      h('span',null,'ทะเบียนนี้แสดงใบสั่งซื้อย้อนหลังที่ผู้ดูแลระบบนำเข้าจากรายงานเก่า ตอนนี้ยังไม่มีการนำเข้า · ใบสั่งซื้อปัจจุบันอยู่ที่เมนู “ใบสั่งซื้อในประเทศ / ต่างประเทศ”'))
    : !facets.years.length ? h('div',{class:'ph-empty','data-empty':'kind'},h('b',null,'ยังไม่มีประวัติใบสั่งซื้อ'+kindWord(kind)+'จากรายงานเก่า'),
      h('span',null,'เมื่อผู้ดูแลระบบนำเข้ารายงานใบสั่งซื้อ'+kindWord(kind)+'ย้อนหลังแล้ว รายการจะแสดงที่นี่'+(perKind[other]?' · ตอนนี้มีประวัติ'+historyKinds[other]+' '+fmt.num(perKind[other])+' ใบ':'')),
      perKind[other]?link('ดูประวัติ'+historyKinds[other],kindHref(other)):null)
    : h('div',{class:'ph-empty'},h('b',null,'ไม่พบประวัติที่ตรงกับตัวกรอง'),
      h('span',null,filtered?'ลองลดตัวกรอง หรือค้นด้วยคำที่สั้นลง':'ไม่มีรายการในหน้านี้'),filtered?link('ล้างตัวกรอง',reset):link('กลับหน้าแรกของทะเบียน',reset));
  const pageLink=(name,n)=>{const next=new URLSearchParams(q);next.set('page',n);return link(name,base+backQuery(next));};
  const header=h('div',{class:'ph-list-head'},h('strong',{'aria-live':'polite'},'พบ '+fmt.num(total)+' ใบ'),chips,badge());
  const columns=['เลข PO / วันที่','บริษัทผู้ซื้อ','ผู้ขาย / JOB','ยอดสุทธิ (บาท)'];
  // the net of a foreign order: baht first (or the plain statement that there is none), its own currency and rate below
  const net=r=>{const m=netState(r);
    return m.state==='baht' ? [amount(m.net)] : m.state==='none' ? ['ไม่ระบุ',m.currency&&h('small',null,m.currency+' · ไม่มียอด')]
      : m.state==='converted' ? [amount(m.net),h('small',null,(m.foreign===null?m.currency:foreign(m.currency,m.foreign))+(m.rate===null?'':' · อัตรา '+rateText(m.rate)))]
      : [h('span',{class:'ph-norate'},'รวมเป็นบาทไม่ได้'),h('small',null,foreign(m.currency,m.foreign)+' · ไม่มีอัตราแลกเปลี่ยน')];};
  const table=h('table',{class:'ph-list'},h('thead',null,h('tr',null,columns.map(c=>h('th',{scope:'col'},c)))),
    h('tbody',null,rows.map(r=>h('tr',null,
      h('td',null,h('a',{href:base+'/doc/'+r.id+backQuery(q)},r.po||'เปิดใบที่ไม่ระบุเลข PO'),h('small',null,sourceDate(r)+' · ปี '+r.report_year+(kind==='all'?' · '+kindWord(r.kind):''))),
      h('td',{'data-label':'ผู้ซื้อ'},r.buyer),h('td',{'data-label':'ผู้ขาย'},value(r.vendor),r.job&&h('small',null,r.job)),
      h('td',{'data-label':'ยอดสุทธิ (บาท)'},net(r))))));
  const current=kind==='import'?['ใบสั่งซื้อต่างประเทศ','quotation-purchase/import']:['ใบสั่งซื้อในประเทศ','quotation-purchase/domestic'];
  // replaceChildren would print a missing part as the word "null": keep only real nodes
  root.replaceChildren(...[heading('ประวัติการสั่งซื้อ','ใบสั่งซื้อ'+kindWord(kind)+'จากรายงานเก่า · จัดตามปี พ.ศ. ที่ระบุในรายงาน',overviewLink(q),
      routeAllowed(user(),current[1]) ? link(current[0],'#/'+current[1]) : null),
    everyKind?tabs:null,
    facets.years.length?filters:null,
    h('section',{class:'card ph-card'},facets.years.length?header:null,rows.length?table:none,
      rows.length ? h('nav',{class:'ph-pages','aria-label':'หน้าประวัติ'},page>1 && pageLink('ก่อนหน้า',page-1),
        h('span',null,'หน้า '+page+' จาก '+Math.max(1,Math.ceil(total/pageSize))),page*pageSize<total&&pageLink('ถัดไป',page+1)) : null)].filter(Boolean));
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
        const {data,error}=await sb.from(historyTable).select('id,kind,po,report_year,buyer,vendor,job,source_date,doc_date,vendor_from_file,vendor_document,note,lines,subtotal,vat,discount,withheld,net,currency,fx_rate,net_foreign,edited_at,imported_at').eq('id',params[1]).abortSignal(ctl.signal).maybeSingle();
        if(error) throw error;
        if(!data) throw Error('ไม่พบใบประวัตินี้');
        if(!ctl.signal.aborted) detail(root,data,q,load);
      }else{
        const kind=historyKind(q.get('kind'));   // the years and buyers offered are those of the chosen kind
        const [meta,result]=await Promise.all([sb.rpc('erp_po_history_filters',{p_kind:kindArg(kind)}).abortSignal(ctl.signal),
          filterHistory(sb.from(historyTable).select(historyListFields,{count:'exact'}),{...Object.fromEntries(q),kind})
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
