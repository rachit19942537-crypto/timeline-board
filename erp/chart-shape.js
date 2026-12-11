// Pure shapes behind the vertical column charts and the ring charts (no DOM, tested in chart-shape.test.mjs).
export const OTHER = 'อื่น ๆ';
export const RANK_LIMIT = 8;
export const RANK_LIMIT_NARROW = 5;
export const RING_GROUPS = 6;

const amount = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * A ranking for at most `limit` columns: high to low (ties keep their given order), the rest merged into one last
 * row "อื่น ๆ". A row marked `other` is already such a remainder: it stays last and takes the cut rows in.
 * One row over the limit is shown as itself, because a remainder of a single row would use the same space.
 * merge: false cuts without a remainder (shares and rates cannot be added up); `cut` then says how many were left out.
 */
export function foldRanked(rows, limit = RANK_LIMIT, { merge = true, label = OTHER } = {}) {
  const given = rows.find((row) => row.other);
  const sorted = rows.filter((row) => !row.other).map((row, at) => ({ row, at }))
    .sort((a, b) => amount(b.row.value) - amount(a.row.value) || a.at - b.at).map(({ row }) => row);
  const room = !merge || given ? limit : limit + 1;
  const shown = sorted.length <= room ? sorted : sorted.slice(0, limit), cut = sorted.slice(shown.length);
  if (!merge) return { shown, other: null, cut: cut.length };
  if (!cut.length && !given) return { shown, other: null, cut: 0 };
  const cents = cut.reduce((sum, row) => sum + Math.round(amount(row.value) * 100), Math.round(amount(given?.value) * 100));
  return {
    shown, cut: cut.length,
    other: { ...given, label: given?.label || label, value: cents / 100, other: true, rows: cut, count: cut.length + (given?.count || 0) },
  };
}

/** Shares of a whole in percent with one decimal that add up to exactly 100 (largest remainder). Negative parts count as 0. */
export function shares(values) {
  const parts = values.map((v) => Math.max(0, amount(v))), total = parts.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return parts.map(() => 0);
  const raw = parts.map((v) => (v / total) * 1000), tenths = raw.map(Math.floor);
  let left = 1000 - tenths.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => [v - tenths[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left-- <= 0) break;
    tenths[i]++;
  }
  return tenths.map((t) => t / 10);
}

/**
 * Arcs of a ring in percent of the circle. A part below `min` percent is drawn `min` wide so that it can be seen and
 * pointed at; the larger parts give that room back, so the arcs still close the ring exactly.
 */
export function ringArcs(values, min = 3) {
  const parts = values.map((v) => Math.max(0, amount(v))), total = parts.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return parts.map(() => ({ start: 0, size: 0 }));
  const live = parts.filter((v) => v > 0).length, floor = Math.min(min, 100 / live);
  const real = parts.map((v) => (v / total) * 100);
  const small = real.map((v) => v > 0 && v < floor);
  const taken = small.filter(Boolean).length * floor, rest = real.reduce((sum, v, i) => sum + (small[i] ? 0 : v), 0);
  let start = 0;
  return real.map((v, i) => {
    const size = !v ? 0 : small[i] ? floor : rest > 0 ? (v / rest) * (100 - taken) : floor;
    const arc = { start, size };
    start += size;
    return arc;
  });
}

/**
 * Heights of columns on one zero line, in percent of the plot. A column that has a value never gets shorter than
 * `min` percent, so a small one beside a huge one can still be seen and pressed.
 */
export function columnHeights(values, min = 2.5) {
  const list = values.map(amount), high = Math.max(0, ...list), low = Math.min(0, ...list), range = high - low || 1;
  const zero = low < 0 ? (-low / range) * 100 : 0;
  return list.map((v) => {
    const size = v ? Math.max((Math.abs(v) / range) * 100, min) : 0;
    return { size, bottom: v < 0 ? Math.max(0, zero - size) : zero, zero };
  });
}
