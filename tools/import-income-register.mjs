import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {incomeCents,decimalBaht,fiscalParts,incomeStatuses} from '../erp/income-register-data.js';

const companies=new Set(['SEI','BDS','SH','SWE']);
export function prepare(input,tabs=Object.keys(input)) {
  if (!input || Array.isArray(input) || typeof input!=='object') throw Error('Expected a tab-keyed JSON object');
  const rows=[], report=[], seen=new Set();
  for(const tab of new Set(tabs)) {
    if(!Object.hasOwn(input,tab) || !Array.isArray(input[tab]) || !tab.trim() || tab.includes('\0')) throw Error('Invalid tab');
    const stat={tab,listed:0,planned:0,skipped:0,invalid:0};
    let total=0n,received=0n;
    for(const record of input[tab]) {
      if(Array.isArray(record) && String(record[0])==='1' && record[1]?.trim?.()==='ปี' && record[2]?.trim?.()==='บริษัท') continue;
      stat.listed++;
      try {
        if (!Array.isArray(record) || !/^\d+$/.test(String(record[0])) || !Number.isSafeInteger(Number(record[0])) || Number(record[0])<1) throw Error();
        const cells=record.slice(1);
        if(cells.some(x=>typeof x!=='string' || x.includes('\0'))) throw Error();
        const [fiscal_label='',code='',agency='',division='',item='',gross='',paid='',status='',job_no='',tax_invoice_text='',received_date_text='',order='']=cells;
        if(!item.trim() && !job_no.trim()) {stat.skipped++;continue;}
        const source_ref=tab+':'+Number(record[0]);
        if(seen.has(source_ref) || !companies.has(code.trim()) || !incomeStatuses.includes(status.trim())) throw Error();
        if(order.trim() && !/^[+-]?\d{1,16}(?:\.\d{1,12})?$/.test(order.trim())) throw Error();
        const t=gross.trim()?incomeCents(gross):null, r=paid.trim()?incomeCents(paid):0n;
        seen.add(source_ref);
        rows.push({source_ref,source_cells:cells, fiscal_label,...fiscalParts(fiscal_label),code:code.trim(),
          agency,division,item,total:t===null?null:decimalBaht(t),received:decimalBaht(r),status:status.trim(),
          job_no,tax_invoice_text,received_date_text,sort_order:order.trim()||null});
        total+=t??0n;received+=r;stat.planned++;
      } catch {stat.invalid++;}
    }
    report.push({...stat,total:decimalBaht(total),received:decimalBaht(received)});
  }
  return {rows,report};
}
export function importSql({rows,report}) {
  if(report.some(r=>r.invalid)) throw Error('Invalid rows; SQL was not generated');
  const cols=['source_cells','fiscal_label','fiscal_year','budget_source','agency','division','item','total','received','status','job_no','tax_invoice_text','received_date_text','sort_order'];
  const types={source_cells:'jsonb',fiscal_year:'integer',total:'numeric',received:'numeric',sort_order:'numeric'};
  const data=JSON.stringify(rows).replaceAll("'","''");
  return `begin;
set local standard_conforming_strings=on;
insert into public.erp_income_jobs as existing (source_ref,company_id,${cols.join(',')})
select s.source_ref,(select id from public.erp_company where code=s.code),${cols.map(c=>'s.'+c).join(',')}
from jsonb_to_recordset('${data}'::jsonb) as s(source_ref text,code text,${cols.map(c=>c+' '+(types[c]||'text')).join(',')})
on conflict(source_ref) do update set company_id=excluded.company_id,${cols.map(c=>c+'=excluded.'+c).join(',')}
where existing.edited_at is null and existing.deleted_at is null and existing.source_cells is distinct from excluded.source_cells;
commit;
`;
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try {
    const [file,...args]=process.argv.slice(2), tabs=[];let out=null,dry=false;
    for(let i=0;i<args.length;i++) {
      if(args[i]==='--dry-run') dry=true;
      else if(args[i]==='--tab' && args[i+1]) tabs.push(args[++i]);
      else if(args[i]==='--sql-out' && args[i+1]) out=args[++i];
      else throw Error('Unknown or incomplete option');
    }
    if(!file || (!dry && !out) || (out && resolve(out)===resolve(file))) throw Error('Use input.json [--tab name] --dry-run or --sql-out output.sql');
    const data=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
    const batch=prepare(data,tabs.length?tabs:undefined);
    console.log(JSON.stringify(batch.report,null,2));
    if(batch.report.some(r=>r.invalid)) throw Error('Invalid rows; no SQL written');
    if(out && !dry) fs.writeFileSync(out,importSql(batch),{mode:0o600});
  } catch(e) {console.error(e instanceof SyntaxError?'Invalid JSON':e.message);process.exitCode=1;}
}
