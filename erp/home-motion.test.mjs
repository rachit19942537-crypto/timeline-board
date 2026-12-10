import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countValue } from './modules/home-motion.js';

test('home counts finish at the original formatted amount in every motion mode', t => {
  let allowed=true, off=false, frames=[];
  const original = new Map(['matchMedia','document','requestAnimationFrame'].map(k=>[k,globalThis[k]]));
  t.after(()=>{for(const [k,v] of original) if(v===undefined) delete globalThis[k]; else globalThis[k]=v;});
  globalThis.matchMedia=()=>({matches:allowed});
  globalThis.requestAnimationFrame=fn=>frames.push(fn);
  globalThis.document={documentElement:{classList:{contains:()=>off}},createElement:()=>({
    dataset:{},isConnected:true,setAttribute(){},append(child){this.digits=child;}
  })};
  const formatter=new Intl.NumberFormat('th-TH',{minimumFractionDigits:2});
  const make=()=>countValue(-1240.75,v=>formatter.format(v),213.5);
  const step=now=>frames.splice(0).forEach(fn=>fn(now));
  const expected=formatter.format(-1240.75);
  const animated=make();
  step(100);step(400);
  assert.notEqual(animated.digits.textContent,expected);
  step(700);
  assert.equal(animated.digits.textContent,expected);
  const interrupted=make();step(900);off=true;step(920);
  assert.equal(interrupted.digits.textContent,expected);
  assert.equal(make().digits.textContent,expected);
  off=false;allowed=false;
  assert.equal(make().digits.textContent,expected);
  assert.equal(frames.length,0);
});
