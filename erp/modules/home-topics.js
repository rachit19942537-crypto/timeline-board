import { cardPeek } from '../card-peek.js';
import { cashTrend } from './home-cash-trend.js';
import { countValue, emptyArt, slidePick } from './home-motion.js';
import { barTips, exactRow, columnChart, ringChart } from '../charts.js';
import { h, dbError } from '../core.js';
import { periodRoute } from '../overview-period.js';
import { agingStory, sumRange, satang } from '../exec-data.js';
import { topicMoney as money, salesTopic, waitingStages, costTopic } from '../home-topic-data.js';

const styles = new URL('./home-topics.css', import.meta.url);
if (typeof document !== 'undefined' && document.head && !document.querySelector('link[href="' + styles.href + '"]'))
  document.head.append(h('link', { rel: 'stylesheet', href: styles.href }));

const n = value => value.toLocaleString('th-TH');
const allTime = 'ทุกช่วงเวลา';
const labelMoney = v => money(v == null ? null : v / 100);
const pct = v => v.toLocaleString('th-TH',{maximumFractionDigits:1}) + '%';
const bahtFmt = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 0 });
const exactBahtFmt = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const millionFmt = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const isMillionUnit = v => Math.abs(v) >= 1e6;

// Lock intermediate count frames to the target value's unit so animations never flip between บาท and ล้านบาท.
export function metricFormatter(target) {
  if (!Number.isFinite(target)) return money;
  const inMillions = isMillionUnit(target);
  return v => {
    if (v === target) return money(target);
    const clean = !Number.isFinite(v) || Math.abs(v) < 1e-6 ? 0 : v;
    if (inMillions) {
      const scaled = clean / 1e6;
      return millionFmt.format(Math.abs(scaled) < 0.05 ? 0 : scaled) + ' ล้านบาท';
    }
    const rounded = Math.round(clean);
    return bahtFmt.format(rounded === 0 ? 0 : rounded) + ' บาท';
  };
}

export function metricStart(prior, target) {
  if (prior === undefined || !Number.isFinite(prior) || !Number.isFinite(target)) return 0;
  if (prior === 0) return 0;
  return isMillionUnit(prior) === isMillionUnit(target) ? prior : target;
}

function skelPlot(kind) {
  if (kind === 'months') {
    const heights = [34, 52, 44, 68, 58, 82, 48, 74, 62, 90, 56, 70];
    return h('div', { class: 'ht-skel-months' },
      heights.map(p => h('span', { class: 'ht-skel-mcol' },
        h('i', { class: 'ht-skel', style: { height: p + '%' } }))));
  }
  if (kind === 'ring') {
    return h('div', { class: 'ht-skel-donut' },
      h('span', { class: 'ht-skel ht-skel-ring' }),
      h('div', { class: 'ht-skel-legend' },
        [0, 1, 2, 3].map(() => h('div', { class: 'ht-skel-lrow' },
          h('i', { class: 'ht-skel' }),
          h('span', { class: 'ht-skel' }),
          h('b', { class: 'ht-skel' })))));
  }
  if (kind === 'metrics') {
    return h('div', { class: 'ht-skel-cash' },
      h('div', { class: 'ht-skel-metrics' },
        [0, 1, 2].map(() => h('div', { class: 'ht-skel-mrow' },
          h('span', { class: 'ht-skel ht-skel-mlabel' }),
          h('span', { class: 'ht-skel ht-skel-mval' })))),
      h('div', { class: 'ht-skel-trend' },
        h('span', { class: 'ht-skel ht-skel-tcap' }),
        h('span', { class: 'ht-skel ht-skel-tplot' })));
  }
  const heights = [86, 68, 54, 42, 30];
  return h('div', { class: 'ht-skel-cols' },
    heights.map(p => h('div', { class: 'ht-skel-vcol' },
      h('span', { class: 'ht-skel-vtrack' },
        h('i', { class: 'ht-skel', style: { height: p + '%' } })),
      h('span', { class: 'ht-skel ht-skel-vname' }))));
}

