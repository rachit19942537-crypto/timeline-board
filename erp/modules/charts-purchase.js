import { h, fmt, icon } from '../core.js';
import { months } from '../report-values.js';
import { ageLabels, purchaseSummary } from '../purchase-overview-data.js';

export const baht = cents => fmt.money(cents / 100) + ' บาท';
const count = n => fmt.num(n) + ' ใบ';
const monthName = key => months[Number(key) - 1] || 'ไม่ระบุวันที่';
const link = (href, text, cls = '') => h('a', { href, class: cls }, text);

function chart(title, points, format, conclusion, detail) {
  const max = Math.max(1, ...points.map(row => Math.abs(row.value)));
  return h('section', {class:'po-report-chart'}, h('h3', {}, title),
    points.length ? h('ul', {class:'po-report-bars'}, points.map(row =>
      h('li', {}, h('a', {href:row.href}, h('span', {}, row.name), h('strong', {}, format(row.value)),
        h('i', {'aria-hidden':'true'}, h('b', {style:{width:(100*Math.abs(row.value)/max)+'%'}})))))) : null,
    h('p', {class:'po-report-note'}, conclusion), detail);
}

export function purchaseColumn({type, rows, today, href, companies, statusText, recent}) {
  const s = purchaseSummary(rows, today), foreign = type === 'import';
  const label = foreign ? 'ซื้อต่างประเทศ' : 'ซื้อในประเทศ';
  const known = {basis:'known'};
  const monthPoints = s.monthly.map(([month, {sum}]) => ({
    name:monthName(month), value:sum, href:href({...known,month}),
  }));
  const topMonth = monthPoints.reduce((best, row) => !best || row.value > best.value ? row : best, null);
  const supplierPoints = s.suppliers.map(({key,name,sum}) => ({name, value:sum, href:href({...known,supplier:key})}));
  const agePoints = s.ages.flatMap((n,i) => n ? [{name:ageLabels[i], value:n, href:href({waiting:'1',age:String(i)})}] : []);
  const statusPoints = Object.entries(statusText).flatMap(([status,name]) =>
    s.statuses.has(status) ? [{name, value:s.statuses.get(status), href:href({status})}] : []);
  const topStatus = [...statusPoints].sort((a,b) => b.value-a.value)[0];
  const byCompany = s.monthly.length && companies.length > 1 ? h('details', {class:'po-report-detail'},
    h('summary', {}, 'ดูยอดรายเดือนแยกบริษัท'), s.monthly.map(([month,{companies:totals}]) =>
      [...totals].map(([company,sum]) => link(href({...known,month,company}),
        monthName(month) + ' · ' + (companies.find(c=>String(c.id)===company)?.code || company) + ' · ' + baht(sum))))) : null;
  const partial = (n,total) => n < total ? 'เฉพาะ ' + count(n) + ' ที่คำนวณได้' : '';
  return h('section', {class:'po-report-column', 'aria-label':label},
    h('header', {class:'po-report-heading'}, h('span', {class:'po-report-icon'}, icon(foreign?'compass':'truck')),
      h('h2', {tabindex:'-1'}, label), link(href({}), count(s.count),'po-report-count')),
    h('div', {class:'po-report-value'}, h('span', {}, foreign?'ยอดตามสกุลเงินในใบสั่งซื้อ':'มูลค่าใบสั่งซื้อ'),
      foreign && s.currencies.length ? h('div', {class:'po-report-currencies'}, s.currencies.map(([currency, item]) =>
        link(href({currency}), [h('strong',{},item.valued ? fmt.money(item.sum/100) : '—'), ' '+currency,
          item.valued < item.count ? h('small',{},partial(item.valued,item.count)) : null]))) :
        link(href(known), h('strong',{},s.count && !s.valued ? '—' : baht(s.baht))),
      foreign ? h('small',{}, 'เทียบเท่าบาท (ตามอัตราที่บันทึกในใบสั่งซื้อ) ',
        link(href(known), s.count && !s.valued ? 'ยังคำนวณไม่ได้' : baht(s.baht))) : null,
      s.valued < s.count ? h('small',{},partial(s.valued,s.count)) : null,
      s.noRate ? link(href({basis:'rate'}),'ยังไม่มีอัตราแลกเปลี่ยนที่ใช้ได้ '+count(s.noRate),'po-report-warning') : null,
      s.noTotal ? link(href({basis:'amount'}),'ยังไม่ระบุยอด '+count(s.noTotal),'po-report-warning') : null),
    h('div', {class:'po-report-wait'}, link(href({waiting:'1'}),[icon('inbox'), ' รอรับของ ', h('b',{},count(s.waiting))]),
      link(href({waiting:'1', ...known}),[s.waiting && !s.waitValued ? 'ยังคำนวณเป็นบาทไม่ได้' : baht(s.waitBaht),
        h('small',{},partial(s.waitValued,s.waiting))])),
    chart('มูลค่ารายเดือน', monthPoints, baht, topMonth ? topMonth.name+' มียอดสูงสุด '+baht(topMonth.value)+(s.noRate||s.noTotal?' เฉพาะใบที่คำนวณเป็นบาทได้':'') : 'ยังไม่มียอดที่คำนวณเป็นบาทได้ในช่วงนี้', byCompany),
    chart('ผู้ขายที่มียอดสั่งซื้อสูงสุด', supplierPoints, baht, supplierPoints.length ?
      'ยอดสั่งซื้อสูงสุดอยู่ที่ '+supplierPoints[0].name+' รวม '+baht(supplierPoints[0].value) : 'ยังไม่มีผู้ขายที่มียอดใช้จัดอันดับ'),
    chart('สถานะใบสั่งซื้อ', statusPoints, count, topStatus ? 'สถานะที่พบมากที่สุดคือ '+topStatus.name+' จำนวน '+count(topStatus.value) : 'ยังไม่มีใบสั่งซื้อในช่วงนี้'),
    chart('ระยะเวลารอรับของ', agePoints, count, s.waiting ? 'จาก '+count(s.waiting)+' ที่ยังรับไม่ครบ มี '+count(s.ages[3])+' ที่ออกใบสั่งซื้อมาเกิน 60 วัน' : 'ไม่มีใบสั่งซื้อที่รอรับของ'),
    recent);
}
