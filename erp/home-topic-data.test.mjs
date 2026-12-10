import test from 'node:test';
import assert from 'node:assert/strict';
import { homePeriod, reportYears, topicMoney, salesTopic, waitingStages, costTopic } from './home-topic-data.js';

test('saved year modes cover whole calendar years, including December in the current year', () => {
  const today='2026-03-10';
  for(const [kind,value,year] of [['year',null,2026],['lastyear',null,2025],['pick',2022,2022]]) {
    const p=homePeriod(kind,today,value);
    assert.deepEqual([p.from,p.to,p.prevFrom,p.prevTo],[year+'-01-01',(year+1)+'-01-01',(year-1)+'-01-01',year+'-01-01']);
  }
  assert.equal(homePeriod('month',today).from,'2026-03-01');
});

test('money uses baht below a million, one decimal above and preserves missing amounts', () => {
  assert.deepEqual([null,0,999999.75,1500000,-1000000].map(topicMoney),
    ['ไม่ระบุยอด','0 บาท','1,000,000 บาท','1.5 ล้านบาท','-1.0 ล้านบาท']);
});

test('quotation values exclude drafts and cancellations; outcomes include cancellations', () => {
  const p=homePeriod('month','2026-03-10');
  const base={d:'2026-03-01',name:'TEST',v:123};
  const rows=['won','lost','sent_line','ready','draft','cancelled'].map(status=>({...base,status}));
  rows.push({...base,status:'won',d:'2026-02-01'}, {...base,status:'won',d:'2026-04-01'});
  const s=salesTopic(rows,p,'2026-03-10');
  assert.deepEqual(s.outcomes,{won:1,lost:1,waiting:2,cancelled:1});
  assert.deepEqual(s.counts.slice(-2),[1,4]);
  assert.equal(s.customers[0].cents,49200);
});

test('waiting orders count late and unknown types once and skip closed orders', () => {
  const rows=[{status:'issued',type:'import',due:'2026-02-28'},{status:'issued',type:'domestic',due:'2026-03-01'},
    {status:'partial',type:null},{status:'received',type:'import'}];
  const stages=waitingStages(rows,'2026-03-01');
  assert.deepEqual(stages.map(({total,late,domestic,import:i,unknown})=>[total,late,domestic,i,unknown]),[[2,1,1,1,0],[0,0,0,0,0],[1,0,0,0,1]]);
});

test('annual totals preserve missing values; the margin list retains both ends without overlap', () => {
  const data=Array.from({length:8},(_,i)=>({year:'2569',job_name:'TEST '+i,sales:100,total_cost:null,net:i-2}));
  const result=costTopic([...data,{year:'2568',sales:0,net:100}]);
  assert.deepEqual(result.years[0],{year:'2569',sales:80000,total_cost:null,net:1200});
  assert.deepEqual(result.margins.map(r=>r.margin),[5,4,3,0,-1,-2]);
});

test('year picker fills gaps back to printed years, Thai cost dates and fiscal labels',()=>{
  const choices = rows => reportYears(rows,2026);
  assert.deepEqual(choices([]),[2026,2025]);
  for (const row of [{printed_year:2022},{cost_date:'๑๕/๓/๒๕๖๕'},{fiscal_year:'65'},
    {fiscal_year_label:'๖๕ / งบ'},{paid_date:'2022-07-01'},{doc_date:'2022-01-01'}])
    assert.deepEqual(choices([row,{fiscal_year:'2568'}]),[2026,2025,2024,2023,2022]);
  assert.deepEqual(choices([{paid_date:'2030-01-01'},{fiscal_year:'ไม่ระบุ'}]),[2026,2025]);
});

test('a quotation without a price is counted without displaying its value as zero',()=>{
  const p=homePeriod('month','2026-03-10');
  const s=salesTopic([{d:'2026-03-02',status:'sent',v:null}],p,'2026-03-10');
  assert.equal(s.counts.at(-1),1);
  assert.equal(s.values.at(-1),null);
  assert.equal(s.outcomes.waiting,1);
});
