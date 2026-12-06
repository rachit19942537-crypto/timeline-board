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

const BASE = '#/' + PRICE_ROUTE;

function mount(el) {
  const page = el.parentElement;
  const prev = page.getAttribute('style');
  page.setAttribute('style', 'padding:0;overflow:hidden;display:flex;flex-direction:column');
  el.style.cssText = 'flex:1;display:flex;min-height:0;max-width:none;margin:0;height:100%';

  // the part of the address after #/price/breakdown is the address inside the frame (kept as typed, not decoded)
  const inner = location.hash.startsWith(BASE + '/') ? location.hash.slice(BASE.length + 1) : '';
  const frame = document.createElement('iframe');
  frame.title = 'แตกราคา';
  frame.style.cssText = 'flex:1;border:0;width:100%;height:100%;min-height:0;background:var(--bg-0)';

  let alive = true;
  window.__erpPriceHost = {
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
