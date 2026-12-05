import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { prepare, makeSQL, sourceDate } from '../tools/import-purchase-history.mjs';
import { allowedTools, createTools } from '../supabase/functions/erp-chat/tools.js';

const order={year:2564,buyer:'PC',po:'',date:'',vendor:"บริษัท O'Brien",sub:97,vat:null,
  withheld:null,discount:null,net:120.11,job:'',lines:[['สินค้า',null,'ชุด',null,45]]};
test('decimal reconciliation, original lines and missing numbers survive reordering',()=>{
  const b={...order,date:'31/02/2564',net:0.02};
  const a=prepare([order,b]); const reverse=prepare([b,order]);
  assert.deepEqual(a.records.map(r=>r.source_ref),reverse.records.map(r=>r.source_ref).reverse());
  assert.equal(prepare([{...order,sub:100,job:'edited',lines:[]}]).records[0].source_ref,a.records[0].source_ref);
  assert.equal(a.report.totals[0].knownNet,'120.13');
  assert.equal(a.records[0].po,null);assert.equal(a.records[1].source_date,b.date);
  assert.equal(a.records[1].doc_date,null);assert.equal(a.records[0].vat,null);
  assert.deepEqual(a.records[0].lines,order.lines);
  assert.equal(sourceDate('29/02/2563'),'2020-02-29');
  assert.equal(prepare([{...order,net:null}]).report.totals[0].knownNet,null);
  assert.match(makeSQL(a),/where dest.edited_at is null/);
  assert.ok(!makeSQL(a).includes(order.vendor));
});
test('ambiguous identity and invalid inputs stop SQL output; explicit references distinguish genuine duplicates',()=>{
  const invalid=prepare([order,order,{...order,net:'123'}]);
  assert.equal(invalid.report.skipped.length,2);assert.throws(()=>makeSQL(invalid));
  assert.equal(prepare([order,{...order,source_ref:'archive:2'}]).report.imported,2);
});
test('masked report matches source counts and every group total',t=>{
  const fixture=new URL('../../../ref/legacy-dashboards/purchase-history/purchases-masked.json',import.meta.url);
  if(!fs.existsSync(fixture))return t.skip('external masked file unavailable');
  const input=JSON.parse(fs.readFileSync(fixture,'utf8'));
  const {report}=prepare(input);
  assert.deepEqual([report.read,report.imported,report.lines,report.vendors,report.skipped.length],[1743,1743,3660,923,0]);
  assert.equal(report.warnings.filter(w=>w.reason==='missing net').length,213);
  assert.equal(report.warnings.filter(w=>w.reason==='missing PO number').length,8);
  assert.equal(report.warnings.filter(w=>w.reason==='missing date').length,158);
  assert.equal(report.warnings.filter(w=>w.reason.includes('differs')).length,27);
  for(const group of report.totals){
    const src=input.filter(r=>r.year===group.year && r.buyer===group.buyer);
    assert.equal(src.length,group.orders);
    const known = src.filter(r=>r.net!==null);
    assert.equal(known.length ? known.reduce((sum,r)=>sum+r.net,0).toFixed(2) : null,group.knownNet);
  }
});
test('chat archive access follows the domestic menu and caps the response',async()=>{
  const viewer={active:true,role:'viewer',menu_groups:['purchase'],menu_hidden:[]};
  assert.ok(allowedTools(viewer).some(t=>t.name==='search_purchase_history'));
  assert.ok(!allowedTools({...viewer,menu_hidden:['quotation-purchase/domestic']}).some(t=>t.name==='search_purchase_history'));
  let called;
  const run=createTools({user:viewer,today:'2026-12-06',read:async(table,cols,filter,key,limit)=>{
    called=[table,limit];const q={eq(k,v){assert.deepEqual([k,v],['report_year',2564]);return q;}};filter(q);return [];
  }}).run;
  await run('search_purchase_history',{year:2564});assert.deepEqual(called,['erp_purchase_history',50]);
});
