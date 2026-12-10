import { cardPeek } from '../card-peek.js';
import { countValue, emptyArt, slidePick } from './home-motion.js';
import { barTips, exactRow } from '../charts.js';
import { h, dbError } from '../core.js';
import { periodRoute } from '../overview-period.js';
import { agingStory, sumRange, satang } from '../exec-data.js';
import { topicMoney as money, salesTopic, waitingStages, costTopic } from '../home-topic-data.js';

const n = value => value.toLocaleString('th-TH');
const allTime = 'ทุกช่วงเวลา';
const labelMoney = v => money(v == null ? null : v / 100);
const pct = v => v.toLocaleString('th-TH',{maximumFractionDigits:1}) + '%';

function bars(rows, format) {
  const max = Math.max(1, ...rows.map(r => Math.abs(r.value || 0)));
  const list = h('ul',{class:'ht-bars'});
  for (const r of rows) {
    const value = h('span',{class:'ht-bar-value'},format(r.value));
    value.homeCount = {number:r.value, format};
    const row = h('li',{class:r.tone || ''},
      h('span',{class:'ht-label'},r.name),value,
      h('span',{class:'ht-track','aria-hidden':'true'},h('i',{style:{width:(Math.abs(r.value || 0)/max*100)+'%'}})),
      r.note ? h('small',null,r.note) : null);
    list.append(exactRow(row,r.name+' · '+format(r.value)));
  }
  return barTips(h('div',null,list));
}

function table(title, headers, rows) {
  const wrap = h('div',{class:'ht-table sr-only'},h('table',null,
    h('caption',{class:'sr-only'},title), h('thead',null,h('tr',null,headers.map(s=>h('th',{scope:'col'},s)))),
    h('tbody',null,rows.map(r=>h('tr',null,r.map((v,i)=>i ? h('td',null,v) : h('th',{scope:'row'},v)))))));
  const button = h('button',{type:'button',class:'btn subtle small','aria-expanded':'false',onclick:()=>{
    const open = wrap.classList.toggle('sr-only') === false;
    button.setAttribute('aria-expanded',String(open));
    button.textContent = open ? 'ซ่อนตาราง' : 'ดูเป็นตาราง';
  }},'ดูเป็นตาราง');
  return h('div',null,button,wrap);
}

function notice(message, route, link) {
  return h('p',{class:'ht-notice'},emptyArt(),message+' ',h('a',{href:'#/'+route},link+' →'));
}

function block(title, range, takeaway, graph, headers, data, route, link) {
  if (!graph) {
    const explanation = notice(takeaway+' · '+range,route,link);
    return data.length ? h('div',null,explanation,table(title,headers,data)) : explanation;
  }
  return cardPeek(h('section',{class:'card ht-block'},h('small',{class:'ht-range'},range),h('h4',null,title),
    h('p',{class:'ht-say'},takeaway),graph, data.length ? table(title,headers,data) : null,
    h('a',{class:'ht-link',href:'#/'+route},link+' →')), () => ({
      title, value:takeaway, detail:range, href:'#/'+route, actionLabel:link,
      rows:data.map(([name,...cells])=>[name,cells.map((v,i)=>headers[i+1]+' '+v).join(' · ')])
    }));
}

