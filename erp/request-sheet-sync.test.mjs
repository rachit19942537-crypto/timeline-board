import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {headers,parseSheet,fetchSheet} from '../supabase/functions/erp-request-sync/sheet.js';
import {createTokenProvider} from '../supabase/functions/erp-drive/service.js';
const fixture=readFileSync(new URL('./fixtures/request-sheet-masked.csv',import.meta.url),'utf8');
const row=(id='',customer='demo')=>[id,customer,...Array(10).fill('')].join(',');
const csv=(...rows)=>[headers.join(','),...rows].join('\r\n');
test('masked export keeps row numbers across empty records and indexes repeated IDs',()=>{
  const rows=parseSheet(fixture);
  assert.equal(rows.length,10);
  assert.deepEqual(rows.slice(0,4).map(r=>r.sheet.row),[2,3,4,6]);
  assert.equal(rows.at(-1).key,rows[5].key+':sheet-row:12');
});
test('BOM, quoted multiline, escaped quotes, blank id and physical record numbering',()=>{
  const rows=parseSheet('\ufeff'+csv(row('a','"one, ""two""\nthree"'),row(''),row('a')));
  assert.deepEqual(rows.map(r=>r.key),['a','sheet-row:3','a:sheet-row:4']);
  assert.equal(rows[0].sheet.customer,'one, "two"\nthree');
});
test('malformed snapshots never become a partial list',()=>{
  for(const value of [csv(),fixture.replace('ID,','id,'),csv(row('a','"open')),csv('a,b'),csv(row('a'),row('a'),row('a:sheet-row:3'))])
    assert.throws(()=>parseSheet(value));
});
test('reads the CSV with GET and refreshes credentials using only a mock Google endpoint',async()=>{
  const calls=[];
  const mock=async(url,init)=>{
    calls.push({url:new URL(url),init});
    return calls.length===1 ? Response.json({access_token:'mock',expires_in:3600}) :
      new Response(fixture,{headers:{'Content-Type':'text/csv; charset=utf-8'}});
  };
  const env=k=>({QUOTE_REQUEST_SHEET_ID:'masked',QUOTE_REQUEST_SHEET_TAB:'คำขอ',
    GOOGLE_DRIVE_CREDENTIALS:JSON.stringify({client_id:'mock',client_secret:'mock',refresh_token:'mock'})})[k];
  assert.equal((await fetchSheet(env,undefined,mock,createTokenProvider({fetchImpl:mock}))).length,10);
  assert.equal(calls[1].init.method ?? 'GET','GET');
  assert.equal(calls[1].init.headers.Authorization,'Bearer mock');
  assert.equal(calls[1].url.searchParams.get('sheet'),'คำขอ');
  for(const [response,code] of [[new Response('',{status:403}),'google_denied'],[new Response('<html>'),'google_export'],
    [new Response('x',{headers:{'Content-Type':'text/csv','Content-Length':'3000000'}}),'limit']]){
    await assert.rejects(fetchSheet(env,undefined,async()=>response,async()=>'mock'),new RegExp(code));
  }
});