function topicSkeleton(topic) {
  const shapes = topic.shapes?.length ? topic.shapes : ['cols'];
  return shapes.map((kind, i) => h('div', {
    class: 'card ht-skel-card',
    ...(i ? { 'aria-hidden': 'true' } : null),
  },
    i === 0
      ? h('p', { class: 'ht-load-status', role: 'status' }, 'กำลังโหลด…')
      : h('span', { class: 'ht-skel ht-skel-range', 'aria-hidden': 'true' }),
    h('div', { class: 'ht-skel-body', 'aria-hidden': 'true' },
      h('span', { class: 'ht-skel ht-skel-title' }),
      h('span', { class: 'ht-skel ht-skel-say' }),
      skelPlot(kind),
      h('span', { class: 'ht-skel ht-skel-btn' }),
      h('span', { class: 'ht-skel ht-skel-link' }))));
}

// Shared columns for one card. rows: { name, value, tone, detail }; ranked sorts high to low, the others keep their order.
const asRows = rows => rows.map(r => ({label:r.name,value:r.value,tone:r.tone || undefined,colour:r.colour,detail:r.detail}));
const columns = (rows, unit, title, ranked = false) => columnChart(asRows(rows),{unit,ranked,merge:false,label:title});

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

// The period comparison reads the second field as a number and unit.
// Keep the coverage in the count field and share all three fields with the table.
export function quotationMonths({ months, values, counts, priced }) {
  return months.labels.map((label, i) => {
    const missing = counts[i] - priced[i];
    const incomplete = priced[i] > 0 && missing > 0;
    const amount = months.future[i] && !counts[i] ? 'ยังไม่ถึงเดือนนี้'
      : Number.isFinite(values[i]) ? exactBahtFmt.format(values[i] || 0) + ' บาท' : 'ไม่ระบุยอด';
    const count = incomplete
      ? `ทราบยอด ${n(priced[i])} จาก ${n(counts[i])} ใบ (ยังขาด ${n(missing)} ใบ)`
      : n(counts[i]) + ' ใบ';
    const cells = [label, amount, count];
    return { cells, text: cells.join(' · '), incomplete };
  });
}

