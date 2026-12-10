import { cardPeek } from '../card-peek.js';
import { reliefRing } from '../chart-depth.js';
import { prepareChartPrint, counted, chartColumns, svg } from './purchase-history-charts.js';
import { coloursFor } from '../chart-palette.js';
import { h, sb, can, user, fmt, icon, openForm, openModal, toast, dbError } from '../core.js';
import { heading, loadFailed } from './module-layout.js';
import { companyChip } from '../company-colour.js';
import { routeAllowed } from '../nav.js';
import { historyTable, historyDocHref, docNeighbours, historyListFields, filterHistory, historyHref, overviewHref, missingLabels,
  historyKinds, historyKind, kindArg, netState, historySorts, orderHistory, withoutHistoryFilter, registerSummary, rankSuppliers, shortBaht, annualChange, hasNegative, signedAmountsNote, donutParts, matchSegments } from '../purchase-history-data.js';

document.head.append(h('link',{rel:'stylesheet',href:new URL('./purchase-history.css',import.meta.url).href}));
const historyBase=q=>q.get('kind')==='import'?'#/quotation-purchase/import-history':historyHref();
const pageSize=25;
const badge=()=>h('span',{class:'ph-badge'},'นำเข้าจากรายงานเก่า');
const value=v=>v==null || v==='' ? '—' : v;
const amount=v=>v==null ? '—' : fmt.money(v);
const sourceDate=r=>r.doc_date ? fmt.date(r.doc_date) : r.source_date ? r.source_date+' (ตรวจสอบวันที่)' : '—';
const link=(label,href)=>h('a',{class:'btn',href},label);
const tags={year:'ปีรายงาน พ.ศ.',buyer:'บริษัทผู้ซื้อ',currency:'สกุลเงิน',vendor:'ผู้ขาย',po:'เลข PO',item_names:'ชื่อสินค้า',job:'JOB',note:'หมายเหตุ',missing:'ข้อมูลที่ขาด'};
// the kinds of the history: the register opens on the domestic orders, the choice stands in the address (kind=import|all)
const kindWord=kind=>historyKinds[kind] || 'ในประเทศและต่างประเทศ';
const rateText=v=>fmt.num(v,4);
// exact names a bar of the overview page asks for: shown as a chip, kept while the other filters change
const exactTags={vendor_is:'ผู้ขาย',item_is:'สินค้า'};
const overviewLink=q=>routeAllowed(user(),'quotation-purchase/history-overview') ? link('ภาพรวมประวัติการจัดซื้อ',overviewHref(Number(q.get('year'))||null,q.get('buyer')||'',historyKind(q.get('kind')))) : null;
const backQuery=q=>q.toString() ? '/find/'+encodeURIComponent(q.toString()) : '';

function lineTable(r) {
  if(!r.lines.length)return h('p',null,'ไม่มีรายการสินค้า');
  const code=r.currency;
  const cols=['สินค้า / บริการ','จำนวน','หน่วย','ราคาต่อหน่วย'+(code?' ('+code+')':''),'จำนวนเงิน'+(code?' ('+code+')':'')];
  return h('table',{class:'ph-lines'},h('thead',null,h('tr',null,cols.map(x=>h('th',{scope:'col'},x)))),
    h('tbody',null,r.lines.map(([name,qty,unit,price,total])=>h('tr',null,[value(name),qty==null?'—':String(qty),value(unit),amount(price),amount(total)].map((v,i)=>h('td',{'data-label':cols[i]},v))))));
}

function skeleton(label) {
  return h('div',{class:'ph-skeleton',role:'status','aria-label':label},h('span',{class:'sr-only'},label),
    [1,2,3].map(()=>h('i',{'aria-hidden':'true'})));
}

const percent=v=>v>0 && v<0.1?'น้อยกว่า 0.1%':fmt.num(v,1)+'%';
function chartHeading(symbol,title,subtitle) {
  return h('summary',null,h('span',{class:'ph-chart-icon'},icon(symbol)),
    h('span',{class:'ph-chart-heading'},h('strong',null,title),h('small',null,subtitle)),
    h('span',{class:'ph-chart-chevron','aria-hidden':'true'},'⌄'));
}

