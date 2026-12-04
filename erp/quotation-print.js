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

/** Integration stub. The print module replaces this export with the issuer's PO form. */
export async function renderPurchaseOrderPreview(host, { company, document: po, items, provisional }) {
  const info = po.form_data || {};
  host.replaceChildren(h('article', {class: 'qp-proof'},
    h('h3', null, company.name || company.code), h('h2', null, 'ใบสั่งซื้อ'),
    h('p', null, po.doc_no, ' · ', fmt.date(po.doc_date)),
    provisional ? h('small', null, 'เลขที่อัตโนมัติจะยืนยันเมื่อบันทึก') : null,
    h('p', null, info.vendorName || '—', h('br'), info.vendorAddress || ''),
    ...items.map(i => h('p', null, i.description, ' · ', i.qty, ' ', i.unit, ' × ', fmt.money(i.unit_price))),
    h('strong', null, 'จำนวนเงินทั้งสิ้น ', po.total == null ? '—' : fmt.money(po.total), ' ', po.currency)
  ));
}
