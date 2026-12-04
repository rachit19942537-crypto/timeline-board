import { h, icon, pageHeader } from '../core.js';

document.head.append(h('link', { rel: 'stylesheet', href: new URL('./module-layout.css', import.meta.url).href }));

export function heading(title, purpose, ...actions) {
  // Document workspaces also use links and form controls in the header.
  const head = pageHeader(document.createDocumentFragment(), { title, subtitle: purpose });
  if (actions.some(Boolean)) head.append(h('div', { class: 'actions' }, ...actions));
  return head;
}

export function manageLink(route, label) {
  return h('a', { class: 'btn subtle small', href: '#/' + route }, label, icon('arrow', 'sm'));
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
