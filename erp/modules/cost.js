// Import cost & profit. The owner's page (cost.html) stays as it is and is shown in an iframe.
// The shell keeps a single page.frame iframe and does not swap its address, so this module
// mounts its own iframe and drops the page padding so the tool fills the content area.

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
