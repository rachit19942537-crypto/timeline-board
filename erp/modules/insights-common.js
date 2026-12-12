import { fmt, h } from '../core.js';
import { columnChart } from '../charts.js';
import { badge, forecastChart, section, kpi, empty, method } from '../insights-kit.js';
export const money = (n) => fmt.money(n) + ' บาท';
const estimateMoney = (n) => fmt.num(Math.round(n)) + ' บาท';
export const columns = (rows, unit = 'บาท') => columnChart(rows, { unit });
export function evidence(series, model) {
  const used = series.filter((r) =>
    model.periods.some((end) => r.month <= end && r.month > String(Number(end.slice(0, 4)) - 1) + end.slice(4)),
  );
  const rows = used.length ? used : series;
  return {
    confidence: model.confidence,
    count: rows.reduce((s, r) => s + r.count, 0),
    from: rows.length ? Number(rows[0].month.slice(0, 4)) + 543 : null,
    to: rows.length ? Number(rows.at(-1).month.slice(0, 4)) + 543 : null,
  };
}
export function outlook(series, model) {
  const e = evidence(series, model),
    y = model.yearly;
  return section(
    'ประมาณการ',
    badge(e.confidence, e.count, e.from, e.to),
    y
      ? [
          kpi('ประมาณการปี ' + (y.year + 543), estimateMoney(y.mid)),
          h('p', null, 'ช่วงจากยอดรวมรายปี ' + estimateMoney(y.low) + ' ถึง ' + estimateMoney(y.high)),
          forecastChart(series.slice(-6), model.months),
        ]
      : empty('ยังไม่มีประวัติครบ 12 เดือน จึงยังไม่แสดงประมาณการ'),
    model.outliers.length
      ? h(
          'p',
          null,
          'รอบปีที่ยอดต่างจากค่ากลางเกินครึ่ง (เดือนสิ้นรอบ) ' + model.outliers.join(', ') + ' ยังรวมในการคำนวณตามช่วงที่ใช้',
        )
      : null,
    method(
      'ใช้รอบ 12 เดือนที่มีข้อมูลทุกเดือน ย้อนหลังไม่เกิน 3 รอบ เฉลี่ยเดือนเดียวกันแล้วปรับด้วยครึ่งหนึ่งของแนวโน้มต่อปี จำกัดการปรับที่ 25% ให้ความสำคัญกับปีปฏิทินที่ครบก่อน หากเริ่มบันทึกกลางปีจึงใช้รอบ 12 เดือนแทน ช่วงต่ำถึงสูงครอบคลุมค่าที่เคยพบและค่าประมาณ ไม่ใช่ช่วงรับประกันผล เมื่อมีรอบเดียว ช่วงอาจแคบแม้ข้อมูลยังน้อย',
    ),
  );
}