function yearChart(years,q,open) {
  const known=years.filter(y=>y.net!==null);
  const peak=known.reduce((best,y)=>!best || y.net>best.net ? y : best,null);
  const heading=chartHeading('chart','ยอดซื้อรายปี',peak?'ปี '+peak.year+' มียอดซื้อสูงสุด '+shortBaht(peak.net)+' บาท':'ยังไม่มียอดซื้อเป็นบาท');
  const chart=h('details',{class:'ph-trend ph-annual',open},heading);
  cardPeek(heading,()=>({title:'ยอดซื้อรายปี',value:heading.querySelector('small').textContent,
    original:true,actionLabel:chart.open?'ย่อกราฟ':'เปิดกราฟ',rows:years.map(y=>['ปี '+y.year,amount(y.net)+' บาท'])}));
  if(!years.length)return chart;
  const rows=years.map(y=>{
    const next=new URLSearchParams(q);next.set('year',y.year);next.delete('page');
    const change=annualChange(y,years);
    return {label:y.year, net:y.net, peak:y===peak, href:historyBase(q)+backQuery(next),
      description:'ปี '+y.year+' · '+amount(y.net)+' บาท · '+fmt.num(y.count)+' ใบ · '+
        (change===null?'ไม่มีฐานเทียบปีก่อน':(change>0?'+':'')+percent(change)+' จากปีก่อน')};
  });
  chart.append(h('div',{class:'ph-annual-axis'},h('span',null,'บาท'),h('span',null,'ปีรายงาน พ.ศ.')),
    ...chartColumns(rows,rows.find(r=>r.peak)||rows.at(-1)));
  return chart;
}

function supplierChart(summary,q,previous) {
  const group=h('div',{class:'ph-supplier-mode',role:'group','aria-label':'จัดอันดับผู้ขายตาม'});
  const list=h('ol',{class:'ph-ranking','aria-label':'อันดับผู้ขาย'});
  const wheel=h('div',{class:'ph-wheel'});
  const centerName=h('span',null),centerValue=h('strong',null);
  const heading=chartHeading('users','ยอดซื้อแยกตามผู้ขาย','');
  const note=h('p',{class:'ph-supplier-note'});
  const chart=h('details',{class:'ph-trend ph-suppliers',open:previous?.open ?? matchMedia('(min-width:681px)').matches},
    heading,group,h('div',{class:'ph-supplier-body'},wheel,list),note);
  cardPeek(heading,()=>({title:'ยอดซื้อแยกตามผู้ขาย',value:heading.querySelector('small').textContent,
    original:true,actionLabel:chart.open?'ย่อกราฟ':'เปิดกราฟ',rows:rankSuppliers(summary.suppliers,chart.dataset.mode).top.map(r=>[r.vendor,chart.dataset.mode==='count'?fmt.num(r.count)+' ใบ':amount(r.net)+' บาท'])}));
  function draw(mode) {
    chart.dataset.mode=mode;
    for(const button of group.children)button.setAttribute('aria-pressed',String(button.value===mode));
    const byCount=mode==='count';
    const {top,other,unnamed}=rankSuppliers(summary.suppliers,mode);
    const metric=g=>byCount?g.count:g.net;
    const rows=top.map(g=>({...g,label:g.vendor}));
    if(other)rows.push({...other,label:'อื่น ๆ ('+fmt.num(other.suppliers)+' ราย)'});
    if(unnamed)rows.push({...unnamed,label:'ไม่ระบุชื่อผู้ขาย'});
    const max=Math.max(0,...top.map(g=>Math.abs(metric(g)??0)));
    const total=byCount?summary.count:summary.net;
    const signed=!byCount && hasNegative(summary.suppliers.map(metric));
    const parts=signed?[]:donutParts(rows.map(metric));
    wheel.hidden=signed;
    const coverage=top.reduce((n,g)=>n+(metric(g)??0),0);
    heading.querySelector('small').textContent=signed?signedAmountsNote:top.length && total ? 'ผู้ขาย '+top.length+' อันดับแรกคิดเป็น '+percent(coverage/total*100)+' ของ'+(byCount?'จำนวนใบ':'ยอดซื้อรวม'):'ยังไม่มีสัดส่วนให้เปรียบเทียบ';
    const graph=svg('svg',{viewBox:'0 0 120 120',role:'group','aria-label':'สัดส่วนผู้ขาย'});
    graph.append(svg('circle',{cx:60,cy:60,r:48,fill:'none',stroke:'var(--bg-2)','stroke-width':14}));
    wheel.replaceChildren(graph,h('div',{class:'ph-wheel-center'},centerName,centerValue));
    list.replaceChildren();
    const slices=[],entries=[];
    const rowInks=coloursFor(rows.map((g)=>g.vendor||g.label));
    function activate(i) {
      const row=rows[i];
      const label=row?row.label:(byCount?'จำนวนใบทั้งหมด':'ยอดซื้อรวม');
      const value=row?metric(row):total;
      centerName.textContent=label;centerName.title=label;
      centerValue.textContent=byCount?fmt.num(value)+' ใบ':shortBaht(value)+' บาท';
      entries.forEach((node,k)=>node.classList.toggle('active',k===i));
      slices.forEach((node,k)=>node?.classList.toggle('active',k===i));
      graph.classList.toggle('highlight',Boolean(slices[i]));
    }
    rows.forEach((g,i)=>{
      const colour=rowInks[i];
      const href=g.vendor?historyHref({...Object.fromEntries(q),vendor:'',vendor_is:g.vendor,page:''}):null;
      const share=!signed && total && metric(g)!==null?percent(metric(g)/total*100):'—';
      const description=g.label+' · '+amount(g.net)+' บาท · '+fmt.num(g.count)+' ใบ'+(signed?'':' · '+share+(byCount?' ของจำนวนใบ':' ของยอดซื้อรวม'));
      const attrs={class:'ph-rank-row'+(g.vendor?'':' remainder'),title:description,
        onpointerenter:()=>activate(i),onfocus:()=>activate(i)};
      if(href)Object.assign(attrs,{href,'aria-label':'กรองผู้ขาย '+description});
      const row=h(href?'a':'div',attrs,
        h('span',{class:'ph-rank-no','aria-hidden':'true'},g.vendor?i+1:'·'),
        h('span',{class:'ph-rank-name',title:g.label},g.label),
        h('strong',{class:'ph-rank-amount'},(signed?amount(g.net):shortBaht(g.net))+' บาท'),
        g.vendor && !signed?h('span',{class:'ph-rank-track'},h('i',{style:{width:(max?Math.abs(metric(g)??0)/max*100:0)+'%',animationDelay:Math.min(i*18,180)+'ms'}})):null,
        h('small',null,fmt.num(g.count)+' ใบ'+(signed?'':' · '+share)));
      row.style.setProperty('--series',colour);
      entries.push(row);list.append(h('li',null,row));
      const part=parts[i];
      if(!part?.size)return;
      const slice=svg('circle',{class:'ph-slice',cx:60,cy:60,r:48,pathLength:100,fill:'none',stroke:colour,
        'stroke-width':14,'stroke-dasharray':part.size+' '+(100-part.size),transform:'rotate('+(-90+part.start*3.6)+' 60 60)'});
      slice.style.setProperty('--arc',part.size);slice.style.animationDelay=Math.min(i*18,180)+'ms';
      slice.addEventListener('pointerenter',()=>activate(i));
      if(href){const target=svg('a',{href,tabindex:0,'aria-label':'กรองผู้ขาย '+description});target.onfocus=()=>activate(i);target.onblur=()=>activate(-1);target.append(slice);graph.append(target);}else {slice.setAttribute('role','img');slice.setAttribute('aria-label',description);graph.append(slice);}
      slices[i]=slice;
    });
    reliefRing(graph);
    const restore=()=>activate(entries.indexOf(document.activeElement));
    wheel.onpointerleave=list.onpointerleave=restore;
    list.onfocusout=e=>{if(!list.contains(e.relatedTarget))activate(-1);};
    activate(-1);
    note.textContent=(signed?signedAmountsNote:(byCount?'สัดส่วนตามจำนวนใบ':'สัดส่วนตามยอดบาท')+' · เปอร์เซ็นต์ปัดเศษ')+' · ไม่ระบุชื่อผู้ขาย '+fmt.num(unnamed?.count||0)+' ใบ · ไม่มียอดบาท '+fmt.num(summary.missing)+' ใบ (นับเฉพาะจำนวนใบ)';
  }
  for(const [mode,label] of [['net','ยอดบาท'],['count','จำนวนใบ']])
    group.append(h('button',{type:'button',value:mode,onclick:()=>draw(mode)},label));
  draw(previous?.dataset.mode || 'net');
  return chart;
}


