import { h, fmt } from '../core.js';
import { tabs } from '../insights-tabs.js';
import { section, kpi, empty, method } from '../insights-kit.js';
import { costGrowth, costOutlook } from '../insights-data.js';
import { money, outlook } from './insights-common.js';
import { readCostEntries, readCostCategories } from './company-costs.js';
export const meta = tabs.find((t) => t.key === 'costs');
function groups(entries, categories, today) {
  const names = new Map(categories.map((c) => [c.code, c.name])),
    result = new Map();
  for (const row of entries) {
    if (
      !names.has(row.category_code) ||
      Number(row.year_be) * 100 + Number(row.month) >
        (Number(today.slice(0, 4)) + 543) * 100 + Number(today.slice(5, 7))
    )
      continue;
    const key = JSON.stringify([row.company_code, row.category_code]);
    if (!result.has(key))
      result.set(key, {
        company: row.company_code,
        category: row.category_code,
        name: names.get(row.category_code),
        rows: [],
      });
    result.get(key).rows.push(row);
  }
  return [...result.values()].sort(
    (a, b) => a.name.localeCompare(b.name, 'th') || String(a.company).localeCompare(String(b.company)),
  );
}
async function read(ctx) {
  const [entries, cats] = await Promise.all([readCostEntries(), readCostCategories()]);
  return groups(entries, cats, ctx.today);
}
export async function summary(ctx) {
  const data = await read(ctx);
  const results = data.map((group) => costOutlook(group.rows, ctx.today));
  const year = ctx.today.slice(0, 4);
  const current = results.flatMap((r) => r.series.filter((m) => m.month.startsWith(year)));
  const n = current.reduce((s, r) => s + r.count, 0),
    be = Number(year) + 543;
  const levels = results.map((r) => r.model.confidence);
  const confidence = !levels.length || levels.includes('none') ? 'none' : levels.includes('low') ? 'low' : 'good';
  return {
    label: 'ค่าใช้จ่ายปี ' + be + ' ถึงเดือนนี้',
    value: n ? money(current.reduce((s, r) => s + r.value, 0)) : 'ยังไม่มีข้อมูล',
    count: n,
    from: n ? be : null,
    to: n ? be : null,
    confidence,
  };
}
export async function mount(host, ctx) {
  const data = await read(ctx);
  if (ctx.signal.aborted) return;
  if (!data.length) {
    host.replaceChildren(empty('ยังไม่มีค่าใช้จ่ายในหมวดที่บัญชีนี้เปิดดูได้'));
    return { stop() {} };
  }
  const company = h('select', { class: 'input', 'aria-label': 'บริษัท' }),
    category = h('select', { class: 'input', 'aria-label': 'หมวดค่าใช้จ่าย' });
  const body = h('div', { class: 'ins-body' });
  const companies = [...new Set(data.map((g) => g.company))];
  company.append(...companies.map((c) => h('option', { value: c }, c || 'ไม่ระบุ')));
  function draw() {
    const group = data.find((g) => g.company === company.value && g.category === category.value);
    if (!group) return;
    const { series, model, actual, runRate, full } = costOutlook(group.rows, ctx.today);
    const fast = data
      .filter((g) => g.company === company.value)
      .map((g) => ({ ...g, growth: costGrowth(g.rows, ctx.today) }))
      .filter((g) => g.growth?.pct >= 25)
      .sort((a, b) => b.growth.pct - a.growth.pct);
    body.replaceChildren(
      section(
        group.name + ' · ' + group.company,
        h(
          'div',
          { class: 'viz-kpi-grid' },
          kpi(
            'ยอดจริงปีนี้ถึงเดือนนี้',
            series.some((r) => r.month.startsWith(ctx.today.slice(0, 4))) ? money(actual) : 'ยังไม่มีข้อมูลปีนี้',
          ),
          kpi('ค่าเฉลี่ยต่อเดือนที่มีข้อมูลในปีนี้', runRate == null ? 'ยังไม่มีเดือนที่ปิดแล้ว' : money(runRate)),
          kpi('ประมาณการสิ้นปีนี้', full === null ? 'ข้อมูลยังไม่พอ' : fmt.num(Math.round(full)) + ' บาท'),
        ),
        method(
          'แยกตามบริษัทและหมวดเสมอ แต่ละปีอาจบันทึกคนละชุดหมวด จึงไม่เปรียบเทียบยอดรวมข้ามปี ประมาณการสิ้นปีรวมยอดจริงกับส่วนที่คาดว่ายังเหลือในเดือนนี้และเดือนถัดไป ต้องมีข้อมูลครบทุกเดือนที่ปิดแล้วของปีนี้',
        ),
      ),
      section('แนวโน้มรายเดือน', ctx.kit.forecastChart(series, [])),
      outlook(series, model),
      section(
        'หมวดที่โตตั้งแต่ 25% ในบริษัทนี้',
        h('p', null, 'เทียบเฉพาะเดือนเดียวกันกับปีก่อนที่มีข้อมูลทั้งสองปีอย่างน้อย 3 เดือน ไม่นับเดือนปัจจุบัน'),
        fast.length
          ? fast.map((g) =>
              h(
                'p',
                null,
                g.name + ' · +' + fmt.num(g.growth.pct, 1) + '% จาก ' + g.growth.months + ' เดือนที่เทียบได้',
              ),
            )
          : empty('ยังไม่พบหมวดที่เข้าเกณฑ์จากเดือนที่เทียบได้'),
      ),
    );
  }
  function pickCompany() {
    category.replaceChildren(
      ...data.filter((g) => g.company === company.value).map((g) => h('option', { value: g.category }, g.name)),
    );
    draw();
  }
  company.onchange = pickCompany;
  category.onchange = draw;
  host.replaceChildren(
    section(
      'ค่าใช้จ่ายแยกตามบริษัทและหมวด',
      h('div', { class: 'ins-filters' }, h('label', {}, 'บริษัท ', company), h('label', {}, 'หมวด ', category)),
    ),
    body,
  );
  pickCompany();
  return { stop() {} };
}
