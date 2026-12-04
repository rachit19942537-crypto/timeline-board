import { context, quotes, companies, monthly, amount, one, mount } from '../chart-data.js';

export async function render(host, ctx = {}) {
  const env = context(ctx),
    cards = [],
    include = (part) => !ctx.part || ctx.part === part;
  const rows = () => quotes(env, 'request_id');
  if (include('month')) {
    cards.push(
      [
        'มูลค่าใบเสนอราคารายเดือน',
        '12 เดือนล่าสุด · รวม VAT แยกตามบริษัท',
        async () => monthly(await rows(), env, await companies(env), (r) => amount(r.total), 'บาท'),
      ],
      [
        'จำนวนใบเสนอราคารายเดือน',
        '12 เดือนล่าสุด · แยกตามบริษัทผู้ออกเอกสาร',
        async () => monthly(await rows(), env, await companies(env), () => 1, 'ใบ', 'line'),
      ],
    );
  }
  if (include('funnel'))
    cards.push([
      'ใบเสนอราคาตามขั้นตอน',
      'จำนวนที่อยู่ในแต่ละขั้นตอนขณะนี้ · รวมการส่งทาง LINE ในขั้นส่งลูกค้าแล้ว',
      async () => {
        const data = await rows(),
          groups = [['draft'], ['ready'], ['sent', 'sent_line']];
        const values = groups.map((keys) => data.filter((r) => keys.includes(r.status)).length);
        return values.some(Boolean)
          ? one('horizontal', 'ใบ', 'จำนวนใบเสนอราคา', ['ฉบับร่าง', 'พร้อมส่ง', 'ส่งลูกค้าแล้ว'], values)
          : null;
      },
    ]);
  if (include('requests'))
    cards.push([
      'สถานะคำขอใบเสนอราคา',
      'คำขอที่มีเพียงฉบับร่างอยู่ระหว่างดำเนินการ',
      async () => {
        const [data, linked] = await Promise.all([env.rows('erp_quotation_requests', 'done,status'), rows()]);
        const drafts = new Set(),
          finished = new Set();
        for (const q of linked)
          if (q.request_id) (q.status === 'draft' ? drafts : finished).add(q.request_id);
        const counts = [0, 0, 0];
        for (const r of data) {
          if (r.done || finished.has(r.id) || r.status === 'ทำแล้ว') counts[2]++;
          else if (!r.status && !drafts.has(r.id)) counts[0]++;
          else counts[1]++;
        }
        return data.length
          ? one('donut', 'คำขอ', 'จำนวนคำขอ', ['รอทำ', 'อยู่ระหว่างดำเนินการ', 'ทำแล้ว'], counts)
          : null;
      },
    ]);
  return mount(host, cards);
}
