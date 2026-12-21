import { sb, h, icon, fmt } from '../core.js';
import { STATIONS } from '../project-stations.js';
import { documentPages } from '../document-year.js';
import { selectPurchaseOrderList, selectQuotationList, selectWaitingQuotationRequests } from '../document-lists.js';
import { workflowReceivables, workflowTotals, importIncomingCount, workflowPeek, workflowPeekFacts } from '../home-data.js';
import { purchaseHref } from '../purchase-scope.js';
import { dateKey, poBaht } from '../report-values.js';
import { mountOrbit, orbitIcon } from './workflow-orbit.js';
import { MILESTONES_ON } from '../features.js';

const styles = new URL('./home-workflow.css', import.meta.url);
if (typeof document !== 'undefined' && document.head && !document.querySelector('link[href="' + styles.href + '"]'))
  document.head.append(h('link', { rel: 'stylesheet', href: styles.href }));

const stationNames = Object.fromEntries(STATIONS.map(({ key, name }) => [key, name]));

// A single paginated snapshot per permitted queue feeds the count, amount and rows.
// Re-selecting a department never reads the database.
function tile({ from, amountOf, summarize, peek, ...metric }) {
  return {
    ...metric, peek,
    summarize: summarize || ((rows) => workflowTotals(rows, amountOf)),
    read: (signal) => documentPages(() => {
      signal.throwIfAborted();
      return from(peek.fields).order('id').abortSignal(signal);
    }),
  };
}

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
    from: (fields) => selectPurchaseOrderList(type, fields).eq('status', 'draft'), amountOf: poBaht,
    peek: { kind: 'poDrafts', fields: poPeekFields, href: (x) => order(x.id) },
  });
  const poWaiting = (kind, label) => tile({
    route: 'quotation-purchase/' + kind + '-receive', href: '#/quotation-purchase/' + kind + '-receive/waiting/year/all',
    label, unit: 'ใบ',
    from: (fields) => selectPurchaseOrderList(kind + '-receive', fields), amountOf: poBaht,
    peek: { kind: 'poWaiting', fields: poPeekFields, href: (x) => order(x.id) },
  });
  // "รอรับต่างประเทศ" has one source when the account sees the overseas tracker: its jobs already ordered
  // (steps 4-10) whose goods are not at the company yet. Purchase orders are not mixed in.
  const importIncoming = (label) => tile({
    route: TRACKING_ROUTE, label, unit: 'งาน',
    from: (fields) => sb.from('erp_import_jobs').select(fields).is('deleted_at', null),
    summarize: (jobs) => ({ count: importIncomingCount(jobs), note: 'สั่งซื้อแล้ว ของยังไม่ถึงบริษัท' }),
    peek: { kind: 'importJobs', fields: 'id,ref_no,maker,product,job_no,state,step,next_action,next_date', href: (x) => '#/' + TRACKING_ROUTE + '/' + encodeURIComponent(x.id) },
  });

  // The quotation comes first, then the project. LG is a separate register alongside delivery.
  return [
    {
      key: 'quotation', title: stationNames.quote,
      metrics: [
        tile({
          route: 'quotation/requests', label: 'คำขอรอทำ', unit: 'รายการ',
          from: (fields) => selectWaitingQuotationRequests(undefined, fields),
          summarize: (rows) => ({ count: rows.length }),
          peek: { kind: 'requests', href: () => null, fields: 'id,sheet_row,customer,product,due,sheet_received_at' },
        }),
        tile({
          route: 'quotation/drafts', href: '#/quotation/drafts/year/all', label: 'ใบเสนอราคาฉบับร่าง', unit: 'ใบ',
          from: (fields) => selectQuotationList('drafts', fields), amountOf: (row) => row.total,
          peek: { kind: 'drafts', fields: 'id,doc_no,doc_date,date_label,created_at,title,total,customer:erp_customers(name),customer_text:form_data->>customer',
            options: { partyOf: (r) => r.customer?.name || String(r.customer_text || '').trim() }, href: (x) => quoteEdit(x.id) || quoteView(x.id) },
        }),
      ],
    },
    {
      key: 'projects', title: 'โครงการ',
      metrics: [
        tile({
          route: 'projects/list', label: 'งานที่ยังเดิน', unit: 'โครงการ',
          from: (fields) => sb.from('erp_projects').select(fields).in('status', ['planning', 'active']),
          amountOf: (row) => row.contract_value,
          peek: { kind: 'projects', fields: projectPeekFields, href: (x) => project(x.id) },
        }),
        tile({
          // a bidding job is a project (migration 0017): the jobs we got that nobody has started yet
          route: 'projects/analysis', label: 'ได้งานแล้ว ยังไม่เริ่ม', unit: 'งาน',
          from: (fields) => sb.from('erp_projects').select(fields).eq('bid_result', 'won').eq('status', 'planning'),
          amountOf: (row) => row.contract_value,
          peek: { kind: 'projects', fields: projectPeekFields, options: { won: true }, href: (x) => project(x.id) },
        }),
      ],
    },
    {
      key: 'purchase', title: stationNames.order,
      metrics: [poDraft('domestic', 'ร่างในประเทศ'), poDraft('import', 'ร่างต่างประเทศ')],
    },
    {
      key: 'delivery', title: 'รับของและส่งมอบ',
      metrics: [
        poWaiting('domestic', 'รอรับในประเทศ'),
        visible(TRACKING_ROUTE) ? importIncoming('รอรับต่างประเทศ') : poWaiting('import', 'รอรับต่างประเทศ'),
        // The only true count was pending milestones. With the feature off there is nothing honest to count here,
        // so the tile is left out. The strip still shows goods waiting to be received, and the invoice tiles stay.
        ...(MILESTONES_ON ? [tile({
          route: 'projects/milestones', label: 'งวดรอส่งมอบ', unit: 'งวด',
          from: (fields) => sb.from('erp_milestones').select(fields).eq('status', 'pending'), amountOf: (row) => row.amount,
          peek: { kind: 'milestones', fields: 'id,seq,title,due_date,amount,project_id,project:erp_projects(code,name)', href: (x) => project(x.projectId) },
        })] : []),
      ],
    },
    {
      key: 'guarantee', title: 'หนังสือค้ำประกัน',
      metrics: [tile({
        route: 'finance/guarantees/list', label: 'LG ยังไม่คืน', unit: 'ฉบับ', amountLabel: 'วงเงินค้ำ',
        from: (fields) => sb.from('erp_guarantees').select(fields).is('deleted_at', null).eq('returned', false),
        amountOf: (row) => row.guarantee_amount,
        peek: { kind: 'guarantees', fields: 'id,company_code,subject,letter_no,end_date,guarantee_amount', href: (x) => '#/finance/guarantees/' + encodeURIComponent(x.id) },
      })],
    },
    {
      key: 'finance', title: 'วางบิลและรับเงิน',
      metrics: [
        tile({
          route: 'finance/invoices', label: 'ใบแจ้งหนี้ฉบับร่าง', unit: 'ใบ',
          from: (fields) => sb.from('erp_invoices').select(fields).eq('status', 'draft'), amountOf: (row) => row.total,
          peek: { kind: 'drafts', fields: 'id,doc_no,doc_date,created_at,total,customer:erp_customers(name)',
            options: { partyOf: (r) => r.customer?.name }, href: (x) => '#/finance/invoices/' + encodeURIComponent(x.id) },
        }),
        tile({
          route: 'finance/income-register', href: '#/finance/income-register/outstanding', label: 'งานรอรับเงิน', unit: 'งาน',
          amountLabel: 'ยอดค้างชำระ',
          from: (fields) => sb.from('erp_income_jobs').select(fields).is('deleted_at', null),
          summarize: workflowReceivables,
          // the register has no page per job: a row opens the job's project when it is linked to one
          peek: { kind: 'receivables', fields: 'id,total,paid_amount:received,job_no,item,agency,division,project_id', href: (x) => project(x.projectId) },
        }),
      ],
    },
  ].map((stage) => ({ ...stage, metrics: stage.metrics.filter((metric) => metric && visible(metric.route)) }))
    .filter(({ metrics }) => metrics.length);
}

