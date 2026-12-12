import { classify, productRanking, registerTotals } from './sales-history-data.js';

const missingAgency = 'ไม่ระบุหน่วยงาน';
const missingCompany = 'ไม่ระบุบริษัท';
const byLabel = (a, b) => a.localeCompare(b, 'th');
const billYear = (row) => {
  const year = Number(row.bill_year_be);
  return Number.isInteger(year) && year > 0 ? year : null;
};
const fold = (value) => String(value ?? '').trim().toLowerCase();
// Sum in decimal as the sales register does. Expose Number values for charts.
const amountText = (rows) => registerTotals(rows, false).totals.amount_before_vat;
const amount = (rows) => {
  const value = amountText(rows);
  return value === null ? null : Number(value);
};

function selectedRows(rows, { excludeInternal = false } = {}) {
  return excludeInternal ? rows.filter((row) => !row.intercompany) : rows;
}

function classifiedRows(rows, { rules = [], aliases = [] }) {
  return rows.map((row) => ({ ...row, product: classify(row, rules, aliases) }));
}

function bucket(rows, keyFor) {
  const buckets = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(row);
  }
  return buckets;
}

function dimensionValue(row, dimension) {
  if (dimension === 'agency') return String(row.dept ?? '').trim();
  if (dimension === 'company') return String(row.company_code ?? '').trim();
  return row.product[dimension];
}

function dimensionKey(value, dimension) {
  return dimension === 'agency' || dimension === 'company' || dimension === 'brand' ? fold(value) : value;
}

function change(aText, bText) {
  const a = aText === null ? null : Number(aText);
  const b = bText === null ? null : Number(bText);
  if (a === null || b === null) return { a, b, diff: null, pct: null };

  // Reuse the register's decimal summation for B minus A before converting to a chart value.
  const negativeA = aText.startsWith('-') ? aText.slice(1) : '-' + aText;
  const diff = amount([{ amount_before_vat: bText }, { amount_before_vat: negativeA }]);
  const pct = a === 0 ? null : diff / Math.abs(a) * 100;
  return { a, b, diff, pct: Number.isFinite(pct) ? pct : null };
}

function inPeriod(row, [start, end]) {
  const year = billYear(row);
  return year !== null && year >= start && year <= end;
}

function periodAmount(rows) {
  // An empty category or period contributes zero. Bills with unknown amounts stay unknown.
  return rows.length ? amountText(rows) : '0';
}

/** Compare inclusive Buddhist-year ranges. A is the base period. */
export function comparePeriods(rows, { a, b, dimension, ...options }) {
  const selected = selectedRows(rows, options);
  const periodA = selected.filter((row) => inPeriod(row, a));
  const periodB = selected.filter((row) => inPeriod(row, b));
  const group = (period) => {
    const prepared = dimension === 'company' || dimension === 'agency' ? period : classifiedRows(period, options);
    return bucket(prepared, (row) => dimensionKey(dimensionValue(row, dimension), dimension));
  };
  const groupsA = group(periodA);
  const groupsB = group(periodB);
  const items = [...new Set([...groupsA.keys(), ...groupsB.keys()])].map((key) => {
    const left = groupsA.get(key) ?? [];
    const right = groupsB.get(key) ?? [];
    const label = dimensionValue(right[0] ?? left[0], dimension) ||
      (dimension === 'agency' ? missingAgency : missingCompany);
    const values = change(periodAmount(left), periodAmount(right));
    let status = 'flat';
    if (!left.length) status = 'new';
    else if (!right.length) status = 'gone';
    else if (values.diff > 0) status = 'up';
    else if (values.diff < 0) status = 'down';
    return { label, ...values, status };
  });
  items.sort((left, right) =>
    (Math.abs(right.diff ?? 0) - Math.abs(left.diff ?? 0)) || byLabel(left.label, right.label));
  return { ...change(periodAmount(periodA), periodAmount(periodB)), items };
}

function customerGroups(rows) {
  return [...bucket(rows, (row) => fold(row.dept))].map(([key, bills]) => ({
    key,
    label: key ? String(bills[0].dept).trim() : missingAgency,
    rows: bills,
    amount: amount(bills),
  }));
}

function rankCustomers(left, right) {
  return (right.amount ?? -Infinity) - (left.amount ?? -Infinity) || byLabel(left.label, right.label);
}

function yearlyAmounts(rows) {
  return [...bucket(rows.filter((row) => billYear(row) !== null), billYear)]
    .map(([year, bills]) => ({ year, amount: amount(bills) }))
    .sort((a, b) => a.year - b.year);
}

