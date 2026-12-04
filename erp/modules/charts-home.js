import {
  context,
  quotes,
  orders,
  invoices,
  companies,
  monthly,
  fiscalYear,
  documentDate,
  byName,
  ranked,
  amount,
  aging,
  mount,
  statusChart,
  quoteNames,
  poNames,
} from '../chart-data.js';
import {typeNames} from '../purchase-type.js';
import { groupVisible } from '../nav.js';
import { render as costCharts } from './charts-cost.js';

export async function render(host, ctx = {}) {
  const env = context(ctx),
    cards = [],
    visible = ctx.groupVisible || groupVisible;
  if (visible('quotation')) {
    const rows = () => quotes(env, 'customer_id,party:form_data->>customer,customer:erp_customers(name)');
    cards.push(
      [
        'มูลค่าใบเสนอราคารายเดือน',
        '12 เดือนล่าสุด · รวม VAT ทุกสถานะ',
        async () => monthly(await rows(), env, await companies(env), (r) => amount(r.total), 'บาท'),
      ],
      [
        'สถานะใบเสนอราคา',
        'จำนวนใบทั้งหมดตามสถานะปัจจุบัน',
        async () => statusChart(await rows(), quoteNames),
      ],
      [
        'ลูกค้าที่มีมูลค่าใบเสนอราคาสูงสุด',
        '5 อันดับ · ปีงบประมาณ ' + fiscalYear(env.today) + ' ถึงวันนี้',
        async () => {
          const data = (await rows()).filter((r) => {
            const d = documentDate(r);
            return d && d <= env.today && fiscalYear(d) === fiscalYear(env.today);
          });
          const key = (r) => r.customer_id || r.party || r.customer?.name || 'ไม่ระบุ';
          const names = new Map(data.map((r) => [key(r), r.customer?.name || r.party || 'ไม่ระบุ']));
          return ranked(
            byName(data, key, (r) => amount(r.total))
              .slice(0, 5)
              .map(([k, v]) => [names.get(k), v]),
          );
        },
      ],
    );
  }
  if (visible('purchase'))
    cards.push([
      'สถานะใบสั่งซื้อ',
      'จำนวนใบทั้งหมดตามสถานะปัจจุบัน',
      async () => {
        const rows=await orders(env,'status,purchase_type');
        return rows.length?{type:'stacked',unit:'ใบ',labels:Object.values(poNames),series:Object.entries(typeNames).map(([type,name])=>({
            name,pattern:type==='import'?'stripe':undefined,values:Object.keys(poNames).map(status=>rows.filter(r=>r.status===status && r.purchase_type===type).length)
        }))}:null;
      },
    ]);
  if (visible('finance'))
    cards.push([
      'อายุลูกหนี้ค้างชำระ',
      'ยอดคงเหลือหลังหักยอดชำระ นับตามวันครบกำหนด',
      async () => aging(await invoices(env), env.today),
    ]);
  const work = [mount(host, cards)];
  if (visible('cost')) {
    const section = document.createElement('section'),
      title = document.createElement('h3');
    section.className = 'charts-cost-section';
    title.textContent = 'สรุปต้นทุนนำเข้า';
    section.append(title);
    host.append(section);
    work.push(
      costCharts(section, ctx).then((cleanup) => () => {
        cleanup?.();
        section.remove();
      }),
    );
  }
  const disposers = await Promise.all(work);
  return () => disposers.forEach((fn) => fn());
}