function sales(data, period, today) {
  if (!data.some(r=>r.status!=='draft')) return [notice('ยังไม่มีใบเสนอราคาที่ออกแล้ว เมื่อออกใบแรก ยอดเสนอราคาจะขึ้นที่นี่','quotation/quotes','ดูใบเสนอราคา')];
  const s = salesTopic(data,period,today), { months,values,counts } = s;
  const monthlyTitle = 'แต่ละเดือนเราเสนอราคาไปเท่าไร?';
  const has = counts.some(Boolean);
  const peak = values.reduce((best,v,i) => s.priced[i] && (best < 0 || v > values[best]) ? i : best, -1);
  const max = Math.max(1,...values.map(Math.abs));
  const monthRows = months.labels.map((label,i)=>[label,months.future[i] && !counts[i] ? 'ยังไม่ถึงเดือนนี้' : money(values[i]),n(counts[i])+' ใบ']);
  const cols = h('div',{class:'ht-months'},monthRows.map(([label,value,count],i)=>exactRow(h('div',{
    class:'ht-month'+(months.hi===i ? ' current' : ''),title:[label,value,count].join(' · ')},
    h('i',{'aria-hidden':'true',style:{height:(Math.abs(values[i])/max*100)+'%'}}), h('small',null,label)),[label,value,count].join(' · '))));
  const monthly = block(monthlyTitle, period.kind==='month' ? '12 เดือนถึง '+period.label.replace(/^เดือนนี้ \((.*)\)$/,'$1') : period.label,
    peak >= 0 ? months.labels[peak]+(s.priced.some((v,i)=>v<counts[i]) ? ' มียอดเสนอราคาที่ทราบสูงสุด ' : ' มียอดเสนอราคาสูงสุด ')+money(values[peak])+' จาก '+n(s.priced[peak])+' ใบ' : has ? 'มีใบเสนอราคาในช่วงนี้ แต่ยังไม่ระบุมูลค่า' : 'ยังไม่มีใบเสนอราคาที่ออกในช่วงนี้',
    peak >= 0 ? barTips(h('div',{class:'ht-month-chart'},h('small',null,money(Math.max(...values))),cols,h('small',null,'0 บาท'))) : null,['เดือน','ยอดเสนอราคา','จำนวน'],has ? monthRows : [],
    'quotation/quotes/period/'+months.keys[0]+'-01/'+period.to,'ดูใบเสนอราคา');
  const outcomes = Object.entries(s.outcomes).map(([key,value]) => ({
    name:{won:'ได้งาน',waiting:'รอคำตอบ',lost:'ไม่ได้งาน',cancelled:'ยกเลิก'}[key],value,
    tone:{won:'good',waiting:'warn',lost:'muted',cancelled:'muted'}[key]}));
  const count = outcomes.reduce((sum,r)=>sum+r.value,0), route=periodRoute('quotation/quotes',period);
  const split = block('ใบเสนอราคาช่วงนี้ได้งานกี่ใบ?',period.label+' · ไม่นับฉบับร่าง',
    count ? 'ได้งาน '+n(s.outcomes.won)+' จาก '+n(count)+' ใบ และยังไม่ทราบผล '+n(s.outcomes.waiting)+' ใบ' : 'ยังไม่มีใบเสนอราคาที่ออกในช่วงนี้',
    count ? bars(outcomes,v=>n(v)+' ใบ') : null,['ผลปัจจุบัน','จำนวน'],count ? outcomes.map(r=>[r.name,n(r.value)+' ใบ']) : [],
    periodRoute('quotation/quotes/outcomes',period),'ดูผลของใบเสนอราคา');
  const ranked=s.customers.map(r=>({name:r.name,value:r.cents/100}));
  return [monthly,split,block('เราเสนอราคาให้ลูกค้ารายไหนมากที่สุด?',period.label+' · 5 อันดับตามมูลค่า',
    ranked.length ? ranked[0].name+' มียอดเสนอราคาสูงสุด '+money(ranked[0].value) : 'ยังไม่มีใบเสนอราคาที่ระบุมูลค่าในช่วงนี้',
    ranked.length ? bars(ranked,money) : null,['ลูกค้า','มูลค่า'],ranked.map(r=>[r.name,money(r.value)]),route,'ดูใบเสนอราคา')];
}

function cash(invoices,receipts,expenses,p) {
  const groups=[['วางบิล',invoices.map(r=>({d:r.doc_date,v:r.total}))],['รับเงินจริง',receipts],['จ่ายจริง',expenses]]
    .map(([name,rows])=>({name,...sumRange(rows,p.from,p.to)}));
  const diff=groups[1].baht-groups[2].baht, any=groups.some(r=>r.count);
  return block('วางบิล รับเงิน และจ่ายจริงเท่าไร?',p.label,any ? (diff===0?'รับเงินเท่ากับที่จ่ายไป ต่างกัน 0 บาท':
    (diff>0?'รับเงินมากกว่าที่จ่าย ':'จ่ายมากกว่าเงินที่รับ ')+money(Math.abs(diff))) : 'ยังไม่มีการวางบิล รับเงิน หรือจ่ายเงินในช่วงนี้',
    any ? h('div',{class:'ht-metrics'},groups.map((r,i)=>h('div',{class:i===1?'good':''},h('span',null,r.name),h('span',{dataset:{metric:r.name,value:r.baht}},money(r.baht))))) : null,
    ['ประเภท','ยอดเงิน','จำนวน'],any ? groups.map(r=>[r.name,money(r.baht),n(r.count)+' รายการ']) : [],
    periodRoute('finance/income-register',p),'ดูรายการรับเงิน');
}

