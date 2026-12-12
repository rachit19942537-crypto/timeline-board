// Figures for the five business tabs of วิเคราะห์และพยากรณ์.
// Pure: no DOM and no network. The pages pass rows they already loaded.
// Sales and work in hand are never added together. See DOUBLE_COUNT_RULE.
import { brandNorm, tidy, norm } from './bids-data.js';
import { forecast, monthlySeries } from './forecast.js';
import { fromDB, isActive, poolRows, releaseSchedule, parseThaiDate, fiscalYear as guaranteeFy } from './guarantee-rules.js';
import { STEPS, jobStatus, stepDate } from './import-tracking.js';
import { PROJECT_STAGES, projectStage, projectYear } from './project-stations.js';

export const DOUBLE_COUNT_RULE =
  'ยอดขายจากสัญญาใช้เฉพาะสถานะได้งานหรือส่งมอบแล้ว ไม่อ่านมูลค่าโครงการมาบวก งานในมือคืองานที่ยังไม่รับเงินและยังไม่ปิด ยอดวางบิลจริงเป็นยอดขายชุดเดียวกันจากอีกแหล่ง ห้ามนำยอดวางบิล ยอดสัญญา และงานในมือมาบวกกัน';
export const BILLED_YEAR_NOTE =
  'ปีในชีตคือปีปฏิทิน พ.ศ. ของวันที่วางบิล ไม่ใช่ปีงบประมาณ';
export const MIN_PAY_SAMPLES = 10;
export const TOP_DEPT = 8;
export const BILL_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const WIN_RATE_REASON =
  'บันทึกเฉพาะงานที่ได้ ไม่มีรายการที่ไม่ได้งาน จึงคำนวณอัตราได้งานจริงไม่ได้ ตัวเลขด้านล่างเป็นสมมติฐาน ไม่ใช่สถิติ';
export const WON_STATUS = ['ได้งาน', 'ส่งมอบแล้ว'];
export const MIN_STEP_SAMPLES = 10;
export const DEFAULT_MARGIN = 10;

// Chances are assumptions the reader can move. They are not a measured win rate.
export const SCENARIOS = {
  low: { key: 'low', label: 'ต่ำ', chance: { pipeline: 0.1, won: 0.7, delivered: 0.8 } },
  mid: { key: 'mid', label: 'กลาง', chance: { pipeline: 0.3, won: 0.85, delivered: 0.9 } },
  high: { key: 'high', label: 'สูง', chance: { pipeline: 0.5, won: 0.95, delivered: 1 } },
};
const BUCKET = {
  not_submitted: 'pipeline', to_submit: 'pipeline', awaiting_result: 'pipeline', pending: 'pipeline',
  awaiting_delivery: 'won', in_progress: 'won', delivered: 'delivered',
};

const baht = (cents) => cents / 100;
const round2 = (n) => Math.round(n * 100) / 100;
export function moneyCents(value) {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
export function yearOf(value) {
  return projectYear({ fiscal_year: value, fiscal_year_label: value });
}
export function beYear(year) {
  if (year == null || year === '') return null;
  const n = Number(year);
  if (!Number.isInteger(n)) return null;
  return n >= 2400 ? n : 2500 + n;
}
export const yearLabel = (year) => (year == null ? 'ไม่ระบุปีงบ' : `ปีงบ ${year}`);
const blank = (value, fallback) => tidy(value) || fallback;
const byTotal = (a, b) => b.total - a.total || b.count - a.count || String(a.label).localeCompare(String(b.label), 'th');
const sumCents = (rows, pick) => rows.reduce((s, row) => s + (pick(row) || 0), 0);

function groupBy(rows, keyOf, labelOf = (key) => key) {
  const map = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    const g = map.get(key) || { key, label: labelOf(key), cents: 0, count: 0 };
    g.cents += row.cents || 0;
    g.count += 1;
    map.set(key, g);
  }
  return [...map.values()].map((g) => ({ key: g.key, label: g.label, total: baht(g.cents), count: g.count })).sort(byTotal);
}

export function chanceFor(bucket, scenarioKey, stage, overrides = {}) {
  const preset = SCENARIOS[scenarioKey]?.chance[bucket];
  const picked = overrides[stage];
  const n = picked == null || picked === '' ? preset : Number(picked);
  if (!Number.isFinite(n)) return preset ?? 0;
  return Math.min(1, Math.max(0, n));
}

function stageOf(project) {
  const stage = projectStage(project);
  return { stage: stage.key, stageLabel: stage.label, bucket: BUCKET[stage.key] || null };
}

