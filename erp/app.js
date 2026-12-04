// ERP Survey — boot, login, sidebar, hash router.
import { sb, user, h, toast, confirmBox, authCall, session, ROLE_LABEL, dbError } from './core.js';
import MODULE_IDS from './modules/registry.js';

const app = document.getElementById('app');
const THEME_KEY = 'erp-theme';
const LAST_NAME_KEY = 'erp-last-name';
const APP_NAME = 'ERP Survey';
const PIN_RE = /^[0-9]{4,8}$/;

// Built-in entry: the original Timeline Board page, kept alive in an iframe.
const TIMELINE = { id: 'timeline', title: 'Timeline', icon: '🗓️', order: 5, pages: [{ id: 'board', title: 'Timeline', frame: 'timeline.html' }] };

let modules = null;      // loaded once per page load
let ui = null;           // shell elements while logged in
let cleanup = null;      // cleanup function of the mounted page
let navToken = 0;

/* ============================================================ theme (shared with timeline.html) */
const currentTheme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
function applyTheme(theme, { save = true } = {}) {
  document.documentElement.dataset.theme = theme;
  if (save) { try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage blocked */ } }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f3f7ff' : '#040a1a');
  if (ui?.themeBtn) {
    ui.themeBtn.textContent = theme === 'light' ? '🌙' : '☀️';
    ui.themeBtn.title = theme === 'light' ? 'เปลี่ยนเป็นโหมดมืด' : 'เปลี่ยนเป็นโหมดสว่าง';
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
  app.replaceChildren(h('div', { class: 'login-wrap' }, h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' ', text)));
}

function fatal(message, retry) {
  ui = null;
  const btn = h('button', { class: 'btn primary', type: 'button', onclick: retry }, 'ลองใหม่');
  app.replaceChildren(h('div', { class: 'login-wrap' },
    h('div', { class: 'login-card center' },
      h('div', { style: 'font-size:34px;margin-bottom:6px' }, '📡'),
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
function brandBlock(sub) {
  return [
    h('div', { class: 'login-brand' }, h('div', { class: 'logo' }, 'SE'), h('h1', null, APP_NAME)),
    h('p', { class: 'sub' }, sub),
  ];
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
  const infoBox = notice ? h('div', { class: 'form-error', style: 'background:rgba(96,165,250,.12);border-color:rgba(96,165,250,.35);color:var(--text)' }, notice) : null;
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
  const setError = (msg) => { errBox.textContent = msg || ''; errBox.hidden = !msg; };
  const form = h('form', { novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    if (busy) return;
    setError('');
    const vals = {};
    for (const f of fields) vals[f.key] = f.pin ? inputs[f.key].value : inputs[f.key].value.trim().replace(/\s+/g, ' ');
    busy = true; btn.disabled = true;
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
    busy = false; btn.disabled = false; btn.textContent = label;
    const target = inputs[focusKey] || null;
    if (target) { target.focus(); target.select(); }
  } }, infoBox, errBox, rows, btn);

  app.replaceChildren(h('div', { class: 'login-wrap' },
    h('div', { class: 'login-card' }, brandBlock(sub), form, note ? h('div', { class: 'login-note' }, note) : null)));
  const first = fields.find((f) => !f.value) || fields[0];
  inputs[first.key].focus();
}

function renderLogin(notice) {
  let lastName = '';
  try { lastName = localStorage.getItem(LAST_NAME_KEY) || ''; } catch { /* storage blocked */ }
  authForm({
    sub: 'Survey Engineer Intertech · เข้าสู่ระบบด้วยชื่อและ PIN',
    notice,
    submitText: 'เข้าสู่ระบบ',
    note: 'ลืม PIN? แจ้งผู้ดูแลระบบให้ตั้ง PIN ใหม่ให้',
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
      await session.start(res.session);
      try { localStorage.setItem(LAST_NAME_KEY, name); } catch { /* storage blocked */ }
      await enterShell();
      return null;
    },
  });
}

function renderSetup() {
  authForm({
    sub: 'ตั้งค่าผู้ดูแลระบบคนแรก · ทำครั้งเดียวตอนเริ่มใช้ระบบ',
    submitText: 'สร้างผู้ดูแลและเข้าสู่ระบบ',
    note: 'ผู้ดูแลระบบเพิ่มผู้ใช้คนอื่นได้ภายหลังที่เมนู ตั้งค่า › ผู้ใช้ระบบ',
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
        id, title: id, icon: '⚠️', order: 999, broken: true,
        pages: [{ id: 'error', title: 'โหลดโมดูลไม่สำเร็จ', mount(el) {
          el.append(h('div', { class: 'card empty' }, h('div', { class: 'big' }, '⚠️'),
            h('div', { class: 't' }, `โหลดโมดูล "${id}" ไม่สำเร็จ`), h('div', null, 'กรุณาแจ้งผู้ดูแลระบบ ส่วนอื่นของระบบยังใช้งานได้ตามปกติ')));
        } }],
      };
    }
  }));
  modules = [...loaded, TIMELINE].sort((a, b) => (a.order ?? 500) - (b.order ?? 500));
  return modules;
}

