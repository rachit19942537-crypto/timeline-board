import { cardPeek } from '../card-peek.js';
import { countValue } from './home-motion.js';
import { sb, h, icon, fmt } from '../core.js';
import { STATIONS } from '../project-stations.js';
import { documentPages } from '../document-year.js';
import { selectPurchaseOrderList, selectQuotationList, selectWaitingQuotationRequests } from '../document-lists.js';
import { workflowReceivables, workflowTotals, importIncomingCount, workflowPeek, workflowPeekFacts } from '../home-data.js';
import { purchaseHref } from '../purchase-scope.js';
import { poBaht } from '../report-values.js';
import { animateWorkers } from './workflow-motion.js';
import { MILESTONES_ON } from '../features.js';

const styles = new URL('./home-workflow.css', import.meta.url);
document.head.append(h('link', { rel: 'stylesheet', href: styles.href }));

const exact = { head: true, count: 'exact' };
const asset = (name) => new URL('../assets/workflow/' + name + '.webp', import.meta.url).href;
const stationNames = Object.fromEntries(STATIONS.map(({ key, name }) => [key, name]));

function countRows(query) {
  return async (signal) => {
    const { count, error } = await query().abortSignal(signal);
    if (error) throw error;
    if (count == null) throw new Error('Missing workflow count');
    return { count };
  };
}

const pages = (query, signal) => documentPages(() => query().order('id').abortSignal(signal));

// One selector per tile: the tile counts with it and its dialog lists with it, so both always hold the same records.
// from(fields) → the query; card: the fields the tile sums; peek.fields: the fields the dialog shows.
function tile({ from, card, amountOf, summarize, peek, ...metric }) {
  return {
    ...metric,
    read: async (signal) => (summarize || ((rows) => workflowTotals(rows, amountOf)))(await pages(() => from(card), signal)),
    peek: { ...peek, rows: (signal) => pages(() => from(peek.fields), signal) },
  };
}

const poFields = 'id,total,currency,exchange_rate';
const poPeekFields = 'id,doc_no,doc_date,expected_date,status,total,currency,exchange_rate,supplier:erp_suppliers(name),vendor_name:form_data->>vendorName';
const projectPeekFields = 'id,code,job_no,name,status,bid_result,contract_value,end_date,dept_name,customer:erp_customers(name)';
const TRACKING_ROUTE = 'purchase/tracking';