function sales(data, period, today) {
  if (!data.some(r=>r.status!=='draft')) return [notice('ยังไม่มีใบเสนอราคาที่ออกแล้ว เมื่อออกใบแรก ยอดเสนอราคาจะขึ้นที่นี่','quotation/quotes','ดูใบเสนอราคา')];
  const s = salesTopic(data,period,today), { months,values,counts } = s;
  const monthlyTitle = 'แต่ละเดือนเราเสนอราคาไปเท่าไร?';
  const has = counts.some(Boolean);
  const peak = values.reduce((best,v,i) => s.priced[i] && (best < 0 || v > values[best]) ? i : best, -1);
  const max = Math.max(1,...values.map(Math.abs));
  const monthRows = quotationMonths(s);
  const cols = h('div',{class:'ht-months'},monthRows.map(({cells, text, incomplete},i)=>{
    return exactRow(h('div',{
      class:'ht-month'+(months.hi===i ? ' current' : ''),
      role:'img', title:text,
      ...(incomplete ? {'data-incomplete':'true'} : null),
    },
      h('i',{'aria-hidden':'true',style:{height:(Math.abs(values[i])/max*100)+'%'}}), h('small',null,cells[0])),text);
  }));
  const monthly = block(monthlyTitle, period.kind==='month' ? '12 เดือนถึง '+period.label.replace(/^เดือนนี้ \((.*)\)$/,'$1') : period.label,
    peak >= 0 ? months.labels[peak]+(s.priced.some((v,i)=>v<counts[i]) ? ' มียอดเสนอราคาที่ทราบสูงสุด ' : ' มียอดเสนอราคาสูงสุด ')+money(values[peak])+' จาก '+n(s.priced[peak])+' ใบ' : has ? 'มีใบเสนอราคาในช่วงนี้ แต่ยังไม่ระบุมูลค่า' : 'ยังไม่มีใบเสนอราคาที่ออกในช่วงนี้',
    peak >= 0 ? barTips(h('div',{class:'ht-month-chart'},h('small',null,money(Math.max(...values))),cols,h('small',null,'0 บาท'))) : null,['เดือน','ยอดเสนอราคา','จำนวน'],has ? monthRows.map(row=>row.cells) : [],
    'quotation/quotes/period/'+months.keys[0]+'-01/'+period.to,'ดูใบเสนอราคา');
  const outcomes = Object.entries(s.outcomes).map(([key,value]) => ({
    name:{won:'ได้งาน',waiting:'รอคำตอบ',lost:'ไม่ได้งาน',cancelled:'ยกเลิก'}[key],value,
    colour:{won:'var(--success)',waiting:'var(--warning)',lost:'var(--danger)',cancelled:'var(--dim)'}[key]}));
  const count = outcomes.reduce((sum,r)=>sum+r.value,0), route=periodRoute('quotation/quotes',period);
  const split = block('ใบเสนอราคาช่วงนี้ได้งานกี่ใบ?',period.label+' · ไม่นับฉบับร่าง',
    count ? 'ได้งาน '+n(s.outcomes.won)+' จาก '+n(count)+' ใบ และยังไม่ทราบผล '+n(s.outcomes.waiting)+' ใบ' : 'ยังไม่มีใบเสนอราคาที่ออกในช่วงนี้',
    count ? ringChart(asRows(outcomes),{unit:'ใบ',label:'ผลของใบเสนอราคา'}) : null,['ผลปัจจุบัน','จำนวน'],count ? outcomes.map(r=>[r.name,n(r.value)+' ใบ']) : [],
    periodRoute('quotation/quotes/outcomes',period),'ดูผลของใบเสนอราคา');
  const ranked=s.customers.map(r=>({name:r.name,value:r.cents/100}));
  return [monthly,split,block('เราเสนอราคาให้ลูกค้ารายไหนมากที่สุด?',period.label+' · 5 อันดับตามมูลค่า',
    ranked.length ? ranked[0].name+' มียอดเสนอราคาสูงสุด '+money(ranked[0].value) : 'ยังไม่มีใบเสนอราคาที่ระบุมูลค่าในช่วงนี้',
    ranked.length ? columns(ranked,'บาท','ยอดเสนอราคาแยกลูกค้า',true) : null,['ลูกค้า','มูลค่า'],ranked.map(r=>[r.name,money(r.value)]),route,'ดูใบเสนอราคา')];
}

function cash(invoices,receipts,expenses,p,today) {
  const groups=[['วางบิล',invoices.map(r=>({d:r.doc_date,v:r.total}))],['รับเงินจริง',receipts],['จ่ายจริง',expenses]]
    .map(([name,rows])=>({name,...sumRange(rows,p.from,p.to)}));
  const diff=groups[1].baht-groups[2].baht, any=groups.some(r=>r.count);
  const metrics = groups.map((r,i)=>h('div',{class:i===1?'good':''},
    h('span',null,r.name),h('span',{dataset:{metric:r.name,value:r.baht}},money(r.baht))));
  return block('วางบิล รับเงิน และจ่ายจริงเท่าไร?',p.label,any ? (diff===0?'รับเงินเท่ากับที่จ่ายไป ต่างกัน 0 บาท':
    (diff>0?'รับเงินมากกว่าที่จ่าย ':'จ่ายมากกว่าเงินที่รับ ')+money(Math.abs(diff))) : 'ยังไม่มีการวางบิล รับเงิน หรือจ่ายเงินในช่วงนี้',
    any ? h('div',null,h('div',{class:'ht-metrics'},metrics),cashTrend(receipts,expenses,p,today)) : null,
    ['ประเภท','ยอดเงิน','จำนวน'],any ? groups.map(r=>[r.name,money(r.baht),n(r.count)+' รายการ']) : [],
    periodRoute('finance/income-register',p),'ดูรายการรับเงิน');
}

