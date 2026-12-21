import { cardPeek } from '../card-peek.js';
import { homeTopics } from './home-topics.js';
import { homePeriod, reportYears } from '../home-topic-data.js';
import { periodRoute } from '../overview-period.js';
// Current work, project charts and the shared reporting period on the home page.
import { sb, user, h, icon, fmt, dbError, openModal } from '../core.js';
import { homePersonal } from './home-personal.js';
import { personalCharts } from './home-personal-data.js';
import { companyChip } from '../company-colour.js';
import { documentPages } from '../document-year.js';
import { selectPurchaseOrderList, selectQuotationList, selectWaitingQuotationRequests } from '../document-lists.js';
import { context, documentDate, costYear, amount, poBaht } from '../chart-data.js';
import * as X from '../exec-data.js';
import {
  dialogGroups, periodWords, netAnswer, payables, splitSay, thaiDate,
  projectStatusOverview, todoQuotesOverview, importOrdersOverview, importJobsOverview, importJobRows, projectStageOverview, fiscalYearOf, projectCustomerSummary,
} from '../home-data.js';
import { columnChart } from '../charts.js';
import { shares, RANK_LIMIT, RANK_LIMIT_NARROW } from '../chart-shape.js';

import { countValue, emptyArt, slidePick } from './home-motion.js';
import { chartColour } from './purchase-history-charts.js';
import { stageColour } from '../chart-palette.js';

const PERIOD_KEY = 'erp-home-period';
const PO_WAITING = ['issued', 'sent', 'ordered', 'partial'];
const PROJECT_FIELDS = 'code,job_no,name,status,bid_result,contract_value,end_date,company_id,customer_id,dept_code,dept_name,fiscal_year,fiscal_year_label,customer:erp_customers(name)';
// the project chart counts the fiscal year of the period buttons, or every year: kept while the page is redrawn
let customerScope = 'year';
const DEFAULT_COMPANIES = { 1: { id: 1, code: 'SEI' }, 2: { id: 2, code: 'BDS' }, 3: { id: 3, code: 'SH' }, 4: { id: 4, code: 'SWE' } };

/* ---------- rows: each table is read once per page view, on first use */
function sources(today, visible) {
  const env = context({ today });
  const memo = new Map();
  const once = (key, run) => () => { if (!memo.has(key)) memo.set(key, run()); return memo.get(key); };
  const num = (v) => amount(v) ?? 0;
  const out = {
    quotes: once('quotes', async () => (await env.rows('erp_quotations',
      'doc_date,date_label,total,status,customer_id,customer:erp_customers(name),party:form_data->>customer', q => q.is('deleted_at', null)))
      .map(r => ({ d:documentDate(r), v:amount(r.total), status:r.status, customer_id:r.customer_id,
        name:r.customer?.name || r.party || 'ไม่ระบุลูกค้า' }))),
    invoices: once('invoices', () => env.rows('erp_invoices', 'doc_date,due_date,total,paid_amount,status', (q) => q.in('status', ['issued', 'partial', 'paid']))),
    // what customers still owe comes from the register of payments per job (the owner asked on 2026-12-06)
    incomeJobs: once('incomeJobs', () => env.rows('erp_income_jobs', 'total,received,job_no,item,agency,division,company_id', (q) => q.is('deleted_at', null))),
    receipts: once('receipts', async () => (await env.rows('erp_income_cash', 'doc_date,amount,job_no,item,agency,company_id')).map((r) => ({ d: r.doc_date, v: num(r.amount), code: r.job_no || '', title: r.item || '', party: r.agency || '', company_id: r.company_id }))),
    expenses: once('expenses', async () => X.paidExpenseRows(await env.rows('erp_expenses', 'paid,paid_date,amount,vat_amount,doc_no,category,description,supplier:erp_suppliers(name)', q => q.eq('paid', true).not('paid_date', 'is', null)), r => ({ code: r.doc_no || '', category: r.category || '', title: r.description || '', party: r.supplier?.name || '' }))),
    // recorded but not paid yet: the same rows as the "ค้างจ่าย" card of the expenses page.
    // context() keeps one answer per table, so this second question to erp_expenses needs a context of its own.
    unpaid: once('unpaid', () => context({ today }).rows('erp_expenses', 'amount,vat_amount,doc_date,doc_no,company_id,category,description,supplier:erp_suppliers(name)', (q) => q.eq('paid', false))),
    companies: once('companies', () => env.rows('erp_company', 'code,color').catch(() => [])),
    // sheet_stage exists from migration 0038 on: without it the stage is worked out from status and outcome
    projectRows: once('projectRows', () => env.rows('erp_projects', PROJECT_FIELDS + ',sheet_stage')
      .catch(() => context({ today }).rows('erp_projects', PROJECT_FIELDS))),
    waitingRequests: once('waitingRequests', () => documentPages(() => selectWaitingQuotationRequests(undefined,
      'id,sheet_row,customer,contact,product,spec,due,channel,budget,sheet_received_at').order('id'))),
    draftQuotes: once('draftQuotes', () => documentPages(() => selectQuotationList('drafts',
      'id,company_id,doc_no,doc_date,date_label,created_at,title,total,customer:erp_customers(name),customer_text:form_data->>customer').order('id'))),
    importWaiting: once('importWaiting', () => {
      const fields = ['id,company_id,doc_no,doc_date,expected_date,status,total,currency,exchange_rate,supplier:erp_suppliers(name),vendor_name:form_data->>vendorName,ref:form_data->>ref'];
      if (visible('projects/list')) fields.push('project:erp_projects(code,job_no,name)');
      if (visible('purchase/shipments')) fields.push('shipments:erp_shipments!erp_shipments_po_id_fkey(ref_no,status,etd,eta)');
      return documentPages(() => selectPurchaseOrderList('import-receive', fields.join(',')).order('id'));
    }),
    // the tracker page's own jobs (migration 0041); only read when the account sees that page
    importJobs: once('importJobs', () => env.rows('erp_import_jobs', 'id,ref_no,maker,product,job_no,state,step,cancel_reason,next_action,next_date,contract_due', (q) => q.is('deleted_at', null))),
    importDrafts: once('importDrafts', () => visible('quotation-purchase/import')
      ? documentPages(() => selectPurchaseOrderList('import', 'id,total,currency,exchange_rate').eq('status', 'draft').order('id'))
      : Promise.resolve(null)),
    orders: once('orders', async () => (await env.rows('erp_purchase_orders', 'status,total,currency,exchange_rate,expected_date,purchase_type',
      (q) => q.is('deleted_at', null).in('status', PO_WAITING))).map((r) => ({ status: r.status, baht: poBaht(r), due: r.expected_date || null, type: r.purchase_type || '' }))),
    jobs: once('jobs', async () => (await env.rows('erp_cost_reports','job_name,cost_date,fiscal_year,sales,total_cost,net'))
      .map(r => ({ ...r, year:costYear(r) }))),

  };
  return out;
}

/* ---------- small pieces */
const splitMoney = (baht) => { const t = X.plainMoney(baht); const i = t.indexOf(' '); return [t.slice(0, i), t.slice(i + 1)]; };
const exact = (baht) => fmt.money(baht) + ' บาท';
const shortThaiDate = (ymd) => {
  const [y, m, d] = String(ymd || '').split('-').map(Number);
  return y && m && d ? `${d} ${X.MONTH_SHORT[m - 1]} ${String(y + 543).slice(-2)}` : '—';
};
const trendIcon = (dir) => icon(dir === 'up' || dir === 'new' ? 'trend-up' : dir === 'down' ? 'trend-down' : 'minus');
const wait = (w, hgt) => h('span', { class: 'skeleton', style: `display:inline-block;width:${w};height:${hgt}px` });

/**
 * Projects per customer as ranked columns (8 and "อื่น ๆ", 5 and "อื่น ๆ" on a narrow screen), with the choice
 * "ปีงบ NN | ทุกปีงบ" above them. A column opens the project list with the same projects, also "อื่น ๆ": the summary
 * is folded once per width, so each remainder knows its own projects. The sentence of the card follows the choice.
 */
function customerBars(rows, fy) {
  const host = h('div', { class: 'ov-customers' });
  const folded = (top) => {
    const scope = { focusYear: fy, allYears: customerScope === 'all' };
    const story = projectCustomerSummary(rows, { ...scope, top });
    // the column of projects without a customer takes one of the places
    return story.bars.some((b) => b.kind === 'none') && top > 1 ? projectCustomerSummary(rows, { ...scope, top: top - 1 }) : story;
  };
  const columns = (story) => story.bars.map((b) => ({
    label: b.label, value: b.baht, key: b.key || b.label, other: b.kind === 'others', exact: b.description, note: X.count(b.count) + ' งาน',
    hint: 'เปิดรายการโครงการ', open: () => { location.hash = '#/' + b.route; },
    parts: ['pipeline', 'won', 'done'].map((key) => ({ value: b.groups[key].baht, cls: 'customer-' + key })),
  }));
  const draw = (first) => {
    // The home year picker replaces the entire chart asynchronously. Read the
    // current on-screen heights before it swaps the body, including mid-transition.
    const previous = first ? document.querySelector('.home-dashboard .ov-chart .ov-customers') : host;
    const heights = new Map();
    if (previous && !document.documentElement.matches('.fx-off,.fx-paused') &&
        matchMedia('screen and (prefers-reduced-motion: no-preference)').matches) {
      for (const col of previous.querySelectorAll('.vcol[data-k]:not(.vcol-other)')) {
        const plot = col.querySelector('.vcol-plot').getBoundingClientRect();
        if (!plot.width) continue;
        const bar = col.querySelector('.vcol-bar')?.getBoundingClientRect();
        heights.set(col.dataset.k, { height: bar?.height || 0, bottom: bar ? plot.bottom - bar.bottom - 1 : 0 });
      }
    }
    const story = folded(RANK_LIMIT), small = folded(RANK_LIMIT_NARROW);
    const pick = (scope, label) => h('button', { type: 'button', 'aria-pressed': String((story.allYears ? 'all' : 'year') === scope),
      onclick: () => {
        if (customerScope === scope) return;
        // A longer customer name can wrap the headline above this switch.
        // Compensate only for the actual movement of the switch in this redraw.
        const page = host.closest('.page');
        const before = host.getBoundingClientRect().top;
        customerScope = scope;
        draw(false);
        const shift = host.getBoundingClientRect().top - before;
        if (page && Math.abs(shift) >= 1) page.scrollTop += shift;
      } }, label);
    host.replaceChildren(...[
      h('div', { class: 'seg', role: 'group', 'aria-label': 'ปีงบที่นับ', style: 'margin-bottom:12px' }, pick('year', `ปีงบ ${fy}`), pick('all', 'ทุกปีงบ')),
      h('div',{class:'customer-key'},h('span',null,'แต่ละลูกค้าคนละสี · ในแท่งเดียวกัน สีเข้มคือยังไม่ได้งาน สีกลางคือได้งานแล้วรอส่งหรือรอเก็บเงิน สีอ่อนคือรับเงินแล้วหรือปิดงาน')),
      columnChart(columns(story), { previousHeights: heights, unit: 'บาท', hi: story.bars[0]?.kind !== 'none', narrowRows: columns(small), label: 'มูลค่าโครงการแยกลูกค้า' }),
      story.note ? h('p', { class: 'exec-note' }, icon('info'), h('span', null, story.note)) : null,
      story.more ? h('p', { class: 'exec-note' }, h('span', null, story.more)) : null,
    ].filter(Boolean));
    if (!first) {
      host.querySelector('.seg [aria-pressed="true"]')?.focus({ preventScroll: true });
      const box = host.closest('.ov-chart'), [head, rest] = splitSay(story.say);
      if (box) { box.querySelector('.ov-chart-title').textContent = head; box.querySelector('.ov-chart-sub').textContent = rest; }
    }
    return story;
  };
  const story = draw(true);
  return { story: { say: story.say, empty: story.empty }, chart: host };
}

