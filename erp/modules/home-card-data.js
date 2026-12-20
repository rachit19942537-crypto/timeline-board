import { MONTH_SHORT, monthKeys, monthSeries, satang } from '../exec-data.js';
import { thaiDate } from '../home-data.js';

const DAY = 86400000;
const isoDay = value => new Date(value).toISOString().slice(0, 10);

export function cashTrendData(receipts, expenses, period, today) {
  const daily = period.kind === 'month';
  const size = daily ? 10 : 7;
  const month = monthKeys(period, today);
  const keys = daily
    ? Array.from({ length: (Date.parse(period.to) - Date.parse(period.from)) / DAY },
      (_, i) => isoDay(Date.parse(period.from) + i * DAY))
    : month.keys;
  const source = [
    { key: 'in', label: 'รับเงินจริง', rows: receipts },
    { key: 'out', label: 'จ่ายจริง', rows: expenses },
  ].map(({ rows, ...series }) => ({ ...series, rows: rows.filter(r => r.d >= period.from && r.d < period.to) }));

  // Skip future buckets without records, while retaining every amount included in the selected totals.
  const last = source.reduce((max, { rows }) => rows.reduce((end, row) => end < row.d ? row.d : end, max), today);
  const shown = keys.filter(key => key <= last.slice(0, size));
  const series = source.map(({ rows, ...item }) => {
    if (!daily) return { ...item, ...monthSeries(rows, shown) };
    const buckets = new Map(shown.map(key => [key, { cents: 0, count: 0 }]));
    for (const row of rows) {
      const bucket = buckets.get(row.d);
      if (!bucket) continue;
      bucket.cents += satang(row.v);
      bucket.count++;
    }
    const values = [...buckets.values()];
    return { ...item, values: values.map(v => v.cents / 100), counts: values.map(v => v.count) };
  }).filter(line => line.counts.filter(Boolean).length >= 2);
  if (!series.length) return null;
  const label = key => daily ? thaiDate(key) : MONTH_SHORT[Number(key.slice(5)) - 1];
  return {
    series,
    labels: shown.map(label),
    caption: `ยอดราย${daily ? 'วัน' : 'เดือน'} (บาท) · ${label(shown[0])} ถึง ${label(shown.at(-1))}${daily ? '' : ' ' + (period.year + 543)}`,
  };
}
