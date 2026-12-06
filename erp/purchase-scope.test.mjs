import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesPurchaseScope, purchaseHref, purchaseScope, purchaseBookmark } from './purchase-scope.js';

const today = '2026-12-06';
const row = (currency, total, exchange_rate, extra = {}) => ({currency,total,exchange_rate,status:'sent',
  doc_date:'2026-12-01',company_id:3,form_data:{vendorName:'A/B & C'},...extra});
const orders = [row('USD',1.01,33.5),row('EUR',5.25,null), row('THB',11,null,{status:'received'}),
  row('EUR',7.50,0,{company_id:2}),row('EUR',null,38),row('USD',10,31,{doc_date:null})];
test('drill-downs apply the same company, month, currency, status, supplier and valuation rules', () => {
  const select = scope => orders.filter(row=>matchesPurchaseScope(row,scope,today));
  assert.equal(select({basis:'rate',company:'3'}).length,1); assert.equal(select({basis:'amount'}).length,1);
  assert.equal(select({basis:'known',month:'unknown'}).length,1);
  assert.equal(select({supplier:'A/B & C',basis:'known',month:'12'}).length,2);
  assert.equal(select({status:'received',currency:'THB'}).length,1);
  assert.equal(select({age:'0',waiting:'1'}).length,4); assert.equal(select({age:'4',waiting:'1'}).length,1);
  const scope={company:'3',supplier:'A/B & C',month:'12',basis:'known'};
  const url=purchaseHref('import','all',scope);
  assert.deepEqual(purchaseScope(url.split('/').slice(3,-2).map(decodeURIComponent)),scope);
});

test('old type-specific bookmarks retain their filter and open the corresponding sidebar group',()=>{
  for(const [old,current] of [
    [['create','import'],['import-create']],[['create','domestic'],['create']],
    [['history-overview','2569','SEI','import'],['import-history-overview','2569','SEI','import']],
    [['history','doc','id','find','kind=import&buyer=SEI'],['import-history','doc','id','find','kind=import&buyer=SEI']],
    [['history-overview','all','all','all'],['history-overview','all','all','all']],
    [['receive','waiting','year','all'],['receive','waiting','year','all']]
  ]) assert.deepEqual(purchaseBookmark(['quotation-purchase',...old]),['quotation-purchase',...current]);
});
