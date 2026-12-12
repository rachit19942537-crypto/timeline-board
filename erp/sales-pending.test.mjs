import test from 'node:test';
import assert from 'node:assert/strict';
import { duplicateCheck, invoiceTotal } from './sales-pending-data.js';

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
