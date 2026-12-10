import { h, icon, toast, dbError, flashRow } from './core.js';

let openStatusMenu = null;

export function statusMenu({ current, choices, currentLabel, badge, note, onPick }) {
  if (!choices.length) return badge ?? null;
  const btn = h('button', {
    type: 'button',
    class: badge == null ? 'btn small pj-status-action' : 'pj-status-btn',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    'aria-label': `เปลี่ยนสถานะ ตอนนี้ ${currentLabel}`,
    title: 'กดเพื่อเปลี่ยนสถานะ',
  }, badge ?? 'เปลี่ยนสถานะ', icon('chevron-down', 'sm'));

  const close = () => {
    if (openStatusMenu?.btn !== btn) return;
    openStatusMenu.menu.remove();
    document.removeEventListener('keydown', openStatusMenu.onKey, true);
    document.removeEventListener('pointerdown', openStatusMenu.onAway, true);
    window.removeEventListener('resize', openStatusMenu.onReflow);
    window.removeEventListener('scroll', openStatusMenu.onReflow, true);
    btn.setAttribute('aria-expanded', 'false');
    window.removeEventListener('hashchange', close);
    openStatusMenu = null;
  };

  const place = (menu) => {
    const r = btn.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    menu.style.width = `${width}px`;
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - width - 8));
    menu.style.left = `${left}px`;
    const height = menu.offsetHeight;
    const below = window.innerHeight - r.bottom;
    const top = below < Math.min(height, 200) && r.top > below
      ? Math.max(8, r.top - height - 6)
      : Math.min(r.bottom + 6, Math.max(8, window.innerHeight - height - 8));
    menu.style.top = `${top}px`;
  };

  const open = () => {
    if (openStatusMenu?.btn === btn) { close(); return; }
    openStatusMenu?.close();
    const items = [];
    const menu = h('div', { class: 'pj-status-menu', role: 'menu', 'aria-label': 'เปลี่ยนสถานะ ' + currentLabel });
    if (note) menu.append(h('p', { class: 'pj-status-note' }, note));
    const addItem = (choice) => {
      const on = choice.key === current;
      const landed = on && choice.landed;
      const item = h('button', {
        type: 'button',
        class: 'pj-status-item' + (landed ? ' pj-status-land' : ''),
        role: 'menuitemradio',
        'aria-checked': on ? 'true' : 'false',
        tabindex: '-1',
      },
      h('span', { 'aria-hidden': 'true' }, on ? icon('check', 'sm') : null),
      h('b', null, choice.label),
      choice.hint ? h('small', null, choice.hint) : null);
      item.addEventListener('click', (e) => { e.stopPropagation(); pick(choice); });
      items.push(item);
      menu.append(item);
    };
    for (const choice of choices) {
      if (choice.heading) menu.append(h('p', { class: 'pj-status-note' }, choice.heading));
      addItem(choice);
    }
    (btn.closest('dialog[open]') || document.body).append(menu);
    place(menu);
    btn.setAttribute('aria-expanded', 'true');
    (items.find((el) => el.getAttribute('aria-checked') === 'true') || items[0])?.focus();

    const onKey = (e) => {
      if (!menu.isConnected) return;
      const i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); return; }
      if (e.key === 'Tab') { close(); return; }
      if (i < 0) {
        if (e.key === 'ArrowDown' || e.key === 'Home') { e.preventDefault(); items[0].focus(); }
        else if (e.key === 'ArrowUp' || e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
        return;
      }
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
    };
    const onAway = (e) => {
      if (e.type === 'pointerdown' && (menu.contains(e.target) || btn.contains(e.target))) return;
      close();
    };
    const onReflow = () => { if (!btn.isConnected) close(); else if (menu.isConnected) place(menu); };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onAway, true);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    window.addEventListener('hashchange', close);
    openStatusMenu = { btn, menu, onKey, onAway, onReflow, close };
  };

  async function pick(choice) {
    close();
    btn.focus();
    if (!btn.isConnected || choice.key === current) return;
    btn.disabled = true;
    try {
      await onPick(choice.key);
    } catch (error) {
      toast(dbError(error), 'err');
    } finally {
      btn.disabled = false;
    }
  }
  btn.addEventListener('click', (e) => { e.stopPropagation(); open(); });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && openStatusMenu?.btn !== btn) { e.preventDefault(); e.stopPropagation(); open(); }
  });
  return btn;
}

export function activeMenu(row, labels, onPick, badge) {
  const choices = labels.map((label, index) => ({ key: index === 0, label }));
  return statusMenu({ current: row.active, currentLabel: labels[row.active ? 0 : 1], choices, onPick, badge });
}

export function flashStatus(id, root = document) {
  flashRow(root.querySelector('[data-status-row="' + CSS.escape(String(id)) + '"]'));
}
