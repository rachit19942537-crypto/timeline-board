import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { annualRate, convert, docHeaders, embeddedCsv, itemHeaders } from '../tools/po-dashboard-to-history.mjs';
import { makeSQL, prepare } from '../tools/import-purchase-history.mjs';
import { netState } from './purchase-history-data.js';

const doc = {doc_id:'ab12cd34','ปี (โฟลเดอร์)':'2564','โฟลเดอร์ย่อย':'ใบสั่งซื้อต่างประเทศ\\1.SEI',
  'วันที่เอกสาร':'2022-03-05','วันที่ (ตามเอกสาร)':'March 5, 2022','คู่ค้า':'ผู้ขายสมมติ','สกุลเงิน':'USD',
  'ยอดรวม':'100','ยอดก่อน VAT':'80','ส่วนลด':'2.50','VAT':'22.50','สถานะ':'ใช้งาน','ซื้อ/ขาย':'ซื้อ',
  'เลขผู้เสียภาษีคู่ค้า':'secret-tax','ที่อยู่ไฟล์':'private-dir','ชื่อไฟล์':'private-dir\\fixture.pdf','เลขอ้างอิง':'DEMO-REF'};
const line = {doc_id:doc.doc_id,'ลำดับ':'2','รายการ':'สินค้า "ทดสอบ",\nวรรคสอง','Part No.':'X','ยี่ห้อ':'Test','รุ่น':'Q',
  'จำนวน':'1','หน่วย':'ชุด','ราคาต่อหน่วย':'-5','จำนวนเงิน':'-5'};
function table(headers, rows) {
  return [headers,...rows.map(r=>headers.map(k=>r[k]??''))].map(cells=>cells.map(v=>'"'+v.replaceAll('"','""')+'"').join(',')).join('\r\n');
}
const csv = (docs,lines=[])=>({docs:table(docHeaders,docs),items:table(itemHeaders,lines)});
const input = csv([doc,{...doc,doc_id:'00000002','สกุลเงิน':'THB'},{...doc,doc_id:'00000003','สกุลเงิน':'','วันที่เอกสาร':'','วันที่ (ตามเอกสาร)':'April 2015','โฟลเดอร์ย่อย':'อื่น\\BDS'},
  {...doc,doc_id:'00000004','สถานะ':'ซ้ำ','ซื้อ/ขาย':'ขาย'},{...doc,doc_id:'00000005','ซื้อ/ขาย':'ขาย'}],
  [line,{...line,'ลำดับ':'1','รายการ':'first','จำนวนเงิน':'105'},{...line,doc_id:'00000003'},{...line,doc_id:'00000004'}]);
