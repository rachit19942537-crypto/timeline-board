// Totals continue to honor the removed dashboard's saved menu restriction.
const QUOTATION_TOTALS_PERMISSION = 'quotation/dashboard';
// The page "ภาพรวมจัดซื้อ" was removed: totals of the current purchase orders follow both order lists.
const PURCHASE_TOTALS_PERMISSION = 'quotation-purchase/list';
const SUGGESTIONS = [
  [QUOTATION_TOTALS_PERMISSION, 'เดือนนี้เสนอราคาไปเท่าไร'],
  ['finance/income-register', 'เดือนนี้รับเงินตามงานใดบ้าง'],
  [PURCHASE_TOTALS_PERMISSION, 'ใบสั่งซื้อที่ยังรอรับของมีกี่ใบ', 'quotation-purchase/receive'],
  ['timeline/board', 'งานไหนเลยกำหนด'],
  ['projects/list', 'โครงการไหนอยู่ระหว่างดำเนินการ'],
  ['cost/history', 'มีงานคิดต้นทุนอะไรบ้าง'],
  ['purchase/suppliers', 'มีผู้ขายในทะเบียนกี่ราย'],
  ['finance/profit', 'ปีนี้รับเงินจริงเดือนละเท่าไร','finance/income-register'],
  [QUOTATION_TOTALS_PERMISSION, 'เดือนนี้บริษัทไหนเสนอมูลค่าสูงที่สุด'],
  [PURCHASE_TOTALS_PERMISSION, 'เดือนนี้สั่งซื้อในประเทศเท่าไร', 'quotation-purchase/domestic'],
  ['quotation/drafts', 'เดือนนี้มีใบเสนอราคาฉบับร่างกี่ใบ', 'quotation/quotes'],
  [QUOTATION_TOTALS_PERMISSION, 'ปีนี้ลูกค้ารายไหนมียอดเสนอราคาสูงที่สุด'],
  [PURCHASE_TOTALS_PERMISSION, 'ปีนี้สั่งซื้อจากต่างประเทศเท่าไร', 'quotation-purchase/import'],
  [PURCHASE_TOTALS_PERMISSION, 'มีใบสั่งซื้อฉบับร่างกี่ใบ'],
  ['finance/expenses', 'เดือนนี้จ่ายค่าใช้จ่ายจริงเท่าไร'],
  ['finance/receipts', 'มีใบแจ้งหนี้ค้างชำระที่ไม่กำหนดวันครบกี่ใบ'],
  ['timeline/board', 'วันนี้มีงานอะไรอยู่ระหว่างทำ'],
  ['timeline/board', 'งานไหนจะเริ่มใน 7 วันข้างหน้า'],
  ['timeline/board', 'มีงานที่เสร็จแล้วกี่งาน'],
  ['projects/list', 'มีโครงการไหนอยู่ขั้นเสนอราคา'],
  ['projects/list', 'มีโครงการที่เสร็จแล้วกี่โครงการ'],
  ['projects/list', 'มีโครงการที่พักไว้กี่โครงการ'],
  ['cost/history', 'มีงานคิดต้นทุนของ SEI กี่งาน'],
  ['cost/history', 'มีงานคิดต้นทุนของ BDS กี่งาน'],
  ['cost/history', 'มีงานคิดต้นทุนของ SH กี่งาน'],
  ['sales/customers', 'มีลูกค้าในทะเบียนกี่ราย'],
  ['sales/customers', 'ขอดูรายชื่อลูกค้าที่ใช้งานอยู่'],
  ['purchase/suppliers', 'ขอดูรายชื่อผู้ขายและประเทศ'],
];
const ERRORS = {
  offline: 'ออฟไลน์อยู่ เชื่อมต่ออินเทอร์เน็ตแล้วส่งอีกครั้ง',
  rate_limit: 'ถามครบจำนวนในช่วงนี้แล้ว กรุณารอ 10 นาทีแล้วลองอีกครั้ง',
  session_expired: 'หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบอีกครั้ง',
  not_allowed: 'บัญชีนี้ยังไม่มีสิทธิ์อ่านข้อมูลที่ขอ',
  no_ai: 'ยังไม่ได้ตั้งค่า AI กรุณาแจ้งผู้ดูแลระบบ',
  timeout: 'ใช้เวลาค้นหานานเกินไป ลองระบุเดือนหรือเลขที่เอกสาร',
  narrow_range: 'มีข้อมูลมากเกินกว่าจะสรุปได้ครบ ลองระบุบริษัทหรือช่วงวันที่ให้แคบลง',
  read_failed: 'อ่านข้อมูล ERP ไม่สำเร็จ กรุณาลองอีกครั้ง',
  provider_busy: 'ผู้ให้บริการ AI กำลังรับคำถามจำนวนมาก กรุณาลองอีกครั้ง',
  answer_limit: 'ยังสรุปไม่ครบ ลองแยกคำถามเป็นหัวข้อหรือระบุช่วงเวลา',
  bad_request: 'กรุณาระบุคำถามไม่เกิน 1,200 ตัวอักษร',
};
const paths = {
  chat: 'M4 4h16a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2h-8l-6 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M7 9h10 M7 13h6',
  close: 'M6 6l12 12 M18 6L6 18',
  send: 'M3 11l18-8-6 18-4-7-8-3z M11 14L21 3',
  clear: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 10v7 M14 10v7',
  doc: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h5',
};
function glyph(name) {
  const ns = 'http://www.w3.org/2000/svg',
    svg = document.createElementNS(ns, 'svg'),
    path = document.createElementNS(ns, 'path');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.8',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    svg.setAttribute(k, v);
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}
function button(label, cls, ico) {
  const b = node('button', cls);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  if (ico) b.append(glyph(ico));
  else b.textContent = label;
  return b;
}
const route =
  /^(?:projects\/list|bids\/list|sales\/quotations|quotation-purchase\/(?:list|domestic\/history\/doc)|finance\/(?:invoices|expenses|guarantees|income-register))\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Link an exact document number in the text only when it identifies one source.
