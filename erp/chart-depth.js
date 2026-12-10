// The interactive arcs remain the top surface. The side wall repeats only their
// geometry, so links, accessible names and focus order stay on the originals.
export function reliefRing(ring) {
  const arcs = ring.querySelectorAll('circle[stroke-dasharray]');
  if (!arcs.length) return ring;
  const ns = ring.namespaceURI;
  const wall = document.createElementNS(ns, 'g');
  wall.setAttribute('class', 'ring-wall');
  wall.setAttribute('aria-hidden', 'true');
  wall.setAttribute('pointer-events', 'none');
  for (const offset of [6, 4, 2]) {
    const layer = document.createElementNS(ns, 'g');
    layer.setAttribute('transform', 'translate(0 ' + offset + ')');
    for (const arc of arcs) {
      const face = document.createElementNS(ns, 'circle');
      for (const attr of ['cx','cy','r','pathLength','fill','stroke','stroke-width','stroke-dasharray','transform']) {
        if (arc.hasAttribute(attr)) face.setAttribute(attr, arc.getAttribute(attr));
      }
      layer.append(face);
    }
    wall.append(layer);
  }
  ring.prepend(wall);
  ring.classList.add('relief-ring');
  return ring;
}

let nextSurface = 0;
const surfaces = new WeakMap();
export function barSurface(canvas, ink, horizontal = false) {
  let paints = surfaces.get(canvas);
  if (!paints) {
    paints = new Map();
    surfaces.set(canvas, paints);
  }
  const key = horizontal + ':' + ink;
  if (paints.has(key)) return paints.get(key);
  const ns = canvas.namespaceURI;
  const defs = document.createElementNS(ns, 'defs');
  const ramp = document.createElementNS(ns, 'linearGradient');
  ramp.id = 'erp-bar-surface-' + (++nextSurface);
  ramp.setAttribute('x2', horizontal ? '0%' : '100%');
  ramp.setAttribute('y2', horizontal ? '100%' : '0%');
  for (const [offset, color] of [['0%',ink],['14%',`color-mix(in srgb, ${ink} 78%, white)`],['76%',ink],['77%',`color-mix(in srgb, ${ink} 80%, black)`],['100%',ink]]) {
    const stop = document.createElementNS(ns,'stop');
    stop.setAttribute('offset',offset);
    stop.setAttribute('stop-color',color);
    ramp.append(stop);
  }
  defs.append(ramp); canvas.prepend(defs);
  const paint = 'url(#' + ramp.id + ')';
  paints.set(key,paint);
  return paint;
}