function summaryPanel(summary,q,chartOpen,previousSuppliers) {
  const {count,net,missing,vendors,latest,years}=summary;
  const metric=(label,val,hint)=>cardPeek(h('div',{class:'ph-metric'},h('span',null,label),val,h('small',null,hint)),()=>({
    title:label,value:val.getAttribute('aria-label') || val.textContent,detail:hint,
    facts:[['ใบสั่งซื้อ',fmt.num(count)+' ใบ'],['ผู้ขาย',fmt.num(vendors)+' ราย'],['ไม่มียอดบาท',fmt.num(missing)+' ใบ']],
    rows:years.map(y=>['ปี '+y.year,amount(y.net)+' บาท · '+fmt.num(y.count)+' ใบ']),
    href:val.getAttribute('href') || undefined
  }));
  return h('section',{class:'ph-result-summary','aria-label':'สรุปผลการค้นหา'},
    h('div',{class:'ph-metrics'},
      metric('ยอดซื้อรวม (บาท)',counted(net,amount),missing?'ไม่รวม '+fmt.num(missing)+' ใบที่ไม่มียอดบาท':count?'รวมยอดจากทุกใบที่พบ':'ไม่มีใบที่ตรงกับตัวกรอง'),
      metric('ใบสั่งซื้อ',counted(count,fmt.num),'ใบที่ตรงกับตัวกรอง'),
      metric('ผู้ขาย',counted(vendors,fmt.num),'รายที่ระบุชื่อ'),
      metric('ใบล่าสุด',latest?h('a',{href:historyDocHref(q,latest.id),'data-doc':latest.id},latest.po||'เปิดใบที่ไม่ระบุเลข PO'):h('strong',null,'—'),
        latest?fmt.date(latest.doc_date):'ไม่มีวันที่เอกสาร')),
    count?h('div',{class:'ph-chart-pair'},yearChart(years,q,chartOpen),supplierChart(summary,q,previousSuppliers)):null);
}

