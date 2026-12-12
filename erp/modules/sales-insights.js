import { customerFilter } from './sales-customer-filter.js';
import { h } from '../core.js';
import { columnChart } from '../chart-columns.js';
import { empty, sparkline } from '../insights-kit.js';
import {
  comparePeriods,
  topCustomers,
  lostCustomers,
  seasonality,
  summaryFacts,
  summarySentences,
  drillPath,
} from '../sales-insights-data.js';

const money = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = (v) => (v == null ? '—' : money.format(v));
const pct = (v) => (v == null ? '—' : amount(v) + '%');
const button = (text, onclick) => h('button', { type: 'button', class: 'btn', onclick }, text);
const months = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];
const names = {
  compare: 'เทียบสองปี',
  customers: 'ลูกค้า 10 อันดับ',
  lost: 'ลูกค้าที่หายไป',
  seasons: 'ฤดูกาล',
  drill: 'เจาะลึก',
};
function table(headers, rows, message = 'ไม่มีรายการตามตัวกรองนี้') {
  if (!rows.length) return empty(message);
  return h(
    'div',
    { class: 'si-scroll', tabindex: 0, 'aria-label': headers.join(' · ') },
    h(
      'table',
      { class: 'sp-rank' },
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          headers.map((v) => h('th', { scope: 'col' }, v)),
        ),
      ),
      h(
        'tbody',
        {},
        rows.map((cells) =>
          h(
            'tr',
            {},
            cells.map((v, i) => (i ? h('td', {}, v) : h('th', { scope: 'row' }, v))),
          ),
        ),
      ),
    ),
  );
}
function select(label, entries, current, change) {
  const control = h(
    'select',
    { class: 'input', onchange: (e) => change(e.target.value) },
    entries.map(([key, text]) => h('option', { value: key }, text)),
  );
  control.value = current;
  return h('label', {}, label, control);
}
function metric(label, value) {
  return h('div', { class: 'si-metric' }, h('small', {}, label), h('strong', {}, value));
}

