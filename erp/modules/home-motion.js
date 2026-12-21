import { chartFocus } from './home-chart-focus.js';

// The formatted final value reserves its space while the visible digits change.
const motion = () => matchMedia('screen and (prefers-reduced-motion: no-preference)').matches &&
  !document.documentElement.classList.contains('fx-off') && !document.documentElement.classList.contains('fx-paused');

export function countValue(value, format, from = 0, visibleSignal) {
  const node = document.createElement('strong');
  const final = format(value);
  node.className = 'home-count';
  node.dataset.final = final;
  node.setAttribute('aria-label', final);
  const digits = document.createElement('span');
  digits.setAttribute('aria-hidden','true');
  digits.textContent = final;
  node.append(digits);
  if (!Number.isFinite(value) || value === from || !motion()) return node;
  let start;
  function tick(now) {
    if (!node.isConnected || !motion()) { digits.textContent = final; return; }
    start ??= now;
    const t = Math.min(1,(now-start)/600);
    digits.textContent = t === 1 ? final : format(from + (value-from)*(1-(1-t)**3));
    if (t < 1) requestAnimationFrame(tick);
  }
  if (visibleSignal && !visibleSignal.aborted) {
    const entry = new IntersectionObserver(entries => {
      if (!entries.some(item => item.isIntersecting)) return;
      entry.disconnect();
      requestAnimationFrame(tick);
    });
    entry.observe(node);
    visibleSignal.addEventListener('abort', () => entry.disconnect(), {once:true});
  } else requestAnimationFrame(tick);
  return node;
}

// Start the underline at the previous control, including a wrapped tab row.
export function slidePick(before, after) {
  if (!before || !after || before === after || !motion()) return;
  const a = before.getBoundingClientRect(), b = after.getBoundingClientRect();
  after.style.setProperty('--pick-x', (a.x-b.x)+'px');
  after.style.setProperty('--pick-y', (a.bottom-b.bottom)+'px');
  after.style.setProperty('--pick-scale', String(a.width / Math.max(1,b.width)));
}

export function emptyArt() {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 32 32');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('class','home-empty-art');
  for (const d of ['M5 5v21h23','M9 21l5-7 5 3 7-10']) {
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',d);
    svg.append(path);
  }
  return svg;
}

// The last section can shrink to a single loading line. Without a floor the
// browser clamps .page.scrollTop before even a cached result can paint.
// Keep only the portion already on screen, and give it back on upward scroll.
function steadyTopics(root, signal) {
  const section = root.querySelector('.ht-section');
  const page = root.closest('.page');
  if (!section || !page) return;
  let floor = 0, origin = 0;
  function setFloor(height) {
    floor = Math.max(0, height);
    if (floor) section.style.setProperty('--topic-floor', floor + 'px');
    else section.style.removeProperty('--topic-floor');
  }
  // Capture before the control redraws, including Escape inside a comparison.
  function reserve(event) {
    if (event.type === 'keydown' && !['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' ', 'Escape'].includes(event.key)) return;
    if (!event.target.closest('.ht-tabs, .compare-tools, .is-comparing, button[aria-expanded]')) return;
    origin = page.scrollTop;
    const below = Math.max(0, page.scrollHeight - page.clientHeight - origin);
    setFloor(origin > 0 ? section.getBoundingClientRect().height - below : 0);
  }
  section.addEventListener('click', reserve, { capture: true, signal });
  section.addEventListener('keydown', reserve, { capture: true, signal });
  page.addEventListener('scroll', () => {
    if (!floor) return;
    const top = page.scrollTop;
    if (top >= origin) return;
    setFloor(top > 0 ? floor - (origin - top) : 0);
    origin = top;
  }, { passive: true, signal });
  window.addEventListener('resize', () => setFloor(0), { signal });
}

/** Animate each new chart when it first enters the scrollable home page. */
export function homeInteractions(root) {
  const effects = new AbortController();
  steadyTopics(root, effects.signal);
  const stopFocus = chartFocus(root);
  const chart = '.ht-months,.workflow-steps,.ov-follow-list';
  const seen = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.remove('home-await-view');
      seen.unobserve(entry.target);
    }
  });
  function observe(node) {
    if (node.nodeType !== 1) return;
    const charts = node.matches(chart) ? [node] : node.querySelectorAll(chart);
    for (const item of charts) {
      if (item.matches('.ht-months'))
        Array.from(item.children).forEach((row,i) => row.style.setProperty('--home-step',Math.min(i,11)));
      item.classList.add('home-await-view');
      seen.observe(item);
    }
  }
  observe(root);
  const added = new MutationObserver(records => {
    for (const change of records) {
      change.addedNodes.forEach(observe);
      change.removedNodes.forEach(node => {
        if (node.nodeType !== 1 || node.isConnected) return;
        if (node.matches(chart)) seen.unobserve(node);
        node.querySelectorAll(chart).forEach(item => seen.unobserve(item));
      });
    }
  });
  added.observe(root, {childList:true, subtree:true});

  let frame = 0, card, x, y;
  const pointer = matchMedia('(hover:hover) and (pointer:fine)');
  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    card?.style.removeProperty('--home-rx');
    card?.style.removeProperty('--home-ry');
    card = null;
  }
  root.addEventListener('pointermove', event => {
    if (!pointer.matches || !motion() || event.pointerType === 'touch') return;
    const next = event.target.closest('.ov-card');
    if (card !== next) reset();
    if (!next) return;
    card = next;
    x = event.clientX;
    y = event.clientY;
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--home-rx', (2 - 4 * (y-r.top)/r.height)+'deg');
      card.style.setProperty('--home-ry', (5 * (x-r.left)/r.width - 2.5)+'deg');
    });
  }, {signal:effects.signal, passive:true});
  root.addEventListener('pointerleave', reset, {signal:effects.signal});
  return () => { stopFocus(); reset(); effects.abort(); seen.disconnect(); added.disconnect(); };
}