const BATCH = 30;
const dates = {
  projects: 'สิ้นสุด', poWaiting: 'กำหนดรับ', importJobs: 'นัดถัดไป', guarantees: 'กำหนดรับคืน',
  milestones: 'กำหนดส่งมอบ', requests: 'รับคำขอ', drafts: 'วันที่เอกสาร', poDrafts: 'วันที่เอกสาร',
};

function snapshot(metric, rows, today) {
  const summary = metric.summarize(rows);
  const view = workflowPeek(metric.peek.kind, rows, {
    ...metric.peek.options, today, money: summary.baht != null, unit: metric.unit, limit: rows.length,
  });
  // For requests the displayed date is receipt, not the requested deadline.
  const deadlines = metric.peek.kind === 'requests' ? new Map(rows.map(r => [r.id, dateKey(r.due)])) : null;
  const overdue = view.items.filter(item => item.late);
  for (const item of overdue) {
    const due = deadlines ? deadlines.get(item.id) : item.date;
    item.delay = Math.round((Date.parse(today) - Date.parse(due)) / 86400000);
  }
  overdue.sort((a, b) => b.delay - a.delay);
  return { summary, view, overdue, days: overdue[0]?.delay || 0 };
}

function record(metric, item) {
  const href = metric.peek.href(item);
  const meta = [item.code !== item.title && item.code, item.party, item.note].filter(Boolean).join(' · ');
  const detail = [item.date && dates[metric.peek.kind] + ' ' + fmt.date(item.date),
    item.baht != null && fmt.money(item.baht) + ' บาท', item.foreign].filter(Boolean).join(' · ');
  return h('li', null, h(href ? 'a' : 'div', { class: 'wf-record', href },
    h('span', null, h('strong', null, item.title), meta && h('small', null, meta), detail && h('small', null, detail)),
    item.when && h('span', { class: 'wf-tag' + (item.late ? ' wf-due' : '') }, item.when),
    href && icon('arrow', 'sm')));
}

