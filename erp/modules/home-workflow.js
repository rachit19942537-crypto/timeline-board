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
  // Quotation comes first, then the project it wins (owner, 2026-12-06). LG is a separate register alongside delivery.
  return [
    {
      key: 'quotation', title: stationNames.quote,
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
      metrics: [poDraft('domestic', 'ร่างในประเทศ'), poDraft('import', 'ร่างต่างประเทศ')],
    },
    {
      key: 'delivery', title: 'รับของและส่งมอบ',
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
      metrics: [{
        route: 'finance/guarantees/list', label: 'LG ยังไม่คืน', unit: 'ฉบับ', amountLabel: 'วงเงินค้ำ',
        read: readTotals(() => sb.from('erp_guarantees').select('id,guarantee_amount')
          .is('deleted_at', null).eq('returned', false), (row) => row.guarantee_amount),
      }],
    },
    {
      key: 'finance', title: 'วางบิลและรับเงิน',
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

// Coordinates are floor positions in the meeting-room illustration, in workflow order.
const seats = {
  quotation: [9, 65], projects: [22, 83], purchase: [37, 94],
  delivery: [60, 95], guarantee: [79, 83], finance: [88, 65],
};
const aisle = Object.values(seats);
const staff = ['coordinator', 'buyer', 'accountant'];
const hopMs = 2900;

function makeRunner(name) {
  const legs = ['far', 'near'].map((side) => {
    const shoe = art('courier-shoe', 'workflow-shoe', 44, 78);
    const hip = h('span', { class: 'workflow-leg ' + side },
      art('courier-thigh', 'workflow-thigh', 35, 78), shoe);
    return { hip, shoe };
  });
  const file = h('span', { class: 'workflow-cargo file' });
  const box = h('span', { class: 'workflow-cargo box' });
  const torso = h('span', { class: 'workflow-torso' }, art(name, 'workflow-shirt', 50, 71),
    file, box, art(name, 'workflow-hand', 50, 71));
  const body = h('span', { class: 'workflow-body' }, legs.map(({ hip }) => hip), torso);
  const face = h('span', { class: 'workflow-facing' },
    h('span', { class: 'workflow-figure' }, h('span', { class: 'workflow-footprint' }), body));
  const actor = h('div', { class: 'workflow-runner', 'aria-hidden': 'true' },
    h('span', { class: 'workflow-person-size' }, face));
  return { actor, face, body, torso, legs, file, box };
}

// Every visible link has an outbound handoff. Split adjacent links among up to
// three colleagues. The next colleague starts when the previous one arrives.
function relay(runner, stops, first, last, cycle, halos) {
  const { actor, face, legs, body, torso, file, box } = runner;
  const tracks = new Map();
  const add = (element, time, values) => {
    if (!tracks.has(element)) tracks.set(element, []);
    tracks.get(element).push({ offset: time / cycle, ...values });
  };
  const rotate = (element, t, deg) => add(element, t, { transform: 'rotate(' + deg + 'deg)' });
  const jointAngles = [[-25, -15, 3, 21, 26, 11, -9, -21], [12, 9, 5, 6, 24, 48, 38, 20]];
  const place = (seat, returning) => {
    const [x, y] = aisle[seat];
    // Leave handoff partners facing each other at a shared stop.
    const shift = seat === stops[first] && first > 0 ? 2 :
      seat === stops[last] && last < stops.length - 1 ? -2 : 0;
    return 'translate(' + (x + shift) + '%,' + (y + (returning ? 2 : 0)) + '%)';
  };
  actor.style.transform = place(stops[first], false);
  let time = 0;
  const step = (a, b, returning) => {
    const from = stops[a], to = stops[b], dir = Math.sign(to - from);
    const distance = Math.abs(to - from);
    const travel = distance * 0.76;
    // Follow the perimeter even when a user's menu omits intermediate stations.
    for (let j = 0; j <= distance; j++)
      add(actor, time + travel * j / distance, { transform: place(from + dir * j, returning) });
    add(actor, time + distance, { transform: place(to, returning) });
    const facing = 'scaleX(' + dir + ')';
    add(face, time + 0.045, { transform: facing });
    add(face, time + distance - 0.045, { transform: facing });
    if (!returning) {
      const halo = halos[b];
      for (const [t, opacity] of [[0, 0], [time + travel, 0], [time + travel + 0.08, 1],
        [time + distance - 0.05, 1], [time + distance, 0], [cycle, 0]]) add(halo, t, { opacity });
    }
    const parcel = from === 2 && to === 3;
    for (const [object, carrying] of [[file, !returning && !parcel], [box, !returning && parcel]]) {
      add(object, time, { opacity: 0 });
      add(object, time + 0.05, { opacity: Number(carrying) });
      add(object, time + distance - 0.12, { opacity: Number(carrying) });
      add(object, time + distance, { opacity: 0 });
    }
    const beats = distance * 3 * 8;
    for (let beat = 0; beat <= beats; beat++) {
      const t = time + travel * beat / beats;
      legs.forEach(({ hip, shoe }, i) => {
        const phase = (beat + 4 * i) % 8;
        rotate(hip, t, jointAngles[0][phase]);
        rotate(shoe, t, jointAngles[1][phase]);
      });
      if (beat % 2 === 0) add(body, t, { transform: 'translateY(' + (beat % 4 ? -1.5 : 0) + 'px)' });
    }
    for (const { hip, shoe } of legs) {
      for (const joint of [hip, shoe]) {
        rotate(joint, time + travel + 0.07, 0);
        rotate(joint, time + distance - 0.03, 0);
      }
    }
    rotate(torso, time, 1);
    rotate(torso, time + travel, 1);
    rotate(torso, time + travel + 0.09, returning ? 0 : 9);
    rotate(torso, time + distance, 1);
    time += distance;
  };
  for (let i = first; i < last; i++) step(i, i + 1, false);
  for (let i = last; i > first; i--) step(i, i - 1, true);
  // A shorter leg waits at its pickup point until the next batch arrives.
  if (time < cycle) {
    add(actor, cycle, { transform: place(stops[first], true) });
    add(face, cycle - 0.045, { transform: 'scaleX(-1)' });
    for (const { hip, shoe } of legs) {
      rotate(hip, cycle - 0.03, 0);
      rotate(shoe, cycle - 0.03, 0);
    }
  }
  const phase = (cycle - (stops[first] - stops[0]) % cycle + 0.25) % cycle;
  return [...tracks].map(([el, frames]) => {
    const animation = el.animate(frames, { duration: cycle * hopMs, iterations: Infinity, fill: 'both' });
    animation.pause();
    animation.currentTime = phase * hopMs;
    return animation;
  });
}

function animateRoom(room, stops, button, signal) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const edges = stops.length - 1;
  const count = Math.min(staff.length, edges);
  const parts = Array.from({ length: count }, (_, i) => ({
    runner: makeRunner(staff[i]), first: Math.round(i * edges / count), last: Math.round((i + 1) * edges / count),
  }));
  const cycle = 2 * Math.max(1, ...parts.map(({ first, last }) => stops[last] - stops[first]));
  const halos = [...room.querySelectorAll('.workflow-handoff')];
  for (const { runner, first } of parts) {
    const [x, y] = aisle[stops[first]];
    runner.actor.style.transform = 'translate(' + x + '%,' + y + '%)';
    runner.actor.dataset.staticCargo = stops[first] === 2 && stops[first + 1] === 3 ? 'box' : 'file';
    room.append(runner.actor);
  }
  let animations = [], onScreen = false, paused = false;
  function playback() {
    const run = onScreen && !document.hidden && !paused && !reduced.matches;
    room.classList.toggle('workflow-running', run);
    for (const anim of animations) run ? anim.play() : anim.pause();
  }
  function preference() {
    for (const anim of animations) anim.cancel();
    animations = reduced.matches ? [] : parts.flatMap(({ runner, first, last }) => relay(runner, stops, first, last, cycle, halos));
    button.hidden = reduced.matches;
    playback();
  }
  button.addEventListener('click', () => {
    paused = !paused;
    button.textContent = paused ? 'เล่นภาพเคลื่อนไหว' : 'พักภาพเคลื่อนไหว';
    playback();
  }, { signal });
  const observer = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; playback(); });
  observer.observe(room);
  const size = new ResizeObserver(() => room.style.setProperty('--person-scale', room.clientHeight * 0.35 / 111));
  size.observe(room);
  document.addEventListener('visibilitychange', playback, { signal });
  reduced.addEventListener('change', preference, { signal });
  preference();
  signal.addEventListener('abort', () => {
    observer.disconnect();
    size.disconnect();
    for (const anim of animations) anim.cancel();
    room.classList.remove('workflow-running');
  }, { once: true });
}

