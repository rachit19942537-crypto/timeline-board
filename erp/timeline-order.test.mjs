import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const page = fs.readFileSync(new URL('../timeline.html',import.meta.url),'utf8');
const functions = ['moveInList','tasksInLane'].map(name => {
  const start = page.indexOf('function ' + name + '(');
  assert.notEqual(start,-1);
  return page.slice(start,page.indexOf('\n}',start)+2);
});
const context = vm.createContext({STATE:{positions:new Map([['b',1]])}, UNCATEGORIZED:{id:'none'}});
vm.runInContext(functions.join('\n'),context);

test('reorder relative to a sibling or append to another lane, keeping every other item', () => {
  const ids=['a','b','c'];
  assert.deepEqual([...context.moveInList(ids,'a','b',true)],['b','a','c']);
  assert.deepEqual([...context.moveInList(ids,'c','a',false)],['c','a','b']);
  assert.deepEqual([...context.moveInList(ids,'d',null,false)],['a','b','c','d']);
  assert.deepEqual(ids,['a','b','c']);
});

test('manual positions lead, new items follow in date order and reset restores chronological order', () => {
  const tasks=['a','b','c'].map((id,i)=>({id,title:id,category_id:'x',start_date:'2026-01-0'+(i+1)}));
  assert.deepEqual(context.tasksInLane(tasks,{id:'x'}).map(t=>t.id),['b','a','c']);
  context.STATE.positions.clear();
  assert.deepEqual(context.tasksInLane(tasks,{id:'x'}).map(t=>t.id),['a','b','c']);
});
