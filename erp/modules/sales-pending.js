import { sb, h, fmt, dbError, confirmBox, openModal, toast, user } from '../core.js';
import { routeAllowed } from '../nav.js';
import { relatedSales, invoiceTotal } from '../sales-pending-data.js';

const sources = {invoice:'ใบแจ้งหนี้',income:'ทะเบียนรับเงิน',project:'โครงการปิดแล้ว'};
const routes = {income:'finance/income-register',project:'projects/list'};
const missing = err => ['PGRST202','42883'].includes(err?.code);
const button = (label,click,primary=false) => h('button',{type:'button',class:primary?'btn primary':'btn',onclick:click},label);
const total = rows => fmt.money(invoiceTotal(rows));

const filters={all:'ทั้งหมด',likely:'อาจซ้ำ',possible:'เลขงานมีแล้ว / ยอดและปีตรง',none:'ยังไม่พบในยอดขาย'};
const badgeText=m=>m.level==='likely'?'อาจซ้ำ':m.reason;
function comparison(row,match,open=false) {
  const diff=match.difference;
  const delta=diff==null?'ยังเทียบส่วนต่างไม่ได้':Number(diff)===0?'ยอดเท่ากัน':
    'ทะเบียน'+(Number(diff)>0?'มากกว่า':'น้อยกว่า')+'ต้นทาง '+fmt.money(Math.abs(Number(diff)))+' บาท';
  const caption=match.jobGroup?'รวมเลขงานนี้': 'รวมรายการที่พบ';
  return h('details',{class:'sp-related',open},h('summary',{},badgeText(match)+' · เทียบ '+match.rows.length+' รายการ'),
    h('p',{},match.level==='likely'?match.reason+' · ':null,'ต้นทาง ',fmt.money(row.total),' บาท · ',caption,' ',
      fmt.money(match.sum),' บาท',match.complete?'':' (เฉพาะแถวที่มียอด)',' · ',delta),
    ...match.rows.map(r=>h('p',{},[r.invoice_no,r.job_no,r.company_code,r.dept,r.item,r.bill_year_be,
      fmt.money(r.amount_total)+' บาท'].filter(Boolean).join(' · '))));
}
function confirmWithComparisons(message, flagged) {
  if (!flagged.length) return confirmBox(message,{okText:'ยืนยัน'});
  return new Promise(resolve=>{
    const finish=ok=>{dialog.close();resolve(ok);};
    const dialog=openModal({title:'ตรวจรายการก่อนเข้ายอดขาย',size:'wide',onRequestClose:()=>finish(false),onLeave:()=>finish(false)});
    for (const row of flagged) dialog.body.append(h('strong',{},row.invoice_no || row.job_no),comparison(row,row.match,true));
    dialog.body.append(h('p',{},message));
    dialog.foot.append(button('ยกเลิก',()=>finish(false)),button('ยืนยัน',()=>finish(true),true));
    dialog.focusFirst();
  });
}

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
  let filter='all';
  function updateHistory() {
    const match=relatedSales(history());
    for (const row of records) row.match=match(row);
    draw();
  }
  function open(showSkipped) {
    filter='all';
    skipped=showSkipped;
    source=(records.find(r=>r.skipped===skipped && r.match.level==='none') || records.find(r=>r.skipped===skipped))?.source || 'invoice';
    modal=openModal({title:'รอเข้ายอดขาย',size:'wide'});
    drawDialog();
  }
  function draw() {
    host.replaceChildren();
    const waiting=records.filter(r=>!r.skipped);
    const fresh=waiting.filter(r=>r.match.level==='none').length;
    if (waiting.length) host.append(button('มี '+fmt.num(waiting.length)+' รายการรอเข้ายอดขาย · ยังไม่พบในยอดขาย '+fmt.num(fresh)+' · น่าจะมีอยู่แล้ว '+fmt.num(waiting.length-fresh),()=>open(false),true));
    if (records.some(r=>r.skipped)) host.append(button('ดูรายการที่ข้ามไว้',()=>open(true)));
    if (modal?.box.isConnected) drawDialog();
  }
  async function change(action,rows,bulk=false) {
    if (!admin || busy || !rows.length) return;
    busy=true;
    const kind=rows[0].source;
    try {
      if (action==='confirm' && kind!=='invoice') {
        await review(rows[0],rows[0].match.level==='none'?null:comparison(rows[0],rows[0].match,true));
      } else {
        if (bulk || action==='confirm') {
          const flagged=rows.filter(r=>r.match.level!=='none');
          const label=action==='skip'?'ข้ามรายการที่อาจซ้ำ':'เข้าทะเบียน';
          const message=label+' '+rows.length+' รายการ'+(kind==='invoice'?' รวม VAT '+total(rows)+' บาท':'')+'?';
          const ok=action==='confirm'?await confirmWithComparisons(message,flagged):await confirmBox(message,{okText:'ยืนยัน'});
          if (!ok || stopped) return;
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
  function drawDialog() {
    const all=records.filter(r=>r.source===source && r.skipped===skipped);
    const body=modal.body;
    const nav=h('div',{class:'sp-controls','aria-label':'แหล่งที่มา'});
    for (const key of available) {
      const pick=button(sources[key]+' (รอ '+records.filter(r=>r.source===key && !r.skipped).length+')',()=>{
        source=key; filter='all'; drawDialog();body.querySelector('[data-source="'+key+'"]').focus();
      },key===source);
      pick.dataset.source=key;
      pick.setAttribute('aria-pressed',String(key===source));
      nav.append(pick);
    }
    const states=h('div',{class:'sp-controls'});
    for (const [flag,label] of [[false,'รอเข้า'],[true,'ที่ข้ามไว้']]) {
      const tab=button(label+' ('+records.filter(r=>r.source===source && r.skipped===flag).length+')',()=>{
        skipped=flag; filter='all'; drawDialog();body.querySelector('[data-state][aria-pressed="true"]').focus();
      },skipped===flag);
      tab.setAttribute('aria-pressed',String(skipped===flag));tab.dataset.state=String(flag);states.append(tab);
    }
    body.replaceChildren(nav,states);
    if (!all.length) { body.append(h('p',{class:'dim'},skipped?'ไม่มีรายการที่ข้ามไว้':'ไม่มีรายการรอเข้า')); return; }
    const picker=h('div',{class:'sp-controls','aria-label':'ผลเทียบกับยอดขาย'});
    for (const [key,label] of Object.entries(filters)) {
      const count=key==='all'?all.length:all.filter(r=>r.match.level===key).length;
      const pick=button(label+' ('+count+')',()=>{
        filter=key;drawDialog();body.querySelector('[data-match="'+key+'"]').focus();
      },key===filter);
      pick.dataset.match=key;pick.setAttribute('aria-pressed',String(key===filter));picker.append(pick);
    }
    body.append(picker);
    const order={none:0,possible:1,likely:2};
    const queue=all.filter(r=>filter==='all' || r.match.level===filter).sort((a,b)=>order[a.match.level]-order[b.match.level]);
    if (!queue.length) {body.append(h('p',{class:'dim'},'ไม่มีรายการตามตัวกรองนี้'));return;}
    const actions=h('div',{class:'sp-controls'});
    if (source==='invoice') actions.append(h('strong',{},'รวม VAT '+total(queue)+' บาท'));
    if (admin && !skipped) {
      if (source==='invoice') actions.append(button(filter==='all'?'เข้าทั้งหมด':'เข้าทุกรายการที่แสดง',()=>change('confirm',queue,true),true));
      const flagged=queue.filter(r=>r.match.level==='likely');
      if (flagged.length) actions.append(button('ข้ามทั้งหมดที่อาจซ้ำ ('+flagged.length+')',()=>change('skip',flagged,true)));
    }
    body.append(actions,h('p',{class:'dim'},source==='invoice'?'ยอดรวม VAT ตามใบแจ้งหนี้':'ตรวจปีวางบิลและภาษีทีละรายการก่อนเข้าทะเบียน'));
    const cards=h('div',{class:'sp-invoices'});
    for (const row of queue) {
      const match=row.match;
      const heading=h('header',{},h('strong',{},row.invoice_no || row.job_no || sources[source]),
        source==='invoice'?' · '+fmt.date(row.bill_date):null);
      if (match.level!=='none') heading.append(h('span',{class:match.level==='likely'?'badge amber':'badge blue'},badgeText(match)));
      const card=h('article',{class:'sp-invoice'},heading,h('div',{},[row.company_code,row.customer].filter(Boolean).join(' · ')),
        h('div',{class:'dim'},row.item || [row.job_no,row.project_name].filter(Boolean).join(' · ')));
      const amounts=h('dl');
      const pairs=source==='invoice'?[['ก่อน VAT',row.subtotal],['VAT',row.vat],['รวม VAT',row.total],['สุทธิหลังหักภาษี',null]]:
        [[source==='project'?'มูลค่าสัญญา':'ยอดตามทะเบียนรับเงิน',row.total]];
      for (const [label,value] of pairs) amounts.append(h('div',{},h('dt',{},label),h('dd',{},fmt.money(value))));
      card.append(amounts);
      if (match.rows.length) card.append(comparison(row,match));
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
      updateHistory();
    } catch(err) {
      if (stopped || token!==version) return;
      records=[]; draw();
      host.replaceChildren(button('โหลดรายการรอเข้าไม่สำเร็จ · ลองใหม่',load));
    }
  }
  return {host,load,updateHistory,stop(){stopped=true;modal?.close();}};
}
