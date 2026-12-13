// แตกราคา (price breakdown). The staff's old page (price-breakdown.html: compare table, jobs, sales report, item prices)
// is kept as it was and shown in an iframe, as the import-cost calculator is (erp/modules/cost.js). Inside the frame the
// page signs in with the ERP session and reads and writes Supabase through erp/price-api.js (tables erp_price_*,
// migration 0024). Nothing of the old Google Sheet / Apps Script backend is called.
//
// Address: #/price/breakdown/<page inside the frame>, for example
//   #/price/breakdown/compare/<product>   ตาราง (the price table of one product)
//   #/price/breakdown/contracts           งาน          #/price/breakdown/contract/<id>
//   #/price/breakdown/report              ยอดขาย       #/price/breakdown/catalog[/<code>]
//   #/price/breakdown/dashboard           ต้องตรวจ      #/price/breakdown/settings
// Moving between those pages happens inside the frame; the shell's address follows without loading the frame again.
import { confirmBox, setLeaveGuard } from '../core.js';
import { PRICE_ROUTE } from '../price-data.js';

import { mountPriceScroll } from './price-scroll.js';

const BASE = '#/' + PRICE_ROUTE;

function mount(el) {
  const page = el.parentElement;
  const prev = page.getAttribute('style');
  page.setAttribute('style', 'padding:0;overflow:auto;scrollbar-gutter:stable');
  el.style.cssText = 'max-width:none;margin:0;min-width:0';

  // the part of the address after #/price/breakdown is the address inside the frame (kept as typed, not decoded)
  const inner = location.hash.startsWith(BASE + '/') ? location.hash.slice(BASE.length + 1) : '';
  const frame = document.createElement('iframe');
  frame.title = 'แตกราคา';
  frame.style.cssText = 'display:block;border:0;width:100%;height:1px;background:var(--bg-0)';

  const styles = document.createElement('link');
  styles.rel = 'stylesheet';
  styles.href = new URL('./price-scroll.css', import.meta.url).href;
  document.head.append(styles);
  let disposeScroll;
  let alive = true;
  let doc;
  // Wheel events over shell buttons never reach the iframe or the page below them.
  function forwardWheel(event) {
    if (event.ctrlKey || event.shiftKey || event.defaultPrevented || !event.deltaY ||
        Math.abs(event.deltaX) > Math.abs(event.deltaY) || doc?.querySelector('.ov')) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page.clientHeight : 1;
    page.scrollTop += event.deltaY * unit;
    event.preventDefault();
  }
  function shellWheel(event) {
    if (event.target.closest?.('.chat-launch,.back-to-top')) forwardWheel(event);
  }
  function fieldWheel(event) {
    // A focused numeric field can consume the wheel as a value change.
    if (event.target.matches('input[type="number"],textarea') &&
        event.target.scrollHeight <= event.target.clientHeight + 1) forwardWheel(event);
  }
  document.addEventListener('wheel', shellWheel, { passive: false });
  const size = new ResizeObserver(syncSize);
  const overlays = new MutationObserver(() => {
    page.style.overflowY = doc.body.querySelector(':scope > .ov') ? 'hidden' : 'auto';
  });
  function syncPosition() {
    if (!doc) return;
    const y = page.scrollTop;
    const table = doc.querySelector('table.sheet');
    if (table?.tHead && table.offsetHeight) {
      // The horizontal wrapper clips native sticky headers. Move the two header rows
      // together, in unscaled table coordinates, and stop at the table's last row.
      const rect = table.getBoundingClientRect();
      const scale = rect.height / table.offsetHeight || 1;
      const toolbar = doc.querySelector('.top')?.offsetHeight || 0;
      const limit = table.offsetHeight - table.tHead.offsetHeight;
      const offset = Math.min(limit, Math.max(0, (y + toolbar - rect.top) / scale));
      table.tHead.style.setProperty('--price-head-offset', offset + 'px');
    }
    doc.documentElement.style.setProperty('--price-scroll', y + 'px');
  }
  function syncSize() {
    if (!doc || !alive) return;
    const viewport = page.clientHeight;
    if (doc.documentElement.style.getPropertyValue('--price-viewport') !== viewport + 'px') {
      doc.documentElement.style.setProperty('--price-viewport', viewport + 'px');
      frame.contentWindow.dispatchEvent(new Event('price-viewport-resize'));
    }
    const height = Math.max(viewport, Math.ceil(doc.body.getBoundingClientRect().height));
    if (frame.offsetHeight !== height) frame.style.height = height + 'px';
    syncPosition();
  }
  frame.addEventListener('load', () => {
    if (!alive) return;
    size.disconnect();
    overlays.disconnect();
    doc?.removeEventListener('wheel', fieldWheel);
    disposeScroll?.();
    doc = frame.contentDocument;
    disposeScroll = mountPriceScroll(page, doc);
    doc.addEventListener('wheel', fieldWheel, { passive: false });
    doc.documentElement.classList.add('price-in-shell');
    doc.head.append(styles.cloneNode());
    size.observe(page);
    size.observe(doc.body);
    overlays.observe(doc.body, { childList: true });
    syncSize();
  });
  page.addEventListener('scroll', syncPosition, { passive: true });
  window.__erpPriceHost = {
    get scrollTop() { return page.scrollTop; },
    get viewportHeight() { return page.clientHeight; },
    scrollTo(y) { page.scrollTop = y; syncPosition(); },
    // the frame opened another of its pages: show that address, without a hashchange (which would mount this page again)
    route(hash) {
      if (!alive) return;
      const rest = String(hash || '').replace(/^#\/?/, '');
      const next = BASE + (rest ? '/' + rest : '');
      if (location.hash !== next && location.hash.startsWith(BASE)) history.replaceState(history.state, '', next);
    },
  };
  // leaving for another menu: let the table save what is pending; ask only when a job form still has unsaved input
  setLeaveGuard(async () => {
    let state = true;
    try { state = await frame.contentWindow?.priceLeave?.() ?? true; } catch { state = true; }
    if (state === true) return true;
    return confirmBox('หน้าแตกราคามีการแก้ไขที่ยังไม่ได้บันทึก ออกจากหน้านี้เลยไหม? (ตัวเลขที่พิมพ์ค้างถูกเก็บไว้ในเครื่องนี้ และจะถามให้กู้คืนเมื่อเปิดอีกครั้ง)',
      { okText: 'ออกจากหน้านี้', cancelText: 'อยู่ต่อ', danger: true, title: 'ยังไม่ได้บันทึก' });
  });

  frame.src = 'price-breakdown.html' + (inner ? '#/' + inner : '');
  el.append(frame);
  return () => {
    alive = false;
    disposeScroll?.();
    styles.remove();
    size.disconnect();
    overlays.disconnect();
    page.removeEventListener('scroll', syncPosition);
    document.removeEventListener('wheel', shellWheel);
    doc?.removeEventListener('wheel', fieldWheel);
    delete window.__erpPriceHost;
    if (prev == null) page.removeAttribute('style');
    else page.setAttribute('style', prev);
  };
}

export default {
  id: 'price',
  title: 'แตกราคา',
  icon: 'calculator',
  order: 21,
  pages: [{ id: 'breakdown', title: 'แตกราคา', mount }],
};
