import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { handler, DEFAULT_MODEL, LIMIT } from '../supabase/functions/erp-cost-ai/service.js';

const quote = { currency:'USD', supplier:'Example Instruments Co.', items:[
  {name:'Sample laser module',qty:2,unitPrice:150,lineTotal:300},
  {name:'Survey tripod',qty:3,unitPrice:60,lineTotal:180},
  {name:'Cable set',qty:4,unitPrice:5,lineTotal:20},
], goodsSubtotal:500, shipping:40, grandTotal:540 };
const fixtures = name => readFileSync(new URL('./fixtures/cost-ai/'+name,import.meta.url));
const pdf = fixtures('usd-multi.pdf');
function mock({ user = {role:'staff',active:true,menu_groups:['cost']}, identity='sample', secrets={}, reply, fields=quote } = {}) {
  const calls = [];
  const service = handler({
    env:key => ({OPENAI_API_KEY:'fake-unit-test',...secrets})[key],
    client:() => ({
      auth:{ getUser:async () => ({data:{user:{id:identity}}}) },
      from:table => {
        assert.equal(table,'erp_users');
        return { select:() => ({ eq:(col,id) => {
          assert.equal(col,'auth_user_id'); assert.equal(id,identity);
          return {maybeSingle:async () => ({data:user})};
        } }) };
      },
    }),
    fetchImpl:async (url, opts) => {
      assert.equal(url,'https://api.openai.com/v1/responses');
      calls.push(JSON.parse(opts.body));
      return reply || Response.json({status:'completed',output:[{type:'message',content:[
        {type:'output_text',text:JSON.stringify(fields)},
      ]}]});
    },
  });
  const post = (body=pdf, mime='application/pdf', auth='Bearer fictional') => service(new Request('https://example.invalid',{
    method:'POST',headers:{authorization:auth,'content-type':mime},body,
  }));
  return {calls,post};
}

test('cost extraction uses inline PDF and image bytes, strict schema and no response storage',async () => {
  for (const [file,mime] of [['usd-multi.pdf','application/pdf'],['thb-local.pdf','application/pdf'],['thb-angled.jpg','image/jpeg']]) {
    const {post,calls} = mock();
    const bytes=fixtures(file);
    const res=await post(bytes,mime);
    assert.deepEqual(await res.json(),{ok:true,fields:quote});
    const [body]=calls;
    assert.equal(body.model,DEFAULT_MODEL);
    assert.equal(body.store,false);
    assert.equal(body.text.format.strict,true);
    assert.deepEqual(body.text.format.schema.required.sort(),Object.keys(quote).sort());
    const doc=body.input[0].content[1];
    assert.equal(doc.type,mime==='application/pdf'?'input_file':'input_image');
    assert.equal(doc.file_data || doc.image_url,'data:'+mime+';base64,'+bytes.toString('base64'));
  }
  const {post,calls}=mock({secrets:{ERP_COST_AI_MODEL:'fixture-model'}});
  await post(); assert.equal(calls[0].model,'fixture-model');
});

test('denied users, invalid sessions, missing configuration, and bad files never reach model',async () => {
  for (const user of [{active:false,role:'admin'},{active:true,role:'staff',menu_groups:[]},
    {active:true,role:'viewer',menu_hidden:['cost/calc']},{active:true,role:'other'}]) {
    const {post,calls}=mock({user}); assert.equal((await post()).status,403); assert.equal(calls.length,0);
  }
  const {post,calls}=mock();
  assert.equal((await post(pdf,'application/pdf','')).status,401);
  assert.equal((await mock({identity:null}).post()).status,401);
  assert.equal((await post(pdf,'image/png')).status,415);
  assert.equal((await post(pdf,'text/html')).status,415);
  assert.equal((await post(Buffer.alloc(LIMIT+1))).status,413); assert.equal(calls.length,0);
  const empty=mock({secrets:{OPENAI_API_KEY:''}});
  assert.equal((await (await empty.post()).json()).code,'key'); assert.equal(empty.calls.length,0);
});

test('only ten attempts per user reach OpenAI within the window',async () => {
  const {post,calls}=mock();
  for(let i=0;i<10;i++) assert.equal((await post()).status,200);
  assert.equal((await (await post()).json()).code,'limit'); assert.equal(calls.length,10);
});

test('unreadable output, refusals, malformed fields and provider errors return safe Thai messages',async () => {
  for (const [options,code] of [
    [{fields:{...quote,unexpected:'private detail'}},'unreadable'],
    [{fields:{...quote,currency:'private detail'}},'unreadable'],
    [{fields:{...quote,items:[{...quote.items[0],qty:'private detail'}]}},'unreadable'],
    [{reply:Response.json({status:'incomplete',output:[]})},'unreadable'],
    [{reply:Response.json({status:'completed',output:[{type:'message',content:[{type:'refusal'}]}]})},'unreadable'],
    [{reply:Response.json({error:{code:'insufficient_quota',message:'private detail'}},{status:429})},'quota'],
    [{reply:new Response('private detail',{status:500})},'service'],
  ]) {
    const result=await (await mock(options).post()).json();
    assert.equal(result.code,code); assert.match(result.message,/[ก-๙]/); assert.doesNotMatch(JSON.stringify(result),/private detail/);
  }
});

test('calculator fills its existing cost fields using the shell session and blocks standalone reading', async () => {
  const html = readFileSync(new URL('../cost.html', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('./modules/cost.js', import.meta.url), 'utf8');
  const bridge = shell.slice(shell.indexOf('frame.readQuotation ='),shell.indexOf('frame.src ='));
  const extract = html.slice(html.indexOf('async function extractQuote'),html.indexOf('function resetDefaults'));
  const frame = {}, src = {}, elements = {}, messages = [];
  const file = new Blob([pdf],{type:'application/pdf'});
  const mocked = mock();
  const sb = {
    auth:{ getSession:async () => ({data:{session:{}}}) },
    functions:{ invoke:async (name,opts) => {
      assert.equal(name,'erp-cost-ai');
      const response = await mocked.post(opts.body,opts.headers['Content-Type']);
      return {data:await response.json()};
    } },
  };
  runInNewContext(bridge,{frame,sb,Blob});
  const window = {frameElement:frame};
  const context = {window, $:id=>elements[id] ||= {}, curSrc:()=>src,
    canWrite:()=>false, renderSrcTabs(){},renderSrcEditor(){},recompute(){},
    alert:t=>messages.push(t), fmt:String, activeSrc:0};
  const read = runInNewContext(extract+'; extractQuote',context);
  await read({files:[file]});
  assert.equal(src.currency,'USD'); assert.equal(src.type,'import');
  assert.equal(src.qty,9); assert.equal(src.goodsTotal,500); assert.equal(src.ship,40);
  assert.equal(src.quoteTotal,540); assert.equal(src.name,quote.supplier);
  assert.equal(elements.btnExtract.disabled,false);
  window.frameElement=null;
  await read({files:[file]});
  assert.match(messages.at(-1),/เข้าสู่ระบบ/);
  assert.equal(mocked.calls.length,1);
});
