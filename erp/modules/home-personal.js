import { h } from '../core.js';
import { cleanLayout, layoutStorageKey, moveWork, WORK } from './home-personal-data.js';

export function homePersonal({ accountId, workCards, chartGrid, chartHead, topicPanel, charts }) {
  const storageKey = layoutStorageKey(accountId);
  let stored;
  try { if (storageKey) stored = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  let layout = cleanLayout(stored);
  let editing = false, dragged = null;
  const labels = new Map(WORK);
  const titles = new Map(charts.filter(([, , , title]) => title).map(([key, , , title]) => [title, key]));
  const status = h('p', { class: 'sr-only', role: 'status' });
  const orderList = h('ol', { class: 'hp-order' });
  const checks = new Map(charts.map(([key]) => [
    key, h('input', { type: 'checkbox', checked: !layout.hidden.includes(key), onchange: event => {
      layout.hidden = layout.hidden.filter(id => id !== key);
      if (!event.currentTarget.checked) layout.hidden.push(key);
      applyCharts();
      save();
    } }),
  ]));
  const chartOptions = h('fieldset', { class: 'hp-charts', hidden: !charts.length }, h('legend', null, 'กราฟที่แสดง'),
    h('div', { class: 'hp-chart-list' }, charts.map(([key, label]) => h('label', null, checks.get(key), label))));
  const workOptions = h('fieldset', { class: 'hp-work' }, h('legend', null, 'ลำดับการ์ดสถานะงาน'),
    h('p', { class: 'dim' }, 'ลากการ์ดด้านล่าง หรือใช้ปุ่มขึ้นและลง'), orderList);
  const editor = h('div', { class: 'hp-editor', hidden: true },
    workOptions, chartOptions, h('div', { class: 'hp-actions' },
      h('button', { type: 'button', class: 'btn small', onclick: reset }, 'คืนค่าเดิม'),
      h('button', { type: 'button', class: 'btn small primary', onclick: () => setEditing(false) }, 'เสร็จแล้ว')));
  const toggle = h('button', { type: 'button', class: 'btn small', 'aria-expanded': 'false',
    onclick: () => setEditing(!editing) }, 'จัดหน้าแรก');
  const section = h('section', { class: 'hp-settings', 'aria-label': 'จัดหน้าแรก', hidden: true },
    toggle, editor, status);

  function save(message = 'บันทึกการจัดหน้าแล้ว') {
    try {
      if (!storageKey) throw Error('No account');
      localStorage.setItem(storageKey, JSON.stringify(layout));
      status.textContent = message;
    } catch {
      status.textContent = 'บันทึกลงเครื่องไม่ได้ การจัดหน้าจะใช้ได้จนกว่าจะออกจากหน้านี้';
    }
  }
  function setEditing(value) {
    editing = value;
    editor.hidden = !editing;
    toggle.setAttribute('aria-expanded', String(editing));
    updateWork();
    if (!editing) restoreFocus();
  }
  function restoreFocus() {
    const page = section.closest('.page') || section.closest('main');
    const bounds = page?.getBoundingClientRect();
    const top = Math.max(0, bounds?.top ?? 0);
    const bottom = Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight);
    const left = Math.max(0, bounds?.left ?? 0);
    const right = Math.min(window.innerWidth, bounds?.right ?? window.innerWidth);
    const onScreen = node => {
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.top >= top && rect.bottom <= bottom &&
        rect.left >= left && rect.right <= right && getComputedStyle(node).visibility === 'visible';
    };
    if (onScreen(toggle)) {
      toggle.focus({ preventScroll: true });
      return;
    }
    // Keep the next Tab in the visible part of the page after removing the editor.
    const followsEditor = node => Boolean(section.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      !section.contains(node) && !node.closest('[inert], [aria-hidden="true"]');
    const controls = page?.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex]') || [];
    const next = [...controls].find(node => followsEditor(node) && node.tabIndex >= 0 &&
      !node.matches(':disabled') && onScreen(node));
    if (next) {
      next.focus({ preventScroll: true });
      return;
    }
    const heading = [...(page?.querySelectorAll('h2, h3, h4') || [])].find(node => followsEditor(node) && onScreen(node));
    if (heading) {
      if (!heading.hasAttribute('tabindex')) {
        heading.tabIndex = -1;
        heading.addEventListener('blur', () => heading.removeAttribute('tabindex'), { once: true });
      }
      heading.focus({ preventScroll: true });
    }
  }
  function visibleOrder() {
    const current = new Set([...workCards.children].map(node => node.dataset.answer));
    return layout.order.filter(key => current.has(key));
  }
  function move(from, to, focusDirection) {
    const keys = visibleOrder();
    const order = moveWork(layout.order, keys, from, to);
    if (order === layout.order) return;
    layout.order = order;
    updateWork(focusDirection ? { key: from, direction: focusDirection } : null);
    save(labels.get(from) + ' อยู่ลำดับที่ ' + (visibleOrder().indexOf(from) + 1));
  }
  function updateWork(refocus) {
    const nodes = new Map([...workCards.children].map(node => [node.dataset.answer, node]));
    const keys = visibleOrder();
    const active = document.activeElement;
    keys.forEach((key, index) => {
      const node = nodes.get(key);
      node.draggable = editing && keys.length > 1;
      if (workCards.children[index] !== node) workCards.insertBefore(node, workCards.children[index] || null);
    });
    if (workCards.contains(active) && document.activeElement !== active) active.focus({ preventScroll: true });

    section.hidden = keys.length < 2 && !charts.length;
    workOptions.hidden = keys.length < 2;
    if (!editing) return;
    let focus;
    orderList.replaceChildren(...keys.map((key, i) => h('li', null,
      h('span', null, labels.get(key)), [-1, 1].map(direction => {
        const next = keys[i + direction];
        const label = direction < 0 ? 'ขึ้น' : 'ลง';
        const button = h('button', { type: 'button', class: 'btn small', disabled: !next,
          'aria-label': 'เลื่อน' + labels.get(key) + label, onclick: () => move(key, next, direction) }, label);
        if (refocus?.key === key && next && (!focus || refocus.direction === direction)) focus = button;
        return button;
      }))));
    focus?.focus({ preventScroll: true });
  }

  function applyCharts() {
    const hidden = new Set(layout.hidden);
    for (const node of chartGrid.children) node.hidden = hidden.has(node.dataset.personalChart);
    const visibleCount = [...chartGrid.children].filter(node => !node.hidden).length;
    chartGrid.hidden = chartHead.hidden = visibleCount === 0;
    chartGrid.classList.toggle('hp-single', visibleCount === 1);
    if (!topicPanel) return;
    const titles = new Map(charts.filter(([, , , title]) => title).map(([key, , , title]) => [title, key]));
    for (const block of topicPanel.querySelectorAll('.ht-block')) {
      const key = titles.get(block.querySelector('h4')?.textContent);
      if (key) block.hidden = hidden.has(key);
    }
    const trend = topicPanel.querySelector('.ht-cash-trend');
    if (trend) trend.hidden = hidden.has('cash-trend');
  }

  function reset() {
    layout = cleanLayout();
    for (const input of checks.values()) input.checked = true;
    updateWork();
    applyCharts();
    save('คืนค่าการจัดหน้าเดิมแล้ว');
  }

  const cardKey = target => target.closest('.ov-card')?.dataset.answer;
  workCards.addEventListener('dragstart', event => {
    if (!editing || event.target.closest('.ov-card')?.draggable !== true) return;
    dragged = cardKey(event.target);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragged);
  });
  workCards.addEventListener('dragover', event => {
    const over = cardKey(event.target);
    if (!dragged || !over || over === dragged) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  });
  workCards.addEventListener('drop', event => {
    if (!dragged) return;
    event.preventDefault();
    const from = dragged;
    dragged = null;
    move(from, cardKey(event.target));
  });
  workCards.addEventListener('dragend', () => { dragged = null; });

  let observer;
  if (topicPanel) {
    observer = new MutationObserver(applyCharts);
    observer.observe(topicPanel, { childList: true });
  }
  return { section, updateWork, applyCharts, stop: () => observer?.disconnect() };
}