function aging(invoices,today) {
  const story=agingStory(invoices.filter(r=>r.status!=='paid').map(r=>({due:r.due_date,out:(satang(r.total)-satang(r.paid_amount))/100})),today);
  const rows=story.labels.map((name,i)=>({name,value:story.values[i],count:story.counts[i],tone:i>0&&i<5?'late':''})).filter(r=>r.count);
  return block('ลูกค้าค้างชำระนานแค่ไหน?',allTime+' · ยอดค้างวันนี้',story.n ?
    'เลยกำหนดแล้ว '+n(story.lateN)+' ใบ รวม '+money(story.lateSum)+' จากยอดค้าง '+money(story.total) : 'ตอนนี้ไม่มีใบแจ้งหนี้ค้างชำระ',
    rows.length ? columns(rows.map(r=>({...r,detail:n(r.count)+' ใบ'})),'บาท','ยอดค้างชำระตามอายุหนี้') : null,['อายุหนี้','ยอดค้าง','จำนวน'],rows.map(r=>[r.name,money(r.value),n(r.count)+' ใบ']),
    'finance/invoices','ดูรายการใบแจ้งหนี้');
}

function purchase(data,today) {
  const stages=waitingStages(data,today).filter(r=>r.total);
  const total=stages.reduce((a,r)=>a+r.total,0), late=stages.reduce((a,r)=>a+r.late,0);
  return [block('ใบสั่งซื้อที่รอของอยู่ขั้นตอนไหน?',allTime+' · สถานะวันนี้',total ?
    'รอรับของ '+n(total)+' ใบ ในจำนวนนี้เลยกำหนดแล้ว '+n(late)+' ใบ' : 'ตอนนี้ไม่มีใบสั่งซื้อที่รอรับของ',
    total ? columns(stages.map(r=>({name:r.label,value:r.total,tone:r.late?'warn':'',
      detail:'ในประเทศ '+n(r.domestic)+' ใบ · ต่างประเทศ '+n(r.import)+' ใบ'+(r.unknown?' · ไม่ระบุประเภท '+n(r.unknown)+' ใบ':'')+' · เลยกำหนด '+n(r.late)+' ใบ'})),'ใบ','ใบสั่งซื้อที่รอของแยกขั้นตอน') : null,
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
    rows.some(r=>r.value!=null) ? columns(rows,'บาท','ยอดขาย ต้นทุน และกำไรสุทธิรายปีงบ') : null,['ปีงบ','ยอดขาย','ต้นทุน','กำไรสุทธิ'],years.map(r=>[r.year,...keys.map(([k])=>labelMoney(r[k]))]),
    'cost/history','ดูรายงานต้นทุนนำเข้า'),
    block('งานไหนเหลือกำไรมากหรือน้อยเมื่อเทียบกับยอดขาย?',allTime+' · สูงสุดและต่ำสุดอย่างละ 3 งาน',
    margins.length ? 'อัตรากำไรสุทธิอยู่ระหว่าง '+pct(margins.at(-1).margin)+' ถึง '+pct(margins[0].margin) : 'ยังไม่มีงานที่มียอดขายและกำไรพอให้เปรียบเทียบ',
    margins.length ? columns(margins.map(r=>({name:r.name,value:r.margin,tone:r.margin<0?'late':'good'})),'%','อัตรากำไรสุทธิต่อยอดขายแยกงาน') : null,
    ['งาน','กำไรสุทธิต่อยอดขาย'],margins.map(r=>[r.name,pct(r.margin)]),'cost/history','ดูรายการงานนำเข้า')];
}

