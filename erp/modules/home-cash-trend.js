import { h, fmt } from '../core.js';
import { cashTrendData } from './home-card-data.js';

function svgElement(tag, attrs, children = []) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  element.append(...children);
  return element;
}

export function cashTrend(receipts, expenses, period, today) {
  const trend = cashTrendData(receipts, expenses, period, today);
  if (!trend) return null;
  const { series, labels, caption } = trend;
  const amounts = series.flatMap(line => line.values);
  const low = Math.min(0, ...amounts), high = Math.max(0, ...amounts);
  const y = value => high === low ? 22 : 38 - 32 * (value - low) / (high - low);
  const x = index => 4 + index * 224 / (labels.length - 1);
  const paths = series.map(line => svgElement('polyline', {
    class: 'ht-cash-' + line.key, fill: 'none', 'vector-effect': 'non-scaling-stroke',
    points: line.values.map((value, i) => x(i).toFixed(2) + ',' + y(value).toFixed(2)).join(' '),
  }));
  const description = series.map(line => line.label + ' ' +
    line.values.map((value, i) => labels[i] + ' ' + fmt.money(value) + ' บาท').join(', ')).join('. ');
  const plot = svgElement('svg', {
    viewBox: '0 0 232 44', preserveAspectRatio: 'none', role: 'img', 'aria-label': description,
  }, [
    svgElement('line', { x1: 4, x2: 228, y1: y(0), y2: y(0), class: 'ht-cash-zero' }),
    ...paths,
  ]);
  return h('figure', { class: 'ht-cash-trend' },
    h('figcaption', null, caption),
    plot,
    h('div', { class: 'ht-cash-legend', 'aria-hidden': 'true' },
      series.map(line => h('span', { class: 'ht-cash-' + line.key }, line.label))));
}