/** Keep all sales in the denominator. Combine the customers beyond limit in one row. */
export function topCustomers(rows, { limit = 10, ...options } = {}) {
  const groups = customerGroups(selectedRows(rows, options));
  const named = groups.filter((customer) => customer.key).sort(rankCustomers);
  const leaders = named.slice(0, limit);
  const remaining = named.slice(limit);
  if (remaining.length) {
    const otherRows = remaining.flatMap((customer) => customer.rows);
    leaders.push({ label: 'อื่น ๆ', rows: otherRows, amount: amount(otherRows) });
  }
  const unnamed = groups.find((customer) => !customer.key);
  if (unnamed) leaders.push(unnamed);

  const shareRows = leaders.flatMap((customer, index) => customer.rows.map((row) => ({
    amount_before_vat: row.amount_before_vat,
    product: { agency: String(index) },
  })));
  const shares = new Map(productRanking(shareRows, 'agency').map((entry) => [entry.label, entry.share]));
  return leaders.map((customer, index) => {
    const years = yearlyAmounts(customer.rows);
    const firstYear = years[0]?.year ?? null;
    const lastYear = years.at(-1)?.year ?? null;
    const undated = customer.rows.filter((row) => billYear(row) === null);
    if (undated.length) years.push({ year: null, amount: amount(undated) });
    const topGroup = productRanking(classifiedRows(customer.rows, options), 'group')
      .find((entry) => entry.value !== null);
    return {
      label: customer.label,
      amount: customer.amount,
      share: shares.get(String(index)),
      bills: customer.rows.length,
      firstYear,
      lastYear,
      topGroup: topGroup?.label ?? null,
      years,
    };
  });
}

/** Count the current Buddhist year as the latest year in the inactivity window. */
export function lostCustomers(rows, { currentYear, inactiveYears = 2, minBills = 3, ...options }) {
  const dated = selectedRows(rows, options).filter((row) => {
    const year = billYear(row);
    return year !== null && year <= currentYear;
  });
  return customerGroups(dated)
    .filter((customer) => customer.key && customer.rows.length >= minBills)
    .map((customer) => {
      const activeYears = new Set(customer.rows.map(billYear));
      const lastYear = Math.max(...activeYears);
      return {
        label: customer.label,
        lastYear,
        yearsSilent: currentYear - lastYear,
        lifetimeAmount: customer.amount,
        bills: customer.rows.length,
        avgPerActiveYear: customer.amount === null ? null : customer.amount / activeYears.size,
        activeYears: activeYears.size,
      };
    })
    .filter((customer) => customer.activeYears >= 2 && customer.yearsSilent >= inactiveYears)
    .sort((a, b) => (b.lifetimeAmount ?? -Infinity) - (a.lifetimeAmount ?? -Infinity) || byLabel(a.label, b.label))
    .map(({ activeYears, ...customer }) => customer);
}

/** Average each month over the same observed years so the twelve averages share one denominator. */
export function seasonality(rows, { dimension, value, ...options } = {}) {
  const selected = selectedRows(rows, options);
  const hasFilter = dimension !== undefined && value !== undefined;
  const prepared = hasFilter ? classifiedRows(selected, options) : selected;
  const filterValue = dimensionKey(value, dimension);
  const matching = hasFilter ? prepared.filter((row) => {
    const label = dimensionValue(row, dimension);
    if (dimensionKey(label, dimension) === filterValue) return true;
    if (label) return false;
    return (dimension === 'agency' && value === missingAgency) ||
      (dimension === 'company' && value === missingCompany);
  }) : prepared;

  const dated = matching.filter((row) => {
    const month = Number(row.bill_month);
    return billYear(row) !== null && Number.isInteger(month) && month >= 1 && month <= 12;
  });
  const years = new Set(dated.map(billYear)).size;
  const total = amount(dated);
  const averageMonth = total === null ? null : total / years / 12;
  const byMonth = bucket(dated, (row) => Number(row.bill_month));
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const bills = byMonth.get(month) ?? [];
    const total = bills.length ? amount(bills) : 0;
    const avg = years && total !== null ? total / years : null;
    const ratio = avg !== null && averageMonth ? avg / averageMonth : null;
    return {
      month,
      total,
      avg,
      index: Number.isFinite(ratio) ? ratio : null,
      yearsWithData: new Set(bills.map(billYear)).size,
    };
  });
  return { months, total, confidence: years >= 3 && dated.length >= 24 ? 'ok' : 'low', skipped: matching.length - dated.length };
}