function aging(invoices,today) {
  const story=agingStory(invoices.filter(r=>r.status!=='paid').map(r=>({due:r.due_date,out:(satang(r.total)-satang(r.paid_amount))/100})),today);
  const rows=story.labels.map((name,i)=>({name,value:story.values[i],count:story.counts[i],tone:i>0&&i<5?'late':''})).filter(r=>r.count);
  return block('ลูกค้าค้างชำระนานแค่ไหน?',allTime+' · ยอดค้างวันนี้',story.n ?
    'เลยกำหนดแล้ว '+n(story.lateN)+' ใบ รวม '+money(story.lateSum)+' จากยอดค้าง '+money(story.total) : 'ตอนนี้ไม่มีใบแจ้งหนี้ค้างชำระ',
    rows.length ? bars(rows,money) : null,['อายุหนี้','ยอดค้าง','จำนวน'],rows.map(r=>[r.name,money(r.value),n(r.count)+' ใบ']),
    'finance/invoices','ดูรายการใบแจ้งหนี้');
}

function purchase(data,today) {
  const stages=waitingStages(data,today).filter(r=>r.total);
  const total=stages.reduce((a,r)=>a+r.total,0), late=stages.reduce((a,r)=>a+r.late,0);
  return [block('ใบสั่งซื้อที่รอของอยู่ขั้นตอนไหน?',allTime+' · สถานะวันนี้',total ?
    'รอรับของ '+n(total)+' ใบ ในจำนวนนี้เลยกำหนดแล้ว '+n(late)+' ใบ' : 'ตอนนี้ไม่มีใบสั่งซื้อที่รอรับของ',
    total ? bars(stages.map(r=>({name:r.label,value:r.total,tone:r.late?'warn':'',
      note:'ในประเทศ '+n(r.domestic)+' ใบ · ต่างประเทศ '+n(r.import)+' ใบ'+(r.unknown?' · ไม่ระบุประเภท '+n(r.unknown)+' ใบ':'')+' · เลยกำหนด '+n(r.late)+' ใบ'})),v=>n(v)+' ใบ') : null,
    ['ขั้นตอน','ในประเทศ','ต่างประเทศ','ไม่ระบุ','เลยกำหนด'],stages.map(r=>[r.label,...[r.domestic,r.import,r.unknown,r.late].map(v=>n(v)+' ใบ')]),
    'quotation-purchase/receive/waiting/year/all','ดูใบสั่งซื้อรอรับของ')];
}

function profit(data) {
  if (!data.length) return [notice('ยังไม่มีรายงานต้นทุนงานนำเข้า เมื่อบันทึกรายงานแรก ตัวเลขจะขึ้นที่นี่','cost/history','ดูรายงานต้นทุนนำเข้า')];
  const {years,margins}=costTopic(data), shown=years.slice(0,2), latest=shown[0];
  const keys=[['sales','ยอดขาย'],['total_cost','ต้นทุน'],['net','กำไรสุทธิ']];
  const rows=shown.flatMap(r=>keys.map(([key,label])=>({name:r.year+' · '+label,value:r[key]===null?null:r[key]/100,
    tone:key==='net'?(r.net<0?'late':'good'):''})));
  return [block('แต่ละปีขายได้เท่าไร และเหลือกำไรเท่าไร?',allTime+' · กราฟแสดง 2 ปีงบล่าสุด',
    latest ? 'ปีงบ '+latest.year+(latest.net==null?' ยังไม่ระบุกำไรสุทธิ':latest.net<0?' ขาดทุนสุทธิ '+labelMoney(-latest.net):' มีกำไรสุทธิ '+labelMoney(latest.net)) : 'ยังไม่มีรายงานต้นทุนงานนำเข้า',
    rows.some(r=>r.value!=null) ? bars(rows,money) : null,['ปีงบ','ยอดขาย','ต้นทุน','กำไรสุทธิ'],years.map(r=>[r.year,...keys.map(([k])=>labelMoney(r[k]))]),
    'cost/history','ดูรายงานต้นทุนนำเข้า'),
    block('งานไหนเหลือกำไรมากหรือน้อยเมื่อเทียบกับยอดขาย?',allTime+' · สูงสุดและต่ำสุดอย่างละ 3 งาน',
    margins.length ? 'อัตรากำไรสุทธิอยู่ระหว่าง '+pct(margins.at(-1).margin)+' ถึง '+pct(margins[0].margin) : 'ยังไม่มีงานที่มียอดขายและกำไรพอให้เปรียบเทียบ',
    margins.length ? bars(margins.map(r=>({name:r.name,value:r.margin,tone:r.margin<0?'late':'good'})),pct) : null,
    ['งาน','กำไรสุทธิต่อยอดขาย'],margins.map(r=>[r.name,pct(r.margin)]),'cost/history','ดูรายการงานนำเข้า')];
}

