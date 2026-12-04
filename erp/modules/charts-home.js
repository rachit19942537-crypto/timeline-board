import {
  context,
  quotes,
  quoted,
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
  quoteColors,
  poColors,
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
        '12 เดือนล่าสุด · รวม VAT · ไม่นับฉบับร่างและที่ยกเลิก',
        async () => monthly((await rows()).filter(quoted), env, await companies(env), (r) => amount(r.total), 'บาท'),
      ],
      [
        'สถานะใบเสนอราคา',
        'จำนวนใบทั้งหมดตามสถานะปัจจุบัน',
        async () => statusChart(await rows(), quoteNames, quoteColors),
      ],
      [
        'ลูกค้าที่มีมูลค่าใบเสนอราคาสูงสุด',
        '5 อันดับ · ปีงบประมาณ ' + fiscalYear(env.today) + ' ถึงวันนี้ · ไม่นับฉบับร่างและที่ยกเลิก',
        async () => {
          const data = (await rows()).filter((r) => {
            const d = documentDate(r);
            return quoted(r) && d && d <= env.today && fiscalYear(d) === fiscalYear(env.today);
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
      async () => statusChart(await orders(env, 'status,purchase_type'), poNames, poColors, {
        field: 'purchase_type', groups: typeNames,
      }),
    ]);
  if (visible('finance'))
    cards.push([
      'อายุลูกหนี้ค้างชำระ',
      'ยอดคงเหลือหลังหักยอดชำระ นับตามวันครบกำหนด',
      async () => aging(await invoices(env), env.today),
    ]);
  const work = [mount(host, cards)];
  if (visible('cost')) {
    // The four cost charts fold away: open on a wide screen, closed on a phone (the page was over five screens long).
    // They are drawn the first time the section opens; the choice is kept for the next visit.
    const section = document.createElement('details'),
      title = document.createElement('summary'),
      KEY = 'erp-home-cost-charts';
    let saved = null,
      cleanup = null,
      started = false;
    try {
      saved = localStorage.getItem(KEY);
    } catch {}
    section.className = 'charts-cost-section';
    title.textContent = 'สรุปต้นทุนนำเข้า';
    section.append(title);
    section.open = saved ? saved === 'open' : !window.matchMedia('(max-width: 700px)').matches;
    const draw = () => {
      if (started || !section.open) return;
      started = true;
      costCharts(section, ctx)
        .then((fn) => (cleanup = fn))
        .catch(() => {});
    };
    section.addEventListener('toggle', () => {
      try {
        localStorage.setItem(KEY, section.open ? 'open' : 'closed');
      } catch {}
      draw();
    });
    host.append(section);
    draw();
    work.push(
      Promise.resolve(() => {
        cleanup?.();
        section.remove();
      }),
    );
  }
  const disposers = await Promise.all(work);
  return () => disposers.forEach((fn) => fn());
}