export function openWork(projects) {
  return (projects || []).filter((p) => !p?.deleted_at).map((p) => {
    const at = stageOf(p);
    const cents = moneyCents(p.contract_value);
    return {
      id: p.id, code: p.code || '', name: tidy(p.name), year: yearOf(p.fiscal_year ?? p.fiscal_year_label),
      ...at, cents, missing: cents == null, open: Boolean(at.bucket),
    };
  }).filter((p) => p.open);
}

export function scenarioTotals(rows, overrides = {}) {
  const out = {};
  for (const key of Object.keys(SCENARIOS)) {
    let cents = 0;
    const byStage = new Map();
    for (const row of rows) {
      const chance = chanceFor(row.bucket, key, row.stage, overrides);
      const part = Math.round((row.cents || 0) * chance);
      cents += part;
      const g = byStage.get(row.stage) || { stage: row.stage, label: row.stageLabel, cents: 0, count: 0, chance };
      g.cents += part;
      g.count += 1;
      g.chance = chance;
      byStage.set(row.stage, g);
    }
    const order = new Map(PROJECT_STAGES.map((s, i) => [s.key, i]));
    out[key] = {
      key, label: SCENARIOS[key].label, total: baht(cents),
      byStage: [...byStage.values()].sort((a, b) => order.get(a.stage) - order.get(b.stage))
        .map((g) => ({ ...g, total: baht(g.cents) })),
    };
  }
  return out;
}

function contractBrand(row) {
  return brandNorm(tidy(row.brand) || row.product);
}

function wonRows(contracts) {
  const won = [], missingSale = [], quotes = [];
  for (const row of contracts || []) {
    if (row?.deleted_at) continue;
    const status = tidy(row.status);
    if (!WON_STATUS.includes(status)) {
      if (status === 'เสนอราคา' || status === 'แผนราคา') quotes.push(row);
      continue;
    }
    const cents = moneyCents(row.sale_total);
    const item = {
      id: row.id, status, year: yearOf(row.fiscal_year), cents,
      agency: blank(row.agency, 'ไม่ระบุหน่วยงาน'),
      brand: contractBrand(row),
      product: blank(row.product, 'ไม่ระบุสินค้า'),
      keys: [row.id, row.contract_no, row.contract_ref].map(norm).filter(Boolean),
      date: parseThaiDate(row.contract_date),
    };
    if (cents == null) missingSale.push(item);
    else won.push(item);
  }
  return { won, missingSale, quotes };
}

function overlapOf(won, projects) {
  const byKey = new Map();
  for (const row of won) for (const key of row.keys) {
    const list = byKey.get(key) || [];
    list.push(row);
    byKey.set(key, list);
  }
  const pairs = [], ambiguous = [], usedC = new Set(), usedP = new Set();
  for (const project of (projects || []).filter((p) => !p?.deleted_at)) {
    const keys = [project.job_no, project.code].map(norm).filter(Boolean);
    const hits = [...new Set(keys.flatMap((key) => byKey.get(key) || []))];
    if (!hits.length) continue;
    if (hits.length === 1 && !usedC.has(hits[0].id)) {
      pairs.push({ contractId: hits[0].id, projectId: project.id, how: 'key' });
      usedC.add(hits[0].id);
      usedP.add(project.id);
    } else ambiguous.push({ projectId: project.id, contractIds: hits.map((h) => h.id) });
  }
  const sign = (year, cents, brand, who) => [year ?? '', cents ?? '', brand, who].join('|');
  const leftC = won.filter((c) => !usedC.has(c.id));
  const leftP = (projects || []).filter((p) => !p?.deleted_at && !usedP.has(p.id));
  const bucket = new Map();
  for (const c of leftC) {
    const key = sign(c.year, c.cents, c.brand, norm(c.agency));
    const list = bucket.get(key) || { contracts: [], projects: [] };
    list.contracts.push(c);
    bucket.set(key, list);
  }
  for (const p of leftP) {
    const cents = moneyCents(p.contract_value);
    const brand = brandNorm(p.product);
    const who = [p.dept_code, p.dept_name].map(norm).filter(Boolean);
    for (const name of who) {
      const key = sign(yearOf(p.fiscal_year ?? p.fiscal_year_label), cents, brand, name);
      if (!bucket.has(key)) continue;
      bucket.get(key).projects.push(p);
    }
  }
  for (const group of bucket.values()) {
    const projectsHit = [...new Map(group.projects.map((p) => [p.id, p])).values()];
    if (group.contracts.length === 1 && projectsHit.length === 1) {
      pairs.push({ contractId: group.contracts[0].id, projectId: projectsHit[0].id, how: 'same-amount' });
    } else if (group.contracts.length && projectsHit.length) {
      ambiguous.push({ projectId: projectsHit.map((p) => p.id).join(','), contractIds: group.contracts.map((c) => c.id) });
    }
  }
  return { pairs, ambiguous };
}

