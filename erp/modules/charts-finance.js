import { context, invoices, amount, byName, ranked, aging, monthNames, mount } from '../chart-data.js';

export async function render(host, ctx = {}) {
  const env = context(ctx),
    cards = [],
    include = (part) => !ctx.part || ctx.part === part;
  if (include('invoiced'))
    cards.push([
      'ยอดวางบิลและรับเงินจริงรายเดือน',
      '12 เดือนล่าสุด · วางบิลรวม VAT และเงินรับตามวันรับชำระ ไม่รวมภาษีหัก ณ ที่จ่าย',
      async () => {
        const [bills, cash] = await Promise.all([
          invoices(env, ctx.part || 'all'),
          env.rows('erp_receipts', 'doc_date,amount', (q) => q.gte('doc_date', env.months[0] + '-01')),
        ]);
        const buckets = (rows) =>
          new Map(
            byName(
              rows,
              (r) => r.doc_date?.slice(0, 7),
              (r) => amount(r.total ?? r.amount),
            ),
          );
        const billed = buckets(bills),
          received = buckets(cash);
        if (!env.months.some((k) => billed.has(k) || received.has(k))) return null;
        return {
          type: 'grouped',
          unit: 'บาท',
          labels: monthNames(env),
          series: [
            { name: 'ยอดวางบิล', values: env.months.map((k) => billed.get(k) || 0) },
            { name: 'รับเงินจริง', values: env.months.map((k) => received.get(k) || 0) },
          ],
        };
      },
    ]);
  if (include('expenses'))
    cards.push([
      'ค่าใช้จ่ายแยกตามหมวด',
      'ยอดก่อน VAT ของปีงบประมาณปัจจุบันถึงวันนี้',
      async () => {
        const year = Number(env.today.slice(0, 4)) - (env.today.slice(5, 7) < '10' ? 1 : 0);
        const rows = await env.rows('erp_expenses', 'category,amount', (q) =>
          q.gte('doc_date', year + '-10-01').lte('doc_date', env.today),
        );
        return ranked(
          byName(
            rows,
            (r) => r.category,
            (r) => amount(r.amount),
          ),
          'บาท',
          'ค่าใช้จ่าย',
        );
      },
    ]);
  if (include('profit'))
    cards.push([
      'โครงการที่มีกำไรขั้นต้นสูงสุด',
      '10 อันดับ · ยอดวางบิลก่อน VAT หักต้นทุนใบสั่งซื้อ ค่านำเข้า และค่าใช้จ่ายโครงการ',
      async () => {
        const rows = await env.rows(
          'erp_project_summary',
          'code,name,invoiced,po_cost,import_cost,expense_cost,po_missing_cost_count',
          null,
          'project_id',
        );
        const pairs = rows
          .filter((r) => !Number(r.po_missing_cost_count))
          .map((r) => [
            r.code + ' · ' + r.name,
            (Math.round(r.invoiced * 100) -
              Math.round(r.po_cost * 100) -
              Math.round(r.import_cost * 100) -
              Math.round(r.expense_cost * 100)) /
              100,
          ]);
        return ranked(
          pairs.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'th')).slice(0, 10),
          'บาท',
          'กำไรขั้นต้น',
        );
      },
    ]);
  if (include('aging'))
    cards.push([
      'อายุลูกหนี้ค้างชำระ',
      'ยอดคงเหลือหลังหักยอดชำระ นับตามวันครบกำหนด',
      async () => aging(await invoices(env, ctx.part || 'all'), env.today),
    ]);
  return mount(host, cards);
}
