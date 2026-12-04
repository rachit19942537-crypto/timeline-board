import {sb,h,can,fmt,dbError,saveDocument,confirmBox,toast,lookup,company as companyInfo} from '../core.js';
import {renderPurchaseOrderPreview} from '../quotation-print.js';

const style=new URL('./quotation-purchase.css', import.meta.url).href;
if(![...document.querySelectorAll('link[rel=stylesheet]')].some(link=>link.href===style)) document.head.append(h('link',{rel:'stylesheet',href:style}));
const PO='erp_purchase_orders', VENDORS='erp_suppliers', BASE='quotation-purchase';
const pages={dashboard:'ภาพรวมจัดซื้อ',create:'สร้างใบสั่งซื้อ',list:'ใบสั่งซื้อทั้งหมด',receive:'รอรับของ',vendors:'ทะเบียนผู้ขาย',settings:'ตั้งค่าใบสั่งซื้อ',trash:'ถังขยะ'};
const statusText={draft:'ฉบับร่าง',issued:'ออกแล้ว · รอส่งผู้ขาย',sent:'ส่งผู้ขายแล้ว · รอของ',ordered:'สั่งซื้อแล้ว · รอของ',partial:'รับของบางส่วน',received:'รับของครบแล้ว',cancelled:'ยกเลิก'};
const waiting=['issued','sent','ordered','partial'];
const vendorKeys={vendorName:'name',vendorAddress:'address',vendorTax:'tax_id',vendorPhone:'phone',vendorContact:'contact_name'};
const vendorLabels={name:'ชื่อผู้ขาย',address:'ที่อยู่',tax_id:'เลขผู้เสียภาษี',contact_name:'ผู้ติดต่อ',phone:'โทรศัพท์',email:'อีเมล'};
const group=(...kids)=>h('div',{class:'qp-group'},...kids);
const col=(...kids)=>h('div',{class:'qp-stack'},...kids);
const field=(label,control,wide=false)=>h('label',{class:'qp-field'+(wide?' wide':'')},h('span',null,label),control);
const hint=s=>h('small',{class:'qp-hint'},s);
const route=(page,id)=>BASE+'/'+page+(id?'/'+encodeURIComponent(id):'');
const go=(page,label,id,primary=false)=>h('a',{class:'qp-btn'+(primary?' primary':''),href:'#/'+route(page,id)},label);
const input=(name,type='text',value='',props={})=>h('input',{name,type,value:value??'',...props});
function select(name,options,value=''){const el=h('select',{name,'aria-label':name},options.map(([key,label])=>h('option',{value:key},label)));el.value=value;return el;}
function panel(title,tools,...body){return h('section',{class:'qp-panel'},h('header',{class:'qp-head'},h('h2',null,title),tools),...body);}
const pad=(...kids)=>h('div',{class:'qp-pad'},...kids);
const message=e=>e?.code==='23505'?'เลขที่หรือรหัสนี้ถูกใช้แล้ว กรุณาตรวจบริษัทและถังขยะ':e?.code||e?.details!=null?dbError(e):e?.message||'ดำเนินการไม่สำเร็จ';
async function run(q){const {data,error}=await q;if(error)throw error;return data;}
function one(rows){if(!rows?.length)throw Error('ข้อมูลเปลี่ยนไปแล้วหรือไม่มีสิทธิ์ กรุณาเปิดข้อมูลล่าสุด');return rows[0];}
async function all(make){const out=[];for(let start=0;;start+=400){const data=await run(make().range(start,start+399));out.push(...data);if(data.length<400)return out;}}
function button(label,action,style=''){const el=h('button',{type:'button',class:'qp-btn '+style},label);el.addEventListener('click',async e=>{if(el.disabled)return;el.disabled=true;try{await action(e);}catch(error){toast(message(error),'error');}finally{el.disabled=false;}});return el;}
const money=(v,c='THB')=>v==null?'—':fmt.money(v)+(c==='THB'?'':' '+c);
const date=v=>v?fmt.date(v):'—';
const status=o=>h('span',{class:'qp-badge',dataset:{status:o.status}},statusText[o.status]||o.status);
const issuer=(ctx,id)=>ctx.companies.find(c=>c.id===id);
const vendorName=o=>o.form_data?.vendorName||o.supplier?.name||'—';
const job=o=>(o.items||[]).find(i=>i.description?.trim())?.description.split(/\r?\n/)[0]||'';
const vendorCell=o=>col(h('b',null,vendorName(o)),hint(job(o)));
const yy=()=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',year:'numeric'}).format(new Date());
const year=()=>String((Number(yy())+543)%100).padStart(2,'0');
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const forecast=(ctx,c)=>c.po_prefix+year()+c.po_separator+String((ctx.counters.find(n=>n.company_id===c.id)?.last_no??0)+1).padStart(3,'0');
const loadCounters=()=>run(sb.from('erp_company_counters').select('company_id,last_no').eq('kind','po').eq('yy',year()));
const currentVendors=()=>all(()=>sb.from(VENDORS).select('*').is('deleted_at',null).order('name').order('id'));
const listCols='id,company_id,doc_no,status,doc_date,expected_date,updated_at,deleted_at,total,currency,exchange_rate,supplier_id,form_data,history,supplier:erp_suppliers(name),items:erp_po_items(description,line_no)';
async function orders(trashed=false){
  const list=await all(()=>{let q=sb.from(PO).select(listCols);q=trashed?q.not('deleted_at','is',null):q.is('deleted_at',null);return q.order('updated_at',{ascending:false}).order('id');});
  list.forEach(o=>o.items.sort((a,b)=>a.line_no-b.line_no));return list;
}
async function detail(id){const o=await run(sb.from(PO).select('*,supplier:erp_suppliers(*),items:erp_po_items(*)').eq('id',id).is('deleted_at',null).single());o.items.sort((a,b)=>a.line_no-b.line_no);return o;}
function formInfo(o){const info={};for(const [key,col] of Object.entries(vendorKeys))info[key]=o.supplier?.[col]||'';return {...info,...o.form_data};}
function table(headers,rows,render,empty){
  const host=h('div',{class:'qp-tablewrap'});let page=0;
  function draw(){const start=page*40;
    host.replaceChildren(rows.length?h('table',{class:'qp-table'},h('thead',null,h('tr',null,headers.map(x=>h('th',null,x)))),h('tbody',null,rows.slice(start,start+40).map(row=>h('tr',null,render(row).map((cell,i)=>h('td',{'data-label':headers[i]},cell)))))):pad(hint(empty)));
    if(rows.length>40)host.append(group(start?button('ก่อนหน้า',()=>{page--;draw();}):null,hint((start+1)+'–'+Math.min(start+40,rows.length)+' / '+rows.length),start+40<rows.length?button('ถัดไป',()=>{page++;draw();}):null));
  }draw();return host;
}
async function preview(ctx,company,document,items,provisional,onIssue){
  const dialog=h('dialog',{class:'qp-dialog','aria-label':'ตัวอย่างใบสั่งซื้อ'}), body=pad(),err=h('p',{class:'qp-error',role:'alert'}),close=()=>dialog.close();
  const confirm=onIssue?button('ออกใบสั่งซื้อ',async()=>{try{await onIssue();if(dialog.open)close();}catch(e){err.textContent=message(e);}},'primary'):null;
  dialog.append(h('header',{class:'qp-head'},h('h2',null,'ตัวอย่างใบสั่งซื้อ'),button('ปิด',close)),body,err,pad(group(button(onIssue?'กลับไปแก้ไข':'ปิดหน้าพรีวิว',close),confirm)));
  ctx.root.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
  try{await renderPurchaseOrderPreview(body,{company,document,items,provisional});}catch(e){if(confirm)confirm.disabled=true;err.textContent=message(e);}
}
async function savedPreview(ctx,id){const o=await detail(id);await preview(ctx,issuer(ctx,o.company_id),{...o,form_data:formInfo(o)},o.items,false);}
async function transition(ctx,o,to){
  if(to==='cancelled'&&!await confirmBox('ยกเลิกใบสั่งซื้อ '+o.doc_no+' ใช่หรือไม่?'))return;
  one(await run(sb.from(PO).update({status:to}).eq('id',o.id).eq('updated_at',o.updated_at).eq('status',o.status).is('deleted_at',null).select('id')));
  toast(o.doc_no+' · '+statusText[to]);await ctx.refresh();
}
async function trash(ctx,o,remove){
  if(remove&&!await confirmBox('ย้าย '+o.doc_no+' ไปถังขยะ? กู้คืนได้ภายหลัง',{danger:true}))return;
  await run(sb.rpc('erp_set_document_trash',{p_kind:'po',p_id:o.id,p_deleted:remove,p_expected_updated_at:o.updated_at}));
  toast(remove?'ย้ายไปถังขยะแล้ว':'กู้คืนใบสั่งซื้อแล้ว');if(ctx.page==='create')ctx.navigate(route('list'));else await ctx.refresh();
}
function actions(ctx,o){
  const write=can('write');const next={draft:['issued','ออกใบสั่งซื้อ'],issued:['sent','ส่งผู้ขายแล้ว'],sent:['received','รับของแล้ว'],ordered:['received','รับของแล้ว'],partial:['received','รับของแล้ว'],received:['sent','ยังไม่ครบ']}[o.status];
  // Preserve the native ERP's partial receipt when reopening a completed native order.
  if(o.status==='received'){const last=[...(o.history||[])].reverse().find(x=>x.to==='received');if(last&&['ordered','partial'].includes(last.from))next[0]=last.from;}
  return group(write&&['draft','issued'].includes(o.status)?go('create','แก้ไข',o.id,true):null,button('PDF',()=>savedPreview(ctx,o.id)),write&&next?button(next[1],()=>transition(ctx,o,next[0])):null,
    write&&!['received','cancelled'].includes(o.status)?button('ยกเลิก',()=>transition(ctx,o,'cancelled')):null,can('delete')?button('ลบ',()=>trash(ctx,o,true),'danger'):null,
    h('a',{class:'qp-inline',href:'#/purchase/orders/'+o.id},'ขนส่ง / ต้นทุน'));
}
function listPage(ctx,rows,receive){
  const filters=[['all','ทั้งหมด'],['draft','ฉบับร่าง'],['open','ยังไม่ปิด'],['sent','รอของ'],['received','รับของแล้ว'],['cancelled','ยกเลิก']];
  const search=input('search','search','',{placeholder:'ค้นหาเลขที่ ผู้ขาย งาน'}),co=select('กรองบริษัท',[['','ทุกบริษัท'],...ctx.companies.map(c=>[c.id,c.code])]), results=h('div'), count=hint('');
  let filter='all';const tabs=group(...filters.map(([k,l])=>button(l,()=>{filter=k;draw();})));
  function draw(){const term=search.value.trim().toLowerCase();let visible=rows.filter(o=>{
    if(receive)return waiting.includes(o.status);
    if(co.value&&Number(co.value)!==o.company_id)return false;
    if(filter==='open'&&!['draft',...waiting].includes(o.status))return false;
    if(filter==='sent'&&!['sent','ordered','partial'].includes(o.status))return false;
    if(!['all','open','sent'].includes(filter)&&filter!==o.status)return false;
    return [o.doc_no,issuer(ctx,o.company_id)?.code,vendorName(o),o.form_data?.ref,...o.items.map(i=>i.description)].join(' ').toLowerCase().includes(term);
  });if(receive)visible.sort((a,b)=>(a.expected_date||'9999').localeCompare(b.expected_date||'9999'));count.textContent='แสดง '+visible.length+' จากทั้งหมด '+rows.length+' ใบ';
  [...tabs.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(filters[i][0]===filter)));
  results.replaceChildren(table(['เลขที่ PO','บริษัท','ผู้ขาย / งาน','อ้างอิง','วันที่','กำหนดส่ง','ยอดรวม','สถานะ','จัดการ'],visible,o=>[h('b',null,o.doc_no),issuer(ctx,o.company_id)?.code,vendorCell(o),o.form_data?.ref||'—',date(o.doc_date),date(o.expected_date),money(o.total,o.currency),status(o),actions(ctx,o)],receive?'ไม่มีใบสั่งซื้อที่รอของ':'ไม่พบใบสั่งซื้อที่ตรงกับตัวกรอง'));}search.oninput=draw;co.onchange=draw;draw();
  return panel(receive?'ใบสั่งซื้อที่รอรับของ':pages.list,can('write')?go('create','+ สร้างใบสั่งซื้อ',null,true):null,receive?null:pad(group(search,co,count),tabs),results);
}
function dashboard(ctx,rows){const open=rows.filter(o=>waiting.includes(o.status)),known=open.every(o=>o.total!=null&&Number(o.exchange_rate)>0);const metrics=[['ใบสั่งซื้อทั้งหมด',rows.length,'list'],['ฉบับร่าง',rows.filter(o=>o.status==='draft').length,'list'],['ออกแล้ว · รอของ',open.length,'receive'],['รับของครบแล้ว',rows.filter(o=>o.status==='received').length,'list'],['มูลค่าสั่งซื้อที่ยังรอของ',known?money(open.reduce((n,o)=>n+o.total*o.exchange_rate,0))+' บาท':'ยอดต้นฉบับไม่ครบ','receive']];
return col(panel(pages.dashboard,group(go('receive','ดูรายการรอรับของ'),can('write')?go('create','+ สร้างใบสั่งซื้อ',null,true):null),h('div',{class:'qp-metrics'},metrics.map(([l,v,p])=>h('a',{href:'#/'+route(p)},hint(l),h('strong',null,v))))),panel('ใบสั่งซื้อล่าสุด',go('list','ดูทั้งหมด'),table(['เลขที่ PO','บริษัท','ผู้ขาย / งาน','วันที่','ยอดรวม','สถานะ'],rows.slice(0,8),o=>[button(o.doc_no,()=>savedPreview(ctx,o.id)),issuer(ctx,o.company_id)?.code,vendorCell(o),date(o.doc_date),money(o.total,o.currency),status(o)],'ยังไม่มีใบสั่งซื้อ')));}