/** Projects per work status: columns in the order of the work (not ranked), each opens its projects. */
function projectDistribution(pills) {
  const total = pills.reduce((n, p) => n + p.count, 0), percent = shares(pills.map((p) => p.count));
  return h('div', { class: 'ov-distribution' }, columnChart(pills.map((p, i) => ({
    label: p.label, value: p.count, key: p.key, colour: chartColour(stageColour(p.key)), note: X.decimal(percent[i]) + '%',
    exact: p.label + ' · ' + X.count(p.count) + ' โครงการ · ' + X.decimal(percent[i]) + '%',
    hint: 'เปิดรายการโครงการ', ...(p.route ? { open: () => { location.hash = '#/' + p.route; } } : {}),
  })), { unit: 'โครงการ', unitLabel: 'โครงการทั้งหมด ' + X.count(total) + ' โครงการ', label: 'จำนวนโครงการตามสถานะ' }));
}
// Card "สถานะของต่างประเทศ" follows this page when the account sees it; otherwise it counts import POs as before.
const TRACKING_ROUTE = 'purchase/tracking';
const executiveMenus = {
  importTracking: TRACKING_ROUTE,
  projects: 'projects/list',
  quoteRequests: 'quotation/requests',
  quoteDrafts: 'quotation/drafts',
  importReceive: 'quotation-purchase/import-receive',
  quotation: 'quotation/quotes',
  invoices: 'finance/invoices',
  income: 'finance/income-register',
  receipts: 'finance/income-register',
  expenses: 'finance/expenses',
  purchase: 'quotation-purchase/receive',
  cost: 'cost/history',
};
export const hasExecMenu = (visible) => Object.values(executiveMenus).some(visible);