function highlight(text,term) {
  return matchSegments(text,term).map((part,i)=>i%2?h('mark',null,part):part);
}

function detail(root,r,onSaved) {
  const row=(label,v)=>h('div',null,h('dt',null,label),h('dd',null,value(v)));
  const money=netState(r), code=money.currency;
  const fields=h('dl',{class:'ph-facts'},row('ประเภท',kindWord(r.kind)),row('บริษัทผู้ซื้อ',r.buyer),row('ผู้ขายตามรายงาน',r.vendor),
    row('ปีรายงาน พ.ศ.',r.report_year),row('วันที่ตามรายงาน',sourceDate(r)),r.kind==='import' && r.doc_date && r.source_date && r.source_date!==r.doc_date ? row('วันที่ต้นฉบับ',r.source_date) : null,row('JOB',r.job),
    row('ผู้ขายจากชื่อไฟล์',r.vendor_from_file),row('เอกสารผู้ขาย',r.vendor_document),row('หมายเหตุใน ERP',r.note));
  const edit=can('write') && h('button',{class:'btn',type:'button',onClick:async()=>{
    let updated;
    const saved=await openForm({title:'แก้ไขข้อมูลกำกับใบประวัติ',values:{job:r.job,note:r.note},
      fields:[{key:'job',label:'JOB',type:'text',nullable:true},{key:'note',label:'หมายเหตุใน ERP',type:'textarea'}],
      onSubmit:async({job,note})=>{
        let cmd=sb.from(historyTable).update({job,note:note||''}).eq('id',r.id).eq('imported_at',r.imported_at);
        cmd=r.edited_at ? cmd.eq('edited_at',r.edited_at) : cmd.is('edited_at',null);
        const {data,error}=await cmd.select('id,job,note,edited_at').maybeSingle();
        if(error) throw Error(dbError(error));
        if(!data) throw Error('ข้อมูลหรือสิทธิ์เปลี่ยนไป กรุณาโหลดใบประวัติใหม่');
        updated=data;
      }});
    if(saved && updated && root.isConnected) {toast('บันทึกข้อมูลกำกับแล้ว');onSaved(updated);}
  }},'แก้ JOB / หมายเหตุ');
  // a foreign order: its own currency first, then the rate and the baht amount; without a rate there is no baht amount
  const sums=code ? [h('dl',{class:'ph-facts'},row('สกุลเงิน',code),row('ยอดสุทธิ ('+code+')',money.foreign===null?null:fmt.money(money.foreign)),
      row('อัตราแลกเปลี่ยน (บาทต่อ 1 '+code+')',money.rate===null?'ไม่มีในรายงานเก่า':rateText(money.rate)),
      row('ยอดสุทธิ (บาท)',money.net===null?'รวมเป็นบาทไม่ได้':fmt.money(money.net))),
    money.state==='no-rate' ? h('p',{class:'ph-warn',role:'note'},icon('alert'),h('span',null,'ใบนี้ไม่มีอัตราแลกเปลี่ยนในรายงานเก่า จึงไม่มียอดเป็นบาท ระบบนับใบนี้ในจำนวนใบ แต่ไม่รวมในยอดเงินบาทของภาพรวม')) : null,
    h('dl',{class:'ph-facts'},[['ยอดก่อนภาษี (บาท)',r.subtotal],['ภาษีมูลค่าเพิ่ม (บาท)',r.vat],['หัก ณ ที่จ่าย (บาท)',r.withheld],['ส่วนลด (บาท)',r.discount]].filter(([,v])=>v!=null).map(([k,v])=>row(k,amount(v))))]
    : [h('dl',{class:'ph-facts'},[['ยอดก่อนภาษี',r.subtotal],['ภาษีมูลค่าเพิ่ม',r.vat],['หัก ณ ที่จ่าย',r.withheld],['ส่วนลด',r.discount],['ยอดสุทธิ',r.net]].map(([k,v])=>row(k,amount(v))))];
  root.replaceChildren(
    h('section',{class:'card ph-card'},badge(),fields,edit),
    h('section',{class:'card ph-card'},h('h2',null,'รายการสินค้า · '+r.lines.length+' รายการ'),lineTable(r)),
    h('section',{class:'card ph-card'},h('h2',null,code?'ยอดที่บันทึกในรายงาน':'ยอดสรุป (บาท)'),sums.filter(Boolean)));
}
function list(root,rows,summary,facets,q,page,search) {
  const total=summary.count;
  const base=historyBase(q);
  const kind=historyKind(q.get('kind')), domestic=kind==='domestic';
  const perKind=facets.kinds || {}, everyKind=Object.values(perKind).reduce((n,v)=>n+v,0);
  const reset=base+(domestic?'':backQuery(new URLSearchParams({kind})));          // the same kind, no other filter
  const inputs={};
  for(const [key,label] of Object.entries(tags)) {
    if(key==='currency' && domestic) continue;
    const opts=key==='year'?facets.years:key==='buyer'?facets.buyers:key==='currency'?[...(facets.currencies||[]),'THB']
      :key==='missing'?Object.keys(missingLabels).filter(x=>x!=='rate' || !domestic):null;
    const text=x=>key==='missing'?missingLabels[x]:key==='currency'&&x==='THB'?'บาท (THB) / ไม่ระบุสกุล':String(x);
    const field=opts?h('select',{name:key},h('option',{value:''},key==='missing'?'ไม่กรอง':'ทั้งหมด'),opts.map(x=>h('option',{value:x},text(x)))):
      h('input',{type:'search',name:key,maxlength:120});
    field.value=q.get(key)||'';
    inputs[key]=h('label',null,h('span',null,label),field);
  }
  const sort=Object.hasOwn(historySorts,q.get('sort')) ? q.get('sort') : 'report';
  const basics=['po','vendor','year','buyer'];
  const advanced=Object.keys(inputs).filter(key=>!basics.includes(key));
  const filters=root.querySelector('form.ph-search') || h('form',{class:'card ph-search',
    oninput:e=>{if(!e.isComposing && e.target.matches('input'))search(e.currentTarget,250);},
    oncompositionstart:()=>search(null),
    oncompositionend:e=>search(e.currentTarget,250),
    onchange:e=>{if(e.target.matches('select'))search(e.currentTarget,0);},
    onsubmit:e=>{e.preventDefault();search(e.currentTarget,0);}
  },h('div',{class:'ph-search-title'},icon('search','sm'),h('h2',null,'ค้นหาใบสั่งซื้อ')),
    h('div',{class:'ph-filters'},basics.map(k=>inputs[k])),
    h('details',{open:advanced.some(k=>q.has(k))},h('summary',null,'ตัวกรองเพิ่มเติม'),
      h('div',{class:'ph-filters'},advanced.map(k=>inputs[k]))),
    h('div',{class:'ph-actions'},h('button',{class:'btn primary'},'ค้นหา'),link('ล้างตัวกรอง',reset)));
  const chips=Object.entries({...tags,...exactTags}).filter(([key])=>q.get(key)).map(([key,label])=>{
    const text=q.get(key);
    const display=key==='missing'?missingLabels[text]||text:key==='currency'&&text==='THB'?'บาท / ไม่ระบุสกุล':text;
    return h('a',{class:'ph-filter-chip',href:base+backQuery(withoutHistoryFilter(q,key)),
      'aria-label':'เลิกกรอง'+label+' '+display},label+' · '+display,h('b',{'aria-hidden':'true'},'×'));
  });
  const filtered=chips.length>0;
  // three different empties: nothing was ever imported, this kind was never imported, or the filters match nothing
  const other=kind==='import'?'domestic':'import';
  const none=!everyKind ? h('div',{class:'ph-empty'},h('b',null,'ยังไม่มีประวัติจากรายงานเก่า'),
      h('span',null,'ทะเบียนนี้แสดงใบสั่งซื้อย้อนหลังที่ผู้ดูแลระบบนำเข้าจากรายงานเก่า ตอนนี้ยังไม่มีการนำเข้า · ใบสั่งซื้อปัจจุบันอยู่ที่เมนู “ใบสั่งซื้อในประเทศ / ต่างประเทศ”'))
    : !facets.years.length ? h('div',{class:'ph-empty','data-empty':'kind'},h('b',null,'ยังไม่มีประวัติใบสั่งซื้อ'+kindWord(kind)+'จากรายงานเก่า'),
      h('span',null,'เมื่อผู้ดูแลระบบนำเข้ารายงานใบสั่งซื้อ'+kindWord(kind)+'ย้อนหลังแล้ว รายการจะแสดงที่นี่'+(perKind[other]?' · ตอนนี้มีประวัติ'+historyKinds[other]+' '+fmt.num(perKind[other])+' ใบ':'')),
      perKind[other]?link('ดูประวัติ'+historyKinds[other],historyHref({kind:other})):null)
    : h('div',{class:'ph-empty'},icon('search'),h('b',null,'ไม่พบประวัติที่ตรงกับตัวกรอง'),
      h('span',null,filtered?'ลองลดตัวกรอง หรือค้นด้วยคำที่สั้นลง':'ไม่มีรายการในหน้านี้'),filtered?link('ล้างตัวกรอง',reset):link('กลับหน้าแรกของทะเบียน',reset));
  const pageLink=(name,n)=>{const next=new URLSearchParams(q);next.set('page',n);return link(name,base+backQuery(next));};
  const sortInput=h('select',{'aria-label':'เรียงรายการ',onchange:e=>{
    const next=withoutHistoryFilter(q,'sort');
    if(e.target.value!=='report')next.set('sort',e.target.value);
    location.hash=base+backQuery(next);
  }},Object.entries(historySorts).map(([key,label])=>h('option',{value:key,selected:key===sort},label)));
  const header=h('div',{class:'ph-list-head'},h('h2',{'aria-live':'polite'},'ผลการค้นหา ',h('span',{class:'ph-count'},fmt.num(total)+' ใบ')),
    h('label',{class:'ph-sort'},'เรียงตาม',sortInput));
  const columns=['เลข PO / วันที่','บริษัทผู้ซื้อ','ผู้ขาย / JOB','ยอดสุทธิ (บาท)'];
  // the net of a foreign order: baht first (or the plain statement that there is none), its own currency and rate below
  const net=r=>{
    const m=netState(r);
    const unit=m.currency && h('span',{class:'ph-currency'},m.currency);
    if(m.state==='baht')return amount(m.net);
    if(m.state==='none')return ['—',unit && h('small',null,unit,' · ไม่มียอด')];
    const original=h('small',null,unit,' ',m.foreign===null?'—':fmt.money(m.foreign),
      m.rate===null?' · ไม่มีอัตราแลกเปลี่ยน':' · อัตรา '+rateText(m.rate));
    return [m.net===null?h('span',{class:'ph-norate'},'รวมเป็นบาทไม่ได้'):amount(m.net),original];
  };
  const table=h('table',{class:'ph-list'},h('thead',null,h('tr',null,columns.map(c=>h('th',{scope:'col'},c)))),
    h('tbody',null,rows.map(r=>h('tr',{onclick:e=>{
      if(!e.target.closest('a,button') && !window.getSelection()?.toString()){
        e.currentTarget.querySelector('.ph-preview').focus({preventScroll:true});
        e.currentTarget.querySelector('a[data-doc]').click();
      }
    }},
      h('td',null,h('a',{href:historyDocHref(q,r.id),'data-doc':r.id},r.po?highlight(r.po,q.get('po')):'เปิดใบที่ไม่ระบุเลข PO'),h('small',null,sourceDate(r)+' · ปี '+r.report_year+(kind==='all'?' · '+kindWord(r.kind):''))),
      h('td',{'data-label':'ผู้ซื้อ'},companyChip({code:r.buyer})),h('td',{'data-label':'ผู้ขาย'},r.vendor?h('a',{class:'ph-vendor',href:historyHref({...Object.fromEntries(q),kind,vendor:'',vendor_is:r.vendor,page:''})},highlight(r.vendor,q.get('vendor')||q.get('vendor_is'))):'—',h('small',{'data-job':r.id,hidden:!r.job},r.job)),
      h('td',{'data-label':'ยอดสุทธิ (บาท)'},net(r),h('button',{type:'button',class:'ph-preview','data-doc':r.id,'aria-label':'ดูรายการสินค้า '+(r.po||r.vendor||'')},'ดูรายการ'))))));
  const current=kind==='import'?['ใบสั่งซื้อต่างประเทศ','quotation-purchase/import']:['ใบสั่งซื้อในประเทศ','quotation-purchase/domestic'];
  // replaceChildren would print a missing part as the word "null": keep only real nodes
  const title=heading('ประวัติการสั่งซื้อ','ใบสั่งซื้อ'+kindWord(kind)+'จากรายงานเก่า · จัดตามปี พ.ศ. ที่ระบุในรายงาน',overviewLink(q),
      routeAllowed(user(),current[1]) ? link(current[0],'#/'+current[1]) : null,
      routeAllowed(user(),current[1]) ? link('📎 ใบเสนอราคาของใบสั่งซื้อ ERP','#/'+current[1]+'/attached/year/all') : null);
  const panel=summaryPanel(summary,q,root.querySelector('.ph-trend')?.open ?? matchMedia('(min-width:681px)').matches,root.querySelector('.ph-suppliers'));
  const results=h('section',{class:'card ph-card'},facets.years.length?header:null,chips.length?h('div',{class:'ph-applied'},chips):null,rows.length?h('div',{class:'ph-table-wrap'},table):none,
      rows.length ? h('nav',{class:'ph-pages','aria-label':'หน้าประวัติ'},page>1 && pageLink('ก่อนหน้า',page-1),
        h('span',null,'หน้า '+page+' จาก '+Math.max(1,Math.ceil(total/pageSize))),page*pageSize<total&&pageLink('ถัดไป',page+1)) : null);
  if(filters.isConnected){
    root.firstElementChild.replaceWith(title);root.querySelector('.ph-result-summary').replaceWith(panel);
    root.lastElementChild.replaceWith(results);
  }else root.replaceChildren(...[title,panel,facets.years.length?filters:null,results].filter(Boolean));
}

