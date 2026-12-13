import { cardPeek } from '../card-peek.js';
import { statusMenu, flashStatus } from '../status-menu.js';
import {overviewPeriod,periodChip} from '../overview-period.js';
import {h,sb,can,fmt,openForm,confirmBox,toast,dbError,loadingBox} from '../core.js';
import {companyChip,companySelect} from '../company-colour.js';
import {heading,loadFailed} from './module-layout.js';
import {incomeStatuses,incomeCents,decimalBaht,fiscalParts,paymentStatus} from '../income-register-data.js';
import {attachJobList} from '../job-link.js';

const title='ทะเบียนรับเงินตามงาน', table='erp_income_jobs';
const fields='id,fiscal_label,fiscal_year,budget_source,company_id,agency,division,item,total,received,status,job_no,project_id,tax_invoice_text,received_date_text,sort_order,note,source_ref,updated_at';
const cents=value=>value==null?null:incomeCents(value);
const money=n=>n==null?'ไม่ระบุ':decimalBaht(n).replace(/\B(?=(\d{3})+\.)/g,',');
const balance=r=>r.total==null?null:cents(r.total)-cents(r.received);
const button=(label,fn)=>h('button',{class:'btn',type:'button',onclick:fn},label);
const field=(key,label,opts={})=>({key,label,...opts});
const options=values=>values.map(value=>({value,label:value}));
// The calendar opens on the current date in Bangkok.
const todayIso=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10);
const css=new URL('./income-register.css',import.meta.url).href;
const headers=['ปีงบ','บริษัท','กรม / ลูกค้า','กอง / สำนัก','รายการ','JOB','ราคาทั้งหมด','รับแล้ว','คงค้าง','สถานะ','อ้างอิงใบกำกับภาษี','วันที่รับเงิน','ลำดับ','หมายเหตุ'];