export function mountWorkflow(host, visible) {
  const stages = workflowStages(visible);
  if (!stages.length) return { shown: false, stop() {} };
  const controller = new AbortController();
  const stops = stages.map(({ key }) => Object.keys(seats).indexOf(key));
  const pause = h('button', { type: 'button', class: 'workflow-pause' }, 'พักภาพเคลื่อนไหว');
  const photo = art('meeting-room', 'workflow-room-photo', 1921, 819,
    'ทีมงานประชุมรอบโต๊ะกลางห้อง พนักงานเดินส่งแฟ้มและกล่องตามลำดับงาน');
  const room = h('div', { class: 'workflow-room' }, photo);
  if (stops.length > 1) {
    const ns = 'http://www.w3.org/2000/svg';
    const guide = document.createElementNS(ns, 'svg');
    guide.setAttribute('viewBox', '0 0 1921 819');
    guide.setAttribute('aria-hidden', 'true');
    guide.setAttribute('class', 'workflow-guide');
    const line = document.createElementNS(ns, 'polyline');
    const floor = aisle.slice(stops[0], stops[stops.length - 1] + 1);
    line.setAttribute('points', floor.map(([x, y]) => [x * 19.21, Math.min(y + 3, 96) * 8.19].join(',')).join(' '));
    guide.append(line);
    room.append(guide);
  }
  // Feathered patches of the same image let a presenter and two listeners gesture
  // independently while the shared table, floor and other architecture stay fixed.
  for (const [x, y, w, height, delay] of [[12, 15, 12, 22, 0], [39, 12, 13, 21, -1], [68, 27, 7, 17, -2.4]]) {
    room.append(h('span', { class: 'workflow-gesture', 'aria-hidden': 'true', style:
      { left: x + '%', top: y + '%', width: w + '%', height: height + '%',
        backgroundSize: (10000 / w) + '% ' + (10000 / height) + '%',
        backgroundPosition: (x * 100 / (100 - w)) + '% ' + (y * 100 / (100 - height)) + '%', animationDelay: delay + 's' } }));
  }
  const ready = () => room.style.setProperty('--meeting-image', 'url("' + photo.src + '")');
  if (photo.complete && photo.naturalWidth) ready();
  else photo.addEventListener('load', ready, { once: true, signal: controller.signal });
  const steps = h('ol', { class: 'workflow-steps', style: '--stage-count:' + stages.length });
  for (const [i, stage] of stages.entries()) {
    const number = stops[i] + 1;
    const title = stage.metrics.length === 1 ? stage.metrics[0].title || stage.title : stage.title;
    const heading = h('h3', { tabindex: -1 },
      h('span', { class: 'workflow-number', 'aria-hidden': 'true' }, number), title);
    const card = h('li', { class: 'workflow-plaque', id: 'workflow-stage-' + stage.key }, heading,
      stage.metrics.map((metric) => metricLink(metric, controller.signal)));
    steps.append(card);
    const [x, y] = seats[stage.key];
    room.append(h('button', { class: 'workflow-pin', type: 'button', 'aria-controls': card.id,
      'aria-label': 'ขั้นที่ ' + number + ' ' + title, title,
      style: 'left:' + x + '%;top:min(' + Math.min(y + 3, 96) + '%, calc(100% - 14px))',
      onClick: () => { heading.focus({ preventScroll: true }); card.scrollIntoView({ block: 'nearest', inline: 'nearest' }); },
    }, number, h('span', { class: 'workflow-pin-name' }, title),
      h('span', { class: 'workflow-handoff', 'aria-hidden': 'true' })));
  }
  host.append(h('section', { class: 'home-workflow', 'aria-labelledby': 'home-workflow-heading' },
    h('div', { class: 'workflow-heading' },
      h('h2', { id: 'home-workflow-heading' }, 'การไหลของงาน'),
      h('div', { class: 'workflow-heading-tools' },
        h('p', null, 'เลือกเลขในห้องเพื่อดูงานค้างแต่ละขั้น · นับทุกช่วงเวลา'), pause)), room, steps));
  animateRoom(room, stops, pause, controller.signal);
  return { shown: true, stop() { controller.abort(); } };
}
