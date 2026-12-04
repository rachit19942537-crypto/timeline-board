import {
  context,
  orders,
  companies,
  monthly,
  poBaht,
  dayAge,
  one,
  byName,
  ranked,
  mount,
} from '../chart-data.js';

export async function render(host, ctx = {}) {
  const env = context(ctx),
    cards = [],
    include = (part) => !ctx.part || ctx.part === part;
  const rows = () =>
    orders(
      env,
      'company_id,doc_date,status,total,currency,exchange_rate,supplier_id,party:form_data->>vendorName,supplier:erp_suppliers(name)',
    );
  if (include('month'))
    cards.push([
      'มูลค่าใบสั่งซื้อรายเดือน',
      '12 เดือนล่าสุด · แปลงสกุลเงินเป็นบาทตามอัตราแลกเปลี่ยนในใบสั่งซื้อ',
      async () => monthly(await rows(), env, await companies(env), poBaht, 'บาท'),
    ]);
  if (include('supplier'))
    cards.push([
      'ผู้ขายที่มีมูลค่าใบสั่งซื้อสูงสุด',
      '5 อันดับทุกสถานะ · แปลงเป็นบาทตามอัตราแลกเปลี่ยนในใบสั่งซื้อ',
      async () => {
        const data = await rows(),
          key = (r) => r.supplier_id || r.party || r.supplier?.name || 'ไม่ระบุ';
        const names = new Map(data.map((r) => [key(r), r.party || r.supplier?.name || 'ไม่ระบุ']));
        return ranked(
          byName(data, key, poBaht)
            .slice(0, 5)
            .map(([k, v]) => [names.get(k), v]),
        );
      },
    ]);
  if (include('waiting'))
    cards.push([
      'ใบสั่งซื้อที่ยังรอของ',
      'จำนวนใบที่ยังรับของไม่ครบ นับจากวันที่ออกเอกสาร',
      async () => {
        const counts = [0, 0, 0, 0, 0],
          labels = ['ไม่เกิน 7 วัน', '8–30 วัน', '31–60 วัน', 'เกิน 60 วัน', 'ไม่ระบุวันที่'];
        for (const r of await rows())
          if (['issued', 'sent', 'ordered', 'partial'].includes(r.status)) {
            const age = dayAge(env.today, r.doc_date);
            counts[!Number.isFinite(age) ? 4 : age <= 7 ? 0 : age <= 30 ? 1 : age <= 60 ? 2 : 3]++;
          }
        return counts.some(Boolean) ? one('horizontal', 'ใบ', 'จำนวนใบสั่งซื้อ', labels, counts) : null;
      },
    ]);
  return mount(host, cards);
}
