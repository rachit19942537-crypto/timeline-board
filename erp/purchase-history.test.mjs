import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { prepare, makeSQL, sourceDate } from '../tools/import-purchase-history.mjs';
import { allowedTools, createTools } from '../supabase/functions/erp-chat/tools.js';
import { buildMenu, menuCatalog, routeAllowed, routeInfo } from './nav.js';
import { filterHistory, historyHref, historyQuery, overviewHref, overviewScope, yearCompare, share, highest, monthSeries, completeness,
  HISTORY_ROUTE, HISTORY_OVERVIEW_ROUTE } from './purchase-history-data.js';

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
test('chat archive access follows the history menu and caps the response',async()=>{
  const viewer={active:true,role:'viewer',menu_groups:['purchase'],menu_hidden:[]};
  assert.ok(allowedTools(viewer).some(t=>t.name==='search_purchase_history'));
  assert.ok(!allowedTools({...viewer,menu_hidden:['quotation-purchase/history']}).some(t=>t.name==='search_purchase_history'));
  assert.ok(allowedTools({...viewer,menu_hidden:['quotation-purchase/domestic']}).some(t=>t.name==='search_purchase_history'));
  let called;
  const run=createTools({user:viewer,today:'2026-12-06',read:async(table,cols,filter,key,limit)=>{
    called=[table,limit];const q={eq(k,v){assert.deepEqual([k,v],['report_year',2564]);return q;}};filter(q);
    return [{id:'11111111-1111-4111-8111-111111111111',po:'P-1',report_year:2564,buyer:'SEI'}];
  }});
  await run.run('search_purchase_history',{year:2564});assert.deepEqual(called,['erp_purchase_history',50]);
  // the answer links to the register's own address, which the same right opens
  assert.deepEqual([...run.refs.values()].map(r=>[r.path,r.label,r.company]),[['quotation-purchase/history/doc/11111111-1111-4111-8111-111111111111','P-1','SEI']]);
});

/* ---- one right for the whole history: overview page, register, detail, old addresses, chat tool ---- */
const staff={active:true,role:'staff',menu_groups:null,menu_hidden:null};
const purchaseMenu=u=>buildMenu(u).find(g=>g.key==='purchase')?.items.map(i=>i.route)||[];
const historyPages=['quotation-purchase/history-overview','quotation-purchase/history-overview/2569/SEI','quotation-purchase/history',
  'quotation-purchase/history/find/year%3D2569','quotation-purchase/history/doc/abc','quotation-purchase/dashboard','quotation-purchase/dashboard/year/2026'];