function showList(list, metric, lateOnly) {
  const { view, overdue } = metric.data;
  const items = lateOnly ? overdue : view.items;
  if (!items.length) {
    list.append(h('p', { class: 'wf-state' }, 'ไม่มีรายการค้างในขั้นนี้'));
    return;
  }
  const rows = h('ul');
  const more = h('button', { type: 'button', class: 'wf-more', onclick: append });
  let shown = 0;
  function append() {
    const start = shown;
    shown = Math.min(items.length, start + BATCH);
    rows.append(...items.slice(start, shown).map(item => record(metric, item)));
    more.hidden = shown === items.length;
    more.textContent = 'ดูเพิ่มอีก ' + fmt.num(Math.min(items.length - shown, BATCH)) + ' ' + metric.unit;
    if (start) {
      const next = rows.children[start].firstElementChild;
      if (!next.hasAttribute('href')) next.tabIndex = -1;
      next.focus({ preventScroll: true });
      list.scrollTop += next.getBoundingClientRect().top - list.getBoundingClientRect().top;
    }
  }
  append();
  list.append(rows, more);
  if (!lateOnly && view.lines.length) {
    list.append(h('details', { class: 'wf-breakdown' }, h('summary', null, view.heading),
      view.lines.map(([label, text]) => h('div', null, h('span', null, label), h('span', null, text)))));
  }
}

const signalLoading = () => [h('span', { class: 'wf-skel wf-skel-dot', 'aria-hidden': 'true' }), 'กำลังตรวจสอบ…'];

const fastLoading = () => h('div', { class: 'wf-fast-wait', role: 'status' },
  h('small', { class: 'wf-load-text' }, 'กำลังตรวจสอบกำหนดงาน…'),
  h('span', { class: 'wf-fast-skels', 'aria-hidden': 'true' },
    h('span', { class: 'wf-skel' }),
    h('span', { class: 'wf-skel' })));

function setQueueLoading(metric) {
  metric.value.classList.add('is-loading');
  metric.value.replaceChildren(
    h('span', { class: 'wf-skel wf-skel-qty', 'aria-hidden': 'true' }),
    h('span', { class: 'sr-only wf-print-text' }, 'กำลังโหลด…'));
}

function sumSkeleton(metric) {
  const single = metric.peek.kind === 'requests' || metric.peek.kind === 'importJobs';
  return h('div', { class: 'wf-skel-sum', 'aria-hidden': 'true' },
    single
      ? h('span', { class: 'wf-skel wf-skel-note' })
      : h('div', null, h('span', { class: 'wf-skel wf-skel-k' }), h('span', { class: 'wf-skel wf-skel-v-lg' })));
}

function listSkeleton() {
  const row = (cls) => h('div', { class: 'wf-skel-row ' + cls },
    h('span', { class: 'wf-skel-copy' },
      h('span', { class: 'wf-skel wf-skel-title' }),
      h('span', { class: 'wf-skel wf-skel-meta' })),
    h('span', { class: 'wf-skel wf-skel-tag' }));
  return h('div', { class: 'wf-loading', role: 'status' },
    h('p', { class: 'wf-load-status' }, 'กำลังโหลดรายการ…'),
    h('div', { class: 'wf-skel-list', 'aria-hidden': 'true' },
      row('is-a'), row('is-b'), row('is-c')));
}