const opts = {kind:'import',headerUnit:'baht'};
test('both sources round-trip, including quoted multiline cells, exclusions, identities and Thai totals',()=>{
  const html = '<script>throw Error();const RAW = { docs: parseCSV('+JSON.stringify(input.docs)+'), items: parseCSV('+JSON.stringify(input.items)+'), };</script>';
  assert.deepEqual(embeddedCsv(html),input);
  const {orders,report} = convert(input);
  assert.deepEqual(convert(embeddedCsv(html)),{orders,report});
  assert.deepEqual([report.listed,report.planned,report.invalid,report.skipped,report.lines,report.skippedLines],[5,3,0,{duplicate:1,sale:1},3,1]);
  assert.deepEqual([report.missingDate,report.missingCurrency,report.missingTotal],[1,1,0]);
  assert.equal(report.currencies.find(r=>r.currency==='USD').netForeign,'100.00');
  assert.doesNotMatch(JSON.stringify(orders),/secret-tax|private-dir/);
  const data = prepare(orders,opts), [usd,thb,unknown] = data.records;
  assert.equal(data.report.skipped.length,0);
  assert.equal(new Set(data.records.map(r=>r.source_ref)).size,3);
  assert.deepEqual([usd.source_ref,usd.buyer,usd.po,usd.doc_date,usd.source_date,usd.vendor_document],['import-dash-v1:ab12cd34','SEI',null,'2022-03-05','March 5, 2022','DEMO-REF']);
  assert.deepEqual([usd.net,usd.net_foreign,usd.fx_rate,usd.subtotal],[3506,100,35.06,null]);
  assert.match(usd.note,/เฉลี่ยรายปี/); assert.match(usd.note,/ส่วนลด 2.50 USD/);
  assert.match(usd.note,/fixture.pdf/);
  assert.deepEqual(usd.lines[1],['สินค้า "ทดสอบ",\nวรรคสอง · Part No. X · ยี่ห้อ Test · รุ่น Q',1,'ชุด',-5,-5]);
  assert.deepEqual([thb.net,thb.currency,thb.vat,thb.lines],[100,null,22.5,[]]);
  assert.deepEqual([unknown.buyer,unknown.doc_date,unknown.source_date,unknown.net,unknown.net_foreign,unknown.lines[0][4]],['ไม่ระบุ',null,'April 2015',null,null,'-5']);
  assert.match(unknown.note,/ยอดรวม 100/);
  assert.deepEqual(data.records.map(r=>netState(r).state),['converted','baht','none']);
  assert.equal(makeSQL(data),makeSQL(prepare(convert(input).orders,opts)));
});
test('rate year, endpoints, cross rates, manual aliases, missing totals and --no-rates',()=>{
  assert.equal(annualRate('GBP',2014),52.3); assert.equal(annualRate('EUR',2030),37.6);
  assert.equal(annualRate('INR',2025),0.42718);
  const missing = csv([{...doc,'วันที่เอกสาร':'','วันที่ (ตามเอกสาร)':'05/03/2564','ยอดรวม':''}]);
  const {orders,report} = convert(missing,{buyerMap:{SEI:'SEI-A'}});
  assert.equal(orders[0].rate,31.98); assert.equal(orders[0].buyer,'SEI-A');
  assert.equal(report.missingTotal,1); assert.equal(prepare(orders,opts).records[0].doc_date,null);
  const result = prepare(convert(input,{rates:false}).orders,opts);
  assert.deepEqual([result.records[0].fx_rate,result.records[0].net,result.records[0].net_foreign],[null,null,100]);
  assert.equal(result.records[0].note.includes('เฉลี่ยรายปี'),false);
});
test('bad document identity, orphan line, bad date/number and broken input cannot produce an output file',()=>{
  for (const bad of [csv([doc,{...doc,doc_id:doc.doc_id.toUpperCase()}]),csv([doc],[{...line,doc_id:'000000ff'}]),
    csv([{...doc,'วันที่เอกสาร':'2022-02-30'}]),csv([{...doc,'ยอดรวม':'not numeric'}])]) assert.equal(convert(bad).report.invalid,1);
  assert.throws(()=>embeddedCsv('const RAW = {docs:parseCSV(run()),items:parseCSV("")}'));
  assert.throws(()=>convert({...input,items:input.items+'"'}));
  assert.throws(()=>convert({...input,docs:'wrong\n1'}));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'po-history-'));
  try {
    const file = path.join(tmp,'out.json');
    const run = (...args)=>spawnSync(process.execPath,['tools/po-dashboard-to-history.mjs',tmp,file,...args],{encoding:'utf8'});
    fs.writeFileSync(path.join(tmp,'items.csv'),input.items);
    fs.writeFileSync(path.join(tmp,'docs.csv'),input.docs);
    const dry = run('--dry-run');
    assert.equal(dry.status,0); assert.doesNotMatch(dry.stdout,/ผู้ขายสมมติ|สินค้า|secret-tax/); assert.equal(fs.existsSync(file),false);
    fs.writeFileSync(path.join(tmp,'docs.csv'),table(docHeaders,[doc,doc]));
    assert.notEqual(run().status,0); assert.equal(fs.existsSync(file),false);
    fs.writeFileSync(path.join(tmp,'docs.csv'),input.docs);
    assert.equal(run().status,0); assert.deepEqual(JSON.parse(fs.readFileSync(file)),convert(input).orders);
    assert.notEqual(run().status,0);
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
});
