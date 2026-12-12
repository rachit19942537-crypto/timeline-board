import { h, fmt } from './core.js';
const estimated = (n) => fmt.num(Math.round(n));
const labels = { good: 'ข้อมูลพอ', low: 'ข้อมูลน้อย', none: 'ข้อมูลยังไม่พอ' };
export const section = (title, ...content) =>
  h('section', { class: 'ins-section' }, h('h2', null, title), ...content);
export const kpi = (label, value) =>
  h('div', { class: 'ins-kpi' }, h('span', null, label), h('strong', null, value));
export const empty = (text = 'ยังไม่มีข้อมูลในช่วงนี้') => h('p', { class: 'dim', role: 'status' }, text);
export const method = (text) => h('details', {}, h('summary', null, 'วิธีคิด'), h('p', null, text));
export function badge(level = 'none', count = 0, from = null, to = null) {
  return h(
    'div',
    { class: 'ins-confidence' },
    h('b', null, labels[level] || labels.none),
    h('small', null, 'ใช้ข้อมูล ' + fmt.num(count) + ' รายการ' + (from ? ' ปี ' + from + ' ถึง ' + (to || from) : '')),
  );
}
export function forecastChart(past, future) {
  const rows = [
    ...past.map((r) => ({ ...r, mid: r.value, low: r.value, high: r.value })),
    ...future.map((r) => ({ ...r, estimated: true })),
  ];
  if (!rows.length) return empty();
  const max = Math.max(0, ...rows.map((r) => r.high)),
    min = Math.min(0, ...rows.map((r) => r.low));
  const pct = (v) => (100 * (v - min)) / (max - min || 1);
  return h(
    'div',
    {},
    h(
      'p',
      { class: 'dim' },
      future.length
        ? 'หน่วย บาท · แท่งทึบคือยอดจริง · ลายเฉียงคือประมาณการ · เส้นตั้งแสดงช่วงต่ำถึงสูง'
        : 'หน่วย บาท · ยอดจริงเฉพาะเดือนที่มีข้อมูล',
    ),
    h(
      'div',
      { class: 'ins-plot', tabindex: '0', 'aria-label': 'กราฟยอดรายเดือน เลื่อนซ้ายขวาเพื่อดูทุกเดือน' },
      rows.map((r) => {
        const text =
          r.month +
          ' ' +
          (r.estimated ? 'ประมาณการ ' : 'ยอดจริง ') +
          (r.estimated ? estimated(r.mid) : fmt.money(r.mid)) +
          (r.estimated ? ' ช่วง ' + estimated(r.low) + ' ถึง ' + estimated(r.high) : '') +
          ' บาท';
        return h(
          'div',
          { class: 'ins-column', tabindex: '0', title: text, 'aria-label': text },
          h(
            'div',
            { class: 'ins-track' },
            h('i', {
              class: r.estimated ? 'est' : '',
              style: 'bottom:' + Math.min(pct(0), pct(r.mid)) + '%;height:' + Math.abs(pct(r.mid) - pct(0)) + '%',
            }),
            r.estimated
              ? h('b', { style: 'bottom:' + pct(r.low) + '%;height:' + (pct(r.high) - pct(r.low)) + '%' })
              : null,
          ),
          h('small', null, r.month.slice(5) + '/' + String(Number(r.month.slice(0, 4)) + 543).slice(-2)),
        );
      }),
    ),
    h(
      'details',
      {},
      h('summary', null, 'ดูตัวเลขรายเดือน'),
      rows.map((r) =>
        h(
          'p',
          null,
          r.month +
            ' · ' +
            (r.estimated ? 'ประมาณการ ' : 'ยอดจริง ') +
            (r.estimated ? estimated(r.mid) : fmt.money(r.mid)) +
            (r.estimated ? ' (' + estimated(r.low) + ' ถึง ' + estimated(r.high) + ')' : ''),
        ),
      ),
    ),
  );
}
