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
