// The formatted final value reserves its space while the visible digits change.
const motion = () => matchMedia('screen and (prefers-reduced-motion: no-preference)').matches &&
  !document.documentElement.classList.contains('fx-off');

export function countValue(value, format, from = 0) {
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
  requestAnimationFrame(tick);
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
