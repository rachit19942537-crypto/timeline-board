import { fmt, h } from './core.js';
import { dateKey } from './chart-data.js';

// The dashboard uses Bangkok calendar dates and an exclusive upper bound.
export function periodRoute(route, { from, to }) {
  return route + '/period/' + from + '/' + to;
}
export function overviewPeriod(params = []) {
  const index = params.indexOf('period');
  if (index < 0 || index + 3 !== params.length) return null;
  const [from, to] = params.slice(index + 1);
  if (dateKey(from) !== from || dateKey(to) !== to || from >= to) return null;
  return { from, to };
}
export function periodChip(range, base, condition) {
  const last = new Date(Date.parse(range.to) - 86400000).toISOString().slice(0, 10);
  return overviewChip(fmt.date(range.from) + ' – ' + fmt.date(last) + ' · ' + condition, base);
}
export function overviewChip(text, base) {
  return h('div', { class: 'filter-bar' },
    h('span', { class: 'chip' }, text),
    h('a', { class: 'btn small subtle', href: '#/' + base }, 'ล้างตัวกรองจากภาพรวม'));
}
