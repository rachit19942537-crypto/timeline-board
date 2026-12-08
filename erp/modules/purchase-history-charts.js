import { h } from '../core.js';
import { columnScale, shortBaht } from '../purchase-history-data.js';

export function counted(n,format) {
  const final=format(n), el=h('strong',{'aria-label':final},final);
  if(n===null || n===0 || matchMedia('(prefers-reduced-motion: reduce)').matches)return el;
  const start=performance.now();
  function frame(now) {
    if(!el.isConnected)return;
    const t=Math.max(0,Math.min(1,(now-start)/300));
    el.textContent=t===1?final:format(n*(1-(1-t)**3));
    if(t<1)requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return el;
}

export { chartColour } from '../purchase-history-data.js';

export const sliceColours=['#3264af','#03887e','#8a61bc','#d08a29','#4295bd','#be586f','#697e38','#5766b3','#ab6850','#46858b'];
export function svg(tag,attrs) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [key,val] of Object.entries(attrs))node.setAttribute(key,val);
  return node;
}


export function chartColumns(rows, initial) {
  const scale = columnScale(rows.map(row => row.net));
  const tip = h('div', { class:'ph-year-tip', role:'tooltip' }, initial.description);
  const show = row => { tip.textContent = row.description; };
  const grid = h('div', { class:'ph-columns', style:{gridTemplateColumns:'repeat('+rows.length+', minmax(var(--column-min),1fr))'} });
  rows.forEach((row,i) => {
    const bar = scale(row.net);
    const attrs = {
      class:'ph-column'+(row.peak?' peak':''), title:row.description,
      'aria-label':row.description, 'data-k':row.key,
      onpointerenter:()=>show(row), onfocus:()=>show(row),
      href:row.href, tabindex:row.href?null:0, role:row.href?null:'img'
    };
    grid.append(h(row.href?'a':'div',attrs,
      h('span',{class:'ph-year-value'},shortBaht(row.net)),
      h('span',{class:'ph-year-space'},h('i',{class:bar.height?(row.net<0?'has-value negative':'has-value'):'',
        style:{height:bar.height+'%',bottom:bar.bottom+'%',animationDelay:Math.min(i*18,180)+'ms'}})),
      h('strong',null,row.label), row.sub ? h('small',null,row.sub) : null));
  });
  grid.onpointerleave=()=>{ if(!grid.contains(document.activeElement))show(initial); };
  grid.onfocusout=e=>{ if(!grid.contains(e.relatedTarget))show(initial); };
  return [h('div',{class:'ph-plot-scroll'},grid),tip];
}

// Expand only charts that were closed, and restore them even when the page unmounts.
export function prepareChartPrint(root,selector) {
  const closed = new Set();
  function expand() {
    for (const chart of root.querySelectorAll(selector)) {
      if (!chart.open) { closed.add(chart); chart.open = true; }
    }
  }
  function restore() {
    for (const chart of closed) chart.open = false;
    closed.clear();
  }
  window.addEventListener('beforeprint',expand);
  window.addEventListener('afterprint',restore);
  return () => {
    window.removeEventListener('beforeprint',expand);
    window.removeEventListener('afterprint',restore);
    restore();
  };
}
