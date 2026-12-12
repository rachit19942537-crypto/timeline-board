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
      return {
        label: String(label),
        amount,
        value: amount == null ? null : Number(amount),
        count: group.length,
      };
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

export const unclassified = 'ยังไม่จัดกลุ่ม';
export const missingBrand = 'ไม่ระบุยี่ห้อ';
const fold = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();

function containsKeyword(value, keyword) {
  const word = fold(keyword);
  if (!word) return false;
  // Short Latin instrument codes (e.g. ROV) must be words, not fragments of "approved".
  if (/^[a-z0-9 ]+$/.test(word)) {
    const padded = ' ' + value.replace(/[^a-z0-9]+/g, ' ') + ' ';
    return padded.includes(' ' + word + ' ');
  }
  return (word === 'รถ' ? value.replaceAll('สามารถ', '') : value).includes(word);
}

/** Each bill has one label per dimension. Priority ties use the stable rule ID. */
export function classify(row, rules, aliases) {
  const item = fold(row.item);
  const source = [item, fold(row.brand), fold(row.model)].join('\n');
  const manual = { group: !!row.product_group_override?.trim(), workKind: !!row.work_kind_override?.trim() };
  function label(dimension, value, override) {
    if (override?.trim()) return override.trim();
    let first;
    for (const rule of rules) {
      if (rule.dimension !== dimension || !rule.keywords.some((k) => containsKeyword(value, k))) continue;
      if (
        !first ||
        rule.priority < first.priority ||
        (rule.priority === first.priority && rule.id < first.id)
      )
        first = rule;
    }
    return first?.label || unclassified;
  }
  let brand = fold(row.brand);
  const visited = new Set();
  while (brand && !visited.has(brand)) {
    visited.add(brand);
    const next = aliases.find((a) => fold(a.alias) === brand);
    if (!next || fold(next.canonical) === brand) break;
    brand = fold(next.canonical);
    if (visited.has(brand)) brand = [...visited].sort()[0];
  }
  return {
    group: label('group', source, row.product_group_override),
    workKind: label('workKind', item, row.work_kind_override),
    brand: brand ? brand.toUpperCase() : missingBrand,
    manual,
  };
}

export function productRanking(rows, dimension) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.product[dimension];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const ranked = [...groups]
    .map(([label, bills]) => {
      const amount = registerTotals(bills, false).totals.amount_before_vat;
      return {
        label,
        amount,
        value: amount === null ? null : Number(amount),
        count: bills.length,
        average: meanBill(amount, bills.filter((r) => r.amount_before_vat != null).length),
      };
    })
    .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.label.localeCompare(b.label, 'th'));
  // Allocate hundredths of a percent by largest remainder so the displayed shares sum to 100.
  const places = Math.max(0, ...ranked.map((g) => g.amount?.split('.')[1]?.length || 0));
  const units = ranked.map((g) => {
    const [whole, frac = ''] = (g.amount || '0').split('.');
    return BigInt(whole + frac.padEnd(places, '0'));
  });
  const sum = units.reduce((a, b) => a + b, 0n),
    divisor = sum < 0n ? -sum : sum;
  const fractions = [];
  let allocated = 0n;
  ranked.forEach((g, i) => {
    g.share = null;
    if (!sum || g.amount == null) return;
    const numerator = units[i] * (sum < 0n ? -10000n : 10000n);
    const remainder = ((numerator % divisor) + divisor) % divisor;
    const base = (numerator - remainder) / divisor;
    fractions.push({ g, base, remainder });
    allocated += base;
  });
  fractions.sort((a, b) => (a.remainder === b.remainder ? 0 : a.remainder > b.remainder ? -1 : 1));
  fractions.forEach((f, i) => {
    f.g.share = Number(f.base + (BigInt(i) < 10000n - allocated ? 1n : 0n)) / 100;
  });
  return ranked;
}

// One insertion, deletion or substitution, or the same name with different spacing.
export function similarBrand(a, b) {
  const compact = (s) => fold(s).replace(/[\s.-]+/g, '');
  let x = compact(a),
    y = compact(b);
  if (!x || !y || fold(a) === fold(b)) return false;
  if (x === y) return true;
  if (x.length > y.length) [x, y] = [y, x];
  if (x.length < 4 || y.length - x.length > 1) return false;
  let mismatches = 0;
  for (let i = 0, j = 0; j < y.length; j++) {
    if (x[i] === y[j]) i++;
    else {
      if (++mismatches > 1) return false;
      if (x.length === y.length) i++;
    }
  }
  return true;
}
