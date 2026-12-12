import { sb, h, fmt, dbError, confirmBox, openModal, toast, user } from '../core.js';
import { routeAllowed } from '../nav.js';
import { relatedSales, invoiceTotal } from '../sales-pending-data.js';

const sources = {invoice:'ใบแจ้งหนี้',income:'ทะเบียนรับเงิน',project:'โครงการปิดแล้ว'};
const routes = {income:'finance/income-register',project:'projects/list'};
const missing = err => ['PGRST202','42883'].includes(err?.code);
const button = (label,click,primary=false) => h('button',{type:'button',class:primary?'btn primary':'btn',onclick:click},label);
const total = rows => fmt.money(invoiceTotal(rows));

async function list(name, order) {
  const result = [];
  for (let start=0; ; start+=500) {
    let query = sb.rpc(name);
    for (const field of order) query = query.order(field);
    const {data,error} = await query.range(start,start+499);
    if (missing(error)) return null;
    if (error) throw error;
    result.push(...data);
    if (data.length < 500) return result;
  }
}

export function pendingInvoices({admin,history,refresh,review}) {
  const host = h('div',{class:'sh-pending'});
  let records=[], available=[], source='invoice', skipped=false, modal, busy=false, version=0, stopped=false;
  function open(showSkipped) {
    skipped=showSkipped;
    source=records.find(r=>r.skipped===skipped)?.source || 'invoice';
    modal=openModal({title:'รอเข้ายอดขาย',size:'wide'});
    drawDialog();
  }
  function draw() {
    host.replaceChildren();
    const waiting=records.filter(r=>!r.skipped);
    if (waiting.length) host.append(button('มี '+fmt.num(waiting.length)+' รายการรอเข้ายอดขาย',()=>open(false),true));
    if (records.some(r=>r.skipped)) host.append(button('ดูรายการที่ข้ามไว้',()=>open(true)));
    if (modal?.box.isConnected) drawDialog();
  }
  async function change(action,rows,bulk=false) {
    if (!admin || busy || !rows.length) return;
    busy=true;
    const kind=rows[0].source;
    try {
      if (action==='confirm' && kind!=='invoice') {
        await review(rows[0]);
      } else {
        if (bulk || action==='confirm') {
          const flagged=rows.filter(r=>related(r).length).length;
          const label=action==='skip'?'ข้ามรายการที่อาจซ้ำ':'เข้าทะเบียน';
          const message=label+' '+rows.length+' รายการ'+(kind==='invoice'?' รวม VAT '+total(rows)+' บาท':'')+'?';
          if (!await confirmBox(message+(flagged && action==='confirm'?'\nอาจซ้ำกับทะเบียนเดิม '+flagged+' รายการ':''),{okText:'ยืนยัน'}) || stopped) return;
        }
        const params={p_action:action,p_ids:rows.map(r=>r.source_id)};
        if (kind!=='invoice') params.p_source=kind;
        const {data,error}=await sb.rpc(kind==='invoice'?'erp_sales_pending_apply':'erp_sales_pending_work_apply',params);
        if (error) throw error;
        if (stopped) return;
        toast(({confirm:'เข้ายอดขายแล้ว ',skip:'ข้ามแล้ว ',restore:'นำกลับแล้ว '})[action]+fmt.num(data)+' รายการ');
        if (action==='confirm') await refresh();
      }
      await load();
    } catch (err) {
      if (!stopped) toast('บันทึกไม่สำเร็จ · '+dbError(err));
    } finally { busy=false; }
  }
  let related=()=>[];
  function drawDialog() {
    related=relatedSales(history());
    const queue=records.filter(r=>r.source===source && r.skipped===skipped);
    const body=modal.body;
    const nav=h('div',{class:'sp-controls','aria-label':'แหล่งที่มา'});
    for (const key of available) {
      const pick=button(sources[key]+' ('+records.filter(r=>r.source===key && r.skipped===skipped).length+')',()=>{
        source=key; drawDialog();body.querySelector('[data-source="'+key+'"]').focus();
      },key===source);
      pick.dataset.source=key;
      pick.setAttribute('aria-pressed',String(key===source));
      nav.append(pick);
    }
    const states=h('div',{class:'sp-controls'});
    for (const [flag,label] of [[false,'รอเข้า'],[true,'ที่ข้ามไว้']]) {
      const tab=button(label+' ('+records.filter(r=>r.source===source && r.skipped===flag).length+')',()=>{
        skipped=flag; drawDialog();body.querySelector('[data-state][aria-pressed="true"]').focus();
      },skipped===flag);
      tab.setAttribute('aria-pressed',String(skipped===flag));tab.dataset.state=String(flag);states.append(tab);
    }
    body.replaceChildren(nav,states);
    if (!queue.length) { body.append(h('p',{class:'dim'},skipped?'ไม่มีรายการที่ข้ามไว้':'ไม่มีรายการรอเข้า')); return; }
    const actions=h('div',{class:'sp-controls'});
    if (source==='invoice') actions.append(h('strong',{},'รวม VAT '+total(queue)+' บาท'));
    if (admin && !skipped) {
      if (source==='invoice') actions.append(button('เข้าทั้งหมด',()=>change('confirm',queue,true),true));
      const flagged=queue.filter(r=>related(r).length);
      if (flagged.length) actions.append(button('ข้ามทั้งหมดที่อาจซ้ำ ('+flagged.length+')',()=>change('skip',flagged,true)));
    }
    body.append(actions,h('p',{class:'dim'},source==='invoice'?'ยอดรวม VAT ตามใบแจ้งหนี้':'ตรวจปีวางบิลและภาษีทีละรายการก่อนเข้าทะเบียน'));
    const cards=h('div',{class:'sp-invoices'});
    for (const row of queue) {
      const matches=related(row);
      const heading=h('header',{},h('strong',{},row.invoice_no || row.job_no || sources[source]),
        source==='invoice'?' · '+fmt.date(row.bill_date):null);
      if (matches.length) heading.append(h('span',{class:'badge amber'},'อาจซ้ำ'));
      const card=h('article',{class:'sp-invoice'},heading,h('div',{},[row.company_code,row.customer].filter(Boolean).join(' · ')),
        h('div',{class:'dim'},row.item || [row.job_no,row.project_name].filter(Boolean).join(' · ')));
      const amounts=h('dl');
      const pairs=source==='invoice'?[['ก่อน VAT',row.subtotal],['VAT',row.vat],['รวม VAT',row.total],['สุทธิหลังหักภาษี',null]]:
        [[source==='project'?'มูลค่าสัญญา':'ยอดตามทะเบียนรับเงิน',row.total]];
      for (const [label,value] of pairs) amounts.append(h('div',{},h('dt',{},label),h('dd',{},fmt.money(value))));
      card.append(amounts);
      if (matches.length) card.append(h('details',{class:'sp-related'},h('summary',{},'เทียบกับทะเบียนเดิม ('+matches.length+')'),
        ...matches.map(r=>h('p',{},[r.invoice_no,r.job_no,r.dept,r.item,r.bill_year_be,fmt.money(r.amount_total)+' บาท'].filter(Boolean).join(' · ')))));
      if (admin) card.append(skipped?button('นำกลับ',()=>change('restore',[row])):h('div',{class:'sp-controls'},
        button('เข้ายอดขาย',()=>change('confirm',[row])),button('ข้าม',()=>change('skip',[row]))));
      cards.append(card);
    }
    body.append(cards);
  }
  async function load() {
    const token=++version;
    try {
      const [invoices,work]=await Promise.all([list('erp_sales_pending_list',['bill_date','invoice_id']),list('erp_sales_pending_work',['source','source_id'])]);
      if (stopped || token!==version) return;
      available=[...(invoices?['invoice']:[]),...Object.keys(routes).filter(k=>work && routeAllowed(user(),routes[k]))];
      records=[...(invoices||[]).map(r=>({...r,source:'invoice',source_id:r.invoice_id})),...(work||[]).filter(r=>available.includes(r.source))];
      draw();
    } catch(err) {
      if (stopped || token!==version) return;
      records=[]; draw();
      host.replaceChildren(button('โหลดรายการรอเข้าไม่สำเร็จ · ลองใหม่',load));
    }
  }
  return {host,load,stop(){stopped=true;modal?.close();}};
}
