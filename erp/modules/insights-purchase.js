import { h, fmt } from '../core.js';
import { ringChart } from '../charts.js';
import { tabs } from '../insights-tabs.js';
import { section, kpi, heroKpi, comboChart, empty, method } from '../insights-kit.js';
import { forecast } from '../forecast.js';
import { purchaseData, grouped, itemPrices } from '../insights-data.js';
import { money, columns, evidence, outlook } from './insights-common.js';
import { matchingHeaders } from './purchase-history.js';
export const meta = tabs.find((t) => t.key === 'purchase');
async function read(ctx, lines = false) {
  const kinds = [
    ['domestic', 'quotation-purchase/history'],
    ['import', 'quotation-purchase/import-history'],
  ].filter(([, right]) => ctx.allowed(right));
  const rows = (
    await Promise.all(kinds.map(([kind]) => matchingHeaders(new URLSearchParams(), kind, ctx.signal, lines)))
  ).flat();
  return purchaseData(rows, ctx.today);
}
export async function summary(ctx) {
  const { known, series } = await read(ctx);
  return {
    label: 'ยอดจัดซื้อที่มีวันที่และยอดบาท',
    value: known.length ? money(series.reduce((s, r) => s + r.value, 0)) : 'ยังไม่มีข้อมูล',
    ...evidence(series, forecast(series, ctx.today.slice(0, 7))),
  };
}
function prices(rows) {
  const items = itemPrices(rows);
  const search = h('input', {
    class: 'input',
    type: 'search',
    'aria-label': 'ค้นหาชื่อสินค้า',
    placeholder: 'ค้นหาชื่อสินค้า',
  });
  const select = h('select', { class: 'input', 'aria-label': 'เลือกสินค้า หน่วย และสกุลเงิน' });
  const body = h('div');
  let found = [];
  function show() {
    const item = found[select.selectedIndex];
    if (!item) {
      body.replaceChildren(empty('ไม่พบราคาสินค้าที่มีหน่วยเงินให้เปรียบเทียบ'));
      return;
    }
    const points = item.points,
      first = points[0],
      last = points.at(-1);
    const count = new Set(points.map((p) => p.id)).size;
    body.replaceChildren(
      kpi(
        'ราคาล่าสุด ' + fmt.date(last.date),
        fmt.num(last.price, 2) + ' ' + item.currency + ' / ' + (item.unit || 'ไม่ระบุหน่วย'),
      ),
      h(
        'p',
        null,
        count < 2
          ? 'มีรายการซื้อน้อยเกินไปสำหรับเปรียบเทียบ'
          : first.date === last.date
            ? 'มีราคาเฉพาะวันเดียว'
            : first.price === 0
              ? 'ราคาแรกเป็นศูนย์ จึงคิดเปอร์เซ็นต์ไม่ได้'
              : 'เปลี่ยนจากราคาแรก ' + fmt.num(100 * (last.price / first.price - 1), 1) + '%',
      ),
      h(
        'details',
        {},
        h('summary', null, 'ประวัติราคา ' + fmt.num(points.length) + ' บรรทัด'),
        points.map((p) => h('p', null, fmt.date(p.date) + ' · ' + fmt.num(p.price, 2) + ' ' + item.currency)),
      ),
    );
  }
  function filter() {
    const query = search.value.trim().toLocaleLowerCase();
    found = items.filter((i) => i.name.toLocaleLowerCase().includes(query));
    select.replaceChildren(
      ...found.map((i) => h('option', {}, [i.name, i.unit, i.currency].filter(Boolean).join(' · '))),
    );
    show();
  }
  search.oninput = filter;
  select.onchange = show;
  filter();
  return section('ประวัติราคาต่อหน่วย', search, select, body);
}
export async function mount(host, ctx) {
  const { dated, known, series, missing, invalid, unknown } = await read(ctx, true);
  if (ctx.signal.aborted) return;
  const sumBy = (key) => grouped(known, key, (r) => Number(r.net));
  const byYear = sumBy((r) => String(Number(r.doc_date.slice(0, 4)) + 543)).sort((a, b) =>
    a.label.localeCompare(b.label),
  );
  const currencies = grouped(
    dated,
    (r) => r.currency || (r.kind === 'domestic' || r.net != null ? 'THB' : 'ไม่ระบุ'),
    () => 1,
  );
  const averages = grouped(
    series.filter((r) => r.month < ctx.today.slice(0, 7)),
    (r) => r.month.slice(5),
    (r) => r.value,
  )
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((row) => ({
      ...row,
      value:
        row.value /
        series.filter((r) => r.month < ctx.today.slice(0, 7) && r.month.endsWith('-' + row.label)).length,
    }));
  const countsByYear = new Map(
    grouped(
      dated,
      (r) => String(Number(r.doc_date.slice(0, 4)) + 543),
      () => 1,
    ).map((r) => [r.label, r.value]),
  );
  host.replaceChildren(
    section(
      'ยอดจัดซื้อตามวันที่เอกสาร',
      h(
        'div',
        { class: 'viz-kpi-grid' },
        heroKpi({
          label: 'ยอดสุทธิที่ระบุเป็นบาท',
          value: known.length ? money(series.reduce((s, r) => s + r.value, 0)) : 'ยังไม่มีข้อมูล',
          spark: byYear.map((r) => r.value),
        }),
        heroKpi({ label: 'เอกสารที่มีวันที่', value: fmt.num(dated.length) + ' รายการ' }),
      ),
      h(
        'p',
        null,
        'ไม่นับ ' +
          fmt.num(missing) +
          ' รายการที่ไม่มีวันที่ · วันที่ก่อนปี 2553 หรือหลังวันนี้ ' +
          fmt.num(invalid) +
          ' รายการ · มีวันที่แต่ไม่มียอดบาท ' +
          fmt.num(unknown) +
          ' รายการ',
      ),
      method(
        'รวมยอดสุทธิบาทที่ทะเบียนบันทึกไว้ ปีปัจจุบันเป็นยอดถึงวันนี้ เดือนที่ไม่มีรายการไม่ถือเป็นศูนย์ สัดส่วนสกุลเงินนับจำนวนเอกสาร ไม่บวกเงินคนละสกุล',
      ),
    ),
    section(
      'ยอดตามปีปฏิทิน',
      comboChart(
        [...countsByYear]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([label, line]) => ({ label, line, value: byYear.find((r) => r.label === label)?.value ?? null })),
        { barLabel: 'ยอดสุทธิ', lineLabel: 'เอกสารที่มีวันที่', unit: 'บาท', lineUnit: 'รายการ' },
      ),
    ),
    section('ยอดรายเดือน', ctx.kit.forecastChart(series, [])),
    section('ซื้อในประเทศและต่างประเทศ', columns(sumBy((r) => (r.kind === 'import' ? 'ต่างประเทศ' : 'ในประเทศ')))),
    section(
      'สัดส่วนเอกสารตามสกุลเงิน',
      currencies.length <= 6 ? ringChart(currencies, { unit: 'รายการ' }) : columns(currencies, 'รายการ'),
    ),
    section(
      'ผู้ขายที่มียอดจัดซื้อสูงสุด',
      columns(
        sumBy((r) => r.vendor || 'ไม่ระบุ')
          .sort((a, b) => b.value - a.value)
          .slice(0, 8),
      ),
    ),
    section('ยอดเฉลี่ยของแต่ละเดือน', columns(averages), h('p', null, 'เฉลี่ยเฉพาะปีที่เดือนนั้นมีรายการและสิ้นเดือนแล้ว')),
    outlook(series, forecast(series, ctx.today.slice(0, 7))),
    prices(dated),
  );
  return { stop() {} };
}
