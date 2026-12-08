export const cents = (value) => Math.round(Number(value) * 100);
export const totalCost = (rows) => rows.reduce((n, row) => n + cents(row.amount), 0);
export const donationUsed = (row) => cents(row.general) + cents(row.education);
export function groupCosts(rows, key) {
  const buckets = new Map();
  for (const row of rows) {
    const label = key(row);
    buckets.set(label, (buckets.get(label) || 0) + cents(row.amount));
  }
  return [...buckets].sort((a, b) => b[1] - a[1]);
}
export function costSummary(entries, donations, categories, groups, year, company = '') {
  const selected = (rows) => rows.filter((r) => !r.deleted_at && (!company || r.company_code === company));
  const active = selected(entries),
    annual = selected(donations);
  const current = active.filter((r) => r.year_be === year),
    prior = active.filter((r) => r.year_be === year - 1);
  const category = new Map(categories.map((c) => [c.code, c]));
  const donated = annual.filter((r) => r.year_be === year),
    previousDonated = annual.filter((r) => r.year_be === year - 1);
  const byGroup = groups.map((g) => {
    const match = (r) => category.get(r.category_code)?.group_code === g.code;
    const rows = current.filter(match),
      previous = prior.filter(match);
    const social = category.get('donations')?.group_code === g.code;
    return {
      ...g,
      current: totalCost(rows),
      prior: totalCost(previous),
      count: rows.length,
      priorCount: previous.length,
      donated: social ? donated.reduce((n, r) => n + donationUsed(r), 0) : null,
      donationCount: social ? donated.length : 0,
      priorDonated: social ? previousDonated.reduce((n, r) => n + donationUsed(r), 0) : null,
      previousDonationCount: social ? previousDonated.length : 0,
    };
  });
  const total = totalCost(current),
    previous = totalCost(prior);
  const spent = total + donated.reduce((n, r) => n + donationUsed(r), 0);
  const priorSpent = previous + previousDonated.reduce((n, r) => n + donationUsed(r), 0);
  return {
    current,
    prior,
    donated,
    total,
    previous,
    spent,
    priorSpent,
    hasPrevious: !!(prior.length || previousDonated.length),
    byGroup,
    months: Array.from({ length: 12 }, (_, i) => {
      const rows = current.filter((r) => r.month === i + 1);
      return rows.length ? totalCost(rows) : null;
    }),
    top: groupCosts(current, (r) => r.item).slice(0, 5),
  };
}
export function csvCell(value) {
  if (typeof value === 'number') return String(value);
  let s = String(value ?? '');
  if (/^[\s]*[=+@-]|^[\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}

/* ------------------------------------------------------------------------------------------------------------
   Shapes for the screens (erp/modules/company-costs.js). Nothing above is changed and every figure below is a
   sum of the same satang values: these functions only choose which rows are compared and in which order.
   ------------------------------------------------------------------------------------------------------------ */

const liveRows = (rows, company) => rows.filter((r) => !r.deleted_at && (!company || r.company_code === company));

/** The last month (1-12) of a year that has a monthly entry; 0 when the year has none. */
export function lastMonthWithData(entries, year, company = '') {
  return liveRows(entries, company).reduce((m, r) => (r.year_be === year && r.month > m ? r.month : m), 0);
}

/**
 * This year against the year before, fairly: only the categories that have entries in BOTH years, and only
 * the months 1..throughMonth (pass the last month recorded when the year is still running).
 * Annual donations are not part of it (they have no month).
 * → { comparable, categories, onlyCurrent, onlyPrior, current, prior, diff, percent, throughMonth, complete }
 *   current / prior / diff in satang; percent with one decimal, null when the earlier sum is not positive;
 *   complete = every category of either year is in the comparison.
 */
export function yearComparison(entries, year, company = '', throughMonth = 12) {
  const rows = liveRows(entries, company).filter((r) => r.month <= throughMonth);
  const sums = (y) => {
    const map = new Map();
    for (const r of rows) if (r.year_be === y) map.set(r.category_code, (map.get(r.category_code) || 0) + cents(r.amount));
    return map;
  };
  const now = sums(year),
    before = sums(year - 1);
  const categories = [...now.keys()].filter((c) => before.has(c));
  const onlyCurrent = [...now.keys()].filter((c) => !before.has(c)),
    onlyPrior = [...before.keys()].filter((c) => !now.has(c));
  const current = categories.reduce((n, c) => n + now.get(c), 0),
    prior = categories.reduce((n, c) => n + before.get(c), 0);
  return {
    comparable: categories.length > 0,
    categories,
    onlyCurrent,
    onlyPrior,
    current,
    prior,
    diff: current - prior,
    percent: prior > 0 ? Math.round(((current - prior) / prior) * 1000) / 10 : null,
    throughMonth,
    complete: !onlyCurrent.length && !onlyPrior.length,
  };
}

/** Twelve monthly sums of some entries: satang, or null for a month without an entry (as costSummary().months). */
export function monthlyTotals(rows) {
  return Array.from({ length: 12 }, (_, i) => {
    const month = rows.filter((r) => r.month === i + 1);
    return month.length ? totalCost(month) : null;
  });
}

/**
 * What twelve monthly sums say. → { filled, total, average, peak, peakIndex }: months that have entries,
 * their sum, the average of those months (whole satang), the highest month and its index (-1 when none).
 * Among equal months the earliest is the peak.
 */
export function monthStats(months) {
  let filled = 0,
    total = 0,
    peak = null,
    peakIndex = -1;
  months.forEach((value, i) => {
    if (value === null || value === undefined) return;
    filled++;
    total += value;
    if (peak === null || value > peak) {
      peak = value;
      peakIndex = i;
    }
  });
  return { filled, total, average: filled ? Math.round(total / filled) : 0, peak, peakIndex };
}

/**
 * Parts of a whole, largest first: [{ ...part, amount, share }] with share = percent of the sum of the
 * positive amounts, one decimal (0 when that sum is 0). amountOf(part) gives satang.
 */
export function shares(parts, amountOf = (p) => p.amount) {
  const list = parts.map((p) => ({ ...p, amount: amountOf(p) }));
  const whole = list.reduce((n, p) => n + Math.max(0, p.amount), 0);
  return list
    .map((p) => ({ ...p, share: whole > 0 ? Math.round((Math.max(0, p.amount) / whole) * 1000) / 10 : 0 }))
    .sort((a, b) => b.amount - a.amount);
}

// Keep the ranked items first and reconcile the remaining satang in one row.
export function costChartRows(parts, limit = 8) {
  if (parts.length <= limit) return parts;
  const tail = parts.slice(limit);
  return [...parts.slice(0, limit), {
    remainder: true, key: null, name: 'อื่น ๆ (' + tail.length + ' รายการ)',
    amount: tail.reduce((n, p) => n + p.amount, 0),
  }];
}

/** Monthly entries per category code → Map(code → { amount (satang), count }). */
export function categoryTotals(rows) {
  const map = new Map();
  for (const r of rows) {
    const t = map.get(r.category_code) || { amount: 0, count: 0 };
    t.amount += cents(r.amount);
    t.count++;
    map.set(r.category_code, t);
  }
  return map;
}

/**
 * Annual donation rows added up, in satang. A missing figure is not counted as zero: estimate and
 * reportedRemaining are null when no row has one, and left (estimate − used) is null without an estimate
 * on every row that was used in it. → { estimate, general, education, used, left, reportedRemaining, rows }
 */
export function donationTotals(rows) {
  const sum = (key) => {
    const known = rows.filter((r) => r[key] !== null && r[key] !== undefined && r[key] !== '');
    return known.length ? known.reduce((n, r) => n + cents(r[key]), 0) : null;
  };
  const estimate = sum('estimate'),
    used = rows.reduce((n, r) => n + donationUsed(r), 0);
  const withEstimate = rows.filter((r) => r.estimate !== null && r.estimate !== undefined && r.estimate !== '');
  return {
    estimate,
    general: sum('general') ?? 0,
    education: sum('education') ?? 0,
    used,
    left: withEstimate.length
      ? withEstimate.reduce((n, r) => n + cents(r.estimate) - donationUsed(r), 0)
      : null,
    reportedRemaining: sum('reported_remaining'),
    rows: rows.length,
  };
}

// The caller supplies the same visible, filtered rows as the overview total.
export function companySpend(entries, donations) {
  const buckets = new Map(groupCosts(entries, row => row.company_code));
  for (const row of donations) {
    buckets.set(row.company_code,(buckets.get(row.company_code) || 0)+donationUsed(row));
  }
  return shares([...buckets].map(([key,amount])=>({key,name:key,amount})));
}

export function previousMonthChange(values,index) {
  const prior=values[index-1], value=values[index];
  return prior==null || value==null || prior===0 ? null : (value-prior)/Math.abs(prior)*100;
}