// Fetch headers only. A receipt's item array is loaded when its preview opens.
async function matchingHeaders(q,kind,signal) {
  const batch=500;
  const read=async(from,size,count)=>{
    const select=sb.from(historyTable).select(historyListFields,count?{count:'exact'}:{});
    const query=filterHistory(select,{...Object.fromEntries(q),kind});
    const result=await orderHistory(query,q.get('sort')).range(from,from+size-1).abortSignal(signal);
    if(result.error)throw result.error;
    return result;
  };
  const first=await read(0,batch,true);
  const rows=[...first.data], step=rows.length;
  if(rows.length===first.count)return rows;
  if(!step)throw Error('จำนวนรายการเปลี่ยนไป กรุณาโหลดอีกครั้ง');
  for(let from=step;from<first.count;from+=step*4){
    const jobs=[];
    for(let offset=from;offset<Math.min(first.count,from+step*4);offset+=step)
      jobs.push(read(offset,Math.min(step,first.count-offset),false));
    for(const result of await Promise.all(jobs))rows.push(...result.data);
  }
  if(rows.length!==first.count || new Set(rows.map(r=>r.id)).size!==rows.length)
    throw Error('จำนวนรายการเปลี่ยนไป กรุณาโหลดอีกครั้ง');
  return rows;
}

