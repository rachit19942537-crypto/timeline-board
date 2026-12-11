import { context, costYear, amount, byName, one, ranked, mount } from '../chart-data.js';

export async function render(host, ctx = {}) {
  const env = context(ctx),
    cards = [],
    include = (part) => !ctx.part || ctx.part === part;
  const rows = () =>
    env.rows('erp_cost_reports', 'company,job_name,cost_date,fiscal_year,sales,total_cost,net');
  if (include('year'))
    cards.push([
      'ยอดขาย ต้นทุน และกำไรสุทธิ',
      'แยกตามปีงบประมาณของงาน · บาท',
      async () => {
        const data = await rows(),
          years = [...new Set(data.map(costYear))].sort();
        return {
          type: 'grouped',
          unit: 'บาท',
          labels: years,
          series: [
            ['sales', 'ยอดขาย'],
            ['total_cost', 'ต้นทุนรวม'],
            ['net', 'กำไรสุทธิ'],
          ].map(([key, name]) => {
            const totals = new Map(byName(data, costYear, (r) => amount(r[key])));
            return { name, values: years.map((y) => totals.get(y) ?? null) };
          }),
        };
      },
    ]);
  if (include('margin')) {
    const margins = async () =>
      (await rows())
        .filter((r) => r.sales > 0 && amount(r.net) !== null)
        .map((r) => [r.job_name || 'ไม่ระบุ', (r.net / r.sales) * 100])
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'th'));
    cards.push(
      [
        'งานที่มีอัตรากำไรสุทธิสูงสุด',
        '8 อันดับ · กำไรสุทธิเทียบกับยอดขาย',
        async () => ranked((await margins()).slice(0, 8), '%', 'อัตรากำไรสุทธิ'),
      ],
      [
        'งานที่มีอัตรากำไรสุทธิต่ำสุด',
        '8 อันดับ เรียงจากต่ำสุด · รวมงานที่มียอดขายมากกว่าศูนย์',
        // the lowest rate stands first: a fixed order, not a ranking from high to low
        async () => ranked((await margins()).reverse().slice(0, 8), '%', 'อัตรากำไรสุทธิ', 'ordered'),
      ],
    );
  }
  if (include('company'))
    cards.push([
      'จำนวนงานคิดต้นทุนตามบริษัท',
      'จำนวนรายงานต้นทุนที่บันทึกไว้',
      async () =>
        ranked(
          byName(
            await rows(),
            (r) => r.company?.trim(),
            () => 1,
          ),
          'งาน',
          'จำนวนงาน',
          'donut',
        ),
    ]);
  return mount(host, cards);
}
