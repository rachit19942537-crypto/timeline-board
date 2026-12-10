import { cardPeek } from '../card-peek.js';
// ภาพรวมโครงการ (projects/analysis): which of our companies got which job, from which department, in which fiscal
// year, for how much. A bidding job is a project (migration 0017), so this page reads erp_projects only; the rules
// for text, years, totals and the outcome are in erp/bids-data.js. A row opens its project page.
import { sb, h, icon, fmt, can, toast, dbError, pageHeader, dataTable, statusBadge, round2 } from '../core.js';
import { loadFailed } from './module-layout.js';
import { chartCard } from '../charts.js';
import { plainMoney } from '../exec-data.js';
import { companyColours, companyChip } from '../company-colour.js';
import { coloursFor } from '../chart-palette.js';
import { norm, fyLabel, fyOptions, typeOptions, deptOptions, filterBids, summarise, millions, RESULTS, PENDING, projectJobs, toCsv, NO_TYPE, NO_BRAND } from '../bids-data.js';

const FIELDS = 'id,code,name,status,company_id,quotation_id,contract_value,fiscal_year,fiscal_year_label,budget_source,dept_code,dept_name,product,quantity,unit_price,'
  + 'bid_result,winner,runner_up,bid_date,note';
const RESULT_BADGE = Object.fromEntries([...RESULTS, PENDING].map((r) => [r.key, [r.label, r.tone]]));
const NO_WINNER = 'ไม่ระบุผู้ชนะ', NO_WINNER_LABEL = 'ยังไม่ทราบผล', NO_DEPT = 'ไม่ระบุกรม';

// The filters are kept while the user moves to a project and back. fy: the fiscal year (70, or 'none'), type: the
// kind of budget (งบกองทุน, Bidding, …): "70 / งบกองทุน" and "70 / Bidding" are one year with two kinds.
const view = { fy: null, type: null, dept: null };

function ensureStyles() {
  if (document.getElementById('erp-project-analysis-css')) return;
  document.head.appendChild(h('link', { id: 'erp-project-analysis-css', rel: 'stylesheet', href: 'erp/modules/project-analysis.css' }));
}

/* ============================================================ data */

