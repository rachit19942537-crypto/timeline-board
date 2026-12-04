import { h, icon, pageHeader } from '../core.js';

document.head.append(h('link', { rel: 'stylesheet', href: new URL('./module-layout.css', import.meta.url).href }));

export function heading(title, purpose, ...actions) {
  // Document workspaces also use links and form controls in the header.
  const head = pageHeader(document.createDocumentFragment(), { title, subtitle: purpose });
  if (actions.some(Boolean)) head.append(h('div', { class: 'actions' }, ...actions));
  return head;
}

/**
 * A saving form is inert; this says so in words (also to screen readers), so a slow connection does not look like a dead button.
 * The note sits beside the form, outside the inert part.
 */
export function savingNote(form, on, text = 'กำลังบันทึก… กรุณารอสักครู่') {
  const old = form.nextElementSibling?.classList.contains('saving-note') ? form.nextElementSibling : null;
  if (on && !old && form.parentNode) form.after(h('div', { class: 'saving-note', role: 'status' }, h('span', { class: 'spinner' }), h('span', null, text)));
  if (!on && old) old.remove();
}
/** Class for a table column that holds amounts of money, from its header: right-aligned in the wide table (see module-layout.css). */
export const amountColumn = (header) => (/^(ยอดรวม|มูลค่า|จำนวนเงิน)/.test(String(header)) ? 'amount-col' : null);
/** A whole page could not load: what happened, why, and one button to try again. The same look in every module. */
export function loadFailed(message, retry) {
  return h('div', { class: 'card empty', role: 'alert' },
    h('div', { class: 'big' }, icon('alert')), h('div', { class: 't' }, 'โหลดข้อมูลไม่สำเร็จ'), h('div', null, message),
    retry ? h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: retry }, 'ลองใหม่')) : null);
}
export function manageLink(route, label) {
  return h('a', { class: 'btn subtle small', href: '#/' + route }, label, icon('arrow', 'sm'));
}

// Chart blocks are independently released. Document lists remain usable when a
// block is unavailable or the user navigates away before it finishes loading.
// reserve: 'one' keeps the height of one chart card while it loads, for a slot that has page content below it
// (the content must not jump down when the chart arrives). reserve: 4 keeps room for that many cards (two per row
// on a wide screen). The hold ends when the charts are drawn.
export function chartSlot(load, ctx, { reserve } = {}) {
  const cards = reserve === 'one' ? 1 : Math.max(0, Math.floor(Number(reserve) || 0));
  const host = h('div', { class: 'module-charts' + (cards ? ' module-charts-hold' : ''), style: cards > 1 ? '--hold-rows:' + cards + ';--hold-rows-wide:' + Math.ceil(cards / 2) : null });
  const release = () => host.classList.remove('module-charts-hold');
  load().then(({ render }) => {
    if (!host.isConnected) return;
    Promise.resolve().then(() => render(host, ctx)).then(release, () => {
      release();
      if (host.isConnected) host.replaceChildren(h('p', { class: 'alert info', role: 'status' }, 'โหลดกราฟไม่สำเร็จ กรุณาเปิดหน้านี้อีกครั้ง'));
    });
  }, () => { release(); host.replaceChildren(); });
  return host;
}

// Reports rebuild both columns and rows when filters or the viewport change.
export function labelResponsiveTables(root) {
  function label() {
    for (const table of root.querySelectorAll('.dt-scroll > table.dt')) {
      const headings = Array.from(table.tHead?.rows[0]?.cells || [], (cell) => cell.textContent.trim());
      for (const group of [...table.tBodies, ...(table.tFoot ? [table.tFoot] : [])]) {
        for (const row of group.rows) {
          let column = 0;
          for (const cell of row.cells) {
            cell.dataset.label = cell.colSpan === 1 ? headings[column] || '' : '';
            column += cell.colSpan;
          }
        }
      }
    }
  }
  const observer = new MutationObserver(label);
  observer.observe(root, { childList: true, subtree: true });
  label();
  return () => observer.disconnect();
}
