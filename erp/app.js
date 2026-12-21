// ERP Survey — boot, login, app shell (sidebar, top bar, user menu), hash router.
// The menu itself is defined in erp/nav.js; this file only draws it.
import { sb, user, can, h, icon, toast, confirmBox, closeModals, setLeaveGuard, leaveGuard, dropFormDrafts, authCall, session, ROLE_LABEL, dbError, fmt, fxOn, fxWanted, setFx } from './core.js';
import { staffName, welcomeText } from './access-log.js';
import { mountBackToTop } from './back-to-top.js';
import { mountQuickTools } from './quick-tools.js';
import { mountSearch } from './global-search.js';
import { mountAlerts } from './alert-center.js';
import { mountClock, markSessionStart, clearSessionStart } from './topbar-clock.js';
import { mountChat, invokeChat } from './chatbot.js';
import MODULE_IDS from './modules/registry.js';
import { purchaseBookmark } from './purchase-scope.js';
import { buildMenu, routeInfo, routeAllowed, PIN_ROUTE } from './nav.js';
import { DOCUMENT_LISTS_CHANGED, isLazyMenuCount, menuCountUnit, readMenuCount } from './document-lists.js';
import { DOCUMENT_YEAR_CHANGED, rememberedDocumentYear, yearParams } from './document-year.js';

const app = document.getElementById('app');
const THEME_KEY = 'erp-theme';
const LAST_NAME_KEY = 'erp-last-name';
const NAV_COLLAPSE_KEY = 'erp-nav-collapsed';
const APP_NAME = 'ERP Survey';
const PIN_RE = /^[0-9]{4,8}$/;

// Built-in entry: the original Timeline Board page, kept alive in an iframe.
const TIMELINE = { id: 'timeline', title: 'Timeline งาน', pages: [{ id: 'board', title: 'Timeline งาน', frame: 'timeline.html' }] };

let modules = null;      // loaded once per page load
let ui = null;           // shell elements while logged in
let cleanup = null;      // cleanup function of the mounted page
let navToken = 0;
let disposeChat = null;
let disposeMenuLinks = null;
let shellEvents = null;

/* ============================================================ theme (shared with timeline.html) */
const currentTheme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
function applyTheme(theme, { save = true, fade = false } = {}) {
  // the user's own switch cross-fades the two looks where the browser can; everything else changes at once
  if (fade && fxOn() && typeof document.startViewTransition === 'function') {
    try { document.startViewTransition(() => applyTheme(theme, { save })); return; } catch { /* fall through */ }
  }
  document.documentElement.dataset.theme = theme;
  if (save) { try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage blocked */ } }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#ffffff' : '#121a2b');
  syncFxArea();
  if (ui?.themeBtn) {
    const label = theme === 'light' ? 'เปลี่ยนเป็นโหมดมืด' : 'เปลี่ยนเป็นโหมดสว่าง';
    ui.themeBtn.replaceChildren(icon(theme === 'light' ? 'moon' : 'sun'));
    ui.themeBtn.title = label;
    ui.themeBtn.setAttribute('aria-label', label);
  }
  // keep the embedded Timeline page in step, through its own toggle so its icons stay right
  try {
    const doc = ui?.frame?.contentDocument;
    if (doc && doc.documentElement.dataset.theme && doc.documentElement.dataset.theme !== theme) doc.getElementById('btnTheme')?.click();
  } catch { /* frame not ready */ }
}
window.addEventListener('storage', (ev) => {
  if (ev.key === THEME_KEY && ev.newValue && ev.newValue !== currentTheme()) applyTheme(ev.newValue === 'light' ? 'light' : 'dark', { save: false });
});

/* ============================================================ boot */
function splash(text = 'กำลังเปิดระบบ…') {
  ui = null;
  app.replaceChildren(h('div', { class: 'login-wrap' }, h('div', { class: 'loading' }, surveyMark('boot-logo'),
    h('span', { class: 'spinner' }), ' ', text)));
}

function fatal(message, retry) {
  ui = null;
  const btn = h('button', { class: 'btn primary', type: 'button', onclick: retry }, 'ลองใหม่');
  app.replaceChildren(h('div', { class: 'login-wrap' },
    h('div', { class: 'login-card center' },
      h('div', { class: 'big-ico' }, icon('offline')),
      h('h1', null, 'เปิดระบบไม่ได้'),
      h('p', { class: 'sub', style: 'margin-top:6px' }, message), btn)));
  btn.focus();
}

async function boot() {
  splash();
  let u = null;
  try { u = await session.restore(); }
  catch (e) { fatal(dbError(e), boot); return; }
  if (u) await enterShell();
  else await showLogin();
}

/* ============================================================ login / first admin */
function surveyMark(extraClass = '') {
  return h('span', { class: ('survey-mark ' + extraClass).trim(), 'aria-hidden': 'true' });
}

// Moving parts over the cover art (same 476x318 box as monitoring-login.svg, so they sit on its points): a slow
// reading sweep, rings on the three measuring points and the station signal. Decoration only: shown and animated
// by vivid.css when the visitor allows motion, hidden otherwise.
const COVER_FX = '<svg viewBox="0 0 476 318" focusable="false">'
  + '<defs><linearGradient id="cover-fx-sweep"><stop stop-color="#a2c8ef" stop-opacity="0"/>'
  + '<stop offset=".82" stop-color="#a2c8ef" stop-opacity=".09"/><stop offset=".96" stop-color="#dcebfb" stop-opacity=".28"/>'
  + '<stop offset="1" stop-color="#dcebfb" stop-opacity="0"/></linearGradient></defs>'
  + '<rect class="fx-sweep" x="38" y="36" width="54" height="238" fill="url(#cover-fx-sweep)"/>'
  + '<g fill="none" stroke="#dcebfb" stroke-width="1.6" stroke-linecap="round">'
  + '<path class="fx-arc" d="M309 131a25 25 0 0 1 45-1"/><path class="fx-arc" d="M301 120a35 35 0 0 1 61 0"/><path class="fx-arc" d="M293 110a45 45 0 0 1 77 0"/>'
  + '<circle class="fx-ring" cx="124" cy="163" r="5"/><circle class="fx-ring" cx="228" cy="182" r="5"/><circle class="fx-ring" cx="331" cy="138" r="5"/>'
  + '</g></svg>';
const motionOk = () => { try { return matchMedia('(prefers-reduced-motion: no-preference)').matches; } catch { return false; } };

function loginBrand() {
  return h('div', { class: 'survey-cover' },
    h('span', { class: 'cover-fx', 'aria-hidden': 'true', html: COVER_FX }),
    h('div', { class: 'login-brand' }, surveyMark(), h('div', null,
      h('h1', null, APP_NAME), h('div', { class: 'tag' }, 'Survey Engineer Intertech'))));
}

async function showLogin(notice) {
  splash('กำลังตรวจสอบระบบ…');
  document.title = APP_NAME;
  const st = await authCall({ action: 'status' });
  if (!st.ok) { fatal(st.message || 'ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง', () => showLogin(notice)); return; }
  if (st.has_admin) renderLogin(notice); else renderSetup();
}