function workflowStages(visible) {
  const link = (route, path = route) => (visible(route) ? (id) => (id == null ? null : '#/' + path + '/' + encodeURIComponent(id)) : () => null);
  const project = link('projects/list'), order = link('quotation-purchase/list');
  const quoteEdit = link('quotation/create', 'quotation/create/edit'), quoteView = link('sales/quotations');

  const poDraft = (type, label) => tile({
    route: 'quotation-purchase/' + type, href: purchaseHref(type, 'all', { status: 'draft' }),
    label, unit: 'ใบ',
    from: (fields) => selectPurchaseOrderList(type, fields).eq('status', 'draft'), card: poFields, amountOf: poBaht,
    peek: { kind: 'poDrafts', fields: poPeekFields, href: (x) => order(x.id) },
  });
  const poWaiting = (kind, label) => tile({
    route: 'quotation-purchase/' + kind + '-receive', href: '#/quotation-purchase/' + kind + '-receive/waiting/year/all',
    label, unit: 'ใบ', title: stationNames.receive,
    from: (fields) => selectPurchaseOrderList(kind + '-receive', fields), card: poFields, amountOf: poBaht,
    peek: { kind: 'poWaiting', fields: poPeekFields, href: (x) => order(x.id) },
  });
  // "รอรับต่างประเทศ" has one source when the account sees the overseas tracker: its jobs already ordered
  // (steps 4-10) whose goods are not at the company yet. Purchase orders are not mixed in.
  const importIncoming = (label) => tile({
    route: TRACKING_ROUTE, label, unit: 'งาน', title: stationNames.receive,
    from: (fields) => sb.from('erp_import_jobs').select(fields).is('deleted_at', null), card: 'id,step,state',
    summarize: (jobs) => ({ count: importIncomingCount(jobs), note: 'สั่งซื้อแล้ว ของยังไม่ถึงบริษัท' }),
    peek: { kind: 'importJobs', fields: 'id,ref_no,maker,product,job_no,state,step,next_action,next_date', href: (x) => '#/' + TRACKING_ROUTE + '/' + encodeURIComponent(x.id) },
  });

  // The quotation comes first, then the project. LG is a separate register alongside delivery.
  return [
    {
      key: 'quotation', title: stationNames.quote,
      alt: 'เจ้าหน้าที่ถือใบเสนอราคาและกดเครื่องคิดเลข',
      metrics: [
        {
          route: 'quotation/requests', label: 'คำขอรอทำ', unit: 'รายการ',
          read: countRows(() => selectWaitingQuotationRequests(exact)),
          // a request has no page of its own: its rows are read here and the list is one click away
          peek: { kind: 'requests', href: () => null,
            rows: (signal) => pages(() => selectWaitingQuotationRequests(undefined, 'id,sheet_row,customer,contact,product,due,channel,sheet_received_at'), signal) },
        },
        tile({
          route: 'quotation/drafts', href: '#/quotation/drafts/year/all', label: 'ใบเสนอราคาฉบับร่าง', unit: 'ใบ',
          from: (fields) => selectQuotationList('drafts', fields), card: 'id,total', amountOf: (row) => row.total,
          peek: { kind: 'drafts', fields: 'id,doc_no,doc_date,date_label,created_at,title,total,customer:erp_customers(name),customer_text:form_data->>customer',
            options: { partyOf: (r) => r.customer?.name || String(r.customer_text || '').trim() }, href: (x) => quoteEdit(x.id) || quoteView(x.id) },
        }),
      ],
    },
    {
      key: 'projects', title: 'โครงการ',
      alt: 'เจ้าหน้าที่โครงการตรวจแบบสำรวจบนโต๊ะ',
      metrics: [
        tile({
          route: 'projects/list', label: 'งานที่ยังเดิน', unit: 'โครงการ', title: 'โครงการ',
          from: (fields) => sb.from('erp_projects').select(fields).in('status', ['planning', 'active']),
          card: 'id,contract_value', amountOf: (row) => row.contract_value,
          peek: { kind: 'projects', fields: projectPeekFields, href: (x) => project(x.id) },
        }),
        tile({
          // a bidding job is a project (migration 0017): the jobs we got that nobody has started yet
          route: 'projects/analysis', label: 'ได้งานแล้ว ยังไม่เริ่ม', unit: 'งาน', title: 'โครงการ',
          from: (fields) => sb.from('erp_projects').select(fields).eq('bid_result', 'won').eq('status', 'planning'),
          card: 'id,contract_value', amountOf: (row) => row.contract_value,
          peek: { kind: 'projects', fields: projectPeekFields, options: { won: true }, href: (x) => project(x.id) },
        }),
      ],
    },
    {
      key: 'purchase', title: stationNames.order,
      alt: 'เจ้าหน้าที่จัดซื้อเปิดใบสั่งซื้อบนคอมพิวเตอร์ข้างกล่องสินค้า',
      metrics: [poDraft('domestic', 'ร่างในประเทศ'), poDraft('import', 'ร่างต่างประเทศ')],
    },
    {
      key: 'delivery', title: 'รับของและส่งมอบ',
      alt: 'เจ้าหน้าที่รับของสแกนบาร์โค้ดบนกล่อง',
      metrics: [
        poWaiting('domestic', 'รอรับในประเทศ'),
        visible(TRACKING_ROUTE) ? importIncoming('รอรับต่างประเทศ') : poWaiting('import', 'รอรับต่างประเทศ'),
        // The only true count was pending milestones. With the feature off there is nothing honest to count here,
        // so the tile is left out. The strip still shows goods waiting to be received, and the invoice tiles stay.
        ...(MILESTONES_ON ? [tile({
          route: 'projects/milestones', label: 'งวดรอส่งมอบ', unit: 'งวด', title: stationNames.deliver,
          from: (fields) => sb.from('erp_milestones').select(fields).eq('status', 'pending'), card: 'id,amount', amountOf: (row) => row.amount,
          peek: { kind: 'milestones', fields: 'id,seq,title,due_date,amount,project_id,project:erp_projects(code,name)', href: (x) => project(x.projectId) },
        })] : []),
      ],
    },
    {
      key: 'guarantee', title: 'หนังสือค้ำประกัน',
      alt: 'เจ้าหน้าที่ประทับตราบนหนังสือค้ำประกัน',
      metrics: [tile({
        route: 'finance/guarantees/list', label: 'LG ยังไม่คืน', unit: 'ฉบับ', amountLabel: 'วงเงินค้ำ',
        from: (fields) => sb.from('erp_guarantees').select(fields).is('deleted_at', null).eq('returned', false),
        card: 'id,guarantee_amount', amountOf: (row) => row.guarantee_amount,
        peek: { kind: 'guarantees', fields: 'id,company_code,subject,letter_no,end_date,guarantee_amount', href: (x) => '#/finance/guarantees/' + encodeURIComponent(x.id) },
      })],
    },
    {
      key: 'finance', title: 'วางบิลและรับเงิน',
      alt: 'เจ้าหน้าที่บัญชีจัดเอกสารรับเงินข้างเครื่องคิดเลข',
      metrics: [
        tile({
          route: 'finance/invoices', label: 'ใบแจ้งหนี้ฉบับร่าง', unit: 'ใบ', title: stationNames.invoice,
          from: (fields) => sb.from('erp_invoices').select(fields).eq('status', 'draft'), card: 'id,total', amountOf: (row) => row.total,
          peek: { kind: 'drafts', fields: 'id,doc_no,doc_date,created_at,total,customer:erp_customers(name)',
            options: { partyOf: (r) => r.customer?.name }, href: (x) => '#/finance/invoices/' + encodeURIComponent(x.id) },
        }),
        tile({
          route: 'finance/income-register', href: '#/finance/income-register/outstanding', label: 'งานรอรับเงิน', unit: 'งาน', title: 'รับเงิน',
          amountLabel: 'ยอดค้างชำระ',
          from: (fields) => sb.from('erp_income_jobs').select(fields).is('deleted_at', null), card: 'id,total,paid_amount:received',
          summarize: workflowReceivables,
          // the register has no page per job: a row opens the job's project when it is linked to one
          peek: { kind: 'receivables', fields: 'id,total,paid_amount:received,job_no,item,agency,division,project_id', href: (x) => project(x.projectId) },
        }),
      ],
    },
  ].map((stage) => ({ ...stage, metrics: stage.metrics.filter((metric) => metric && visible(metric.route)) }))
    .filter(({ metrics }) => metrics.length);
}