test('menu: the overview of the purchase history is the first purchase entry, the old overview is gone',()=>{
  assert.equal(purchaseMenu(staff)[0],HISTORY_OVERVIEW_ROUTE);
  assert.ok(purchaseMenu(staff).includes(HISTORY_ROUTE));
  assert.ok(!purchaseMenu(staff).includes('quotation-purchase/dashboard'));
  assert.equal(routeInfo(HISTORY_OVERVIEW_ROUTE).label,'ภาพรวมประวัติการจัดซื้อ');
  // the removed page's address is still a known address and leads to the new page
  assert.deepEqual([routeInfo('quotation-purchase/dashboard').under,routeInfo('quotation-purchase/dashboard').inMenu],[HISTORY_OVERVIEW_ROUTE,false]);
  for(const path of historyPages) assert.equal(routeAllowed(staff,path),true,path);
});
test('one tick: hiding "ประวัติการสั่งซื้อ" hides the overview, the register, the detail, the old address and the chat tool',()=>{
  const off={...staff,menu_hidden:[HISTORY_ROUTE]};
  assert.ok(!purchaseMenu(off).includes(HISTORY_OVERVIEW_ROUTE)); assert.ok(!purchaseMenu(off).includes(HISTORY_ROUTE));
  for(const path of historyPages) assert.equal(routeAllowed(off,path),false,path);
  assert.ok(!allowedTools(off).some(t=>t.name==='search_purchase_history'));
  // nothing else of the purchase menu goes with it
  assert.deepEqual(purchaseMenu(off),purchaseMenu(staff).filter(r=>r!==HISTORY_ROUTE && r!==HISTORY_OVERVIEW_ROUTE));
  assert.ok(allowedTools(off).some(t=>t.name==='search_purchase_orders'));
});
test('one tick: the history no longer follows the domestic list, and the rights dialog offers exactly one tick for it',()=>{
  const noDomestic={...staff,menu_hidden:['quotation-purchase/domestic']};
  for(const path of historyPages) assert.equal(routeAllowed(noDomestic,path),true,path);
  assert.ok(allowedTools(noDomestic).some(t=>t.name==='search_purchase_history'));
  assert.equal(routeAllowed(noDomestic,'quotation-purchase/domestic'),false);
  const ticks=menuCatalog().find(g=>g.key==='purchase').items;
  assert.deepEqual(ticks.filter(i=>/history/.test(i.route)).map(i=>[i.route,i.label]),[[HISTORY_ROUTE,'ประวัติการสั่งซื้อ (ภาพรวมและทะเบียน)']]);
  assert.ok(!ticks.some(i=>i.route==='quotation-purchase/dashboard'));
  // an admin always has it; a viewer may read it; a group without "purchase" never does
  assert.equal(routeAllowed({...staff,role:'admin',menu_groups:[],menu_hidden:[HISTORY_ROUTE]},HISTORY_OVERVIEW_ROUTE),true);
  assert.equal(routeAllowed({...staff,role:'viewer'},HISTORY_OVERVIEW_ROUTE),true);
  assert.equal(routeAllowed({...staff,menu_groups:['finance']},HISTORY_OVERVIEW_ROUTE),false);
});
test('totals of the current purchase orders follow both order lists now that their overview page is gone',()=>{
  const has=u=>allowedTools(u).some(t=>t.name==='purchase_totals');
  assert.ok(has(staff)); assert.ok(has({...staff,menu_hidden:[HISTORY_ROUTE]}));
  assert.ok(!has({...staff,menu_hidden:['quotation-purchase/import']})); assert.ok(!has({...staff,menu_hidden:['quotation-purchase/domestic']}));
});

/* ---- addresses and filters ---- */
test('register address: known filters only, empty values dropped, and it reads back',()=>{
  assert.equal(historyHref(),'#/quotation-purchase/history');
  const href=historyHref({year:2569,buyer:'SEI',vendor_is:'บริษัท ก & ข จำกัด',missing:'',junk:'x',page:null});
  assert.ok(href.startsWith('#/quotation-purchase/history/find/'));
  const back=new URLSearchParams(decodeURIComponent(href.split('/find/')[1]));
  assert.deepEqual(Object.fromEntries(back),{year:'2569',buyer:'SEI',vendor_is:'บริษัท ก & ข จำกัด'});
  assert.equal(historyQuery({item_is:'  สาย 1/2" (10 ม.)  '}).get('item_is'),'สาย 1/2" (10 ม.)');
});
test('overview address: year and buyer, and foreign parameters of the removed page mean everything',()=>{
  assert.equal(overviewHref(),'#/quotation-purchase/history-overview');
  assert.equal(overviewHref(2569,'SEI'),'#/quotation-purchase/history-overview/2569/SEI');
  assert.equal(overviewHref(null,'A/B'),'#/quotation-purchase/history-overview/all/A%2FB');
  assert.deepEqual(overviewScope(['2569','SEI']),{year:2569,buyer:'SEI'});
  assert.deepEqual(overviewScope(['all','A%2FB']),{year:null,buyer:'A/B'});
  assert.deepEqual(overviewScope(['2569']),{year:2569,buyer:''});
  for(const old of [[],['year','2026'],['scope','company','3','year','all'],['2026','SEI'],['x']]) assert.deepEqual(overviewScope(old),{year:null,buyer:''},old.join('/'));
});
test('filters: typed text is "contains", a name from the overview is the whole name, missing data is a null test',()=>{
  const calls=[];
  const q={eq:(...a)=>(calls.push(['eq',...a]),q),ilike:(...a)=>(calls.push(['ilike',...a]),q),filter:(...a)=>(calls.push(['filter',...a]),q),is:(...a)=>(calls.push(['is',...a]),q)};
  filterHistory(q,{year:'2569',buyer:'SEI',vendor:' 50%_x ',vendor_is:' ผู้ขาย1 (สาขา 2) ',item_is:'สินค้า 1.5',missing:'net'});
  assert.deepEqual(calls,[['eq','report_year',2569],['eq','buyer','SEI'],['ilike','vendor','%50\\%\\_x%'],
    ['filter','vendor','match','^\\s*ผู้ขาย1 \\(สาขา 2\\)\\s*$'],['filter','item_names','match','(^|\\n)\\s*สินค้า 1\\.5\\s*(\\n|$)'],['is','net',null]]);
  // the patterns do what they say: the whole vendor name, and one whole line of the item list
  const [,, , vendor]=calls[3], [,, , item]=calls[4];
  assert.ok(new RegExp(vendor).test('  ผู้ขาย1 (สาขา 2) ')); assert.ok(!new RegExp(vendor).test('ผู้ขาย1 (สาขา 2) จำกัด')); assert.ok(!new RegExp(vendor).test('ผู้ขาย10'));
  assert.ok(new RegExp(item).test('สินค้า 9\n สินค้า 1.5 \nสินค้า 2')); assert.ok(!new RegExp(item).test('สินค้า 1.55')); assert.ok(!new RegExp(item).test('สินค้า 1x5'));
  calls.length=0; filterHistory(q,{missing:'date'}); filterHistory(q,{missing:'po'}); filterHistory(q,{missing:'everything'});
  assert.deepEqual(calls,[['is','doc_date',null],['is','po',null]]);
});

