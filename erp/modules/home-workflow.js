import { sb, h, icon, fmt } from '../core.js';
import { STATIONS } from '../project-stations.js';
import { documentPages } from '../document-year.js';
import { selectPurchaseOrderList, selectQuotationList, selectWaitingQuotationRequests } from '../document-lists.js';
import { workflowReceivables, workflowTotals } from '../home-data.js';
import { purchaseHref } from '../purchase-overview-data.js';
import { poBaht } from '../report-values.js';

const styles = new URL('./home-workflow.css', import.meta.url);
document.head.append(h('link', { rel: 'stylesheet', href: styles.href }));

const exact = { head: true, count: 'exact' };
const asset = (name) => new URL('../assets/workflow/' + name + '.webp', import.meta.url).href;
const stationNames = Object.fromEntries(STATIONS.map(({ key, name }) => [key, name]));
const openInvoices = ['issued', 'partial'];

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

function workflowStages(visible) {
  // Intake precedes the project station sequence. LG is a separate register alongside delivery.
  return [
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
      key: 'purchase', title: stationNames.order,
      alt: 'เจ้าหน้าที่จัดซื้อเปิดใบสั่งซื้อบนคอมพิวเตอร์ข้างกล่องสินค้า',
      metrics: [poDraft('domestic', 'ร่างในประเทศ'), poDraft('import', 'ร่างต่างประเทศ')],
    },
    {
      key: 'delivery', title: 'รับของและส่งมอบ',
      alt: 'เจ้าหน้าที่รับของสแกนบาร์โค้ดบนกล่อง',
      metrics: [
        {
          route: 'quotation-purchase/receive', href: '#/quotation-purchase/receive/waiting/year/all',
          label: 'ใบสั่งซื้อรอรับของ', unit: 'ใบ', title: stationNames.receive,
          read: readTotals(() => selectPurchaseOrderList('receive', poFields), poBaht),
        },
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
          route: 'finance/receipts/outstanding', label: 'ใบแจ้งหนี้รอรับเงิน', unit: 'ใบ', title: 'รับเงิน',
          amountLabel: 'ยอดค้างชำระ',
          read: readRows(() => sb.from('erp_invoices').select('id,total,paid_amount').in('status', openInvoices), workflowReceivables),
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
    count.textContent = fmt.num(summary.count) + ' ' + metric.unit;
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

function art(name, className, width, height, alt = '') {
  return h('img', { class: className, src: asset(name), width, height, alt,
    loading: 'lazy', decoding: 'async', draggable: 'false' });
}

// A single articulated courier shares the aisle with the desks. Each joint has a fixed
// pivot. The far leg uses the same artwork as the near leg, half a stride out of phase.
function makeCourier() {
  const legs = ['far', 'near'].map((side) => {
    const shoe = art('courier-shoe', 'workflow-shoe', 44, 78);
    const hip = h('span', { class: 'workflow-leg ' + side },
      art('courier-thigh', 'workflow-thigh', 35, 78), shoe);
    return { hip, shoe };
  });
  const torso = art('courier', 'workflow-torso', 197, 216);
  const paper = h('span', { class: 'workflow-paper' });
  const body = h('span', { class: 'workflow-body' }, legs.map(({ hip }) => hip), torso, paper);
  const actor = h('span', { class: 'workflow-courier', 'aria-hidden': 'true' },
    h('span', { class: 'workflow-figure' }, h('span', { class: 'workflow-footprint' }), body));
  return { actor, body, torso, paper, legs };
}

const hopMs = 3600;
const walkEnd = 0.76;
const strideCount = 4;
const degrees = (angle) => 'rotate(' + angle + 'deg)';

// Four strides between desks, then both feet settle while the clerk presents a sheet.
function gaitFrames(angles, otherLeg) {
  const poses = [];
  for (let beat = 0; beat <= strideCount * angles.length; beat++) {
    const phase = (beat + (otherLeg ? angles.length / 2 : 0)) % angles.length;
    poses.push({ offset: walkEnd * beat / (strideCount * angles.length), transform: degrees(angles[phase]) });
  }
  return [...poses, { offset: 0.80, transform: degrees(0) },
    { offset: 0.98, transform: degrees(0) }, { offset: 1, transform: poses[0].transform }];
}

function animateOffice(viewport, steps, courier, button, signal) {
  const desks = [...steps.children].filter((node) => node.matches('.workflow-step'));
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let inView = false, userPaused = false, route = null, fade = null, rangeKey = '';
  let joints = [];
  let scrollTimer;
  const loop = (el, frames, duration) => {
    const animation = el.animate(frames, { duration, iterations: Infinity, fill: 'both' });
    animation.pause();
    return animation;
  };

  function playback() {
    const running = inView && !document.hidden && !motion.matches && !userPaused;
    steps.classList.toggle('workflow-running', running);
    for (const animation of [...joints, route, fade]) {
      if (animation) running ? animation.play() : animation.pause();
    }
  }

  function fitRoute() {
    if (!courier) return;
    // Replay between the desks the reader can see, including after a horizontal swipe.
    const centers = desks.map((desk) => desk.offsetLeft + desk.offsetWidth / 2);
    const shown = centers.filter((x) => x >= viewport.scrollLeft && x <= viewport.scrollLeft + viewport.clientWidth);
    const path = shown.length ? shown : centers.slice(0, 1);
    const key = path.join(',') + '/' + motion.matches;
    if (key === rangeKey) return;
    rangeKey = key;
    for (const animation of [...joints, route, fade]) animation?.cancel();
    joints = [];
    route = fade = null;
    const { actor, body, torso, paper, legs } = courier;
    const origin = desks[0].offsetLeft;
    const position = (x) => 'translateX(' + (x - origin - 20) + 'px)';
    // A stationary illustration is also the fallback for a single visible desk.
    actor.style.transform = position(path.length > 1 ? (path[0] + path[1]) / 2 : path[0]);
    if (motion.matches || path.length < 2) return;

    const hops = path.length - 1;
    const journey = [{ offset: 0, transform: position(path[0]) }];
    for (let i = 0; i < hops; i++) {
      journey.push({ offset: (i + walkEnd) / hops, transform: position(path[i + 1]) },
        { offset: (i + 1) / hops, transform: position(path[i + 1]) });
    }
    route = loop(actor, journey, hops * hopMs);
    fade = loop(actor, [{ opacity: 0, offset: 0 }, { opacity: 1, offset: 0.05 / hops },
      { opacity: 1, offset: 1 - 0.06 / hops }, { opacity: 0, offset: 1 }], hops * hopMs);
    legs.forEach(({ hip, shoe }, i) => {
      joints.push(loop(hip, gaitFrames([-28, -18, 2, 22, 29, 12, -10, -24], !i), hopMs),
        loop(shoe, gaitFrames([13, 10, 7, 6, 27, 53, 43, 24], !i), hopMs));
    });
    const bounce = Array.from({ length: strideCount * 4 + 1 }, (_, beat) => ({
      offset: walkEnd * beat / (strideCount * 4), transform: 'translateY(' + (beat % 2 ? -1.6 : 0) + 'px)',
    }));
    joints.push(loop(body, [...bounce, { offset: 1, transform: 'translateY(0)' }], hopMs),
      loop(torso, [{ offset: 0, transform: degrees(1) }, { offset: walkEnd, transform: degrees(1) },
        { offset: 0.86, transform: degrees(10) }, { offset: 0.92, transform: degrees(7) },
        { offset: 1, transform: degrees(1) }], hopMs),
      loop(paper, [
        { offset: 0, opacity: 0, transform: 'translate(0,0) rotate(-8deg)' },
        { offset: 0.81, opacity: 0, transform: 'translate(0,0) rotate(-8deg)' },
        { offset: 0.86, opacity: 1, transform: 'translate(4px,-5px) rotate(-14deg)' },
        { offset: 0.94, opacity: 1, transform: 'translate(13px,-16px) rotate(-19deg)' },
        { offset: 1, opacity: 0, transform: 'translate(17px,-14px) rotate(-15deg)' },
      ], hopMs));
    playback();
  }

  function preference() {
    button.hidden = motion.matches;
    fitRoute();
    playback();
  }
  button.addEventListener('click', () => {
    userPaused = !userPaused;
    button.setAttribute('aria-pressed', String(userPaused));
    button.textContent = userPaused ? 'เล่นภาพเคลื่อนไหว' : 'พักภาพเคลื่อนไหว';
    playback();
  }, { signal });
  const intersection = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; playback(); });
  intersection.observe(viewport);
  viewport.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(fitRoute, 100);
  }, { passive: true, signal });
  document.addEventListener('visibilitychange', playback, { signal });
  motion.addEventListener('change', preference, { signal });
  preference();
  signal.addEventListener('abort', () => {
    intersection.disconnect();
    clearTimeout(scrollTimer);
    for (const animation of [...joints, route, fade]) animation?.cancel();
    steps.classList.remove('workflow-running');
  }, { once: true });
  return fitRoute;
}

