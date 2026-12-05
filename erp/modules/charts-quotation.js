import { context, quotes, quoted, companies, monthly, amount, one, mount, requestsForYear } from '../chart-data.js';
import { summary } from '../charts.js';

export async function render(host, ctx = {}) {
  const env = context(ctx),
    cards = [],
    include = (part) => !ctx.part || ctx.part === part;
  const rows = () => quotes(env, 'request_id');
  // value and count charts follow the shared definition; drafts are named beside the total, not added to it
  const issued = async (value, unit, type) => {
    const all = await rows(), drafts = all.filter((r) => r.status === 'draft').length;
    const spec = monthly(all.filter(quoted), env, await companies(env), value, unit, type, { companyIdentity: true });
    if (spec && drafts) spec.say = summary(spec) + ' · ฉบับร่าง ' + drafts + ' ใบ (ไม่นับรวม)';
    return spec;
  };
  if (include('month')) {
    cards.push(
      [
        'มูลค่าใบเสนอราคารายเดือน',
        'ตามปีเอกสารที่เลือก · รวม VAT · ไม่นับฉบับร่างและที่ยกเลิก · แยกตามบริษัท',
        async () => issued((r) => amount(r.total), 'บาท'),
      ],
      [
        'จำนวนใบเสนอราคารายเดือน',
        'ตามปีเอกสารที่เลือก · ไม่นับฉบับร่างและที่ยกเลิก · แยกตามบริษัทผู้ออกเอกสาร',
        async () => issued(() => 1, 'ใบ', 'line'),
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
        if (!values.some(Boolean)) return null;
        const spec = one('horizontal', 'ใบ', 'จำนวนใบเสนอราคา', ['ฉบับร่าง', 'เสร็จเรียบร้อย', 'ส่งลูกค้าแล้ว'], values);
        // the total covers these three steps only: say so, and name the documents that already left them
        const done = [['won', 'ได้รับงาน'], ['lost', 'ไม่ได้งาน'], ['cancelled', 'ยกเลิก']]
          .map(([key, name]) => [name, data.filter((r) => r.status === key).length]).filter(([, n]) => n);
        const rest = data.length - values.reduce((a, b) => a + b, 0);
        spec.say = 'ทั้ง 3 ขั้นตอนนี้' + summary(spec) +
          (rest ? ` · อีก ${rest.toLocaleString('en-US')} ใบจบขั้นตอนแล้ว ไม่อยู่ในกราฟ` + (done.length ? ` (${done.map(([name, n]) => name + ' ' + n).join(' · ')})` : '') : '');
        return spec;
      },
    ]);
  if (include('requests'))
    cards.push([
      'สถานะคำขอใบเสนอราคา',
      'แยกปีตามใบเสนอราคา · คำขอที่ยังไม่มีเอกสารอยู่ในปีไม่ระบุ',
      async () => {
        const [data, linked] = await Promise.all([env.rows('erp_quotation_requests', 'done,status'), rows()]);
        const drafts = new Set(),
          finished = new Set();
        for (const q of linked)
          if (q.request_id) (q.status === 'draft' ? drafts : finished).add(q.request_id);
        const counts = [0, 0, 0];
        const selected=await requestsForYear(data,linked,env.year,env.db);
        for (const r of selected) {
          if (r.done || finished.has(r.id) || r.status === 'ทำแล้ว') counts[2]++;
          else if (!r.status && !drafts.has(r.id)) counts[0]++;
          else counts[1]++;
        }
        return selected.length
          ? one('donut', 'คำขอ', 'จำนวนคำขอ', ['รอทำ', 'อยู่ระหว่างดำเนินการ', 'ทำแล้ว'], counts)
          : null;
      },
    ]);
  return mount(host, cards);
}