function authForm({ sub, fields, submitText, note, notice, onSubmit }) {
  const errBox = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const infoBox = notice ? h('div', { class: 'form-error info' }, notice) : null;
  const btn = h('button', { class: 'btn primary', type: 'submit' }, submitText);
  const inputs = {};
  const rows = fields.map((f) => {
    const input = h('input', {
      id: 'lg-' + f.key, name: f.key, type: f.pin ? 'password' : 'text', autocomplete: f.autocomplete || 'off',
      inputmode: f.pin ? 'numeric' : null, pattern: f.pin ? '[0-9]*' : null, maxlength: f.pin ? 8 : 60,
      placeholder: f.placeholder || '', autocapitalize: 'off', spellcheck: 'false', value: f.value || '',
    });
    inputs[f.key] = input;
    return h('div', { class: 'field' }, h('label', { for: 'lg-' + f.key }, f.label), input);
  });
  let busy = false;
  const setError = (msg) => {
    errBox.textContent = msg || ''; errBox.hidden = !msg;
    form.classList.remove('is-wrong');
    if (msg) { void form.offsetWidth; form.classList.add('is-wrong'); }   // restart the soft shake (vivid.css)
  };
  const form = h('form', { novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    if (busy) return;
    setError('');
    const vals = {};
    for (const f of fields) vals[f.key] = f.pin ? inputs[f.key].value : inputs[f.key].value.trim().replace(/\s+/g, ' ');
    busy = true; btn.disabled = true; btn.classList.add('is-busy');
    const label = btn.textContent;
    btn.replaceChildren(h('span', { class: 'spinner', style: 'width:14px;height:14px;border-top-color:#fff' }), ' กำลังตรวจสอบ…');
    let focusKey = null;
    try {
      focusKey = await onSubmit(vals, setError);
    } catch (e) {
      console.warn('auth form', e);
      setError(dbError(e));
    }
    if (!form.isConnected) return;       // logged in: the shell replaced this screen
    busy = false; btn.disabled = false; btn.classList.remove('is-busy'); btn.textContent = label;
    const target = inputs[focusKey] || null;
    if (target) { target.focus(); target.select(); }
  } }, infoBox, errBox, rows, btn);

  app.replaceChildren(h('div', { class: 'login-wrap' },
    h('div', { class: 'survey-login' }, loginBrand(), h('div', { class: 'login-card' },
      h('h2', null, submitText), h('p', { class: 'sub' }, sub), form, note ? h('div', { class: 'login-note' }, note) : null))));
  const first = fields.find((f) => !f.value) || fields[0];
  inputs[first.key].focus();
}

// "ยินดีต้อนรับ คุณ…" with the staff name, the position and the last sign-in. Drawn only after the name and the PIN
// were accepted: the sign-in form itself never shows a staff name, so guessing a login name reveals nobody.
// Goes on by itself after a moment; the button (focused) skips the wait.
function welcome(u, lastAt) {
  return new Promise((resolve) => {
    const w = welcomeText(u, lastAt, fmt.dateTime);
    let timer = 0, done = false;
    // leaving: the two panels fade out before the app is drawn (skipped when motion is turned off)
    const go = () => {
      if (done) return; done = true; clearTimeout(timer);
      const stage = card.closest('.survey-login');
      if (!stage || !motionOk()) { resolve(); return; }
      stage.classList.add('is-leaving');
      setTimeout(resolve, 240);
    };
    const btn = h('button', { class: 'btn primary', type: 'button', onclick: go }, 'เข้าสู่ระบบ');
    const card = h('div', { class: 'login-card login-welcome', role: 'status' },
      h('span', { class: 'login-welcome-tick', 'aria-hidden': 'true' }, icon('check')),
      h('p', { class: 'login-welcome-hello' }, w.title), h('h2', null, w.name),
      w.position ? h('p', { class: 'login-welcome-position' }, w.position) : null,
      w.last ? h('p', { class: 'login-welcome-last' }, w.last) : null, btn,
      h('span', { class: 'login-welcome-wait', 'aria-hidden': 'true' }));
    // swap only the card when the sign-in form is on screen, so the cover keeps moving instead of starting over
    const old = app.querySelector('.survey-login > .login-card');
    if (old) old.replaceWith(card);
    else app.replaceChildren(h('div', { class: 'login-wrap' }, h('div', { class: 'survey-login' }, loginBrand(), card)));
    btn.focus();
    timer = setTimeout(go, 2200);
  });
}

function renderLogin(notice) {
  let lastName = '';
  try { lastName = localStorage.getItem(LAST_NAME_KEY) || ''; } catch { /* storage blocked */ }
  authForm({
    sub: 'เข้าสู่ระบบด้วยชื่อผู้ใช้และ PIN',
    notice,
    submitText: 'เข้าสู่ระบบ',
    note: 'ลืม PIN ให้แจ้งผู้ดูแลระบบเพื่อตั้ง PIN ใหม่',
    fields: [
      { key: 'name', label: 'ชื่อผู้ใช้', autocomplete: 'username', placeholder: 'ชื่อที่ผู้ดูแลตั้งให้', value: lastName },
      { key: 'pin', label: 'PIN', pin: true, autocomplete: 'current-password', placeholder: 'ตัวเลข 4–8 หลัก' },
    ],
    async onSubmit({ name, pin }, setError) {
      if (!name) { setError('กรุณาใส่ชื่อผู้ใช้'); return 'name'; }
      if (!PIN_RE.test(pin)) { setError('PIN ต้องเป็นตัวเลข 4–8 หลัก'); return 'pin'; }
      const res = await authCall({ action: 'login', name, pin });
      if (!res.ok) {
        let msg = res.message || 'เข้าสู่ระบบไม่สำเร็จ';
        if (res.error === 'invalid' && Number.isFinite(res.tries_left) && res.tries_left > 0 && res.tries_left <= 3) msg += ` (ลองได้อีก ${res.tries_left} ครั้ง)`;
        setError(msg);
        return 'pin';
      }
      const me = await session.start(res.session);
      markSessionStart();
      try { localStorage.setItem(LAST_NAME_KEY, name); } catch { /* storage blocked */ }
      await welcome(me, res.last_login_at);
      await enterShell();
      return null;
    },
  });
}

function renderSetup() {
  authForm({
    sub: 'สร้างผู้ดูแลระบบคนแรก ทำครั้งเดียวตอนเริ่มใช้ระบบ',
    submitText: 'สร้างผู้ดูแลและเข้าสู่ระบบ',
    note: 'เพิ่มผู้ใช้คนอื่นได้ภายหลังที่เมนู ตั้งค่า › ผู้ใช้ระบบ',
    fields: [
      { key: 'name', label: 'ชื่อผู้ดูแลระบบ', autocomplete: 'username', placeholder: 'เช่น ชื่อเล่นของคุณ' },
      { key: 'pin', label: 'ตั้ง PIN', pin: true, autocomplete: 'new-password', placeholder: 'ตัวเลข 4–8 หลัก' },
      { key: 'pin2', label: 'ยืนยัน PIN อีกครั้ง', pin: true, autocomplete: 'new-password', placeholder: 'พิมพ์ PIN เดิมซ้ำ' },
    ],
    async onSubmit({ name, pin, pin2 }, setError) {
      if (!name) { setError('กรุณาใส่ชื่อ'); return 'name'; }
      if (!PIN_RE.test(pin)) { setError('PIN ต้องเป็นตัวเลข 4–8 หลัก'); return 'pin'; }
      if (pin !== pin2) { setError('PIN ทั้งสองช่องไม่ตรงกัน'); return 'pin2'; }
      const res = await authCall({ action: 'setup', name, pin });
      if (!res.ok) {
        if (res.error === 'has_admin') { await showLogin(res.message); return null; }
        setError(res.message || 'ตั้งค่าไม่สำเร็จ');
        return res.error === 'bad_name' || res.error === 'name_taken' ? 'name' : 'pin';
      }
      await session.start(res.session);
      markSessionStart();
      try { localStorage.setItem(LAST_NAME_KEY, name); } catch { /* storage blocked */ }
      await enterShell();
      toast('สร้างผู้ดูแลระบบเรียบร้อย ยินดีต้อนรับ');
      return null;
    },
  });
}