export function mountHistory(root,params,fixedType) {
  const ctl=new AbortController();
  const stopPrint=prepareChartPrint(root,'details.ph-trend');
  root.classList.add('ph');
  root.replaceChildren();
  const i=params.indexOf('find');
  let q=new URLSearchParams(i<0?'':params[i+1]);
  if(fixedType) q.set('kind',fixedType);
  let active,timer,facets,headers=[],modal,documentRead,currentId,returnHash,docHash,closing=false;
  let initialId=params[0]==='doc'?params[1]:null;
  function dismiss() {
    documentRead?.abort();
    modal?.close();
    modal=null;closing=false;
  }
  function closeRequest() {
    if(closing)return;
    if(location.hash===docHash){closing=true;history.back();}
    else dismiss();
  }
  function renderDocumentNav(){
    const {previous,next}=docNeighbours(headers,currentId);
    const nav=(dir,label,target)=>h('button',{'data-dir':dir,class:'btn',type:'button',disabled:!target,onclick:()=>showDocument(target,'replace')},label);
    const focused=modal.foot.contains(document.activeElement) && document.activeElement.dataset.dir;
    modal.foot.replaceChildren(nav('previous','ก่อนหน้า',previous),nav('next','ถัดไป',next),h('button',{'data-dir':'close',class:'btn primary',type:'button',onclick:closeRequest},'ปิด'));
    if(focused){
      const same=modal.foot.querySelector('[data-dir="'+focused+'"]');
      (same && !same.disabled?same:modal.foot.querySelector('[data-dir="close"]')).focus({preventScroll:true});
    }
  }
  function showDocument(id,mode) {
    if(mode==='push' && modal) mode='replace';
    const url=historyDocHref(q,id);
    if(mode==='push'){
      returnHash=location.hash;
      history.pushState({...history.state,phReturn:returnHash},'',url);
    }else if(mode==='replace')history.replaceState(history.state,'',url);
    currentId=id;
    docHash=location.hash;
    if(!modal){
      modal=openModal({title:'ใบประวัติการสั่งซื้อ',size:'wide',onRequestClose:closeRequest,onLeave:dismiss});
      modal.body.classList.add('ph');
      modal.box.classList.add('ph-document');
      const openedAt=performance.now();
      modal.backdrop.addEventListener('click',e=>{if(e.target===modal?.backdrop && performance.now()-openedAt>=300 && e.detail<=1)closeRequest();});
      modal.box.addEventListener('keydown',e=>{
        const dir={ArrowLeft:'previous',ArrowRight:'next'}[e.key];
        if(!dir || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)return;
        e.preventDefault();const target=docNeighbours(headers,currentId)[dir];
        if(target)showDocument(target,'replace');
      });
      modal.box.querySelector('button').focus({preventScroll:true});
    }
    documentRead?.abort();
    documentRead=new AbortController();
    const signal=documentRead.signal;
    renderDocumentNav();
    const title=text=>{modal.box.querySelector('h3').textContent=text;modal.box.setAttribute('aria-label',text);};
    title(headers.find(r=>r.id===id)?.po||'ใบประวัติการสั่งซื้อ');
    modal.body.replaceChildren(skeleton('กำลังโหลดใบประวัติและรายการสินค้า'));
    modal.body.scrollTop=0;
    async function read(){
      try{
        const {data,error}=await sb.from(historyTable).select('id,kind,po,report_year,buyer,vendor,job,source_date,doc_date,vendor_from_file,vendor_document,note,lines,subtotal,vat,discount,withheld,net,currency,fx_rate,net_foreign,edited_at,imported_at').eq('id',id).abortSignal(signal).maybeSingle();
        if(signal.aborted)return;
        if(error || !data)throw error||Error('ไม่พบใบประวัตินี้');
        if(q.get('kind')!=='all' && data.kind!==historyKind(q.get('kind'))){
          q.set('kind',data.kind);location.replace(historyDocHref(q,id));return;
        }
        title(data.po||'ใบประวัติที่ไม่ระบุเลข PO');
        function saved(update){
          const header=headers.find(r=>r.id===id);
          if(header)header.job=update.job;
          const job=root.querySelector('[data-job="'+CSS.escape(id)+'"]');
          if(job){job.textContent=update.job||'';job.hidden=!update.job;}
          Object.assign(data,update);
          if(!ctl.signal.aborted && (q.get('job') || q.get('note')))load();
          if(!signal.aborted)detail(modal.body,data,saved);
        }
        detail(modal.body,data,saved);
      }catch(e){if(!signal.aborted)modal.body.replaceChildren(loadFailed(dbError(e),read));}
    }
    read();
  }
  root.addEventListener('click',e=>{
    const trigger=e.target.closest('[data-doc]');
    if(!trigger || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button)return;
    e.preventDefault();trigger.focus({preventScroll:true});
    showDocument(trigger.dataset.doc,'push');
  },{signal:ctl.signal});
  // Only consume traversal between this mounted list and its own overlay.
  function handleHashChange(old,next){
    if(modal && old===docHash && next===returnHash && document.querySelectorAll('.modal-backdrop.show').length<=1){
      dismiss();return true;
    }
    if(!modal && old===returnHash && next===docHash){
      showDocument(currentId,'restore');return true;
    }
    return false;
  }
  function search(form,delay) {
    clearTimeout(timer);
    active?.abort();
    if(!form)return;
    timer=setTimeout(()=>{
      const next=new URLSearchParams(q);
      next.delete('page');
      for(const [key,value] of new FormData(form)){
        if(value.trim())next.set(key,value.trim());else next.delete(key);
      }
      q=next;
      history.replaceState(history.state,'',historyBase(q)+backQuery(q));
      load();
    },delay);
  }
  async function load(){
    active?.abort();
    active=new AbortController();
    const signal=active.signal;
    if(!root.querySelector('form.ph-search'))root.replaceChildren(skeleton('กำลังโหลดประวัติการสั่งซื้อ'));
    else root.setAttribute('aria-busy','true');
    try{
        const kind=historyKind(q.get('kind'));   // the years and buyers offered are those of the chosen kind
        const [meta,rows]=await Promise.all([
          facets?{data:facets}:sb.rpc('erp_po_history_filters',{p_kind:kindArg(kind)}).abortSignal(signal),
          matchingHeaders(q,kind,signal)
        ]);
        if(meta.error)throw meta.error;
        if(signal.aborted)return;
        facets=meta.data;
        const lastPage=Math.max(1,Math.ceil(rows.length/pageSize));
        const page=Math.min(lastPage,Math.max(1,parseInt(q.get('page'),10)||1));
        headers=rows;
        if(modal)renderDocumentNav();
        list(root,rows.slice((page-1)*pageSize,page*pageSize),registerSummary(rows),facets,q,page,search);
        root.removeAttribute('aria-busy');
        if(initialId){
          const id=initialId;initialId=null;
          if(history.state?.phReturn && location.hash===historyDocHref(q,id)){
            returnHash=history.state.phReturn;showDocument(id,'restore');
          }else{
            history.replaceState(history.state,'',historyBase(q)+backQuery(q));
            showDocument(id,'push');
          }
        }
    }catch(e){if(!signal.aborted){root.removeAttribute('aria-busy');root.replaceChildren(loadFailed(dbError(e),load));}}
  }
  load();
  const cleanup=()=>{stopPrint();clearTimeout(timer);active?.abort();ctl.abort();dismiss();root.removeAttribute('aria-busy');};
  cleanup.handleHashChange=handleHashChange;
  return cleanup;
}
