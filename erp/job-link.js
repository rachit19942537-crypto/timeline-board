// Job number (เลขจ๊อบ): the number of a won project. Purchase orders, the income register and letters of guarantee
// point at the project (project_id); the job number is how people find and name it. Database side: migration 0028.
// The rules here mirror erp_job_key / erp_job_keys of that migration.

export const JOB_HINT = 'เช่น JS69001 = J + ตัวอักษรบริษัท + ปี พ.ศ. 2 หลัก + ลำดับ 3 หลัก';
export const JOB_SHAPE = /^[A-Z0-9][A-Z0-9._/-]{2,19}$/;

// "js 69001" and "JS69001" are the same job.
export const jobKey = (value) => String(value ?? '').replace(/[\s ​]+/g, '').toUpperCase();

// Every job number of one cell of the old purchase history ("JS69001, JW69002").
export const jobKeys = (value) => [...new Set(String(value ?? '').split(/[,;\n\r]+/).map(jobKey).filter(Boolean))].sort();

// Empty when the number may be saved, otherwise what to tell the person. `others` = the other projects.
export function jobProblem(value, { bidResult = null, others = [] } = {}) {
  const key = jobKey(value);
  if (!key) return '';
  if (bidResult === 'lost' || bidResult === 'not_joined') return 'เลขจ๊อบใส่ได้เฉพาะโครงการที่ได้งาน';
  if (!JOB_SHAPE.test(key)) return 'เลขจ๊อบใช้ตัวอักษรอังกฤษและตัวเลข 3–20 ตัว ' + JOB_HINT;
  const taken = others.find((p) => jobKey(p.job_no) === key);
  return taken ? `เลขจ๊อบ ${key} ใช้กับโครงการ ${[taken.code, taken.name].filter(Boolean).join(' · ')} แล้ว` : '';
}

// How a project is named in a picker: job number first, so typing the number finds it.
export const projectLabel = (p) => [p?.job_no, p?.code, p?.name].filter(Boolean).join(' · ');

// Picker search: every word must be in the label; a job number also matches without its spaces.
export function matchesJobSearch(label, term) {
  const text = String(label ?? '').toLowerCase(), tight = jobKey(label).toLowerCase();
  return String(term ?? '').toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.includes(w) || tight.includes(w))
    || (Boolean(jobKey(term)) && tight.includes(jobKey(term).toLowerCase()));
}

const baht = (n) => Math.round(Number(n || 0) * 100);

// Income register rows of one job: contract amount, received, still to come. A row without an amount counts as 0 and
// is reported in `noTotal`, so the page can say what the sum leaves out.
export function incomeSummary(rows) {
  let total = 0, received = 0, noTotal = 0;
  for (const r of rows) {
    if (r.total == null) noTotal++;
    total += baht(r.total); received += baht(r.received);
  }
  const outstanding = Math.max(0, total - received);
  return { count: rows.length, total: total / 100, received: received / 100, outstanding: outstanding / 100, noTotal,
    percent: total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null };
}

// Letters of guarantee of one job: what is still held by the bank and what has come back.
export function guaranteeSummary(rows) {
  let held = 0, returned = 0, open = 0;
  for (const r of rows) {
    if (r.returned) returned += baht(r.guarantee_amount);
    else { held += baht(r.guarantee_amount); open++; }
  }
  return { count: rows.length, open, held: held / 100, returned: returned / 100 };
}

// Old purchase history of one job. `net` is in baht; a row without an amount adds nothing and is counted.
// A row that names several jobs is counted in full for each of them (`shared`): the history has no split.
export function historySummary(rows, job) {
  const key = jobKey(job);
  let net = 0, noNet = 0, shared = 0;
  const own = rows.filter((r) => key && jobKeys(r.job).includes(key));
  for (const r of own) {
    if (r.net == null) noNet++; else net += baht(r.net);
    if (jobKeys(r.job).length > 1) shared++;
  }
  return { rows: own, count: own.length, net: net / 100, noNet, shared };
}

// Projects for a picker. Before migration 0028 the column job_no does not exist: the picker then works as before.
export async function loadJobProjects(sb, columns = 'id,code,name,company_id') {
  const read = async (cols) => {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('erp_projects').select(cols).order('id').range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) return rows;
    }
  };
  try {
    return await read(columns + ',job_no');
  } catch (error) {
    if (error?.code !== '42703') throw error;
    return (await read(columns)).map((p) => ({ ...p, job_no: '' }));
  }
}

// A search box for a <select> of projects: typing a job number or part of a name narrows the options; the chosen
// option always stays. setOptions([{ value, label }]) replaces the full list (the first, empty option is kept).
export function jobPicker(select, { placeholder = 'ค้นด้วยเลขจ๊อบหรือชื่อโครงการ', inputClass = 'input' } = {}) {
  const doc = select.ownerDocument;
  const read = () => [...select.options].map((o) => ({ value: o.value, label: o.textContent }));
  let options = read();
  const input = doc.createElement('input');
  input.type = 'search'; input.className = inputClass; input.placeholder = placeholder;
  input.setAttribute('aria-label', placeholder); input.autocomplete = 'off';
  const draw = () => {
    const chosen = select.value, term = input.value.trim();
    const shown = options.filter((o) => !o.value || o.value === chosen || !term || matchesJobSearch(o.label, term));
    select.replaceChildren(...shown.map((o) => {
      const el = doc.createElement('option');
      el.value = o.value; el.textContent = o.label;
      return el;
    }));
    select.value = chosen;
    // one project left: choose it, so "type the number, press save" works
    const hits = shown.filter((o) => o.value);
    if (term && !chosen && hits.length === 1) {
      select.value = hits[0].value;
      select.dispatchEvent(new select.ownerDocument.defaultView.Event('change', { bubbles: true }));
    }
  };
  input.addEventListener('input', draw);
  // Enter in the search box must not send the form
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  return { input, setOptions(list) { options = list; draw(); }, refresh() { options = read(); input.value = ''; } };
}

// Income register form: the JOB box suggests the job numbers of the projects (typing a project name finds it too).
// Only a suggestion: any text may be typed, and the database links a row whose number matches a project.
export async function attachJobList(sb, input) {
  if (!input) return;
  try {
    const doc = input.ownerDocument, list = doc.createElement('datalist');
    list.id = 'job-list-' + Math.random().toString(36).slice(2, 8);
    for (const p of (await loadJobProjects(sb, 'id,code,name')).filter((x) => x.job_no)) {
      const option = doc.createElement('option');
      option.value = p.job_no; option.label = [p.code, p.name].filter(Boolean).join(' · ');
      list.append(option);
    }
    const help = doc.createElement('div');
    help.className = 'help';
    help.textContent = 'เลือกหรือพิมพ์เลขจ๊อบ · เลขที่ตรงกับโครงการจะผูกเข้าโครงการนั้นเอง';
    input.after(list, help);
    input.setAttribute('list', list.id);
  } catch (error) {
    console.warn('job list', error);
  }
}