export function mountWorkflow(host, visible) {
  const stages = workflowStages(visible);
  if (!stages.length) return { shown: false, stop() {} };

  const controller = new AbortController();
  const steps = h('ol', { class: 'workflow-steps' },
    stages.map((stage, index) => {
      const title = stage.metrics.length === 1 ? stage.metrics[0].title || stage.title : stage.title;
      return h('li', { class: 'workflow-step', dataset: { stage: stage.key } },
        h('div', { class: 'workflow-desk', style: '--idle-delay:' + (-index * 0.69) + 's' },
          art(stage.key, 'workflow-worker workflow-desk-base', 352, 352, stage.alt),
          art(stage.key, 'workflow-worker workflow-desk-upper', 352, 352)),
        h('span', { class: 'workflow-stop', 'aria-hidden': 'true' }),
        h('div', { class: 'workflow-plaque' },
          h('h3', null, title),
          stage.metrics.map((metric) => metricLink(metric, controller.signal))));
    }));

  const courier = stages.length > 1 ? makeCourier() : null;
  if (courier) steps.firstElementChild.append(courier.actor);
  const pause = h('button', { type: 'button', class: 'workflow-pause', 'aria-pressed': 'false' }, 'พักภาพเคลื่อนไหว');

  const scene = h('div', { class: 'workflow-scene', style: '--workflow-stages:' + stages.length },
    h('img', { class: 'workflow-office', src: asset('office'), width: 1440, height: 720,
      alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' }), steps);
  const viewport = h('div', { class: 'workflow-viewport', role: 'region', tabindex: 0,
    'aria-label': 'สถานีงาน' }, scene);
  const hint = h('p', { class: 'workflow-scroll-note', hidden: true }, 'เลื่อนแนวนอนเพื่อดูขั้นถัดไป');
  host.append(h('section', { class: 'home-workflow', 'aria-labelledby': 'home-workflow-heading' },
    h('div', { class: 'workflow-heading' },
      h('h2', { id: 'home-workflow-heading' }, 'การไหลของงาน'),
      h('div', { class: 'workflow-heading-tools' }, h('p', null, 'งานที่ยังค้างในแต่ละขั้น · นับทุกช่วงเวลา'), pause)),
    viewport, hint));
  const fitRoute = animateOffice(viewport, steps, courier, pause, controller.signal);
  const resize = new ResizeObserver(() => {
    fitRoute();
    hint.hidden = viewport.scrollWidth <= viewport.clientWidth + 1;
    viewport.tabIndex = hint.hidden ? -1 : 0;
  });
  resize.observe(viewport);

  return { shown: true, stop() { controller.abort(); resize.disconnect(); } };
}
