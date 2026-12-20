const duration = 220;
const easing = 'cubic-bezier(.2, .75, .25, 1)';

function enabled(doc) {
  const win = doc.defaultView;
  return win.matchMedia('screen and (prefers-reduced-motion: no-preference)').matches &&
    !doc.hidden && !doc.documentElement.matches('.fx-off, .fx-paused');
}

function originRect(anchor, doc) {
  if (!anchor?.isConnected) return null;
  const rect = anchor.getBoundingClientRect();
  let { left, top, width, height } = rect;
  let win = anchor.ownerDocument.defaultView;
  while (win !== doc.defaultView) {
    const frame = win?.frameElement;
    if (!frame?.isConnected || frame.contentDocument !== win.document) return null;
    const area = frame.getBoundingClientRect();
    left += area.left + frame.clientLeft;
    top += area.top + frame.clientTop;
    win = frame.ownerDocument.defaultView;
  }
  if (!width || !height || left >= win.innerWidth || top >= win.innerHeight ||
      left + width <= 0 || top + height <= 0) return null;
  return { left, top, width, height };
}

function toward(box, origin, limit = Infinity, minScale = 0, maxScale = Infinity) {
  const clamp = (distance) => Math.max(-limit, Math.min(limit, distance));
  const x = clamp(origin.left + origin.width / 2 - box.left - box.width / 2);
  const y = clamp(origin.top + origin.height / 2 - box.top - box.height / 2);
  const scale = (length, full) => Math.min(maxScale, Math.max(minScale, length / full));
  return {
    transform: `translate(${x}px,${y}px) scale(${scale(origin.width, box.width)},${scale(origin.height, box.height)})`,
  };
}

function play(doc, element, keyframes, done = () => {}) {
  const animation = element.animate(keyframes, { duration, easing });
  const media = doc.defaultView.matchMedia('screen and (prefers-reduced-motion: no-preference)');
  const stop = () => { if (!enabled(doc)) animation.cancel(); };
  const watch = new doc.defaultView.MutationObserver(stop);
  watch.observe(doc.documentElement, { attributes: true, attributeFilter: ['class'] });
  media.addEventListener('change', stop);
  doc.addEventListener('visibilitychange', stop);
  animation.finished.catch(() => {}).finally(() => {
    watch.disconnect();
    media.removeEventListener('change', stop);
    doc.removeEventListener('visibilitychange', stop);
    done();
  });
}

// The return animation is a decorative outline so the real dialog can be removed immediately.
export const peekMotion = {
  open(box, anchor) {
    const doc = box.ownerDocument;
    if (!enabled(doc)) return;
    const origin = originRect(anchor, doc);
    if (!origin) return;
    play(doc, box, [
      { ...toward(box.getBoundingClientRect(), origin, 64, .86, 1), opacity: .68 },
      { transform: 'none', opacity: 1 },
    ]);
  },
  close(box, anchor) {
    const doc = box.ownerDocument;
    if (!enabled(doc)) return null;
    const origin = originRect(anchor, doc);
    if (!origin) return null;
    const rect = box.getBoundingClientRect();
    return () => {
      const outline = doc.createElement('div');
      outline.className = 'erp-peek-outline';
      outline.setAttribute('aria-hidden', 'true');
      outline.style.cssText = `position:fixed;pointer-events:none;z-index:2147483000;box-sizing:border-box;
        left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;
        border:1px solid #82b8ff;border-radius:14px;background:rgb(83 155 255 / .08)`;
      doc.body.append(outline);
      play(doc, outline, [
        { transform: 'none', opacity: .8 },
        { ...toward(rect, origin), opacity: 0 },
      ], () => outline.remove());
    };
  },
};
