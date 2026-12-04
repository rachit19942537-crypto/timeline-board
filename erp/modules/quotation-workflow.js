import { sb, h, can, fmt, toast, dbError, confirmBox, lookup } from '../core.js';
import * as printing from '../quotation-print.js';

const sheet = new URL('./quotation-workflow.css', import.meta.url).href;
if (![...document.querySelectorAll('link[rel=stylesheet]')].some(link => link.href === sheet)) {
  document.head.append(h('link', { rel: 'stylesheet', href: sheet }));
}
const QT = 'erp_quotations';
const REQUEST = 'erp_quotation_requests';
const STATUS = { draft: 'ฉบับร่าง', ready: 'เสร็จเรียบร้อย', sent_line: 'ส่งลูกค้าแล้ว · จบงาน',
  cancelled: 'ยกเลิก', sent: 'ส่งแล้ว', won: 'ได้รับงาน', lost: 'ไม่ได้งาน' };
const TITLES = {dashboard:'ภาพรวม',requests:'คำขอใบเสนอราคา',create:'สร้างใบเสนอราคา',
  drafts:'ฉบับร่าง',quotes:'ใบเสนอราคาทั้งหมด',trash:'ถังขยะ'};
const LIST_FIELDS = 'id,doc_no,company_id,doc_date,date_label,title,status,total,created_at,updated_at,deleted_at,batch_id,request_id,party:form_data->>customer,customer:erp_customers(name),first_lines:erp_quotation_items(description,line_no)';
const url = (page,...parts) => '#/quotation/' + [page,...parts.map(encodeURIComponent)].join('/');
const link = (label,page,style,...parts) => h('a',{class:'qw-btn '+(style||''),href:url(page,...parts)},label);
const box = (cls,...children) => h('div',{class:cls},...children);
const txt = value => String(value ?? '').trim();
const money = fmt.money;
const search = (label,fn) => h('input',{type:'search',placeholder:label,'aria-label':label,oninput:fn});
const field = (label,input,wide=false) => h('label',{class:'qw-field'+(wide?' wide':'')},h('span',null,label),input);
const option = (value,label) => h('option',{value},label);
const picker = (label,options,fn,value='') => {
  const el = h('select',{'aria-label':label,onchange:fn},options.map(([v,l])=>option(v,l)));
  el.value=value; return el;
};
const note = s => h('small',{class:'qw-note'},s);
const errorText = e => /conflict/.test(e?.message||'') ? 'ข้อมูลเปลี่ยนไปแล้ว กรุณาโหลดใหม่ก่อนบันทึก ข้อมูลที่กรอกยังอยู่' : dbError(e);
function btn(label,action,style='') {
  return h('button',{type:'button',class:'qw-btn '+style,onclick:async e=>{
    const b=e.currentTarget;if(b.disabled)return; b.disabled=true;
    try { await action(e); } catch(err){toast(errorText(err),'err');} finally {b.disabled=false;}
  }},label);
}
function panel(title,actions,body) {
  return h('section',{class:'qw-panel'},box('qw-head',h('h2',null,title),actions),body);
}
function grid(headers,rows,empty) {
  if(!rows.length)return box('qw-empty',empty);
  return h('table',{class:'qw-table'},h('thead',null,h('tr',null,headers.map(x=>h('th',{scope:'col'},x)))),
    h('tbody',null,rows.map(row=>h('tr',null,row.map((v,i)=>h('td',{'data-label':headers[i]},v))))));
}
function paged(host,headers,rows,empty,renderRow) {
  let page=0; const size=25;
  function draw(){
    host.replaceChildren(grid(headers,rows.slice(page*size,(page+1)*size).map(renderRow),empty));
    if(rows.length>size){
      const prev=btn('หน้าก่อน',()=>{page--;draw();}), next=btn('หน้าถัดไป',()=>{page++;draw();});
      prev.disabled=page===0;next.disabled=(page+1)*size>=rows.length;
      host.append(box('qw-pager',prev,note('หน้า '+(page+1)+' / '+Math.ceil(rows.length/size)),next));
    }
  }
  draw();
}
async function run(query){const {data,error}=await query;if(error)throw error;return data;}
async function all(build){
  const result=[];const size=250;
  for(let i=0;;i+=size){const chunk=await run(build().range(i,i+size-1));result.push(...chunk);if(chunk.length<size)return result;}
}
const allQuotes = trash => all(()=> {
  let q=sb.from(QT).select(LIST_FIELDS);
  q=trash?q.not('deleted_at','is',null):q.is('deleted_at',null);
  return q.order(trash?'deleted_at':'created_at',{ascending:false}).order('id').order('line_no',{referencedTable:'first_lines'}).limit(1,{referencedTable:'first_lines'});
});
const allRequests=()=>all(()=>sb.from(REQUEST).select('*').order('sheet_row',{ascending:false,nullsFirst:false}).order('id'));
function ensureRow(data) { if(!data?.length)throw new Error('ข้อมูลเปลี่ยนไปแล้วหรือไม่มีสิทธิ์ กรุณาโหลดใหม่'); }
const nameOf=q=>q.party||q.form_data?.customer||q.customer?.name||'—';
const titleOf=q=>q.title||q.first_lines?.[0]?.description?.split('\n')[0]||'';
const job=q=>box('qw-job',h('b',null,titleOf(q)||nameOf(q)),titleOf(q)?note(nameOf(q)):null);
const batchOf=q=>q.batch_id||JSON.stringify([q.request_id||nameOf(q),q.created_at?.slice(0,16)]);
function groups(rows){
  const batches=new Map(); for(const q of rows){const k=batchOf(q);if(!batches.has(k))batches.set(k,[]);batches.get(k).push(q);}return [...batches.values()];
}
const badge=s=>h('span',{class:'qw-status qw-'+(Object.hasOwn(STATUS,s)?s:'other')},STATUS[s]||s);
const strip = (...kids)=>box('qw-tools',...kids);
const issuer=(ctx,id)=>ctx.companies.find(c=>c.id===id);
function chip(ctx,id){
  const c=issuer(ctx,id);const dot=h('i');if(/^#[\da-f]{6}$/i.test(c?.color))dot.style.backgroundColor=c.color;
  return h('span',{class:'qw-chip'},dot,c?.short_name||c?.code||'—');
}
async function detail(id){
  const r=await run(sb.from(QT).select('*,customer:erp_customers(name,address,phone),items:erp_quotation_items(*)').eq('id',id).single());
  r.items.sort((a,b)=>a.line_no-b.line_no);return r;
}
async function preview(ctx,payloads,confirmSave){
  const dialog=h('dialog',{class:'qw-dialog','aria-label':'พรีวิวใบเสนอราคา'});
  const close=()=>dialog.close();
  const bodies=payloads.map(()=>box('qw-preview'));
  function select(i){bodies.forEach((b,j)=>{b.hidden=j!==i;tabs.children[j].setAttribute('aria-pressed',String(j===i));});}
  const tabs=strip(...payloads.map((p,i)=>btn(p.company.code,()=>select(i))));
  const warning=box('qw-error');
  dialog.append(box('qw-head',h('h2',null,'พรีวิวใบเสนอราคา'),btn('ปิด',close)),tabs,...bodies,warning,
    strip(btn(confirmSave?'กลับไปแก้ไข':'ปิดหน้าพรีวิว',close),confirmSave?btn(confirmSave.label,async()=>{
      try{await confirmSave.apply();close();}catch(e){warning.textContent=errorText(e);}
    },'primary'):null));
  ctx.root.append(dialog);dialog.showModal();dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  select(0);
  try{await Promise.all(payloads.map((p,i)=>printing.renderQuotationPreview(bodies[i],p)));}
  catch(e){warning.textContent=errorText(e);}
}
async function viewQuote(ctx,q){
  const doc=await detail(q.id);
  await preview(ctx,[{company:issuer(ctx,doc.company_id),document:doc,items:doc.items,provisional:false}]);
}
async function transition(ctx,q,status){
  const message=status==='sent_line'?'ยืนยันว่าได้ส่งเอกสาร '+q.doc_no+' ให้ลูกค้าแล้วและต้องการปิดงานหรือไม่?':'เปลี่ยน '+q.doc_no+' เป็นเสร็จเรียบร้อยหรือไม่?';
  if(!await confirmBox(message))return;
  ensureRow(await run(sb.from(QT).update({status}).eq('id',q.id).eq('updated_at',q.updated_at).is('deleted_at',null).select('id')));
  ctx.refresh();
}
async function trash(ctx,docs,remove){
  if(!await confirmBox((remove?'ย้ายไปถังขยะ':'กู้คืน')+' '+docs.map(q=>q.doc_no).join(', ')+' หรือไม่?',{danger:remove}))return;
  let completed=0;
  try{
    for(const q of docs){await run(sb.rpc('erp_set_document_trash',{p_kind:'quotation',p_id:q.id,p_deleted:remove,p_expected_updated_at:q.updated_at}));completed++;}
  }catch(e){toast((completed?'สำเร็จ '+completed+'/'+docs.length+' ฉบับ · ':'')+errorText(e),'err');}
  ctx.refresh();
}
function actions(ctx,q){
  return strip(btn('พรีวิว',()=>viewQuote(ctx,q)),can('write')&&!['won','lost'].includes(q.status)?link('แก้ไข','create','','edit',q.id):null,
    can('write')&&q.status==='draft'?btn('ทำเสร็จแล้ว',()=>transition(ctx,q,'ready'),'primary'):null,
    can('write')&&q.status==='ready'?(typeof printing.sendQuotationToLine==='function'?btn('ส่งเข้ากลุ่ม LINE',async()=>{
      if(await confirmBox('ส่ง '+q.doc_no+' เข้ากลุ่ม LINE หรือไม่?')){await printing.sendQuotationToLine({quotationId:q.id,expectedUpdatedAt:q.updated_at});ctx.refresh();}
    }):btn('ส่งแล้ว · ปิดงาน',()=>transition(ctx,q,'sent_line'))):null,
    can('delete')?btn('ลบ',()=>trash(ctx,[q],true),'danger'):null);
}
function quoteList(ctx,rows,mode){
  const drafts=mode==='drafts', head=['เลขที่ · บริษัท','งาน / ลูกค้า','วันที่','ยอดรวม','สถานะ','จัดการ'];
  const host=box('qw-results');let code='',status='',term='';
  function draw(){
    if(drafts){
      const sets=groups(rows.filter(q=>q.status==='draft')).filter(gs=>!code||gs.some(q=>q.company_id===Number(code)));
      paged(host,head,sets,'ไม่มีฉบับร่างค้าง',gs=>{
        const q=gs[0];return [box('qw-stack',...gs.map(a=>strip(chip(ctx,a.company_id),a.doc_no))),job(q),fmt.date(q.doc_date),
          box('qw-stack',...gs.map(a=>h('span',null,money(a.total)))),badge('draft'),strip(can('write')?link('แก้ร่างต่อ','create','primary','edit',q.id):btn('พรีวิว',()=>viewQuote(ctx,q)),can('delete')?btn('ลบ',()=>trash(ctx,gs,true),'danger'):null)];
      });
    }else{
      const list=rows.filter(q=>(!code||q.company_id===Number(code))&&(!status||status===q.status)&&[q.doc_no,titleOf(q),nameOf(q),issuer(ctx,q.company_id)?.code,STATUS[q.status]].join(' ').toLowerCase().includes(term));
      paged(host,head,list,'ไม่พบใบเสนอราคา',q=>[strip(chip(ctx,q.company_id),h('b',null,q.doc_no)),job(q),q.date_label||fmt.date(q.doc_date),money(q.total),badge(q.status),actions(ctx,q)]);
    }
  }
  const filters=strip(picker('กรองบริษัท',[['','ทุกบริษัท'],...ctx.companies.map(c=>[c.id,c.code])],e=>{code=e.target.value;draw();}),
    !drafts?picker('กรองสถานะ',[['','ทุกสถานะ'],...Object.entries(STATUS)],e=>{status=e.target.value;draw();}):null,
    !drafts?search('ค้นหาเลขที่ งาน ลูกค้า บริษัท หรือสถานะ',e=>{term=e.target.value.trim().toLowerCase();draw();}):null);
  draw();return panel(TITLES[mode],strip(can('write')?link('+ สร้างใบเสนอราคา','create','primary'):null,!drafts?link('ถังขยะ','trash'):null),box('qw-inside',filters,host));
}
function requestState(r,quotes){
  const linked=quotes.filter(q=>q.request_id===r.id);
  const drafts=linked.filter(q=>q.status==='draft'),finished=linked.filter(q=>q.status!=='draft');
  const open=!r.status&&!r.done&&!linked.length;
  const label=finished.length||r.done?'ทำแล้ว':drafts.length&&!r.status?'มีฉบับร่าง '+drafts.length+' ฉบับ · ยังไม่เสร็จ':r.status||'รอทำ';
  return {linked,drafts,finished,open,label};
}
async function fromRequest(ctx,r,quotes){
  const existing=quotes.find(q=>q.status==='draft'&&txt(nameOf(q)).toLowerCase()===txt(r.customer).toLowerCase());
  if(existing&&await confirmBox('ลูกค้ามีฉบับร่าง '+existing.doc_no+' เปิดร่างเดิมต่อหรือไม่?',{okText:'เปิดร่างเดิม',cancelText:'สร้างใบใหม่'})){
    ctx.navigate('quotation/create/edit/'+existing.id);return;
  }
  ctx.navigate('quotation/create/request/'+encodeURIComponent(r.id));
}
function requestList(ctx,requests,quotes){
  let showDone=false,term='';const host=box('qw-results'),count=note('');
  const rows=requests.map(r=>({...r,state:requestState(r,quotes)}));
  async function mark(r,done){
    if(!await confirmBox(done?'ทำคำขอนี้เรียบร้อยด้วยวิธีอื่นแล้วใช่หรือไม่?':'ยกเลิกเครื่องหมายทำแล้วหรือไม่?'))return;
    ensureRow(await run(sb.from(REQUEST).update({done,done_at:done?new Date().toISOString():null}).eq('id',r.id).eq('updated_at',r.updated_at).select('id')));ctx.refresh();
  }
  async function finish(r){
    const ids=r.state.drafts.map(q=>q.id);
    if(!await confirmBox('เปลี่ยนร่าง '+ids.length+' ฉบับของคำขอนี้เป็นเสร็จเรียบร้อยหรือไม่?'))return;
    const changed=await run(sb.from(QT).update({status:'ready'}).in('id',ids).eq('request_id',r.id).eq('status','draft').is('deleted_at',null).select('id'));
    toast('เปลี่ยนสถานะ '+changed.length+' / '+ids.length+' ฉบับ');ctx.refresh();
  }
  function draw(){
    const list=rows.filter(r=>(showDone||r.state.open)&&[r.id,r.customer,r.product,r.spec,r.contact,r.note,r.fiscal_year,r.mode].join(' ').toLowerCase().includes(term));
    count.textContent='รอทำ '+rows.filter(r=>r.state.open).length+' · ทั้งหมด '+rows.length+' รายการ';
    paged(host,['สินค้า / ข้อกำหนด','ลูกค้า / ผู้ติดต่อ','จำนวน','งบประมาณ','ปีงบ','รูปแบบ','กำหนดส่ง','สถานะ','จัดการ'],list,'ไม่มีคำขอที่ตรงกับตัวกรอง',r=>{
      const st=r.state;
      const ops=st.drafts.length&&!st.finished.length&&!r.done&&!r.status?strip(link('แก้ร่างต่อ','create','primary','edit',st.drafts[0].id),btn('ทำเสร็จแล้ว',()=>finish(r))):
        strip(btn(st.open?'สร้างใบจากคำขอ':'สร้างใบเพิ่ม',()=>fromRequest(ctx,r,quotes),'primary'),st.open?btn('ทำแล้ว',()=>mark(r,true)):r.done?btn('ยกเลิกทำแล้ว',()=>mark(r,false)):null);
      return [box('qw-job',h('b',null,r.product||'—'),note(r.spec||'')),box('qw-job',r.customer||'—',note(r.contact||'')),r.qty||'—',r.budget||'—',r.fiscal_year||'—',r.mode||'—',r.due||'—',
        box('qw-job',st.label,note(st.linked.map(q=>q.doc_no).join(' · ')||r.quote_no||'')),can('write')?ops:'—'];
    });
  }
  const toggle=btn('แสดงรายการที่เสร็จแล้วด้วย',e=>{showDone=!showDone;e.currentTarget.textContent=showDone?'ซ่อนรายการที่เสร็จแล้ว':'แสดงรายการที่เสร็จแล้วด้วย';draw();});
  draw();return panel('คำขอใบเสนอราคาที่ต้องทำ',btn('โหลดใหม่',ctx.refresh),box('qw-inside',strip(search('ค้นหาคำขอ',e=>{term=e.target.value.trim().toLowerCase();draw();}),toggle,count),host));
}

function dashboard(ctx,quotes,requests,legacy){
  const open=requests.filter(r=>requestState(r,quotes).open),drafts=groups(quotes.filter(q=>q.status==='draft'));
  const metrics=[['คำขอใบเสนอราคาที่รอทำ',open.length,'requests'],['ใบเสนอราคาในระบบใหม่',quotes.length,'quotes'],
    ['เสร็จเรียบร้อย',quotes.filter(q=>q.status==='ready').length,'quotes'],['ส่งลูกค้าแล้ว · ปิดงาน',quotes.filter(q=>q.status==='sent_line').length,'quotes'],
    ['มูลค่ารวมทุกใบที่ยังใช้งาน',money(quotes.reduce((sum,q)=>sum+Number(q.total||0),0))+' บาท','quotes']];
  const entries=(rows,empty)=>rows.length?box('qw-feed',...rows):box('qw-empty',empty);
  const host=box('qw-results');let term='',code='';
  const duplicates=new Map();for(const r of legacy){const k=JSON.stringify([r.company_code,r.doc_no]);duplicates.set(k,(duplicates.get(k)||0)+1);}
  function drawLegacy(){
    const rows=legacy.filter(r=>(!code||code===r.company_code)&&[r.doc_no,r.customer,r.legacy_id,r.company_code].join(' ').toLowerCase().includes(term));
    paged(host,['ลำดับ','เลขที่ / รหัสเดิม','บริษัท','ลูกค้า','ยอดสุทธิตามชีต','หมายเหตุ'],rows,'ยังไม่มีแถวข้อมูลเดิม',r=>[r.source_row,box('qw-job',r.doc_no||'ไม่ระบุ',note(r.legacy_id||'')),r.company_code,r.customer,money(r.total),
      r.doc_no&&duplicates.get(JSON.stringify([r.company_code,r.doc_no]))>1?'เลขที่ซ้ำ · เก็บแยกแถว':'ดูอย่างเดียว']);
  }
  drawLegacy();
  return box('qw-content',box('qw-hero',box('qw-job',h('h2',null,'ใบเสนอราคา 4 บริษัท'),note('SEI · BDS · SH · SWE')),can('write')?link('+ สร้างใบเสนอราคา','create','primary'):null),
    box('qw-metrics',...metrics.map(([label,value,page])=>h('a',{href:url(page)},h('span',null,label),h('strong',null,value)))),
    box('qw-pair',panel('คำขอที่รอทำ',link('ดูทั้งหมด','requests'),entries(open.slice(0,6).map(r=>box('qw-feed-row',box('qw-job',h('b',null,r.product||r.customer),note([r.customer,r.mode].filter(Boolean).join(' · '))),can('write')?btn('สร้างใบ',()=>fromRequest(ctx,r,quotes)):null)),'ไม่มีคำขอที่รอทำ')),
      panel('ฉบับร่างที่ยังไม่เสร็จ',link('ดูทั้งหมด','drafts'),entries(drafts.slice(0,6).map(gs=>box('qw-feed-row',box('qw-job',h('b',null,titleOf(gs[0])||nameOf(gs[0])),note(gs.map(q=>q.doc_no).join(' · '))),can('write')?link('แก้ร่างต่อ','create','','edit',gs[0].id):null)),'ไม่มีฉบับร่างค้าง'))),
    panel('ข้อมูลจากชีตเดิม — ดูอย่างเดียว',null,box('qw-inside',strip(search('ค้นหาข้อมูลเดิม',e=>{term=e.target.value.trim().toLowerCase();drawLegacy();}),picker('บริษัทของข้อมูลเดิม',[['','ทุกบริษัท'],...ctx.companies.map(c=>[c.code,c.code])],e=>{code=e.target.value;drawLegacy();})),host)),
    panel('ใบเสนอราคาล่าสุดในระบบใหม่',link('ดูทั้งหมด','quotes'),grid(['เลขที่','บริษัท','งาน / ลูกค้า','วันที่','ยอดรวม','สถานะ'],quotes.slice(0,5).map(q=>[btn(q.doc_no,()=>viewQuote(ctx,q)),chip(ctx,q.company_id),job(q),q.date_label||fmt.date(q.doc_date),money(q.total),badge(q.status)]),'ยังไม่มีใบเสนอราคา')));
}
async function trashPage(ctx){
  const [quotes,customers,products]=await Promise.all([allQuotes(true),...['erp_customers','erp_products'].map(t=>all(()=>sb.from(t).select('id,name,deleted_at,updated_at').not('deleted_at','is',null).order('deleted_at',{ascending:false}).order('id')))]);
  async function change(table,r,purge){
    if(!await confirmBox((purge?'ลบถาวร ':'กู้คืน ')+(r.doc_no||r.name)+' หรือไม่?',{danger:purge}))return;
    const query=purge?sb.from(table).delete():sb.from(table).update({deleted_at:null,active:true});
    ensureRow(await run(query.eq('id',r.id).eq('updated_at',r.updated_at).not('deleted_at','is',null).select('id')));
    if(table!==QT)lookup.clear(table==='erp_customers'?'customers':'products');ctx.refresh();
  }
  const host=box('qw-content');
  for(const [title,table,rows] of [['ใบเสนอราคาในถังขยะ',QT,quotes],['ลูกค้าในถังขยะ','erp_customers',customers],['สินค้าในถังขยะ','erp_products',products]]){
    const out=box('qw-results');paged(out,['รายการ','วันที่ลบ','จัดการ'],rows,'ไม่มีรายการในถังขยะ',r=>[table===QT?strip(chip(ctx,r.company_id),r.doc_no,nameOf(r)):r.name,fmt.dateTime(r.deleted_at),
      can('delete')?strip(btn('กู้คืน',()=>table===QT?trash(ctx,[r],false):change(table,r,false)),table!==QT||r.status==='draft'?btn('ลบถาวร',()=>change(table,r,true),'danger'):null):'—']);host.append(panel(title,null,out));
  }
  return host;
}
async function mountPage(root,route,page){
  root.classList.add('qw');let revision=0;
  const ctx={...route,root,refresh:load};
  async function load(){
    const seq=++revision;
    root.replaceChildren(box('qw-empty','กำลังโหลด…'));
    try{
      ctx.companies=await run(sb.from('erp_company').select('*').order('id'));
      let body;
      if(page==='create')body=await editor(ctx);
      else if(page==='trash')body=await trashPage(ctx);
      else if(page==='dashboard'||page==='requests'){
        const [quotes,requests,legacy]=await Promise.all([allQuotes(false),allRequests(),page==='dashboard'?all(()=>sb.from('erp_quotation_legacy_rows').select('source_row,legacy_id,doc_no,company_code,customer,total').order('source_row')):[]]);
        body=page==='requests'?requestList(ctx,requests,quotes):dashboard(ctx,quotes,requests,legacy);
      }else{
        const list=await allQuotes(false);
        body=box('qw-content',page==='quotes'?box('qw-flow',h('b',null,'ขั้นตอนใช้งาน'),badge('draft'),'→',badge('ready'),'→',badge('sent_line')):null,quoteList(ctx,list,page));
      }
      if(revision===seq)root.replaceChildren(body);
    }catch(e){if(revision===seq)root.replaceChildren(box('qw-error',errorText(e),' ',btn('ลองใหม่',load)));}
  }
  await load();
  return ()=>{revision++;ctx.cleanup?.();};
}
export default {id:'quotation',title:'ใบเสนอราคา 4 บริษัท',icon:'🧾',order:19,
  pages:Object.entries(TITLES).map(([id,title])=>({id,title,mount:(root,route)=>mountPage(root,route,id)}))};
