// Pure printed-date and currency rules shared by charts and the ERP assistant.
export const months = 'ม.ค. ก.พ. มี.ค. เม.ย. พ.ค. มิ.ย. ก.ค. ส.ค. ก.ย. ต.ค. พ.ย. ธ.ค.'.split(' ');
const longMonths =
  'มกราคม กุมภาพันธ์ มีนาคม เมษายน พฤษภาคม มิถุนายน กรกฎาคม สิงหาคม กันยายน ตุลาคม พฤศจิกายน ธันวาคม'.split(' ');
export const digits = (value) =>
  String(value || '')
    .trim()
    .replace(/[๐-๙]/g, (c) => String('๐๑๒๓๔๕๖๗๘๙'.indexOf(c)));
export function dateKey(value) {
  const raw = digits(value).replace(/พ\.ศ\.\s*/g, '');
  let year, month, day;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  const thai = /^(\d{1,2})(?:\/|\s+)([^\s/]+)(?:\/|\s+)(\d{4})$/.exec(raw);
  if (iso) [, year, month, day] = iso;
  else if (thai) {
    [, day, month, year] = thai;
    if (!/^\d+$/.test(month))
      month =
        longMonths.indexOf(month) + 1 ||
        months.findIndex((m) => m.replaceAll('.', '') === month.replaceAll('.', '')) + 1;
  } else return null;
  year = Number(year);
  month = Number(month);
  day = Number(day);
  if (year >= 2400) year -= 543;
  const d = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 &&
    year <= 2200 &&
    d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day
    ? d.toISOString().slice(0, 10)
    : null;
}
export const documentDate = (row) => dateKey(row.date_label) || dateKey(row.doc_date);
export const amount = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const round = (n) => Math.round(n * 100) / 100;
export function poBaht(row) {
  const total = amount(row.total),
    rate = amount(row.exchange_rate);
  if (total === null) return null;
  if ((row.currency || 'THB').toUpperCase() === 'THB') return round(total);
  if (rate === null || rate <= 0) return null;
  // Stored totals have two decimal places and FX rates six. Round once like PostgreSQL numeric.
  const product = BigInt(Math.round(Math.abs(total) * 100)) * BigInt(Math.round(rate * 1e6));
  return (Math.sign(total) * Number((product + 500000n) / 1000000n)) / 100;
}