/* ============================================================ modules */
async function loadModules() {
  if (modules) return modules;
  const loaded = await Promise.all(MODULE_IDS.map(async (id) => {
    try {
      const mod = (await import(`./modules/${id}.js`)).default;
      if (!mod || typeof mod.id !== 'string' || !Array.isArray(mod.pages) || !mod.pages.length) throw new Error('module has no id/pages');
      return mod;
    } catch (e) {
      console.error(`ERP module "${id}" failed to load`, e);
      return {
        id, title: id, broken: true,
        pages: [{ id: 'error', title: 'เปิดส่วนนี้ไม่ได้', mount(el) {
          pageMessage(el, { icon: 'alert', title: 'เปิดส่วนนี้ไม่ได้', text: 'โหลดไฟล์ของส่วนนี้ไม่สำเร็จ กรุณาแจ้งผู้ดูแลระบบ ส่วนอื่นของระบบยังใช้งานได้ตามปกติ' });
        } }],
      };
    }
  }));
  modules = [...loaded, TIMELINE];
  return modules;
}

const visiblePages = (mod) => mod.pages.filter((p) => typeof p.visible !== 'function' || p.visible());
const allowed = (path) => routeAllowed(user(), path);

/** The page a route ('module/page') opens for this user, or null. A module that failed to load answers every route with its error page. */
function findPage(routeKey) {
  const [modId, pageId] = String(routeKey).split('/');
  const mod = modules.find((m) => m.id === modId);
  if (!mod) return null;
  if (mod.broken) return mod.pages[0];
  return visiblePages(mod).find((p) => p.id === pageId) || null;
}

// Presentation only. Remove the key to restore the menu without changing routes or grants.
const hiddenNavGroups = new Set(['insights']);

/** Menu from nav.js, plus any module page nav.js does not know yet (so a new page is never unreachable). */
function menuForUser() {
  const menu = buildMenu(user(), (r) => !!findPage(r));
  for (const mod of modules) {
    if (mod.broken) continue;
    for (const p of visiblePages(mod)) {
      const r = `${mod.id}/${p.id}`;
      const info = routeInfo(r);
      if (info.label || !allowed(r)) continue;
      let g = menu.find((x) => x.key === (info.group || `x-${mod.id}`));
      if (!g) { g = { key: info.group || `x-${mod.id}`, label: info.groupLabel || mod.title || mod.id, icon: 'dot', single: false, items: [] }; menu.push(g); }
      g.single = false;
      g.items.push({ route: r, label: p.title || p.id });
    }
  }
  return menu.filter(group => !hiddenNavGroups.has(group.key));
}

/** Apply the same rule to route links rendered by modules, including their local tabs. */
function watchMenuLinks() {
  const profile = user();
  if (profile.role === 'admin' || (!profile.menu_groups && !profile.menu_hidden)) return null;
  const selector = 'a[href^="#/"]';
  function sync(link) {
    if (!link.matches(selector)) {
      link.removeAttribute('data-menu-denied');
      return;
    }
    const [id, page] = parseHash(link.getAttribute('href'));
    const mod = modules.find((m) => m.id === id);
    const blocked = mod && (page ? !allowed(`${id}/${page}`) :
      !visiblePages(mod).some((p) => allowed(`${id}/${p.id}`)));
    link.toggleAttribute('data-menu-denied', !!blocked);
  }
  function scan(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches(selector)) sync(node);
    node.querySelectorAll(selector).forEach(sync);
  }
  scan(document.body);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') sync(record.target);
      else record.addedNodes.forEach(scan);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  return () => {
    observer.disconnect();
    document.querySelectorAll('[data-menu-denied]').forEach((link) => link.removeAttribute('data-menu-denied'));
  };
}

/* ============================================================ shell */
// A group opens only on demand. The active route is marked separately.
const wideMenu = window.matchMedia('(min-width: 961px)');
function rail() {
  return !!ui?.shell.classList.contains('nav-collapsed') && wideMenu.matches;
}
function navCollapsedSaved() {
  try { return localStorage.getItem(NAV_COLLAPSE_KEY) === '1'; } catch { return false; }
}
let navWatch = null;
// The colour of the open section for parts that live outside the shell (dialogs): the glow of a field in use (vivid.css --fx-area).
function syncFxArea() {
  if (!ui?.shell) return;
  const c = getComputedStyle(ui.shell).getPropertyValue('--area').trim();
  if (c) document.documentElement.style.setProperty('--fx-area', c); else document.documentElement.style.removeProperty('--fx-area');
}
// The marker that glides down the side menu to the open page (vivid.css .nav-ind; hidden with effects off).
function syncNavInd() {
  const ind = ui?.navInd;
  if (!ind) return;
  const active = ui.nav.querySelector('a.active');
  const group = active?.closest('.nav-group');
  // always on the top-level row, where the still mark sits with effects off; a sub link keeps its own thin mark
  const target = group ? group.querySelector(':scope > .nav-title, :scope > .nav-title-split') : active;
  if (!target || target.offsetParent === null) { ind.classList.remove('on'); return; }
  const box = target.getBoundingClientRect();
  const y = box.top - ui.nav.getBoundingClientRect().top + ui.nav.scrollTop + (box.height - 26) / 2;
  ind.style.setProperty('--y', Math.round(y) + 'px');
  ind.style.setProperty('--hue', getComputedStyle(target).getPropertyValue('--hue').trim() || 'var(--primary)');
  if (!ind.classList.contains('on')) { ind.classList.add('on'); requestAnimationFrame(() => ind.classList.add('glide')); }
}
function hideNavTip() { if (ui?.navTip) ui.navTip.hidden = true; }
function showNavTip(el) {
  if (!rail() || !ui?.navTip || !el || ui.nav.querySelector('.nav-group.fly')) { hideNavTip(); return; }
  const label = el.querySelector('.lbl')?.textContent?.trim();
  if (!label) { hideNavTip(); return; }
  const tip = ui.navTip;
  tip.textContent = label;
  tip.hidden = false;
  const box = el.getBoundingClientRect();
  const railBox = ui.sidebar.getBoundingClientRect();
  tip.style.left = Math.round(railBox.right + 8) + 'px';
  tip.style.top = Math.round(box.top + box.height / 2) + 'px';
}
function railItem(node) {
  return node?.closest?.('.nav > a, .nav-group > .nav-title, .nav-group > .nav-title-split') || null;
}
function flyButton(group) {
  return group.querySelector(':scope > button.nav-title, :scope > .nav-title-split > button');
}