const visiblePages = (mod) => mod.pages.filter((p) => typeof p.visible !== 'function' || p.visible());

/* ============================================================ shell */
function buildNav() {
  const nav = ui.nav;
  nav.replaceChildren();
  const link = (mod, page, label, icon) => h('a', {
    href: `#/${mod.id}/${page.id}`, dataset: { route: `${mod.id}/${page.id}` },
    onclick: (ev) => { closeDrawer(); if (ev.currentTarget.getAttribute('href') === location.hash) { ev.preventDefault(); route(); } },
  }, icon ? h('span', { class: 'ico' }, icon) : null, h('span', null, label));
  for (const mod of modules) {
    const pages = visiblePages(mod);
    if (!pages.length) continue;
    if (pages.length === 1 && mod.pages.length === 1) {
      nav.append(link(mod, pages[0], mod.title, mod.icon || '•'));
    } else {
      nav.append(h('div', { class: 'nav-group' },
        h('div', { class: 'nav-title' }, h('span', null, mod.icon || ''), h('span', null, mod.title)),
        pages.map((p) => link(mod, p, p.title, ''))));
    }
  }
}

function drawUser() {
  const u = user();
  if (!ui || !u) return;
  ui.avatar.textContent = (u.name || '?').trim().charAt(0).toUpperCase();
  ui.whoName.textContent = u.name;
  ui.whoName.title = u.name;
  ui.whoRole.textContent = ROLE_LABEL[u.role] || u.role;
}

function openDrawer() { ui?.shell.classList.add('nav-open'); ui?.menuBtn.setAttribute('aria-expanded', 'true'); }
function closeDrawer() { ui?.shell.classList.remove('nav-open'); ui?.menuBtn.setAttribute('aria-expanded', 'false'); }

async function enterShell() {
  splash('กำลังโหลดเมนู…');
  await loadModules();

  const nav = h('nav', { class: 'nav', 'aria-label': 'เมนูหลัก' });
  const avatar = h('div', { class: 'avatar' });
  const whoName = h('div', { class: 'n' });
  const whoRole = h('div', { class: 'r' });
  const themeBtn = h('button', { class: 'icon-btn', type: 'button', onclick: () => applyTheme(currentTheme() === 'light' ? 'dark' : 'light') });
  const logoutBtn = h('button', { class: 'icon-btn', type: 'button', title: 'ออกจากระบบ', 'aria-label': 'ออกจากระบบ', onclick: logout }, '⏻');
  const menuBtn = h('button', { class: 'icon-btn', type: 'button', title: 'เมนู', 'aria-label': 'เปิดเมนู', 'aria-expanded': 'false', onclick: () => (ui.shell.classList.contains('nav-open') ? closeDrawer() : openDrawer()) }, '☰');
  const topTitle = h('div', { class: 't' });
  const page = h('main', { class: 'page', id: 'page' });
  const frameHost = h('div', { class: 'frame-host', hidden: true });
  const shell = h('div', { class: 'shell' },
    h('aside', { class: 'sidebar' },
      h('a', { class: 'side-brand', href: '#/home', style: 'text-decoration:none;color:inherit', onclick: () => closeDrawer() },
        h('div', { class: 'logo' }, 'SE'),
        h('div', null, h('div', { class: 'name' }, APP_NAME), h('div', { class: 'tag' }, 'Survey Engineer Intertech'))),
      nav,
      h('div', { class: 'side-foot' }, avatar, h('div', { class: 'who' }, whoName, whoRole), themeBtn, logoutBtn)),
    h('div', { class: 'scrim', onclick: () => closeDrawer() }),
    h('div', { class: 'main' }, h('header', { class: 'topbar' }, menuBtn, topTitle), page, frameHost));

  ui = { shell, nav, avatar, whoName, whoRole, themeBtn, menuBtn, topTitle, page, frameHost, frame: null };
  app.replaceChildren(shell);
  applyTheme(currentTheme(), { save: false });
  buildNav();
  drawUser();
  await route();
}