export function homeTopics({show,visible,source,reload,period,today}) {
  const cashAllowed=show.invoices && show.receipts && show.expenses, agingAllowed=show.invoices && visible('finance/receipts');
  const topics=[
    {id:'sales',label:'ขาย',allowed:show.quotation,load:async()=>sales(await source().quotes(),period(),today)},
    {id:'money',label:'เงิน',allowed:cashAllowed||agingAllowed,load:async()=>{
      const s=source(), inv=await s.invoices();
      const [receipts,expenses] = cashAllowed ? await Promise.all([s.receipts(),s.expenses()]) : [[],[]];
      if (!inv.length && !receipts.length && !expenses.length)
        return [notice('ยังไม่มีข้อมูลใบแจ้งหนี้ในระบบ เมื่อเริ่มออกใบแจ้งหนี้ ตัวเลขจะขึ้นที่นี่','finance/invoices','ดูรายการใบแจ้งหนี้')];
      return [cashAllowed && cash(inv,receipts,expenses,period()),agingAllowed && aging(inv,today)].filter(Boolean);
    }},
    {id:'purchase',label:'สั่งซื้อ',allowed:show.purchase,load:async()=>purchase(await source().orders(),today)},
    {id:'profit',label:'กำไรงานนำเข้า',allowed:show.cost,load:async()=>profit(await source().jobs())},
  ].filter(t=>t.allowed);
  if (!topics.length) return null;
  const panel=h('div',{id:'home-topic-panel',class:'ht-panel',role:'tabpanel',tabindex:0});
  const tabs=h('div',{class:'ht-tabs',role:'tablist','aria-label':'หัวข้อตัวเลขของบริษัท'});
  const section=h('section',{class:'ht-section','aria-labelledby':'home-topic-title'},h('h3',{id:'home-topic-title'},'ตัวเลขของบริษัท'),tabs,panel);
  let selected=0, version=0;
  async function select(index) {
    panel.style.setProperty('--home-entry-x', index < selected ? '-14px' : '14px');
    slidePick(tabs.children[selected],tabs.children[index]);
    selected=index;
    const revision=++version;
    [...tabs.children].forEach((b,i)=>{b.setAttribute('aria-selected',String(i===index));b.tabIndex=i===index?0:-1;});
    panel.setAttribute('aria-labelledby',tabs.children[index].id);
    panel.setAttribute('aria-busy','true');
    if (!panel.firstChild || panel.dataset.topic!==topics[index].id) panel.replaceChildren(h('p',{role:'status'},'กำลังโหลด…'));
    try {
      const cards=await topics[index].load();
      if(revision!==version)return;
      const readBars = root => [...root.querySelectorAll('.ht-month,.ht-bars li')].map(row=>{
        const fill=row.querySelector('i'), vertical=row.classList.contains('ht-month');
        const key=row.closest('.ht-block').querySelector('h4').textContent+'|'+row.querySelector(vertical?'small':'.ht-label').textContent;
        return {fill,key,value:row.querySelector('.ht-bar-value'),size:parseFloat(vertical?fill.style.height:fill.style.width)/100};
      });
      const old=new Map(readBars(panel).map(b=>[b.key,b]));
      const metrics=new Map([...panel.querySelectorAll('[data-metric]')].map(m=>[m.dataset.metric,Number(m.dataset.value)]));
      panel.classList.toggle('home-topic-enter',panel.dataset.topic!==topics[index].id);
      panel.dataset.topic=topics[index].id;
      panel.replaceChildren(...cards);
      for (const {fill,key,size,value} of readBars(panel)) {
        const prior = old.get(key);
        if (value) value.replaceChildren(countValue(value.homeCount.number,value.homeCount.format,prior?.value?.homeCount.number ?? 0));
        fill.style.setProperty('--bar-start',String(prior?.size || 0));
        fill.style.setProperty('--bar-end',String(size));
      }
      for (const m of panel.querySelectorAll('[data-metric]'))
        m.replaceChildren(countValue(Number(m.dataset.value),money,metrics.get(m.dataset.metric)||0));
    } catch(e) {
      if(revision===version)panel.replaceChildren(h('p',{role:'alert'},'โหลดข้อมูลไม่สำเร็จ · '+dbError(e)),h('button',{type:'button',class:'btn',onclick:()=>{reload();select(index);}},'ลองใหม่'));
    } finally { if(revision===version)panel.setAttribute('aria-busy','false'); }
  }
  topics.forEach((t,i)=>tabs.append(h('button',{role:'tab',type:'button',id:'home-topic-'+t.id,'aria-controls':panel.id,onclick:()=>select(i),
    onkeydown:e=>{
      const next={ArrowRight:(i+1)%topics.length,ArrowLeft:(i+topics.length-1)%topics.length,Home:0,End:topics.length-1}[e.key];
      if(next==null)return;
      e.preventDefault();tabs.children[next].focus();select(next);
    }},t.label)));
  return {section,refresh:()=>select(selected)};
}
