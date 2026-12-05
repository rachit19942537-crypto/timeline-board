import {typeNames} from '../purchase-type.js';
import {
  context,
  orders,
  companies,
  monthly,
  poBaht,
  dayAge,
  byName,
  mount,
} from '../chart-data.js';

export async function render(host, ctx = {}) {
  const env = context(ctx),
    cards = [],
    include = (part) => !ctx.part || ctx.part === part;
  const rows = () =>
    orders(
      env,
      'purchase_type,company_id,doc_date,status,total,currency,exchange_rate,supplier_id,party:form_data->>vendorName,supplier:erp_suppliers(name)',
    );
  if (include('month')) for(const [type,label] of Object.entries(typeNames))
    cards.push([
      'มูลค่าใบสั่งซื้อรายเดือน · '+label,
      'ตามปีเอกสารที่เลือก · แยกตามบริษัท แปลงเป็นบาทตามอัตราในใบสั่งซื้อ',
      async () => monthly((await rows()).filter(r=>r.purchase_type===type), env, await companies(env), poBaht, 'บาท', 'stacked', { companyIdentity: true }),
    ]);
  if (include('supplier'))
    cards.push([
      'ผู้ขายที่มีมูลค่าใบสั่งซื้อสูงสุด',
      '5 อันดับทุกสถานะ · แปลงเป็นบาทตามอัตราแลกเปลี่ยนในใบสั่งซื้อ',
      async () => {
        const data = await rows(),
          key = (r) => r.supplier_id || r.party || r.supplier?.name || 'ไม่ระบุ';
        const names = new Map(data.map((r) => [key(r), r.party || r.supplier?.name || 'ไม่ระบุ']));
        const keys=byName(data,key,poBaht).slice(0,5).map(([k])=>k);
        if(!keys.length)return null;
        // A ranking reads best as plain rows with the full vendor name; the kind of purchase is said in words under the amount.
        const totals = new Map(byName(data, key, poBaht));
        const kinds = new Map();
        for (const r of data) if (poBaht(r) != null) (kinds.get(key(r)) || kinds.set(key(r), new Set()).get(key(r))).add(r.purchase_type);
        return {
          type: 'horizontal', unit: 'บาท', labels: keys.map((k) => names.get(k)),
          series: [{ name: 'มูลค่าใบสั่งซื้อ', values: keys.map((k) => totals.get(k) || 0) }],
          notes: keys.map((k) => { const set = kinds.get(k) || new Set(); return set.size > 1 ? 'ในประเทศและนำเข้า' : typeNames[[...set][0]] || ''; }),
        };
      },
    ]);
  if (include('waiting'))
    cards.push([
      'ใบสั่งซื้อที่ยังรอของ',
      'จำนวนใบที่ยังรับของไม่ครบ นับจากวันที่ออกเอกสาร',
      async () => {
        const counts = {domestic:Array(5).fill(0),import:Array(5).fill(0)},
          labels = ['ไม่เกิน 7 วัน', '8–30 วัน', '31–60 วัน', 'เกิน 60 วัน', 'ไม่ระบุวันที่'];
        for (const r of await rows())
          if (['issued', 'sent', 'ordered', 'partial'].includes(r.status)) {
            const age = dayAge(env.today, r.doc_date);
            counts[r.purchase_type][!Number.isFinite(age) ? 4 : age <= 7 ? 0 : age <= 30 ? 1 : age <= 60 ? 2 : 3]++;
          }
        return Object.values(counts).flat().some(Boolean)?{type:'stacked',unit:'ใบ',labels,series:Object.entries(typeNames).map(([type,name])=>({name,pattern:type==='import'?'stripe':undefined,values:counts[type]}))}:null;
      },
    ]);
  return mount(host, cards);
}
