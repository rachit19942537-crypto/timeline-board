/** One viewport control for the comparison sheet. Its wrapper owns the scroll position. */
export function mountPriceScroll(page, doc) {
  const app = doc?.getElementById('app');
  if (!app) return;
  const footer = document.createElement('div');
  footer.className = 'price-scroll-footer';
  footer.hidden = true;
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.setAttribute('aria-label', 'à¹€à¸¥à¸·à¹ˆà¸­à¸™à¸•à¸²à¸£à¸²à¸‡à¸£à¸²à¸„à¸²à¸‹à¹‰à¸²à¸¢à¸«à¸£à¸·à¸­à¸‚à¸§à¸²');
  footer.append(slider);
  page.after(footer);

  let wrap;
  let pending = 0;
  // Showing the footer resizes the page. Make layout changes after observer delivery.
  const dimensions = new ResizeObserver(() => {
    if (!pending) pending = requestAnimationFrame(() => { pending = 0; refresh(); });
  });
  const fit = new MutationObserver(refresh);
  function reflect() {
    slider.value = wrap.scrollLeft;
    slider.setAttribute('aria-valuetext', Math.round(100 * wrap.scrollLeft / (Number(slider.max) || 1)) + '%');
  }
  function refresh() {
    const max = wrap ? wrap.scrollWidth - wrap.clientWidth : 0;
    footer.hidden = !wrap?.clientWidth || max <= 1 || wrap.classList.contains('fitted');
    if (wrap) wrap.tabIndex = footer.hidden ? -1 : 0;
    if (footer.hidden) return;
    slider.max = max;
    slider.style.setProperty('--thumb', 'clamp(26px, ' + (100 * wrap.clientWidth / wrap.scrollWidth) + '%, 96%)');
    reflect();
  }
  function wheel(e) {
    if (!e.shiftKey || e.ctrlKey || e.defaultPrevented || footer.hidden) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? wrap.clientWidth : 1;
    wrap.scrollLeft += (e.deltaX || e.deltaY) * unit;
    e.preventDefault();
  }
  function key(e) {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || e.altKey || e.metaKey || e.ctrlKey) return;
    if (footer.hidden || (e.target !== slider && e.target !== wrap)) return;
    e.preventDefault();
    wrap.scrollLeft += e.key === 'ArrowLeft' ? -48 : 48;
    reflect();
  }
  slider.oninput = () => { wrap.scrollLeft = Number(slider.value); };
  slider.onkeydown = key;
  function detach() {
    cancelAnimationFrame(pending);
    pending = 0;
    dimensions.disconnect();
    fit.disconnect();
    wrap?.removeEventListener('wheel', wheel);
    wrap?.removeEventListener('scroll', reflect);
    wrap?.removeEventListener('keydown', key);
  }
  function bind() {
    const table = doc.querySelector('#app .tw > table.sheet');
    const next = table?.parentElement;
    if (wrap !== next) {
      detach();
      wrap = next;
      if (wrap) {
        wrap.setAttribute('aria-label', 'à¸•à¸²à¸£à¸²à¸‡à¸£à¸²à¸„à¸²');
        wrap.setAttribute('role', 'region');
        wrap.classList.add('price-scroll-target');
        wrap.addEventListener('wheel', wheel, { passive: false });
        wrap.addEventListener('scroll', reflect, { passive: true });
        wrap.addEventListener('keydown', key);
        dimensions.observe(wrap);
        dimensions.observe(table);
        fit.observe(wrap, { attributes: true, attributeFilter: ['class'] });
      }
    }
    refresh();
  }
  const renders = new MutationObserver(bind);
  renders.observe(app, { childList: true });
  const modal = new MutationObserver(() => { footer.inert = !!doc.querySelector('body > .ov'); });
  modal.observe(doc.body, { childList: true });
  bind();
  return () => { renders.disconnect(); modal.disconnect(); detach(); footer.remove(); };
}
