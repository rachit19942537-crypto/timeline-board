import { sb, h, icon, fmt } from '../core.js';
import { STATIONS } from '../project-stations.js';
import { documentPages } from '../document-year.js';
import { selectPurchaseOrderList, selectQuotationList, selectWaitingQuotationRequests } from '../document-lists.js';
import { workflowReceivables, workflowTotals, importIncomingCount } from '../home-data.js';
import { purchaseHref } from '../purchase-scope.js';
import { poBaht } from '../report-values.js';
import { animateWorkers } from './workflow-motion.js';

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

function readRows(query, summarize) {
  return async (signal) => summarize(await documentPages(() => query().order('id').abortSignal(signal)));
}

const readTotals = (query, getAmount) => readRows(query, (rows) => workflowTotals(rows, getAmount));
const poFields = 'id,total,currency,exchange_rate';

function poDraft(type, label) {
  return {
    route: 'quotation-purchase/' + type, href: purchaseHref(type, 'all', { status: 'draft' }),
    label, unit: 'ใบ',
    read: readTotals(() => selectPurchaseOrderList(type, poFields).eq('status', 'draft'), poBaht),
  };
}

const TRACKING_ROUTE = 'purchase/tracking';

// "รอรับต่างประเทศ" follows the overseas tracker when the account sees it: jobs already ordered (steps 4-10)
// whose goods are not at the company yet. Purchase orders waiting for goods stay as the second line.
function importIncoming(poMetric, seesOrders) {
  return {
    route: TRACKING_ROUTE, label: poMetric.label, unit: 'งาน', title: poMetric.title,
    read: async (signal) => {
      const [jobs, orders] = await Promise.all([
        documentPages(() => sb.from('erp_import_jobs').select('id,step,state').is('deleted_at', null).order('id').abortSignal(signal)),
        seesOrders ? poMetric.read(signal).catch(() => null) : null,
      ]);
      const note = !orders ? '' : orders.count
        ? 'ใบสั่งซื้อรอรับ ' + fmt.num(orders.count) + ' ใบ' + (orders.baht != null ? ' · ' + fmt.money(orders.baht) + ' บาท' : '')
        : 'สั่งซื้อแล้ว ของยังไม่ถึงบริษัท';
      const incoming = importIncomingCount(jobs);
      // no ordered job in the tracker but purchase orders still wait for goods: show those, never a bare zero
      if (!incoming && orders?.count) return { ...orders, unit: 'ใบ', href: poMetric.href };
      return { count: incoming, note };
    },
  };
}

function workflowStages(visible) {
  // The quotation comes first, then the project. LG is a separate register alongside delivery.
  return [
    {
      key: 'quotation', title: stationNames.quote,
      alt: 'เจ้าหน้าที่ถือใบเสนอราคาและกดเครื่องคิดเลข',
      metrics: [
        {
          route: 'quotation/requests', label: 'คำขอรอทำ', unit: 'รายการ',
          read: countRows(() => selectWaitingQuotationRequests(exact)),
        },
        {
          route: 'quotation/drafts', href: '#/quotation/drafts/year/all', label: 'ใบเสนอราคาฉบับร่าง', unit: 'ใบ',
          read: readTotals(() => selectQuotationList('drafts', 'id,total'), (row) => row.total),
        },
      ],
    },
    {
      key: 'projects', title: 'โครงการ',
      alt: 'เจ้าหน้าที่โครงการตรวจแบบสำรวจบนโต๊ะ',
      metrics: [
        {
          route: 'projects/list', label: 'วางแผนหรือกำลังทำ', unit: 'โครงการ', title: 'โครงการ',
          read: readTotals(() => sb.from('erp_projects').select('id,contract_value')
            .in('status', ['planning', 'active']), (row) => row.contract_value),
        },
        {
          // a bidding job is a project (migration 0017): the jobs we got that nobody has started yet
          route: 'projects/analysis', label: 'ได้งานแล้ว ยังไม่เริ่ม', unit: 'งาน', title: 'โครงการ',
          read: readTotals(() => sb.from('erp_projects').select('id,contract_value')
            .eq('bid_result', 'won').eq('status', 'planning'), (row) => row.contract_value),
        },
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
        ...[['domestic','รอรับในประเทศ'],['import','รอรับต่างประเทศ']].map(([kind,label]) => ({
          route: 'quotation-purchase/'+kind+'-receive', href: '#/quotation-purchase/'+kind+'-receive/waiting/year/all',
          label, unit: 'ใบ', title: stationNames.receive,
          read: readTotals(() => selectPurchaseOrderList(kind+'-receive', poFields), poBaht),
        })).map((metric) => (metric.label === 'รอรับต่างประเทศ' && visible(TRACKING_ROUTE) ? importIncoming(metric, visible(metric.route)) : metric)),
        {
          route: 'projects/milestones', label: 'งวดรอส่งมอบ', unit: 'งวด', title: stationNames.deliver,
          read: readTotals(() => sb.from('erp_milestones').select('id,amount').eq('status', 'pending'), (row) => row.amount),
        },
      ],
    },
    {
      key: 'guarantee', title: 'หนังสือค้ำประกัน',
      alt: 'เจ้าหน้าที่ประทับตราบนหนังสือค้ำประกัน',
      metrics: [{
        route: 'finance/guarantees/list', label: 'LG ยังไม่คืน', unit: 'ฉบับ', amountLabel: 'วงเงินค้ำ',
        read: readTotals(() => sb.from('erp_guarantees').select('id,guarantee_amount')
          .is('deleted_at', null).eq('returned', false), (row) => row.guarantee_amount),
      }],
    },
    {
      key: 'finance', title: 'วางบิลและรับเงิน',
      alt: 'เจ้าหน้าที่บัญชีจัดเอกสารรับเงินข้างเครื่องคิดเลข',
      metrics: [
        {
          route: 'finance/invoices', label: 'ใบแจ้งหนี้ฉบับร่าง', unit: 'ใบ', title: stationNames.invoice,
          read: readTotals(() => sb.from('erp_invoices').select('id,total').eq('status', 'draft'), (row) => row.total),
        },
        {
          route: 'finance/income-register', href: '#/finance/income-register/outstanding', label: 'งานรอรับเงิน', unit: 'งาน', title: 'รับเงิน',
          amountLabel: 'ยอดค้างชำระ',
          read: readRows(() => sb.from('erp_income_jobs').select('id,total,paid_amount:received').is('deleted_at',null), workflowReceivables),
        },
      ],
    },
  ].map((stage) => ({ ...stage, metrics: stage.metrics.filter((metric) => metric && visible(metric.route)) }))
    .filter(({ metrics }) => metrics.length);
}

function metricLink(metric, signal) {
  const count = h('strong', { class: 'workflow-count' }, 'กำลังโหลด…');
  const value = h('span', { class: 'workflow-value', hidden: true });
  const link = h('a', { class: 'workflow-metric', href: metric.href || '#/' + metric.route },
    h('span', { class: 'workflow-metric-name' }, metric.label), count, value,
    icon('arrow', 'sm'));
  metric.read(signal).then((summary) => {
    if (signal.aborted) return;
    if (summary.href) link.setAttribute('href', summary.href);
    count.textContent = fmt.num(summary.count) + ' ' + (summary.unit || metric.unit);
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
    stages.map((stage) => {
      const title = stage.metrics.length === 1 ? stage.metrics[0].title || stage.title : stage.title;
      return h('li', { class: 'workflow-step', dataset: { stage: stage.key } },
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
  animateWorkers(steps, controller.signal);

  return { shown: true, stop() { controller.abort(); resize.disconnect(); } };
}
