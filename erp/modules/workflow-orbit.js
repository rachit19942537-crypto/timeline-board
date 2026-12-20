// The caller supplies only authorized departments, in display order. Never use the
// filtered index to pick a model: missing departments would shift every icon.
const keys = ['quotation', 'projects', 'purchase', 'delivery', 'guarantee', 'finance'];
const colors = [
  ['#55cdff', '#168cee'],
  ['#b4a0ff', '#7358ef'],
  ['#76aeff', '#405ced'],
  ['#50fff5', '#00a6c6'],
  ['#cd9aff', '#8647d9'],
  ['#58e5ff', '#137bbc'],
];

const stylesheet = document.createElement('link');
stylesheet.rel = 'stylesheet';
stylesheet.href = new URL('./workflow-orbit.css', import.meta.url).href;
document.head.append(stylesheet);
let serial = 0;

// Only fixed SVG geometry is parsed here. ERP labels are assigned as text.
export function orbitIcon(key) {
  const i = keys.indexOf(key);
  const template = document.createElement('template');
  template.innerHTML = model(i < 0 ? 0 : i);
  return template.content.firstElementChild;
}

function model(i) {
  const uid = 'wfo-model-' + ++serial + '-';
  const paint = {
    ice: ['#ffffff', '#edfaff', '#c3dafe', '#7298cc'],
    rim: ['#faffff', '#91bbe1', '#ffffff', '#6488b8', '#d1f4ff'],
    edge: ['#8cacdc', '#385483', '#162e60'],
    steel: ['#7e9bc9', '#25406e', '#071b43'],
    glass: ['#ceffff', '#48f9fb', '#00b4ee', '#1845bd'],
    sea: ['#39e3fc', '#0073ba', '#05316b'],
    violet: ['#f4eaff', '#b39dfa', '#7953fa', '#382db1'],
    purple: ['#9d8dff', '#6140dc', '#241a83'],
    signal: ['#f6ffb2', '#c3fb36', '#60d23c'],
    lens: ['#efffff', '#4effff', '#0c82dc', '#112260', '#040f27'],
  };
  let defs = '',
    body = '';
  const used = new Set();
  function dye(c) {
    if (!paint[c]) return c;
    if (!used.has(c)) {
      used.add(c);
      const lens = c === 'lens',
        tag = lens ? 'radialGradient' : 'linearGradient';
      const dir = lens ? 'cx="32%" cy="22%" r="82%"' : c === 'rim' ? 'x2="95%" y2="30%"' : 'x2="38%" y2="100%"';
      defs +=
        '<' +
        tag +
        ' id="' +
        uid +
        c +
        '" ' +
        dir +
        '>' +
        paint[c]
          .map((color, n) => '<stop offset="' + n / (paint[c].length - 1) + '" stop-color="' + color + '"/>')
          .join('') +
        '</' +
        tag +
        '>';
    }
    return 'url(#' + uid + c + ')';
  }
  function part(tag, shape, fill, border, w = 1.6) {
    body +=
      '<' +
      tag +
      ' ' +
      shape +
      ' fill="' +
      dye(fill) +
      '"' +
      (border ? ' stroke="' + dye(border) + '" stroke-width="' + w + '"' : '') +
      '/>';
  }
  const p = (d, ...args) => part('path', 'd="' + d + '"', ...args);
  const l = (d, c, w) => p(d, 'none', c, w);
  const o = (x, y, r, ...args) => part('circle', 'cx="' + x + '" cy="' + y + '" r="' + r + '"', ...args);
  const rect = (x, y, w, h, r, ...args) =>
    part('rect', 'x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + r + '"', ...args);
  const g = (t) => (body += '<g transform="' + t + '">'),
    end = () => (body += '</g>');
  const white = '#fff',
    ink = '#071b42',
    aqua = '#8dffff',
    lime = '#d8ff59';
  if (i === 0) {
    // Folded quotation with inset rules and a faceted technical pen.
    g('rotate(-8 41 47)');
    p('M14 13L20 9H53L72 28V76L67 84H20L14 79Z', 'edge', ink, 2.5);
    p('M14 13L19 8H51L68 25V74L63 79H18L14 75Z', 'ice', white, 2);
    p('M50 9L67 26H52L47 22Z', 'sea');
    p('M50 8V22L54 25H68Z', 'glass', white);
    rect(21, 18, 19, 9, 2, 'purple');
    l('M23 37H56M23 47H48M23 57H40', '#25518f', 4.6);
    p('M15 68L67 47V73L62 78H18L15 75Z', '#fff5');
    l('M23 69H34', '#008fc9', 4);
    end();
    g('translate(-4 -1) rotate(35 66 55)');
    p('M55 23L60 18H73L77 23V75L66 94L55 75Z', 'steel', ink, 3);
    rect(56, 20, 20, 56, 3, 'glass', aqua);
    p('M70 21H76V75H70Z', '#0655aa');
    rect(56, 18, 20, 12, 3, 'signal', white);
    l('M57 33H75', ink, 4);
    l('M60 39V68', white, 3);
    p('M56 75H76L66 93Z', 'ice', white);
    p('M62 86H70L66 94Z', ink);
    end();
  } else if (i === 1) {
    // Survey instrument: carry handle, lime housing, coated lens, levelling base and tripod.
    l('M48 55V81', ink, 10);
    l('M48 55V81', '#96addb', 6);
    for (const side of [-1, 1]) {
      g('translate(48 55) scale(' + side + ' 1)');
      p('M6 1L17 -3L35 31L28 35Z', 'rim', ink, 2);
      p('M7 1L17 -3L25 12L15 17Z', 'glass', white);
      l('M15 1L30 29', '#f7ffff', 3);
      l('M30 33L33 36', ink, 4);
      end();
    }
    rect(28, 44, 40, 12, 4, 'steel', aqua);
    rect(22, 51, 52, 9, 4, 'rim', ink, 2);
    rect(34, 54, 28, 5, 2, 'sea');
    p('M24 37V13L32 5H63L71 13V37H64V15L61 12H35L31 16V37Z', 'ice', white, 2);
    rect(16, 21, 59, 28, 6, 'signal', ink, 2.4);
    p('M16 28H72V41L66 48H20L16 44Z', '#008ba25c');
    rect(11, 27, 10, 16, 3, 'steel', '#e7ffff', 2);
    rect(23, 24, 10, 19, 2, 'ice');
    l('M27 29V35', ink, 3);
    o(55, 33, 22, 'rim', ink, 2.4);
    o(55, 33, 17.5, 'steel', white, 1.6);
    o(55, 33, 12.5, 'lens', '#69e8ff', 1.6);
    o(55, 33, 5.7, ink);
    o(50, 27, 3, white);
    l('M60 41L64 37', aqua, 2.5);
    rect(74, 27, 8, 15, 2, 'rim', ink);
  } else if (i === 2) {
    // Intermodal freight container with corrugations, door bars and twist locks.
    p('M5 30L57 10L91 25V68L36 87L5 71Z', 'steel', ink, 3);
    p('M5 30L57 10L91 25L36 45Z', 'ice', white, 2);
    p('M12 30L57 14L83 25L36 41Z', 'glass');
    l('M23 29L57 17M32 33L66 21M40 36L74 24', white, 2.4);
    p('M5 30L36 45V87L5 71Z', 'purple', '#d0dcff', 2);
    p('M36 45L91 25V68L36 87Z', 'sea', aqua, 2);
    p('M40 48L87 31V63L40 80Z', 'glass');
    for (let n = 0; n < 5; n++) {
      const x = 45 + n * 9,
        y = 48 - n * 3.25;
      l('M' + x + ' ' + y + 'v26', '#145da8', 4);
      l('M' + (x + 2) + ' ' + y + 'v25', '#b9ffff', 1.8);
    }
    l('M7 36L34 49M7 66L34 80M21 40V78', '#4735a2', 3);
    l('M13 40V69M28 47V76', white, 3.6);
    l('M10 56L16 59M25 63L31 66', lime, 4);
    l('M6 31L36 45L90 25M36 45V85', white, 3);
    p('M63 44L86 36V47L63 55Z', lime, ink, 1.8);
    l('M68 47L81 42', ink, 2);
  } else if (i === 3) {
    // Delivery truck with a cutaway cab, glazed windscreen and turned wheel hubs.
    p('M4 26L19 16H58V32H75L90 50L93 68L81 76H6Z', 'steel', ink, 3);
    p('M4 26L17 17H58L49 26Z', 'ice', white);
    p('M49 26L58 17V55L49 64Z', 'edge', white);
    rect(4, 26, 46, 37, 3, 'ice', white, 1.8);
    p('M5 47L49 35V62H5Z', '#a8cff3');
    p('M4 33H27L39 43L27 54H4V48H23L29 43L23 39H4Z', 'sea');
    p('M34 33H41L50 43L41 54H34L43 43Z', 'purple');
    p('M53 34L59 29H74L90 49V65L82 71H53Z', 'glass', aqua, 2);
    p('M53 35H69L81 51V70H53Z', 'glass', white, 1.6);
    p('M59 39H68L76 51H59Z', 'steel', white);
    p('M72 35L76 34L89 50H82Z', 'steel', white);
    p('M82 52L91 50V65L82 70Z', 'sea');
    l('M61 56H65', ink, 2);
    l('M81 58H89', lime, 4);
    rect(3, 63, 78, 9, 2, 'edge', ink, 2);
    p('M79 65L93 61V69L79 74Z', 'rim', ink);
    for (const x of [21, 66]) {
      o(x, 70, 12.5, 'steel', ink, 2);
      o(x, 70, 9.7, ink, '#7494ce', 1.4);
      o(x, 70, 6.8, 'rim', white, 1);
      o(x, 70, 3.4, 'sea');
    }
  } else if (i === 4) {
    // Faceted violet shield inside a forged, double-bevel frame.
    p('M48 5Q62 16 86 20L84 50Q82 74 48 93Q14 74 12 50L10 20Q33 16 48 5Z', 'edge', ink, 2.5);
    p('M48 4Q64 16 86 19L82 51Q77 71 48 88Q19 71 14 51L10 19Q32 16 48 4Z', 'rim', white, 2);
    p('M48 5L48 19L23 30L11 20Q33 16 48 5Z', white);
    p('M48 5V16L76 28L85 20Z', '#adc7ed');
    p('M48 13Q63 23 77 25L74 49Q69 66 48 79Q27 66 22 49L19 25Q35 22 48 13Z', 'purple', '#172b70', 2.5);
    p('M48 15V77Q27 62 23 48L20 26Q35 23 48 15Z', 'violet');
    p('M48 16L73 28L48 46L22 28Z', '#d5cbff55');
    p('M48 77L70 57L73 34L48 48Z', '#311d9a66');
    l('M20 25Q35 22 48 14Q63 23 76 25', aqua, 2);
    l('M31 47L43 59L66 34', '#1b1d69', 13);
    l('M31 45L43 57L66 32', lime, 9);
    l('M30 42L43 54L65 30', '#fbfff5', 2.4);
    l('M22 61L34 73M74 61L62 73', '#d9fcff', 2.5);
  } else {
    // Wallet with a folded rim, banknotes and a milled baht coin.
    g('rotate(-6 45 48)');
    rect(7, 24, 72, 54, 9, 'steel', ink, 3);
    l('M11 37Q9 28 18 28H73', white, 3);
    p('M14 33L52 8L70 34Z', 'signal', ink, 2.6);
    p('M22 35L67 15L75 37Z', 'glass', white, 2);
    l('M39 33L63 23L68 32', '#f0ffff', 2);
    rect(6, 34, 73, 45, 8, 'purple', ink, 3);
    rect(6, 32, 70, 43, 8, 'violet', '#f1ffff', 2.5);
    p('M9 52L75 36V69L69 74H14L9 70Z', '#3515a545');
    l('M13 43H43M13 49H32', '#fff', 3.8);
    p('M78 43H59Q49 43 49 53Q49 63 59 63H78L82 59V47Z', 'rim', ink, 2);
    o(59, 53, 4.5, 'sea', ink, 1.5);
    end();
    o(70, 69, 21, 'edge', ink, 2.6);
    o(68, 67, 20, 'signal', '#f7ffeb', 2);
    o(68, 67, 16, 'signal', '#5b9819', 1.6);
    l('M63 57V77M63 58H70C78 58 78 67 70 67H63M70 67C79 67 79 76 70 76H63M67 54V58M67 76V80', '#193e56', 3.7);
  }
  return (
    '<svg class="wfo-model" width="100%" height="100%" aria-hidden="true" focusable="false" viewBox="0 0 96 96"><defs>' +
    defs +
    '</defs>' +
    body +
    '</svg>'
  );
}
// SEI mark. The knots are in front-elevation coordinates (Y down, Z towards viewer).
// Each open sweep begins at the spherical end. The varying depth establishes
// the four crossings in the mark, independent of the order in which we draw them.
const curves = [
  [
    [326, 615, 139],
    [161, 593, 60],
    [183, 524, -42],
    [302, 480, -193],
    [466, 421, -318],
    [787, 425, -208],
    [805, 502, -34],
    [816, 548, 91],
    [690, 593, 214],
    [602, 609, 238],
  ],
  [
    [478, 322, -131],
    [587, 177, -98],
    [670, 143, 17],
    [669, 307, 99],
    [667, 482, 241],
    [517, 783, 148],
    [420, 779, -22],
    [358, 776, -118],
    [355, 665, -187],
    [379, 568, -235],
  ],
  [
    [658, 570, 266],
    [825, 810, 142],
    [595, 761, 237],
    [395, 518, 224],
    [233, 314, 92],
    [301, 240, -132],
    [495, 403, -244],
  ],
];
const sweeps = curves.map((knots) => {
  const points = [];
  let distance = 0;
  for (let j = 0; j < knots.length - 1; j += 3) {
    for (let m = j ? 1 : 0; m <= 52; m++) {
      const t = m / 52,
        u = 1 - t;
      const pt = knots[j].map(
        (v, i) =>
          u * u * u * v +
          3 * u * u * t * knots[j + 1][i] +
          3 * u * t * t * knots[j + 2][i] +
          t * t * t * knots[j + 3][i],
      );
      if (points.length) {
        const p = points.at(-1);
        distance += Math.hypot(pt[0] - p[0], pt[1] - p[1]);
      }
      points.push([...pt, distance]);
    }
  }
  return points.map(([X, Y, Z, len]) => {
    const t = len / distance;
    return [X, Y, Z, 1.1 + 17.25 * (1 - t ** 1.53), t];
  });
});

const mounted = new WeakMap();
const intervalMs = 6000;

export function mountOrbit(host, { stages, initialIndex = 0, panel, onSelect, signal }) {
  const inert = { select() {}, setLate() {} };
  if (signal?.aborted) return inert;
  mounted.get(host)?.();
  if (!stages.length) {
    host.replaceChildren();
    return inert;
  }
  const root = document.documentElement;
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const life = new AbortController();
  const listen = (el, type, fn, options = {}) => el?.addEventListener(type, fn, { ...options, signal: life.signal });
  const valid = (i) => Number.isInteger(i) && i >= 0 && i < stages.length;
  const hues = stages.map(({ key }) => colors[keys.indexOf(key)] || colors[0]);
  let current = valid(initialIndex) ? initialIndex : 0;
  let still = false,
    light = true,
    inView = false,
    away = false,
    seen = false;
  let enabled = stages.length > 1,
    reading = false,
    timer,
    paintFrame;
  function element(tag, className) {
    const el = document.createElement(tag);
    el.className = 'wfo-' + className;
    return el;
  }
  const scene = element('div', 'scene');
  const stage = element('div', 'stage');
  stage.setAttribute('role', 'group');
  stage.setAttribute('aria-label', 'เลือกแผนก ใช้ปุ่มลูกศรเพื่อเปลี่ยนแผนก');
  const layers = { space: element('canvas', 'space'), core: element('canvas', 'core') };
  for (const layer of Object.values(layers)) {
    layer.setAttribute('aria-hidden', 'true');
    stage.append(layer);
  }
  const nodes = stages.map(({ key, title }, i) => {
    const button = element('button', 'node');
    button.type = 'button';
    button.dataset.key = key;
    button.setAttribute('aria-pressed', String(i === current));
    button.style.setProperty('--shine', hues[i][0]);
    button.style.setProperty('--tone', hues[i][1]);
    const sphere = element('span', 'sphere');
    sphere.append(orbitIcon(key));
    const name = document.createElement('b');
    name.textContent = title;
    button.append(sphere, name);
    listen(button, 'click', () => choose(i, true));
    listen(button, 'keydown', (e) => {
      const n = nodes.length;
      const next = {
        Home: 0,
        End: n - 1,
        ArrowLeft: (i + n - 1) % n,
        ArrowRight: (i + 1) % n,
        ArrowDown: (i + 1) % n,
        ArrowUp: (i + n - 1) % n,
      }[e.key];
      if (!valid(next) || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      nodes[next].focus({ preventScroll: true });
      choose(next, true);
    });
    stage.append(button);
    return button;
  });
  const toggle = element('button', 'switch');
  toggle.type = 'button';
  toggle.setAttribute('role', 'switch');
  const label = 'สลับแผนกอัตโนมัติ';
  toggle.setAttribute('aria-label', label);
  const status = document.createElement('small');
  status.id = 'wfo-mode-' + ++serial;
  toggle.setAttribute('aria-describedby', status.id);
  const knob = document.createElement('span');
  knob.setAttribute('aria-hidden', 'true');
  toggle.append(knob, label, status);
  scene.append(stage);
  if (nodes.length > 1) scene.append(toggle);
  scene.hidden = !stylesheet.sheet;
  host.replaceChildren(scene);

  function choose(i, manual, notify = true) {
    if (life.signal.aborted || !valid(i)) return;
    if (manual) hold();
    current = i;
    nodes.forEach((node, j) => node.setAttribute('aria-pressed', String(i === j)));
    draw();
    if (notify) onSelect(i);
  }
  function setLate(i, days) {
    if (life.signal.aborted || !valid(i)) return;
    const node = nodes[i],
      old = node.querySelector('small');
    if (Number.isFinite(days) && days > 0) {
      const badge = old || document.createElement('small');
      badge.textContent = 'ช้าสุด ' + days + ' วัน';
      if (!old) node.append(badge);
    } else if (old) old.remove();
    else return;
    // Only this label changes. Avoid resetting the timer, canvas or orbit.
    if (space) {
      labels[i] = measureLabel(node);
      placeNode(node, i, point(i));
    }
  }
  function requestDraw() {
    if (!paintFrame && !life.signal.aborted)
      paintFrame = requestAnimationFrame(() => {
        paintFrame = 0;
        draw();
      });
  }
  function paused() {
    return (
      still ||
      media.matches ||
      away ||
      document.hidden ||
      !inView ||
      !scene.isConnected ||
      root.matches('.fx-off,.fx-paused')
    );
  }
  // One shared phase, measured in department slots. The front slot is directly below SEI.
  const tau = Math.PI * 2;
  let c,
    w,
    h,
    x,
    y,
    rx,
    ry,
    d,
    s,
    tilt,
    ratio,
    frame,
    angle = 0,
    last = 0;
  function ctx(id) {
    const el = layers[id];
    el.width = Math.round(w * ratio);
    el.height = Math.round(h * ratio);
    const a = el.getContext('2d');
    a.scale(ratio, ratio);
    return a;
  }
  function arc(x, y, r, b, col, t = 1, start = 0, end = tau, fill = false) {
    c.beginPath();
    c.ellipse(x, y, r, b, 0, start, end);
    if (fill) {
      c.fillStyle = col;
      c.fill();
    } else {
      c.strokeStyle = col;
      c.lineWidth = t;
      c.stroke();
    }
  }
  function grad(x1, y1, x2, y2, colors) {
    const g = c.createLinearGradient(x1, y1, x2, y2);
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
    return g;
  }
  function glow(x, y, r, col, p = 1) {
    c.save();
    c.translate(x, y);
    c.scale(1, p);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, col);
    g.addColorStop(1, col.slice(0, 7) + '00');
    arc(0, 0, r, r, g, 0, 0, tau, true);
    c.restore();
  }
  function path(points, stroke, thick = 1, fill) {
    c.beginPath();
    for (const p of points) c.lineTo(...p);
    if (fill) {
      c.closePath();
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = thick;
      c.stroke();
    }
  }
  const step = tau / nodes.length;
  const plate = document.createElement('canvas');
  let phase = current,
    destination = current,
    turn = null,
    speed = 0,
    space,
    labels = [];
  function point(i) {
    const a = (i - phase) * step,
      u = rx * Math.sin(a),
      z = Math.cos(a);
    return [x + u, y + ry * z - tilt * u, z, a];
  }
  function settle() {
    phase = destination = current;
    turn = null;
    speed = 0;
  }
  function target() {
    if (paused()) {
      settle();
      return;
    }
    if (destination === current) return;
    destination = current;
    // Retarget from the last displayed position, including on direction reversals.
    const n = nodes.length;
    let delta = current - phase;
    delta -= n * Math.round(delta / n);
    if (Math.abs(delta) === n / 2) delta = (Math.sign(speed || 1) * n) / 2;
    if (Math.abs(delta) < 0.0001) {
      settle();
      return;
    }
    const duration = 320 + 285 * Math.sqrt((Math.abs(delta) * 6) / n);
    const tangent =
      Math.sign(delta) === Math.sign(speed)
        ? Math.sign(delta) * Math.min(Math.abs(speed) * duration, 2.4 * Math.abs(delta))
        : 0;
    turn = { from: phase, delta, duration, tangent, elapsed: 0, lastFrame: null };
    speed = tangent / duration;
  }
  function advance(t) {
    const { from, delta, duration, tangent } = turn;
    // Ignore startup latency and bound the per-frame step on a busy device.
    turn.elapsed += Math.min(40, Math.max(0, t - (turn.lastFrame ?? t)));
    turn.lastFrame = t;
    const u = Math.min(1, turn.elapsed / duration),
      v = 1 - u;
    phase = from + delta * u * u * (3 - 2 * u) + tangent * u * v * v;
    speed = (6 * delta * u * v + tangent * v * (1 - 3 * u)) / duration;
    if (u === 1) settle();
    projectOrbit();
  }
  function trails(a, i, z) {
    // Arc on the very same projection as the icon. The wake shortens as it docks.
    const length = Math.min(1, (Math.abs(speed) * 240 * 6) / nodes.length);
    if (length < 0.012) return;
    c.save();
    c.translate(x, y);
    c.transform(1, -tilt, 0, 1, 0, 0);
    c.lineCap = 'round';
    const lead = i === current,
      opacity = (lead ? 1 : 0.58) * length * (0.85 + 0.15 * z);
    const start = Math.PI / 2 - a,
      back = -Math.sign(speed) * length * (lead ? 0.91 : 0.59);
    for (let j = 0; j < 14; j++) {
      const a0 = start + (back * j) / 14,
        a1 = a0 + back / 14;
      const lo = Math.min(a0, a1),
        hi = Math.max(a0, a1);
      c.globalAlpha = opacity * (1 - j / 14) ** 1.45;
      arc(0, 0, rx, ry, hues[i][1], lead ? 11 : 6, lo, hi);
      arc(0, 0, rx, ry, light ? '#084fbd' : hues[i][0], lead ? 5 : 2.7, lo, hi);
      arc(0, 0, rx, ry, '#efffff', lead ? 2 : 1, lo, hi);
    }
    c.restore();
  }
  function measureLabel(b) {
    const title = b.querySelector('b'),
      status = b.querySelector('small');
    return [
      Math.max(title.offsetWidth, status?.offsetWidth || 0),
      status ? parseFloat(getComputedStyle(status).marginTop) + status.offsetHeight : title.offsetHeight,
      b.firstElementChild,
      status ? [title, status] : [title],
    ];
  }
  function placeNode(b, i, [u, v, z]) {
    const mobile = w < 500;
    const zoom = 0.94 + 0.105 * z + 0.125 * Math.max(z, 0) ** 8;
    const radius = (d * zoom) / 2;
    // Four equally spaced stops put two names exactly at the equator.
    // Keep both visible above their symbols once the wheel comes to rest.
    const side = nodes.length === 4;
    const front = z > (side ? 0.18 : 0);
    const [width, lines, sphere, captions] = labels[i];
    const fit = Math.min(1, (rx * (nodes.length === 6 ? 0.94 : 1.05) + Math.max(0, z - 0.74) * w * 0.68) / width);
    const margin = (width * fit) / 2 + 3;
    const shift = Math.max(margin, Math.min(w - margin, u)) - u;
    const gap = (mobile ? 8 : 11) + (i === current ? (mobile ? 6 : 9) : 0);
    const offset = front ? radius + gap : -radius - gap - lines;
    // At the sides the labels cross from the outer upper to the outer lower rim.
    const visibility = turn
      ? Math.max(0, Math.min(1, (Math.abs(z - (side ? 0.18 : 0)) - 0.035) / (side ? 0.14 : 0.25)))
      : 1;
    const style = b.style;
    style.transform = turn
      ? 'translate3d(' + (u - d / 2) + 'px,' + (v - d / 2) + 'px,0)'
      : 'translate(' + (u - d / 2) + 'px,' + Math.round(v - d / 2) + 'px)';
    style.zIndex = String(Math.round(100 + z * 90));
    sphere.style.transform = 'scale(' + zoom + ')';
    for (const caption of captions) {
      caption.style.transform =
        'translate(calc(-50% + ' + shift + 'px),' + Math.round(offset) + 'px) scaleX(' + fit + ')';
      caption.style.opacity = visibility;
      caption.style.pointerEvents = visibility < 0.4 ? 'none' : 'auto';
    }
    return radius;
  }
  function projectOrbit() {
    c = space;
    c.clearRect(0, 0, w, h);
    c.drawImage(plate, 0, 0, w, h);
    nodes.forEach((b, i) => {
      const [u, v, z, a] = point(i);
      const radius = placeNode(b, i, [u, v, z]);
      trails(a, i, z);
      glow(u, v, radius * 2.45, hues[i][1] + (light ? '36' : '62'));
      if (i === current) {
        const end = [x, y + ry * 0.2 + 25 * s];
        const bridge = grad(u, v, ...end, [hues[i][0], light ? '#225fa9' : '#c1ffff', '#4ca0ff00']);
        c.globalAlpha = Math.max(0, z) ** 5;
        path([[u, v], end], bridge, 1.8);
        c.globalAlpha *= 0.16;
        path([[u, v], end], bridge, 9);
        c.globalAlpha = 1;
        glow(u, v, radius * 2, hues[i][0] + '68', 0.54);
      }
    });
  }
  function draw() {
    if (life.signal.aborted || scene.hidden) return;
    const width = stage.clientWidth,
      height = stage.clientHeight;
    if (width < 80 || height < 180) return;
    w = width;
    h = height;
    target();
    const phone = w < 500;
    ratio = Math.min(2.5, Math.max(1.5, devicePixelRatio), 2400 / w);
    x = w / 2;
    d = Math.min(88, Math.max(46, Math.min(w * 0.118, h * 0.152)));
    y = h * 0.5 - d * 0.09;
    rx = Math.min(w * 0.409, w / 2 - d * 0.69 - 4, h * 0.79);
    ry = Math.min(h * 0.323, h / 2 - d * 0.52 - (phone ? 61 : 71));
    tilt = phone ? 0.038 : 0.06;
    s = Math.min(w / 805, h / 530, (ry * 0.776 - d * 0.64 - 4) / 82);
    ctx('core');
    space = ctx('space');
    stage.style.setProperty('--diam', d + 'px');
    labels = nodes.map(measureLabel);
    plate.width = layers.space.width;
    plate.height = layers.space.height;
    c = plate.getContext('2d');
    c.scale(ratio, ratio);
    let seed = 4271;
    function rand() {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    }
    // fine survey grid and stars
    const ink = light ? '#22609c' : '#69c8ff';
    c.save();
    c.globalAlpha = light ? 0.09 : 0.105;
    for (let i = -18; i <= 18; i++) {
      path(
        [
          [x + (i * w) / 12, 0],
          [x + (i * w) / 5, h],
        ],
        grad(x, 0, x, h, ['#00000000', ink, '#00000000']),
        0.6,
      );
      const v = h * (0.34 + 0.038 * i + 0.0007 * i * i);
      path(
        [
          [0, v + tilt * x],
          [w, v - tilt * x],
        ],
        grad(0, v, w, v, ['#00000000', ink, '#00000000']),
        0.6,
      );
    }
    c.restore();
    for (let i = 0; i < 430; i++) {
      const a = rand() * w,
        b = rand() * h,
        alpha = Math.min(1, Math.min(a, b, w - a, h - b) / 70);
      c.globalAlpha = alpha * rand() * (light ? 0.33 : 0.75);
      arc(a, b, rand() * 1 + 0.35, 0.85, ink, 0, 0, tau, true);
      if (i % 23 === 0) {
        glow(a, b, 9, ink + '88');
        path(
          [
            [a - 3, b],
            [a + 3, b],
          ],
          ink,
        );
        path(
          [
            [a, b - 3],
            [a, b + 3],
          ],
          ink,
        );
      }
    }
    c.globalAlpha = 1;
    glow(x, y, w * 0.47, light ? '#3175d522' : '#264bbb44', 0.65);
    glow(x * 0.53, y * 1.14, w * 0.3, '#02cde519', 0.65);
    c.save();
    c.translate(x, y);
    c.transform(1, -tilt, 0, 1, 0, 0);
    const beam = grad(
      -rx,
      0,
      rx,
      0,
      light ? ['#255fa4', '#009aae', '#4f76d4', '#8e4be0'] : ['#217eea', '#56f6ff', '#4d86ff', '#bc84ff'],
    );
    for (const [r, opacity, t] of [
      [1.24, 0.15, 0.8],
      [1.12, 0.32, 1],
      [1.035, 0.42, 0.8],
      [1, 0.05, 18],
      [1, 0.14, 6],
      [1, 0.9, 2],
      [0.958, 0.42, 0.9],
      [0.86, 0.35, 1],
      [0.72, 0.2, 0.7],
    ]) {
      c.globalAlpha = opacity;
      c.setLineDash(r === 0.86 ? [3, 6] : []);
      arc(0, 0, rx * r, ry * r, beam, t);
    }
    c.setLineDash([]);
    for (let j = 0; j < 240; j++) {
      const a = (j * tau) / 240,
        A = rx * Math.cos(a),
        B = ry * Math.sin(a),
        t = j % 10 ? 1.078 : 1.055;
      c.globalAlpha = j % 10 ? 0.33 : 0.77;
      path(
        [
          [A * t, B * t],
          [A * 1.103, B * 1.103],
        ],
        beam,
        j % 10 ? 0.8 : 1.5,
      );
    }
    for (let i = 0; i < 6; i++) {
      const a = ((i - 1) * tau) / 6 - Math.PI / 2;
      c.globalAlpha = 0.78;
      arc(0, 0, rx * 0.955, ry * 0.955, beam, 2.6, a + 0.21, a + 0.53);
      const k = a + 0.71,
        A = rx * Math.cos(k),
        B = ry * Math.sin(k);
      glow(A, B, 13, light ? '#0a67b7aa' : '#3bdcffaa');
      arc(A, B, 2.3, 2.3, light ? '#2570a7' : '#d2fff9', 0, 0, tau, true);
    }
    c.restore();
    // Layered machined base under the optical core
    c.save();
    c.translate(x, y + ry * 0.224);
    c.scale(s, s * 0.7);
    c.transform(1, -0.068, 0, 1, 0, 0);
    const accent = hues[current][0];
    glow(0, 67, 215, '#000b27c9', 0.36);
    for (let j = 0; j < 3; j++) {
      const r = 141 - 16 * j,
        b = r * 0.35,
        z = 56 - j * 12;
      const steel = grad(-r, 0, r, 0, [
        '#0c2d56',
        '#2267b3',
        '#08132f',
        '#143066',
        '#285489',
        '#0c1c41',
        '#343b91',
        '#0a1643',
      ]);
      for (let a = 11; a >= 0; a--) arc(0, z + a, r, b, steel, 0, 0, tau, true);
      arc(0, z + 10, r, b, '#53cdff90', 1.3, 0, Math.PI);
      arc(0, z, r, b, grad(-r, -25, r, 68, ['#214583', '#071633', '#195bb4', '#070e2b']), 0, 0, tau, true);
      arc(0, z, r, b, beam, 1.5);
      arc(0, z, r - 5, b - 2, '#529afda0', 0.8);
      c.shadowColor = accent;
      c.shadowBlur = 10;
      arc(0, z + 5, r, b, j === 1 ? accent : '#80e9ff', 2, 0.27 + j * 0.42, 1.27 + j * 0.67);
      c.shadowBlur = 0;
    }
    for (let j = 0; j < 96; j++) {
      const a = (tau * j) / 96;
      path(
        [
          [125 * Math.cos(a), 55 + 43 * Math.sin(a)],
          [136 * Math.cos(a), 55 + 47 * Math.sin(a)],
        ],
        j % 4 ? '#65c6ff99' : '#d8f7ff',
        j % 4 ? 1 : 2,
      );
    }
    glow(0, 30, 134, accent + '85', 0.36);
    arc(0, 32, 81, 28, '#abedff', 2);
    arc(0, 32, 70, 23, accent, 3);
    arc(0, 32, 53, 18, '#ffffff90');
    for (let i = 0; i < 85; i++) {
      const u = rand() * 225 - 112.5,
        v = rand() * 200 - 164;
      glow(u, v, 2 + rand() * 2, accent + '8c');
      arc(u, v, 0.85, 0.85, '#e6fcff94', 0, 0, tau, true);
    }
    c.restore();
    projectOrbit();
    emblem();
  }
  // Orthographic software renderer. The depth buffer is confined to the mark,
  // and oversampled independently from the surrounding instrument display.
  const surface = document.createElement('canvas'),
    sc = surface.getContext('2d');
  let depth, pixels;
  function emblem() {
    c = layers.core.getContext('2d');
    c.clearRect(0, 0, w, h);
    const time = still || media.matches ? 0 : angle;
    const ax = 0.036 * Math.sin(time * 0.83),
      ay = 0.055 * Math.sin(time);
    const cx = Math.cos(ax),
      sx = Math.sin(ax),
      cy = Math.cos(ay),
      sy = Math.sin(ay);
    const size = Math.max(1, Math.min(ry * 1.236, w * 0.355, (ry - d * 0.69) * 1.87));
    const L = Math.ceil(size * 2.3),
      unit = L / 700;
    if (surface.width !== L) {
      surface.width = surface.height = L;
      depth = new Float32Array(L * L);
      pixels = sc.createImageData(L, L);
    }
    const rgba = pixels.data;
    depth.fill(-1e7);
    rgba.fill(0);
    function project(X, Y, Z) {
      X -= 505;
      Y -= 486;
      const lateral = X * cy + sy * Z,
        forward = Z * cy - sy * X;
      return [(350 + lateral) * unit, (350 + Y * cx - forward * sx) * unit, (forward * cx + Y * sx) * unit];
    }
    // Smooth painted metal with a narrow studio strip light, broad fill,
    // grazing reflection and a department-coloured edge on the dark side.
    const pigment = (k) =>
      k === 2
        ? [
            [12, 195, 154],
            [149, 215, 37],
          ]
        : [
            [5, 116, 193],
            [97, 238, 255],
          ];
    const edge = hues[current][0]
      .slice(1)
      .match(/../g)
      .map((v) => parseInt(v, 16));
    function sweepPiece(p, q, k, head = false) {
      const [a, b, z, r, t] = p,
        dx = q[0] - a,
        dy = q[1] - b,
        dz = q[2] - z,
        dr = q[3] - r;
      const inv = 1 / (dx * dx + dy * dy || 1);
      const xmin = Math.max(0, Math.floor(Math.min(a, q[0]) - r)),
        xmax = Math.min(L - 1, Math.ceil(Math.max(a, q[0]) + r));
      const ymin = Math.max(0, Math.floor(Math.min(b, q[1]) - r)),
        ymax = Math.min(L - 1, Math.ceil(Math.max(b, q[1]) + r));
      const [dark, bright] = pigment(k);
      const l = Math.sqrt(inv),
        tx = dx * l,
        ty = dy * l,
        tz = dz * l;
      for (let j = ymin; j <= ymax; j++)
        for (let i = xmin; i <= xmax; i++) {
          const u = i + 0.5 - a,
            v = j + 0.5 - b,
            m = (u * dx + v * dy) * inv;
          if (!head && (m < -0.48 || m > 1.48)) continue;
          const R = r + m * dr,
            U = (u - dx * m) / R,
            V = (v - dy * m) / R;
          if (U * U + V * V > 1) continue;
          const W = Math.sqrt(1 - U * U - V * V);
          const normalZ = W / Math.sqrt(1 + tz * tz);
          const X = U - tx * tz * normalZ,
            Y = V - ty * tz * normalZ;
          const D = z + dz * m + R * normalZ,
            idx = i + L * j;
          if (D <= depth[idx]) continue;
          depth[idx] = D;
          const blend =
            k === 2
              ? Math.min(1, (610 - i / unit - (j / unit) * 0.26) / 350)
              : Math.min(1, Math.max(0, (i / unit - 80) * 0.0011 + (j / unit - 170) * 0.00082));
          const diffuse = Math.max(0, 0.84 * normalZ - 0.48 * Y - 0.26 * X);
          const glint = Math.max(0, 1 - 5.6 * Math.abs(Y + 0.43 * normalZ + 0.18 * X));
          const rim = (1 - W) ** 3;
          const sparkle = Math.max(0, -0.37 * X - 0.54 * Y + 0.756 * normalZ) ** 19;
          const refl = (head ? 0.15 : 0.3) * glint ** 2 + 0.87 * sparkle + 0.47 * rim;
          const shade = (light ? 0.52 : 0.6) + 0.54 * diffuse;
          const f = idx * 4;
          for (let channel = 0; channel < 3; channel++) {
            const base = dark[channel] + (bright[channel] - dark[channel]) * Math.max(0, blend);
            rgba[f + channel] = base * shade + (255 - base * 0.62) * refl + edge[channel] * 0.2 * rim;
          }
          rgba[f + 3] = 255;
        }
    }
    // Adjacent segments overlap slightly to close the curved silhouette.
    sweeps.forEach((line, k) => {
      const pts = line.map(([X, Y, Z, R, t]) => [...project(X, Y, Z), R * unit, t]);
      for (let i = 1; i < pts.length; i++) sweepPiece(pts[i - 1], pts[i], k);
      const p = pts[0].slice();
      p[3] = 28 * unit;
      sweepPiece(p, p, k, true);
    });
    sc.putImageData(pixels, 0, 0);
    const u0 = x,
      v0 = y + 2 * Math.sin(time * 1.35) - 0.092 * size;
    c.save();
    c.translate(u0, v0);
    c.scale(size / L, size / L);
    c.translate(-L / 2, -L / 2);
    glow(L / 2, L / 2, L * 0.62, light ? '#edfaffb0' : '#041434c2');
    glow(0.51 * L, 0.53 * L, 0.41 * L, light ? '#40b6ec36' : '#006eca52');
    const center = project(521, 525, 0);
    glow(...center.slice(0, 2), L * 0.235, hues[current][0] + (light ? '48' : '68'));
    // The cube has three orthogonal axes. Four corners are visible around the upper face.
    function corner(a, b, h) {
      const edge = 72;
      return project(
        521 + (edge * (a - b)) / Math.sqrt(2),
        525 + edge * ((a + b) / Math.sqrt(6) - h * Math.sqrt(2 / 3)),
        (edge * (a + b + h - 1.5)) / Math.sqrt(3),
      ).slice(0, 2);
    }
    const back = corner(0, 0, 1),
      right = corner(1, 0, 1),
      left = corner(0, 1, 1),
      mid = corner(1, 1, 1);
    const lowerR = corner(1, 0, 0),
      lowerL = corner(0, 1, 0),
      bottom = corner(1, 1, 0);
    function bevel(face, colors) {
      path(face, '#03234c', 5 * unit, grad(...face[0], ...face[2], colors));
      const f = face.map(([u, v]) => [
        u * 0.912 + (face[0][0] + face[2][0]) * 0.044,
        v * 0.912 + (face[0][1] + face[2][1]) * 0.044,
      ]);
      path(f, '#ffffff72', unit * 1.45);
      path([face[0], face[1], face[2]], '#dcffffb0', unit * 1.65);
    }
    c.lineJoin = 'round';
    bevel([left, mid, bottom, lowerL], ['#deff69', '#96d932', '#5eab12']);
    bevel([mid, right, lowerR, bottom], ['#74eff6', '#178dcd', '#06497b']);
    bevel([left, back, right, mid], ['#00b2b5', '#32d7ab', '#b6ec4a']);
    path([left, mid, right], '#002445', 3 * unit);
    path([mid, bottom], '#002445', 3 * unit);
    glow(...mid, 11 * unit, '#f0ffffca');
    c.shadowColor = light ? '#022e6299' : '#000818';
    c.shadowOffsetY = size * 0.016;
    c.shadowBlur = size * 0.025;
    c.drawImage(surface, 0, 0);
    c.shadowOffsetY = 0;
    c.shadowBlur = 0;
    for (const line of sweeps) {
      const [px, py] = project(...line[0]);
      glow(px - 10 * unit, py - 14 * unit, 12 * unit, '#ffffffa8');
    }
    c.restore();
  }

  function tick(t) {
    if (life.signal.aborted || paused() || !space) return;
    if (turn) advance(t);
    else if (t - last > 48) {
      angle += Math.min(70, t - last) * 0.00069;
      last = t;
      emblem();
    }
    frame = requestAnimationFrame(tick);
  }
  function sync() {
    clearTimeout(timer);
    if (life.signal.aborted || nodes.length < 2) return;
    const on = enabled && !still;
    const running = on && !reading && !paused();
    toggle.disabled = still;
    toggle.setAttribute('aria-checked', String(on));
    status.textContent = still
      ? 'ลดการเคลื่อนไหว'
      : !enabled
        ? 'ค้างให้อ่าน'
        : reading
          ? 'พักขณะอ่าน'
          : 'ทุก 6 วินาที';
    if (!running) return;
    timer = setTimeout(() => {
      if (life.signal.aborted || !enabled || reading || paused()) return;
      choose((current + 1) % nodes.length, false);
      sync();
    }, intervalMs);
  }
  function hold() {
    if (!enabled) return;
    enabled = false;
    sync();
  }
  function effect() {
    if (life.signal.aborted) return;
    cancelAnimationFrame(frame);
    const newLight = root.dataset.theme !== 'dark';
    const newStill = media.matches || root.classList.contains('fx-off');
    const changed = light !== newLight || still !== newStill;
    light = newLight;
    still = newStill;
    if (paused()) settle();
    if (changed || !space) draw();
    else if (paused()) {
      projectOrbit();
      emblem();
    }
    if (!paused()) frame = requestAnimationFrame(tick);
    sync();
  }
  function dispose() {
    if (life.signal.aborted) return;
    life.abort();
    cancelAnimationFrame(frame);
    cancelAnimationFrame(paintFrame);
    clearTimeout(timer);
    resize.disconnect();
    settings.disconnect();
    visibility.disconnect();
    mounted.delete(host);
    scene.remove();
    for (const canvas of [layers.core, layers.space, plate, surface]) canvas.width = canvas.height = 0;
    depth = pixels = null;
  }
  listen(toggle, 'click', () => {
    enabled = !enabled;
    reading = false;
    sync();
  });
  // Intentional selection or reading stays locked until the switch is turned on.
  // Do not lock on scrolling the entire ERP page just to reach the orbit.
  for (const area of [stage, panel]) {
    for (const type of ['focusin', 'pointerdown', 'keydown', 'click'])
      listen(
        area,
        type,
        (e) => {
          if (area === panel || e.target.closest('.wfo-node')) hold();
        },
        { capture: true },
      );
  }
  for (const type of ['pointerenter', 'pointerleave'])
    listen(panel, type, (e) => {
      if (e.pointerType !== 'mouse') return;
      reading = type === 'pointerenter';
      sync();
    });
  listen(panel, 'wheel', hold, { passive: true });
  listen(
    panel,
    'scroll',
    (e) => {
      if (e.target.scrollTop > 0) hold();
    },
    { capture: true, passive: true },
  );
  listen(media, 'change', effect);
  listen(document, 'visibilitychange', effect);
  listen(window, 'pagehide', () => {
    away = true;
    effect();
  });
  listen(window, 'pageshow', () => {
    away = false;
    effect();
  });
  listen(stylesheet, 'load', () => {
    scene.hidden = false;
    effect();
  });
  listen(document.fonts, 'loadingdone', requestDraw);
  const resize = new ResizeObserver(() => {
    if (seen && !scene.isConnected) {
      dispose();
      return;
    }
    seen = scene.isConnected;
    if (w !== stage.clientWidth || h !== stage.clientHeight) draw();
  });
  let settingsKey = readSettings();
  function readSettings() {
    return [root.dataset.theme, root.classList.contains('fx-off'), root.classList.contains('fx-paused')].join('/');
  }
  const settings = new MutationObserver(() => {
    const next = readSettings();
    if (next === settingsKey) return;
    settingsKey = next;
    effect();
  });
  const visibility = new IntersectionObserver(([entry]) => {
    if (inView === entry.isIntersecting) return;
    inView = entry.isIntersecting;
    effect();
  });
  mounted.set(host, dispose);
  listen(signal, 'abort', dispose, { once: true });
  resize.observe(stage);
  settings.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme'] });
  visibility.observe(stage);
  effect();
  return {
    select(index) {
      choose(index, true, false);
    },
    setLate,
  };
}
