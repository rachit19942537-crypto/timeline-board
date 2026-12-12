import { h } from '../core.js';
import { barTips, columnChart } from '../chart-columns.js';
import { section, empty } from '../insights-kit.js';
import { productRanking, registerTotals, unclassified, missingBrand } from '../sales-history-data.js';

export const dimensions = { group: 'กลุ่มสินค้า', workKind: 'ลักษณะงาน', brand: 'ยี่ห้อ' };
const fmt = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v) => (v == null ? '—' : fmt.format(v));
const button = (text, props) => h('button', { type: 'button', class: 'btn', ...props }, text);
function yearly(rows, dimension, names) {
  const years = new Map();
  for (const row of rows) {
    if (!names.includes(row.product[dimension])) continue;
    const year = row.bill_year_be || 'ไม่ระบุปี';
    if (!years.has(year)) years.set(year, []);
    years.get(year).push(row);
  }
  const columns = [...years]
    .sort(([a], [b]) => String(a).localeCompare(String(b), 'th', { numeric: true }))
    .map(([year, group]) => {
      const parts = productRanking(group, dimension).filter((g) => g.value != null);
      return {
        year,
        parts,
        positive: parts.reduce((s, p) => s + Math.max(0, p.value), 0),
        negative: parts.reduce((s, p) => s + Math.max(0, -p.value), 0),
      };
    });
  if (!columns.some((c) => c.parts.length)) return empty();
  const top = Math.max(0, ...columns.map((c) => c.positive)),
    bottom = Math.max(0, ...columns.map((c) => c.negative));
  const span = top + bottom || 1,
    zero = (100 * bottom) / span;
  const color = (name) => 'var(--viz-s' + (names.indexOf(name) + 1) + ')';
  return barTips(h(
    'div',
    { class:'sp-plot' },
    h(
      'div',
      { class: 'sp-legend' },
      names.map((name) => h('span', {}, h('i', { style: 'background:' + color(name) }), name)),
    ),
    h(
      'div',
      { class: 'sp-scroll', tabindex: 0, 'aria-label': 'กราฟแท่งซ้อนยอดก่อน VAT ตามปี เลื่อนเพื่อดูทุกปี' },
      h(
        'div',
        { class: 'sp-stacks' },
        columns.map((c) => {
          let plus = zero,
            minus = zero;
          return h(
            'div',
            { class: 'sp-year' },
            h(
              'div',
              { class: 'sp-track', style: '--zero:' + zero + '%' },
              c.parts.map((p) => {
                const height = (100 * Math.abs(p.value)) / span;
                const start = p.value >= 0 ? plus : minus - height;
                if (p.value >= 0) plus += height;
                else minus -= height;
                const label = c.year + ' · ' + p.label + ' · ' + money(p.amount) + ' บาท';
                return h('i', {
                  role: 'img',
                  tabindex: 0,
                  'aria-label': label,
                  'data-exact': label,
                  style: 'background:' + color(p.label) + ';bottom:' + start + '%;height:' + height + '%',
                });
              }),
            ),
            h('small', {}, String(c.year)),
          );
        }),
      ),
    ),
    h(
      'details',
      {},
      h('summary', {}, 'ดูตัวเลขรายปี'),
      h('div', { class: 'sp-scroll', tabindex: 0, 'aria-label': 'ตารางยอดขายรายปี' },
        h('table', { class: 'sp-rank sp-annual' },
          h('caption', {}, 'ยอดก่อน VAT (ล้านบาท)'),
          h('thead', {}, h('tr', {}, ['ปีวางบิล', ...names].map(n => h('th', { scope: 'col' }, n)))),
          h('tbody', {}, columns.map(c => h('tr', {},
            h('th', { scope: 'row' }, c.year),
            names.map(n => {
              const part = c.parts.find(p => p.label === n);
              return h('td', { title: part ? money(part.amount) + ' บาท' : 'ไม่มีรายการที่ระบุยอด' },
                part ? fmt.format(part.value / 1000000) : '—');
            }),
          ))),
        ),
      ),
    ),
  ));
}

export function productPanel(rows, dimension, switchTo, filterTo) {
  const ranked = productRanking(rows, dimension);
  const fallback = dimension === 'brand' ? missingBrand : unclassified;
  const unknown = ranked.find((g) => g.label === fallback);
  const groups = ranked.filter(g => g.label !== fallback);
  const top = groups.slice(0, 8),
    rest = groups.slice(8),
    restNames = rest.map((g) => g.label);
  const bars = top.map((g) => ({ ...g, open: () => filterTo(g.label) }));
  if (rest.length) {
    const { count, totals } = registerTotals(
      rows.filter((r) => restNames.includes(r.product[dimension])),
      false,
    );
    bars.push({
      label: 'อื่น ๆ (' + rest.length + ' กลุ่ม)',
      value: totals.amount_before_vat == null ? null : Number(totals.amount_before_vat),
      count,
      open: () => filterTo(null, restNames),
    });
  }
  if (unknown) bars.push({ ...unknown, colour: 'var(--muted)', open: () => filterTo(fallback) });
  return section(
    'แยกตามสินค้า',
    h(
      'div',
      { class: 'sh-chips' },
      Object.entries(dimensions).map(([key, label]) =>
        button(label, { 'aria-pressed': String(key === dimension), onclick: () => switchTo(key) }),
      ),
    ),
    h('p', {}, 'หนึ่งบิลอยู่ในกลุ่มเดียว แม้ในบิลจะมีสินค้าหลายอย่าง'),
    h(
      'p',
      { class: 'sp-preview' },
      fallback +
        ' · ' +
        (unknown?.count || 0) +
        ' บิล · ' +
        (unknown ? money(unknown.amount) : money(0)) +
        ' บาท',
    ),
    bars.some((g) => g.value != null)
      ? columnChart(bars, { unit: 'บาท', label: 'ยอดก่อน VAT แปดอันดับแรกและอื่น ๆ' })
      : empty(),
    h(
      'div',
      { class: 'sp-scroll' },
      h(
        'table',
        { class: 'sp-rank' },
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            [dimensions[dimension], 'ก่อน VAT (บาท)', 'สัดส่วน', 'บิล', 'เฉลี่ยต่อบิล (บาท)'].map((t) =>
              h('th', { scope: 'col' }, t),
            ),
          ),
        ),
        h(
          'tbody',
          {},
          [...groups, ...(unknown ? [unknown] : [])].map((g, index) =>
            h(
              'tr',
              { class: g === unknown ? 'sp-unknown' : '' },
              h('th', { scope: 'row' }, g === unknown ? null : h('small', { class: 'sp-position' }, index + 1), button(g.label, { onclick: () => filterTo(g.label) })),
              h('td', {}, money(g.amount)),
              h('td', {}, g.share != null ? fmt.format(g.share) + '%' : '—'),
              h('td', {}, String(g.count)),
              h('td', {}, money(g.average)),
            ),
          ),
        ),
      ),
    ),
    h(
      'p',
      { class: 'dim' },
      'สัดส่วนคิดจากยอดก่อน VAT หลังหักใบลดหนี้ เฉลี่ยเฉพาะบิลที่มียอด',
    ),
    h('h3', {}, 'ยอดก่อน VAT รายปี · 5 อันดับแรก'),
    yearly(
      rows,
      dimension,
      groups.slice(0, 5).map((g) => g.label),
    ),
  );
}
