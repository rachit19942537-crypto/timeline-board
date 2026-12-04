// Import cost & profit. The owner's page (cost.html) stays as it is and is shown in an iframe.
// The shell keeps a single page.frame iframe and does not swap its address, so this module
// mounts its own iframe and drops the page padding so the tool fills the content area.

// Skin only, and only inside the ERP on a phone: the history table of the old tool is 1,000+ px wide, so each row
// is laid out as a card with the job, the net profit and the open button in the first visible area.
// The old page itself (cost.html) is not changed: same cells, same words, same buttons; the column names are the old headers.
const PHONE_HISTORY = `@media (max-width: 640px) {
  #view-history .scroll { overflow: visible; border: 0; box-shadow: none; }
  #tblHist, #tblHist tbody { display: block; }
  #tblHist thead { display: none; }
  #tblHist tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 12px; padding: 12px; margin: 0 0 10px; border: 1px solid var(--line); border-radius: 12px; background: var(--card); }
  #tblHist td, #tblHist td.lbl { display: block; grid-column: 1; position: static; min-width: 0; padding: 0; border: 0; background: none; box-shadow: none; text-align: left; white-space: normal; overflow-wrap: anywhere; font-size: 13px; }
  #tblHist tbody td.lbl:nth-child(n) { min-width: 0; }
  #tblHist td:nth-child(5) { grid-row: 1; font-size: 14px; font-weight: 600; }
  #tblHist td:nth-child(11) { grid-column: 2; grid-row: 1; text-align: right; white-space: nowrap; font-size: 14px; }
  #tblHist td:nth-child(12) { display: flex; flex-direction: column; align-items: stretch; gap: 6px; grid-column: 2; grid-row: 2 / span 6; align-self: start; padding-top: 6px; text-align: center; }
  #tblHist td:nth-child(12) .mini { min-height: 40px; margin: 0; padding: 9px 12px; font-size: 13px; text-align: center; }
  #tblHist td:nth-child(1), #tblHist td:nth-child(2), #tblHist td:nth-child(n+7):nth-child(-n+10) { color: var(--muted); font-size: 12px; }
  #tblHist td:nth-child(2)::before { content: 'ปีงบ '; }
  #tblHist td:nth-child(7)::before { content: 'จำนวน '; }
  #tblHist td:nth-child(8)::before { content: 'เรท '; }
  #tblHist td:nth-child(9)::before { content: 'Sales '; }
  #tblHist td:nth-child(10)::before { content: 'ต้นทุนรวม '; }
  #tblHist td:nth-child(11)::before { content: 'กำไรสุทธิ'; display: block; font-size: 11px; font-weight: 400; color: var(--muted); }
}`;
function mountCost(view) {
  return (el) => {
    const page = el.parentElement;
    const prev = page.getAttribute('style');
    page.setAttribute('style', 'padding:0;overflow:hidden;display:flex;flex-direction:column');
    el.style.cssText = 'flex:1;display:flex;min-height:0;max-width:none;margin:0;height:100%';
    const frame = document.createElement('iframe');
    frame.src = 'cost.html#' + view;
    frame.title = view === 'history' ? 'ประวัติต้นทุนนำเข้า' : 'คิดต้นทุนนำเข้า';
    frame.style.cssText = 'flex:1;border:0;width:100%;height:100%;min-height:0;background:var(--bg-0)';
    // The standalone calculator can also be opened without the ERP shell.
    const syncTheme = () => {
      const root = frame.contentDocument?.documentElement;
      if (!root) return;
      if (!frame.contentDocument.getElementById('erp-history-phone')) {
        const style = frame.contentDocument.createElement('style');
        style.id = 'erp-history-phone';
        style.textContent = PHONE_HISTORY;
        frame.contentDocument.head.append(style);
      }
      root.dataset.erpTheme = document.documentElement.dataset.theme;
      const colors = getComputedStyle(document.documentElement);
      for (const token of ['bg-0','bg-1','bg-2','text','muted','border','primary','row-hover','radius','font','fs-base']) {
        root.style.setProperty('--erp-' + token, colors.getPropertyValue('--' + token));
      }
    };
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    frame.addEventListener('load', syncTheme);
    el.append(frame);
    return () => {
      observer.disconnect();
      frame.removeEventListener('load', syncTheme);
      if (prev == null) page.removeAttribute('style');
      else page.setAttribute('style', prev);
    };
  };
}

export default {
  id: 'cost',
  title: 'คิดต้นทุนนำเข้า',
  icon: 'calculator',
  order: 36,
  pages: [
    { id: 'calc', title: 'คิดต้นทุน', mount: mountCost('calc') },
    { id: 'history', title: 'ประวัติต้นทุนนำเข้า', mount: mountCost('history') },
  ],
};
