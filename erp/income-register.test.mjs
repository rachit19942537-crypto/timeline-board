import test from 'node:test';
import assert from 'node:assert/strict';
import {incomeCents,decimalBaht,fiscalParts,paymentStatus,incomeStatuses} from './income-register-data.js';
import {prepare,importSql} from '../tools/import-income-register.mjs';
import {routeAllowed} from './nav.js';

const first=['69.0','SEI','กรมสมมติ\n','','งานสมมติ','1.8871678E7','','ยังไม่ได้รับเงิน','JS69901','','','1.0',''];
const second=['68 กองทุน','BDS','ตัวอย่าง','','งานงวดสอง','1019200','125.25','ยังไม่ครบ','JS69901','12345.0','27/4/69','2.0',''];
test('money preserves scientific and ordinary notation exactly',()=>{
  assert.equal(decimalBaht(incomeCents('1.8871678E7')),'18871678.00');
  assert.equal(incomeCents('1e-2'),1n); assert.equal(incomeCents('1.2300'),123n);
  for(const v of ['1e-3','NaN','-1','1e999','1.2.3'])assert.throws(()=>incomeCents(v));
});
test('fiscal label keeps the independent budget source',()=>{
  assert.deepEqual(fiscalParts(' 69 เหลือจ่าย '),{fiscal_year:2569,budget_source:'เหลือจ่าย'});
  assert.equal(fiscalParts('68.0').fiscal_year,2568);
  assert.equal(fiscalParts('2569').fiscal_year,2569);
  assert.equal(fiscalParts('ไม่ระบุ').fiscal_year,null);
});
test('sheet row is the identity; raw cells and tab spaces survive',()=>{
  const input={'รายรับ 69':[[1,'ปี','บริษัท'],[2,...first],[3,...second],[4,'','','','','','','','ยังไม่ได้รับเงิน']],
    ' รายรับ 70':[['2',...first]]};
  const batch=prepare(input);
  assert.deepEqual(batch.rows.map(r=>r.source_ref),['รายรับ 69:2','รายรับ 69:3',' รายรับ 70:2']);
  assert.deepEqual(batch.report[0],{tab:'รายรับ 69',listed:3,planned:2,skipped:1,invalid:0,total:'19890878.00',received:'125.25'});
  assert.deepEqual(batch.rows[0].source_cells,first);
  assert.equal(batch.rows[0].agency,'กรมสมมติ\n');assert.equal(batch.rows[1].tax_invoice_text,'12345.0');
  assert.equal(prepare(input,[' รายรับ 70']).rows.length,1);
});
test('invalid code, status or duplicate source row refuses the entire SQL',()=>{
  for(const rows of [[[2,...first],[2,...second]],[[2,...first.with(1,'ZZ')]],[[2,...first.with(7,'unknown')]]]){
    const batch=prepare({tab:rows});assert.equal(batch.report[0].invalid,1);assert.throws(()=>importSql(batch));
  }
});
test('payment status and menu restrictions',()=>{
  assert.deepEqual([0n,1n,100n,101n].map(n=>paymentStatus(100n,n)),[...incomeStatuses,incomeStatuses[2]]);
  assert.equal(paymentStatus(null,5n),incomeStatuses[1]);
  const p={role:'viewer',menu_groups:['finance']};
  assert.equal(routeAllowed(p,'finance/income-register'),true);
  assert.equal(routeAllowed({...p,menu_hidden:['finance/income-register']},'finance/income-register'),false);
});