export function homeTopics({show,visible,source,reload,period,today}) {
  const cashAllowed=show.invoices && show.receipts && show.expenses, agingAllowed=show.invoices && visible('finance/receipts');
  const topics=[
    {id:'sales',label:'ขาย',shapes:['months','ring','cols'],allowed:show.quotation,load:async()=>sales(await source().quotes(),period(),today)},
    {id:'money',label:'เงิน',shapes:[cashAllowed&&'metrics',agingAllowed&&'cols'].filter(Boolean),allowed:cashAllowed||agingAllowed,load:async()=>{
      const s=source(), inv=await s.invoices();
      const [receipts,expenses] = cashAllowed ? await Promise.all([s.receipts(),s.expenses()]) : [[],[]];
      if (!inv.length && !receipts.length && !expenses.length)
        return [notice('ยังไม่มีข้อมูลใบแจ้งหนี้ในระบบ เมื่อเริ่มออกใบแจ้งหนี้ ตัวเลขจะขึ้นที่นี่','finance/invoices','ดูรายการใบแจ้งหนี้')];
      return [cashAllowed && cash(inv,receipts,expenses,period(),today),agingAllowed && aging(inv,today)].filter(Boolean);
    }},
    {id:'purchase',label:'สั่งซื้อ',shapes:['cols'],allowed:show.purchase,load:async()=>purchase(await source().orders(),today)},
    {id:'profit',label:'กำไรงานนำเข้า',shapes:['cols','cols'],allowed:show.cost,load:async()=>profit(await source().jobs())},
  ].filter(t=>t.allowed);
  if (!topics.length) return null;
  const panel=h('div',{id:'home-topic-panel',class:'ht-panel',role:'tabpanel',tabindex:0});
  const tabs=h('div',{class:'ht-tabs',role:'tablist','aria-label':'หัวข้อตัวเลขของบริษัท'});
  const section=h('section',{class:'ht-section','aria-labelledby':'home-topic-title'},h('h3',{id:'home-topic-title'},'ตัวเลขของบริษัท'),tabs,panel);
  let selected=0, version=0;
  const metricKey = (topicId, el) => topicId + '|' + (el.closest('.ht-block')?.querySelector('h4')?.textContent || '') + '|' + el.dataset.metric;
  const readMetric = el => {
    const target = Number(el.dataset.value);
    const node = el.querySelector('.home-count');
    const shown = node?.firstElementChild?.textContent?.trim();
    if (!shown || shown === node.dataset.final) return target;
    const parsed = Number(shown.replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(parsed)) return target;
    return shown.endsWith('ล้านบาท') ? parsed * 1e6 : parsed;
  };
  async function select(index) {
    panel.style.setProperty('--home-entry-x', index < selected ? '-14px' : '14px');
    slidePick(tabs.children[selected],tabs.children[index]);
    selected=index;
    const revision=++version;
    const topic = topics[index];
    [...tabs.children].forEach((b,i)=>{b.setAttribute('aria-selected',String(i===index));b.tabIndex=i===index?0:-1;});
    panel.setAttribute('aria-labelledby',tabs.children[index].id);
    panel.setAttribute('aria-busy','true');
    if (!panel.firstChild || panel.dataset.topic!==topic.id) {
      delete panel.dataset.topic;
      panel.classList.remove('home-topic-enter');
      panel.replaceChildren(...topicSkeleton(topic));
    }
    try {
      const cards=await topic.load();
      if(revision!==version)return;
      const sameTopic = panel.dataset.topic === topic.id;
      const readBars = root => [...root.querySelectorAll('.ht-month')].map(row=>{
        const fill=row.querySelector('i');
        const key=row.closest('.ht-block').querySelector('h4').textContent+'|'+row.querySelector('small').textContent;
        return {fill,key,size:parseFloat(fill.style.height)/100};
      });
      const old = sameTopic ? new Map(readBars(panel).map(b=>[b.key,b])) : new Map();
      const metrics = sameTopic
        ? new Map([...panel.querySelectorAll('[data-metric]')].map(m=>[metricKey(topic.id,m),readMetric(m)]))
        : new Map();
      panel.classList.toggle('home-topic-enter',!sameTopic);
      panel.dataset.topic=topic.id;
      panel.replaceChildren(...cards);
      for (const {fill,key,size} of readBars(panel)) {
        const prior = old.get(key);
        fill.style.setProperty('--bar-start',String(prior?.size || 0));
        fill.style.setProperty('--bar-end',String(size));
      }
      for (const m of panel.querySelectorAll('[data-metric]')) {
        const next = Number(m.dataset.value);
        if (!Number.isFinite(next)) continue;
        const key = metricKey(topic.id, m);
        const from = metrics.has(key) ? metricStart(metrics.get(key), next) : 0;
        m.replaceChildren(countValue(next, metricFormatter(next), from));
      }
    } catch(e) {
      if(revision===version){
        delete panel.dataset.topic;
        panel.classList.remove('home-topic-enter');
        panel.replaceChildren(h('div',{class:'card ht-error'},
          h('p',{role:'alert'},'โหลดข้อมูลไม่สำเร็จ · '+dbError(e)),
          h('button',{type:'button',class:'btn',onclick:()=>{reload();select(index);}},'ลองใหม่')));
      }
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