export function salesInsights(rows, options, state, filterCustomer, detail) {
  const currentYear = new Date().getFullYear() + 543;
  const context = { ...options, currentYear };
  const facts = summarySentences(summaryFacts(rows, context));
  const summary = h(
    'div',
    { class: 'si-summary' },
    h('h2', {}, 'สรุปยอดขาย'),
    facts.length
      ? h(
          'ul',
          {},
          facts.map((s) => h('li', {}, s)),
        )
      : empty('ยังไม่มีบิลที่ระบุปีและยอดขายสำหรับสรุป'),
  );
  const panel = h('div', { class: 'si-content' }),
    tabs = h('div', { class: 'si-tabs', 'aria-label': 'มุมมองยอดขาย' });
  const years = [
    ...new Set(rows.map((r) => Number(r.bill_year_be)).filter((y) => Number.isInteger(y) && y > 0)),
  ].sort((a, b) => b - a);
  const yearB = years[0] || currentYear;
  if (!years.includes(state.b)) state.b = yearB;
  const choices = [...new Set([...years, yearB - 1, state.b - 1])].sort((a, b) => b - a);
  if (!choices.includes(state.a)) state.a = state.b - 1;

  function compare() {
    if (!years.length) return empty('ยังไม่มีบิลที่ระบุปีวางบิล');
    const a = state.a,
      b = state.b;
    const result = comparePeriods(rows, {
      ...context,
      a: [a, a],
      b: [b, b],
      dimension: state.mode || 'group',
    });
    const yearOptions = choices.map((y) => [y, String(y)]);
    const change = (key, value, index) => {
      state[key] = value;
      render();
      panel.querySelectorAll('select')[index]?.focus();
    };
    const statuses = { up: '↑ ขึ้น', down: '↓ ลง', new: 'ใหม่', gone: 'หาย', flat: 'คงที่' };
    return h(
      'div',
      {},
      h(
        'div',
        { class: 'si-inputs' },
        select('ปีฐาน', yearOptions, a, (v) => change('a', Number(v), 0)),
        select('ปีเปรียบเทียบ', yearOptions, b, (v) => change('b', Number(v), 1)),
        select(
          'แยกตาม',
          [
            ['group', 'กลุ่มสินค้า'],
            ['company', 'บริษัท'],
            ['agency', 'หน่วยงาน'],
          ],
          state.mode || 'group',
          (v) => change('mode', v, 2),
        ),
      ),
      h(
        'div',
        { class: 'si-metrics' },
        metric('ปี ' + a, amount(result.a)),
        metric('ปี ' + b, amount(result.b)),
        metric('ส่วนต่าง (บาท)', amount(result.diff)),
        metric('เปลี่ยนแปลง', pct(result.pct)),
      ),
      h('p', { class: 'dim' }, 'ยอดก่อน VAT ตามบิลที่กรอง เรียงตามขนาดส่วนต่าง'),
      table(
        ['รายการ', String(a), String(b), 'ส่วนต่าง (บาท)', 'เปลี่ยนแปลง', 'สถานะ'],
        result.items.map((r) => [
          r.label,
          amount(r.a),
          amount(r.b),
          amount(r.diff),
          pct(r.pct),
          h(
            'span',
            { class: 'si-status', dataset: { status: r.status } },
            r.diff == null && r.status === 'flat' ? 'ไม่ระบุยอด' : statuses[r.status],
          ),
        ]),
      ),
    );
  }
  function customers() {
    const ranked = topCustomers(rows, context);
    const grid = table(
      ['หน่วยงาน', 'ยอดก่อน VAT (บาท)', 'สัดส่วน', 'บิล', 'ปีแรก–ล่าสุด', 'กลุ่มสินค้าหลัก', 'แนวโน้มรายปี'],
      ranked.map((r, i) => {
        const { label, agencies } = customerFilter(rows, ranked, i);
        const points = r.years.filter((y) => y.year !== null);
        const series = points.flatMap((point, index) =>
          index && point.year > points[index - 1].year + 1 ? [null, point.amount] : [point.amount],
        );
        const plot =
          points.length > 1
            ? sparkline(series, {
                label: r.label + ' · ' + points.map((y) => y.year + ' ' + amount(y.amount)).join(', '),
              })
            : '—';
        return [
          button(label, () => filterCustomer(agencies, r.label)),
          amount(r.amount),
          pct(r.share),
          r.bills,
          r.firstYear == null ? '—' : r.firstYear + '–' + r.lastYear,
          r.topGroup || '—',
          plot,
        ];
      }),
    );
    grid.addEventListener('click', (e) => {
      if (!e.target.closest('button')) e.target.closest('tbody tr')?.querySelector('button')?.click();
    });
    return grid;
  }
  function lost() {
    return h(
      'div',
      {},
      h(
        'p',
        { class: 'dim' },
        'ดูจากบิลที่กรอง เคยซื้ออย่างน้อย 3 บิลใน 2 ปีขึ้นไป และเงียบอย่างน้อย 2 ปีถึงปี ' + currentYear,
      ),
      table(
        ['หน่วยงาน', 'ซื้อครั้งสุดท้าย (พ.ศ.)', 'เงียบ (ปี)', 'ยอดสะสม (บาท)', 'เฉลี่ยต่อปีที่ซื้อ (บาท)'],
        lostCustomers(rows, context).map((r) => [
          r.label,
          r.lastYear,
          r.yearsSilent,
          amount(r.lifetimeAmount),
          amount(r.avgPerActiveYear),
        ]),
        'ไม่พบหน่วยงานที่เข้าเงื่อนไข',
      ),
    );
  }
  function seasons() {
    const s = seasonality(rows, context);
    const observed = s.months.filter((m) => m.yearsWithData && m.index != null);
    const sorted = [...observed].sort((a, b) => b.index - a.index);
    const peak = sorted[0],
      low = sorted.at(-1);
    const complete = observed.length === 12 && s.confidence === 'ok';
    return h(
      'div',
      {},
      h(
        'p',
        { class: 'si-callout' },
        complete ? 'ข้อมูลเพียงพอสำหรับดูฤดูกาล' : 'ข้อมูลเดือนยังน้อย ใช้ดูแนวโน้มเบื้องต้น',
      ),
      h(
        'p',
        {},
        'ดัชนี 1 เท่ากับยอดเฉลี่ยต่อเดือน · มีข้อมูล ' +
          observed.length +
          ' เดือนจาก 12 เดือน · ข้าม ' +
          s.skipped +
          ' บิลที่ไม่ระบุปีหรือเดือน',
      ),
      peak
        ? h(
            'p',
            {},
            'ในเดือนที่มีข้อมูล สูงสุด ' +
              months[peak.month - 1] +
              ' (' +
              amount(peak.index) +
              ') · ต่ำสุด ' +
              months[low.month - 1] +
              ' (' +
              amount(low.index) +
              ')',
          )
        : null,
      peak
        ? columnChart(
            s.months.map((m) => ({
              label: months[m.month - 1],
              value: m.index,
              exact:
                months[m.month - 1] +
                ' · ' +
                (m.yearsWithData
                  ? 'ดัชนี ' + amount(m.index) + ' · ยอด ' + amount(m.total) + ' บาท'
                  : 'ไม่มีบิลที่ระบุเดือนนี้'),
            })),
            { label: 'ดัชนียอดขายรายเดือน', short: amount, full: amount, unit: 'ดัชนี', share: true },
          )
        : empty('ยังเทียบกับค่าเฉลี่ยรายเดือนไม่ได้'),
    );
  }
  function drill() {
    const d = drillPath(rows, { ...context, group: state.group, brand: state.brand });
    function path(group, brand) {
      state.group = group;
      state.brand = brand;
      render();
      panel.querySelector('.si-crumb button:last-child')?.focus();
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    return h(
      'div',
      {},
      h(
        'nav',
        { class: 'si-crumb', 'aria-label': 'เส้นทางสินค้า' },
        button('ทุกกลุ่ม', () => path()),
        state.group !== undefined ? ['›', button(state.group, () => path(state.group))] : null,
        state.brand !== undefined ? ['›', h('strong', {}, state.brand)] : null,
      ),
      h('p', { class: 'si-callout' }, 'ยอดก่อน VAT ในชั้นนี้ ' + amount(d.total) + ' บาท'),
      d.level === 'rows'
        ? table(
            ['เลขงาน / รายการ', 'ปีวางบิล', 'ก่อน VAT (บาท)'],
            d.items.map((r) => {
              const bill = byId.get(r.id);
              return [
                button([bill.job_no, bill.item].filter(Boolean).join(' · ') || 'ดูบิล', () => detail(bill)),
                bill.bill_year_be || '—',
                amount(r.amount),
              ];
            }),
          )
        : table(
            [d.level === 'group' ? 'กลุ่มสินค้า' : 'ยี่ห้อ', 'บิล', 'ก่อน VAT (บาท)'],
            [...d.items].sort((a,b) => Number(a.label === 'ยังไม่จัดกลุ่ม') - Number(b.label === 'ยังไม่จัดกลุ่ม')).map((r) => [
              button(r.label, () => (d.level === 'group' ? path(r.label) : path(state.group, r.label))),
              r.count,
              amount(r.amount),
            ]),
          ),
    );
  }
  const views = { compare, customers, lost, seasons, drill };
  function render() {
    const key = state.tab || 'compare';
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.key === key));
    panel.replaceChildren(views[key]());
  }
  for (const [key, title] of Object.entries(names)) {
    const b = button(title, () => {
      state.tab = key;
      render();
    });
    b.dataset.key = key;
    tabs.append(b);
  }
  const fold = h(
    'details',
    { class: 'si-more', open: state.open },
    h('summary', {}, 'วิเคราะห์ยอดขาย'),
    tabs,
    panel,
  );
  fold.ontoggle = () => {
    if (fold.isConnected) {
      state.open = fold.open;
      if (fold.open) render();
    }
  };
  if (state.open) render();
  return h('section', { class: 'ins-section si-analysis' }, summary, fold);
}
