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

test('invoice or single close instalment flags likely, with every row of the job for comparison',()=>{
  const rows=[{invoice_no:'A-01',job_no:' X Y ',amount_total:'107.25'},{job_no:'XY',amount_total:null}];
  const match=relatedSales(rows);
  const direct=match({job_no:'x y',total:'108.25'});
  assert.equal(direct.level,'likely');assert.deepEqual(direct.rows,rows);
  assert.equal(match({invoice_no:'a-01'}).level,'likely');
  assert.equal(match({job_no:'XY',total:'108.26'}).level,'possible');
  assert.equal(match({job_no:'XY',total:'108.26'}).difference,null);
  assert.equal(match({}).level,'none');
});
test('signed instalments compared at source precision and threshold includes exactly one baht',()=>{
  const match=relatedSales(['50.123','80.877','-11.00'].map(amount_total=>({job_no:'TEST-A',amount_total})));
  const split=match({job_no:'TEST-A',total:'119'});
  assert.equal(split.level,'likely');assert.equal(split.sum,'120.000');
  assert.equal(split.rows.length,3);assert.equal(split.reason,'ยอดรวมทุกงวดตรงกับต้นทาง');
  for (const [total,diff] of [['118.999','1.001'],['121.001','-1.001']]) {
    const result=match({job_no:'test-a',total});
    assert.equal(result.level,'possible');assert.equal(result.difference,diff);
  }
});
test('company/year fallback is review only and requires all three fields on a project without a job',()=>{
  const match=relatedSales([{company_code:'SEI',bill_year_be:2569,amount_total:200}]);
  const project={source:'project',bill_year_be:2569,company_code:' sei ',total:'199.00'};
  assert.equal(match(project).reason,'ยอดและปีตรงกับรายการเดิม');assert.equal(match(project).level,'possible');
  for (const change of [{source:'income'},{job_no:'OTHER'},{bill_year_be:2568},{company_code:''},{total:null},{total:'198.99'}])
    assert.equal(match({...project,...change}).level,'none');
});
test('opt-in VAT split rounds once and preserves the gross amount',()=>{
  assert.deepEqual(splitIncludedVat('107.01'),{amount_before_vat:'100.01',vat:'7.00'});
  assert.throws(()=>splitIncludedVat(''));
});