/* ---- sums of the overview ---- */
const years=[{year:2567,orders:10,net:1000,no_net:0},{year:2568,orders:8,net:1500,no_net:2},{year:2569,orders:12,net:1200.5,no_net:0}];
test('latest year against the year before; a chosen year; gaps and unknown sums are not compared',()=>{
  const latest=yearCompare(years);
  assert.deepEqual([latest.year,latest.prevYear,latest.comparable,latest.diff,latest.percent,latest.ordersDiff,latest.partial],[2569,2568,true,-299.5,-20,4,true]);
  const chosen=yearCompare(years,2568);
  assert.deepEqual([chosen.year,chosen.diff,chosen.percent,chosen.partial],[2568,500,50,true]);
  assert.equal(yearCompare(years,2567).comparable,false);                       // no report of 2566
  assert.equal(yearCompare([{year:2561,orders:1,net:5,no_net:0},{year:2563,orders:2,net:9,no_net:0}]).comparable,false);  // 2562 has no report
  assert.equal(yearCompare([...years,{year:2570,orders:3,net:null,no_net:3}]).comparable,false);   // nothing known to compare
  assert.equal(yearCompare([{year:2568,orders:1,net:0,no_net:0},{year:2569,orders:1,net:10,no_net:0}]).percent,null);
  assert.equal(yearCompare([]),null);
  assert.deepEqual([yearCompare(years,2575).cur,yearCompare(years,2575).comparable],[null,false]);
  // cents, not floating point noise
  assert.equal(yearCompare([{year:2568,orders:1,net:0.1,no_net:0},{year:2569,orders:1,net:0.3,no_net:0}]).diff,0.2);
});
test('share, highest, months and completeness never treat an unknown amount as zero',()=>{
  assert.equal(share(250,1000),25); assert.equal(share(1,3),33.3); assert.equal(share(5,0),null); assert.equal(share(null,10),null);
  assert.equal(highest(years).year,2568); assert.equal(highest([{net:null},{net:null}]),null); assert.equal(highest([]),null);
  assert.equal(highest([{name:'a',amount:null},{name:'b',amount:0}],'amount').name,'b');
  const m=monthSeries([{month:3,orders:2,net:50},{month:12,orders:1,net:null}]);
  assert.equal(m.length,12); assert.deepEqual([m[0],m[2].net,m[11].net],[null,50,null]);
  assert.deepEqual(completeness({orders:1743,net:1,no_net:213,no_date:160,no_po:8}),{orders:1743,noNet:213,noDate:160,noPo:8,withNet:1530,complete:false});
  assert.equal(completeness({orders:5,no_net:0,no_date:0}).complete,true);
  assert.equal(completeness(null).orders,0);
});