const PEEK_LIMIT = 8;

// The dialog of one tile: its rows are read when it opens (the overview itself only counts) and the request is
// dropped when it closes. Read only: a row is a link to its document, or plain text when the account has no page for it.
function fillPeek(modal, metric, summary) {
  const controller = new AbortController(), { signal } = controller;
  const close = modal.close;
  modal.close = () => { controller.abort(); close(); };
  modal.box.classList.add('wf-peek-dialog');
  const host = h('div', { class: 'wf-peek', 'aria-live': 'polite' });
  modal.body.append(host);
  // the tile shows a sum only when the account may read the amounts; without it the rows carry no money either
  const money = summary?.baht != null;

  function row(item, index) {
    const href = metric.peek.href(item);
    const under = [item.code && item.code !== item.title ? item.code : '', item.party, item.note].filter(Boolean).join(' · ');
    const when = [item.date ? fmt.date(item.date) : '', item.when].filter(Boolean).join(' · ') || '—';
    const cells = [
      h('span', { class: 'wf-peek-main' }, h('strong', null, item.title), h('small', null, under || '—')),
      h('span', { class: 'wf-peek-side' },
        money ? h('b', null, item.baht != null ? fmt.money(item.baht) + ' บาท' : item.foreign || '—') : null,
        money && item.baht != null && item.foreign ? h('small', null, item.foreign) : null,
        h('small', { class: item.late ? 'wf-peek-late' : null }, when)),
    ];
    return h('li', { style: '--wf-i:' + index }, href
      ? h('a', { class: 'wf-peek-row', href, onclick: () => modal.close() }, cells, icon('arrow', 'sm'))
      : h('div', { class: 'wf-peek-row' }, cells));
  }

  function draw(view) {
    host.replaceChildren();
    if (summary && view.count !== summary.count) {
      host.append(h('p', { class: 'wf-peek-note' }, `ตอนนี้มี ${fmt.num(view.count)} ${metric.unit} · ตัวเลขบนการ์ดนับไว้ตอนเปิดหน้า โหลดหน้าใหม่เพื่อให้ตรงกัน`));
    }
    if (!view.count) { host.append(h('p', { class: 'wf-peek-state' }, 'ไม่มีรายการค้างในขั้นนี้')); return; }
    host.append(h('h4', null, view.more ? `ควรดูก่อน ${fmt.num(view.items.length)} รายการแรก` : 'รายการทั้งหมด'),
      h('ul', { class: 'wf-peek-rows' }, view.items.map(row)));
    if (view.more) host.append(h('p', { class: 'wf-peek-more' }, `และอีก ${fmt.num(view.more)} รายการ`));
    if (view.lines.length) {
      host.append(h('h4', null, view.heading), h('dl', { class: 'peek-lines' },
        view.lines.map(([name, text]) => h('div', null, h('dt', null, name), h('dd', null, text || '—')))));
    }
  }

  async function load() {
    host.replaceChildren(h('p', { class: 'wf-peek-state wf-peek-loading', role: 'status' }, 'กำลังโหลดรายการ…'));
    try {
      const rows = await metric.peek.rows(signal);
      if (signal.aborted) return;
      draw(workflowPeek(metric.peek.kind, rows, { ...metric.peek.options, today: fmt.today(), money, unit: metric.unit, limit: PEEK_LIMIT }));
    } catch (error) {
      if (signal.aborted) return;
      console.warn('home workflow dialog:', metric.route, error);
      host.replaceChildren(h('p', { class: 'wf-peek-state', role: 'alert' }, 'โหลดรายการไม่สำเร็จ ตัวเลขด้านบนยังเป็นของการ์ด'),
        h('button', { class: 'btn small', type: 'button', onclick: load }, 'ลองใหม่'));
    }
  }
  load();
}