export function summaryFacts(rows, { currentYear, ...options } = {}) {
  const selected = selectedRows(rows, options).filter((row) => {
    const year = billYear(row);
    return year !== null && (currentYear == null || year <= currentYear);
  });
  const years = yearlyAmounts(selected);
  const year = years.at(-1)?.year ?? null;
  const latest = selected.filter((row) => billYear(row) === year);
  const comparison = year === null ? null : comparePeriods(selected, {
    a: [year - 1, year - 1],
    b: [year, year],
    dimension: 'group',
    ...options,
  });
  const topGroup = productRanking(classifiedRows(latest, options), 'group')
    .find((entry) => entry.value !== null);
  const topAgency = customerGroups(latest).filter((customer) => customer.key && customer.amount !== null)
    .sort(rankCustomers)[0];
  const record = years.filter((entry) => entry.amount !== null)
    .sort((a, b) => b.amount - a.amount || a.year - b.year)[0];
  const changes = comparison?.items ?? [];
  const largestGain = changes.find((entry) => entry.diff > 0);
  const largestLoss = changes.find((entry) => entry.diff < 0);
  const hasPriorAmounts = comparison !== null && comparison.a !== null &&
    years.some((entry) => entry.year === year - 1);
  const movement = (entry) => hasPriorAmounts && comparison.b !== null && entry ? { label: entry.label, diff: entry.diff, pct: entry.pct } : null;
  return {
    year,
    toDate: year !== null && year === currentYear,
    amount: years.at(-1)?.amount ?? null,
    priorYear: year === null ? null : year - 1,
    priorAmount: hasPriorAmounts ? comparison.a : null,
    pct: hasPriorAmounts ? comparison.pct : null,
    topGroup: topGroup ? { label: topGroup.label, amount: topGroup.value, share: topGroup.share } : null,
    topAgency: topAgency ? { label: topAgency.label, amount: topAgency.amount } : null,
    recordYear: record ?? null,
    largestGain: movement(largestGain),
    largestLoss: movement(largestLoss),
  };
}

export function summarySentences(facts) {
  const thaiNumber = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 });
  const money = (value) => thaiNumber.format(value) + ' บาท';
  const timeline = 'ปี ' + facts.year + (facts.toDate ? ' ถึงขณะนี้' : '');
  const sentences = [];

  if (facts.amount !== null) {
    const changeText = facts.pct === null ? '' : facts.pct === 0 ? ' เท่ากับปีก่อน' :
      ' ' + (facts.pct > 0 ? 'เพิ่มขึ้น ' : 'ลดลง ') + thaiNumber.format(Math.abs(facts.pct)) + '% จากปีก่อน';
    sentences.push(timeline + ' มียอดขายก่อน VAT ' + money(facts.amount) + changeText);
  }
  if (facts.topGroup) {
    const share = facts.topGroup.share === null ? '' : ' คิดเป็น ' + thaiNumber.format(facts.topGroup.share) + '% ของยอดขาย';
    sentences.push(timeline + ' กลุ่มสินค้าอันดับหนึ่งคือ ' + facts.topGroup.label + ' มียอด ' + money(facts.topGroup.amount) + share);
  }
  if (facts.topAgency) {
    sentences.push(timeline + ' หน่วยงานอันดับหนึ่งคือ ' + facts.topAgency.label + ' มียอด ' + money(facts.topAgency.amount));
  }
  if (facts.recordYear && facts.recordYear.year !== facts.year) {
    sentences.push('ยอดขายสูงสุดอยู่ที่ปี ' + facts.recordYear.year + ' รวม ' + money(facts.recordYear.amount));
  } else if (facts.largestGain || facts.largestLoss) {
    const movements = [];
    if (facts.largestGain) movements.push(facts.largestGain.label + ' เพิ่มขึ้นมากที่สุด ' + money(facts.largestGain.diff));
    if (facts.largestLoss) movements.push(facts.largestLoss.label + ' ลดลงมากที่สุด ' + money(Math.abs(facts.largestLoss.diff)));
    sentences.push(timeline + ' เทียบกับปีก่อน ' + movements.join(' และ '));
  }
  return sentences;
}

/** Each level uses the same bill selection and amounts as the parent level. */
export function drillPath(rows, { group, brand, ...options } = {}) {
  const prepared = classifiedRows(selectedRows(rows, options), options);
  const groupRows = group === undefined ? prepared : prepared.filter((row) => row.product.group === group);
  if (group !== undefined && brand !== undefined) {
    const brandRows = groupRows.filter((row) => fold(row.product.brand) === fold(brand));
    return {
      level: 'rows',
      total: amount(brandRows),
      items: brandRows.map((row) => ({ id: row.id, amount: amount([row]) })),
    };
  }
  const level = group === undefined ? 'group' : 'brand';
  return { level, total: amount(groupRows), items: productRanking(groupRows, level) };
}
