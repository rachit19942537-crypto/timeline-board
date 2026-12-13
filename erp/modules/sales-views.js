// Saved filter chips for the sales register.
// mountSavedViews(host, api) with api = { getState(), applyState(state), userId? }.
// Only filter fields are stored. Amounts are dropped. Names are shown as text, never as HTML.

const MAX_VIEWS = 12;
const AMOUNT_KEY = /amount|total|price|money|baht|vat|net|outstanding/i;

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
      else if (key === 'hidden') el.hidden = !!value;
      else el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export function viewsKey(userId) {
  const id = String(userId || 'local').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'local';
  return 'erp-sales-views:' + id;
}

function cleanValue(value, depth) {
  if (value == null) return null;
  if (typeof value === 'string') return value.length <= 200 ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) < 100000 ? value : undefined;
  if (Array.isArray(value)) {
    return value.every((item) => typeof item === 'string' && item.length <= 80) ? value.slice(0, 40) : undefined;
  }
  if (typeof value === 'object') return cleanState(value, depth + 1);
  return undefined;
}

export function cleanState(state, depth = 0) {
  if (depth > 4 || !state || typeof state !== 'object' || Array.isArray(state)) return {};
  const out = {};
  for (const [key, value] of Object.entries(state)) {
    if (AMOUNT_KEY.test(key)) continue;
    const kept = cleanValue(value, depth);
    if (kept !== undefined) out[key] = kept;
  }
  return out;
}

export function readViews(raw) {
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const views = [];
    for (const item of data) {
      if (!item || typeof item !== 'object') continue;
      const name = String(item.name ?? '').trim().slice(0, 40);
      const id = String(item.id ?? '').trim().slice(0, 40);
      if (!name || !id) continue;
      views.push({ id, name, state: cleanState(item.state) });
      if (views.length >= MAX_VIEWS) break;
    }
    return views;
  } catch {
    return [];
  }
}

export function rememberView(views, name, state) {
  const label = String(name ?? '').trim().slice(0, 40);
  const next = (Array.isArray(views) ? views : []).slice(0, MAX_VIEWS).map((view) => ({ ...view, state: cleanState(view.state) }));
  if (!label) return { views: next, error: 'empty' };
  const found = next.find((view) => view.name === label);
  const clean = cleanState(state);
  if (found) {
    found.state = clean;
    return { views: next, error: '' };
  }
  if (next.length >= MAX_VIEWS) return { views: next, error: 'full' };
  const id = 'v' + Math.random().toString(36).slice(2, 10);
  next.push({ id, name: label, state: clean });
  return { views: next, error: '' };
}

export function renameView(views, id, name) {
  const label = String(name ?? '').trim().slice(0, 40);
  const next = (Array.isArray(views) ? views : []).map((view) => ({ ...view }));
  if (!label) return { views: next, error: 'empty' };
  const found = next.find((view) => view.id === id);
  if (!found) return { views: next, error: 'missing' };
  found.name = label;
  return { views: next, error: '' };
}

export function removeView(views, id) {
  return (Array.isArray(views) ? views : []).filter((view) => view.id !== id);
}

function useStyle() {
  const href = new URL('./sales-tools.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + href + '"]')) {
    document.head.append(h('link', { rel: 'stylesheet', href }));
  }
}

function fit(host) {
  host.style.minWidth = '0';
  host.style.maxWidth = '100%';
  host.style.flex = '1 1 100%';
}

function load(key) {
  try { return readViews(localStorage.getItem(key)); } catch { return []; }
}

function save(key, views) {
  try {
    localStorage.setItem(key, JSON.stringify(views.map((view) => ({ id: view.id, name: view.name, state: view.state }))));
  } catch { /* a full or blocked store still leaves the chips on screen */ }
}

export async function mountSavedViews(host, api) {
  useStyle();
  fit(host);
  const box = h('div', { class: 'st-views' });
  const input = h('input', { type: 'text', maxlength: '40', 'aria-label': 'ชื่อมุมมอง' });
  const note = h('p', { class: 'st-note', role: 'status' });
  const chips = h('div', { class: 'st-chips' });
  let key = viewsKey(api && api.userId);
  let views = [];

  function say(text) { note.textContent = text; }

  function paint() {
    chips.replaceChildren(...views.map((view) => {
      const apply = h('button', { type: 'button', class: 'st-chip-apply' }, view.name);
      apply.addEventListener('click', () => {
        try { api && api.applyState && api.applyState(view.state); say('ใช้มุมมอง ' + view.name); }
        catch { say('ใช้มุมมองนี้ไม่ได้'); }
      });
      const rename = h('button', { type: 'button', class: 'st-icon', 'aria-label': 'เปลี่ยนชื่อ ' + view.name }, 'แก้ชื่อ');
      rename.addEventListener('click', () => {
        const editor = h('input', { type: 'text', value: view.name, maxlength: '40', 'aria-label': 'ชื่อใหม่ของ ' + view.name });
        let finished = false;
        const finish = (commit, returnFocus) => {
          if (finished) return;
          finished = true;
          if (commit) {
            const result = renameView(views, view.id, editor.value);
            if (result.error) say('กรุณาใส่ชื่อมุมมอง ยังใช้ชื่อเดิมอยู่');
            else {
              views = result.views;
              save(key, views);
              view.name = views.find(v => v.id === view.id).name;
              apply.textContent = view.name;
              rename.setAttribute('aria-label', 'เปลี่ยนชื่อ ' + view.name);
              drop.setAttribute('aria-label', 'ลบมุมมอง ' + view.name);
              say('เปลี่ยนชื่อแล้ว');
            }
          } else say('ยกเลิกการเปลี่ยนชื่อ');
          editor.replaceWith(apply);
          if (returnFocus) rename.focus();
        };
        editor.addEventListener('keydown', event => {
          if (event.isComposing || !['Enter','Escape'].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          finish(event.key === 'Enter', true);
        });
        editor.addEventListener('blur', () => finish(true, false));
        apply.replaceWith(editor);
        editor.focus();
        editor.select();
      });
      const drop = h('button', { type: 'button', class: 'st-icon', 'aria-label': 'ลบมุมมอง ' + view.name }, 'ลบ');
      drop.addEventListener('click', () => {
        views = removeView(views, view.id);
        save(key, views);
        say('ลบมุมมองแล้ว');
        paint();
      });
      return h('div', { class: 'st-chip', role: 'listitem' }, apply, rename, drop);
    }));
  }

  function openStore(userId) {
    key = viewsKey(userId);
    views = load(key);
    paint();
  }

  const saveButton = h('button', { type: 'button', class: 'st-primary' }, 'บันทึกมุมมอง');
  saveButton.addEventListener('click', () => {
    let state = {};
    try { state = (api && api.getState && api.getState()) || {}; } catch { state = {}; }
    const result = rememberView(views, input.value, state);
    if (result.error === 'empty') { say('ใส่ชื่อมุมมองก่อน'); input.focus(); return; }
    if (result.error === 'full') { say('เก็บได้ 12 มุมมอง ลบอันเก่าก่อน'); return; }
    views = result.views;
    save(key, views);
    input.value = '';
    say('บันทึกมุมมองแล้ว');
    paint();
  });
  box.append(h('div', { class: 'st-save' }, h('label', {}, 'ชื่อมุมมอง', input), saveButton), note, chips);
  let userId = api && api.userId;
  if (!userId) {
    try {
      const mod = await import('../core.js');
      userId = mod.user && mod.user() && mod.user().id;
    } catch { userId = ''; }
  }
  openStore(userId);
  host.append(box);
  return () => box.remove();
}