/* ---------- the view */
/** Current balances, project charts and the permitted company figures. */
export function mountExec({ today, visible, accountId = user()?.id }) {
  const show = Object.fromEntries(Object.entries(executiveMenus).map(([key, route]) => [key, visible(route)]));
  if (!Object.values(show).some(Boolean)) return { top: null, charts: null, topics:null, stop() {} };
  let alive = true;
  let src = sources(today, visible);
  const thisYear = Number(today.slice(0, 4));
  let kind = 'year', pickYear = null;
  try {
    const saved = JSON.parse(localStorage.getItem(PERIOD_KEY) || 'null');
    if (saved && ['year', 'lastyear', 'pick'].includes(saved.kind)) { kind = saved.kind; pickYear = Number.isInteger(saved.year) ? saved.year : null; }
    if (kind === 'pick' && !(pickYear < thisYear - 1)) kind = 'year';
  } catch {}

  /* --- period switch: one choice for every number and chart that depends on a period */
  const monthButton = h('button', { type:'button', class:'seg-btn', onclick:()=>choose('month',null) }, 'เดือนนี้');
  const yearSel = h('select', { class:'input seg-year', 'aria-label':'เลือกดูทั้งปี พ.ศ.', onchange:()=>{
    const year = Number(yearSel.value);
    choose(year === thisYear ? 'year' : year === thisYear - 1 ? 'lastyear' : 'pick', year);
  }});
  const years = new Set([thisYear, thisYear-1]);
  if (kind === 'pick') years.add(pickYear);
  const renderYears = () => {
    // While the month is active, the current year must still be selectable in one click.
    yearSel.replaceChildren(h('option',{hidden:true,disabled:true,value:''},'ปี '+(thisYear+543)),
      ...[...years].sort((a,b)=>b-a).map(y=>h('option',{value:String(y)},'ปี '+(y+543))));
    yearSel.value = kind === 'month' ? '' : String(homePeriod(kind,today,pickYear).year);
  };
  renderYears();
  async function fillYears() {
    // Printed years and SQL dates sort chronologically. Cost dates and fiscal labels are free text.
    async function earliest(table, field, filter = q => q) {
      const query = sb.from(table).select(field).not(field,'is',null);
      const {data,error} = await filter(query).order(field).limit(1);
      if (error) throw error;
      return data;
    }
    const cash = show.invoices && show.receipts && show.expenses;
    const reads = [
      show.quotation && earliest('erp_quotations','printed_year',q=>q.is('deleted_at',null)),
      show.purchase && earliest('erp_purchase_orders','printed_year',q=>q.is('deleted_at',null)),
      show.invoices && (cash || visible('finance/receipts')) && earliest('erp_invoices','doc_date',q=>q.in('status',['issued','partial','paid'])),
      cash && earliest('erp_income_cash','doc_date'),
      cash && earliest('erp_expenses','paid_date',q=>q.eq('paid',true)),
      show.cost && context({today}).rows('erp_cost_reports','cost_date,fiscal_year'),
      show.projects && src.projectRows(),
    ].filter(Boolean);
    for (const result of await Promise.allSettled(reads)) {
      if (result.status === 'fulfilled') {
        for (const year of reportYears(result.value,thisYear)) years.add(year);
      }
      else console.warn('home: year picker source unavailable',result.reason);
    }
    if(alive)renderYears();
  }
  const now = h('p', { class: 'exec-period-now', role: 'status' });
  const workCards = h('div', { class: 'ov-cards' });
  const workGroup = h('section', { class: 'ov-group' },
    h('h3', { class: 'ov-group-title' }, 'สถานะงานวันนี้', h('span', { class: 'note' }, 'กดที่กล่องเพื่อดูรายการ')), workCards);
  const todayCards = h('div', { class: 'ov-cards' });
  const todayGroup = h('section', { class: 'ov-group' },
    h('h3', { class: 'ov-group-title' }, 'ยอดค้าง ณ วันนี้', h('span', { class: 'note' }, 'ไม่เปลี่ยนตามช่วงเวลาที่เลือก')), todayCards);
  const cashStrip = h('div', { class: 'ov-cash-strip', role: 'region', 'aria-label': 'สรุปเงินเข้าและเงินออกตามช่วงเวลา' });
  const yearWrap = h('span',{class:'home-year-wrap'},yearSel);
  const periodBar = h('div', { class: 'exec-period ov-period', role: 'group', 'aria-label': 'ช่วงเวลาที่แสดง' },
    h('span', { class: 'exec-period-label' }, 'ดูตัวเลขของ'), yearWrap, now);
  const how = h('details', { class: 'ov-how' }, h('summary', null, icon('info', 'sm'), 'ตัวเลขเหล่านี้นับอย่างไร'), h('ul'));
  const chartGrid = h('div', { class: 'ov-chart-grid' });
  const chartHead = h('div', { class: 'section-head' }, h('h3', null, 'กราฟสรุป'), h('span', { class: 'note' }, 'โครงการตามปีงบประมาณและสถานะงาน ณ วันนี้'));
  const top = h('div', { class: 'ov-top' },
    h('div', { class: 'ov-answers' }, workGroup, todayGroup),
    cashStrip,
    how);
  const charts = h('div', { class: 'ov-charts' }, chartHead, chartGrid);
  const topics = homeTopics({show,visible,source:()=>src,reload:()=>{src=sources(today,visible);},period:()=>homePeriod(kind,today,pickYear),today});
  const personal = homePersonal({
    accountId, workCards, chartGrid, chartHead,
    topicPanel: topics?.section.querySelector('[role=tabpanel]'),
    charts: personalCharts(show, visible),
  });
  top.prepend(personal.section);
  if (show.projects) charts.prepend(periodBar);
  else if (topics) topics.section.insertBefore(periodBar,topics.section.children[1]);

  function choose(k, year) {
    slidePick(kind==='month' ? monthButton : yearWrap,k==='month' ? monthButton : yearWrap);
    kind = k; pickYear = year;
    try { localStorage.setItem(PERIOD_KEY, JSON.stringify({ kind, year: pickYear })); } catch {}
    draw();
  }
  const failed = (e) => h('div', { class: 'empty small' }, h('div', null, 'โหลดข้อมูลส่วนนี้ไม่สำเร็จ'), h('div', { class: 'dim' }, dbError(e)),
    h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn small', type: 'button', onclick: () => { src = sources(today, visible); drawToday(); draw(); } }, 'ลองใหม่')));

  const asOf = `ยอด ณ วันที่ ${thaiDate(today)}`;

  function deadline(date, today, windowDays = 7) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
    const time = Date.parse(date);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) return '';
    const days = (time - Date.parse(today)) / 86400000;
    if (days < 0) return 'late';
    if (days === 0) return 'today';
    return days <= windowDays ? 'soon' : '';
  }

  const deadlineLabels = { late: 'เลยกำหนด', today: 'ครบกำหนดวันนี้', soon: 'ใกล้ถึงกำหนด' };

  function deadlineCounts(dates, today, windowDays) {
    const counts = { late: 0, today: 0, soon: 0 };
    for (const date of dates) {
      const status = deadline(date, today, windowDays);
      if (status) counts[status]++;
    }
    return Object.entries(counts).filter(([, count]) => count > 0);
  }

  function duePill(status, text = deadlineLabels[status]) {
    return h('span', { class: 'ov-due-pill', dataset: { due: status } }, text);
  }
  function dueSuffix(date) {
    const status = deadline(date, today);
    return status === 'today' || status === 'soon' ? duePill(status) : null;
  }

  async function cashDialog(kind, label, ico, to, period, snapshot) {
    const isToday = ['owed', 'owe', 'projects', 'todoQuotes', 'importOrders'].includes(kind);
    const rangeText = isToday ? asOf : periodWords(period, today).range;
    const badgeText = isToday ? 'ณ วันนี้' : period.short;
    const initTone = kind === 'in' ? 'ok' : kind === 'out' || kind === 'owe' ? 'warn' : 'info';
    const modal = openModal({ title: `${label} · ${rangeText}`, size: `ov-modal tone-${initTone}` });
    modal.backdrop.addEventListener('click', e => { if (e.target === modal.backdrop) modal.close(); });
    const headTitle = modal.box.querySelector('.modal-head h3');
    if (headTitle) {
      headTitle.replaceChildren(h('span', { class: 'ov-modal-head-main' },
        h('span', { class: 'ov-modal-ico', 'aria-hidden': 'true' }, icon(ico)),
        h('span', { class: 'ov-modal-head-text' },
          h('span', { class: 'ov-modal-title' }, label),
          h('span', { class: 'ov-modal-period-badge' }, badgeText))));
    }
    modal.body.classList.add('ov-modal-body', 'cash-detail');
    modal.foot.append(h('button', { class: 'btn', type: 'button', onclick: modal.close }, 'ปิด'));
    if (visible(to)) {
      modal.foot.append(h('a', { class: 'btn primary', href: '#/' + to, onclick: () => modal.close() }, 'เปิดหน้าเต็ม', icon('arrow', 'sm')));
    }

    const renderLoading = () => {
      modal.body.setAttribute('aria-busy', 'true');
      const skelSummary = h('div', { class: 'ov-modal-summary' },
        h('div', { class: 'ov-modal-range' }, wait('210px', 14)),
        h('div', { class: 'ov-modal-total-row' }, wait('180px', 32), wait('92px', 24)));
      const skelScroll = kind === 'net'
        ? h('div', { class: 'ov-modal-scroll ov-modal-padded' },
          h('div', { class: 'ov-eq-skel' }, [0, 1, 2].map(() => h('div', { class: 'ov-eq-box' }, wait('60%', 14), wait('85%', 22), wait('50%', 12)))),
          h('div', { class: 'ov-ratio' }, wait('55%', 15), wait('100%', 18), wait('100%', 18)))
        : kind === 'owed'
        ? h('div', { class: 'ov-modal-scroll' },
          h('div', { class: 'ov-tx-list' }, [0, 1, 2].map(() => h('div', { class: 'ov-tx-row ov-tx-job ov-tx-skel' },
            h('div', { class: 'ov-tx-main' }, wait('110px', 18), wait('86%', 16), wait('54%', 13)),
            wait('108px', 20),
            h('div', { class: 'ov-job-foot' }, wait('65%', 12), wait('100%', 5))))))
        : h('div', { class: 'ov-modal-scroll' },
          h('div', { class: 'ov-tx-list' }, [0, 1, 2].map(() => h('div', { class: 'ov-tx-row ov-tx-skel' },
            wait('58px', 14),
            h('div', { class: 'ov-tx-main' }, wait('72px', 18), wait('88%', 16), wait('56%', 13)),
            wait('92px', 16)))));
      modal.body.replaceChildren(skelSummary, skelScroll);
    };

    const summaryHead = ({ baht, mainNum, mainUnit, countText, subText, extra }) => h('div', { class: 'ov-modal-summary' },
      h('p', { class: 'ov-modal-range' }, icon('calendar', 'sm'), h('span', null, rangeText)),
      h('div', { class: 'ov-modal-total-row' },
        mainNum != null
          ? h('strong', { class: 'ov-modal-total' }, X.count(mainNum), h('small', null, mainUnit))
          : h('strong', { class: 'ov-modal-total' },
            baht < 0 ? h('small', { class: 'pre' }, 'ติดลบ') : null,
            fmt.money(Math.abs(baht)),
            h('small', null, 'บาท')),
        countText ? h('span', { class: 'ov-modal-count' }, countText) : null),
      subText ? h('p', { class: 'ov-modal-sub' }, subText) : null,
      extra || null);

    const noteBox = (titleText, subText) => h('div', { class: 'ov-modal-note', role: 'note' },
      h('span', { class: 'ov-modal-note-ico', 'aria-hidden': 'true' }, icon('info')),
      h('div', { class: 'ov-modal-note-body' },
        h('strong', { class: 'ov-modal-note-title' }, titleText),
        subText ? h('span', { class: 'ov-modal-note-sub' }, subText) : null));

    const emptyState = (subText, titleText = 'ยังไม่มีรายการในช่วงนี้') => h('div', { class: 'ov-modal-empty' },
      h('span', { class: 'ov-modal-empty-ico', 'aria-hidden': 'true' }, icon('inbox')),
      h('strong', { class: 'ov-modal-empty-title' }, titleText),
      subText ? h('p', { class: 'ov-modal-empty-sub' }, subText) : null);

    const companyMap = (list) => {
      const byId = new Map((list || []).map((c) => [Number(c.id), c]));
      return (id) => byId.get(Number(id)) || DEFAULT_COMPANIES[Number(id)] || null;
    };

    const pagedList = (totalLen, unit, drawRow) => {
      const list = h('ol', { class: 'ov-tx-list cash-detail-list' });
      const moreNote = h('span', { class: 'ov-modal-more-note' });
      const moreBtn = h('button', { class: 'btn subtle small', type: 'button' }, 'ดูเพิ่ม');
      const moreWrap = h('div', { class: 'ov-modal-more' }, moreNote, moreBtn);
      let offset = 0;
      const appendPage = () => {
        const end = Math.min(offset + 100, totalLen);
        for (let i = offset; i < end; i++) list.append(drawRow(i));
        offset = end;
        moreNote.textContent = `แสดงแล้ว ${X.count(offset)} จาก ${X.count(totalLen)} ${unit}`;
        moreWrap.hidden = offset >= totalLen;
      };
      moreBtn.onclick = appendPage;
      appendPage();
      return [list, moreWrap];
    };

    const hint = 'กดป้ายเพื่อดูเฉพาะกลุ่มนั้น';
    function pickStrip(label, total, unit, options, scroll, onPick) {
      const strip = h('div', { class: 'ov-co-strip', role: 'group', 'aria-label': label });
      for (const option of [{ key: null, label: 'ทั้งหมด', count: total }, ...options]) {
        if (!option.count) continue;
        const content = [
          option.company ? companyChip(option.company) : h('span', { class: 'ov-st-pill tone-' + (option.tone || 'gray') }, option.label),
          h('strong', { class: 'ov-co-amt' }, option.text || X.count(option.count) + ' ' + unit),
          option.note ? h('small', { class: 'ov-co-cnt' }, option.note) : null,
        ];
        if (option.countOnly) {
          strip.append(h('span', { class: 'ov-co-pill' }, content));
          continue;
        }
        const on = option.key === null;
        const button = h('button', { class: 'ov-co-pill ov-pick' + (on ? ' is-on' : ''), type: 'button', 'aria-pressed': String(on),
          onclick: () => {
            for (const other of strip.querySelectorAll('button')) {
              other.classList.toggle('is-on', other === button);
              other.setAttribute('aria-pressed', String(other === button));
            }
            onPick(option.key);
            scroll.scrollTop = 0;
          },
        }, content);
        strip.append(button);
      }
      return strip.childElementCount ? strip : null;
    }

    function groupedList(scroll, rows, keyOf, describe, unit, drawRow, label, empty) {
      const groups = dialogGroups(rows, keyOf);
      const host = h('div');
      const draw = key => {
        const visible = key === null ? rows : groups.get(key) || [];
        host.replaceChildren(...(visible.length ? pagedList(visible.length, unit, i => drawRow(visible[i]))
          : [h('div', { class: 'ov-modal-pad-box' }, empty)]));
      };
      scroll.append(host);
      draw(null);
      const options = Array.from(groups, ([key, items]) => ({ key, count: items.length, ...describe(key, items) }));
      return pickStrip(label, rows.length, unit, options, scroll, draw);
    }

    function cashRow(row) {
      const mainText = row.title || row.code || 'ไม่ระบุรายการ';
      const showCode = row.code && row.code !== mainText;
      const tags = [
        showCode ? h('span', { class: 'ov-tx-chip' }, row.code) : null,
        row.direction ? h('span', { class: 'ov-tx-chip' }, row.direction) : null,
        row.category ? h('span', { class: 'ov-tx-cat' }, row.category) : null,
      ].filter(Boolean);
      return h('li', { class: 'ov-tx-row' },
        h('time', { class: 'ov-tx-date', datetime: row.d }, shortThaiDate(row.d)),
        h('div', { class: 'ov-tx-main' },
          tags.length ? h('div', { class: 'ov-tx-tags' }, tags) : null,
          h('div', { class: 'ov-tx-title', title: mainText }, mainText),
          row.party ? h('div', { class: 'ov-tx-sub' }, row.party) : null),
        h('div', { class: 'ov-tx-amt' }, h('span', { class: 'ov-tx-num' }, fmt.money(row.v)), h('small', null, 'บาท')));
    }

    async function load() {
      renderLoading();
      try {
        if (kind === 'projects') {
          const [all, companies] = await Promise.all([snapshot.projectRows(), snapshot.companies()]);
          if (!modal.box.isConnected) return;
          modal.body.setAttribute('aria-busy', 'false');
          const coOf = companyMap(companies);
          const ov = projectStatusOverview(all, today);
          modal.box.className = 'modal ov-modal tone-' + (ov.count ? 'info' : 'ok');

          const drawProjectRow = (item) => {
            const r = item.row;
            const jobNo = String(r.job_no || '').trim();
            const code = String(r.code || '').trim();
            const mainText = String(r.name || '').trim() || jobNo || code || 'ไม่ระบุชื่อโครงการ';
            const co = coOf(r.company_id);
            const tags = [
              jobNo ? h('span', { class: 'ov-tx-chip' }, 'JOB ' + jobNo) : null,
              code && code !== mainText ? h('span', { class: jobNo ? 'ov-tx-cat' : 'ov-tx-chip' }, code) : null,
              co ? companyChip(co) : null,
              h('span', { class: 'ov-st-pill tone-' + item.statusTone }, item.statusLabel),
              r.status === 'planning' && r.bid_result === 'won' ? h('span', { class: 'ov-st-pill tone-green' }, 'ได้งานแล้ว') : null,
            ].filter(Boolean);
            const party = String(r.customer?.name || r.dept_name || '').trim();
            return h('li', { class: 'ov-tx-row' + (item.late ? ' is-late' : '') },
              h('div', { class: 'ov-tx-date-col' },
                item.end ? h('time', { class: 'ov-tx-date', datetime: item.end }, shortThaiDate(item.end))
                  : h('span', { class: 'ov-tx-date dim' }, 'ไม่กำหนด'),
                item.dueText ? duePill(deadline(item.end, today, 14), item.dueText) : null),
              h('div', { class: 'ov-tx-main' },
                tags.length ? h('div', { class: 'ov-tx-tags' }, tags) : null,
                h('div', { class: 'ov-tx-title', title: mainText }, mainText),
                party ? h('div', { class: 'ov-tx-sub' }, party) : null),
              h('div', { class: 'ov-tx-amt' },
                item.baht != null
                  ? h('div', null, h('span', { class: 'ov-tx-num' }, fmt.money(item.baht)), h('small', null, 'บาท'))
                  : h('span', { class: 'ov-tx-vat' }, 'ไม่ระบุมูลค่า')));
          };

          const scroll = h('div', { class: 'ov-modal-scroll' });
          if (!ov.runningRows.length && !ov.onHoldRows.length) {
            scroll.append(h('div', { class: 'ov-modal-pad-box' },
              emptyState('เมื่อมีโครงการที่อยู่ขั้นเสนอราคาหรือได้รับงาน รายการจะแสดงที่นี่', 'ตอนนี้ไม่มีโครงการที่กำลังเดิน')));
          } else {
            if (ov.runningRows.length) {
              if (ov.onHoldRows.length) {
                scroll.append(h('div', { class: 'ov-sec-head' },
                  h('strong', null, `กำลังเดิน · ${X.count(ov.runningRows.length)} โครงการ`),
                  h('span', { class: 'ov-sec-note' }, 'เรียงใกล้ครบกำหนดก่อน')));
              }
              scroll.append(...pagedList(ov.runningRows.length, 'โครงการ', (i) => drawProjectRow(ov.runningRows[i])));
            } else {
              scroll.append(h('div', { class: 'ov-modal-pad-box' },
                emptyState('มีเฉพาะโครงการที่พักไว้ด้านล่าง', 'ไม่มีโครงการที่กำลังเดิน')));
            }
            if (ov.onHoldRows.length) {
              scroll.append(h('div', { class: 'ov-sec-head' },
                h('strong', null, `พักไว้ (ยังไม่ปิดโครงการ) · ${X.count(ov.onHoldRows.length)} โครงการ`)));
              scroll.append(...pagedList(ov.onHoldRows.length, 'โครงการ', (i) => drawProjectRow(ov.onHoldRows[i])));
            }
          }

          const allSections = [...scroll.children];
          const listed = [...ov.runningRows, ...ov.onHoldRows];
          const pillStrip = pickStrip('เลือกสถานะโครงการ', listed.length, 'โครงการ',
            ov.pills.map(p => ({ ...p, countOnly: ['done', 'cancelled'].includes(p.key) })), scroll, key => {
              if (key === null) { scroll.replaceChildren(...allSections); return; }
              const rows = listed.filter(item => item.statusKey === key);
              scroll.replaceChildren(...pagedList(rows.length, 'โครงการ', i => drawProjectRow(rows[i])));
            });

          const contractText = ov.runningTotals.baht != null
            ? (ov.runningTotals.valued < ov.count ? 'มูลค่าที่ทราบ ' : 'มูลค่าสัญญา ') + exact(ov.runningTotals.baht)
            : null;
          modal.body.replaceChildren(
            summaryHead({ mainNum: ov.count, mainUnit: 'โครงการ', countText: contractText, subText: listed.length ? hint : null, extra: pillStrip }),
            scroll);
          return;
        }

        if (kind === 'todoQuotes') {
          const [requests, drafts, companies] = await Promise.all([
            show.quoteRequests ? snapshot.waitingRequests() : [],
            show.quoteDrafts ? snapshot.draftQuotes() : [],
            snapshot.companies(),
          ]);
          if (!modal.box.isConnected) return;
          modal.body.setAttribute('aria-busy', 'false');
          const coOf = companyMap(companies);
          const ov = todoQuotesOverview({ requests, drafts, showRequests: show.quoteRequests, showDrafts: show.quoteDrafts, today });
          modal.box.className = 'modal ov-modal tone-' + (ov.count ? 'info' : 'ok');

          const scroll = h('div', { class: 'ov-modal-scroll' });
          const sections = new Map();
          if (!ov.count) {
            scroll.append(h('div', { class: 'ov-modal-pad-box' },
              emptyState('เมื่อมีคำขอใบเสนอราคาใหม่หรือฉบับร่างที่ยังทำไม่เสร็จ รายการจะแสดงที่นี่', 'ตอนนี้ไม่มีใบเสนอราคาค้างทำ')));
          } else {
            if (show.quoteRequests) {
              scroll.append(h('div', { class: 'ov-sec-head' },
                h('strong', null, `คำขอรอทำ · ${X.count(ov.requestRows.length)} รายการ`),
                h('span', { class: 'ov-sec-note' }, 'เรียงตามวันที่รับเข้า ERP')));
              if (!ov.requestRows.length) {
                scroll.append(h('p', { class: 'ov-sec-empty' }, 'ไม่มีคำขอใบเสนอราคาที่รอทำ'));
              } else {
                scroll.append(...pagedList(ov.requestRows.length, 'คำขอ', (i) => {
                  const item = ov.requestRows[i], r = item.row;
                  const cust = String(r.customer || '').trim();
                  const prod = String(r.product || '').trim();
                  const mainText = prod || cust || r.id || 'ไม่ระบุเรื่อง';
                  const subParts = [
                    prod && cust ? cust : '',
                    item.requester ? `ผู้ติดต่อ ${item.requester}` : '',
                    String(r.spec || '').trim(),
                  ].filter(Boolean);
                  const tags = [
                    r.id ? h('span', { class: 'ov-tx-chip' }, r.id) : null,
                    item.channel ? h('span', { class: 'ov-tx-cat' }, item.channel) : null,
                    item.dueRaw ? h('span', { class: item.dueLate ? 'ov-tx-late' : 'ov-tx-cat' },
                      'กำหนดส่ง ' + (item.dueKey ? shortThaiDate(item.dueKey) : item.dueRaw)) : null,
                    dueSuffix(item.dueKey),
                  ].filter(Boolean);
                  return h('li', { class: 'ov-tx-row' + (item.dueLate ? ' is-late' : '') },
                    h('div', { class: 'ov-tx-date-col' },
                      item.askedOn ? h('time', { class: 'ov-tx-date', datetime: item.askedOn }, shortThaiDate(item.askedOn))
                        : h('span', { class: 'ov-tx-date dim' }, 'ไม่ระบุวัน')),
                    h('div', { class: 'ov-tx-main' },
                      tags.length ? h('div', { class: 'ov-tx-tags' }, tags) : null,
                      h('div', { class: 'ov-tx-title', title: mainText }, mainText),
                      subParts.length ? h('div', { class: 'ov-tx-sub' }, subParts.join(' · ')) : null),
                    h('div', { class: 'ov-tx-amt' },
                      item.waitText ? h('span', { class: 'ov-st-pill ' + (item.waitDays >= 7 ? 'tone-amber' : 'tone-blue') }, item.waitText) : null,
                      r.budget ? h('div', { class: 'ov-tx-vat' }, `งบ ${r.budget}`) : null));
                }));
              }
            }

            sections.set('requests', [...scroll.children]);
            if (show.quoteDrafts) {
              scroll.append(h('div', { class: 'ov-sec-head' },
                h('strong', null, `ฉบับร่าง · ${X.count(ov.draftRows.length)} ใบ`),
                show.quoteRequests ? h('a', { class: 'ov-sec-link', href: '#/quotation/drafts/year/all', onclick: () => modal.close() },
                  'เปิดหน้าฉบับร่าง', icon('arrow', 'sm')) : null));
              if (!ov.draftRows.length) {
                scroll.append(h('p', { class: 'ov-sec-empty' }, 'ไม่มีใบเสนอราคาฉบับร่างค้างอยู่'));
              } else {
                scroll.append(...pagedList(ov.draftRows.length, 'ใบ', (i) => {
                  const item = ov.draftRows[i], r = item.row;
                  const co = coOf(r.company_id);
                  const cust = String(r.customer_text || r.customer?.name || '').trim() || 'ไม่ระบุลูกค้า';
                  const topic = String(r.title || '').trim();
                  const tags = [
                    h('span', { class: 'ov-tx-chip' }, r.doc_no || 'ฉบับร่าง'),
                    co ? companyChip(co) : null,
                  ].filter(Boolean);
                  return h('li', { class: 'ov-tx-row' },
                    h('div', { class: 'ov-tx-date-col' },
                      item.docDate ? h('time', { class: 'ov-tx-date', datetime: item.docDate }, shortThaiDate(item.docDate))
                        : h('span', { class: 'ov-tx-date dim' }, '—')),
                    h('div', { class: 'ov-tx-main' },
                      h('div', { class: 'ov-tx-tags' }, tags),
                      h('div', { class: 'ov-tx-title', title: cust }, cust),
                      topic ? h('div', { class: 'ov-tx-sub' }, topic) : null),
                    h('div', { class: 'ov-tx-amt' },
                      item.baht != null
                        ? h('div', null, h('span', { class: 'ov-tx-num' }, fmt.money(item.baht)), h('small', null, 'บาท'))
                        : h('span', { class: 'ov-tx-vat' }, 'ยังไม่มียอด')));
                }));
              }
            }
          }

          const allSections = [...scroll.children];
          sections.set('drafts', allSections.slice(sections.get('requests')?.length || 0));
          const summaryPills = pickStrip('เลือกงานใบเสนอราคา', ov.count, 'รายการ', [
            { key: 'requests', label: 'คำขอรอทำ', tone: 'blue', count: ov.requestRows.length },
            { key: 'drafts', label: 'ใบเสนอราคาฉบับร่าง', count: ov.draftRows.length,
              note: ov.draftTotals.baht != null ? 'รวม ' + exact(ov.draftTotals.baht) : null },
          ], scroll, key => scroll.replaceChildren(...(key === null ? allSections : sections.get(key))));
          const rightBadge = [
            show.quoteRequests ? `คำขอ ${X.count(ov.requestRows.length)}` : '',
            show.quoteDrafts ? `ร่าง ${X.count(ov.draftRows.length)}` : '',
          ].filter(Boolean).join(' · ');
          modal.body.replaceChildren(
            summaryHead({ mainNum: ov.count, mainUnit: 'รายการ', countText: rightBadge, subText: ov.count ? hint : null, extra: summaryPills }),
            scroll);
          return;
        }

        if (kind === 'importOrders') {
          // one source only: an account that sees the overseas tracker gets the tracker, never the purchase orders too
          const tracked = visible(TRACKING_ROUTE);
          const [waiting, drafts, companies, jobs] = await Promise.all([
            tracked ? [] : snapshot.importWaiting(), tracked ? [] : snapshot.importDrafts(), snapshot.companies(),
            tracked ? snapshot.importJobs() : null,
          ]);
          if (!modal.box.isConnected) return;
          modal.body.setAttribute('aria-busy', 'false');
          const coOf = companyMap(companies);
          const ov = importOrdersOverview({ waiting, drafts, today });
          const lateCount = ov.rows.filter((x) => x.late).length;
          modal.box.className = 'modal ov-modal tone-' + (!ov.count ? 'ok' : lateCount ? 'warn' : 'info');

          let stageStrip;
          const scroll = h('div', { class: 'ov-modal-scroll' });
          let track = null, jobRows = [], showJobs = null;
          if (jobs) {
            track = importJobsOverview({ jobs, today });
            jobRows = importJobRows({ jobs, today });
            if (!jobRows.length) {
              scroll.append(h('div', { class: 'ov-modal-pad-box' },
                emptyState('เมื่อมีงานในหน้า "ติดตามสั่งของต่างประเทศ" ที่ของยังไม่ถึงบริษัท รายการจะแสดงที่นี่',
                  'ตอนนี้ไม่มีงานสั่งของต่างประเทศที่ค้างอยู่')));
            } else {
              const drawJob = (item) => {
                const r = item.row, st = item.status;
                const product = String(r.product || '').trim() || 'ไม่ระบุสินค้า';
                const sub = [String(r.maker || '').trim(), String(r.next_action || '').trim()].filter(Boolean).join(' · ');
                const tags = [
                  String(r.ref_no || '').trim() ? h('span', { class: 'ov-tx-chip' }, String(r.ref_no).trim()) : null,
                  String(r.job_no || '').trim() ? h('span', { class: 'ov-tx-cat' }, 'JOB ' + String(r.job_no).trim()) : null,
                  h('span', { class: 'ov-st-pill tone-' + (item.phase === 'shipping' ? 'green' : item.phase === 'ordered' ? 'blue' : item.phase === 'asking' ? 'gray' : 'amber') }, st.label),
                  item.late ? h('span', { class: 'ov-tx-late' }, `เลยนัด ${X.count(item.lateDays)} วัน`) : dueSuffix(item.nextDate),
                ].filter(Boolean);
                const due = String(r.contract_due || '').slice(0, 10);
                return h('li', { class: 'ov-tx-row' + (item.late ? ' is-late' : '') },
                  h('div', { class: 'ov-tx-date-col' },
                    item.nextDate ? h('time', { class: 'ov-tx-date', datetime: item.nextDate }, shortThaiDate(item.nextDate))
                      : h('span', { class: 'ov-tx-date dim' }, '—'),
                    h('span', { class: 'ov-tx-due' + (item.late ? ' is-late' : '') }, item.nextDate ? 'นัดถัดไป' : 'ไม่ระบุวันนัด')),
                  h('div', { class: 'ov-tx-main' },
                    h('div', { class: 'ov-tx-tags' }, tags),
                    h('div', { class: 'ov-tx-title', title: product }, product),
                    sub ? h('div', { class: 'ov-tx-sub', title: sub }, sub) : null),
                  h('div', { class: 'ov-tx-amt' },
                    /^\d{4}-\d{2}-\d{2}$/.test(due)
                      ? [h('div', { class: 'ov-tx-vat' }, 'ส่งตามสัญญา'), h('div', { class: 'ov-tx-baht-sub' }, shortThaiDate(due))]
                      : h('span', { class: 'ov-tx-vat' }, st.step ? `ขั้น ${st.step}/11` : 'ยังไม่ยืนยันขั้น')));
              };
              // the status buttons in the head pick which jobs the list shows
              const jobHost = h('div', { class: 'ov-job-host' });
              showJobs = (pick) => {
                const rows = !pick ? jobRows : pick === 'late' ? jobRows.filter((x) => x.late) : jobRows.filter((x) => x.phase === pick);
                jobHost.replaceChildren(...(rows.length ? pagedList(rows.length, 'งาน', (i) => drawJob(rows[i]))
                  : [h('div', { class: 'ov-modal-pad-box' }, emptyState('เลือกสถานะอื่นเพื่อดูรายการ', 'ไม่มีงานในสถานะนี้'))]));
              };
              showJobs(null);
              scroll.append(jobHost);
            }
          }
          if (!jobs) {
            stageStrip = groupedList(scroll, ov.rows, item => item.stageText,
              (label, items) => ({ label, tone: items[0].stageTone }), 'ใบ', item => {
              const r = item.row;
              const co = coOf(r.company_id);
              const proj = r.project;
              const projChip = proj ? (proj.job_no ? 'JOB ' + proj.job_no : proj.code) : '';
              const vendor = String(r.vendor_name || r.supplier?.name || '').trim() || 'ไม่ระบุผู้ขาย';
              const refText = [
                proj?.name || String(r.ref || '').trim(),
                item.statusLabel,
              ].filter(Boolean).join(' · ');
              const tags = [
                h('span', { class: 'ov-tx-chip' }, r.doc_no || 'PO'),
                co ? companyChip(co) : null,
                projChip ? h('span', { class: 'ov-tx-cat' }, projChip) : null,
                h('span', { class: 'ov-st-pill tone-' + item.stageTone }, item.stageText),
                item.late ? h('span', { class: 'ov-tx-late' }, `เลย ${X.count(item.lateDays)} วัน`) : dueSuffix(item.expectedDate),
              ].filter(Boolean);
              return h('li', { class: 'ov-tx-row' + (item.late ? ' is-late' : '') },
                h('div', { class: 'ov-tx-date-col' },
                  item.docDate ? h('time', { class: 'ov-tx-date', datetime: item.docDate }, shortThaiDate(item.docDate))
                    : h('span', { class: 'ov-tx-date dim' }, '—'),
                  item.expectedDate
                    ? h('time', { class: 'ov-tx-due' + (item.late ? ' is-late' : ''), datetime: item.expectedDate }, 'คาดถึง ' + shortThaiDate(item.expectedDate))
                    : h('span', { class: 'ov-tx-due' }, 'ไม่ระบุวันถึง')),
                h('div', { class: 'ov-tx-main' },
                  h('div', { class: 'ov-tx-tags' }, tags),
                  h('div', { class: 'ov-tx-title', title: vendor }, vendor),
                  refText ? h('div', { class: 'ov-tx-sub' }, refText) : null),
                h('div', { class: 'ov-tx-amt' },
                  item.foreignText ? [
                    h('div', { class: 'ov-tx-foreign' }, item.foreignText),
                    item.baht != null
                      ? h('div', { class: 'ov-tx-baht-sub' }, fmt.money(item.baht) + ' บาท')
                      : h('div', { class: 'ov-tx-vat' }, 'ไม่ระบุอัตราแลกเปลี่ยน'),
                  ] : item.baht != null
                    ? h('div', null, h('span', { class: 'ov-tx-num' }, fmt.money(item.baht)), h('small', null, 'บาท'))
                    : h('span', { class: 'ov-tx-vat' }, 'ไม่ระบุยอด')));
            }, 'เลือกขั้นตอนใบสั่งซื้อ', emptyState('เมื่อมีใบสั่งซื้อต่างประเทศที่ออกหรือส่งผู้ขายแล้วและยังรับของไม่ครบ รายการจะแสดงที่นี่',
              'ตอนนี้ไม่มีใบสั่งซื้อต่างประเทศที่รอรับของ'));
          }

          if (ov.draftCount > 0) {
            scroll.append(h('div', { class: 'ov-modal-pad-box' },
              noteBox(
                `มีใบสั่งซื้อต่างประเทศฉบับร่างอีก ${X.count(ov.draftCount)} ใบ`
                  + (ov.draftTotals.baht != null ? ` · รวม ${exact(ov.draftTotals.baht)}` : ''),
                'ยังไม่นับในยอดรอรับของจนกว่าจะออกใบสั่งซื้อ')));
          }

          const totalBahtText = ov.waitingTotals.baht != null
            ? (ov.waitingTotals.valued < ov.count ? 'รวมที่ทราบ ' : 'รวม ') + exact(ov.waitingTotals.baht)
            : null;
          if (track) {
            const c = track.counts;
            modal.box.className = 'modal ov-modal tone-' + (!track.count ? 'ok' : c.overdue ? 'warn' : 'info');
            const phases = [['asking', 'ขอราคา', 'gray', c.asking], ['ordered', 'สั่งซื้อแล้ว', 'blue', c.ordered],
              ['shipping', 'กำลังส่ง/ถึงไทย', 'green', c.shipping], ['unconfirmed', 'ยังไม่ยืนยันขั้น', 'amber', c.unconfirmed], ['late', 'เลยวันนัด', 'red', c.overdue]]
              .map(([key, label, tone, count]) => ({ key, label, tone, count }));
            const phaseStrip = pickStrip('เลือกสถานะที่ต้องการดู', track.count, 'งาน', phases, scroll, showJobs);
            modal.body.replaceChildren(
              summaryHead({
                mainNum: track.count, mainUnit: 'งาน',
                countText: c.arrived ? `ของถึงบริษัทแล้ว ${X.count(c.arrived)} งาน` : null,
                subText: (c.overdue ? `เลยวันนัดถัดไป ${X.count(c.overdue)} งาน · ` : '') + 'กดป้ายสถานะเพื่อดูเฉพาะกลุ่มนั้น · งานที่เลยนัดขึ้นก่อน',
                extra: phaseStrip,
              }),
              scroll);
            return;
          }
          modal.body.replaceChildren(
            summaryHead({
              mainNum: ov.count, mainUnit: 'ใบ', countText: totalBahtText,
              subText: (lateCount ? `เลยกำหนดคาดว่าของถึงแล้ว ${X.count(lateCount)} ใบ · เรียงตามวันที่สั่งเก่าสุดก่อน` : 'เรียงตามวันที่สั่งเก่าสุดก่อน') + (stageStrip ? ' · ' + hint : ''),
              extra: stageStrip,
            }),
            scroll);
          return;
        }

        if (kind === 'owed') {
          const [all, companies] = await Promise.all([snapshot.incomeJobs(), snapshot.companies()]);
          if (!modal.box.isConnected) return;
          modal.body.setAttribute('aria-busy', 'false');
          const coOf = companyMap(companies);
          let out = 0, unpriced = 0;
          const rows = [];
          for (const r of all) {
            if (r.total == null) { unpriced++; continue; }
            const totalSat = X.satang(r.total), paidSat = X.satang(r.received), leftSat = totalSat - paidSat;
            if (leftSat > 0) {
              out += leftSat;
              rows.push({ r, totalSat, paidSat, leftSat });
            }
          }
          rows.sort((a, b) => b.leftSat - a.leftSat || b.totalSat - a.totalSat
            || String(a.r.job_no || '').localeCompare(String(b.r.job_no || ''), 'th', { numeric: true }));
          modal.box.className = 'modal ov-modal tone-' + (rows.length ? 'info' : 'ok');

          const scroll = h('div', { class: 'ov-modal-scroll' });
          const coSummary = groupedList(scroll, rows, item => Number(item.r.company_id) || 0, (id, items) => ({
            company: coOf(id), label: id ? 'บริษัท ' + id : 'ไม่ระบุบริษัท',
            text: exact(items.reduce((sum, item) => sum + item.leftSat, 0) / 100),
            note: X.count(items.length) + ' งาน',
          }), 'งาน', ({ r, totalSat, paidSat, leftSat }) => {
              const code = String(r.job_no || '').trim();
              const mainText = String(r.item || '').trim() || code || 'ไม่ระบุชื่องาน';
              const showCode = code && code !== mainText;
              const co = coOf(r.company_id);
              const tags = [
                showCode ? h('span', { class: 'ov-tx-chip' }, code) : null,
                co ? companyChip(co) : null,
              ].filter(Boolean);
              const party = [r.agency, r.division].map((s) => String(s || '').trim()).filter(Boolean).join(' · ');
              const paidClamped = Math.max(0, paidSat);
              const rawPct = totalSat > 0 ? (paidClamped / totalSat) * 100 : 0;
              const pctVal = paidClamped <= 0 ? 0 : Math.min(99.9, Math.max(0.1, Math.round(rawPct * 10) / 10));
              const barW = paidClamped <= 0 ? 0 : Math.max(2, Math.min(99.5, rawPct));
              return h('li', { class: 'ov-tx-row ov-tx-job' },
                h('div', { class: 'ov-tx-main' },
                  tags.length ? h('div', { class: 'ov-tx-tags' }, tags) : null,
                  h('div', { class: 'ov-tx-title', title: mainText }, mainText),
                  party ? h('div', { class: 'ov-tx-sub' }, party) : null),
                h('div', { class: 'ov-tx-amt ov-job-due' },
                  h('span', { class: 'ov-tx-amt-lbl' }, 'คงค้าง'),
                  h('div', null, h('span', { class: 'ov-tx-num' }, fmt.money(leftSat / 100)), h('small', null, 'บาท'))),
                h('div', { class: 'ov-job-foot' },
                  h('div', { class: 'ov-job-meta' },
                    h('span', { class: 'ov-job-facts' },
                      'ยอดเต็ม ', h('b', null, fmt.money(totalSat / 100)),
                      ' · รับแล้ว ', h('b', null, fmt.money(paidSat / 100)), ' บาท'),
                    h('span', { class: 'ov-job-pct' + (paidClamped > 0 ? ' has-paid' : '') }, `จ่ายแล้ว ${X.decimal(pctVal)}%`)),
                  h('div', {
                    class: 'ov-job-bar', role: 'progressbar',
                    'aria-label': 'สัดส่วนที่จ่ายแล้ว', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pctVal),
                  }, h('i', { style: `width:${barW.toFixed(2)}%` }))));
            }, 'เลือกบริษัทที่ค้างชำระ', emptyState('เมื่อมีงานในทะเบียนรับเงินตามงานที่ยังรับชำระไม่ครบ รายการจะแสดงที่นี่', 'ตอนนี้ไม่มีลูกค้าค้างจ่าย'));
          if (unpriced > 0) {
            scroll.append(h('div', { class: 'ov-modal-pad-box' },
              noteBox(`มีงานที่ยังไม่ระบุราคาทั้งหมด ${X.count(unpriced)} งาน`,
                'ไม่รวมในยอดคงค้างนี้ สามารถตรวจสอบได้ในหน้าทะเบียนรับเงินตามงาน')));
          }
          modal.body.replaceChildren(
            summaryHead({ baht: out / 100, countText: `${X.count(rows.length)} งาน`, subText: coSummary ? hint : null, extra: coSummary }),
            scroll);
          return;
        }

        if (kind === 'owe') {
          const [all, companies] = await Promise.all([snapshot.unpaid(), snapshot.companies()]);
          if (!modal.box.isConnected) return;
          modal.body.setAttribute('aria-busy', 'false');
          const coOf = companyMap(companies);
          const sum = payables(all);
          const rows = all.map((r) => {
            const vatSat = X.satang(r.vat_amount);
            const grossSat = X.satang(r.amount) + vatSat;
            const due = r.due_date ? String(r.due_date).slice(0, 10) : '';
            const doc = r.doc_date ? String(r.doc_date).slice(0, 10) : '';
            const sortDate = due || doc;
            const late = Boolean(due && due < today);
            return { r, vatSat, grossSat, due, doc, sortDate, late };
          }).sort((a, b) => {
            if (a.late !== b.late) return a.late ? -1 : 1;
            if (Boolean(a.sortDate) !== Boolean(b.sortDate)) return a.sortDate ? -1 : 1;
            return a.sortDate.localeCompare(b.sortDate)
              || String(a.r.doc_no || '').localeCompare(String(b.r.doc_no || ''), 'th', { numeric: true });
          });
          const lateCount = rows.filter((x) => x.late).length;
          modal.box.className = 'modal ov-modal tone-' + (!sum.count ? 'ok' : lateCount ? 'danger' : 'warn');

          const scroll = h('div', { class: 'ov-modal-scroll' });
          const pills = groupedList(scroll, rows, item => Number(item.r.company_id) || 0,
            id => ({ company: coOf(id), label: id ? 'บริษัท ' + id : 'ไม่ระบุบริษัท' }), 'รายการ',
            ({ r, vatSat, grossSat, due, doc, late }) => {
              const code = String(r.doc_no || '').trim();
              const mainText = String(r.description || '').trim() || code || 'ไม่ระบุรายการ';
              const showCode = code && code !== mainText;
              const co = coOf(r.company_id);
              const tags = [
                showCode ? h('span', { class: 'ov-tx-chip' }, code) : null,
                co ? companyChip(co) : null,
                r.category ? h('span', { class: 'ov-tx-cat' }, r.category) : null,
                late ? h('span', { class: 'ov-tx-late' }, 'เลยกำหนด') : null,
              ].filter(Boolean);
              const party = String(r.supplier?.name || '').trim();
              return h('li', { class: 'ov-tx-row' + (late ? ' is-late' : '') },
                h('div', { class: 'ov-tx-date-col' },
                  doc ? h('time', { class: 'ov-tx-date', datetime: doc }, shortThaiDate(doc))
                    : h('span', { class: 'ov-tx-date' }, '—'),
                  due ? h('time', { class: 'ov-tx-due' + (late ? ' is-late' : ''), datetime: due }, 'ครบ ' + shortThaiDate(due)) : null),
                h('div', { class: 'ov-tx-main' },
                  tags.length ? h('div', { class: 'ov-tx-tags' }, tags) : null,
                  h('div', { class: 'ov-tx-title', title: mainText }, mainText),
                  party ? h('div', { class: 'ov-tx-sub' }, party) : null),
                h('div', { class: 'ov-tx-amt' },
                  h('div', null, h('span', { class: 'ov-tx-num' }, fmt.money(grossSat / 100)), h('small', null, 'บาท')),
                  vatSat > 0 ? h('div', { class: 'ov-tx-vat' }, `รวม VAT ${fmt.money(vatSat / 100)}`) : null));
            }, 'เลือกบริษัทที่ค้างจ่าย', emptyState('เมื่อมีค่าใช้จ่ายที่บันทึกไว้แต่ยังไม่ได้ชำระ รายการจะแสดงที่นี่', 'ตอนนี้ไม่มีค่าใช้จ่ายค้างจ่าย'));
          modal.body.replaceChildren(
            summaryHead({
              baht: sum.baht,
              countText: `${X.count(sum.count)} รายการ`,
              subText: [lateCount ? `เลยกำหนดชำระแล้ว ${X.count(lateCount)} รายการ` : '', pills ? hint : ''].filter(Boolean).join(' · '), extra: pills,
            }),
            scroll);
          return;
        }

        if (kind === 'net') {
          const [income, expenses] = await Promise.all([snapshot.receipts(), snapshot.expenses()]);
          if (!modal.box.isConnected) return;
          modal.body.setAttribute('aria-busy', 'false');
          const inSum = X.sumRange(income, period.from, period.to);
          const outSum = X.sumRange(expenses, period.from, period.to);
          const net = netAnswer(income, expenses, period);
          const tone = net.baht > 0 ? 'ok' : net.baht < 0 ? 'danger' : 'info';
          modal.box.className = 'modal ov-modal tone-' + tone;

          const eqBox = (cls, boxIco, boxLbl, bahtVal, meta, signed = false) => h('div', { class: 'ov-eq-box ' + cls },
            h('span', { class: 'ov-eq-lbl' }, icon(boxIco, 'sm'), h('span', null, boxLbl)),
            h('strong', { class: 'ov-eq-val' }, (signed && bahtVal < 0 ? '−' : '') + fmt.money(Math.abs(bahtVal)), h('small', null, 'บาท')),
            h('span', { class: 'ov-eq-meta' }, meta));

          const eq = h('div', { class: 'ov-eq', role: 'group', 'aria-label': 'สมการเงินเข้าลบเงินออกเท่ากับเหลือ' },
            eqBox('is-in', 'download', 'เงินเข้า', inSum.baht, `${X.count(inSum.count)} รายการ`),
            h('span', { class: 'ov-eq-op', 'aria-hidden': 'true' }, '−'),
            eqBox('is-out', 'upload', 'เงินออก', outSum.baht, `${X.count(outSum.count)} รายการ`),
            h('span', { class: 'ov-eq-op', 'aria-hidden': 'true' }, '='),
            eqBox('is-net' + (net.baht > 0 ? ' is-pos' : net.baht < 0 ? ' is-neg' : ''), 'money', 'เหลือ', net.baht,
              !net.any ? 'ยังไม่มีรายการ' : net.baht > 0 ? 'เงินเข้ามากกว่า' : net.baht < 0 ? 'เงินออกมากกว่า' : 'เท่ากันพอดี', true));

          let ratioBlock;
          if (!inSum.count && !outSum.count) {
            ratioBlock = emptyState('เมื่อมีรายการรับเงินหรือจ่ายค่าใช้จ่ายในช่วงนี้ กราฟเปรียบเทียบจะแสดงที่นี่');
          } else {
            let ratioSay;
            if (inSum.baht > 0 && outSum.baht > 0) {
              const pctOfIn = (outSum.baht / inSum.baht) * 100;
              ratioSay = outSum.baht <= inSum.baht
                ? `เงินออกคิดเป็น ${X.decimal(pctOfIn)}% ของเงินเข้า · คงเหลือ ${X.decimal(Math.max(0, 100 - pctOfIn))}%`
                : `เงินออกมากกว่าเงินเข้า ${exact(outSum.baht - inSum.baht)} (${X.decimal(pctOfIn)}% ของเงินเข้า)`;
            } else if (inSum.baht > 0) {
              ratioSay = 'มีเฉพาะเงินเข้า ยังไม่มีเงินออกในช่วงนี้';
            } else if (outSum.baht > 0) {
              ratioSay = 'มีเฉพาะเงินออก ยังไม่มีเงินเข้าในช่วงนี้';
            } else {
              ratioSay = 'ยอดเงินเข้าและเงินออกเป็น 0.00 บาท';
            }
            ratioBlock = h('div', { class: 'ov-ratio' },
              h('div', { class: 'ov-ratio-head' },
                h('strong', { class: 'ov-ratio-title' }, 'สัดส่วนเงินเข้าเทียบเงินออก'),
                h('span', { class: 'ov-ratio-say' }, ratioSay)),
              columnChart([{ label: 'เงินเข้า', value: inSum.baht, colour: 'var(--success)', note: X.count(inSum.count) + ' รายการ' },
                { label: 'เงินออก', value: outSum.baht, colour: 'var(--warning)', note: X.count(outSum.count) + ' รายการ' }],
              { unit: 'บาท', compact: true, label: 'เงินเข้าเทียบเงินออก' }));
          }

          const scroll = h('div', { class: 'ov-modal-scroll ov-modal-padded' });
          const cash = [
            ...income.map(row => ({ ...row, direction: 'เงินเข้า' })),
            ...expenses.map(row => ({ ...row, direction: 'เงินออก' })),
          ].filter(row => row.d && row.d >= period.from && row.d < period.to).sort((a, b) => b.d.localeCompare(a.d));
          const pills = cash.length ? groupedList(scroll, cash, row => row.direction,
            label => ({ label, tone: label === 'เงินเข้า' ? 'green' : 'amber' }), 'รายการ',
            cashRow, 'เลือกประเภทเงิน', emptyState('ไม่มีรายการในกลุ่มนี้')) : null;
          scroll.append(eq, ratioBlock, noteBox('วิธีคำนวณยอดเหลือของช่วงเวลานี้', HOW.net[1]));
          modal.body.replaceChildren(
            summaryHead({
              baht: net.baht, extra: pills,
              countText: `รวม ${X.count(inSum.count + outSum.count)} รายการ`,
              subText: `${net.say} · ${net.before}` + (pills ? ' · ' + hint : ''),
            }), scroll);
          return;
        }

        const all = await (kind === 'in' ? snapshot.receipts() : snapshot.expenses());
        if (!modal.box.isConnected) return;
        modal.body.setAttribute('aria-busy', 'false');
        const sum = X.sumRange(all, period.from, period.to);
        const rows = all.filter((r) => r.d && r.d >= period.from && r.d < period.to).sort((a, b) => b.d.localeCompare(a.d));
        const scroll = h('div', { class: 'ov-modal-scroll' });

        const incoming = kind === 'in';
        const pills = groupedList(scroll, rows,
          row => incoming ? Number(row.company_id) || 0 : row.category || 'ไม่ระบุหมวด',
          key => incoming ? { company: DEFAULT_COMPANIES[key], label: key ? 'บริษัท ' + key : 'ไม่ระบุบริษัท' } : { label: key },
          'รายการ', cashRow, incoming ? 'เลือกบริษัทที่รับเงิน' : 'เลือกหมวดค่าใช้จ่าย',
          emptyState(incoming ? 'เมื่อมีการบันทึกรับเงินตามงานในช่วงเวลานี้ รายการจะแสดงที่นี่'
            : 'เมื่อมีค่าใช้จ่ายที่ชำระแล้วในช่วงเวลานี้ รายการจะแสดงที่นี่'));

        if (kind === 'in') {
          const undated = all.filter((r) => !r.d);
          if (undated.length) {
            const undatedBaht = undated.reduce((n, r) => n + X.satang(r.v), 0) / 100;
            scroll.append(h('div', { class: 'ov-modal-pad-box' },
              noteBox(
                `เงินรับที่ยังไม่ทราบวันที่ ${X.count(undated.length)} รายการ · รวม ${exact(undatedBaht)}`,
                'แยกจากยอดรวมในช่วงเวลานี้ เนื่องจากยังไม่ระบุวันที่รับเงินในทะเบียน')));
          }
        }

        modal.body.replaceChildren(
          summaryHead({ baht: sum.baht, countText: `${X.count(sum.count)} รายการ`, extra: pills, subText: pills ? hint : null }),
          scroll);
      } catch (e) {
        if (!modal.box.isConnected) return;
        modal.body.setAttribute('aria-busy', 'false');
        modal.body.replaceChildren(h('div', { class: 'ov-modal-scroll ov-modal-padded' },
          h('div', { class: 'alert err', role: 'alert' }, icon('alert'), h('span', null, 'โหลดรายการไม่สำเร็จ · ' + dbError(e))),
          h('div', null, h('button', { class: 'btn small', type: 'button', onclick: load }, 'ลองใหม่'))));
      }
    }

    const primaryBtn = modal.foot.querySelector('.btn.primary');
    if (primaryBtn) primaryBtn.focus(); else modal.focusFirst();
    await load();
  }
  /* --- one big answer: the name of the number, the number, one sentence that says what it is, and what it is compared with.
         load(period) → { baht, say, cmp?: compare() result, note?: plain words in place of a comparison } */
  function answer({ kind: name, label, ico, to, load }, period) {
    const value = h('span', { class: 'ov-card-value' }, wait('120px', 30));
    const say = h('span', { class: 'ov-card-say' }, wait('85%', 14));
    const cmp = h('span', { class: 'ov-card-cmp' }, ' ');
    const snapshot = src, drill = ['in', 'out', 'net', 'owed', 'owe', 'projects', 'todoQuotes', 'importOrders'].includes(name);
    const action=drill?{type:'button','aria-haspopup':'dialog',onclick:()=>cashDialog(name,label,ico,to,period,snapshot)}:{href:'#/'+to};
    const card = h(drill?'button':'a', { class: 'ov-card', dataset: { answer: name }, ...action },
      h('span', { class: 'ov-card-label' }, h('span', { class: 'ov-card-ico', 'aria-hidden': 'true' }, icon(ico)), h('span', null, label)),
      value, say, cmp, h('span', { class: 'ov-card-go' }, 'ดูรายการ', icon('arrow', 'sm')));
    if (!drill) cardPeek(card, () => ({title:label, value:value.title || value.textContent, detail:say.textContent, facts:[[period.short,cmp.textContent]]}));
    load(period).then((res) => {
      if (!alive || !card.isConnected) return;
      if (res.count != null) {
        const unit = res.unit || 'รายการ';
        value.replaceChildren(countValue(res.count,v=>X.count(Math.round(v))), h('small', null, unit));
        value.title = res.title || `${X.count(res.count)} ${unit}`;
        card.classList.remove('neg');
      } else {
        const [, u] = splitMoney(Math.abs(res.baht));
        const n=countValue(Math.abs(res.baht),v=>u==='ล้านบาท'?X.decimal(v/1e6):X.count(v));
        value.replaceChildren(...[res.baht < 0 ? h('small', { class: 'pre' }, 'ติดลบ') : null, n, h('small', null, u)].filter(Boolean));
        value.title = (res.baht < 0 ? 'ติดลบ ' : '') + exact(Math.abs(res.baht));
        card.classList.toggle('neg', res.baht < 0);
      }
      say.textContent = res.say;
      if (res.cmp) {
        cmp.className = 'ov-card-cmp ' + (res.cmp.tone || 'flat');
        cmp.replaceChildren(...[res.cmp.dir === 'none' ? null : trendIcon(res.cmp.dir), h('span', null, res.cmp.text), res.cmp.word ? h('b', null, res.cmp.word) : null].filter(Boolean));
      } else {
        cmp.className = 'ov-card-cmp flat';
        cmp.replaceChildren(h('span', null, res.note || ''));
      }
      const due = res.due || [];
      if (due.length) card.insertBefore(h('span', { class: 'ov-card-due' },
        due.map(([status, count]) => duePill(status,
          (status === 'soon' ? `ใน ${res.dueWindow || 7} วัน` : deadlineLabels[status]) + ' ' + X.count(count)))), cmp);
    }).catch((e) => {
      if (!alive || !card.isConnected) return;
      console.warn('home: ' + label, e);
      value.textContent = '—';
      say.textContent = 'โหลดไม่สำเร็จ: ' + dbError(e);
      cmp.textContent = '';
    });
    return card;
  }
  const links = (list) => list.filter((l) => l && visible(l[1])).map(([label, to], i) => h('a', { class: 'exec-link' + (i ? ' quiet' : ''), href: '#/' + to }, label, i ? null : icon('arrow')));

  /* --- a chart of the page: topic, the conclusion as its title, bars with their amounts, one line on how to read it */
  function chart({ key, area, symbol, topic, caption, list, emptyText, load }, period, current) {
    const title = current?.querySelector('.ov-chart-title') || h('h3', { class: 'ov-chart-title' }, wait('70%', 22));
    const sub = current?.querySelector('.ov-chart-sub') || h('p', { class: 'ov-chart-sub' });
    const body = current?.querySelector('.exec-body') || h('div', { class: 'exec-body', 'aria-busy': 'true' });
    const box = current || h('section', { class: 'card exec-card ov-chart', dataset: { area, chart: area, personalChart: key } },
      h('p', { class: 'ov-chart-topic' }, h('span', { class: 'question-symbol', 'aria-hidden': 'true' }, icon(symbol)), topic),
      title, sub, body, h('div', { class: 'exec-foot' }, links(list)));
    if (!current) cardPeek(box, () => ({
      title:topic, value:title.textContent, detail:sub.textContent || caption, href:box.querySelector('.exec-foot a')?.getAttribute('href'),
      rows:[...body.querySelectorAll('.vcol:not(.vcol-narrow-only)')].map(row=>[row.querySelector('.vcol-name').textContent,row.dataset.exact.split(' · ').slice(1).join(' · ')])
    }), true);
    const revision = box.homeRevision = (box.homeRevision || 0) + 1;
    body.setAttribute('aria-busy','true');
    load(period).then((res) => {
      if (!alive || !box.isConnected || revision!==box.homeRevision) return;
      body.setAttribute('aria-busy', 'false');
      const [head, rest] = splitSay(res.story.say);
      title.textContent = head;
      sub.textContent = rest;
      if (res.story.empty) { body.replaceChildren(h('div', { class: 'exec-empty' }, emptyArt(), h('span', null, emptyText))); return; }
      body.replaceChildren(...[
        res.chart,
        h('p', { class: 'exec-note' }, h('span', null, caption)),
        res.story.note ? h('p', { class: 'exec-note' }, icon('info'), h('span', null, res.story.note)) : null,
        res.story.more ? h('p', { class: 'exec-note' }, h('span', null, res.story.more)) : null,
      ].filter(Boolean));
    }).catch((e) => {
      if (!alive || !box.isConnected || revision!==box.homeRevision) return;
      console.warn('home: ' + topic, e);
      body.setAttribute('aria-busy', 'false');
      title.textContent = topic;
      body.replaceChildren(failed(e));
    });
    return box;
  }

  /* --- live cards: work in flight + today's balances (independent of the period switch) */
  function drawToday() {
    const work = [];
    if (show.projects) work.push(answer({
      kind: 'projects', label: 'สถานะโครงการ', ico: 'folder', to: 'projects/list',
      load: async () => {
        const ov = projectStatusOverview(await src.projectRows(), today);
        return { count: ov.count, unit: ov.unit, say: ov.say, note: ov.note || asOf,
          due: deadlineCounts(ov.runningRows.map(item => item.end), today, 14), dueWindow: 14 };
      },
    }));
    if (show.quoteRequests) work.push(answer({
      kind: 'todoQuotes', label: 'ใบเสนอราคาที่ต้องทำ', ico: 'quote',
      to: 'quotation/requests',
      load: async () => {
        const [requests, drafts] = await Promise.all([
          show.quoteRequests ? src.waitingRequests() : [],
          show.quoteDrafts ? src.draftQuotes() : [],
        ]);
        const ov = todoQuotesOverview({ requests, drafts, showRequests: show.quoteRequests, showDrafts: show.quoteDrafts, today });
        return { count: ov.count, unit: ov.unit, say: ov.say, note: ov.note || asOf,
          due: deadlineCounts(ov.requestRows.map(item => item.dueKey), today, 7), dueWindow: 7 };
      },
    }));
    // one source: the overseas tracker when the account sees it, otherwise the import purchase orders
    if (visible(TRACKING_ROUTE)) work.push(answer({
      kind: 'importOrders', label: 'สถานะของต่างประเทศ', ico: 'truck', to: TRACKING_ROUTE,
      load: async () => {
        const jobs = await src.importJobs();
        const ov = importJobsOverview({ jobs, today });
        return { count: ov.count, unit: ov.unit, say: ov.say, note: ov.note,
          due: deadlineCounts(importJobRows({ jobs, today }).map(item => item.nextDate), today) };
      },
    }));
    else if (show.importReceive) work.push(answer({
      kind: 'importOrders', label: 'สถานะของต่างประเทศ', ico: 'truck', to: 'quotation-purchase/import-receive',
      load: async () => {
        const [waiting, drafts] = await Promise.all([src.importWaiting(), src.importDrafts()]);
        const ov = importOrdersOverview({ waiting, drafts, today });
        return { count: ov.count, unit: ov.unit, say: ov.say, note: ov.note,
          due: deadlineCounts(ov.rows.map(item => item.expectedDate), today, 7), dueWindow: 7 };
      },
    }));
    workCards.replaceChildren(...work);
    personal.updateWork();
    workCards.style.setProperty('--n', String(work.length || 1));
    workGroup.hidden = !work.length;

    const cards = [];
    if (show.income) cards.push(answer({
      kind: 'owed', label: 'ลูกค้ายังค้างจ่ายเรา', ico: 'users', to: 'finance/income-register',
      load: async () => {
        let out = 0, n = 0;
        for (const r of await src.incomeJobs()) {
          if (r.total == null) continue;
          const left = X.satang(r.total) - X.satang(r.received);
          if (left > 0) { out += left; n++; }
        }
        return { baht: out / 100, say: n ? `งานที่ลูกค้ายังจ่ายไม่ครบ ${X.count(n)} งาน` : 'ตอนนี้ไม่มีลูกค้าค้างจ่าย', note: asOf };
      },
    }));
    // the owner asked to take the "we still owe" card off the home page (2026-12-10); the code stays for an easy return
    const OWE_CARD = false;
    if (OWE_CARD && show.expenses) cards.push(answer({
      kind: 'owe', label: 'เรายังต้องจ่าย', ico: 'clock', to: 'finance/expenses/unpaid',
      load: async () => {
        const sum = payables(await src.unpaid());
        return { baht: sum.baht, say: sum.count ? `ค่าใช้จ่ายที่บันทึกไว้แต่ยังไม่ได้จ่าย ${X.count(sum.count)} รายการ` : 'ตอนนี้ไม่มีค่าใช้จ่ายค้างจ่าย', note: asOf };
      },
    }));
    todayCards.replaceChildren(...cards);
    todayCards.style.setProperty('--n', String(cards.length || 1));
    todayGroup.hidden = !cards.length;
    // side by side on a wide screen: each group gets room for its own number of cards, so all cards are one width (up to four cards; more keep the stylesheet's layout)
    if (work.length && cards.length && work.length + cards.length <= 4) todayGroup.parentElement?.style.setProperty('--ov-cols', `minmax(0, ${work.length}fr) minmax(0, ${cards.length}fr)`);
    return work.length + cards.length;
  }

  const HOW = {
    projects: ['สถานะโครงการ', 'นับเฉพาะโครงการที่ได้งานแล้วและยังเดินอยู่ ยังไม่ถึงขั้นปิดงาน และไม่ได้พักไว้ งานที่ยังไม่ยื่นหรือยังรอผลไม่นับ'],
    todoQuotes: ['ใบเสนอราคาที่ต้องทำ', 'รวมคำขอใบเสนอราคาที่ยังรอทำ กับใบเสนอราคาฉบับร่างที่ยังไม่ถูกลบ'],
    importOrders: ['สถานะของต่างประเทศ', visible(TRACKING_ROUTE)
      ? 'นับจากหน้า "ติดตามสั่งของต่างประเทศ" ที่เดียว เฉพาะงานที่ยังไม่ถึงบริษัทและไม่ยกเลิก แบ่งเป็นขอราคา (ขั้น 1-3) สั่งซื้อแล้ว (ขั้น 4-8) และกำลังส่ง/ถึงไทย (ขั้น 9-10) · กดการ์ดเพื่อดูรายการงาน'
      : 'นับใบสั่งซื้อต่างประเทศที่ออกหรือส่งผู้ขายแล้วแต่ยังรับของไม่ครบ มูลค่าแปลงเป็นบาทตามอัตราที่บันทึกในใบสั่งซื้อ'],
    owed: ['ลูกค้ายังค้างจ่ายเรา', 'ราคาทั้งหมดของแต่ละงานในทะเบียนรับเงินตามงาน หักยอดที่ลูกค้าจ่ายมาแล้ว ทุกปีงบ'],
    owe: ['เรายังต้องจ่าย', 'ค่าใช้จ่ายที่บันทึกแล้วแต่ยังไม่ได้ทำเครื่องหมายว่าจ่าย รวมภาษีมูลค่าเพิ่ม · ยังไม่รวมใบสั่งซื้อที่ยังไม่ได้บันทึกเป็นค่าใช้จ่าย'],
    in: ['เงินเข้า', 'ยอดในทะเบียนรับเงินตามงาน นับตามวันที่รับเงินจริง'],
    out: ['เงินออก', 'ค่าใช้จ่ายที่จ่ายแล้ว นับตามวันที่จ่าย รวมภาษีมูลค่าเพิ่ม · ยังไม่รวมใบสั่งซื้อที่ยังไม่ได้บันทึกเป็นค่าใช้จ่าย'],
    net: ['เหลือ', 'เงินเข้า ลบ เงินออก ของช่วงเวลาที่เลือก · ไม่ใช่ยอดเงินในบัญชีธนาคาร'],
  };

  let cashSeq = 0;
  function drawCashStrip(period) {
    const seq = ++cashSeq;
    // the owner asked to take the money in/out strip off the home page (2026-12-10); the code below stays for an easy return
    const CASH_STRIP = false;
    if (!CASH_STRIP || (!show.receipts && !show.expenses)) { cashStrip.hidden = true; cashStrip.replaceChildren(); return []; }
    cashStrip.hidden = false;
    const snapshot = src;
    const inTo = periodRoute('finance/income-register', period);
    const outTo = periodRoute('finance/expenses', period);
    const netTo = !visible('finance/profit') ? inTo
      : 'finance/profit/monthly' + (period.year >= thisYear - 5 ? '/' + period.year : '');
    const equation = show.receipts && show.expenses;
    const headingText = (equation ? 'เงินเข้า–ออก' : show.receipts ? 'เงินเข้า' : 'เงินออก') + period.short + ':';
    const openIn = () => cashDialog('in', 'เงินเข้า', 'download', inTo, period, snapshot);
    const openOut = () => cashDialog('out', 'เงินออก', 'upload', outTo, period, snapshot);
    const openNet = () => cashDialog('net', 'เหลือ', 'money', netTo, period, snapshot);
    const openMain = equation ? openNet : show.receipts ? openIn : openOut;

    const valuesHost = h('span', { class: 'ov-cash-values' }, wait('220px', 16));
    const moreBtn = h('button', { type: 'button', class: 'ov-cash-more', 'aria-haspopup': 'dialog', onclick: openMain },
      'ดูรายการ', icon('arrow', 'sm'));
    cashStrip.replaceChildren(
      h('span', { class: 'ov-cash-head' }, icon('money', 'sm'), h('strong', null, headingText)),
      valuesHost,
      moreBtn);

    Promise.all([
      show.receipts ? src.receipts() : [],
      show.expenses ? src.expenses() : [],
    ]).then(([income, expenses]) => {
      if (!alive || seq !== cashSeq || !cashStrip.isConnected) return;
      const parts = [];
      const btn = (cls, prefix, baht, open) => h('button', {
        type: 'button', class: 'ov-cash-btn ' + cls, 'aria-haspopup': 'dialog',
        title: `${prefix} ${(baht < 0 ? 'ติดลบ ' : '') + exact(Math.abs(baht))} · กดเพื่อดูรายละเอียด`,
        onclick: open,
      }, h('span', { class: 'k' }, prefix), h('b', null, (baht < 0 ? '−' : '') + X.plainMoney(Math.abs(baht))));
      if (show.receipts) parts.push(btn('is-in', 'เข้า', X.sumRange(income, period.from, period.to).baht, openIn));
      if (show.expenses) {
        if (parts.length) parts.push(h('span', { class: 'ov-cash-sep', 'aria-hidden': 'true' }, '·'));
        parts.push(btn('is-out', 'ออก', X.sumRange(expenses, period.from, period.to).baht, openOut));
      }
      if (equation) {
        const net = netAnswer(income, expenses, period);
        parts.push(h('span', { class: 'ov-cash-sep', 'aria-hidden': 'true' }, '·'));
        parts.push(btn('is-net' + (net.baht < 0 ? ' is-neg' : net.baht > 0 ? ' is-pos' : ''), 'เหลือ', net.baht, openNet));
      }
      valuesHost.replaceChildren(...parts);
    }).catch((e) => {
      if (!alive || seq !== cashSeq || !cashStrip.isConnected) return;
      console.warn('home: cash strip', e);
      valuesHost.replaceChildren(h('span', { class: 'dim' }, 'โหลดยอดเงินเข้า–ออกไม่สำเร็จ'));
    });
    return [show.receipts && 'in', show.expenses && 'out', equation && 'net'].filter(Boolean);
  }

  let statusSource;
  function draw() {
    const period = homePeriod(kind, today, pickYear);
    monthButton.setAttribute('aria-pressed',String(kind==='month'));
    monthButton.classList.toggle('on',kind==='month');
    yearSel.value = kind==='month' ? '' : String(period.year);
    yearSel.classList.toggle('on',kind!=='month');
    const words = periodWords(period, today);
    now.replaceChildren(h('b', null, period.short), ` ${words.range} · ${words.versus}`);

    const cashKeys = drawCashStrip(period);
    const shown = [
      ...[...workCards.children].map((c) => c.dataset.answer),
      ...[...todayCards.children].map((c) => c.dataset.answer),
      ...cashKeys,
    ].filter((k) => HOW[k]);
    how.lastElementChild.replaceChildren(...shown.map((k) => h('li', null, h('b', null, HOW[k][0]), ' — ' + HOW[k][1])));
    how.hidden = !shown.length;

    // The customer chart follows the selected fiscal year; the status chart spans every year.
    const list = [];
    const fy = period.kind === 'month' ? fiscalYearOf(today) : (period.year + 543) % 100;
    if (show.projects) list.push(chart({
      key: 'project-customers', area: 'projects', symbol: 'folder', topic: 'โครงการตามลูกค้า · มูลค่าสัญญา/งบประมาณ',
      caption: 'แต่ละแท่งคือมูลค่ารวมของโครงการของลูกค้ารายนั้น (ราคาที่ชนะ ถ้าไม่มีใช้งบประมาณ) · ลูกค้าคือชื่อลูกค้าที่ผูกกับโครงการ ถ้าไม่ได้ผูกไว้ใช้กรม ถ้าไม่มีกรมใช้กอง/สำนัก · แสดงไม่เกิน 8 รายแรกตามมูลค่า (จอแคบ 5 ราย) ที่เหลือรวมเป็น “อื่น ๆ” · แตะแท่งเพื่อเปิดรายการโครงการของรายนั้น',
      list: [['เปิดรายการโครงการ', 'projects/list'], ['ภาพรวมโครงการ', 'projects/analysis']],
      emptyText: 'ยังไม่มีโครงการ เมื่อเพิ่มหรือนำเข้าโครงการแล้ว กราฟจะแสดงที่นี่',
      load: async () => {
        return customerBars(await src.projectRows(), fy);
      },
    }, period, chartGrid.children[0]));
    if (show.projects) list.push(statusSource===src && chartGrid.children[1]?.querySelector('.ov-distribution') ? chartGrid.children[1] : chart({
      key:'project-status',area:'projects',symbol:'folder',topic:'โครงการแยกตามสถานะงาน',caption:'สัดส่วนจากจำนวนโครงการทุกปีงบ ณ วันนี้ · สถานะตามชีตงานงบ โครงการที่สร้างในระบบใช้สถานะที่ใกล้ที่สุด · แตะสถานะเพื่อเปิดรายการ · เปอร์เซ็นต์ปัดเศษ',
      list:[['เปิดทะเบียนโครงการ','projects/list']],emptyText:'ยังไม่มีโครงการ',
      load:async()=>{
        const {pills,say,empty}=projectStageOverview(await src.projectRows());
        return {story:{say,empty},chart:projectDistribution(pills)};
      }
    },period));
    // the profit-per-job chart was removed from the overview (owner, 2026-12-06); it stays on the cost and profit pages
    charts.hidden = !list.length;
    statusSource = src;
    if (list.some((node,i)=>chartGrid.children[i]!==node)) chartGrid.replaceChildren(...list);
    personal.applyCharts();
    topics?.refresh();
  }

  drawToday();
  draw();
  if(show.projects || topics) fillYears();
  return { top, charts, topics: topics?.section, stop() { alive = false; personal.stop(); } };
}
