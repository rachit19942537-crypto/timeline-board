import { sb, h, icon, user } from './core.js';
import { canOpen, menuMatches, normalizeSearch, searchable, searchRecords } from './global-search-data.js';

const css = new URL('./global-search.css', import.meta.url).href;
const listId = 'gs-options';

export function mountSearch({ button, signal, visible, navigate, userId, menu }) {
  if (signal.aborted) return;
  const style = h('link', { rel: 'stylesheet', href: css });
  document.head.append(style);
  const input = h('input', {
    type: 'text', role: 'combobox', 'aria-label': 'ค้นหาในระบบ', 'aria-autocomplete': 'list',
    'aria-controls': listId, 'aria-expanded': 'false', maxlength: 80, autocomplete: 'off',
    autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', autofocus: true,
    placeholder: 'ชื่อ รหัส เลขเอกสาร หรือเมนู',
  });
  const list = h('div', { id: listId, role: 'listbox', 'aria-label': 'ผลการค้นหา' });
  const status = h('span', { role: 'status', 'aria-live': 'polite' });
  const retry = h('button', { type: 'button', class: 'gs-retry', hidden: true }, 'ลองอีกครั้ง');
  const exit = h('button', { type: 'button', class: 'gs-exit', 'aria-label': 'ปิดการค้นหา' }, icon('close'));
  const dialog = h('dialog', { class: 'gs-dialog', 'aria-label': 'ค้นหาในระบบ' },
    h('div', { class: 'gs-field' }, icon('search'), input, exit),
    h('div', { class: 'gs-status' }, status, retry), list,
    h('div', { class: 'gs-help' }, '↑ ↓ เลือก', h('span', null, 'Enter เปิดรายการ'), h('span', null, 'Esc ปิด')));
  document.body.append(dialog);
  const active = () => !signal.aborted && userId != null && user()?.id === userId;
  const canSee = route => active() && visible(route);
  let opener, pending, debounce, timeout, composing = false;
  let entries = [], index = -1;

  function cancel() {
    clearTimeout(debounce);
    clearTimeout(timeout);
    pending?.abort();
    pending = null;
  }

  function close(restore = true) {
    cancel();
    if (dialog.open) dialog.close();
    if (restore && active() && opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
    composing = false;
    input.value = '';
    display([], '');
  }

  function highlight(next) {
    list.children[index]?.setAttribute('aria-selected', 'false');
    index = next;
    const row = list.children[index];
    if (!row) {
      input.removeAttribute('aria-activedescendant');
      return;
    }
    row.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', row.id);
    // Scroll only the list. scrollIntoView can move the surrounding dashboard.
    const box = list.getBoundingClientRect(), rect = row.getBoundingClientRect();
    if (rect.top < box.top) list.scrollTop += rect.top - box.top;
    else if (rect.bottom > box.bottom) list.scrollTop += rect.bottom - box.bottom;
  }

  function display(rows, message, failed = false) {
    const previous = entries[index]?.route;
    entries = rows;
    status.textContent = message;
    retry.hidden = !failed;
    list.replaceChildren(...rows.map((row, i) => h('div', {
      role: 'option', id: listId + '-' + i, 'aria-selected': 'false', dataset: { index: i },
    }, h('span', { class: 'gs-icon' }, icon(row.icon || 'dot')),
    h('span', { class: 'gs-copy' }, h('strong', null, row.title),
      row.detail ? h('small', null, row.detail) : null),
    h('span', { class: 'gs-type' }, row.type))));
    input.setAttribute('aria-expanded', String(rows.length > 0));
    const kept = rows.findIndex(r => r.route === previous);
    if (kept < 0) list.scrollTop = 0;
    highlight(kept >= 0 ? kept : rows.length ? 0 : -1);
  }

  function update() {
    cancel();
    if (!dialog.open || !active()) return close(false);
    const term = normalizeSearch(input.value);
    const menus = menuMatches(menu(), term, canSee);
    if (!searchable(term)) {
      const tip = !term ? 'เมนูแนะนำ · พิมพ์อย่างน้อย 2 ตัวเพื่อค้นข้อมูล'
        : term.includes('*') ? 'โปรดค้นหาโดยไม่ใช้เครื่องหมาย *' : 'พิมพ์อย่างน้อย 2 ตัว โดยมีตัวอักษรหรือตัวเลข';
      display(menus, tip);
      return;
    }
    display(menus, 'กำลังค้นหา…');
    const controller = new AbortController();
    pending = controller;
    const valid = () => controller === pending && dialog.open && active() && term === normalizeSearch(input.value);
    debounce = setTimeout(async () => {
      if (!valid()) return;
      timeout = setTimeout(() => {
        if (!valid()) return;
        cancel();
        display(menus, 'ค้นหานานเกินไป กรุณาลองอีกครั้ง', true);
      }, 10000);
      try {
        const { hits, failed } = await searchRecords(sb, term, canSee, controller.signal);
        if (!valid()) return;
        const rows = [...menuMatches(menu(), term, canSee), ...hits];
        const message = failed.length ? 'ค้นหาไม่สำเร็จในหมวด ' + failed.join(', ')
          : rows.length ? 'แสดง ' + rows.length + ' ผลลัพธ์ · เมนูสูงสุด 10 ข้อ ข้อมูลประเภทละไม่เกิน 4 รายการ'
          : 'ไม่พบรายการ ลองเปลี่ยนชื่อหรือเลขเอกสาร';
        display(rows, message, failed.length > 0);
      } catch {
        if (valid()) display(menus, 'ค้นหาไม่สำเร็จ', true);
      } finally {
        if (pending === controller) cancel();
      }
    }, 280);
  }

  function open() {
    if (!active() || dialog.open || document.querySelector('dialog[open], .modal, [aria-modal="true"]:not(.gs-dialog)')) return;
    opener = document.activeElement === document.body ? button : document.activeElement;
    dialog.showModal();
    input.focus({ preventScroll: true });
    update();
  }

  function choose(i) {
    const row = entries[i];
    if (!dialog.open || !row || composing) return;
    if (!canOpen(row, canSee) ||
        (row.type === 'เมนู' && !menuMatches(menu(), normalizeSearch(input.value), canSee).some(m => m.route === row.route))) {
      close();
      return;
    }
    close();
    navigate(row.route);
  }

  button.addEventListener('click', open, { signal });
  document.addEventListener('keydown', ev => {
    if (ev.defaultPrevented || ev.isComposing || ev.altKey || ev.shiftKey || !(ev.ctrlKey || ev.metaKey) ||
        (ev.code !== 'KeyK' && ev.key.toLowerCase() !== 'k') || !active()) return;
    ev.preventDefault();
    if (dialog.open) input.focus({ preventScroll: true });
    else open();
  }, { signal });
  dialog.addEventListener('cancel', ev => { ev.preventDefault(); close(); });
  dialog.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && !ev.isComposing) { ev.preventDefault(); close(); }
  });
  dialog.addEventListener('click', ev => {
    if (ev.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) close();
  });
  exit.addEventListener('click', () => close());
  retry.addEventListener('click', () => { input.focus({ preventScroll: true }); update(); });
  list.addEventListener('click', ev => {
    const option = ev.target.closest('[role="option"]');
    if (option) choose(Number(option.dataset.index));
  });
  input.addEventListener('compositionstart', () => { composing = true; cancel(); display([], ''); });
  input.addEventListener('compositionend', () => { composing = false; update(); });
  input.addEventListener('input', () => { if (!composing) update(); });
  input.addEventListener('keydown', ev => {
    if (composing || ev.isComposing || !entries.length) return;
    if (ev.key === 'Enter') {
      ev.preventDefault();
      if (!ev.repeat) choose(index);
    } else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      highlight((index + (ev.key === 'ArrowUp' ? -1 : 1) + entries.length) % entries.length);
    }
  });
  window.addEventListener('erp:user-changed', () => close(false), { signal });
  window.addEventListener('hashchange', () => close(false), { signal });
  signal.addEventListener('abort', () => {
    close(false);
    dialog.remove();
    style.remove();
  }, { once: true });
}
