// Card summaries for the pages shown in an iframe (timeline.html, price-breakdown.html, cost.html).
// A card is any element matched by one of the given selectors; a click, Enter or Space opens a read-only
// summary. Inside the ERP the shell draws the dialog (window.erpPeek in erp/card-peek.js) so it looks the same
// as everywhere else; a page opened on its own gets a small dialog of its own.
// The listeners are delegated, so cards that a page draws again keep working without being bound again.

const CONTROLS = 'a[href],button,input,textarea,select,summary,label,[role="tab"],[contenteditable="true"]';

function shellDialog(win) {
  try { return win.parent !== win && typeof win.parent.erpPeek === 'function' ? win.parent.erpPeek : null; }
  catch { return null; }   // a parent of another origin
}

// Stand-alone dialog: plain, no animation, hidden on paper.
function localDialog(doc, { title, value, detail, facts = [], rows = [], onAll, actionLabel }, onClose) {
  const el = (tag, css, text) => { const n = doc.createElement(tag); if (css) n.style.cssText = css; if (text != null) n.textContent = text; return n; };
  if (!doc.getElementById('frame-peek-print')) {
    const style = el('style'); style.id = 'frame-peek-print';
    style.textContent = '@media print{.frame-peek{display:none!important}}';
    doc.head.append(style);
  }
  const back = el('div', 'position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:12px;background:rgb(0 0 0 / .45)');
  back.className = 'frame-peek';
  const box = el('div', 'box-sizing:border-box;width:min(100%,30rem);max-height:85dvh;overflow-y:auto;overflow-wrap:anywhere;padding:16px;border-radius:12px;background:Canvas;color:CanvasText;border:1px solid GrayText;font:inherit');
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title || '');
  box.append(el('h3', 'margin:0 0 8px;font-size:1.05rem', title), el('strong', 'display:block;font-size:1.35rem;font-variant-numeric:tabular-nums', value));
  if (detail) box.append(el('p', 'margin:.4rem 0;opacity:.75', detail));
  const lines = (items, limit, heading) => {
    if (!items.length) return;
    if (heading) box.append(el('h4', 'margin:.8rem 0 0;font-size:.95rem', heading));
    const list = el('dl', 'margin:.5rem 0');
    for (const [name, text] of items.slice(0, limit)) {
      const row = el('div', 'display:flex;justify-content:space-between;gap:.75rem;padding:.4rem 0;border-bottom:1px solid rgb(128 128 128 / .3)');
      row.append(el('dt', '', name), el('dd', 'flex:none;max-width:60%;margin:0;text-align:end;font-variant-numeric:tabular-nums;overflow-wrap:break-word', text));
      list.append(row);
    }
    box.append(list);
  };
  lines(facts, 6);
  lines(rows, 8, 'รายการที่เกี่ยวข้อง');
  if (rows.length > 8) box.append(el('small', 'opacity:.75', 'แสดง 8 จาก ' + rows.length.toLocaleString('th-TH') + ' รายการ'));
  const foot = el('div', 'display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:14px');
  const button = (text, run) => { const b = el('button', 'min-height:36px;padding:6px 14px;border-radius:8px;border:1px solid GrayText;background:ButtonFace;color:ButtonText;font:inherit;cursor:pointer', text); b.type = 'button'; b.onclick = run; return b; };
  const close = () => { if (!back.isConnected) return; back.remove(); onClose(); };
  if (onAll) foot.append(button(actionLabel || 'ดูทั้งหมด', () => { close(); onAll(); }));
  const shut = button('ปิด', close);
  foot.append(shut); box.append(foot); back.append(box);
  back.addEventListener('click', e => { if (e.target === back) close(); });
  back.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const stops = [...foot.querySelectorAll('button')], first = stops[0], last = stops.at(-1);
    if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  doc.body.append(back);
  shut.focus();
}

/**
 * @param doc    the document that holds the cards
 * @param cards  [{ sel, read(card), name?(card), skip?, handle? }]; name is for a card whose whole text is too long to read out,
 *               skip is a selector of inner parts that keep their own clicks, handle the heading of a card that has controls; read returns { title, value, detail, facts, rows, original, onAll, actionLabel }
 *               from what the page shows at that moment, or nothing when the card has no summary now.
 *               original: true adds a button that does what a click on the card did before.
 * @param dialog the dialog to use; left out, the shell's when there is one, else a local one
 * @returns a function that removes everything again
 */
export function framePeek(doc, cards, dialog) {
  const win = doc.defaultView;
  let replay = false, timer = 0;
  const find = node => {
    for (let el = node; el && el.nodeType === 1; el = el.parentElement) {
      const def = cards.find(c => el.matches(c.sel));
      if (def) return { card: el, def };
    }
    return null;
  };
  // A card with controls of its own is not a button itself: its heading (def.handle) takes the keyboard instead.
  const focusStop = (card, def) => (def.handle && card.querySelector(def.handle)) || card;
  function decorate() {
    timer = 0;
    for (const def of cards) for (const card of doc.querySelectorAll(def.sel)) {
      if (card.dataset.peek) continue;
      card.dataset.peek = '1';
      if (!def.handle) card.setAttribute('aria-haspopup', 'dialog');
      card.style.cursor = 'pointer';
      const stop = focusStop(card, def);
      if (stop.matches('button,a[href]')) continue;
      stop.tabIndex = 0;
      stop.setAttribute('role', 'button');
      if (stop !== card) stop.setAttribute('aria-haspopup', 'dialog');
      const name = def.name?.(card);
      if (name) stop.setAttribute('aria-label', 'ดูข้อมูลคร่าว ๆ · ' + name);
    }
  }
  function open(card, def) {
    const data = def.read(card);
    if (!data) return false;
    const key = [...doc.querySelectorAll(def.sel)].indexOf(card);
    const back = () => {   // the page may have drawn the card again while the dialog was open
      const now = card.isConnected ? card : doc.querySelectorAll(def.sel)[key];
      try { win.focus(); if (now) focusStop(now, def).focus({ preventScroll: true }); } catch { /* the frame is gone */ }
    };
    const onAll = data.onAll || (data.original ? () => {
      const now = card.isConnected ? card : doc.querySelectorAll(def.sel)[key];
      replay = true; try { now?.click(); } finally { replay = false; }
    } : null);
    const host = dialog || shellDialog(win);
    if (host) host({ ...data, onAll, href: null }, back);
    else localDialog(doc, { ...data, onAll }, back);
    return true;
  }
  function onClick(e) {
    if (replay || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button > 0) return;
    const hit = find(e.target);
    if (!hit) return;
    const inner = e.target.closest(hit.def.skip ? CONTROLS + ',' + hit.def.skip : CONTROLS);
    if (inner && inner !== hit.card && hit.card.contains(inner)) return;
    if (open(hit.card, hit.def)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  function onKey(e) {
    if (e.repeat || (e.key !== ' ' && e.key !== 'Enter')) return;
    const hit = find(e.target);
    if (!hit || e.target !== focusStop(hit.card, hit.def) || e.target.matches('button,a[href]')) return;   // a native control clicks by itself
    if (open(hit.card, hit.def)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  const watch = new win.MutationObserver(() => { if (!timer) timer = win.setTimeout(decorate, 80); });
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('keydown', onKey, true);
  watch.observe(doc.body, { childList: true, subtree: true });
  decorate();
  return () => {
    watch.disconnect(); win.clearTimeout(timer);
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('keydown', onKey, true);
  };
}
