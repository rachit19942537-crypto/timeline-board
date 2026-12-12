import { monthlySeries, forecast, monthKey } from './forecast.js';
import { netState } from './purchase-history-data.js';

export function grouped(rows, key, amount) {
  const sums = new Map();
  for (const row of rows) {
    const name = key(row),
      value = amount(row);
    if (name == null || !Number.isFinite(value)) continue;
    sums.set(name, (sums.get(name) || 0) + Math.round(value * 100));
  }
  return [...sums].map(([label, cents]) => ({ label, value: cents / 100 }));
}
export function purchaseData(rows, today) {
  const missing = rows.filter((r) => !r.doc_date).length;
  const dated = rows.filter((r) => r.doc_date && r.doc_date >= '2010-01-01' && r.doc_date <= today);
  const known = dated.filter((r) => netState(r).net !== null);
  const series = monthlySeries(known.map((r) => ({ month: r.doc_date.slice(0, 7), value: netState(r).net })));
  return {
    missing,
    invalid: rows.length - missing - dated.length,
    unknown: dated.length - known.length,
    dated,
    known,
    series,
  };
}
export function itemPrices(rows) {
  const items = new Map();
  for (const row of rows)
    for (const [raw, , unit, price] of row.lines || []) {
      const name = String(raw || '').trim();
      if (!name || price == null || price === '' || !Number.isFinite(Number(price))) continue;
      const currency = row.currency || (row.kind === 'domestic' || netState(row).net !== null ? 'THB' : '');
      if (!currency) continue;
      const key = JSON.stringify([name, unit, currency]);
      if (!items.has(key)) items.set(key, { name, unit, currency, points: [] });
      items.get(key).points.push({ id: row.id, date: row.doc_date, price: Number(price) });
    }
  for (const item of items.values())
    item.points.sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
  return [...items.values()];
}
export function costSeries(rows) {
  return monthlySeries(
    rows.map((r) => ({
      month: monthKey(Number(r.year_be) - 543, Number(r.month)),
      value: r.amount == null ? NaN : Number(r.amount),
    })),
  );
}
export function costOutlook(rows, today) {
  const asOf = today.slice(0, 7),
    year = asOf.slice(0, 4);
  const series = costSeries(rows).filter((r) => r.month <= asOf);
  const model = forecast(series, asOf),
    current = series.filter((r) => r.month.startsWith(year));
  const actual = current.reduce((sum, r) => sum + r.value, 0);
  const closed = current.filter((r) => r.month < asOf);
  const runRate = closed.length ? closed.reduce((s, r) => s + r.value, 0) / closed.length : null;
  const completeToDate = closed.length === Number(asOf.slice(5)) - 1;
  let full = null;
  if (model.yearly && completeToDate) {
    const now = current.find((r) => r.month === asOf)?.value || 0;
    const seasonal = model.months.find((r) => r.month.slice(5) === asOf.slice(5));
    full =
      actual +
      Math.max(0, seasonal.mid - now) +
      model.months.filter((r) => r.month.startsWith(year)).reduce((s, r) => s + r.mid, 0);
  }
  return { series, model, actual, runRate, full };
}
// Compare only matched completed months within a company and a category.
export function costGrowth(rows, today) {
  const y = Number(today.slice(0, 4)) + 543,
    m = Number(today.slice(5, 7));
  const current = costSeries(rows.filter((r) => Number(r.year_be) === y && Number(r.month) < m));
  const prior = new Map(
    costSeries(rows.filter((r) => Number(r.year_be) === y - 1)).map((r) => [r.month.slice(5), r.value]),
  );
  const matched = current.filter((r) => prior.has(r.month.slice(5)));
  if (matched.length < 3) return null;
  const base = matched.reduce((s, r) => s + prior.get(r.month.slice(5)), 0);
  return base > 0
    ? { pct: (matched.reduce((s, r) => s + r.value, 0) / base - 1) * 100, months: matched.length }
    : null;
}