function monthKey(date) {
  if (!date) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function salesPack(contracts, projects, { asOf, overrides = {} } = {}) {
  const { won, missingSale, quotes } = wonRows(contracts);
  const open = openWork(projects);
  const years = [...won].sort((a, b) => (a.year ?? 999) - (b.year ?? 999));
  const knownYears = years.map((r) => r.year).filter((y) => y != null);
  const latest = knownYears.length ? Math.max(...knownYears) : null;
  const stoppedMap = new Map();
  for (const row of won) {
    if (row.year == null) continue;
    const g = stoppedMap.get(row.agency) || { agency: row.agency, lastYear: row.year, cents: 0, count: 0 };
    if (row.year > g.lastYear) g.lastYear = row.year;
    if (row.year === g.lastYear) { g.cents += row.cents; g.count += 1; }
    else if (row.year === (stoppedMap.get(row.agency)?.lastYear)) { /* keep */ }
    stoppedMap.set(row.agency, g);
  }
  // Recount the last year exactly, instead of the running mix above.
  for (const g of stoppedMap.values()) { g.cents = 0; g.count = 0; }
  for (const row of won) {
    const g = stoppedMap.get(row.agency);
    if (!g || row.year !== g.lastYear) continue;
    g.cents += row.cents;
    g.count += 1;
  }
  const series = monthlySeries(won.filter((r) => monthKey(r.date)).map((r) => ({ month: monthKey(r.date), value: baht(r.cents) })));
  const outlook = forecast(series, asOf);
  const order = new Map(PROJECT_STAGES.map((s, i) => [s.key, i]));
  return {
    rule: DOUBLE_COUNT_RULE,
    winRate: null,
    winRateReason: WIN_RATE_REASON,
    wonCount: won.length,
    missingSale: missingSale.length,
    quoteCount: quotes.length,
    wonTotal: baht(sumCents(won, (r) => r.cents)),
    from: beYear(knownYears.length ? Math.min(...knownYears) : null),
    to: beYear(latest),
    wonByYear: groupBy(won, (r) => r.year ?? 'none', (key) => yearLabel(key === 'none' ? null : key))
      .sort((a, b) => (a.key === 'none') - (b.key === 'none') || a.key - b.key),
    byBrand: groupBy(won, (r) => r.brand),
    byAgency: groupBy(won, (r) => r.agency),
    byProduct: groupBy(won, (r) => r.product),
    stopped: [...stoppedMap.values()].filter((g) => latest != null && g.lastYear < latest)
      .map((g) => ({ agency: g.agency, lastYear: g.lastYear, be: beYear(g.lastYear), total: baht(g.cents), count: g.count }))
      .sort((a, b) => b.total - a.total || String(a.agency).localeCompare(b.agency, 'th')),
    inHandCount: open.length,
    inHandTotal: baht(sumCents(open, (r) => r.cents)),
    inHandMissing: open.filter((r) => r.missing).length,
    inHandByYear: groupBy(open.map((r) => ({ ...r, cents: r.cents || 0 })), (r) => r.year ?? 'none', (key) => yearLabel(key === 'none' ? null : key))
      .sort((a, b) => (a.key === 'none') - (b.key === 'none') || a.key - b.key),
    inHandByStage: groupBy(open.map((r) => ({ ...r, cents: r.cents || 0 })), (r) => r.stage, (key) => open.find((r) => r.stage === key)?.stageLabel || key)
      .sort((a, b) => order.get(a.key) - order.get(b.key)),
    scenarios: scenarioTotals(open, overrides),
    open,
    overlap: overlapOf(won, projects),
    forecast: {
      confidence: outlook.confidence,
      series,
      months: outlook.months,
      yearly: outlook.yearly,
      outliers: outlook.outliers,
      dated: series.length,
      undated: won.filter((r) => !monthKey(r.date)).length,
    },
  };
}

function calendarYearBe(today, asOf) {
  const src = String(today || (asOf ? asOf + '-01' : ''));
  const year = Number(src.slice(0, 4));
  return Number.isInteger(year) && year >= 1900 ? year + 543 : null;
}
function billYearBe(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 2400 && n <= 2700 ? n : null;
}
function billMonthNo(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
}
function ownSale(row) {
  const v = row?.intercompany;
  return v === true || v === 1 || v === 'true' || v === 't' || v === 'T';
}
function dayCount(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function payMedian(values) {
  if (!values.length) return null;
  const xs = [...values].sort((a, b) => a - b);
  const mid = Math.floor(xs.length / 2);
  const raw = xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
  return Math.round(raw * 10) / 10;
}
function foldGroups(groups, limit) {
  const ranked = [...groups].sort((a, b) => Math.abs(b.total) - Math.abs(a.total) || b.count - a.count || String(a.label).localeCompare(String(b.label), 'th'));
  if (ranked.length <= limit) return ranked;
  const tail = ranked.slice(limit);
  return [...ranked.slice(0, limit), {
    key: 'other', label: 'อื่น ๆ',
    total: baht(tail.reduce((s, g) => s + Math.round(g.total * 100), 0)),
    count: tail.reduce((s, g) => s + g.count, 0),
  }];
}

// Bill year is the calendar Buddhist year on the sheet, not the fiscal year.
export function billedSalesPack(rows, { asOf, today, year = null } = {}) {
  const now = calendarYearBe(today, asOf);
  let intercompany = 0;
  const kept = [];
  for (const row of rows || []) {
    if (row?.deleted_at) continue;
    if (ownSale(row)) { intercompany += 1; continue; }
    const cents = moneyCents(row.amount_before_vat);
    kept.push({
      year: billYearBe(row.bill_year_be),
      month: billMonthNo(row.bill_month),
      cents,
      company: tidy(row.company_code) || 'ไม่ระบุบริษัท',
      dept: tidy(row.dept) || 'ไม่ระบุหน่วยงาน',
      brand: brandNorm(row.brand),
      method: tidy(row.purchase_method) || 'ไม่ระบุวิธีซื้อ',
      kind: tidy(row.purchase_kind) || 'ไม่ระบุประเภท',
      days: dayCount(row.days_to_pay),
    });
  }
  const withYear = kept.filter((r) => r.year != null);
  const dated = withYear.filter((r) => r.month != null && r.cents != null);
  const focusYear = year == null || year === '' ? null : Number(year);
  const focus = focusYear == null ? withYear : withYear.filter((r) => r.year === focusYear);
  const moneyRows = (list) => list.map((r) => ({ ...r, cents: r.cents || 0 }));
  const yearTotal = (be) => baht(sumCents(withYear.filter((r) => r.year === be), (r) => r.cents));
  const yearBills = (be) => withYear.filter((r) => r.year === be).length;
  const known = withYear.map((r) => r.year);
  const latest = known.length ? Math.max(...known) : null;
  const series = monthlySeries(dated.map((r) => ({
    month: `${r.year - 543}-${String(r.month).padStart(2, '0')}`,
    value: baht(r.cents),
  })));
  const outlook = forecast(series, asOf);
  const payMap = new Map();
  for (const row of (focusYear == null ? withYear : focus)) {
    if (row.days == null) continue;
    const g = payMap.get(row.year) || { year: row.year, days: [] };
    g.days.push(row.days);
    payMap.set(row.year, g);
  }
  const pay = [...payMap.values()].sort((a, b) => a.year - b.year).map((g) => ({
    year: g.year, count: g.days.length, enough: g.days.length >= MIN_PAY_SAMPLES,
    median: g.days.length >= MIN_PAY_SAMPLES ? payMedian(g.days) : null,
  }));
  const payAll = new Map();
  for (const row of withYear) {
    if (row.days == null) continue;
    const g = payAll.get(row.year) || [];
    g.push(row.days);
    payAll.set(row.year, g);
  }
  const payTrend = [...payAll.entries()].sort((a, b) => a[0] - b[0]).map(([year, days]) => ({
    year, count: days.length, enough: days.length >= MIN_PAY_SAMPLES,
    median: days.length >= MIN_PAY_SAMPLES ? payMedian(days) : null,
  }));
  const cell = new Map();
  for (const row of dated) {
    const key = row.year + '-' + row.month;
    const g = cell.get(key) || { year: row.year, month: row.month, cents: 0 };
    g.cents += row.cents;
    cell.set(key, g);
  }
  const at = (y, m) => (cell.has(y + '-' + m) ? baht(cell.get(y + '-' + m).cents) : null);
  const yearList = [...new Set(known)].sort((a, b) => a - b);
  const compareYear = focusYear ?? (yearList.includes(now) ? now : (yearList.length ? yearList.at(-1) : null));
  const walk = (year) => {
    let sum = 0;
    let seen = false;
    return BILL_MONTHS.map((label, i) => {
      const value = year == null ? null : at(year, i + 1);
      if (value != null) { sum += value; seen = true; }
      return { month: i + 1, label, value, ytd: seen ? round2(sum) : null };
    });
  };
  const currentWalk = walk(compareYear);
  const previousWalk = walk(compareYear == null ? null : compareYear - 1);
  const yoy = currentWalk.map((row, i) => ({
    month: row.month, label: row.label, current: row.value, previous: previousWalk[i].value,
  }));
  const cumulative = currentWalk.map((row, i) => ({
    month: row.month, label: row.label, current: row.ytd, previous: previousWalk[i].ytd,
  }));
  const means = BILL_MONTHS.map((label, i) => {
    const values = yearList.map((y) => at(y, i + 1)).filter((v) => v != null);
    return { month: i + 1, label, years: values.length, mean: values.length ? values.reduce((s, v) => s + v, 0) / values.length : null };
  });
  const presentMeans = means.filter((row) => row.mean != null);
  const overall = presentMeans.length ? presentMeans.reduce((s, row) => s + row.mean, 0) / presentMeans.length : null;
  const season = means.map((row) => ({
    month: row.month, label: row.label, years: row.years,
    index: row.mean == null || !overall ? null : round2((row.mean / overall) * 100),
  }));
  const heat = yearList.flatMap((y) => BILL_MONTHS.map((_, i) => ({ year: y, month: i + 1, value: at(y, i + 1) })));
  const bestCell = [...cell.values()].sort((a, b) => b.cents - a.cents || b.year - a.year || a.month - b.month)[0] || null;
  const pricedThis = now == null ? [] : withYear.filter((r) => r.year === now && r.cents != null);
  let bestYear = null;
  for (const y of yearList) {
    const total = yearTotal(y);
    if (!bestYear || total > bestYear.total || (total === bestYear.total && y > bestYear.year)) bestYear = { year: y, total };
  }
  const next12 = outlook.confidence === 'none' || !outlook.months.length ? null : {
    low: round2(outlook.months.reduce((s, m) => s + m.low, 0)),
    mid: round2(outlook.months.reduce((s, m) => s + m.mid, 0)),
    high: round2(outlook.months.reduce((s, m) => s + m.high, 0)),
  };
  const thisTotal = now == null ? 0 : yearTotal(now);
  const lastTotal = now == null ? 0 : yearTotal(now - 1);
  return {
    rule: DOUBLE_COUNT_RULE,
    yearNote: BILLED_YEAR_NOTE,
    yearKind: 'calendar',
    empty: kept.length === 0,
    intercompany,
    missingYear: kept.filter((r) => r.year == null).length,
    missingMonth: withYear.filter((r) => r.month == null).length,
    missingAmount: kept.filter((r) => r.cents == null).length,
    leftOut: kept.filter((r) => r.year == null || r.month == null).length,
    usedRows: dated.length,
    thisYear: now,
    lastYear: now == null ? null : now - 1,
    thisTotal,
    lastTotal,
    thisBills: now == null ? 0 : yearBills(now),
    lastBills: now == null ? 0 : yearBills(now - 1),
    changePct: now == null || yearTotal(now - 1) === 0 ? null : round2((thisTotal - lastTotal) / Math.abs(lastTotal) * 100),
    latest,
    from: known.length ? Math.min(...known) : null,
    to: latest,
    byYear: groupBy(moneyRows(withYear), (r) => r.year, (key) => String(key)).sort((a, b) => a.key - b.key),
    byCompany: groupBy(moneyRows(focus), (r) => r.company),
    byDept: foldGroups(groupBy(moneyRows(focus), (r) => r.dept), TOP_DEPT),
    byBrand: groupBy(moneyRows(focus), (r) => r.brand),
    byMethod: groupBy(moneyRows(focus), (r) => r.method),
    byKind: groupBy(moneyRows(focus), (r) => r.kind),
    years: yearList,
    pay,
    payTrend,
    story: {
      avgBill: pricedThis.length ? round2(baht(sumCents(pricedThis, (r) => r.cents)) / pricedThis.length) : null,
      avgBills: pricedThis.length,
      bestYear,
      bestMonth: bestCell ? { year: bestCell.year, month: bestCell.month, label: BILL_MONTHS[bestCell.month - 1], total: baht(bestCell.cents) } : null,
      compareYear,
      comparePrev: compareYear == null ? null : compareYear - 1,
      yoy,
      cumulative,
      season,
      heat,
      next12,
      paySpark: payTrend.filter((row) => row.enough).map((row) => row.median),
    },
    forecast: {
      confidence: outlook.confidence,
      series,
      months: outlook.months,
      yearly: outlook.yearly,
      outliers: outlook.outliers,
    },
  };
}

export function marginPct(sales, net) {
  const s = moneyCents(sales), n = moneyCents(net);
  if (s == null || n == null || s <= 0) return null;
  return Math.round((n / s) * 10000) / 100;
}

function reportRow(row) {
  return {
    id: row.id, name: blank(row.job_name, 'ไม่ระบุชื่องาน'), customer: blank(row.customer, 'ไม่ระบุลูกค้า'),
    product: brandNorm(row.product), year: yearOf(row.fiscal_year),
    sales: moneyCents(row.sales), cost: moneyCents(row.total_cost), net: moneyCents(row.net),
  };
}

export function profitPack(reports, projects, { line = DEFAULT_MARGIN, overrides = {} } = {}) {
  const rows = (reports || []).map(reportRow).filter((r) => r.net != null);
  const openBy = new Map();
  for (const project of (projects || []).filter((p) => !p?.deleted_at)) {
    const at = stageOf(project);
    const fact = { id: project.id, year: yearOf(project.fiscal_year ?? project.fiscal_year_label), ...at };
    for (const key of [norm(project.job_no), norm(project.name)].filter(Boolean)) {
      const list = openBy.get(key) || [];
      list.push(fact);
      openBy.set(key, list);
    }
  }
  const matched = [];
  const unmatched = [];
  for (const row of rows) {
    const hits = openBy.get(norm(row.name)) || [];
    const sameYear = hits.filter((h) => h.year === row.year);
    const one = sameYear.length === 1 ? sameYear[0] : null;
    if (!one || !one.bucket) unmatched.push(row);
    else matched.push({ ...row, stage: one.stage, bucket: one.bucket, projectId: one.id });
  }
  const marginRows = rows.filter((r) => r.sales != null && r.sales > 0);
  const below = marginRows.filter((r) => marginPct(baht(r.sales), baht(r.net)) < line)
    .map((r) => ({ ...r, margin: marginPct(baht(r.sales), baht(r.net)), total: baht(r.net), salesBaht: baht(r.sales) }))
    .sort((a, b) => a.margin - b.margin);
  const withMargin = (list, keyOf, labelOf) => {
    const usable = list.filter((r) => r.sales > 0);
    return groupBy(usable.map((r) => ({ ...r, cents: r.net })), keyOf, labelOf).map((g) => {
      const sales = sumCents(usable.filter((r) => keyOf(r) === g.key), (r) => r.sales);
      return { ...g, margin: sales > 0 ? Math.round((g.total * 100 / baht(sales)) * 100) / 100 : null };
    });
  };
  const years = rows.map((r) => r.year).filter((y) => y != null);
  return {
    labelNote: 'กำไรตามใบคิดราคาที่บันทึกไว้ ไม่ใช่กำไรจากใบแจ้งหนี้',
    line,
    count: rows.length,
    planned: baht(sumCents(rows, (r) => r.net)),
    from: beYear(years.length ? Math.min(...years) : null),
    to: beYear(years.length ? Math.max(...years) : null),
    years: new Set(years).size,
    byProduct: withMargin(rows, (r) => r.product),
    byCustomer: withMargin(rows, (r) => r.customer),
    byYear: withMargin(rows, (r) => r.year ?? 'none', (key) => yearLabel(key === 'none' ? null : key))
      .sort((a, b) => (a.key === 'none') - (b.key === 'none') || a.key - b.key),
    below,
    matched: matched.length,
    unmatchedNet: baht(sumCents(unmatched, (r) => r.net)),
    scenarios: scenarioTotals(matched.map((r) => ({ ...r, cents: r.net, stageLabel: PROJECT_STAGES.find((s) => s.key === r.stage)?.label || r.stage })), overrides),
  };
}

export function receivablePack(jobs, payments, companies = []) {
  const names = new Map((companies || []).map((c) => [String(c.id), c.code || String(c.id)]));
  const live = (jobs || []).filter((r) => !r?.deleted_at);
  const rows = live.map((r) => {
    const total = moneyCents(r.total), received = moneyCents(r.received) || 0;
    const open = tidy(r.status) !== 'ครบแล้ว';
    const outstanding = total == null ? null : Math.max(0, total - received);
    return {
      id: r.id, name: blank(r.item || r.job_no, 'ไม่ระบุรายการ'), year: yearOf(r.fiscal_year ?? r.fiscal_label),
      agency: blank(r.agency, 'ไม่ระบุหน่วยงาน'), company: names.get(String(r.company_id)) || 'ไม่ระบุบริษัท',
      total, received, outstanding, open, status: tidy(r.status),
    };
  });
  const known = rows.filter((r) => r.total != null);
  const openRows = rows.filter((r) => r.open && r.outstanding != null);
  const dated = (payments || []).filter((p) => !p?.deleted_at && String(p.received_on || '').slice(0, 10).length === 10);
  const years = known.map((r) => r.year).filter((y) => y != null);
  const received = sumCents(known, (r) => r.received);
  const total = sumCents(known, (r) => r.total);
  return {
    count: live.length,
    datedPayments: dated.length,
    timing: null,
    timingReason: `ข้อมูลยังไม่พอ จะไม่เดาว่าจะได้เงินในกี่วัน เพราะวันที่รับเงินมีบันทึก ${dated.length} รายการ`,
    outstanding: baht(sumCents(openRows, (r) => r.outstanding)),
    openCount: openRows.length,
    unknownTotal: rows.filter((r) => r.total == null).length,
    collected: total > 0 ? Math.round((received / total) * 10000) / 100 : null,
    from: beYear(years.length ? Math.min(...years) : null),
    to: beYear(years.length ? Math.max(...years) : null),
    byYear: groupBy(openRows.map((r) => ({ ...r, cents: r.outstanding })), (r) => r.year ?? 'none', (key) => yearLabel(key === 'none' ? null : key))
      .sort((a, b) => (a.key === 'none') - (b.key === 'none') || a.key - b.key),
    byAgency: groupBy(openRows.map((r) => ({ ...r, cents: r.outstanding })), (r) => r.agency),
    byCompany: groupBy(openRows.map((r) => ({ ...r, cents: r.outstanding })), (r) => r.company),
    biggest: [...openRows].sort((a, b) => b.outstanding - a.outstanding).slice(0, 8)
      .map((r) => ({ ...r, total: baht(r.outstanding), amount: baht(r.total), received: baht(r.received) })),
  };
}

function poolYear(today) {
  const short = Number(guaranteeFy(today));
  return 2500 + short;
}

export function guaranteePack(rows, limits, today) {
  const day = today instanceof Date ? new Date(today.getTime()) : parseThaiDate(today);
  const recs = (rows || []).filter((r) => !r?.deleted_at).map((r) => fromDB(r, day));
  const open = recs.filter(isActive);
  const overdue = recs.filter((r) => r.st === 'late' || r.st === 'old');
  const noEnd = recs.filter((r) => r.st === 'na');
  const schedule = releaseSchedule(recs, 24, day).map((m) => ({
    label: m.label, count: m.n, total: round2(m.amt), month: `${m.d.getFullYear()}-${String(m.d.getMonth() + 1).padStart(2, '0')}`,
  }));
  const year = poolYear(day);
  const chosen = (limits || []).some((r) => !r.deleted_at && !r.collateral && Number(r.fiscal_year) === year)
    ? year
    : Math.max(0, ...(limits || []).filter((r) => !r.deleted_at && !r.collateral).map((r) => Number(r.fiscal_year) || 0));
  const pools = poolRows((limits || []).filter((r) => !r.deleted_at), chosen).map((p) => {
    const tied = open.filter((r) => p.codes.includes(r.shared));
    const freeing = releaseSchedule(tied, 24, day).reduce((s, m) => s + m.amt, 0);
    return {
      id: p.id, bank: p.bank, branch: p.branch || '', name: p.bank + (p.branch ? ` ${p.branch}` : ''),
      limit: round2(p.total), used: round2(p.used), left: round2(p.left),
      openAmount: round2(tied.reduce((s, r) => s + (r.amtLg || 0), 0)),
      freeing: round2(freeing),
      usedAfter: round2(Math.max(0, p.used - freeing)),
    };
  });
  const list = (items) => items.map((r) => ({
    id: r.id, subject: r.subj, bank: r.bank, amount: r.amtLg, end: r.dEnd ? monthKey(r.dEnd) + '-' + String(r.dEnd.getDate()).padStart(2, '0') : '',
  }));
  return {
    openCount: open.length,
    openAmount: round2(open.reduce((s, r) => s + (r.amtLg || 0), 0)),
    datedOpen: open.filter((r) => r.dEnd).length,
    overdue: list(overdue),
    overdueAmount: round2(overdue.reduce((s, r) => s + (r.amtLg || 0), 0)),
    noEnd: list(noEnd),
    schedule,
    pools,
    limitYear: chosen || null,
  };
}

function dayText(value) {
  const s = String(value ?? '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s.slice(0, 10)) && s.length === 10) return s;
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return '';
  return new Date(t + 7 * 3600 * 1000).toISOString().slice(0, 10);
}
function daysBetween(from, to) {
  if (!from || !to) return null;
  const a = Date.parse(from + 'T00:00:00Z'), b = Date.parse(to + 'T00:00:00Z');
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86400000) : null;
}
function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

export function importPack(jobs, today) {
  const day = String(today || '').slice(0, 10);
  const live = (jobs || []).filter((r) => !r?.deleted_at);
  const perStep = STEPS.map((s) => ({ step: s.no, label: `${s.no} ${s.name}`, count: 0 }));
  let unconfirmed = 0, cancelled = 0;
  for (const row of live) {
    const status = jobStatus(row);
    if (status.kind === 'cancelled') cancelled += 1;
    else if (status.kind === 'unconfirmed') unconfirmed += 1;
    else {
      const slot = perStep.find((s) => s.step === status.step);
      if (slot) slot.count += 1;
    }
  }
  const lead = [];
  for (let step = 2; step <= STEPS.length; step++) {
    const samples = [];
    for (const row of live) {
      const days = daysBetween(stepDate(row, step - 1), stepDate(row, step));
      if (days != null && days >= 0) samples.push(days);
    }
    lead.push({
      step, label: `${step} ${STEPS[step - 1].name}`, samples: samples.length,
      median: median(samples), enough: samples.length >= MIN_STEP_SAMPLES,
    });
  }
  const stuck = live.map((row) => ({ row, status: jobStatus(row) }))
    .filter((x) => x.status.kind === 'step' && !x.status.done)
    .map((x) => ({ id: x.row.id, product: x.row.product, step: x.status.step, label: x.status.label, since: dayText(x.row.step_changed_at) }))
    .map((x) => ({ ...x, days: daysBetween(x.since, day) }))
    .sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
  const upcoming = live.map((row) => ({ row, status: jobStatus(row), due: stepDate({ step1_date: row.contract_due }, 1) || String(row.contract_due || '').slice(0, 10) }))
    .filter((x) => !x.status.closed && /^\d{4}-\d{2}-\d{2}$/.test(x.due))
    .map((x) => ({ id: x.row.id, product: x.row.product, due: x.due, days: daysBetween(day, x.due), step: x.status.label }))
    .sort((a, b) => a.due.localeCompare(b.due));
  const arrivalFor = (row) => {
    const status = jobStatus(row);
    if (status.kind !== 'step' || status.done) return null;
    const rest = lead.filter((s) => s.step > status.step);
    if (!rest.length || rest.some((s) => !s.enough)) return null;
    const extra = rest.reduce((s, item) => s + item.median, 0);
    const start = stepDate(row, status.step) || day;
    return { days: extra, date: new Date(Date.parse(start + 'T00:00:00Z') + extra * 86400000).toISOString().slice(0, 10) };
  };
  return {
    count: live.length,
    perStep,
    unconfirmed,
    cancelled,
    lead,
    minSamples: MIN_STEP_SAMPLES,
    leadReady: lead.every((s) => s.enough),
    stuck: stuck.slice(0, 8),
    dueSoon: upcoming.filter((r) => r.days != null && r.days >= 0).slice(0, 8),
    dueLate: upcoming.filter((r) => r.days != null && r.days < 0),
    arrivalFor,
  };
}

export function shareTop(groups, limit = 5) {
  const rows = groups.filter((g) => g.total > 0);
  if (rows.length <= 6) return rows;
  const head = rows.slice(0, limit);
  const tail = rows.slice(limit);
  const total = tail.reduce((s, g) => s + g.total, 0);
  const count = tail.reduce((s, g) => s + g.count, 0);
  if (count) head.push({ key: 'other', label: 'อื่น ๆ', total: round2(total), count });
  return head;
}

export async function readPages(build, signal) {
  const rows = [];
  for (let from = 0; from < 20000; from += 1000) {
    if (signal?.aborted) return rows;
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}
