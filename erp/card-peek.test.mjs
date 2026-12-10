import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source = readFileSync(new URL('./card-peek.js',import.meta.url),'utf8')
  .replace(/^import .*?;$/m,'').replaceAll('export function ','function ');

test('keyboard opens current values, caps related rows, and performs the original action only on request', () => {
  let current, next = 1, actions = 0, closed = 0;
  class Node extends EventTarget {
    constructor(tag, attrs={}, children=[]) { super(); this.tag=tag; this.attrs=attrs || {}; this.children=children.flat(); this.classList={add(){}}; }
    setAttribute(k,v){ this.attrs[k]=v; }
    matches(selector){return selector.split(',').includes(this.tag);}
    closest(){return this;}
    contains(target){return target===this;}
    querySelector(){return new Node('button');}
    focus(){}
    append(...nodes){this.children.push(...nodes);}
    click(){this.dispatchEvent(new Event('click',{cancelable:true}));}
  }
  const h=(tag,attrs,...kids)=>new Node(tag,attrs,kids);
  const openModal=()=>current={body:h('div'),box:h('div'),foot:h('div'),backdrop:h('div'),close(){closed++;}};
  const bind=vm.runInNewContext(source+'\ncardPeek',{h,openModal});
  const card=bind(h('button'),()=>({title:'TEST-งาน',value:next,original:true,rows:Array.from({length:10},(_,i)=>['TEST-'+i,i])}));
  card.addEventListener('click',()=>actions++);
  next=12;
  card.dispatchEvent(Object.assign(new Event('keydown',{cancelable:true}),{key:'Enter'}));
  assert.equal(current.body.children[0].children[0],12);
  assert.equal(current.body.children.find(n=>n.tag==='dl').children.length,8);
  assert.equal(actions,0);
  current.backdrop.dispatchEvent(new Event('click'));
  assert.equal(closed,1);
  next=13;
  card.click();
  assert.equal(current.body.children[0].children[0],13);
  current.foot.children[0].attrs.onclick();
  assert.equal(actions,1);
});
