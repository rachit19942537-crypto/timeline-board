import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { prepare as prepareWith, makeSQL, sourceDate, toMainUnit, multiplyMoney, unitGap } from '../tools/import-purchase-history.mjs';
import { allowedTools, createTools } from '../supabase/functions/erp-chat/tools.js';
import { buildMenu, menuCatalog, routeAllowed, routeInfo } from './nav.js';
import { chartColour, hasNegative, columnScale, historyDocHref, docNeighbours, shortBaht, annualChange, donutParts, rankSuppliers, registerSummary, matchSegments, orderHistory, withoutHistoryFilter, filterHistory, historyHref, historyQuery, overviewHref, overviewScope, yearCompare, share, highest, monthSeries, completeness,
  HISTORY_ROUTE, HISTORY_OVERVIEW_ROUTE, historyKinds, historyKind, kindArg, netState, currencySummary, historyListFields, missingLabels } from './purchase-history-data.js';

// the older tests give their amounts in baht; the unit is a required option now (audit H3)
const prepare=(input,options={})=>prepareWith(input,{headerUnit:'baht',...options});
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
/* ---- the unit of the order amounts (audit H3) and the two kinds ---- */
const satangOrder={year:2568,buyer:'SEI',po:'P-9',date:'05/03/2568',vendor:'ผู้ขาย ก',sub:1234500,vat:86415,withheld:null,discount:0,net:1320915,job:'',
  lines:[['สินค้า 1',2,'ชุด',5000,10000],['สินค้า 2',1,'อัน',2345,2345]]};
test('importer: the unit of the order amounts must be stated, and satang become baht exactly',()=>{
  assert.throws(()=>prepareWith([satangOrder]),/unit of the order amounts/);
  assert.throws(()=>prepareWith([satangOrder],{headerUnit:'cents'}),/unit of the order amounts/);
  const {records:[r],report}=prepareWith([satangOrder],{headerUnit:'satang'});
  assert.deepEqual([r.subtotal,r.vat,r.withheld,r.discount,r.net],[12345,864.15,null,0,13209.15]);
  assert.deepEqual(r.lines,satangOrder.lines);                      // line amounts are baht in the old files: untouched
  assert.deepEqual([report.totals[0].knownNet,report.unitCheck],['13209.15',{headerUnit:'satang',compared:1,hundredTimes:0,hundredth:0,verdict:'ok'}]);
  assert.deepEqual([toMainUnit(1,2),toMainUnit(120.5,2),toMainUnit(-705,2),toMainUnit(0,2),toMainUnit(null,2),toMainUnit(33.33,0)],[0.01,1.205,-7.05,0,null,33.33]);
  assert.deepEqual([multiplyMoney(1234.56,34.125),multiplyMoney(0.1,0.2),multiplyMoney(-10.005,1),multiplyMoney(100,35)],[42129.36,0.02,-10.01,3500]);
});
test('importer: a wrong unit shows as orders 100 times off their lines, and no SQL is made',()=>{
  // satang read as baht: every order is about 100 times its lines
  const wrong=prepareWith([satangOrder,{...satangOrder,po:'P-10'}],{headerUnit:'baht'});
  assert.deepEqual([wrong.report.unitCheck.hundredTimes,wrong.report.unitCheck.compared,wrong.report.unitCheck.verdict],[2,2,'stop']);
  assert.equal(wrong.report.warnings.filter(w=>/100 times its line total/.test(w.reason)).length,2);
  assert.throws(()=>makeSQL(wrong),/header unit "baht" looks wrong/);
  // baht divided once more
  const baht={...satangOrder,sub:12345,vat:864.15,net:13209.15};
  const tooSmall=prepareWith([baht],{headerUnit:'satang'});
  assert.deepEqual([tooSmall.report.unitCheck.hundredth,tooSmall.report.unitCheck.verdict],[1,'stop']);
  assert.throws(()=>makeSQL(tooSmall));
  // one odd order among good ones is a warning, not a stop
  const mixed=prepareWith([baht,{...baht,po:'A'},{...baht,po:'B'},{...baht,po:'C',sub:1234500}],{headerUnit:'baht'});
  assert.deepEqual([mixed.report.unitCheck.compared,mixed.report.unitCheck.hundredTimes,mixed.report.unitCheck.verdict],[4,1,'warn']);
  assert.match(makeSQL(mixed),/on conflict \(kind,source_ref\)/);
  // not comparable: a line without an amount, no lines, no order amount
  assert.equal(prepareWith([{...baht,lines:[['x',1,'',null,null]]},{...baht,po:'D',lines:[]},{...baht,po:'E',sub:null,net:null}],{headerUnit:'baht'}).report.unitCheck.compared,0);
  assert.deepEqual([unitGap(12345,123.45),unitGap(123.45,12345),unitGap(107,100),unitGap(0,5),unitGap(5,null)],['x100','x001','ok',null,null]);
});
const importOrder={year:2569,buyer:'SEI',po:'IMP-1',date:'10/02/2569',vendor:'Vendor A',sub:null,vat:null,withheld:null,discount:null,net:null,job:'',
  currency:'usd',rate:34.5,netForeign:1000,lines:[['Item',2,'SET',500,1000]]};