function answerText(text, refs) {
  const p = node('p');
  const byLabel = new Map();
  for (const ref of refs) {
    byLabel.set(ref.label, byLabel.has(ref.label) ? null : ref.path);
  }
  const labels = [...byLabel.keys()].filter((k) => byLabel.get(k)).sort((a, b) => b.length - a.length);
  let start = 0;
  while (labels.length && start < text.length) {
    let at = -1,
      label = '';
    for (const key of labels) {
      const i = text.indexOf(key, start);
      if (i >= 0 && (at < 0 || i < at)) {
        at = i;
        label = key;
      }
    }
    if (at < 0) break;
    const link = node('a', 'chat-reference', label);
    link.href = '#/' + byLabel.get(label);
    p.append(document.createTextNode(text.slice(start, at)), link);
    start = at + label.length;
  }
  p.append(document.createTextNode(text.slice(start)));
  return p;
}
function referenceLinks(refs) {
  const list = node('div', 'chat-sources');
  for (const r of (Array.isArray(refs) ? refs : []).slice(0, 12)) {
    if (typeof r?.label !== 'string' || !route.test(r.path)) continue;
    const link = node('a');
    link.href = '#/' + r.path;
    link.append(glyph('doc'), document.createTextNode([r.company, r.label].filter(Boolean).join(' · ')));
    list.append(link);
  }
  return list;
}
export async function invokeChat(sb, body, signal) {
  const { data, error } = await sb.functions.invoke('erp-chat', { body, signal });
  if (signal.aborted) throw Error('stopped');
  if (error) {
    let code;
    try {
      code = (await error.context.clone().json()).code;
    } catch {}
    throw Error(
      typeof code === 'string'
        ? code
        : error.context?.status === 401
          ? 'session_expired'
          : !navigator.onLine
            ? 'offline'
            : 'unavailable',
    );
  }
  if (typeof data?.answer !== 'string') throw Error('unavailable');
  return data;
}
export function mountChat(host, { visible, ask }) {
  const root = node('div', 'erp-chat');
  const launch = button('เปิดผู้ช่วย ERP', 'chat-launch', 'chat');
  launch.setAttribute('aria-haspopup', 'dialog');
  launch.setAttribute('aria-expanded', 'false');
  const panel = node('dialog', 'chat-panel');
  panel.setAttribute('aria-labelledby', 'erp-chat-title');
  const head = node('header', 'chat-head'),
    emblem = node('span', 'chat-emblem');
  emblem.append(glyph('chat'));
  const heading = node('h2', '', 'ผู้ช่วย ERP');
  heading.id = 'erp-chat-title';
  const clear = button('ล้างการสนทนา', 'chat-icon', 'clear'),
    close = button('ปิดผู้ช่วย ERP', 'chat-icon', 'close');
  head.append(emblem, heading, clear, close);
  const scroll = node('div', 'chat-scroll');
  const welcome = node('section', 'chat-welcome');
  welcome.append(
    node('h3', '', 'อยากดูข้อมูลเรื่องไหน?'),
    node('p', '', 'เลือกคำถามด้านล่าง หรือพิมพ์เลขที่เอกสารที่ต้องการค้นหา'),
  );
  const picks = node('div', 'chat-picks');
  welcome.append(picks);
  const feed = node('div', 'chat-feed');
  feed.setAttribute('role', 'log');
  feed.setAttribute('aria-live', 'polite');
  feed.setAttribute('aria-label', 'การสนทนา');
  scroll.append(welcome, feed);
  const form = node('form', 'chat-compose'),
    field = node('div', 'chat-field'),
    input = node('textarea');
  input.placeholder = 'ถามเกี่ยวกับข้อมูลใน ERP…';
  input.rows = 2;
  input.maxLength = 1200;
  input.setAttribute('aria-label', 'คำถามถึงผู้ช่วย ERP');
  const send = button('ส่งคำถาม', 'chat-send', 'send');
  send.type = 'submit';
  const stop = button('หยุด', 'chat-stop');
  const state = node('p', 'chat-state');
  state.setAttribute('role', 'status');
  const notice = node('small', 'chat-privacy', 'คำถามและข้อมูลที่เกี่ยวข้องจะถูกส่งให้ผู้ให้บริการ AI เพื่อสร้างคำตอบ');
  field.append(input, send, stop);
  form.append(state, field, notice);
  panel.append(head, scroll, form);
  root.append(launch, panel);
  host.append(root);
  const events = new AbortController(),
    on = (el, type, cb, options = {}) => el.addEventListener(type, cb, { ...options, signal: events.signal });
  let pending = null,
    history = [],
    scope = null,
    frame = 0,
    barObserver,
    observedBars = [],
    frameWatch = null,
    frameDoc = null;
  function update() {
    stop.hidden = !pending;
    send.hidden = !!pending;
    send.disabled = !input.value.trim();
    clear.disabled = !feed.childElementCount && !pending;
    picks.replaceChildren();
    const suggestions = SUGGESTIONS.filter(([route, , also]) => visible(route) && (!also || visible(also))).slice(0, 5);
    input.disabled = !suggestions.length;
    if (!suggestions.length) state.textContent = ERRORS.not_allowed;
    for (const [, text] of suggestions) {
      const b = button(text, 'chat-pick');
      b.onclick = () => {
        input.value = text;
        submit();
      };
      picks.append(b);
    }
    welcome.hidden = !!feed.childElementCount;
  }
  function reset() {
    pending?.abort();
    pending = null;
    history = [];
    scope = null;
    feed.replaceChildren();
    input.value = '';
    state.textContent = '';
    update();
  }
  function closePanel() {
    if (panel.open) panel.close();
    launch.setAttribute('aria-expanded', 'false');
    launch.focus();
  }
  function append(role, text, references) {
    const row = node('div', 'chat-message ' + role);
    const refs = (Array.isArray(references) ? references : [])
      .slice(0, 12)
      .filter((r) => typeof r?.label === 'string' && r.label.length > 0 && route.test(r.path));
    row.append(node('b', 'chat-speaker', role === 'question' ? 'คุณ' : 'ผู้ช่วย ERP'), answerText(text, refs));
    if (refs.length) row.append(referenceLinks(refs));
    feed.append(row);
    scroll.scrollTop = scroll.scrollHeight;
    return row;
  }
  async function submit() {
    const question = input.value.trim();
    if (!question || pending) return;
    if (!navigator.onLine) {
      state.textContent = ERRORS.offline;
      return;
    }
    const controller = new AbortController();
    pending = controller;
    const q = append('question', question);
    input.value = '';
    state.textContent = 'กำลังคิด…';
    update();
    try {
      const response = await ask(
        {
          questions: [...history.map((t) => t.question), question],
          earlier_answers: history.map((t) => t.excerpt),
          scope,
        },
        controller.signal,
      );
      if (pending !== controller) return;
      if (response.reset_history) {
        history = [];
        feed.replaceChildren(q);
      }
      scope = response.scope;
      history = [...history, { question, excerpt: response.answer.slice(0, 720) }].slice(-7);
      append('answer', response.answer, response.references);
      while (feed.children.length > 16) feed.firstChild.remove();
      state.textContent = '';
    } catch (e) {
      if (pending !== controller) return;
      q.remove();
      if (['session_expired', 'not_allowed'].includes(e?.message)) {
        history = [];
        scope = null;
        feed.replaceChildren();
      }
      if (!input.value) input.value = question;
      state.textContent = controller.signal.aborted
        ? 'หยุดการตอบแล้ว'
        : ERRORS[e?.message] || 'เชื่อมต่อผู้ช่วยไม่ได้ กรุณาลองอีกครั้ง';
    } finally {
      if (pending === controller) {
        pending = null;
        update();
        if (panel.open) input.focus();
      }
    }
  }
  on(launch, 'click', () => {
    update();
    panel.showModal();
    launch.setAttribute('aria-expanded', 'true');
    input.focus();
  });
  on(close, 'click', closePanel);
  on(panel, 'cancel', (e) => {
    e.preventDefault();
    closePanel();
  });
  on(clear, 'click', () => {
    reset();
    input.focus();
  });
  on(stop, 'click', () => pending?.abort());
  on(input, 'input', () => {
    send.disabled = !input.value.trim();
  });
  on(input, 'keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });
  on(form, 'submit', (e) => {
    e.preventDefault();
    submit();
  });
  on(feed, 'click', (e) => {
    if (e.target.closest('a')) closePanel();
  });
  on(panel, 'keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focusables = [...panel.querySelectorAll('button:not([disabled]),textarea,a[href]')].filter(
      (el) => el.getClientRects().length,
    );
    if (e.shiftKey && document.activeElement === focusables[0]) {
      e.preventDefault();
      focusables.at(-1)?.focus();
    } else if (!e.shiftKey && document.activeElement === focusables.at(-1)) {
      e.preventDefault();
      focusables[0]?.focus();
    }
  });
  // Keep the launch button clear of sticky actions, including wrapped actions on a narrow phone.
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(position);
  };
  function position() {
    frame = 0;
    const bars = [...host.querySelectorAll('.action-bar,.fin-actions,.sales-form-actions')];
    if (bars.length !== observedBars.length || bars.some((b, i) => b !== observedBars[i])) {
      barObserver?.disconnect();
      bars.forEach((b) => barObserver?.observe(b));
      observedBars = bars;
    }
    const height = window.innerHeight,
      width = window.innerWidth;
    let space = 0;
    for (const bar of bars) {
      const r = bar.getBoundingClientRect();
      if (r.height && r.right > width - 110 && r.top < height && r.bottom > height - 100)
        space = Math.max(space, height - r.top);
    }
    root.style.setProperty('--chat-lift', Math.ceil(space) + 'px');
    // The Timeline dialog is inside its own same-origin frame, below the shell.
    let doc = null;
    try {
      doc = [...host.querySelectorAll('iframe')].find((f) => f.getClientRects().length)?.contentDocument;
    } catch {}
    if (doc !== frameDoc) {
      frameWatch?.disconnect();
      frameDoc = doc;
      if (doc) {
        frameWatch = new MutationObserver(schedule);
        frameWatch.observe(doc, {
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'style', 'open', 'hidden'],
        });
      }
    }
    launch.hidden = !!(
      doc?.querySelector('.modal-backdrop.active,dialog[open]') ||
      doc?.querySelector('#guide')?.getClientRects().length ||
      document.querySelector('.modal-backdrop.show,dialog[open]:not(.chat-panel)')
    );
  }
  barObserver = new ResizeObserver(schedule);
  const changes = new MutationObserver((records) => {
    if (records.some((r) => !root.contains(r.target))) schedule();
  });
  changes.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'hidden', 'open'],
  });
  on(window, 'resize', schedule);
  on(document, 'scroll', schedule, { capture: true, passive: true });
  on(host, 'load', schedule, { capture: true });
  on(window, 'erp:user-changed', reset);
  schedule();
  update();
  return () => {
    reset();
    events.abort();
    changes.disconnect();
    barObserver.disconnect();
    frameWatch?.disconnect();
    cancelAnimationFrame(frame);
    panel.open && panel.close();
    root.remove();
  };
}
