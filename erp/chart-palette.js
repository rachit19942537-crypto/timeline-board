// One palette for every category chart (customers, companies, suppliers, years, slices).
// Status charts do not use this: overdue, warning, done and project stages keep their own colours.
// The first 12 are also CSS variables --chart-item-1 … --chart-item-12 in charts.css.

export const CHART_PALETTE = [
  '#1d4ed8', '#ea580c', '#0f766e', '#db2777', '#4f46e5', '#ca8a04',
  '#0369a1', '#9a3412', '#7c3aed', '#3f6212', '#0e7490', '#be185d',
];
export const CHART_PALETTE_DARK = [
  '#93c5fd', '#fdba74', '#5eead4', '#f9a8d4', '#a5b4fc', '#fcd34d',
  '#7dd3fc', '#fb923c', '#d8b4fe', '#bef264', '#67e8f9', '#fb7185',
];

// Stage and result colours. These stay put so a status is never painted as a random category.
export const stageColours = {
  planning: '#64748b',
  not_submitted: '#64748b',
  to_submit: '#0369a1',
  awaiting_result: '#7c3aed',
  pending: '#b45309',
  active: '#1d4ed8',
  in_progress: '#1d4ed8',
  awaiting_delivery: '#c2410c',
  delivered: '#0f766e',
  on_hold: '#b45309',
  paid: '#15803d',
  done: '#15803d',
  closed: '#15803d',
  stopped: '#b91c1c',
  cancelled: '#b91c1c',
};

const rgb = (hex) => hex.slice(1).match(/../g).map((part) => parseInt(part, 16));
const hexOf = (values) => '#' + values.map((value) => value.toString(16).padStart(2, '0')).join('');

export function chartShade(colour, target, fraction) {
  const from = rgb(colour), to = rgb(target);
  return hexOf(from.map((value, i) => Math.round(value + (to[i] - value) * fraction)));
}

export function chartTheme() {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function listed(index, theme) {
  const dark = theme === 'dark';
  const list = dark ? CHART_PALETTE_DARK : CHART_PALETTE;
  const slot = ((index % list.length) + list.length) % list.length;
  if (typeof document !== 'undefined' && Math.floor(Math.abs(index) / list.length) === 0) {
    const painted = getComputedStyle(document.documentElement).getPropertyValue('--chart-item-' + (slot + 1)).trim();
    if (/^#[0-9a-f]{6}$/i.test(painted)) return painted.toLowerCase();
  }
  return list[slot];
}

/** Colour number `index`. Past the first 12, a lighter or darker step of the same hue, so item 13 is not item 1. */
export function chartColour(index, theme = chartTheme()) {
  const base = listed(index, theme);
  const step = Math.floor(Math.abs(index) / (theme === 'dark' ? CHART_PALETTE_DARK.length : CHART_PALETTE.length));
  if (!step) return base;
  return chartShade(base, theme === 'dark' ? '#ffffff' : '#0b1220', Math.min(0.42, 0.16 * step));
}

export function chartKeyIndex(key) {
  const text = String(key ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 48;
}

/** Same name, same colour, on every chart and after a reload. */
export function colourFor(key, theme = chartTheme()) {
  return chartColour(chartKeyIndex(key), theme);
}

/**
 * One colour per key, in this order. A neighbour that would repeat the previous colour
 * takes the next step, so two different items side by side never share a swatch.
 * The same key twice in a row stays the same colour.
 */
export function coloursFor(keys, theme = chartTheme()) {
  const out = [];
  keys.forEach((key, i) => {
    let n = chartKeyIndex(key);
    let colour = chartColour(n, theme);
    let guard = 0;
    while (i && colour.toLowerCase() === out[i - 1].toLowerCase() && String(key) !== String(keys[i - 1]) && guard < 47) {
      colour = chartColour(++n, theme);
      guard++;
    }
    out.push(colour);
  });
  return out;
}

export function stageColour(key, theme = chartTheme()) {
  return stageColours[key] || colourFor(key, theme);
}

const MEANING_NAMES = {
  'กำไรสุทธิ': ['#15803d', '#6ee7a8'],
  'กำไรขั้นต้น': ['#15803d', '#6ee7a8'],
};

/** A series that means profit stays green. Every other series is a category colour. */
export function seriesColour(name, theme = chartTheme()) {
  const meaning = MEANING_NAMES[name];
  if (meaning) return theme === 'dark' ? meaning[1] : meaning[0];
  return colourFor(name, theme);
}

export function inkOn(colour) {
  const [r, g, b] = rgb(colour).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const white = 1.05 / (lum + 0.05);
  const black = (lum + 0.05) / 0.05;
  return white >= black ? '#ffffff' : '#102033';
}
