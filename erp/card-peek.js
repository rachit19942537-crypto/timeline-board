import { h, openModal, peekMotion } from './core.js';

const controls = 'a[href],button,input,textarea,select,summary,label,[role="button"],[role="tab"],[tabindex],[contenteditable="true"]';

// The read-only summary dialog itself. Embedded pages (timeline, price breakdown, import cost) open it through
// window.erpPeek so their cards look and behave like the shell's, including returning focus to the trigger.
export function peekDialog({ title, value, detail, facts = [], rows = [], href, onAll, actionLabel }, onClose, anchor, origin = anchor) {
  const modal = openModal({
    title, size: 'narrow peek-dialog', immediate: true,
    returnFocus: anchor ? () => {
      const target = typeof anchor === 'function' ? anchor() : anchor;
      if (target?.isConnected) target.focus({ preventScroll: true });
    } : undefined,
  });
  if (anchor || onClose) {
    const close = modal.close;
    let closed = false;
    modal.close = (restore = true) => {
      if (closed) return;
      closed = true;
      const finishMotion = restore !== false && origin?.isConnected && peekMotion.close(modal.box, origin);
      const returning = close(restore);
      if (returning && finishMotion) finishMotion();
      onClose?.(returning);
    };
  }
  modal.backdrop.addEventListener('click', e => { if (e.target === modal.backdrop) modal.close(); });
  modal.body.append(h('strong',{class:'peek-value'},value));
  if (detail) modal.body.append(h('p',{class:'peek-detail'},detail));
  function lines(items, limit, heading) {
    if (!items.length) return;
    const list = h('dl',{class:'peek-lines'}, items.slice(0,limit).map(([name,text]) =>
      h('div',null,h('dt',null,name),h('dd',null,text))));
    if (heading) modal.body.append(h('h4',null,heading));
    modal.body.append(list);
  }
  lines(facts,6);
  lines(rows,8,'รายการที่เกี่ยวข้อง');
  if (rows.length > 8) modal.body.append(h('small',{class:'muted'},'แสดง 8 จาก '+rows.length.toLocaleString('th-TH')+' รายการ'));
  if (href) modal.foot.append(h('a',{class:'btn primary',href,onclick:()=>modal.close(false)},actionLabel || 'ดูทั้งหมด'));
  else if (onAll) modal.foot.append(h('button',{type:'button',class:'btn primary',onclick:()=>{ modal.close(); onAll(); }},actionLabel || 'ดูทั้งหมด'));
  modal.foot.append(h('button',{type:'button',class:'btn',onclick:()=>modal.close()},'ปิด'));
  modal.box.querySelector('.modal-head button').focus();
  if (origin?.isConnected) peekMotion.open(modal.box, origin);
  return modal;
}
if (typeof window !== 'undefined') window.erpPeek = peekDialog;

// Each renderer supplies only the figures and rows that its current view may display.
export function cardPeek(card, read, composite = false) {
  const native = card.matches('button,a[href],summary');
  const mixed = !native && (composite || card.querySelector(controls));
  const trigger = mixed ? h('button', { type: 'button', class: 'peek-trigger' }, 'ดูข้อมูลคร่าว ๆ') : card;
  if (mixed) {
    const heading = card.querySelector('h2,h3,h4,.kpi-label,dt');
    if (heading) trigger.setAttribute('aria-label','ดูข้อมูลคร่าว ๆ · '+heading.textContent);
    card.append(trigger);
  }
  if (!native && !mixed) {
    trigger.tabIndex = 0;
    trigger.setAttribute('role', 'button');
  }
  trigger.setAttribute('aria-haspopup', 'dialog');
  card.classList.add('peek-card');
  let replay = false;
  function open() {
    const data = read();
    trigger.focus({preventScroll:true});
    const modal = peekDialog({ ...data,
      href: data.href || (card.matches('a[href]') ? card.getAttribute('href') : null),
      onAll: data.onAll || (data.original ? () => { replay = true; try { card.click(); } finally { replay = false; } } : null) }, undefined, trigger, card);
    // onOpen lets one card add its own content to the dialog (rows loaded on demand); the other cards do not set it
    if (data.onOpen) data.onOpen(modal);
  }
  card.addEventListener('click', e => {
    const inner = e.target.closest(controls + ',details,erp-chart-graphic');
    if (replay || (inner && card.contains(inner) && inner !== trigger && inner !== card) ||
        e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button > 0) return;
    e.preventDefault(); e.stopImmediatePropagation(); open();
  },true);
  trigger.addEventListener('keydown', e => {
    if (e.target !== trigger || e.repeat) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); open(); }
  });
  return card;
}

// The KPI builders share this markup. Animated counters expose their final text in aria-label.
export function peekKpis(group, extra) {
  Array.from(group.children).forEach((card,index) => cardPeek(card, () => {
    const value = card.querySelector('.kpi-value').cloneNode(true);
    for (const n of value.querySelectorAll('strong[aria-label]')) n.textContent = n.getAttribute('aria-label');
    return {title:card.querySelector('.kpi-label').textContent, value:value.textContent,
      detail:card.querySelector('.kpi-hint')?.textContent, ...extra(index)};
  }));
  return group;
}


// Re-read the visible amounts on each open so edits and currency changes are reflected.
export function peekTotals(card, title) {
  if (card.classList.contains('peek-card')) return card;
  return cardPeek(card, () => {
    const facts = Array.from(card.querySelectorAll('dt')).filter(term => term.nextElementSibling?.matches('dd'))
      .map(term => [term.textContent, term.nextElementSibling.textContent]);
    return { title, value:facts.at(-1)?.[1] || 'ตรวจตัวเลขในรายการ', detail:'ตามรายการในเอกสารนี้', facts };
  });
}