export function mountWorkflow(host, visible) {
  const stages = workflowStages(visible);
  if (!stages.length) return { shown: false, stop() {} };
  const controller = new AbortController();
  const { signal } = controller;
  const today = fmt.today();
  const metrics = stages.flatMap(stage => stage.metrics);
  const initialIndex = Math.max(0, stages.findIndex(stage => stage.key === 'delivery'));
  let active, selected, lateOnly;
  const alert = h('span', { class: 'wf-signal' }, ...signalLoading());
  const fast = h('div', { class: 'wf-fast', role: 'group', 'aria-label': 'ทางลัดงานที่เลยกำหนดนานที่สุด' },
    fastLoading());
  const scene = h('div', { class: 'wf-orbit' });
  const caption = h('div', { class: 'wf-caption' });
  const queues = h('div', { class: 'wf-queues', role: 'group', 'aria-label': 'ประเภทงาน' });
  const sum = h('div', { class: 'wf-sum' });
  const all = h('button', { type: 'button', onclick: () => display(selected, false) });
  const late = h('button', { type: 'button', onclick: () => display(selected, true) });
  const list = h('div', { class: 'wf-list', tabindex: 0, role: 'region', 'aria-label': 'รายการงานค้าง' });
  const note = h('small');
  const open = h('a', { class: 'wf-open' }, 'เปิดหน้ารายการ', icon('arrow', 'sm'));
  const panel = h('section', { class: 'wf-panel', 'aria-label': 'รายละเอียดแผนก' },
    caption, queues, sum, h('div', { class: 'wf-filters', role: 'group', 'aria-label': 'กรองรายการ' }, all, late),
    list, h('div', { class: 'wf-footer' }, note, open));
  const block = h('section', { class: 'home-workflow', 'aria-labelledby': 'home-workflow-heading' },
    h('div', { class: 'wf-layout' },
      h('div', { class: 'wf-world' },
        h('div', { class: 'wf-heading' },
          h('h2', { id: 'home-workflow-heading' }, 'ภาพรวมงานค้าง'),
          h('span', { class: 'wf-count' }, stages.length + ' แผนก'), alert),
        scene, fast), panel));
  host.append(block);

  function display(metric, overdueOnly) {
    if (signal.aborted) return;
    selected = metric;
    lateOnly = overdueOnly;
    for (const m of stages[active].metrics) m.button.setAttribute('aria-pressed', String(m === selected));
    open.href = metric.href || '#/' + metric.route;
    open.setAttribute('aria-label', 'เปิดหน้ารายการ ' + metric.label);
    all.setAttribute('aria-pressed', String(!lateOnly));
    late.setAttribute('aria-pressed', String(lateOnly));
    const data = metric.data;
    all.disabled = !data;
    late.disabled = !data?.overdue.length;
    all.textContent = data ? 'ทั้งหมด ' + fmt.num(data.summary.count) + ' ' + metric.unit : 'ทั้งหมด';
    late.replaceChildren(icon('clock', 'sm'), data ? 'เลยกำหนด ' + fmt.num(data.overdue.length) : 'เลยกำหนด');
    list.replaceChildren();
    list.scrollTop = 0;
    sum.replaceChildren();
    note.textContent = lateOnly ? 'ยอดด้านบนรวมทุกรายการ' : 'ทุกช่วงเวลา · ณ ' + fmt.date(today);
    if (!data) {
      if (metric.failed) {
        panel.setAttribute('aria-busy', 'false');
        list.append(
          h('p', { class: 'wf-state', role: 'alert' }, 'โหลดรายการไม่สำเร็จ'),
          h('button', { type: 'button', class: 'wf-more', onclick: () => {
            metric.button.focus({ preventScroll: true });
            load(metric);
          } }, 'ลองใหม่'));
      } else {
        panel.setAttribute('aria-busy', 'true');
        sum.append(sumSkeleton(metric));
        list.append(listSkeleton());
      }
      return;
    }
    panel.setAttribute('aria-busy', 'false');
    const facts = workflowPeekFacts(data.summary, metric);
    if (facts.length) {
      for (const [label, value] of facts) sum.append(h('div', null, h('span', null, label), h('b', null, value)));
    } else sum.textContent = data.summary.note || (metric.peek.kind === 'requests' ? 'รอจัดทำใบเสนอราคา' : '');
    showList(list, metric, lateOnly);
  }

  function choose(index, metric = stages[index].metrics[0], overdueOnly = false) {
    if (signal.aborted) return;
    const stage = stages[index];
    active = index;
    const two = n => String(n).padStart(2, '0');
    caption.replaceChildren(h('span', { class: 'wf-stamp', 'aria-hidden': 'true' }, orbitIcon(stage.key)),
      h('div', null, h('small', null, 'แผนก ' + two(index + 1) + ' / ' + two(stages.length)), h('h3', null, stage.title)));
    queues.replaceChildren(...stage.metrics.map(m => m.button));
    display(metric, overdueOnly);
  }

  function shortcuts() {
    const urgent = [];
    stages.forEach((stage, index) => {
      const worst = stage.metrics.reduce((a, b) => (b.data?.days || 0) > (a.data?.days || 0) ? b : a);
      const days = worst.data?.days || 0;
      if (stage.days !== days) orbit.setLate(index, days);
      stage.days = days;
      if (days) urgent.push({ index, worst, days });
    });
    const loading = metrics.some(m => !m.data && !m.failed);
    const failed = metrics.filter(m => m.failed);
    alert.classList.toggle('wf-due', !!urgent.length || (!loading && !!failed.length));
    alert.replaceChildren(...(urgent.length ? [icon('alert', 'sm'), 'เลยกำหนด ' + urgent.length + ' แผนก'] :
      loading ? signalLoading() : [failed.length ? 'ข้อมูลไม่ครบ' : 'ไม่มีงานเลยกำหนด']));
    // Do not replace a shortcut under a pointer or keyboard while other requests finish.
    if (loading) return;
    const links = urgent.sort((a,b) => b.days - a.days).slice(0, 3).map(({ index, worst, days }) =>
      h('button', { type: 'button', onclick: () => {
        if (signal.aborted) return;
        orbit.select(index);
        choose(index, worst, true);
      } }, h('span', null, worst.label), h('b', null, fmt.num(days) + ' วัน'), icon('arrow', 'sm')));
    if (failed.length) {
      const retryBtn = h('button', { class: 'wf-retry', type: 'button', onclick: () => {
        const index = stages.findIndex(stage => stage.metrics.includes(failed[0]));
        orbit.select(index);
        if (!urgent.length) fast.replaceChildren(fastLoading());
        else retryBtn.replaceWith(h('small', { class: 'wf-load-text', role: 'status' }, 'กำลังโหลดใหม่…'));
        if (!urgent.length) {
          alert.classList.remove('wf-due');
          alert.replaceChildren(...signalLoading());
        }
        failed.forEach(load);
        choose(index, failed[0]);
        failed[0].button.focus({ preventScroll: true });
      } }, 'ลองใหม่ ' + failed.length + ' คิว');
      links.push(retryBtn);
    }
    fast.replaceChildren(...(links.length
      ? [urgent.length && h('span', null, 'ช้าที่สุดก่อน'), ...links].filter(Boolean)
      : [h('small', null, 'เลือกแผนกเพื่อดูรายการค้าง')]));
  }

  async function load(metric) {
    if (signal.aborted || metric.loading || metric.data) return;
    metric.loading = true;
    const retry = metric.failed;
    metric.failed = false;
    setQueueLoading(metric);
    if (retry && selected === metric) display(metric, false);
    try {
      const rows = await metric.read(signal);
      if (signal.aborted) return;
      metric.data = snapshot(metric, rows, today);
      metric.value.classList.remove('is-loading');
      metric.value.textContent = fmt.num(metric.data.summary.count) + ' ' + metric.unit;
    } catch (error) {
      if (signal.aborted) return;
      metric.failed = true;
      metric.value.classList.remove('is-loading');
      metric.value.textContent = 'โหลดไม่ได้';
      console.warn('home workflow:', metric.route, error?.code || 'load failed');
    } finally {
      metric.loading = false;
    }
    if (signal.aborted) return;
    if (selected === metric) display(metric, lateOnly);
    shortcuts();
  }

  for (const metric of metrics) {
    metric.value = h('b', null);
    setQueueLoading(metric);
    metric.button = h('button', { class: 'wf-queue', type: 'button', onclick: () => display(metric, false) },
      h('span', null, metric.label), metric.value);
  }
  choose(initialIndex);
  const orbit = mountOrbit(scene, {
    stages: stages.map(({ key, title }) => ({ key, title })), initialIndex, signal,
    onSelect: index => choose(index),
  });
  metrics.forEach(load);
  return { shown: true, stop() { controller.abort(); } };
}