async function logout() {
  if (!(await confirmBox('ออกจากระบบตอนนี้?', { okText: 'ออกจากระบบ' }))) return;
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  navToken++;
  await session.signOut();
  history.replaceState(null, '', location.pathname + location.search);
  await showLogin();
}

/* ============================================================ router */
function parseHash() {
  return location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
}

function navigate(path) {
  const target = '#/' + String(path || '').replace(/^#?\/*/, '');
  if (location.hash === target) route(); else location.hash = target;
}

function setActive(routeKey, title) {
  for (const a of ui.nav.querySelectorAll('a')) {
    const on = a.dataset.route === routeKey;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  ui.active = { routeKey, title };
  ui.topTitle.textContent = title;
  document.title = `${title} · ${APP_NAME}`;
}

function pageMessage(el, { icon, title, text, action }) {
  el.replaceChildren(h('div', { class: 'card empty' },
    h('div', { class: 'big' }, icon), h('div', { class: 't' }, title), text ? h('div', null, text) : null,
    action ? h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: action.onClick }, action.label)) : null));
}

async function route() {
  if (!ui || !user()) return;
  const parts = parseHash();
  if (!parts.length) { history.replaceState(null, '', '#/home'); return route(); }

  const token = ++navToken;
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  closeDrawer();

  const mod = modules.find((m) => m.id === parts[0]);
  const pages = mod ? visiblePages(mod) : [];
  const page = mod ? (parts[1] ? pages.find((p) => p.id === parts[1]) : pages[0]) : null;

  if (page?.frame) {
    setActive(`${mod.id}/${page.id}`, page.title);
    ui.page.hidden = true;
    ui.frameHost.hidden = false;
    if (!ui.frame) {
      ui.frame = h('iframe', { src: page.frame, title: page.title });
      ui.frame.addEventListener('load', () => applyTheme(currentTheme(), { save: false }));
      ui.frameHost.append(ui.frame);
    }
    return;
  }

  ui.frameHost.hidden = true;
  ui.page.hidden = false;
  const inner = h('div', { class: 'page-inner' });
  ui.page.replaceChildren(inner);
  ui.page.scrollTop = 0;

  if (!page) {
    setActive('', 'ไม่พบหน้านี้');
    pageMessage(inner, { icon: '🧭', title: 'ไม่พบหน้านี้', text: 'ลิงก์อาจไม่ถูกต้อง หรือคุณไม่มีสิทธิ์เปิดหน้านี้', action: { label: 'กลับหน้าภาพรวม', onClick: () => navigate('home') } });
    return;
  }

  setActive(`${mod.id}/${page.id}`, page.title);
  try {
    const ret = await page.mount(inner, { params: parts.slice(2), navigate });
    if (typeof ret === 'function') { if (token === navToken) cleanup = ret; else { try { ret(); } catch (e) { console.error(e); } } }
  } catch (e) {
    console.error(`page ${mod.id}/${page.id}`, e);
    if (token === navToken) {
      pageMessage(inner, { icon: '⚠️', title: 'เปิดหน้านี้ไม่สำเร็จ', text: dbError(e), action: { label: 'ลองใหม่', onClick: () => route() } });
    }
  }
}

window.addEventListener('hashchange', () => { route(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && ui?.shell.classList.contains('nav-open')) closeDrawer(); });
window.addEventListener('erp:user-changed', () => {
  if (!ui) return;
  drawUser();
  buildNav();
  if (ui.active) setActive(ui.active.routeKey, ui.active.title);
});

// Signed out elsewhere (another tab, expired login): start clean at the login screen.
sb.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT' && user()) setTimeout(() => location.reload(), 0);
});

boot();
