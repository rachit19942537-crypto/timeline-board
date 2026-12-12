import test from 'node:test';
import assert from 'node:assert/strict';
import { duplicateCheck, invoiceTotal, relatedSales, splitIncludedVat } from './sales-pending-data.js';

test('flag the same invoice number or the same job and exact gross amount', () => {
  const check = duplicateCheck([{invoice_no:' TEST-01 ',job_no:'A99',amount_total:'92.1200'},
    {invoice_no:null,job_no:null,amount_total:null}]);
  assert.ok(check({invoice_no:'test-01'}));
  assert.ok(check({job_no:'a99',total:92.12}));
  assert.equal(check({job_no:'A99',total:'92.121'}),false);
  assert.equal(check({}),false);
});
test('confirmation total adds stored invoice totals to the cent', () => {
  assert.equal(invoiceTotal([{total:'101.10'},{total:'99.91'}]),'201.01');
  assert.equal(invoiceTotal([]),'0');
});

test('show candidate rows only for the same invoice or job within one baht', () => {
  const rows=[{invoice_no:'A-01',job_no:' X Y ',amount_total:'107.25'}, {job_no:'XY',amount_total:null}];
  const match=relatedSales(rows);
  assert.deepEqual(match({job_no:'x y',total:'108.25'}),[rows[0]]);
  assert.deepEqual(match({job_no:'XY',total:'108.26'}),[]);
  assert.deepEqual(match({invoice_no:'a-01',job_no:'XY',total:107}),[rows[0]]);
});
test('opt-in VAT split rounds once and preserves the gross amount',()=>{
  assert.deepEqual(splitIncludedVat('107.01'),{amount_before_vat:'100.01',vat:'7.00'});
  assert.throws(()=>splitIncludedVat(''));
});
