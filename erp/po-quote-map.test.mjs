import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  normaliseVendorName, matchVendors, classifyCurrency, mapQuoteItems, planQuoteFill, rowsHaveContent, lineSatang,
} from './po-quote-map.js';

const vendors = [
  { id: 'a', name: 'บริษัท สมมติ จำกัด' },
  { id: 'b', name: 'บจก. สมมติ' },
  { id: 'c', name: 'ห้างอื่น' },
  { id: 'd', name: 'Acme Supply Co., Ltd.' },
];

test('vendor names ignore company words, spaces and case', () => {
  assert.equal(normaliseVendorName('บริษัท สมมติ จำกัด'), normaliseVendorName('บจก. สมมติ'));
  assert.equal(normaliseVendorName('Acme Supply Co., Ltd.'), normaliseVendorName('acme   supply'));
  assert.notEqual(normaliseVendorName('ห้างอื่น'), normaliseVendorName('สมมติ'));
  assert.equal(matchVendors('ACME SUPPLY', vendors).status, 'one');
  assert.equal(matchVendors('ACME SUPPLY', vendors).matches[0].id, 'd');
  const several = matchVendors('สมมติ', vendors);
  assert.equal(several.status, 'several');
  assert.equal(several.matches.length, 2);
  assert.equal(matchVendors('ไม่มีชื่อนี้', vendors).status, 'none');
  assert.equal(matchVendors('', vendors).status, 'none');
});

test('currency stays on the form that can hold it and never invents a rate', () => {
  assert.deepEqual(classifyCurrency('baht'), { kind: 'domestic', code: 'THB' });
  assert.equal(classifyCurrency('jpy').kind, 'foreign');
  const domesticForeign = planQuoteFill({ fields: { currency: 'USD', supplier: 'ไม่มีชื่อนี้', items: [] }, formType: 'domestic', vendors });
  assert.equal(domesticForeign.applyCurrency, null);
  assert.match(domesticForeign.notes.join(' '), /สั่งซื้อต่างประเทศ/);
  const imported = planQuoteFill({ fields: { currency: 'USD', supplier: 'Acme Supply', items: [] }, formType: 'import', vendors });
  assert.equal(imported.applyCurrency, 'USD');
  assert.equal(imported.match.status, 'one');
  assert.equal('exchangeRate' in imported, false);
  const bahtOnImport = planQuoteFill({ fields: { currency: 'THB', items: [] }, formType: 'import', vendors });
  assert.equal(bahtOnImport.applyCurrency, null);
  assert.match(bahtOnImport.notes.join(' '), /ในประเทศ/);
  const home = planQuoteFill({ fields: { currency: 'บาท' }, formType: 'domestic', vendors });
  assert.equal(home.applyCurrency, 'THB');
});

test('line totals that disagree are flagged and the unit price is kept', () => {
  const clash = mapQuoteItems([{ name: 'สายสมมติ', qty: 2, unitPrice: 50, lineTotal: 90 }]);
  assert.equal(clash.lines[0].unit_price, 50);
  assert.equal(clash.lines[0].qty, 2);
  assert.ok(clash.lines[0].review.includes('ยอดบรรทัดไม่เท่ากับจำนวน×ราคา'));
  const same = mapQuoteItems([{ name: 'สายสมมติ', qty: 2, unitPrice: 50, lineTotal: 100 }]);
  assert.equal(same.lines[0].review.length, 0);
  assert.equal(lineSatang(2, 50), 10000n);
  const onlyTotal = mapQuoteItems([{ name: 'ไม่มีราคาต่อหน่วย', qty: 2, lineTotal: 80 }]);
  assert.equal(onlyTotal.lines[0].unit_price, '');
  assert.ok(onlyTotal.lines[0].review.includes('มีแต่ยอดบรรทัด ไม่ได้ใส่ราคาต่อหน่วย'));
});

test('empty items and a full page of 30 lines', () => {
  assert.equal(mapQuoteItems([]).lines.length, 0);
  assert.equal(mapQuoteItems(null).lines.length, 0);
  const many = mapQuoteItems(Array.from({ length: 30 }, (_, i) => ({ name: 'รายการ ' + (i + 1), qty: 1, unitPrice: 10, lineTotal: 10 })));
  assert.equal(many.lines.length, 30);
  assert.equal(many.notes.length, 0);
  const over = mapQuoteItems(Array.from({ length: 301 }, (_, i) => ({ name: 'รายการ ' + i, qty: 1, unitPrice: 1 })));
  assert.equal(over.lines.length, 300);
  assert.equal(over.notes.length, 1);
});

test('a blank starter row is not treated as existing lines', () => {
  assert.equal(rowsHaveContent([{ description: '', qty: 1, unit: 'ชุด', unit_price: '' }]), false);
  assert.equal(rowsHaveContent([{ description: 'มีแล้ว', qty: 1, unit_price: '' }]), true);
});

test('the purchase-order screens show the button only for writers', async () => {
  const [screen, ui] = await Promise.all([
    readFile(new URL('./modules/quotation-purchase.js', import.meta.url), 'utf8'),
    readFile(new URL('./po-quote-ui.js', import.meta.url), 'utf8'),
  ]);
  assert.match(screen, /poQuoteAssist\(\{/);
  assert.match(screen, /canWrite: can\('write'\)/);
  assert.match(ui, /if \(!api\?\.canWrite\) return null/);
  assert.match(ui, /🤖 แนบใบเสนอราคาผู้ขาย ให้ AI กรอก/);
  assert.match(ui, /AI กำลังอ่านเอกสาร…/);
  assert.match(ui, /แทนที่รายการเดิม/);
  assert.match(ui, /เพิ่มต่อท้าย/);
  assert.match(ui, /คืนค่าก่อน AI กรอก/);
  assert.doesNotMatch(ui, /innerHTML/);
});
