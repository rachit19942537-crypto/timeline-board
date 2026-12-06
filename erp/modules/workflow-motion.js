const SIZE = 352;
const FRAME_MS = 1000 / 24;

// The centres and radii are measured on the original 352px illustrations.
// The rest of the image, including the floor, chair and desk, stays in place.
const gestures = {
  quotation: { center: [143, 225], radius: [29, 21], shift: [2, 7], period: 4650,
    pulses: [[650, 520, 1], [1420, 480, .78], [3090, 530, .9]] },
  projects: { center: [164, 211], radius: [42, 28], shift: [11, 2], period: 6820,
    pulses: [[1240, 1880, 1], [4300, 940, -.35]] },
  purchase: { center: [140, 216], radius: [25, 20], shift: [3, 7], period: 5200,
    pulses: [[310, 490, 1], [1010, 480, .75], [1870, 530, .9], [3370, 560, .85]] },
  delivery: { center: [184, 171], radius: [48, 42], shift: [5, -11], period: 7350,
    pulses: [[2390, 1690, 1], [4850, 1090, .47]] },
  guarantee: { center: [155, 197], radius: [37, 48], shift: [1, -12], period: 6280,
    pulses: [[1060, 1130, 1], [3180, 1370, .86]] },
  finance: { center: [188, 169], radius: [45, 31], shift: [7, -12], period: 7900,
    pulses: [[1820, 1940, 1], [5340, 1120, .55]] },
};

function pose(time, { period, pulses }) {
  const phase = time % period;
  for (const [start, length, strength] of pulses) {
    if (phase < start || phase >= start + length) continue;
    const travel = Math.sin(Math.PI * (phase - start) / length);
    return travel * travel * strength;
  }
  return 0;
}

function motionRegion(context, { center: [cx, cy], radius: [rx, ry] }) {
  const left = cx - rx, top = cy - ry, width = 2 * rx, height = 2 * ry;
  const weights = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const distance = Math.hypot((x - rx) / rx, (y - ry) / ry);
      const falloff = Math.min(1, Math.max(0, (1 - distance) / .75));
      weights[y * width + x] = falloff * falloff * (3 - 2 * falloff);
    }
  }
  return { left, top, width, height, weights,
    rest: context.getImageData(left, top, width, height),
    frame: context.createImageData(width, height) };
}

function interpolatePixel(source, out, dest, x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const a = (iy * SIZE + ix) * 4, b = a + 4, c = a + SIZE * 4, d = c + 4;
  const wa = (1 - fx) * (1 - fy) * source[a + 3], wb = fx * (1 - fy) * source[b + 3];
  const wc = (1 - fx) * fy * source[c + 3], wd = fx * fy * source[d + 3];
  const alpha = wa + wb + wc + wd;
  out[dest + 3] = alpha;
  // Interpolate premultiplied colours so clear pixels do not darken the edges.
  for (let channel = 0; channel < 3; channel++) {
    out[dest + channel] = alpha > 0
      ? (source[a + channel] * wa + source[b + channel] * wb
        + source[c + channel] * wc + source[d + channel] * wd) / alpha
      : 0;
  }
}

function makePainter(canvas, image, gesture) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, SIZE, SIZE);
  const { data: source } = ctx.getImageData(0, 0, SIZE, SIZE);
  const { left, top, width, height, weights, rest, frame } = motionRegion(ctx, gesture);
  const [dx, dy] = gesture.shift;
  const out = frame.data;
  out.set(rest.data);
  let previous = 0;
  return (amount) => {
    if (amount === previous) return;
    previous = amount;
    if (amount === 0) {
      ctx.putImageData(rest, left, top);
      return;
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        const displacement = weights[index] * amount;
        if (!displacement) continue;
        interpolatePixel(source, out, index * 4, left + x - dx * displacement, top + y - dy * displacement);
      }
    }
    ctx.putImageData(frame, left, top);
  };
}

export function animateWorkers(steps, signal) {
  if (!('IntersectionObserver' in window)) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const records = new Map();
  let reduceMotion = reduced.matches;
  let frameId = 0;
  let lastFrame;

  function canPlay() {
    return !signal.aborted && !document.hidden && !reduceMotion;
  }

  function schedule() {
    if (canPlay() && [...records.values()].some(({ visible, image, failed }) =>
      visible && !failed && image.complete && image.naturalWidth === SIZE)) {
      if (!frameId) frameId = requestAnimationFrame(tick);
    } else {
      if (frameId) cancelAnimationFrame(frameId);
      frameId = 0;
      lastFrame = undefined;
    }
  }

  function tick(now) {
    frameId = 0;
    if (!canPlay()) return;
    if (lastFrame === undefined || now - lastFrame >= FRAME_MS - 1) {
      const delta = lastFrame === undefined ? 0 : Math.min(now - lastFrame, FRAME_MS * 2);
      lastFrame = now;
      for (const [figure, record] of records) {
        const { gesture, image, canvas } = record;
        if (!record.visible || record.failed || !image.complete || image.naturalWidth !== SIZE) continue;
        if (!record.paint) {
          try { record.paint = makePainter(canvas, image, gesture); }
          catch { record.paint = null; }
          if (!record.paint) { record.failed = true; continue; }
        }
        record.time += delta;
        record.paint(pose(record.time, gesture));
        if (!figure.classList.contains('is-animated')) figure.classList.add('is-animated');
      }
    }
    schedule();
  }

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const record = records.get(entry.target);
      if (record) record.visible = entry.isIntersecting && entry.intersectionRatio >= .1;
    }
    schedule();
  }, { threshold: .1 });

  for (const step of steps.children) {
    const gesture = gestures[step.dataset.stage];
    if (!gesture) continue;
    const figure = step.querySelector('.workflow-worker-frame');
    const image = figure.querySelector('img');
    const canvas = figure.querySelector('canvas');
    records.set(figure, { gesture, image, canvas, visible: false, time: 0 });
    image.addEventListener('load', schedule, { signal });
    observer.observe(figure);
  }

  function syncPreference(event) {
    reduceMotion = event.matches;
    if (reduceMotion) {
      for (const [figure, record] of records) {
        figure.classList.remove('is-animated');
        record.paint?.(0);
        record.time = 0;
      }
    }
    schedule();
  }

  reduced.addEventListener('change', syncPreference);
  document.addEventListener('visibilitychange', schedule, { signal });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    reduced.removeEventListener('change', syncPreference);
    schedule();
    records.clear();
  }, { once: true });
}