function placeFly() {
  const group = ui?.nav.querySelector('.nav-group.fly');
  if (!group || !wideMenu.matches) return;
  const panel = group.querySelector('.nav-sub');
  const anchor = group.querySelector('.nav-title').getBoundingClientRect();
  const bounds = ui.nav.getBoundingClientRect();
  if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) {
    closeFlyouts();
    return;
  }
  // Measure the layout box, not its animated transform. Keep the pointer with the source row.
  const center = anchor.top + anchor.height / 2;
  const minTop = ui.shell.querySelector('.topbar').getBoundingClientRect().bottom + 10;
  const top = Math.max(minTop, Math.min(center - 30, innerHeight - panel.offsetHeight - 10));
  panel.style.setProperty('--fly-y', Math.round(top) + 'px');
  panel.style.setProperty('--fly-x', Math.round(ui.sidebar.getBoundingClientRect().right + 10) + 'px');
  panel.style.setProperty('--join', Math.max(17, Math.min(center - top, panel.offsetHeight - 17)) + 'px');
}

function closeFlyouts({ focus = false } = {}) {
  const group = ui?.nav.querySelector('.nav-group.fly');
  if (!group) return;
  const button = flyButton(group);
  group.classList.remove('fly');
  button.setAttribute('aria-expanded', 'false');
  if (focus) button.focus({ preventScroll: true });
}

function toggleFly(group, keyboard) {
  const wasOpen = group.classList.contains('fly');
  closeFlyouts();
  hideNavTip();
  if (wasOpen) return;
  group.classList.add('fly');
  flyButton(group).setAttribute('aria-expanded', 'true');
  const list = group.querySelector('.fly-list');
  list.scrollTop = 0;
  placeFly();
  refreshMenuCounts({ group: group.dataset.group });
  const first = list.querySelector('a.active') || list.querySelector('a');
  if (keyboard || !wideMenu.matches) first?.focus({ preventScroll: true });
  if (first && first.offsetTop + first.offsetHeight > list.clientHeight) {
    list.scrollTop = first.offsetTop - (list.clientHeight - first.offsetHeight) / 2;
  }
}