async function readAll(build) {
  const rows = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

/** Every project as an analysis row (a job cancelled by hand, with no outcome recorded, is left out). */
async function readJobs(companies) {
  // sheet_stage (migration 0038) tells a job of the "งานงบ" sheet that is still waiting; a database without it reads the rest
  const read = (fields) => readAll(() => sb.from('erp_projects').select(fields).order('contract_value', { ascending: false }).order('id'));
  const projects = await read(FIELDS + ',sheet_stage').catch(() => read(FIELDS));
  // a project still in planning counts as won when its quotation was won: only those quotations are looked up
  const ask = [...new Set(projects.filter((p) => !p.bid_result && p.quotation_id && (p.status === 'planning' || p.status === 'on_hold')).map((p) => p.quotation_id))];
  const won = new Set();
  for (let i = 0; i < ask.length; i += 100) {
    const { data, error } = await sb.from('erp_quotations').select('id').in('id', ask.slice(i, i + 100)).eq('status', 'won').is('deleted_at', null);
    if (error) throw error;
    for (const q of data || []) won.add(q.id);
  }
  const code = new Map(companies.map((c) => [c.id, c.code]));
  return projectJobs(projects, { companyCode: (p) => code.get(p.company_id) || '', quotationStatus: (p) => (won.has(p.quotation_id) ? 'won' : '') });
}

async function readCompanies() {
  const { data, error } = await sb.from('erp_company').select('id,code,short_name,name,color').order('id');
  if (error) throw error;
  return data || [];
}

/** winner text → our company row, or null (code or exact name, as the database does). */
function companyFinder(companies) {
  const byName = new Map();
  for (const c of companies) for (const name of [c.code, c.short_name, c.name]) if (norm(name) && !byName.has(norm(name))) byName.set(norm(name), c);
  return (name) => byName.get(norm(name)) || null;
}

const moneyCell = (v) => (v == null ? null : fmt.money(v));
const baht = (v) => plainMoney(Number(v) || 0);
const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
// replaceChildren() and append() write the word "null" for an empty slot: drop those first
const only = (...nodes) => nodes.flat().filter((node) => node != null && node !== false);
const winnerName = (key) => (key === NO_WINNER ? NO_WINNER_LABEL : key);
// "not recorded" groups go to the end of a chart and are never named as the largest while a named group exists
const namedFirst = (groups, blank) => [...groups.filter((g) => g.key !== blank), ...groups.filter((g) => g.key === blank)];

function winnerCell(name, find) {
  if (!name) return h('span', { class: 'dim' }, NO_WINNER_LABEL);
  const ours = find(name);
  return ours ? companyChip(ours) : h('span', { class: 'bid-other' }, name);
}

/** ปีงบ, ประเภทงบ and กรม. Returns the bar; onChange() after a change (view is already updated). */
function filterBar(all, onChange) {
  const yearSel = h('select', { class: 'input', 'aria-label': 'ปีงบประมาณ' }, h('option', { value: 'all' }, `ทุกปีงบ (${all.length})`),
    fyOptions(all).map((o) => h('option', { value: 'y:' + o.value }, `${o.label} (${o.count})`)));
  const types = typeOptions(all);
  const typeSel = h('select', { class: 'input', 'aria-label': 'ประเภทงบ' }, h('option', { value: 'all' }, 'ทุกประเภทงบ'),
    types.map((o) => h('option', { value: 't:' + o.value }, `${o.label} (${o.count})`)));
  const deptSel = h('select', { class: 'input', 'aria-label': 'กรม' }, h('option', { value: 'all' }, 'ทุกกรม'),
    deptOptions(all).map((o) => h('option', { value: 'd:' + o.value }, `${o.label} (${o.count})`)));
  // a filter that no longer has rows (the last job of a year was deleted) falls back to "all"
  if (view.fy != null && ![...yearSel.options].some((o) => o.value === 'y:' + view.fy)) view.fy = null;
  if (view.type != null && ![...typeSel.options].some((o) => o.value === 't:' + view.type)) view.type = null;
  if (view.dept != null && ![...deptSel.options].some((o) => o.value === 'd:' + view.dept)) view.dept = null;
  yearSel.value = view.fy == null ? 'all' : 'y:' + view.fy;
  typeSel.value = view.type == null ? 'all' : 't:' + view.type;
  deptSel.value = view.dept == null ? 'all' : 'd:' + view.dept;
  yearSel.addEventListener('change', () => { const v = yearSel.value.slice(2); view.fy = yearSel.value === 'all' ? null : v === 'none' ? v : Number(v); onChange(); });
  typeSel.addEventListener('change', () => { view.type = typeSel.value === 'all' ? null : typeSel.value.slice(2); onChange(); });
  deptSel.addEventListener('change', () => { view.dept = deptSel.value === 'all' ? null : deptSel.value.slice(2); onChange(); });
  const field = (label, control) => h('label', { class: 'bid-filter' }, h('span', null, label), control);
  // the kind of budget is offered only when some job states one
  return h('div', { class: 'filter-bar bid-filters' }, ...only(field('ปีงบประมาณ', yearSel), types.some((o) => o.value !== NO_TYPE) ? field('ประเภทงบ', typeSel) : null, field('กรม', deptSel)));
}

const viewWords = () => [view.fy == null ? 'ทุกปีงบ' : fyLabel(view.fy === 'none' ? null : view.fy), view.type == null ? '' : view.type === NO_TYPE ? 'ไม่ระบุประเภทงบ' : view.type,
  view.dept == null ? 'ทุกกรม' : 'กรม ' + (view.dept || NO_DEPT)].filter(Boolean).join(' · ');

function download(rows) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: `โครงการ-${fmt.today()}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`ดาวน์โหลด ${rows.length} รายการแล้ว`, 'ok');
}

/* ============================================================ page */

export async function mountProjectAnalysis(el, ctx, { openProjectForm }) {
  ensureStyles();
  let alive = true, all = [], companies = [], find = () => null;
  let pick = null; // { label, test(row) }: the bar or cell that was pressed; narrows the table below
  let dim = 'dept';

  const load = async () => {
    el.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), ' กำลังโหลดโครงการ…'));
    try {
      companies = await readCompanies();
      all = await readJobs(companies);
    } catch (err) {
      if (alive) el.replaceChildren(loadFailed(dbError(err), load));
      return;
    }
    if (!alive) return;
    find = companyFinder(companies);
    draw();
  };
  const add = () => openProjectForm(null, async (id) => { if (id) ctx.navigate(`projects/list/${id}`); else await load(); });

  function draw() {
    el.replaceChildren();
    const head = pageHeader(el, {
      title: 'ภาพรวมโครงการ',
      subtitle: 'โครงการและงานประมูลทั้งหมด: บริษัทของเราได้งานอะไร จากกรมไหน ปีงบไหน มูลค่าเท่าไร',
      actions: [
        all.length ? { label: 'ดาวน์โหลด CSV', icon: 'download', onClick: () => download(filterBids(all, view)) } : null,
        all.length ? { label: 'พิมพ์', icon: 'print', onClick: () => window.print() } : null,
        can('write') ? { label: 'เพิ่มโครงการ', icon: 'plus', primary: true, onClick: add } : null,
      ],
    });
    head.classList.add('bid-head');
    if (!all.length) {
      el.append(h('div', { class: 'card empty' },
        h('div', { class: 'big' }, icon('inbox')), h('div', { class: 't' }, 'ยังไม่มีโครงการในระบบ'),
        h('div', null, can('write') ? 'เพิ่มโครงการหรืองานประมูลได้ที่ปุ่มด้านล่าง ส่วนข้อมูลจากชีตเดิม ผู้ดูแลระบบเป็นผู้นำเข้าให้' : 'เมื่อมีการบันทึกโครงการ กราฟและรายการจะแสดงที่นี่'),
        can('write') ? h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: add }, icon('plus'), 'เพิ่มโครงการ')) : null));
      return;
    }

    const say = h('p', { class: 'bid-view', role: 'status' });
    const kpis = h('div', { class: 'kpi-grid bid-kpis' });
    const charts = h('div', { class: 'bid-grid' });
    const hosts = Object.fromEntries(['company', 'dept', 'year', 'product', 'result'].map((k) => [k, h('div', { class: 'bid-chart', dataset: { chart: k } })]));
    charts.append(hosts.company, hosts.dept, hosts.year, hosts.product, hosts.result);
    const renderers = {
      company: chartCard(hosts.company, 'มูลค่างานของแต่ละบริษัท', 'บริษัทของเราใช้สีประจำบริษัท บริษัทอื่นคนละสี · แตะแถบเพื่อดูรายการงาน'),
      dept: chartCard(hosts.dept, 'มูลค่างาน แยกตามกรม', 'เรียงจากมูลค่ามากไปน้อย · แตะแถบเพื่อดูรายการงาน'),
      year: chartCard(hosts.year, 'มูลค่างาน แยกตามปีงบ', 'ทุกประเภทงบของปีเดียวกันรวมเป็นปีเดียว · แตะแถบเพื่อดูรายการงาน'),
      product: chartCard(hosts.product, 'สินค้าที่มูลค่างานสูงสุด', 'รวมตามยี่ห้อ ไม่เกิน 8 อันดับ · แตะแถบเพื่อดูรายการงาน'),
      result: chartCard(hosts.result, 'ผลการเสนองานของเรา', 'ได้รับงาน ไม่ได้งาน ไม่ได้เข้าร่วม และงานที่ยังรอผล'),
    };
    const matrixHost = h('section', { class: 'card pad-0 bid-matrix-card' });
    const tableHead = h('div', { class: 'card-head bid-table-head' });
    const tableHost = h('div', { class: 'bid-table' });
    const anyOther = all.some((b) => b.result !== 'won');
    const table = dataTable(tableHost, {
      columns: [
        { key: 'fiscal_year_label', label: 'ปีงบ', format: (v) => v || h('span', { class: 'dim' }, 'ไม่ระบุ') },
        { key: 'dept_code', label: 'กรม', format: (v) => v || h('span', { class: 'dim' }, 'ไม่ระบุ') },
        { key: 'job_title', label: 'โครงการ', format: (v, row) => h('span', { class: 'bid-job' }, v, h('small', { class: 'num' }, row.code)) },
        { key: 'product', label: 'สินค้า' },
        { key: 'quantity', label: 'จำนวน', align: 'right', format: (v) => (v == null ? null : fmt.num(v)) },
        { key: 'unit_price', label: 'ราคา/หน่วย', align: 'right', format: moneyCell },
        { key: 'total', label: 'มูลค่ารวม', align: 'right', format: (v) => h('b', null, fmt.money(v)) },
        { key: 'winner', label: 'บริษัทที่ได้งาน', format: (v) => winnerCell(v, find) },
        ...(all.some((b) => b.runner_up) ? [{ key: 'runner_up', label: 'คู่เทียบ' }] : []),
        ...(anyOther ? [{ key: 'result', label: 'ผล', format: (v) => statusBadge(v, RESULT_BADGE) }] : []),
      ],
      rows: [], search: ['job_title', 'code', 'product', 'dept_code', 'dept_name', 'winner', 'runner_up'], pageSize: 25,
      onRow: (row) => ctx.navigate(`projects/list/${row.id}`), empty: 'ไม่มีโครงการตามตัวกรองนี้',
    });
    tableHost.querySelector('.dt-search')?.setAttribute('placeholder', 'ค้นหาชื่อโครงการ เลขที่ สินค้า หรือหน่วยงาน…');

    const setPick = (next) => { pick = next; drawTable(); if (next) tableHead.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };

    // a bar of a chart narrows the table below
    function clickable(host, labels, picks) {
      host.querySelectorAll('.hbar').forEach((row) => {
        const label = row.querySelector('.hbar-name')?.textContent;
        const at = labels.indexOf(label);
        if (at < 0 || !picks[at]) return;
        row.classList.add('bid-bar');
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.setAttribute('aria-label', `${row.getAttribute('aria-label') || label} · กดเพื่อดูรายการงาน`);
        const go = () => setPick(picks[at]);
        row.addEventListener('click', go);
        row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
      });
    }

    let rows = [];
    function drawTable() {
      const shown = pick ? rows.filter(pick.test) : rows;
      const total = shown.reduce((s, b) => round2(s + (Number(b.total) || 0)), 0);
      tableHead.replaceChildren(...only(
        h('h3', null, 'รายการโครงการ'),
        pick ? h('button', { class: 'chip bid-pick', type: 'button', title: 'กดเพื่อกลับไปดูทุกรายการ', onclick: () => setPick(null) }, 'เฉพาะ ' + pick.label, icon('close', 'sm')) : null,
        h('span', { class: 'note' }, `${fmt.num(shown.length)} รายการ · รวม ${baht(total)}`)));
      table.update(shown);
    }

    function drawMatrix(sum) {
      const dims = { dept: ['กรม', (b) => b.dept_code || NO_DEPT], year: ['ปีงบ', (b) => fyLabel(b.fy)], product: ['สินค้า', (b) => (b.brand === NO_BRAND ? 'ไม่ระบุสินค้า' : b.brand)] };
      const [word, keyOf] = dims[dim];
      const colTotals = new Map();
      for (const b of rows) colTotals.set(keyOf(b), (colTotals.get(keyOf(b)) || 0) + (Number(b.total) || 0));
      // largest first; the column of the jobs without a product goes after the named ones
      const ranked = [...colTotals].sort((a, b) => (a[0] === 'ไม่ระบุสินค้า') - (b[0] === 'ไม่ระบุสินค้า') || b[1] - a[1]).map(([k]) => k);
      const cols = ranked.slice(0, 7), rest = ranked.length > cols.length;
      const colOf = (b) => (cols.includes(keyOf(b)) ? keyOf(b) : 'อื่น ๆ');
      const heads = rest ? [...cols, 'อื่น ๆ'] : cols;
      const cell = new Map();
      for (const b of rows) {
        const key = (b.winner || NO_WINNER) + '\u0001' + colOf(b);
        const c = cell.get(key) || { total: 0, count: 0 };
        c.total += Number(b.total) || 0; c.count += 1;
        cell.set(key, c);
      }
      const max = Math.max(...[...cell.values()].map((c) => c.total), 1);
      let top = null;
      for (const [key, c] of cell) {
        const [winner, col] = key.split('\u0001');
        if (winner !== NO_WINNER && (!top || c.total > top.total)) top = { ...c, winner, col };
      }
      const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'แยกตาม' }, Object.entries(dims).map(([k, [label]]) =>
        h('button', { type: 'button', 'aria-pressed': String(dim === k), onclick: () => { dim = k; drawMatrix(sum); } }, label)));
      const matrixWinners = namedFirst(sum.byWinner, NO_WINNER);
      const matrixForeign = coloursFor(matrixWinners.filter((w) => !find(w.key)).map((w) => w.key));
      let matrixAt = 0;
      const body = matrixWinners.map((w) => {
        const ours = find(w.key);
        const tr = h('tr', null, h('th', { scope: 'row' }, w.key === NO_WINNER ? h('span', { class: 'dim' }, NO_WINNER_LABEL) : winnerCell(w.key, find)),
          heads.map((col) => {
            const c = cell.get(w.key + '\u0001' + col);
            if (!c) return h('td', { class: 'none' }, h('span', { 'aria-hidden': 'true' }, '·'), h('span', { class: 'sr-only' }, 'ไม่มีงาน'));
            const label = `${winnerName(w.key)} · ${word} ${col}`;
            return h('td', null, h('button', { type: 'button', class: 'bid-cell', style: `--w:${(0.1 + 0.55 * (c.total / max)).toFixed(3)}`, title: `${label}: ${fmt.money(c.total)} บาท จาก ${c.count} งาน · กดเพื่อดูรายการ`,
              onclick: () => setPick({ label, test: (b) => (b.winner || NO_WINNER) === w.key && colOf(b) === col }) }, h('b', null, millions(c.total)), h('small', null, `${c.count} งาน`)));
          }),
          h('td', { class: 'sum' }, h('b', null, millions(w.total)), h('small', null, `${w.count} งาน`)));
        tr.style.setProperty('--co', ours ? companyColours(ours).colour : matrixForeign[matrixAt++]);
        return tr;
      });
      const foot = h('tr', { class: 'foot' }, h('th', { scope: 'row' }, 'รวม'), heads.map((col) => {
        const list = rows.filter((b) => colOf(b) === col);
        return h('td', null, h('b', null, millions(list.reduce((s, b) => s + (Number(b.total) || 0), 0))), h('small', null, `${list.length} งาน`));
      }), h('td', { class: 'sum' }, h('b', null, millions(sum.total)), h('small', null, `${sum.count} งาน`)));
      matrixHost.replaceChildren(
        cardPeek(h('div', { class: 'card-head' }, h('h3', null, 'บริษัทไหนได้งานอะไร'), h('span', { class: 'note bid-matrix-by' }, 'แยกตาม'), seg), () => ({
          title:'บริษัทไหนได้งานอะไร', value:baht(sum.total),detail:'แยกตาม'+word,
          rows:matrixWinners.map(w=>[winnerName(w.key),baht(w.total)+' · '+w.count+' งาน']),
          onAll:()=>setPick(null)
        })),
        h('div', { class: 'bid-matrix-body' },
          top ? h('p', { class: 'chart-say' }, `${top.winner} ได้งาน${word === 'สินค้า' ? 'สินค้า' : word === 'กรม' ? 'จากกรม' : 'ใน'} ${top.col} มากที่สุด: ${baht(top.total)} จาก ${top.count} งาน`) : null,
          h('div', { class: 'exec-unit' }, 'หน่วย: ล้านบาท · ตัวเล็กคือจำนวนงาน · สีเข้มคือมูลค่ามาก'),
          h('div', { class: 'dt-scroll' }, h('table', { class: 'bid-matrix', style: `--cols:${heads.length + 1}` },
            h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'บริษัทที่ได้งาน'), heads.map((col) => h('th', { scope: 'col' }, col)), h('th', { scope: 'col', class: 'sum' }, 'รวม'))),
            h('tbody', null, body), h('tfoot', null, foot)))));
    }

    function refresh() {
      rows = filterBids(all, view);
      const sum = summarise(rows);
      const pending = rows.filter((b) => b.result === 'pending');
      const notOurs = rows.filter((b) => b.result === 'lost' || b.result === 'not_joined');
      const known = sum.count - pending.length;
      say.replaceChildren(h('b', null, 'กำลังดู: '), `${viewWords()} — ${fmt.num(sum.count)} งาน มูลค่ารวม ${baht(sum.total)}`);

      const kpi = (ico, label, value, hint, tone = '', test = () => true) => {
        const card = h('div', { class: 'kpi' + (tone ? ' ' + tone : '') },
        h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon(ico)), h('span', null, label)), h('div', { class: 'kpi-value' }, value), h('div', { class: 'kpi-hint' }, hint));
        return cardPeek(card,()=>({ title:label,value:card.querySelector('.kpi-value').textContent,detail:hint,
          rows:rows.filter(test).map(b=>[b.job_title || b.code || b.product || 'งาน',baht(b.total)]),onAll:()=>setPick({label,test}) }));
      };
      const amount = (v) => [millions(v), h('small', null, 'ล้านบาท')];
      const byDept = namedFirst(sum.byDept, NO_DEPT);
      const leader = sum.byWinner.find((w) => w.key !== NO_WINNER), topDept = byDept[0];
      kpis.replaceChildren(...only(
        kpi('money', 'มูลค่างานรวม', amount(sum.total), `${fmt.num(sum.count)} งาน · ${viewWords()}`),
        kpi('quote', 'จำนวนงานทั้งหมด', [fmt.num(sum.count), h('small', null, 'งาน')], `จาก ${byDept.filter((d) => d.key !== NO_DEPT).length} กรม · ${sum.byFy.filter((y) => y.key !== '').length} ปีงบ`),
        leader ? kpi('flag', 'บริษัทที่ได้งานมูลค่ามากที่สุด', [find(leader.key) ? companyChip(find(leader.key)) : leader.key, h('small', null, baht(leader.total))], `${leader.count} งาน · ${share(leader.total, sum.total)}% ของมูลค่ารวม`, '', b=>b.winner===leader.key) : null,
        topDept ? kpi('folder', 'กรมที่มูลค่างานมากที่สุด', [topDept.key, h('small', null, baht(topDept.total))], `${topDept.count} งาน · ${share(topDept.total, sum.total)}% ของมูลค่ารวม`, '', b=>(b.dept_code || NO_DEPT) === topDept.key) : null,
        notOurs.length ? kpi('check', 'งานที่เราได้รับ', [fmt.num(sum.results.won.count), h('small', null, `จาก ${fmt.num(known)} งานที่ทราบผล`)], `มูลค่าที่ได้รับ ${baht(sum.results.won.total)}`, 'ok', b=>b.result==='won') : null,
        pending.length ? kpi('clock', 'ยังรอผล', [fmt.num(pending.length), h('small', null, 'งาน')], `มูลค่า ${baht(sum.results.pending?.total || 0)} · เปิดโครงการเพื่อบันทึกผล`, 'warn', b=>b.result==='pending') : null));

      const bars = (host, key, groups, { say: text, colors, picks, name = 'มูลค่างาน' }) => {
        renderers[key](groups.length ? { type: 'horizontal', unit: 'บาท', labels: groups.map((g) => g.label), series: [{ name, values: groups.map((g) => g.total) }],
          notes: groups.map((g) => `${g.count} งาน`), colors, say: text } : null);
        clickable(host, groups.map((g) => g.label), picks);
      };

      // who got the job: our companies in their own colour
      const winners = namedFirst(sum.byWinner, NO_WINNER).map((w) => ({ ...w, label: winnerName(w.key), ours: find(w.key) }));
      const winnerForeign = coloursFor(winners.filter((w) => !w.ours).map((w) => w.key));
      let winnerAt = 0;
      winners.forEach((w, i) => hosts.company.style.setProperty('--bid-c' + i, w.ours ? companyColours(w.ours).colour : winnerForeign[winnerAt++]));
      const oursTotal = winners.filter((w) => w.ours).reduce((s, w) => s + w.total, 0);
      bars(hosts.company, 'company', winners, {
        name: 'มูลค่างาน', colors: winners.map((_, i) => '--bid-c' + i),
        say: leader ? `${leader.key} ได้งานมูลค่ามากที่สุด ${baht(leader.total)} จาก ${leader.count} งาน`
          + (winners.filter((w) => w.ours).length > 1 ? ` · บริษัทของเรารวมกัน ${baht(oursTotal)} (${share(oursTotal, sum.total)}% ของมูลค่างานทั้งหมด)` : '') : 'ยังไม่มีงานที่ทราบผล',
        picks: winners.map((w) => ({ label: w.key === NO_WINNER ? NO_WINNER_LABEL : 'บริษัท ' + w.key, test: (b) => (b.winner || NO_WINNER) === w.key })),
      });
      const depts = byDept.map((d) => ({ ...d, label: d.key }));
      bars(hosts.dept, 'dept', depts, {
        say: topDept ? `กรมที่มูลค่างานมากที่สุดคือ ${topDept.key}: ${baht(topDept.total)} จาก ${topDept.count} งาน (${share(topDept.total, sum.total)}% ของทั้งหมด)` : '',
        picks: depts.map((d) => ({ label: 'กรม ' + d.key, test: (b) => (b.dept_code || NO_DEPT) === d.key })),
      });
      const years = sum.byFy.map((y) => ({ ...y, label: fyLabel(y.key) }));
      const topYear = [...namedFirst(years, '')].sort((a, b) => Boolean(b.key) - Boolean(a.key) || b.total - a.total)[0];
      bars(hosts.year, 'year', years, {
        say: years.length > 1 ? `ปีงบที่มูลค่างานมากที่สุดคือ ${topYear.label}: ${baht(topYear.total)} จาก ${topYear.count} งาน` : years.length ? `${years[0].label}: ${baht(years[0].total)} จาก ${years[0].count} งาน` : '',
        picks: years.map((y) => ({ label: y.label, test: (b) => (b.fy ?? '') === y.key })),
      });
      // by brand ("Dipper", "P-Tec" and "SEBA" are one brand); the jobs without a product come last, after the top 8
      const named = sum.byBrand.filter((p) => p.key !== NO_BRAND), blank = sum.byBrand.find((p) => p.key === NO_BRAND);
      const products = [...named.slice(0, 8), ...(blank ? [blank] : [])].map((p) => ({ ...p, label: p.key }));
      bars(hosts.product, 'product', products, {
        say: named.length ? `ยี่ห้อที่มูลค่างานสูงสุดคือ ${named[0].key}: ${baht(named[0].total)} จาก ${named[0].count} งาน` + (blank ? ` · มี ${blank.count} งานที่ไม่ได้ระบุสินค้า` : '')
          : blank ? `ทั้ง ${blank.count} งานไม่ได้ระบุสินค้า` : '',
        picks: products.map((p) => ({ label: p.key === NO_BRAND ? 'ไม่ระบุสินค้า' : 'ยี่ห้อ ' + p.key, test: (b) => b.brand === p.key })),
      });
      // the outcome only tells something when a job was not ours or is still open
      const showResult = notOurs.length > 0 || pending.length > 0;
      hosts.result.hidden = !showResult;
      if (showResult) {
        const r = sum.results, groups = [...RESULTS, PENDING].map((x) => ({ label: x.label, key: x.key, ...(r[x.key] || { count: 0, total: 0 }) })).filter((g) => g.count);
        bars(hosts.result, 'result', groups, {
          colors: groups.map((g) => ({ won: '--success', lost: '--danger', not_joined: '--bid-other-bar', pending: '--warning' })[g.key]),
          // no job is recorded as lost (the "งานงบ" sheet keeps none): a rate would read 100 % for that reason alone
          say: sum.noLost ? `ได้งาน ${fmt.num(r.won.count)} งาน (${baht(r.won.total)}) · รอผล ${fmt.num(pending.length)} งาน`
            + ` · ไม่มีงานที่บันทึกว่าไม่ได้งาน (ชีตงานงบไม่ได้เก็บงานที่ไม่ได้) จึงไม่คิดอัตราการได้งาน`
            : sum.joined ? `ทราบผลแล้ว ${sum.joined} งานที่เราเสนอ ได้รับ ${r.won.count} งาน (${Math.round(sum.winRate * 100)}%) · มูลค่าที่ได้รับ ${baht(r.won.total)} จากที่เสนอ ${baht(r.won.total + r.lost.total)}`
            + (pending.length ? ` · รอผลอีก ${pending.length} งาน` : '') : pending.length ? `ยังรอผล ${pending.length} งาน` : 'ยังไม่มีงานที่เราเข้าร่วม',
          picks: groups.map((g) => ({ label: g.label, test: (b) => b.result === g.key })),
        });
      }
      if (pick) pick = null;
      drawMatrix(sum);
      drawTable();
    }

    el.append(filterBar(all, refresh), say, kpis, charts, matrixHost, h('section', { class: 'card pad-0 bid-table-card' }, tableHead, tableHost));
    refresh();
  }

  await load();
  return () => { alive = false; };
}
