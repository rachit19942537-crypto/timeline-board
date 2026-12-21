import { h, icon } from './core.js';
import { destination, visitPath, quickStore } from './quick-tools-data.js';

function symbol(name) {
  const path = {
    star: 'M12 2.5l3 6.1 6.7 1-4.9 4.7 1.2 6.7-6-3.2L6 21l1.2-6.7-4.9-4.7 6.7-1Z',
    bell: 'M4 17h16l-2-3V9a6 6 0 0 0-12 0v5ZM10 20a2.3 2.3 0 0 0 4 0M12 3V2',
  }[name];
  if (!path) return icon(name);
  const svg = icon('dot');
  const shape = document.createElementNS(svg.namespaceURI, 'path');
  shape.setAttribute('d', path);
  svg.replaceChildren(shape);
  return svg;
}

export function mountQuickTools({ shell, themeBtn, signal, userId, menu, visible, navigate }) {
  const main = shell.querySelector('.main');
  const bar = h('nav', { class: 'quick-tools', 'aria-label': 'ทางลัด' });
  function tool(name, title, text) {
    const button = h('button', { type: 'button', class: 'icon-btn qt-' + name, title, 'aria-label': title },
      symbol(name), h('span', { class: 'qt-label', 'aria-hidden': 'true' }, text));
    bar.append(button);
    return button;
  }
  const home = tool('home', 'หน้าแรก', 'หน้าแรก');
  const search = tool('search', 'ค้นหาทั้งระบบ', 'ค้นหา');
  const favorites = tool('star', 'เมนูโปรด', 'โปรด');
  const recent = tool('clock', 'ประวัติล่าสุด', 'ล่าสุด');
  const alerts = tool('bell', 'การแจ้งเตือน', 'แจ้งเตือน');
  // The alert popover opens downwards, keep its anchor in the header.
  themeBtn.before(alerts);
  home.onclick = () => { if (visible('home/dashboard')) navigate('home/dashboard'); };

  // One set of controls and badge across both layouts, outside scrolling content.
  const mobile = matchMedia('(max-width: 760px)');
  function place() {
    if (mobile.matches) main.append(bar);
    else alerts.before(bar);
  }
  mobile.addEventListener('change', place, { signal });
  place();

  let groups = menu();
  const resolve = path => destination(path, groups, visible);
  const store = quickStore(userId, resolve);
  let current = null, mode, watcher;
  const title = h('h2', { id: 'qt-heading' });
  const close = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'ปิด', onclick: () => dialog.close() }, icon('close'));
  const pin = h('button', { class: 'qt-pin', type: 'button', onclick: () => toggle(current) });
  const clear = h('button', { class: 'qt-clear', type: 'button', onclick: () => {
    store.clear();
    render();
    close.focus({ preventScroll: true });
  } }, icon('trash', 'sm'), 'ล้างประวัติ');
  const list = h('div', { class: 'qt-list' });
  const note = h('p', { class: 'qt-note', role: 'status' });
  const dialog = h('dialog', { class: 'qt-dialog', 'aria-labelledby': title.id },
    h('div', { class: 'qt-head' }, title, clear, close), pin, list, note);
  // vivid.css is screen-only.
  const print = h('style', { media: 'print' }, '.quick-tools,.qt-dialog,.qt-dialog::backdrop{display:none!important}');
  shell.append(dialog, print);
  dialog.addEventListener('click', e => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
  });

  function sync(data = store.read()) {
    home.hidden = !visible('home/dashboard');
    favorites.classList.toggle('qt-saved', data.favorites.includes(current));
  }
  function toggle(path) {
    if (!resolve(path)) return render();
    const index = [...list.children].findIndex(row => row.contains(document.activeElement));
    store.toggle(path);
    render();
    if (index >= 0) {
      const row = list.children[index] || list.lastElementChild;
      (row?.querySelector('.qt-toggle') || (!pin.hidden ? pin : close)).focus({ preventScroll: true });
    }
  }
  function render() {
    const data = store.read();
    sync(data);
    const isRecent = mode === 'recent';
    title.textContent = isRecent ? 'ประวัติล่าสุด' : 'เมนูโปรด';
    clear.hidden = !isRecent || !data.recent.length;
    const here = resolve(current);
    pin.hidden = isRecent || !here;
    const saved = data.favorites.includes(current);
    pin.setAttribute('aria-pressed', String(saved));
    pin.replaceChildren(symbol('star'), saved ? 'นำหน้านี้ออกจากโปรด' : 'เพิ่มหน้านี้ในโปรด');
    const rows = data[mode].map(resolve).filter(Boolean).map(entry => {
      const liked = data.favorites.includes(entry.path);
      const label = (liked ? 'นำออกจากโปรด' : 'เพิ่มในโปรด') + ' · ' + entry.title + ' · ' + entry.subtitle;
      const open = h('button', { type: 'button', class: 'qt-open', 'aria-current': entry.path === current ? 'page' : null,
        onclick: () => {
          if (!resolve(entry.path)) return render();
          dialog.close();
          navigate(entry.path);
        } }, icon(entry.icon || 'quote'), h('span', null, h('strong', null, entry.title), h('small', null, entry.subtitle)));
      const star = h('button', { type: 'button', class: 'icon-btn qt-toggle', title: label, 'aria-label': label,
        'aria-pressed': String(liked), onclick: () => toggle(entry.path) }, symbol('star'));
      return h('div', { class: 'qt-row' }, open, star);
    });
    list.replaceChildren(...(rows.length ? rows : [h('p', { class: 'qt-empty' }, isRecent
      ? 'ยังไม่มีประวัติการเปิดหน้า' : 'เปิดหน้าที่ใช้บ่อยแล้วเพิ่มในโปรด หรือกดดาวในประวัติล่าสุด')]));
    note.textContent = store.temporary ? 'เก็บได้ชั่วคราวจนกว่าจะปิดหรือโหลดหน้านี้ใหม่'
      : isRecent ? '15 หน้าล่าสุดของบัญชีนี้บนเครื่องนี้ · กดดาวเพื่อเก็บไว้ในโปรด'
      : 'รายการโปรดของบัญชีนี้บนเครื่องนี้';
  }
  for (const [button, key] of [[favorites, 'favorites'], [recent, 'recent']]) {
    button.setAttribute('aria-haspopup', 'dialog');
    button.onclick = () => {
      mode = key;
      render();
      list.scrollTop = 0;
      dialog.showModal();
      close.focus({ preventScroll: true });
    };
  }
  function refresh() {
    if (dialog.open) render();
    else sync();
  }
  function reset() {
    watcher?.disconnect();
    watcher = null;
    if (dialog.open) dialog.close();
    current = null;
    favorites.classList.remove('qt-saved');
  }
  signal.addEventListener('abort', () => { reset(); dialog.remove(); print.remove(); bar.remove(); alerts.remove(); }, { once: true });
  window.addEventListener('erp:user-changed', () => {
    groups = menu();
    if (!resolve(current)) reset();
    refresh();
  }, { signal });
  window.addEventListener('storage', e => { if (!e.key || e.key === store.key) refresh(); }, { signal });
  sync();
  function visit(base, params, root) {
    const path = visitPath(base, params);
    const entry = resolve(path);
    if (!entry) return;
    function ready() {
      if (entry.selector) {
        const marker = root.querySelector(entry.selector);
        if (!marker) return false;
        // The missing-job screen has the same link with a different label.
        if (base === 'finance/income-register' && marker.textContent !== 'กลับทะเบียน') return false;
        if (base === 'quotation-purchase/list' && marker.querySelector('.qpo-error')?.textContent) return false;
      }
      watcher?.disconnect();
      watcher = null;
      if (!signal.aborted && root.isConnected && resolve(path)) {
        current = path;
        store.visit(path);
        refresh();
      }
      return true;
    }
    if (!ready()) {
      watcher = new MutationObserver(ready);
      watcher.observe(root, { childList: true, subtree: true });
    }
  }
  return { search, alerts, visit, reset };
}