function navKeys(ev) {
  if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
  const group = ev.target.closest('.nav-group');
  const open = group?.classList.contains('fly');
  if (group && !open && ev.key === 'ArrowRight') {
    ev.preventDefault();
    toggleFly(group, true);
    return;
  }
  if (open && ev.key === 'ArrowLeft') {
    ev.preventDefault();
    closeFlyouts({ focus: true });
    return;
  }
  if (ev.key === 'Tab' && ui.shell.classList.contains('nav-open')) {
    const stops = [...ui.nav.querySelectorAll(open ? '.fly .nav-sub :is(a,button)' : 'a,button')]
      .filter(el => el.offsetWidth && getComputedStyle(el).visibility === 'visible');
    const end = ev.shiftKey ? stops[0] : stops.at(-1);
    if (ev.target === end) {
      ev.preventDefault();
      (ev.shiftKey ? stops.at(-1) : stops[0])?.focus();
    }
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(ev.key)) return;
  const stops = open ? [...group.querySelectorAll('.nav-sub a')]
    : [...ui.nav.querySelectorAll(':scope > a, button.nav-title, .nav-title-split > :is(a,button)')];
  if (!stops.length) return;
  const index = stops.indexOf(ev.target);
  const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? stops.length - 1
    : (index + (ev.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length;
  ev.preventDefault();
  stops[next].focus();
}

function syncRailDots() {
  if (!ui) return;
  for (const group of ui.nav.querySelectorAll('.nav-group')) {
    const dot = group.querySelector('.nav-dot');
    if (!dot) continue;
    // Keep the last confirmed dot during refresh, never count a loading or error label.
    dot.hidden = !ui.menuCounts.some(entry => entry.group === group.dataset.group && entry.count > 0);
  }
}
function notifyLayout() {
  const fire = () => {
    window.dispatchEvent(new Event('resize'));
    for (const frame of document.querySelectorAll('iframe')) {
      try { frame.contentWindow?.dispatchEvent(new Event('resize')); } catch { /* another origin */ }
    }
  };
  fire();
  window.setTimeout(fire, 220);
}
function applyNavCollapsed(collapsed, { save = true } = {}) {
  if (!ui) return;
  ui.shell.classList.toggle('nav-collapsed', collapsed);
  const label = collapsed ? 'กางเมนูหลัก' : 'พับเมนูหลัก';
  ui.collapseBtn.setAttribute('aria-expanded', String(!collapsed));
  ui.collapseBtn.setAttribute('aria-label', label);
  ui.collapseBtn.title = label;
  ui.collapseLabel.textContent = collapsed ? 'กางเมนู' : 'พับเมนู';
  closeFlyouts();
  hideNavTip();
  if (save) { try { localStorage.setItem(NAV_COLLAPSE_KEY, collapsed ? '1' : '0'); } catch { /* storage blocked */ } }
  notifyLayout();
}

// Only reuse a successful count across quick close/reopen gestures. Year and list changes bypass this.
const MENU_COUNT_TTL = 3000;

function showMenuCount(entry, state, count) {
  const { pill, link, label, unit } = entry;
  const ready = state === 'ready';
  const text = ready ? fmt.num(count) : state === 'loading' ? '…' : 'โหลดไม่ได้';
  const detail = ready ? `${text} ${unit}` : state === 'loading' ? 'กำลังโหลดจำนวน' : 'โหลดจำนวนไม่ได้';
  pill.dataset.state = state;
  pill.classList.toggle('zero', ready && count === 0);
  pill.textContent = text;
  pill.hidden = false;
  link.setAttribute('aria-label', `${label} ${detail}`);
  link.title = `${label} · ${detail}`;
}

async function loadMenuCount(shell, entry) {
  entry.pending = true;
  showMenuCount(entry, 'loading');
  let count;
  do {
    // Coalesce invalidations during a read. Never paint a result from the previous year.
    entry.dirty = false;
    try { count = await readMenuCount(entry.route); }
    catch { count = null; }
    if (ui !== shell || !entry.link.isConnected) return;
  } while (entry.dirty);
  entry.pending = false;
  if (Number.isSafeInteger(count) && count >= 0) {
    showMenuCount(entry, 'ready', count);
    if (entry.count != null && entry.count !== count && fxOn()) {
      const { pill } = entry;
      pill.classList.remove('fx-blink'); void pill.offsetWidth; pill.classList.add('fx-blink');
      setTimeout(() => pill.classList.remove('fx-blink'), 900);
    }
    entry.count = count;
    entry.freshUntil = Date.now() + MENU_COUNT_TTL;
  } else {
    showMenuCount(entry, 'error');
    entry.count = null;
    entry.freshUntil = 0;
  }
  syncRailDots();
}

function refreshMenuCounts({ group, route, force = false } = {}) {
  const shell = ui;
  if (!shell) return;
  for (const entry of shell.menuCounts) {
    // Purchases share change events, but opening one flyout never loads its sibling.
    const related = force && group === 'purchase' && entry.group === 'purchase-import';
    if ((group && group !== entry.group && !related) || (route && route !== entry.route)) continue;
    if (entry.lazy && !entry.opened) {
      if (force || !group) continue;
      entry.opened = true;
    }
    if (entry.pending) {
      if (force) entry.dirty = true;
      continue;
    }
    if (!force && entry.freshUntil > Date.now()) continue;
    loadMenuCount(shell, entry);
  }
}

window.addEventListener(DOCUMENT_LISTS_CHANGED, event => refreshMenuCounts({ group: event.detail, force: true }));
window.addEventListener(DOCUMENT_YEAR_CHANGED, event => refreshMenuCounts({ route: event.detail, force: true }));

// Reuse the shell's SVG set. Unknown module pages keep a document icon.
const pageSymbols = {
  requests: 'inbox', create: 'plus', 'import-create': 'plus', drafts: 'edit', legacy: 'clock',
  trash: 'trash', settings: 'settings', 'history-overview': 'chart', 'import-history-overview': 'chart',
  domestic: 'cart', import: 'cart', 'domestic-receive': 'inbox', 'import-receive': 'inbox',
  history: 'clock', 'import-history': 'clock', tracking: 'compass', shipments: 'truck', simulate: 'calculator',
  list: 'folder', analysis: 'chart', milestones: 'flag', 'income-register': 'money', 'sales-history': 'chart',
  expenses: 'calculator', 'company-costs': 'database', profit: 'trend-up', guarantees: 'lock',
  customers: 'users', products: 'cart', suppliers: 'truck', company: 'home', users: 'users',
  'access-log': 'clock', 'doc-types': 'folder', backup: 'database',
};
// A document list may canonicalize its bare menu link to /year/<remembered>.
// Scope, document IDs and other filters still represent different destinations.
function selectMenuLink(ev) {
  const href = ev.currentTarget.getAttribute('href');
  const current = href === location.hash || (location.hash.startsWith(href + '/year/') &&
    location.hash === href + '/year/' + rememberedDocumentYear(href.slice(2)));
  ui.returnTo = null;
  closeDrawer();
  closeFlyouts({ focus: current });
  if (current && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) ev.preventDefault();
}

function buildNav() {
  const nav = ui.nav;
  ui.menuCounts = [];
  const link = (item, label, ico, group) => {
    const unit = menuCountUnit(item.route);
    const pill = unit ? h('span', { class: 'nav-count', hidden: true, 'aria-hidden': 'true' }) : null;
    const el = h('a', {
      href: `#/${item.route}`, dataset: { route: item.route },
      onclick: selectMenuLink,
    }, ico ? h('span', { class: 'ico' }, icon(ico)) : null, h('span', { class: 'lbl' }, label), pill);
    if (pill) ui.menuCounts.push({ route: item.route, group, label, unit, link: el, pill, lazy: isLazyMenuCount(item.route) });
    return el;
  };

  ui.menu = menuForUser();
  nav.replaceChildren(...ui.menu.map((g) => {
    if (g.single && g.items.length === 1) {
      const entry = link(g.items[0], g.label, g.icon);
      entry.dataset.group = g.key;
      return entry;
    }
    const subId = `nav-sub-${g.key}`;
    const groupIcon = h('span', { class: 'ico' }, icon(g.icon), h('span', { class: 'nav-dot', hidden: true, 'aria-hidden': 'true' }));
    const groupLabel = h('span', { class: 'lbl' }, g.label);
    const chevron = h('span', { class: 'chev', 'aria-hidden': 'true' }, icon('chevron', 'sm'));
    const toggle = {
      type: 'button', 'aria-expanded': 'false', 'aria-controls': subId,
      onclick: (ev) => toggleFly(ev.currentTarget.closest('.nav-group'), ev.detail === 0),
    };
    const title = g.landing
      ? h('div', { class: 'nav-title nav-title-split' },
          h('a', { href: '#/' + g.landing.route, onclick: selectMenuLink }, groupIcon, groupLabel),
          h('button', { ...toggle, 'aria-label': 'เมนูย่อย' + g.label }, chevron))
      : h('button', { ...toggle, class: 'nav-title' }, groupIcon, groupLabel, chevron);
    const back = h('button', { type: 'button', class: 'fly-back', 'aria-label': 'กลับเมนูหลัก',
      onclick: () => closeFlyouts({ focus: true }) }, icon('back'), 'กลับ');
    const head = h('div', { class: 'fly-head' }, back, h('span', { class: 'ico' }, icon(g.icon)),
      h('strong', {}, g.label), h('button', { type: 'button', class: 'fly-close', 'aria-label': 'ปิดเมนูย่อย',
        onclick: () => closeFlyouts({ focus: true }) }, icon('close', 'sm')));
    return h('div', { class: 'nav-group', dataset: { group: g.key } }, title,
      h('div', { class: 'nav-sub', id: subId, role: 'group', 'aria-label': g.label }, head,
        h('div', { class: 'fly-list' }, g.items.map(item =>
          link(item, item.label, pageSymbols[item.route.split('/')[1]] || 'quote', g.key)))));
  }));
  ui.navInd = h('span', { class: 'nav-ind', 'aria-hidden': 'true' });
  nav.append(ui.navInd);
  // Keep the marker and open panel aligned when fonts or counts change.
  navWatch?.disconnect();
  if (typeof ResizeObserver === 'function') {
    navWatch = new ResizeObserver(() => { syncNavInd(); placeFly(); });
    for (const panel of nav.querySelectorAll('.nav-sub')) navWatch.observe(panel);
    for (const el of nav.children) if (el !== ui.navInd) navWatch.observe(el);
  }
  refreshMenuCounts();
}

function drawUser() {
  const u = user();
  if (!ui || !u) return;
  const role = ROLE_LABEL[u.role] || u.role;
  // the person's name (erp_users.staff_name); the login name while none was entered
  const name = staffName(u);
  ui.avatar.textContent = (name || '?').charAt(0).toUpperCase();
  ui.whoName.textContent = name;
  ui.whoRole.textContent = role;
  ui.menuName.textContent = name;
  ui.menuRole.textContent = [u.position, role, name !== u.name ? 'ชื่อผู้ใช้ ' + u.name : ''].filter(Boolean).join(' · ');
  ui.userBtn.title = `${name} · ${role}`;
}

function openDrawer() {
  if (!ui) return;
  ui.shell.classList.add('nav-open');
  ui.menuBtn.setAttribute('aria-expanded', 'true');
  (ui.nav.querySelector('.current > .nav-title-split > a, .current > button.nav-title, :scope > a.active')
    || ui.nav.querySelector('a, button'))?.focus();
}
function closeDrawer() {
  if (!ui || !ui.shell.classList.contains('nav-open')) return;
  const hadFocus = ui.sidebar.contains(document.activeElement);
  closeFlyouts();
  ui.shell.classList.remove('nav-open');
  ui.menuBtn.setAttribute('aria-expanded', 'false');
  if (hadFocus) ui.menuBtn.focus();
}

function openUserMenu() {
  if (!ui) return;
  ui.userMenu.classList.remove('closing');
  ui.userMenu.hidden = false;
  ui.userBtn.setAttribute('aria-expanded', 'true');
  ui.userMenu.querySelector('.menu-item')?.focus();
}
function closeUserMenu({ focus = false } = {}) {
  if (!ui || ui.userMenu.hidden || ui.userMenu.classList.contains('closing')) return;
  const menu = ui.userMenu;
  if (fxOn()) {   // leaves the way it came
    menu.classList.add('closing');
    setTimeout(() => { menu.classList.remove('closing'); menu.hidden = true; }, 120);
  } else menu.hidden = true;
  ui.userBtn.setAttribute('aria-expanded', 'false');
  if (focus) ui.userBtn.focus();
}

async function enterShell() {
  splash('กำลังโหลดเมนู…');
  await loadModules();

  const collapsed = navCollapsedSaved();
  const collapseLabel = h('span', { class: 'lbl' }, collapsed ? 'กางเมนู' : 'พับเมนู');
  const collapseBtn = h('button', {
    class: 'nav-collapse', type: 'button', 'aria-controls': 'erp-nav',
    'aria-expanded': String(!collapsed),
    'aria-label': collapsed ? 'กางเมนูหลัก' : 'พับเมนูหลัก',
    title: collapsed ? 'กางเมนูหลัก' : 'พับเมนูหลัก',
    onclick: () => applyNavCollapsed(!ui.shell.classList.contains('nav-collapsed')),
  }, icon('panel'), collapseLabel);
  const nav = h('nav', { class: 'nav', id: 'erp-nav', 'aria-label': 'เมนูหลัก' });
  const avatar = h('span', { class: 'avatar', 'aria-hidden': 'true' });
  const whoName = h('span', { class: 'n' });
  const whoRole = h('span', { class: 'r' });
  const menuName = h('div', { class: 'n' });
  const menuRole = h('div', { class: 'r' });
  const themeBtn = h('button', { class: 'icon-btn', type: 'button', onclick: () => applyTheme(currentTheme() === 'light' ? 'dark' : 'light', { fade: true }) });
  const menuBtn = h('button', {
    class: 'icon-btn menu-btn', type: 'button', title: 'เมนู', 'aria-label': 'เมนู', 'aria-expanded': 'false',
    onclick: () => (ui.shell.classList.contains('nav-open') ? closeDrawer() : openDrawer()),
  }, icon('menu'));
  const crumbs = h('div', { class: 'crumbs' });
  const clock = h('div', { class: 'top-clock', role: 'group', 'aria-label': 'เวลาปัจจุบันและเวลาที่ใช้งาน' });
  const userBtn = h('button', {
    class: 'user-btn', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
    onclick: () => (ui.userMenu.hidden || ui.userMenu.classList.contains('closing') ? openUserMenu() : closeUserMenu()),
  }, avatar, h('span', { class: 'who' }, whoName, whoRole), icon('chevron-down', 'sm'));
  // one switch for every effect of the screens, kept on this computer (core.js setFx)
  const fxMark = h('span', { class: 'menu-check' }, fxWanted() ? null : icon('check', 'sm'));
  const fxItem = h('button', {
    class: 'menu-item', role: 'menuitemcheckbox', type: 'button', 'aria-checked': String(!fxWanted()),
    title: 'ปิดการเคลื่อนไหวและลูกเล่นของหน้าจอบนเครื่องนี้',
    onclick: () => {
      const less = fxWanted();
      setFx(!less);
      fxItem.setAttribute('aria-checked', String(less));
      fxMark.replaceChildren(...(less ? [icon('check', 'sm')] : []));
      syncNavInd();
    },
  }, icon('sparkle'), h('span', { style: 'flex:1' }, 'ลดเอฟเฟกต์'), fxMark);
  const userMenu = h('div', { class: 'menu', role: 'menu', hidden: true, 'aria-label': 'บัญชีของฉัน' },
    h('div', { class: 'menu-head' }, menuName, menuRole),
    h('a', { class: 'menu-item', role: 'menuitem', href: `#/${PIN_ROUTE}`, onclick: () => closeUserMenu() }, icon('key'), 'เปลี่ยน PIN'),
    fxItem,
    h('div', { class: 'menu-sep' }),
    h('button', { class: 'menu-item danger', role: 'menuitem', type: 'button', onclick: () => { closeUserMenu(); logout(); } }, icon('logout'), 'ออกจากระบบ'));
  userMenu.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    ev.preventDefault();
    const items = [...userMenu.querySelectorAll('.menu-item')];
    const i = items.indexOf(document.activeElement);
    items[(i + (ev.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  });
  const page = h('main', { class: 'page', id: 'page', tabindex: '-1' });
  const frameHost = h('div', { class: 'frame-host', hidden: true });
  const sidebar = h('aside', { class: 'sidebar' },
    h('a', { class: 'side-brand', href: '#/', 'aria-label': APP_NAME, onclick: (ev) => { ev.preventDefault(); navigate(''); } },
      surveyMark(),
      h('div', null, h('div', { class: 'name' }, APP_NAME), h('div', { class: 'tag' }, 'Survey Engineer Intertech'))),
    nav);
  const navTip = h('div', { class: 'nav-tip', role: 'tooltip', hidden: true });
  const shell = h('div', { class: collapsed ? 'shell nav-collapsed' : 'shell' },
    h('a', { class: 'skip-link', href: '#/', onclick: (ev) => { ev.preventDefault(); (ui.frameHost.hidden ? ui.page : ui.frame)?.focus(); } }, 'ข้ามไปที่เนื้อหา'),
    sidebar,
    h('div', { class: 'scrim', onclick: () => closeDrawer() }),
    h('div', { class: 'main' },
      h('header', { class: 'topbar' }, menuBtn, collapseBtn, crumbs, clock, themeBtn, h('div', { class: 'menu-wrap' }, userBtn, userMenu)),
      page, frameHost),
    navTip);

  ui = { shell, sidebar, nav, avatar, whoName, whoRole, menuName, menuRole, themeBtn, menuBtn, collapseBtn, collapseLabel, navTip, crumbs, userBtn, userMenu, page, frameHost, frame: null, menu: [], active: null, offsets: new Map() };
  app.replaceChildren(shell);
  shellEvents?.abort();
  shellEvents = new AbortController();
  const listen = { signal: shellEvents.signal };
  mountBackToTop(shell, page, frameHost, shellEvents.signal);
  mountClock(clock, h, shellEvents.signal);
  nav.addEventListener('mouseover', (ev) => { const item = railItem(ev.target); if (item) showNavTip(item); }, listen);
  nav.addEventListener('mouseout', (ev) => { if (!railItem(ev.relatedTarget)) hideNavTip(); }, listen);
  nav.addEventListener('focusin', (ev) => { const item = railItem(ev.target); if (item) showNavTip(item); }, listen);
  nav.addEventListener('focusout', () => hideNavTip(), listen);
  nav.addEventListener('keydown', navKeys, listen);
  window.addEventListener('resize', () => { syncNavInd(); placeFly(); }, listen);
  nav.addEventListener('scroll', () => { hideNavTip(); placeFly(); }, { ...listen, passive: true });
  const dismissOutside = (ev) => {
    if (!ev.target.closest?.('.nav-group.fly')) closeFlyouts();
  };
  document.addEventListener('pointerdown', dismissOutside, listen);
  document.addEventListener('focusin', dismissOutside, listen);
  window.addEventListener('blur', () => {
    if (document.activeElement?.tagName === 'IFRAME') closeFlyouts();
  }, listen);
  wideMenu.addEventListener('change', () => {
    closeDrawer(); closeFlyouts(); hideNavTip(); notifyLayout();
  }, listen);
  disposeChat?.();
  disposeChat = mountChat(shell, { visible: allowed, ask: (body, signal) => invokeChat(sb, body, signal) });
  applyTheme(currentTheme(), { save: false });
  buildNav();
  drawUser();
  const userId = user().id;
  const active = () => !listen.signal.aborted && user()?.id === userId;
  const visible = key => active() && !hiddenNavGroups.has(routeInfo(key).group)
    && allowed(key) && !!findPage(key) && !modules.some(m => m.broken && m.id === key.split('/')[0]);
  const tools = {
    signal: listen.signal, userId, visible,
    navigate: path => { if (active()) navigate(path); },
    menu: () => active() ? menuForUser() : [],
  };
  ui.quick = mountQuickTools({ ...tools, shell, themeBtn });
  mountSearch({ ...tools, button: ui.quick.search });
  mountAlerts({ ...tools, button: ui.quick.alerts });
  disposeMenuLinks?.();
  disposeMenuLinks = watchMenuLinks();
  await route();
}

async function logout() {
  const guard = leaveGuard();   // unsaved input on the page: ask about it first
  if (guard && !(await guard())) return;
  if (!(await confirmBox('ออกจากระบบตอนนี้?', { okText: 'ออกจากระบบ' }))) return;
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  setLeaveGuard(null);   // the user chose to sign out: no question about the form left behind after the next sign-in
  disposeChat?.(); disposeChat = null;
  disposeMenuLinks?.(); disposeMenuLinks = null;
  shellEvents?.abort(); shellEvents = null;
  dropFormDrafts();
  navToken++;
  clearSessionStart();
  await session.signOut({ log: true });
  history.replaceState(null, '', location.pathname + location.search);
  await showLogin();
}

/* ============================================================ router */
function parseHash(hash = location.hash) {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  if (parts[0] === 'timeline' && ['calendar', 'board?view=calendar'].includes(parts[1])) return ['timeline', 'board'];
  return parts;
}

function navigate(path) {
  const target = '#/' + String(path || '').replace(/^#?\/*/, '');
  if (location.hash === target) return;
  if (ui) ui.returnTo = ui.origin && target === '#/' + ui.origin.route ? ui.origin : null;
  location.hash = target;
}

/** Mark the open page in the sidebar and write the top bar ("group › page"). */
function setActive(routeKey, title, menuKey = routeKey) {
  const info = menuKey ? routeInfo(menuKey) : { group: null, groupLabel: '', under: '' };
  const under = info.under || menuKey;
  let activeGroup = null;
  for (const a of ui.nav.querySelectorAll('a')) {
    const on = !!under && a.dataset.route === under;
    a.classList.toggle('active', on);
    if (on) { a.setAttribute('aria-current', 'page'); activeGroup = a.closest('.nav-group'); } else a.removeAttribute('aria-current');
  }
  for (const g of ui.nav.querySelectorAll('.nav-group')) {
    g.classList.toggle('current', g === activeGroup);
  }
  (activeGroup || ui.nav.querySelector(':scope > a.active'))?.scrollIntoView({ block: 'nearest' });
  syncNavInd();

  ui.active = { routeKey, title, menuKey };
  ui.shell.dataset.area = info.group || 'settings';
  syncFxArea();
  ui.page.dataset.symbol = ui.menu.find(g => g.key === info.group)?.icon ||
    (routeKey === 'purchase/orders' ? 'cart' : info.group === 'insights' ? 'chart' : 'settings');
  const withGroup = info.groupLabel && info.groupLabel !== title;
  ui.crumbs.replaceChildren(
    h('span', { class: 'crumb-symbol', 'aria-hidden': 'true' }, icon(ui.page.dataset.symbol)),
    ...(withGroup ? [h('span', { class: 'grp' }, info.groupLabel), h('span', { class: 'sep', 'aria-hidden': 'true' }, icon('chevron', 'sm'))] : []),
    h('span', { class: 'here' }, title));
  document.title = `${title} · ${APP_NAME}`;
}

function pageMessage(el, { icon: ico, title, text, action }) {
  el.replaceChildren(h('div', { class: 'card empty' },
    h('div', { class: 'big-ico' }, icon(ico)), h('div', { class: 't' }, title), text ? h('div', null, text) : null,
    action ? h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: action.onClick }, action.label)) : null));
}

// Only the mounted shell retains offsets. History identifies a visit, never a
// document or account. A fresh link to the same list gets a fresh entry.
function visitKey() {
  const key = window.navigation?.currentEntry?.key;
  if (key) return key;
  if (history.state?.erpVisit) return history.state.erpVisit;
  const id = crypto.randomUUID?.() || String(performance.timeOrigin + performance.now());
  history.replaceState({ ...history.state, erpVisit: id }, '');
  return id;
}

function changeVisit(old, routeKey, parts, top) {
  const key = visitKey();
  const saved = key !== ui.visit && ui.offsets.get(key);
  ui.offsets.delete(key);
  if (ui.visit && ui.visit !== key && ui.active?.routeKey) {
    ui.offsets.set(ui.visit, { route: ui.active.routeKey, top });
    if (ui.offsets.size > 64) ui.offsets.delete(ui.offsets.keys().next().value);
  }
  ui.visit = key;
  const parent = ui.returnTo?.route === routeKey && parts.length === 2 ? ui.returnTo.top : 0;
  ui.returnTo = null;
  // Only a direct list → detail → "back to list" via the module's navigate().
  // In particular, clicking a menu from a detail is still a new visit.
  ui.origin = old === '#/' + routeKey && parts.length === 3 && parts[2] !== 'new' &&
    ['projects/list', 'purchase/tracking', 'finance/invoices', 'sales/customers', 'sales/products', 'sales/quotations'].includes(routeKey)
    ? { route: routeKey, top } : null;
  return saved?.route === routeKey ? saved.top : parent;
}

// Lists can render after mount resolves. Wait for the actual height, but yield
// immediately to the user, an error focus, or a different page.
function restoreWhenReady(inner, top) {
  const owner = ui;
  const { page, shell } = owner;
  const controller = new AbortController();
  const observer = new ResizeObserver(restore);
  const stop = () => {
    controller.abort();
    observer.disconnect();
    clearTimeout(timer);
    owner.stopRestore = null;
  };
  const timer = setTimeout(stop, 5000);
  owner.stopRestore = stop;
  const options = { capture: true, passive: true, signal: controller.signal };
  shellEvents.signal.addEventListener('abort', stop, options);
  // Before the list has painted keyboard focus may still be on the body.
  window.addEventListener('keydown', stop, options);
  for (const type of ['pointerdown', 'wheel', 'touchstart']) shell.addEventListener(type, stop, options);
  page.addEventListener('scroll', () => { if (page.scrollTop) stop(); }, options);
  function restore() {
    if (controller.signal.aborted) return;
    if (!inner.isConnected || page.scrollTop || inner.contains(document.activeElement)) return stop();
    if (page.scrollHeight - page.clientHeight < top) return;
    stop();
    page.scrollTop = top;
  }
  observer.observe(inner);
}

async function route(old = '') {
  if (!ui || !user()) return;
  const original = parseHash();
  let parts = purchaseBookmark(original);
  if (parts !== original) history.replaceState(history.state, '', '#/' + parts.map(encodeURIComponent).join('/'));
  const first = ui.menu[0]?.items[0]?.route;
  if (!parts.length && first) { history.replaceState(null, '', '#/' + first); return route(); }

  const token = ++navToken;
  ui.quick?.reset();
  ui.stopRestore?.();
  const previousTop = ui.page.hidden ? 0 : ui.page.scrollTop; // before cleanup can remove the list
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  closeModals(); // a question asked by the page the user just left must not hang over the next page
  setLeaveGuard(null);
  closeDrawer();
  closeFlyouts();
  closeUserMenu();

  // Which page? '#/module' alone opens the first page of that module this user may see.
  const mod = modules.find((m) => m.id === parts[0]);
  let page = null;
  let denied = !parts.length;
  if (mod?.broken) {
    page = mod.pages[0];
    denied = !allowed(`${mod.id}/${parts[1] || page.id}`);
  }
  else if (mod && parts[1]) {
    const known = mod.pages.find((p) => p.id === parts[1]);
    page = findPage(`${mod.id}/${parts[1]}`);
    // the page exists but the role (page.visible / nav need) or the user's menu setting hides it
    denied = !!known && (!page || !allowed(`${mod.id}/${parts[1]}`));
    if (!denied && page?.redirect) {
      const target = findPage(page.redirect);
      if (target && allowed(page.redirect)) {
        const tail = parts.slice(2);
        const year = !tail.length && rememberedDocumentYear(parts.slice(0, 2).join('/'));
        parts = [...page.redirect.split('/'), ...(year ? ['year', year] : tail)];
        history.replaceState(history.state, '', '#/' + parts.map(encodeURIComponent).join('/'));
        page = target;
      } else denied = true;
    }
  } else if (mod?.id === 'quotation') {
    const landing = ui.menu.find(({ key }) => key === mod.id)?.landing;
    page = landing ? findPage(landing.route) : null;
    denied = !page;
    if (page) history.replaceState(history.state, '', '#/' + landing.route);
  } else if (mod) {
    const pages = visiblePages(mod);
    page = pages.find((p) => allowed(`${mod.id}/${p.id}`)) || null;
    denied = !page && mod.pages.length > 0;
  }
  const routeKey = mod && page && !mod.broken ? `${mod.id}/${page.id}` : (mod && parts[1] ? `${mod.id}/${parts[1]}` : '');

  const restoreTop = changeVisit(old, routeKey, parts, previousTop);
  if (page?.frame && !denied) {
    setActive(routeKey, routeInfo(routeKey).label || page.title);
    ui.page.hidden = true;
    ui.frameHost.hidden = false;
    if (!ui.frame) {
      ui.frame = h('iframe', { src: page.frame, title: page.title, 'data-editable': String(can('write')) });
      ui.frame.addEventListener('load', () => applyTheme(currentTheme(), { save: false }));
      ui.frameHost.append(ui.frame);
    }
    ui.quick?.visit(routeKey, [], ui.frameHost);
    return;
  }

  ui.frameHost.hidden = true;
  ui.page.hidden = false;
  // fx-page-in: the page rises into place; fx-fresh: the tables it draws first bring their rows in one by one
  const inner = h('div', { class: restoreTop ? 'page-inner' : 'page-inner fx-page-in fx-fresh' });
  ui.page.replaceChildren(inner);
  const settle = () => setTimeout(() => inner.classList.remove('fx-fresh'), 900);
  ui.page.scrollTop = 0;

  if (denied) {
    setActive('', 'ไม่มีสิทธิ์เข้าเมนูนี้');
    pageMessage(inner, { icon: 'lock', title: 'ไม่มีสิทธิ์เข้าเมนูนี้', text: 'บัญชีของคุณไม่ได้เปิดใช้เมนูนี้ หากต้องใช้งาน กรุณาแจ้งผู้ดูแลระบบ',
      action: first ? { label: 'ไปยัง' + ui.menu[0].items[0].label, onClick: () => navigate(first) } : null });
    return;
  }
  if (!page) {
    setActive('', 'ไม่พบหน้านี้');
    pageMessage(inner, { icon: 'compass', title: 'ไม่พบหน้านี้', text: 'ลิงก์อาจไม่ถูกต้อง หรือหน้านี้ถูกย้ายแล้ว',
      action: first ? { label: 'ไปยัง' + ui.menu[0].items[0].label, onClick: () => navigate(first) } : null });
    return;
  }

  const ctx = { params: parts.slice(2), navigate };
  const title = routeInfo(routeKey).label || page.title;
  // A PO detail URL has no type. Wait for the current visit's row before highlighting a list.
  if (routeKey === 'purchase/orders' && yearParams(ctx.params)[0]) {
    const hash = location.hash;
    ctx.onOrderMenu = menuKey => {
      if (token !== navToken || !inner.isConnected || hash !== location.hash || !allowed(routeKey)) return;
      if (ui.active.menuKey !== menuKey) setActive(routeKey, title, menuKey);
    };
  }
  setActive(routeKey, title, ctx.onOrderMenu ? '' : routeKey);
  if (restoreTop) restoreWhenReady(inner, restoreTop);
  try {
    const ret = await page.mount(inner, ctx);
    if (typeof ret === 'function') { if (token === navToken) cleanup = ret; else { try { ret(); } catch (e) { console.error(e); } } }
    if (token === navToken && !mod.broken) ui.quick?.visit(routeKey, parts.slice(2), inner);
  } catch (e) {
    console.error(`page ${routeKey}`, e);
    if (token === navToken) {
      ui.stopRestore?.();
      pageMessage(inner, { icon: 'alert', title: 'เปิดหน้านี้ไม่สำเร็จ', text: dbError(e), action: { label: 'ลองใหม่', onClick: () => route() } });
    }
  } finally { settle(); }
}

// Unsaved input (see setLeaveGuard): Back or a typed address first puts the old address back, asks, and only then leaves.
let leaveAsked = false, leaveAgreed = false;
window.addEventListener('hashchange', async (ev) => {
  const guard = leaveGuard();
  const old = ev.oldURL ? new URL(ev.oldURL).hash : '';
  if (guard && !leaveAgreed && old && old !== location.hash) {
    // Do not copy the destination visit key into the form entry on older browsers.
    const state = history.state;
    history.pushState(state?.erpVisit ? { ...state, erpVisit: ui?.visit } : state, '', old);
    if (leaveAsked) return;
    leaveAsked = true;
    let ok = false;
    try { ok = await guard(); } finally { leaveAsked = false; }
    if (!ok) { if (ui) ui.returnTo = null; return; }
    leaveAgreed = true;
    history.back();                              // to the entry the user was going to
    return;
  }
  leaveAgreed = false;
  // Only transitions within the same mounted route key may return true.
  let handled = false;
  try { handled = !!cleanup?.handleHashChange?.(old, location.hash); }
  catch (error) { console.error(error); }
  if (handled) return;
  route(old);
});
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || !ui || ev.defaultPrevented || document.querySelector('dialog[open], .modal')) return;
  if (ui.nav.querySelector('.fly')) {
    ev.preventDefault();
    closeFlyouts({ focus: true });
    return;
  }
  if (!ui.userMenu.hidden) closeUserMenu({ focus: true });
  else closeDrawer();
});
document.addEventListener('pointerdown', (ev) => {
  if (ui && !ui.userMenu.hidden && !ui.userMenu.parentElement.contains(ev.target)) closeUserMenu();
});
window.addEventListener('blur', () => closeUserMenu());   // a click inside the Timeline frame

// Name, role or menu rights of the signed-in user changed (the admin edited their own row).
window.addEventListener('erp:user-changed', () => {
  if (!ui) return;
  drawUser();
  buildNav();
  disposeMenuLinks?.();
  disposeMenuLinks = watchMenuLinks();
  const open = ui.active?.routeKey;
  if (open && (!findPage(open) || !allowed(open))) route();
  else if (ui.active) setActive(ui.active.routeKey, ui.active.title, ui.active.menuKey);
});

// Signed out elsewhere (another tab, expired login): start clean at the login screen.
let authIdentity = null;
sb.auth.onAuthStateChange((event, next) => {
  const nextId = next?.user?.id || null;
  if (event === 'SIGNED_IN' && authIdentity && nextId !== authIdentity && ui) {
    shellEvents?.abort();
    disposeChat?.(); disposeChat = null;
    setTimeout(() => location.reload(), 0);
  }
  authIdentity = nextId;
  if (event === 'SIGNED_OUT') {
    shellEvents?.abort();
    disposeChat?.(); disposeChat = null;
    if (user()) setTimeout(() => location.reload(), 0);
  }
});

boot();