function metricLink(metric, signal) {
  const count = h('span', { class: 'workflow-count' }, 'กำลังโหลด…');
  const value = h('span', { class: 'workflow-value', hidden: true });
  const link = h('a', { class: 'workflow-metric', href: metric.href || '#/' + metric.route },
    h('span', { class: 'workflow-metric-name' }, metric.label), count, value,
    icon('arrow', 'sm'));
  let finalCount, answer;
  cardPeek(link, () => ({ title: metric.label, value: finalCount || count.textContent,
    detail: [metric.title, answer?.note].filter(Boolean).join(' · '),
    facts: workflowPeekFacts(answer, metric), onOpen: (modal) => fillPeek(modal, metric, answer) }));
  metric.read(signal).then((summary) => {
    if (signal.aborted) return;
    answer = summary;
    finalCount = fmt.num(summary.count)+' '+metric.unit;
    count.replaceChildren(countValue(summary.count,v=>fmt.num(Math.round(v))+' '+metric.unit,0,signal));
    const station = link.closest('.workflow-step');
    if (station && summary.count > 0) {
      const current = station.parentElement.querySelector('.home-busiest');
      if (!current || summary.count > Number(current.dataset.peak)) {
        current?.classList.remove('home-busiest');
        station.dataset.peak = summary.count;
        station.classList.add('home-busiest');
      }
    }
    if (summary.note) { value.textContent = summary.note; value.hidden = false; return; }
    if (summary.baht == null) return;
    const label = summary.valued < summary.count ? 'รวมที่ทราบ' : metric.amountLabel || 'รวม';
    value.textContent = label + ' ' + fmt.money(summary.baht) + ' บาท';
    value.hidden = false;
  }).catch((error) => {
    if (signal.aborted) return;
    console.warn('home workflow:', metric.route, error);
    count.textContent = 'ยังไม่มีข้อมูล';
  });
  return link;
}

export function mountWorkflow(host, visible) {
  const stages = workflowStages(visible);
  if (!stages.length) return { shown: false, stop() {} };

  const controller = new AbortController();
  const steps = h('ol', { class: 'workflow-steps' },
    stages.map((stage,index) => {
      const title = stage.metrics.length === 1 ? stage.metrics[0].title || stage.title : stage.title;
      return h('li', { class: 'workflow-step', style:'--home-step:'+index, dataset: { stage: stage.key } },
        h('div', { class: 'workflow-worker-frame' },
          h('img', { class: 'workflow-worker', src: asset(stage.key), width: 352, height: 352,
            alt: stage.alt, loading: 'lazy', decoding: 'async', draggable: 'false' })),
        h('span', { class: 'workflow-stop', 'aria-hidden': 'true' }),
        h('div', { class: 'workflow-plaque' },
          h('h3', null, title),
          stage.metrics.map((metric) => metricLink(metric, controller.signal))));
    }));

  const scene = h('div', { class: 'workflow-scene', style: '--workflow-stages:' + stages.length },
    h('img', { class: 'workflow-office', src: asset('office'), width: 1440, height: 720,
      alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' }), steps);
  const viewport = h('div', { class: 'workflow-viewport', role: 'region', tabindex: 0,
    'aria-label': 'สถานีงาน' }, scene);
  const hint = h('p', { class: 'workflow-scroll-note', hidden: true }, 'เลื่อนแนวนอนเพื่อดูขั้นถัดไป');
  host.append(h('section', { class: 'home-workflow', 'aria-labelledby': 'home-workflow-heading' },
    h('div', { class: 'workflow-heading' },
      h('h2', { id: 'home-workflow-heading' }, 'การไหลของงาน'),
      h('p', null, 'งานที่ยังค้างในแต่ละขั้น · นับทุกช่วงเวลา')),
    viewport, hint));
  const resize = new ResizeObserver(() => {
    hint.hidden = viewport.scrollWidth <= viewport.clientWidth + 1;
    viewport.tabIndex = hint.hidden ? -1 : 0;
  });
  resize.observe(viewport);
  let workers;
  function syncMotion() {
    if (document.documentElement.matches('.fx-off,.fx-paused')) {
      workers?.abort();
      workers = null;
    } else if (!workers) {
      workers = new AbortController();
      animateWorkers(steps,workers.signal);
    }
  }
  const setting = new MutationObserver(syncMotion);
  setting.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  syncMotion();

  return { shown: true, stop() { controller.abort(); workers?.abort(); setting.disconnect(); resize.disconnect(); } };
}
