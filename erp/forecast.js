export const buddhistYear = (year) => Number(year) + 543;
export const fiscalYear = (iso) => buddhistYear(iso.slice(0, 4)) + (Number(iso.slice(5, 7)) >= 10 ? 1 : 0);
export const monthKey = (year, month) => year + '-' + String(month).padStart(2, '0');
export function shiftMonth(key, offset) {
  const [y, m] = key.split('-').map(Number);
  const index = y * 12 + m - 1 + offset;
  return monthKey(Math.floor(index / 12), (index % 12) + 1);
}

// Absent periods are unknown. Callers must supply an explicit zero for a known zero month.
export function monthlySeries(records) {
  const months = new Map();
  for (const { month, value } of records) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !Number.isFinite(value)) continue;
    const row = months.get(month) || { month, cents: 0, count: 0 };
    row.cents += Math.round(value * 100);
    row.count++;
    months.set(month, row);
  }
  return [...months.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map(({ month, cents, count }) => ({ month, value: cents / 100, count }));
}

// Use completed 12-month windows ending in the same month each year. A missing month
// invalidates that window. Never annualize an unfinished window as if it were complete.
function windows(series, asOf) {
  const amounts = new Map(series.filter((r) => r.month < asOf).map((r) => [r.month, r.value]));
  if (!amounts.size) return [];
  const keys = [...amounts.keys()].sort();
  const candidates = [];
  for (let offset = 0; offset < 12; offset++) {
    const result = [];
    for (let end = shiftMonth(keys.at(-1), -offset); shiftMonth(end, -11) >= keys[0]; end = shiftMonth(end, -12)) {
      const months = Array.from({ length: 12 }, (_, i) => shiftMonth(end, i - 11));
      if (months.every((m) => amounts.has(m)))
        result.unshift({
          end,
          months: new Map(months.map((m) => [m.slice(5), amounts.get(m)])),
          total: months.reduce((sum, m) => sum + amounts.get(m), 0),
        });
    }
    candidates.push(result);
  }
  // Prefer complete calendar years, but accept 12 consecutive observed months for
  // sources that started midyear. A lone recent observation must not erase history.
  candidates.sort(
    (a, b) =>
      Math.min(3, b.length) - Math.min(3, a.length) ||
      Number(b.at(-1)?.end.endsWith('-12') || false) - Number(a.at(-1)?.end.endsWith('-12') || false) ||
      (b.at(-1)?.end || '').localeCompare(a.at(-1)?.end || ''),
  );
  return candidates[0];
}
const level = (n) => (n >= 3 ? 'good' : n ? 'low' : 'none');
export function confidence(series, asOf = new Date().toISOString().slice(0, 7)) {
  return level(windows(series, asOf).length);
}
export function forecast(series, asOf = new Date().toISOString().slice(0, 7)) {
  const all = windows(series, asOf),
    years = all.slice(-3);
  const totals = all.map((y) => y.total).sort((a, b) => a - b);
  const middle = Math.floor(totals.length / 2);
  const median = totals.length % 2 ? totals[middle] : (totals[middle - 1] + totals[middle]) / 2;
  const outliers = all
    .filter((y) => all.length >= 3 && Math.abs(y.total - median) > Math.abs(median) * 0.5)
    .map((y) => y.end);
  const result = {
    confidence: level(all.length),
    periods: years.map((y) => y.end),
    outliers,
    months: [],
    yearly: null,
  };
  if (!years.length) return result;
  const first = years[0],
    last = years.at(-1);
  const span = Number(last.end.slice(0, 4)) - Number(first.end.slice(0, 4));
  const growth = span && first.total > 0 && last.total >= 0 ? (last.total / first.total) ** (1 / span) - 1 : 0;
  const factor = 1 + Math.max(-0.25, Math.min(0.25, growth / 2));
  const estimate = (month) => {
    const samples = years.map((y) => y.months.get(month.slice(5)));
    const mid = (samples.reduce((a, b) => a + b, 0) / samples.length) * factor;
    return { month, low: Math.min(mid, ...samples), mid, high: Math.max(mid, ...samples) };
  };
  result.months = Array.from({ length: 12 }, (_, i) => estimate(shiftMonth(asOf, i + 1)));
  const next = Number(asOf.slice(0, 4)) + 1;
  const annualSamples = years.map((y) => y.total);
  const mid = (annualSamples.reduce((s, v) => s + v, 0) / years.length) * factor;
  result.yearly = { year: next, low: Math.min(mid, ...annualSamples), mid, high: Math.max(mid, ...annualSamples) };
  return result;
}
