// Integration stub for the quotation workflow. The print module owns this export.
import { fmt, h } from './core.js';

export async function renderQuotationPreview(host, { company, document: quote, items, provisional }) {
  const info = quote.form_data || {};
  host.replaceChildren(
    h('article', { class: 'qw-proof' },
      h('h3', null, company.name || company.code), h('h2', null, 'ใบเสนอราคา'),
      h('p', null, quote.doc_no || 'เลขที่อัตโนมัติ', ' · ', fmt.date(quote.doc_date)),
      provisional ? h('small', null, 'เลขที่อัตโนมัติจะยืนยันเมื่อบันทึก') : null,
      h('p', null, info.customer || '—', h('br'), info.address || ''),
      h('strong', null, quote.title || ''),
      ...items.map(line => h('p', null, line.description, ' · ', line.qty ?? '—', ' ', line.unit || '', ' × ', fmt.money(line.unit_price))),
      h('p', null, 'ก่อน VAT ', fmt.money(quote.subtotal), ' · VAT ', fmt.money(quote.vat_amount)),
      h('strong', null, 'ยอดสุทธิ ', fmt.money(quote.total), ' บาท')
    )
  );
}