export async function mountIncomeRegister(root,downloadCsv,params=[]) {
  if(!document.querySelector('link[href="'+css+'"]')) document.head.append(h('link',{rel:'stylesheet',href:css}));
  let companies=[], rows=[], shown=[], revision=0;
  const year=h('select',{class:'input','aria-label':'ปีงบประมาณ',onchange:draw});
  const status=h('select',{class:'input','aria-label':'สถานะ',onchange:draw},h('option',{value:''},'ทุกสถานะ'),incomeStatuses.map(x=>h('option',{value:x},x)));
  const search=h('input',{class:'input',type:'search',placeholder:'ค้นหา JOB ลูกค้า หรือรายการ','aria-label':'ค้นหา',oninput:draw});
  const company=companySelect([],{label:'บริษัท',onChange:draw});
  const body=h('div',{class:'income-results'});
  function line(r){
    return [r.fiscal_label,companies.find(c=>c.id===r.company_id)?.code,r.agency,r.division,r.item,r.job_no,r.total,r.received,
      balance(r)==null?'':decimalBaht(balance(r)),r.status,r.tax_invoice_text,r.received_date_text,r.sort_order,r.note];
  }
  async function save(row,patch){
    const q=row?sb.from(table).update(patch).eq('id',row.id).eq('updated_at',row.updated_at).is('deleted_at',null):sb.from(table).insert(patch);
    const {data,error}=await q.select('id').maybeSingle();
    if(error) throw Error(dbError(error));
    if(!data) throw Error('รายการเปลี่ยนไปแล้ว กรุณาโหลดหน้าใหม่ก่อนบันทึก');
  }
  function changeStatus(row) {
    const automatic = paymentStatus(cents(row.total), cents(row.received));
    const current = row.status === automatic ? 'ตามยอดเงิน' : row.status;
    return statusMenu({ current, currentLabel: row.status,
      choices: ['ตามยอดเงิน', ...incomeStatuses].map(key => ({ key, label: key })),
      onPick: async key => {
        const status = key === 'ตามยอดเงิน' ? automatic : key;
        if (status === row.status) return;
        await save(row, { status });
        await load();
        flashStatus(row.id, root);
      } });
  }
  async function edit(row,payment=false){
    const statusField=field('choice','สถานะ',{type:'select',options:options(['ตามยอดเงิน',...incomeStatuses]),required:true});

    const editFields=[field('fiscal_label','ปีงบ / แหล่งงบ',{placeholder:'69 กองทุน'}),field('company_id','บริษัท',{type:'select',required:true,options:companies.map(c=>({value:c.id,label:c.code}))}),
      field('agency','กรม / ลูกค้า'),field('division','กอง / สำนัก'),field('item','รายการ',{type:'textarea'}),field('job_no','JOB'),
      field('total','ราคาทั้งหมด (บาท)'),field('tax_invoice_text','อ้างอิงใบกำกับภาษีของงาน'),statusField,field('sort_order','ลำดับ',{type:'number'}),field('note','หมายเหตุ',{type:'textarea'})];
    const choice=!payment && row && row.status!==paymentStatus(cents(row.total),cents(row.received)) ? row.status : 'ตามยอดเงิน';
    const saved=await openForm({title:payment?'บันทึกรับเงิน · '+(row.job_no||row.item):row?'แก้ไขรายการ':'เพิ่มงานในทะเบียนรับเงิน',
      fields:payment?[field('increment','ยอดรับครั้งนี้ (บาท)',{required:true}),field('received_on','วันที่รับเงิน',{type:'date',required:true}),statusField]:editFields,
      extra:payment?(host,api)=>{
        // The full amount of the job and what was paid so far, above the fields; the last figure follows the amount being typed.
        const after=h('strong',null,''), total=cents(row.total), paid=cents(row.received);
        const show=()=>{let n=0n;try{n=incomeCents(api.getValues().increment||'0');}catch{}
          if(n<0n)n=0n;
          const left=total==null?null:total-paid-n;
          after.textContent=left==null?'ไม่ระบุ':left<0n?'รับเกิน '+money(-left)+' บาท':money(left)+' บาท';
          after.style.color=left!=null&&left<0n?'var(--danger-text)':'';
          if(!bar)return;
          const now=pct(paid), next=pct(paid+n), w=x=>Math.max(0,Math.min(100,x))+'%';
          barPaid.style.width=w(now);barNew.style.width=w(Math.min(100,next)-Math.min(100,now));
          pctText.textContent=n>0n?'จ่ายแล้ว '+now+'% → หลังรับครั้งนี้ '+next+'%':'จ่ายแล้ว '+now+'%';
          bar.classList.toggle('over',paid+n>total);
          bar.setAttribute('aria-valuenow',String(Math.min(100,next)));};
        // Share of the full amount paid: solid part = paid before, lighter part = this payment.
        const pct=x=>Number(x*1000n/total)/10;
        const barPaid=h('i',{class:'paid'}), barNew=h('i',{class:'new'}), pctText=h('span',{class:'income-pay-pct'},'');
        const bar=total!=null&&total>0n?h('div',{class:'income-pay-bar',role:'progressbar','aria-valuemin':'0','aria-valuemax':'100','aria-label':'สัดส่วนที่จ่ายแล้ว'},barPaid,barNew):null;
        const fact=(label,value)=>h('div',{class:'income-pay-fact'},h('span',null,label),value);
        host.append(h('div',{class:'income-pay-summary'},
          fact('ยอดเต็มของงาน',h('strong',null,money(total)+(total==null?'':' บาท'))),
          fact('จ่ายมาแล้ว',h('strong',null,money(paid)+' บาท')),
          fact('คงค้างหลังรับครั้งนี้',after),
          bar?h('div',{class:'income-pay-progress'},bar,pctText):null));
        host.parentNode.insertBefore(host,host.previousSibling);
        api.onChange(show);show();
      }:(host,api)=>{attachJobList(sb,api.field('job_no'));},
      values:payment?{choice,received_on:todayIso()}:{...row,choice},wide:!payment,onSubmit:async v=>{
        const total=cents(payment?row.total:(v.total || null));
        if(payment){
          const n=incomeCents(v.increment);if(n<=0n)throw Error('ยอดรับครั้งนี้ต้องมากกว่า 0');
          await changePayment(row,{p_amount:decimalBaht(n),p_date:v.received_on,
            p_status:v.choice==='ตามยอดเงิน'?null:v.choice});
          return;
        }
        const received=cents(row?.received||'0');
        const patch={status:v.choice==='ตามยอดเงิน'?paymentStatus(total,received):v.choice};
        if(!v.item && !v.job_no)throw Error('กรอกรายการหรือเลข JOB อย่างน้อยหนึ่งช่อง');
        for(const k of ['fiscal_label','company_id','agency','division','item','job_no','tax_invoice_text','sort_order','note'])patch[k]=v[k];
        Object.assign(patch,fiscalParts(v.fiscal_label),{total:total==null?null:decimalBaht(total)});
        // The shared form trims text. Editing a note or payment must preserve unrelated sheet whitespace.
        if (row) for (const key of Object.keys(patch)) {
          if (typeof row[key]==='string' && patch[key]===row[key].trim()) delete patch[key];
        }
        await save(row,patch);
      }});
    if(saved) await load();
  }
  async function changePayment(row,values){
    const {error}=await sb.rpc('erp_income_payment',{p_job:row.id,p_expected:row.updated_at,...values});
    if(error)throw Error(error.message?.includes('income_stale')?'รายการเปลี่ยนไปแล้ว กรุณาโหลดหน้าใหม่':dbError(error));
  }
  const range=overviewPeriod(params);
  const base='finance/income-register';
  const jobLink=(id,label)=>h('a',{class:'btn small',href:'#/'+base+'/'+id},label);
  async function paymentList(job){
    const entries=[];
    for(let start=0;;start+=500){
      const query=job?sb.from('erp_income_payments').select('id,received_on,amount,tax_invoice_text,opening,deleted_at')
        .eq('job_id',job.id).order('received_on',{ascending:false,nullsFirst:false}):
        sb.from('erp_income_cash').select('id,job_id,job_no,item,agency,doc_date,amount,tax_invoice_text')
          .gte('doc_date',range.from).lt('doc_date',range.to).order('doc_date',{ascending:false});
      const {data,error}=await query.order('id').range(start,start+499);
      if(error)throw error;entries.push(...data);if(data.length<500)break;
    }
    const active=entries.filter(r=>!r.deleted_at);
    root.replaceChildren(heading(job?'ประวัติรับเงิน · '+(job.job_no||job.item):'รายการรับเงินในช่วงที่เลือก',
      active.length+' รายการ · รวม '+money(active.reduce((n,r)=>n+cents(r.amount),0n))+' บาท',
      job&&can('write')?button('บันทึกรับเงิน',()=>edit(job,true)):null,
      h('a',{class:'btn',href:'#/'+base},'กลับทะเบียน')),
      ...(range?[periodChip(range,base,'วันที่รับเงินจริง')]:[]),
      ...entries.map(r=>h('section',{class:'card'},h('strong',{},money(cents(r.amount))+' บาท'),
        h('p',{},[(r.received_on||r.doc_date)?fmt.date(r.received_on||r.doc_date):'ไม่ทราบวันที่รับ',r.opening?'ยอดสะสมเดิม':'',r.tax_invoice_text,
          r.deleted_at?'ยกเลิกแล้ว':''].filter(Boolean).join(' · ')),
        !job?jobLink(r.job_id,[r.job_no,r.item,r.agency].filter(Boolean).join(' · ')):null,
        job&&!r.deleted_at&&can('delete')?button('ยกเลิกรายการ',async()=>{
          if(!await confirmBox('ยกเลิกยอดรับ '+money(cents(r.amount))+' บาท?',{danger:true}))return;
          try{await changePayment(job,{p_void:r.id});await load();}catch(e){toast(e.message,'err');}
        }):null)),...(entries.length?[]:[h('p',{},'ยังไม่มีรายการรับเงิน')]));
  }
  async function remove(row){
    if(!await confirmBox('ซ่อนงาน '+(row.job_no||row.item)+' จากทะเบียน?',{danger:true,okText:'ซ่อนรายการ'}))return;
    try {await save(row,{deleted_at:new Date().toISOString()});await load();}catch(e){toast(e.message,'err');}
  }
  function draw(){
    const term=search.value.trim().toLocaleLowerCase();
    shown=rows.filter(r=>(!year.value || (r.fiscal_year?.toString()||'unknown')===year.value) &&
      (!company.select.value || String(r.company_id)===company.select.value) && (!status.value || r.status===status.value) &&
      (!term || [r.agency,r.division,r.item,r.job_no,r.note,r.fiscal_label,r.tax_invoice_text,r.received_date_text].join(' ').toLocaleLowerCase().includes(term)));
    let total=0n,paid=0n,due=0n,unknown=0;
    for(const r of shown){paid+=cents(r.received);if(r.total==null)unknown++;else {total+=cents(r.total);due+=balance(r);}}
    const card=(label,value,amount)=>cardPeek(h('div',{class:'card'},h('small',{},label),h('strong',{},value)),()=>({
      title:label,value,detail:'รวมงานตามตัวกรองที่เลือก',
      facts:incomeStatuses.map(status=>[status,shown.filter(r=>r.status===status).length+' งาน']),
      rows:shown.map(r=>[r.item || r.job_no,money(amount(r))]),
      onAll:()=>body.querySelector('.income-section')?.scrollIntoView({block:'start'})
    }));
    const groups=[shown.filter(r=>r.status!==incomeStatuses[2]),shown.filter(r=>r.status===incomeStatuses[2])];
    const sections=groups.map((group,i)=>group.length?h('section',{class:'card income-section'},
      h('h3',{},(i?'รับครบแล้ว':'รอรับ / รับบางส่วน')+' · '+group.length+' รายการ'),
      h('table',{class:'dt income-table'},h('thead',{},h('tr',{},['งาน / JOB','บริษัท / ปีงบ','ลูกค้า','มูลค่า (บาท)','รับแล้ว (บาท)','คงค้าง (บาท)','สถานะ / วันที่รับ',...(can('write')?['จัดการ']:[])].map(x=>h('th',{scope:'col'},x)))),
        h('tbody',{},group.map(r=>{
          const cell=(label,...content)=>h('td',{'data-label':label},...content);
          const detail=(label,text)=>text?h('small',{},label+text):null;
          return h('tr',{'data-status-row':r.id},cell('งาน / JOB',h('b',{},r.item||'—'),r.project_id?h('a',{class:'job-tag',href:'#/projects/list/'+r.project_id,title:'เปิดโครงการของงานนี้'},'JOB '+(r.job_no||'· เปิดโครงการ')):detail('JOB ',r.job_no),detail('',r.note),jobLink(r.id,'ประวัติรับเงิน')),
            cell('บริษัท / ปีงบ',companyChip(companies.find(c=>c.id===r.company_id)),detail('',r.fiscal_label)),
            cell('ลูกค้า',r.agency||'—',detail('',r.division)),cell('มูลค่า',money(cents(r.total))),
            cell('รับแล้ว',money(cents(r.received))),cell('คงค้าง',money(balance(r))),
            cell('สถานะ',r.status,detail('วันที่รับ ',r.received_date_text),detail('ใบกำกับ ',r.tax_invoice_text)),
            can('write')?cell('จัดการ',button('บันทึกรับเงิน',()=>edit(r,true)),button('แก้ไข',()=>edit(r)),changeStatus(r),can('delete')?button('ซ่อนรายการ',()=>remove(r)):null):null);
        })))
      ):null);
    body.replaceChildren(h('div',{class:'income-kpis'},card('มูลค่างาน (บาท)',money(total),r=>cents(r.total)),card('รับแล้ว (บาท)',money(paid),r=>cents(r.received)),card('คงค้าง (บาท)',money(due),balance)),
      h('div',{class:'income-counts'},incomeStatuses.map(s=>h('span',{class:'chip'},s+' '+shown.filter(r=>r.status===s).length+' รายการ'))),
      ...(unknown?[h('p',{},'ไม่รวม '+unknown+' รายการที่ไม่ระบุราคาทั้งหมดในมูลค่างานและยอดคงค้าง')]:[]),
      ...(shown.length?sections.filter(Boolean):[h('p',{class:'card empty'},'ไม่พบรายการตามตัวกรอง')]));
  }
  async function load(){
    const seq=++revision;
    try {
      if(range){await paymentList(null);return;}
      const result=await sb.from('erp_company').select('id,code,color').order('id');if(result.error)throw result.error;
      const list=[];
      for(let start=0;;start+=500){
        const {data,error}=await sb.from(table).select(fields).is('deleted_at',null).order('id').range(start,start+499);
        if(error)throw error;list.push(...data);if(data.length<500)break;
      }
      if(seq!==revision)return;
      companies=result.data;company.refresh(companies);
      rows=list.sort((a,b)=>(a.sort_order??Infinity)-(b.sort_order??Infinity)||(b.fiscal_year||0)-(a.fiscal_year||0)||
        (a.source_ref||a.id).localeCompare(b.source_ref||b.id,'th',{numeric:true}));
      if(params[0] && params[0]!=='outstanding'){const job=rows.find(r=>r.id===params[0]);if(job)await paymentList(job);else root.replaceChildren(heading('ไม่พบงานในทะเบียน','งานนี้อาจถูกซ่อน หรือลิงก์ไม่ถูกต้อง',h('a',{class:'btn',href:'#/'+base},'กลับทะเบียนรับเงิน')));return;}
      if(params[0]==='outstanding')rows=rows.filter(r=>balance(r)>0n);
      const prior=year.value, years=[...new Set(rows.map(r=>r.fiscal_year))].sort((a,b)=>b-a);
      year.replaceChildren(h('option',{value:''},'ทุกปีงบประมาณ'),...years.map(y=>h('option',{value:y??'unknown'},y??'ไม่ระบุปี')));
      year.value=years.some(y=>String(y??'unknown')===prior)?prior:'';
      root.replaceChildren(heading(title,'บันทึกเงินที่ลูกค้าจ่ายแต่ละครั้งและติดตามยอดคงค้างแยกตามงาน',
        can('write')?button('เพิ่มงาน',()=>edit(null)):null,button('ส่งออก CSV',()=>downloadCsv('ทะเบียนรับเงินตามงาน.csv',[headers,...shown.map(line)]))),
        h('div',{class:'filter-bar income-filters'},year,company.select,status,search),body);
      draw();
    } catch(e){if(seq===revision)root.replaceChildren(loadFailed(dbError(e),load));}
  }
  loadingBox(root);await load();return ()=>{revision++;};
}
