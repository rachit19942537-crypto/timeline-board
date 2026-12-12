export function partsDate(day, month, yearBE) {
  if (![day, month, yearBE].every(Number.isInteger) || yearBE < 1543 || yearBE > 9999) return null;
  const year = yearBE - 543;
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 ? date.toISOString().slice(0, 10) : null;
}
export function matches(row, filters) {
  for (const key of ['company_code', 'dept', 'status', 'bill_year_be']) {
    if (filters[key] && String(row[key] ?? '') !== filters[key]) return false;
  }
  const term = String(filters.search || '')
    .trim()
    .toLocaleLowerCase();
  return (
    !term ||
    ['job_no', 'item', 'contract_no', 'office'].some((key) =>
      String(row[key] ?? '')
        .toLocaleLowerCase()
        .includes(term),
    )
  );
}
export const amountKeys = ['amount_before_vat', 'amount_total', 'amount_net'];
export function registerTotals(rows, excludeInternal) {
  const selected = excludeInternal ? rows.filter((r) => !r.intercompany) : rows;
  // Sum in decimal before rounding the displayed total. A missing field is never a zero sale.
  const totals = Object.fromEntries(
    amountKeys.map((key) => {
      const values = selected.map((r) => r[key]).filter((v) => v != null);
      if (!values.length) return [key, null];
      // The page selects numeric columns as text; PostgreSQL returns ordinary decimal notation.
      const parts = values.map(String);
      const places = parts.reduce((max, s) => Math.max(max, s.split('.')[1]?.length || 0), 0);
      const sum = parts.reduce((n, s) => {
        const [whole, dec = ''] = s.split('.');
        return n + BigInt(whole + dec.padEnd(places, '0'));
      }, 0n);
      const digits = (sum < 0n ? -sum : sum).toString().padStart(places + 1, '0');
      const decimal = places ? digits.slice(0, -places) + '.' + digits.slice(-places) : digits;
      return [key, (sum < 0n ? '-' : '') + decimal];
    }),
  );
  return { count: selected.length, totals };
}

/** Group the same visible records used in the footer; a missing amount is distinct from zero. */
export function salesBreakdown(rows) {
  const byYear = new Map(),
    byMonth = new Map(),
    byCompany = new Map(),
    byStatus = new Map();
  let known = 0;
  function add(map, key, row) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  for (const row of rows) {
    if (row.amount_before_vat != null) known++;
    const y = Number(row.bill_year_be),
      m = Number(row.bill_month);
    if (Number.isInteger(y) && y > 0) {
      add(byYear, y, row);
      if (Number.isInteger(m) && m >= 1 && m <= 12) add(byMonth, y + '-' + m, row);
    }
    add(byCompany, row.company_code || 'ไม่ระบุบริษัท', row);
    add(byStatus, row.status || 'ไม่ระบุสถานะ', row);
  }
  function values(map) {
    return [...map].map(([label, group]) => {
      const amount = registerTotals(group, false).totals.amount_before_vat;
      return { label: String(label), amount, value: amount == null ? null : Number(amount), count: group.length };
    });
  }
  return {
    known,
    years: values(byYear).sort((a, b) => Number(a.label) - Number(b.label)),
    companies: values(byCompany),
    statuses: values(byStatus),
    months: values(byMonth).map(({ label, value }) => {
      const [year, month] = label.split('-').map(Number);
      return { year, month, value };
    }),
  };
}

/** Divide a PostgreSQL numeric string by a bill count, rounding only the displayed two decimals. */
export function meanBill(amount, count) {
  if (amount == null || !Number.isSafeInteger(count) || count < 1) return null;
  const [integer, frac = ''] = String(amount).replace(/^[-+]/, '').split('.');
  const value = BigInt(integer + frac) * 100n,
    divisor = 10n ** BigInt(frac.length) * BigInt(count);
  const cents = (value + divisor / 2n) / divisor;
  const digits = cents.toString().padStart(3, '0');
  return (String(amount).startsWith('-') && cents ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2);
}
