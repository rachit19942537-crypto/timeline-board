// Capture scroll on the document: element scroll events do not bubble.
export function pastFirstScreen(top, height) {
  return height > 0 && top > height;
}

export function mountBackToTop(shell, page, frameHost, signal) {
  const button = document.createElement('button');
  button.className = 'back-to-top';
  button.type = 'button';
  button.title = 'กลับขึ้นด้านบน';
  button.setAttribute('aria-label', button.title);
  button.textContent = '↑';
  button.inert = true;
  shell.append(button);
  let frame, doc, target, tick = 0;
  const remembered = new WeakMap();
  const modal = 'dialog[open],[aria-modal="true"],.modal-backdrop,.ov > .md,#guide';
  const visible = el => !!el?.getClientRects().length;
  const schedule = () => { if (!tick) tick = requestAnimationFrame(update); };
  const frameWatcher = new MutationObserver(schedule);
  const options = { subtree: true, childList: true, attributes: true, attributeFilter: ['open','class','style','hidden','aria-modal'] };
  const watcher = new MutationObserver(records => {
    if (records.some(r => r.target !== button)) schedule();
  });
  function onScroll(e) {
    const el = e.target.nodeType === 9 ? e.target.scrollingElement : e.target;
    if (!el || !(el.ownerDocument === doc || page.contains(el)) || el.closest(modal)) return;
    if (el.scrollTop > 0 && el.scrollHeight > el.clientHeight) remembered.set(el.ownerDocument, el);
    schedule();
  }
  function update() {
    tick = 0;
    const host = frameHost.hidden ? page : frameHost;
    const nextFrame = [...host.querySelectorAll('iframe')].find(visible);
    const nextDoc = nextFrame?.contentDocument;
    if (doc !== nextDoc || frame !== nextFrame) {
      frameWatcher.disconnect();
      doc?.removeEventListener('scroll', onScroll, true);
      frame = nextFrame;
      doc = nextDoc;
      if (doc) {
        doc.addEventListener('scroll', onScroll, true);
        frameWatcher.observe(doc, options);
      }
    }
    const rememberedTarget = remembered.get(doc || document);
    const candidates = [rememberedTarget, doc?.scrollingElement, doc?.querySelector('.timeline-body'), doc?.querySelector('.agenda'), page];
    target = candidates.find(el => visible(el) && el.isConnected && pastFirstScreen(el.scrollTop, el.clientHeight));
    const blocked = !target || shell.classList.contains('nav-open') || [document, doc].some(d =>
      d && [...d.querySelectorAll(modal)].some(visible));
    if (!blocked) {
      const chat = shell.querySelector('.chat-launch')?.getBoundingClientRect();
      let bottom = chat?.height ? innerHeight - chat.top + 8 : 16;
      for (const d of [document, doc].filter(Boolean)) {
        const offset = d === doc ? frame.getBoundingClientRect().top : 0;
        for (const bar of d.querySelectorAll('.toasts,#toasts,.sticky-save,.bnav,.action-bar,.sales-form-actions,.fin-actions')) {
          const rect = bar.getBoundingClientRect();
          if (rect.height && rect.right + (d === doc ? frame.getBoundingClientRect().left : 0) > innerWidth - 70 && rect.top + offset > innerHeight / 2)
            bottom = Math.max(bottom, innerHeight - rect.top - offset + 8);
        }
      }
      button.style.bottom = bottom + 'px';
    }
    button.inert = !!blocked;
    button.classList.toggle('visible', !blocked);
  }
  button.onclick = () => {
    if (!target || button.inert) return;
    const focus = target === doc?.scrollingElement ? doc.body : target;
    if (!focus.hasAttribute('tabindex')) {
      focus.tabIndex = -1;
      focus.addEventListener('blur', () => focus.removeAttribute('tabindex'), { once: true });
    }
    focus.focus({ preventScroll: true });
    target.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };
  watcher.observe(document.body, options);
  shell.addEventListener('load', schedule, { capture: true, signal });
  document.addEventListener('scroll', onScroll, { capture: true, passive: true, signal });
  window.addEventListener('resize', schedule, { signal });
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(tick);
    watcher.disconnect();
    frameWatcher.disconnect();
    doc?.removeEventListener('scroll', onScroll, true);
    button.remove();
  }, { once: true });
  schedule();
}