test('importer: kind, currency, rate; baht net is worked out only when the rate is known',()=>{
  const {records:[a,b,c,d],report}=prepare([importOrder,{...importOrder,po:'IMP-2',rate:null},{...importOrder,po:'IMP-3',currency:'THB',rate:null,netForeign:null,sub:500,net:535},
    {...importOrder,po:'IMP-4',currency:'EUR',rate:38,netForeign:null,lines:[]}],{kind:'import'});
  assert.deepEqual([a.kind,a.currency,a.fx_rate,a.net_foreign,a.net],['import','USD',34.5,1000,34500]);
  assert.deepEqual([b.currency,b.fx_rate,b.net_foreign,b.net],['USD',null,1000,null]);                  // no rate: no baht amount
  assert.deepEqual([c.kind,c.currency,c.fx_rate,c.net_foreign,c.net],['import',null,null,null,535]);    // an import order paid in baht
  assert.deepEqual([d.currency,d.net_foreign,d.net],['EUR',null,null]);
  assert.deepEqual([report.kind,report.computedNet,report.imported],['import',1,4]);
  assert.deepEqual(report.currencies,[{currency:'EUR',orders:1,missingForeign:1,missingRate:0,knownForeign:null,knownNetBaht:null},
    {currency:'USD',orders:2,missingForeign:0,missingRate:1,knownForeign:'2000.00',knownNetBaht:'34500.00'}]);
  assert.equal(report.totals[0].knownNet,'35035.00');                                                    // baht only: 34,500 + 535
  assert.equal(report.warnings.filter(w=>w.reason==='missing exchange rate: not converted to baht').length,1);
  assert.equal(report.warnings.filter(w=>w.reason==='missing amount in the foreign currency').length,1);
  // a stated baht net that does not agree with amount × rate is reported, and kept as stated
  const odd=prepare([{...importOrder,net:99999}],{kind:'import'});
  assert.deepEqual([odd.records[0].net,odd.report.warnings.some(w=>/differs from foreign net/.test(w.reason)),odd.report.computedNet],[99999,true,0]);
  // satang applies to the foreign amount as well
  assert.deepEqual(prepareWith([{...importOrder,netForeign:100000}],{kind:'import',headerUnit:'satang'}).records.map(r=>[r.net_foreign,r.net]),[[1000,34500]]);
  const sql=makeSQL(prepare([importOrder],{kind:'import'}));
  assert.match(sql,/\(kind,source_ref,report_year/); assert.match(sql,/currency=excluded\.currency,fx_rate=excluded\.fx_rate,net_foreign=excluded\.net_foreign/);
  assert.ok(!/kind=excluded\.kind|source_ref=excluded/.test(sql));
});
test('importer: the two kinds never share a key, and foreign fields in a domestic file stop the import',()=>{
  const same={...order,po:'X-1',date:'01/01/2564'};
  const dom=prepare([same]).records[0], imp=prepare([same],{kind:'import'}).records[0];
  assert.ok(dom.source_ref.startsWith('report-v1:') && imp.source_ref.startsWith('import-v1:'));
  assert.notEqual(dom.source_ref.split(':')[1],imp.source_ref.split(':')[1]);
  assert.deepEqual([dom.kind,dom.currency,dom.fx_rate,dom.net_foreign],['domestic',null,null,null]);
  assert.equal(prepare([order]).report.kind,'domestic');
  for (const bad of [{currency:'USD'},{rate:35},{netForeign:10}]) assert.match(prepare([{...order,...bad}]).report.skipped[0].reason,/--kind=import/);
  assert.equal(prepare([{...order,currency:'THB'}]).report.skipped.length,0);
  for (const bad of [{currency:'US'},{currency:'DOLLAR'},{rate:0},{rate:-1},{currency:null,rate:35},{currency:'',netForeign:5}])
    assert.equal(prepare([{...importOrder,...bad}],{kind:'import'}).report.skipped.length,1,JSON.stringify(bad));
  assert.throws(()=>prepare([order],{kind:'export'}),/Unknown kind/);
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
test('chat archive search takes the kind and gives it back with the currency of each order',async()=>{
  const viewer={active:true,role:'viewer',menu_groups:['purchase'],menu_hidden:[]};
  const def=allowedTools(viewer).find(t=>t.name==='search_purchase_history');
  assert.deepEqual(def.parameters.properties.kind.enum,['domestic','import']);
  assert.ok('currency' in def.parameters.properties);
  let filters, cols;
  const rows=[{id:'22222222-2222-4222-8222-222222222222',kind:'import',po:'IMP-1',report_year:2569,buyer:'SEI',net:null,currency:'USD',fx_rate:null,net_foreign:1000}];
  const tools=createTools({user:viewer,today:'2026-12-06',read:async(table,columns,filter)=>{
    cols=columns; filters=[]; const q={eq:(...a)=>(filters.push(a),q),is:(...a)=>(filters.push(a),q),not:(...a)=>(filters.push(a),q)}; filter(q); return rows; }});
  const out=await tools.run('search_purchase_history',{kind:'import',currency:'USD'});
  assert.deepEqual(filters,[['kind','import'],['currency','USD']]);
  assert.ok(cols.includes('kind') && cols.includes('net_foreign') && cols.includes('fx_rate'));
  assert.deepEqual([out.kind,out.net_currency,out.rows[0].kind,out.rows[0].currency,out.rows[0].net,out.rows[0].net_foreign],['import','THB','import','USD',null,1000]);
  // no kind: both kinds are searched, and the answer says so
  const both=await tools.run('search_purchase_history',{year:2569});
  assert.deepEqual([filters,both.kind],[[['report_year',2569]],'all']);
  await assert.rejects(tools.run('search_purchase_history',{kind:'export'}),/invalid_arguments/);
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
  assert.deepEqual(overviewScope(['2569','SEI']),{year:2569,buyer:'SEI',kind:'domestic'});
  assert.deepEqual(overviewScope(['all','A%2FB']),{year:null,buyer:'A/B',kind:'domestic'});
  assert.deepEqual(overviewScope(['2569']),{year:2569,buyer:'',kind:'domestic'});
  for(const old of [[],['year','2026'],['scope','company','3','year','all'],['2026','SEI'],['x']]) assert.deepEqual(overviewScope(old),{year:null,buyer:'',kind:'domestic'},old.join('/'));
});

/* ---- the two kinds of the history: ในประเทศ / ต่างประเทศ (migration 0022) ---- */
test('kinds: a page opens on the domestic orders; import and all stand in the address and read back',()=>{
  assert.deepEqual(historyKinds,{domestic:'ในประเทศ',import:'ต่างประเทศ'});
  assert.deepEqual(['import','all','domestic','',null,undefined,'x'].map(historyKind),['import','all','domestic','domestic','domestic','domestic','domestic']);
  assert.deepEqual(['domestic','import','all','',undefined].map(kindArg),['domestic','import',null,null,null]);
  // the overview: the kind is the third part; the default is left out so old addresses stay as they were
  assert.equal(overviewHref(2569,'SEI','domestic'),'#/quotation-purchase/history-overview/2569/SEI');
  assert.equal(overviewHref(null,'','import'),'#/quotation-purchase/import-history-overview/all/all/import');
  assert.equal(overviewHref(2569,'','all'),'#/quotation-purchase/history-overview/2569/all/all');
  assert.equal(overviewHref(null,'A/B','import'),'#/quotation-purchase/import-history-overview/all/A%2FB/import');
  for(const [year,buyer,kind] of [[null,'','import'],[2569,'','all'],[2568,'SEI','import'],[null,'PC','domestic'],[null,'','domestic']])
    assert.deepEqual(overviewScope(overviewHref(year,buyer,kind).split('/').slice(3)),{year,buyer,kind},[year,buyer,kind].join());
  assert.equal(overviewScope(['all','all','junk']).kind,'domestic');
  // the register: kind=import|all in the query, nothing for domestic; a drill-down keeps the kind
  assert.equal(historyHref({kind:'domestic',year:2569}),historyHref({year:2569}));
  assert.equal(historyQuery({kind:'import',year:2569,currency:'USD'}).toString(),'kind=import&year=2569&currency=USD');
  assert.equal(historyQuery({kind:'all'}).toString(),'kind=all');
  assert.equal(historyQuery({kind:'junk',buyer:'SEI'}).toString(),'buyer=SEI');
  assert.equal(decodeURIComponent(historyHref({kind:'import',vendor_is:'ผู้ขายต่างประเทศ1'}).split('/find/')[1]),'kind=import&vendor_is='+encodeURIComponent('ผู้ขายต่างประเทศ1'));
});
test('kinds: filters for the kind, the currency and orders without a rate',()=>{
  const calls=[];
  const not=(...a)=>(calls.push(['not',...a]),q);
  const q={eq:(...a)=>(calls.push(['eq',...a]),q),ilike:(...a)=>(calls.push(['ilike',...a]),q),filter:(...a)=>(calls.push(['filter',...a]),q),is:(...a)=>(calls.push(['is',...a]),q),not};
  filterHistory(q,{kind:'import',year:2569,currency:'usd',missing:'rate'});
  assert.deepEqual(calls,[['eq','kind','import'],['eq','report_year',2569],['eq','currency','USD'],['is','net',null],['not','net_foreign','is',null]]);
  calls.length=0; filterHistory(q,{kind:'domestic'}); filterHistory(q,{kind:'all',currency:'THB'}); filterHistory(q,{currency:'US dollars'}); filterHistory(q,{});
  assert.deepEqual(calls,[['eq','kind','domestic'],['is','currency',null]]);      // all / nothing = every kind (the chat searches both)
  for(const field of ['kind','currency','fx_rate','net_foreign','net']) assert.ok(historyListFields.split(',').includes(field),field);
  assert.equal(missingLabels.rate,'ไม่มีอัตราแลกเปลี่ยน');
});
test('foreign money: one order is baht, converted, without a rate, or without an amount',()=>{
  assert.deepEqual(netState({net:100}),{state:'baht',currency:null,foreign:null,rate:null,net:100});
  assert.deepEqual(netState({net:null}),{state:'none',currency:null,foreign:null,rate:null,net:null});
  assert.deepEqual(netState({currency:'USD',net_foreign:1000,fx_rate:34.5,net:34500}),{state:'converted',currency:'USD',foreign:1000,rate:34.5,net:34500});
  assert.deepEqual(netState({currency:'USD',net_foreign:1000,fx_rate:null,net:null}),{state:'no-rate',currency:'USD',foreign:1000,rate:null,net:null});
  assert.equal(netState({currency:'EUR',net_foreign:null,fx_rate:38,net:null}).state,'none');
  assert.equal(netState({currency:'EUR',net_foreign:null,fx_rate:null,net:500}).state,'converted');      // baht stated in the report, no foreign amount
  assert.equal(netState({currency:'JPY',net_foreign:0,fx_rate:null,net:null}).state,'no-rate');           // 0 is an amount
  assert.equal(netState(null).state,'none');
});
test('foreign money: sums stay per currency; only baht amounts are added, and orders without a rate are counted apart',()=>{
  const rows=[{currency:'USD',orders:23,net_foreign:358867.83,no_foreign:1,net:8053178.93,no_net:6,no_rate:5},
    {currency:'JPY',orders:9,net_foreign:19821124.53,no_foreign:0,net:4808746.68,no_net:0,no_rate:0},
    {currency:'EUR',orders:2,net_foreign:5000,no_foreign:0,net:null,no_net:2,no_rate:2}];
  const sum=currencySummary(rows);
  assert.deepEqual(sum.rows.map(r=>[r.currency,r.foreign,r.net,r.withBaht,r.noRate,r.noForeign]),
    [['USD',358867.83,8053178.93,17,5,1],['JPY',19821124.53,4808746.68,9,0,0],['EUR',5000,null,0,2,0]]);
  assert.deepEqual([sum.baht,sum.withBaht,sum.noRate,sum.noForeign],[12861925.61,26,7,1]);            // baht + baht; EUR adds nothing
  assert.ok(!('foreign' in sum) && !('net_foreign' in sum));                                             // there is no total across currencies
  assert.deepEqual(currencySummary([{currency:'EUR',orders:1,net_foreign:10,net:null,no_net:1,no_rate:1}]).baht,null);   // unknown, not 0
  assert.deepEqual(currencySummary([{currency:'USD',orders:1,net_foreign:1,net:0.1,no_net:0},{currency:'EUR',orders:1,net_foreign:1,net:0.2,no_net:0}]).baht,0.3);
  assert.deepEqual(currencySummary(null),{rows:[],baht:null,withBaht:0,noRate:0,noForeign:0});
});
test('filters: typed text is "contains", a name from the overview is the whole name, missing data is a null test',()=>{
  const calls=[];
  const q={eq:(...a)=>(calls.push(['eq',...a]),q),ilike:(...a)=>(calls.push(['ilike',...a]),q),filter:(...a)=>(calls.push(['filter',...a]),q),is:(...a)=>(calls.push(['is',...a]),q)};
  filterHistory(q,{year:'2569',buyer:'SEI',vendor:' 50%_x ',vendor_is:' ผู้ขาย1 (สาขา 2) ',item_is:'สินค้า 1.5',missing:'net'});
  assert.deepEqual(calls,[['eq','report_year',2569],['eq','buyer','SEI'],['ilike','vendor','%50\\%\\_x%'],
    ['filter','vendor','match','^\\s*ผู้ขาย1\\s+\\(สาขา\\s+2\\)\\s*$'],['filter','item_names','match','(^|\\n)\\s*สินค้า 1\\.5\\s*(\\n|$)'],['is','net',null]]);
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
  assert.deepEqual(completeness({orders:1743,net:1,no_net:213,no_date:160,no_po:8}),{orders:1743,noNet:213,noRate:0,noDate:160,noPo:8,withNet:1530,complete:false});
  assert.deepEqual(completeness({orders:44,net:1,no_net:8,no_rate:6,no_date:2,no_po:1}),{orders:44,noNet:8,noRate:6,noDate:2,noPo:1,withNet:36,complete:false});
  assert.equal(completeness({orders:5,no_net:0,no_date:0}).complete,true);
  assert.equal(completeness(null).orders,0);
});

test('register sort is global, nulls last, stable on ties, with the old default for bookmarks',()=>{
  function ordering(sort) {
    const calls=[];
    const query={order(column,options){calls.push([column,options]);return this;}};
    assert.equal(orderHistory(query,sort),query);
    return calls;
  }
  const latest=['doc_date',{ascending:false,nullsFirst:false}], id=['id',undefined];
  assert.deepEqual(ordering('report'),[['report_year',{ascending:false}],latest,id]);
  assert.deepEqual(ordering('unknown'),ordering('report'));
  assert.deepEqual(ordering('newest'),[latest,id]);
  assert.deepEqual(ordering('oldest'),[['doc_date',{ascending:true,nullsFirst:false}],id]);
  for (const key of ['high','low']) assert.deepEqual(ordering(key),[['net',{ascending:key==='low',nullsFirst:false}],latest,id]);
});
test('removing a chip keeps the purchase kind, sort and other filters and returns to page one',()=>{
  const q=new URLSearchParams({kind:'import',vendor_is:'A&B',year:'2568',sort:'high',page:'4'});
  assert.equal(withoutHistoryFilter(q,'vendor_is').toString(),'kind=import&year=2568&sort=high');
  assert.equal(q.get('page'),'4');
  assert.match(historyHref(Object.fromEntries(withoutHistoryFilter(q,'year'))),/import-history.*sort%3Dhigh/);
});

test('filtered register agrees with SQL-style yearly totals, vendor identity and latest dated document',()=>{
  const rows=[
    {id:'b',report_year:2565,net:'0.105',vendor:' A ',doc_date:'2025-01-02'},
    {id:'a',report_year:2565,net:'-0.005',vendor:'A',doc_date:'2025-01-02'},
    {id:'c',report_year:2566,net:null,vendor:' ',doc_date:null},
    {id:'d',report_year:2567,net:0,vendor:'a',doc_date:'2023-02-01'}];
  const s=registerSummary(rows);
  assert.deepEqual([s.count,s.net,s.missing,s.vendors,s.latest.id],[4,0.1,1,2,'a']);
  assert.deepEqual(s.years,[{year:2565,count:2,net:.1},{year:2566,count:1,net:null},{year:2567,count:1,net:0}]);
  assert.deepEqual(registerSummary([]),{count:0,net:null,missing:0,vendors:0,latest:null,suppliers:[],years:[]});
  assert.equal(registerSummary([rows[2]]).latest,null);
});
test('highlight preserves literal user input, case, repeated matches and Thai text',()=>{
  assert.deepEqual(matchSegments('PO.[1] / po.[1]','po.[1]'),['','PO.[1]',' / ','po.[1]','']);
  assert.deepEqual(matchSegments('ผู้ขาย ก','ขาย'),['ผู้','ขาย',' ก']);
  assert.deepEqual(matchSegments('<x>',''),['<x>']);
});

test('supplier rankings reconcile all filtered orders, including unranked suppliers and unnamed orders',()=>{
  const rows=Array.from({length:12},(_,i)=>({vendor:'V'+String(i).padStart(2,'0'),net:i+0.25}));
  rows.push({vendor:null,net:10},{vendor:' ',net:null},...Array.from({length:4},()=>({vendor:'No amount',net:null})));
  const summary=registerSummary(rows);
  for(const mode of ['net','count']){
    const {top,other,unnamed}=rankSuppliers(summary.suppliers,mode);
    assert.equal(top.length,10);
    assert.equal(other.suppliers,3);
    assert.deepEqual([unnamed.count,unnamed.net],[2,10]);
    const bars=[...top,other,unnamed];
    assert.equal(bars.reduce((n,g)=>n+(g.net??0),0),summary.net);
    assert.equal(bars.reduce((n,g)=>n+g.count,0),summary.count);
    assert.equal(top[0].vendor,mode==='net'?'V11':'No amount');
  }
  assert.equal(summary.missing,5);
});
test('supplier ties are deterministic; a known zero ranks above negative baht, and missing is distinct from zero',()=>{
  const rows=[{vendor:'b',net:0},{vendor:'a',net:0},{vendor:'A',net:-1},{vendor:'missing',net:null}];
  for(const data of [rows,[...rows].reverse()]){
    const {top,other}=rankSuppliers(registerSummary(data).suppliers,'net');
    assert.deepEqual(top.map(g=>g.vendor),['a','b','A']);
    assert.deepEqual(other,{suppliers:1,count:1,net:null});
  }
  assert.deepEqual(rankSuppliers([], 'count'),{top:[],other:null,unnamed:null});
});

test('donut arcs partition the selected total, skip unknown net and handle negative and zero totals',()=>{
  assert.deepEqual(donutParts([25,null,50,25]),[{start:0,size:25},{start:25,size:0},{start:25,size:50},{start:75,size:25}]);
  assert.deepEqual(donutParts([null,0]),[]);assert.deepEqual(donutParts([10,-2]),[]);
  assert.deepEqual(donutParts([3]),[{start:0,size:100}]);
});
test('year labels carry Thai units and growth compares exactly one calendar year',()=>{
  assert.deepEqual([null,0,1200,2500000,-1500000000].map(shortBaht),['—','0','1.2 พัน','2.5 ล้าน','-1.5 พันล้าน']);
  const year={year:2568,net:125};
  assert.equal(annualChange(year,[{year:2567,net:100}]),25);
  for(const prior of [{year:2566,net:100},{year:2567,net:null},{year:2567,net:0}])assert.equal(annualChange(year,[prior]),null);
  assert.equal(annualChange({...year,net:null},[{year:2567,net:10}]),null);
});

test('document links retain register filters and adjacent orders follow the whole sorted result',()=>{
  const q=new URLSearchParams({kind:'import',vendor_is:'A/B & C',page:2});
  assert.equal(historyDocHref(q,'123'),historyHref({kind:'import'}).split('/find/')[0]+'/doc/123/find/'+encodeURIComponent(q.toString()));
  assert.equal(historyDocHref(new URLSearchParams(),'x'),'#/quotation-purchase/history/doc/x');
  const rows=['a','c','b'].map(id=>({id}));
  assert.deepEqual(docNeighbours(rows,'a'),{previous:null,next:'c'});
  assert.deepEqual(docNeighbours(rows,'c'),{previous:'a',next:'b'});
  assert.deepEqual(docNeighbours(rows,'b'),{previous:'c',next:null});
  assert.deepEqual(docNeighbours(rows,'outside'),{previous:null,next:null});
});

test('shared chart columns place signed, zero and missing amounts on a single baseline',()=>{
  const bar=columnScale([-20,null,0,60]);
  assert.deepEqual(bar(-20),{height:25,bottom:0});
  assert.deepEqual(bar(60),{height:75,bottom:25});
  assert.deepEqual(bar(null),{height:0,bottom:25});
  assert.deepEqual(columnScale([0])(0),{height:0,bottom:0});
});

test('the shell offers Back and Forward to the mounted register before routing a new page',async()=>{
  const {runInNewContext}=await import('node:vm');
  const {readFileSync}=await import('node:fs');
  const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
  const handler=app.slice(app.indexOf('let leaveAsked'),app.indexOf("document.addEventListener('keydown'",app.indexOf('let leaveAsked')));
  const list='#/quotation-purchase/history/find/page%3D2',doc='#/quotation-purchase/history/doc/order2';
  let mounts=1,dispatch,throws=false;
  const location={hash:list};
  runInNewContext(handler,{window:{addEventListener:(_,fn)=>{dispatch=fn;}},URL,location,leaveGuard:()=>null,
    console:{error(){}},cleanup:{handleHashChange:(old,next)=>{if(throws)throw Error('handler failed');return old===doc && next===list || old===list && next===doc;}},route:()=>mounts++});
  await dispatch({oldURL:'https://example.invalid/'+doc});
  location.hash=doc;await dispatch({oldURL:'https://example.invalid/'+list});
  assert.equal(mounts,1);
  location.hash='#/quotation-purchase/history/find/year%3D2569';await dispatch({oldURL:'https://example.invalid/'+doc});
  assert.equal(mounts,2);
  throws=true;await dispatch({oldURL:'https://example.invalid/'+doc});assert.equal(mounts,3);
});

test('supplier filter and register share whitespace rules and preserve case and spelling',()=>{
  const vendors=['A B',' A  B ','\tA\tB\t','a B','AB'];
  const result=registerSummary(vendors.map(vendor=>({vendor,net:1})));
  assert.equal(result.vendors,3);
  let pattern;
  filterHistory({filter:(key,op,value)=>{pattern=new RegExp(value);}}, {vendor_is:' A   B '});
  assert.equal(vendors.filter(v=>pattern.test(v)).length,3);
  assert.equal(result.suppliers.find(g=>g.vendor==='A B').count,3);
});

test('compact amounts promote rounded boundaries and growth compares the shown satang',()=>{
  assert.deepEqual([999999,-999999,999999999,999.999].map(shortBaht),['1 ล้าน','-1 ล้าน','1 พันล้าน','1 พัน']);
  assert.equal(annualChange({year:2,net:1.004},[{year:1,net:1}]),0);
  assert.equal(annualChange({year:2,net:1},[{year:1,net:0.004}]),null);
  assert.equal(hasNegative([120,-20]),true);
  assert.equal(hasNegative([0,null,120]),false);
});

test('document footer restores the same control, or Close at a result boundary',async()=>{
  const {runInNewContext}=await import('node:vm');
  const source=fs.readFileSync(new URL('./modules/purchase-history.js',import.meta.url),'utf8');
  const render=source.slice(source.indexOf('  function renderDocumentNav'),source.indexOf('  function showDocument'));
  let controls=[],focused;
  const foot={contains:node=>controls.includes(node),replaceChildren:(...nodes)=>{controls=nodes;},
    querySelector:selector=>controls.find(node=>selector.includes('"'+node.dataset.dir+'"'))};
  const ctx={modal:{foot},headers:['a','b','c'].map(id=>({id})),currentId:'a',docNeighbours,document:{},
    closeRequest(){},showDocument(){},h:(_,attrs)=>({dataset:{dir:attrs['data-dir']},disabled:attrs.disabled,focus(){focused=this;}})};
  runInNewContext(render,ctx);
  ctx.renderDocumentNav();
  ctx.document.activeElement=controls[1];ctx.currentId='b';ctx.renderDocumentNav();
  assert.equal(focused.dataset.dir,'next');
  ctx.document.activeElement=focused;ctx.currentId='c';ctx.renderDocumentNav();
  assert.equal(focused.dataset.dir,'close');
});

test('opening twice replaces history; rapid backdrop click cannot dismiss the new document',async()=>{
  const {runInNewContext}=await import('node:vm');
  const source=fs.readFileSync(new URL('./modules/purchase-history.js',import.meta.url),'utf8');
  const start=source.indexOf('  function showDocument');
  const open=source.slice(start,source.indexOf('    documentRead?.abort()',start))+'}';
  const writes=[];
  let click,closed=0,now=0;
  const backdrop={addEventListener:(_,callback)=>{click=callback;}};
  const dialog={backdrop,body:{classList:{add(){}}},box:{classList:{add(){}},addEventListener(){},querySelector:()=>({focus(){}})}};
  const ctx={q:new URLSearchParams(),location:{hash:'#/list'},historyDocHref,
    openModal:()=>dialog,modal:null,closeRequest:()=>closed++,dismiss(){},performance:{now:()=>now},
    history:{state:null,pushState:()=>writes.push('push'),replaceState:()=>writes.push('replace')}};
  runInNewContext(open,ctx);
  ctx.showDocument('1','push');ctx.showDocument('1','push');
  assert.deepEqual(writes,['push','replace']);
  click({target:backdrop,detail:1});now=350;click({target:backdrop,detail:2});
  assert.equal(closed,0);
  click({target:backdrop,detail:1});assert.equal(closed,1);
});

test('editing reloads only when the register is filtered on an editable field',async()=>{
  const {runInNewContext}=await import('node:vm');
  const source=fs.readFileSync(new URL('./modules/purchase-history.js',import.meta.url),'utf8');
  const start=source.indexOf('        function saved(update)');
  const saved=source.slice(start,source.indexOf('\n        detail(modal.body,data,saved);',start));
  for(const [filters,expected] of [['job=A',1],['note=A',1],['vendor=A',0],['',0]]){
    let reads=0;
    const data={},header={id:'1'};
    const ctx={id:'1',headers:[header],root:{querySelector:()=>null},CSS:{escape:s=>s},q:new URLSearchParams(filters),
      data,ctl:{signal:{aborted:false}},signal:{aborted:false},modal:{body:{}},detail(){},load:()=>reads++};
    runInNewContext(saved,ctx);
    ctx.saved({job:'B',note:'updated'});assert.equal(reads,expected);assert.equal(header.job,'B');assert.equal(data.note,'updated');
  }
});

test('chart colours accept only complete hex literals',()=>{
  for(const colour of ['#012','#aBcDEF'])assert.equal(chartColour(colour),colour);
  for(const value of [null,'red','#abcd','#123456; color:red','var(--theme)'])assert.equal(chartColour(value),'#64748b');
});

test('both ends of every shared column gradient contrast with its panel',()=>{
  const css=fs.readFileSync(new URL('./modules/purchase-history-charts.css',import.meta.url),'utf8');
  const luminance=hex=>hex.match(/[0-9a-f]{2}/gi).reduce((sum,pair,i)=>{
    const c=parseInt(pair,16)/255;
    return sum+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
  },0);
  for(const [selector,panel] of [['.ph-columns {','#ffffff'],[':root[data-theme="dark"] .ph-columns {','#121a2b']]){
    const block=css.slice(css.indexOf(selector)).split('}')[0];
    for(const prop of ['bar-base','bar-tip','peak-base','peak-tip']){
      const colour=block.match(new RegExp('--'+prop+':\\s*(#[a-f0-9]{6})','i'))?.[1];
      assert.ok(colour,prop);
      const a=luminance(panel), b=luminance(colour);
      assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=3,prop+' on '+panel);
    }
  }
});
