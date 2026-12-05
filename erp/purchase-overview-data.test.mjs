import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesPurchaseScope, purchaseHref, purchaseScope, purchaseSummary } from './purchase-overview-data.js';

const today = '2026-12-06';
const row = (currency, total, exchange_rate, extra = {}) => ({currency,total,exchange_rate,status:'sent',
  doc_date:'2026-12-01',company_id:3,form_data:{vendorName:'A/B & C'},...extra});
const orders = [row('USD',1.01,33.5),row('EUR',5.25,null), row('THB',11,null,{status:'received'}),
  row('EUR',7.50,0,{company_id:2}),row('EUR',null,38),row('USD',10,31,{doc_date:null})];
test('original amounts stay separate, unknown amounts/rates and rounding per PO reconcile', () => {
  const s = purchaseSummary(orders,today);
  assert.deepEqual(s.currencies,[['EUR',{sum:1275,count:3,valued:2}],['THB',{sum:1100,count:1,valued:1}],['USD',{sum:1101,count:2,valued:2}]]);
  assert.equal(s.baht,35484); assert.equal(s.valued,3); assert.equal(s.noRate,2); assert.equal(s.noTotal,1);
  assert.equal(s.waiting,5); assert.equal(s.waitValued,2); assert.equal(s.waitBaht,34384);
  assert.equal(s.monthly.reduce((n,[,v])=>n+v.sum,0),s.baht);
  assert.equal(s.suppliers[0].sum,s.baht); assert.deepEqual(s.ages,[4,0,0,0,1]);
});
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
test('unknown FX never becomes zero baht or a made-up 1:1, zero amount at a valid rate is valued',()=>{
  const s=purchaseSummary([row('EUR',5,undefined),row('EUR',0,'1'),row('EUR',1,-1)],today);
  assert.equal(s.baht,0); assert.equal(s.valued,1); assert.equal(s.noRate,2);
  assert.equal(purchaseSummary([],today).count,0);
});
