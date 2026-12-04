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
    frame.style.cssText = 'flex:1;border:0;width:100%;height:100%;min-height:0;background:#f6f8fc';
    el.append(frame);
    return () => {
      if (prev == null) page.removeAttribute('style');
      else page.setAttribute('style', prev);
    };
  };
}

export default {
  id: 'cost',
  title: 'คิดต้นทุนนำเข้า',
  icon: '🧮',
  order: 36,
  pages: [
    { id: 'calc', title: 'คิดต้นทุน', mount: mountCost('calc') },
    { id: 'history', title: 'ประวัติข้อมูลเก่า', mount: mountCost('history') },
  ],
};
