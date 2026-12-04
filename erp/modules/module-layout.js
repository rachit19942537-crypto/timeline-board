import { h } from '../core.js';

document.head.append(h('link', { rel: 'stylesheet', href: new URL('./module-layout.css', import.meta.url).href }));

export function heading(title, purpose, ...actions) {
  return h('header', { class: 'page-head' },
    h('div', { class: 'titles' }, h('h2', null, title), h('p', { class: 'subtitle' }, purpose)),
    actions.some(Boolean) ? h('div', { class: 'actions' }, ...actions) : null);
}

export function manageLink(route, label) {
  return h('a', { class: 'module-manage', href: '#/' + route }, label, h('span', { 'aria-hidden': 'true' }, ' →'));
}

// Chart blocks are independently released. Document lists remain usable when a
// block is unavailable or the user navigates away before it finishes loading.
export function chartSlot(load, ctx) {
  const host = h('div', { class: 'module-charts' });
  load().then(({ render }) => {
    if (!host.isConnected) return;
    Promise.resolve().then(() => render(host, ctx)).catch(() => {
      if (host.isConnected) host.replaceChildren(h('p', { class: 'alert info', role: 'status' }, 'โหลดกราฟไม่สำเร็จ กรุณาเปิดหน้านี้อีกครั้ง'));
    });
  }, () => host.replaceChildren());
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
