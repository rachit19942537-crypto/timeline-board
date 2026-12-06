// ภาพรวมประวัติการจัดซื้อ (จัดซื้อและนำเข้า → รายการแรก): what the company bought in past years, read from the
// imported reports (erp_purchase_history, report years 2558–2569). Every sum comes from one database call,
// erp_po_history_overview(year, buyer) of migration 0021; the page never downloads the orders or their lines.
// Every bar and card opens the register "ประวัติการสั่งซื้อ" with the same filter.
// The current, numbered purchase orders are not on this page: they are the lists "ใบสั่งซื้อในประเทศ / ต่างประเทศ".
import { sb, h, icon, user, fmt, pageHeader, toast, dbError, loadingBox } from '../core.js';
import { months } from '../report-values.js';
import { plainMoney, chartUnit } from '../exec-data.js';
import { routeAllowed } from '../nav.js';
import {
  HISTORY_OVERVIEW_ROUTE, historyHref, overviewHref, overviewScope, share, highest, yearCompare, monthSeries, completeness,
} from '../purchase-history-data.js';

const style = new URL('./purchase-history-overview.css', import.meta.url).href;
const STALE_MS = 5 * 60 * 1000;
const cache = new Map();   // '<user>|<year>|<buyer>' → { at, data }: coming back to a view does not ask the database again

const words = (baht) => plainMoney(baht);                       // 12.4 ล้านบาท · 850,000 บาท
const exactBaht = (baht) => fmt.money(baht) + ' บาท';            // 12,400,000.00 บาท
const count = (n) => fmt.num(n) + ' ใบ';
// a share too small to show with one decimal is not "0%": the company did buy something
const percent = (n, part) => (n < 0.1 && Number(part) > 0 ? 'น้อยกว่า 0.1%' : fmt.num(n, 1) + '%');
const split = (text) => { const i = text.lastIndexOf(' '); return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i + 1)]; };
const note = (...kids) => h('p', { class: 'exec-note' }, icon('info'), h('span', null, kids));

export function mountHistoryOverview(root, params = []) {
  if (!document.querySelector('link[href="' + style + '"]')) document.head.append(h('link', { rel: 'stylesheet', href: style }));
  const me = user();
  const state = { ...overviewScope(params), vendorBy: 'value', itemBy: 'orders' };
  const box = h('div', { class: 'pho' });
  root.replaceChildren(box);
  let alive = true, revision = 0, shown = null;

  const key = () => [me.id, state.year || '', state.buyer].join('|');
  async function read() {
    const { data, error } = await sb.rpc('erp_po_history_overview', { p_year: state.year, p_buyer: state.buyer || null });
    if (error) throw error;
    return { at: new Date(), data };
  }
  /** Show the selected year and company: from memory when it was read a moment ago, else from the database. */
  async function load({ fresh = false } = {}) {
    const seq = ++revision, k = key();
    const hit = cache.get(k);
    if (!fresh && hit && Date.now() - hit.at < STALE_MS) { shown = hit; draw(); return; }
    if (shown) box.setAttribute('aria-busy', 'true'); else { box.replaceChildren(); loadingBox(box); }
    try {
      const got = await read();
      cache.set(k, got);
      if (!alive || seq !== revision) return;
      shown = got;
      draw();
    } catch (e) {
      if (!alive || seq !== revision) return;
      const missing = e?.code === 'PGRST202';   // the database is older than this page
      box.replaceChildren(h('section', { class: 'card pho-empty' }, icon('alert'),
        h('b', null, missing ? 'ฐานข้อมูลยังไม่รองรับหน้านี้' : 'โหลดภาพรวมไม่สำเร็จ'),
        h('span', null, missing ? 'กรุณาแจ้งผู้ดูแลระบบให้ปรับปรุงฐานข้อมูล (migration 0021)' : dbError(e)),
        h('button', { type: 'button', class: 'btn', onclick: () => load({ fresh: true }) }, icon('refresh', 'sm'), 'ลองใหม่')));
    } finally {
      box.removeAttribute('aria-busy');
    }
  }
  /** Change the year or the company without leaving the page: the address follows, so Back and a bookmark work. */
  function go(over) {
    Object.assign(state, over);
    const url = overviewHref(state.year, state.buyer);
    if (location.hash !== url) history.pushState(null, '', url);
    load();
  }
  const register = (filters = {}) => historyHref({ year: state.year, buyer: state.buyer, ...filters });

  /* ------------------------------------------------------------ pieces */
  function seg(label, pairs, value, change, name) {
    const id = 'pho-' + name;
    return h('div', { class: 'pho-scope-group' }, h('span', { class: 'pho-scope-label', id }, label),
      pairs.length <= 14
        ? h('div', { class: 'seg pho-seg', role: 'group', 'aria-labelledby': id }, pairs.map(([v, text, none]) => h('button', {
          type: 'button', 'aria-pressed': String(v === value), 'data-k': name + '-' + v, class: none ? 'pho-none' : null, title: none || null, onclick: () => change(v) }, text)))
        : (() => { const el = h('select', { class: 'input', 'aria-labelledby': id, 'data-k': name, onchange: (e) => change(e.target.value) },
          pairs.map(([v, text, none]) => h('option', { value: v }, text + (none ? ' (ไม่มีใบ)' : '')))); el.value = value; return el; })());
  }
  /** Ranked horizontal bars. rows = [{ k, name, value, text, sub, href }]; the first row is the one the conclusion names. */
  function bars(rows, word, marked = 0) {
    const max = Math.max(1, ...rows.map((r) => r.value || 0));
    return h('ol', { class: 'pho-bars' }, rows.map((r, i) => h('li', null, h('a', { class: 'pho-bar' + (i === marked ? ' hi' : ''), href: r.href, 'aria-current': i === marked && marked > 0 ? 'true' : null, 'data-k': r.k },
      h('span', { class: 'pho-bar-no', 'aria-hidden': 'true' }, String(i + 1)),
      h('span', { class: 'pho-bar-name' }, r.name),
      h('span', { class: 'pho-bar-track', 'aria-hidden': 'true' }, h('i', { style: `width:${(Math.max(0, r.value || 0) / max * 100).toFixed(2)}%` })),
      h('span', { class: 'pho-bar-val' }, h('b', null, r.text), r.sub ? h('small', null, r.sub) : null),
      icon('chevron', 'sm'), h('span', { class: 'sr-only' }, word)))));
  }
  const card = (k, question, say, ...kids) => h('section', { class: 'card exec-card pho-chart', 'data-chart': k },
    h('h3', { class: 'exec-q' }, question), h('p', { class: 'exec-say' }, say), ...kids);
  const toggle = (label, pairs, value, change, name) => h('div', { class: 'seg pho-toggle', role: 'group', 'aria-label': label },
    pairs.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(v === value), 'data-k': name + '-' + v, onclick: () => change(v) }, text)));

  /* ------------------------------------------------------------ the page */
  function draw() {
    if (!alive || !shown) return;
    const d = shown.data, t = d.totals, c = completeness(t);
    const years = d.filters.years, buyers = d.filters.buyers;
    const focused = box.contains(document.activeElement) ? document.activeElement.dataset?.k : null;
    const span = years.length ? (years.at(-1) === years[0] ? String(years[0]) : `${years.at(-1)}–${years[0]}`) : '';
    const when = state.year ? `ปี ${state.year}` : 'ทุกปี';
    const who = state.buyer || 'ทุกบริษัท';
    const scopeWord = `${when} · ${who}`;

    box.replaceChildren();
    pageHeader(box, {
      title: 'ภาพรวมประวัติการจัดซื้อ',
      subtitle: 'สรุปใบสั่งซื้อในประเทศย้อนหลังจากรายงานเก่า' + (span ? ` (ปีรายงาน ${span})` : '') + ' · ใบสั่งซื้อที่กำลังดำเนินการอยู่ที่เมนู “ใบสั่งซื้อในประเทศ / ต่างประเทศ”',
      actions: [{ label: 'เปิดทะเบียนประวัติ', icon: 'search', onClick: () => { location.hash = register(); } }],
    });

    if (!years.length) {
      box.append(h('section', { class: 'card pho-empty' }, icon('inbox'), h('b', null, 'ยังไม่มีประวัติจากรายงานเก่า'),
        h('span', null, 'เมื่อผู้ดูแลระบบนำเข้ารายงานจัดซื้อย้อนหลังแล้ว ยอดรายปี ผู้ขาย และสินค้าจะแสดงที่หน้านี้')));
      return;
    }

    const refresh = h('div', { class: 'pho-fresh' },
      h('span', null, 'ข้อมูล ณ ' + shown.at.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.'),
      h('button', { type: 'button', class: 'btn small', 'data-k': 'refresh', title: 'อ่านข้อมูลจากทะเบียนอีกครั้ง',
        onclick: async () => { await load({ fresh: true }); if (alive) toast('โหลดข้อมูลล่าสุดแล้ว'); } }, icon('refresh', 'sm'), 'รีเฟรช'));
    box.append(h('div', { class: 'pho-scope' },
      // a year the chosen company has no order in, and a company with no order in the chosen year, are shown paler
      seg('ปีรายงาน พ.ศ.', [[0, 'ทุกปี'], ...years.map((y) => [y, String(y),
        state.buyer && !d.years.some((r) => r.year === y) ? `${state.buyer} ไม่มีใบสั่งซื้อในปี ${y}` : ''])], state.year || 0, (v) => go({ year: Number(v) || null }), 'year'),
      seg('บริษัทผู้ซื้อ', [['', 'ทุกบริษัท'], ...[...new Set([...buyers, ...(state.buyer ? [state.buyer] : [])])].sort().map((b) => [b, b,
        state.year && !d.buyers.some((r) => r.buyer === b) ? `${b} ไม่มีใบสั่งซื้อในปี ${state.year}` : ''])], state.buyer, (v) => go({ buyer: v }), 'buyer'),
      refresh));

    if (!t.orders) {
      box.append(h('section', { class: 'card pho-empty' }, icon('search'), h('b', null, state.buyer ? `ไม่มีใบสั่งซื้อของ ${state.buyer} ใน${state.year ? when : 'รายงานเก่า'}` : `ไม่มีใบสั่งซื้อใน${when}`),
        h('span', null, 'เลือกปีหรือบริษัทอื่นด้านบน'),
        h('button', { type: 'button', class: 'btn', 'data-k': 'clear', onclick: () => go({ year: null, buyer: '' }) }, 'ดูทุกปี ทุกบริษัท')));
      if (focused) box.querySelector('[data-k="' + CSS.escape(focused) + '"]')?.focus({ preventScroll: true });
      return;
    }

    /* --- what the sums leave out: said before any number */
    const gaps = [
      c.noNet ? h('li', null, h('a', { href: register({ missing: 'net' }), 'data-k': 'gap-net' }, h('b', null, count(c.noNet)), ' ไม่มียอดสุทธิในรายงานเก่า'),
        ' — นับในจำนวนใบ แต่ไม่อยู่ในยอดเงินทุกตัวเลขของหน้านี้') : null,
      c.noDate ? h('li', null, h('a', { href: register({ missing: 'date' }), 'data-k': 'gap-date' }, h('b', null, count(c.noDate)), ' ไม่มีวันที่'),
        ' — จัดปีตามปีของรายงาน และไม่อยู่ในกราฟรายเดือน') : null,
    ].filter(Boolean);
    if (gaps.length) box.append(h('div', { class: 'pho-notice', role: 'note' }, icon('alert'),
      h('div', null, h('b', null, c.noNet ? 'ยอดเงินในหน้านี้ยังไม่ครบ' : 'ข้อมูลบางใบไม่ครบ'), h('span', null, ` · ${scopeWord} มี ${count(c.orders)}`),
        h('ul', null, gaps))));

    /* --- the answers */
    const cmp = yearCompare(d.years, state.year);
    const topVendor = d.vendors[0] || null;
    const net = t.net === null ? null : Number(t.net);
    const [bigN, bigUnit] = net === null ? ['ไม่มียอด', ''] : split(words(net));
    let cmpValue, cmpHint, cmpIcon = 'minus';
    if (!cmp || !cmp.comparable) {
      cmpValue = h('div', { class: 'kpi-value pho-answer-text' }, 'เทียบไม่ได้');
      cmpHint = !cmp || !cmp.cur ? `${who} ไม่มีใบสั่งซื้อในปีนี้`
        : !cmp.prior ? `ไม่มีรายงานของปี ${cmp.prevYear}` + (state.buyer ? ` สำหรับ ${state.buyer}` : '')
          : 'ปีใดปีหนึ่งไม่มียอดสุทธิให้เทียบ';
    } else {
      const [n, unit] = split(words(Math.abs(cmp.diff)));
      cmpIcon = cmp.diff > 0 ? 'trend-up' : cmp.diff < 0 ? 'trend-down' : 'minus';
      cmpValue = h('div', { class: 'kpi-value' }, cmp.diff === 0 ? 'เท่าเดิม'
        : [h('span', { class: 'pho-answer-lead' }, cmp.diff > 0 ? 'ซื้อมากขึ้น' : 'ซื้อน้อยลง'), ' ', n, h('small', null, unit)]);
      cmpHint = (cmp.percent === null || cmp.diff === 0 ? '' : `${cmp.diff > 0 ? '+' : '−'}${fmt.num(Math.abs(cmp.percent), 1)}% · `)
        + `${words(cmp.cur.net)} (${count(cmp.cur.orders)}) เทียบ ${words(cmp.prior.net)} (${count(cmp.prior.orders)})`
        + (cmp.partial ? ' · มีใบที่ไม่มียอด ตัวเลขนี้เทียบเฉพาะใบที่มียอด' : '');
    }
    const answers = h('div', { class: 'kpi-grid pho-answers' },
      h('a', { class: 'kpi pho-answer-main', href: register(), 'data-k': 'kpi-total' },
        h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon('money')), `${when} ซื้อไปแล้ว` + (state.buyer ? ` · ${state.buyer}` : '')),
        h('div', { class: 'kpi-value' }, bigN, bigUnit ? h('small', null, bigUnit) : null),
        h('div', { class: 'kpi-hint' }, net === null ? `ทั้ง ${count(c.orders)} ไม่มียอดสุทธิในรายงานเก่า`
          : `${exactBaht(net)} · จาก ${count(c.withNet)}ที่มียอด` + (c.noNet ? ` · ยังไม่รวมอีก ${count(c.noNet)}ที่ไม่มียอด` : ''))),
      h('a', { class: 'kpi', href: register(), 'data-k': 'kpi-orders' },
        h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon('cart')), 'จำนวนใบสั่งซื้อ'),
        h('div', { class: 'kpi-value' }, fmt.num(c.orders), h('small', null, 'ใบ')),
        h('div', { class: 'kpi-hint' }, `ผู้ขาย ${fmt.num(t.vendors)} ราย` + (net !== null && c.withNet ? ` · เฉลี่ยใบละ ${words(net / c.withNet)}` : ''))),
      h('div', { class: 'kpi' },
        h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon(cmpIcon)), cmp ? `ปี ${cmp.year} เทียบปี ${cmp.prevYear}` : 'เทียบกับปีก่อน'),
        cmpValue, h('div', { class: 'kpi-hint' }, cmpHint)),
      topVendor
        ? h('a', { class: 'kpi', href: register({ vendor_is: topVendor.vendor }), 'data-k': 'kpi-vendor' },
          h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon('truck')), 'ผู้ขายที่ซื้อมากที่สุด'),
          h('div', { class: 'kpi-value pho-answer-name' }, topVendor.vendor),
          h('div', { class: 'kpi-hint' }, `${words(topVendor.net)} จาก ${count(topVendor.orders)}`
            + (share(topVendor.net, net) === null ? '' : ` · ${percent(share(topVendor.net, net), topVendor.net)} ของยอด${when === 'ทุกปี' ? 'ทั้งหมด' : when}`)))
        : h('div', { class: 'kpi' },
          h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon('truck')), 'ผู้ขายที่ซื้อมากที่สุด'),
          h('div', { class: 'kpi-value pho-answer-text' }, 'ยังจัดอันดับไม่ได้'),
          h('div', { class: 'kpi-hint' }, 'ไม่มีใบที่ระบุทั้งผู้ขายและยอดสุทธิ')));

    /* --- chart 1: every report year (the selected company) */
    const peakYear = highest(d.years), lastYear = d.years.at(-1);
    const unitY = chartUnit(Math.max(0, ...d.years.map((y) => Number(y.net) || 0)));
    const maxY = Math.max(1, ...d.years.map((y) => Number(y.net) || 0));
    const hiYear = state.year || peakYear?.year;
    const picked = state.year ? d.years.find((y) => y.year === state.year) : null;
    const skipped = [];
    for (let y = d.years[0].year + 1; y < lastYear.year; y++) if (!d.years.some((r) => r.year === y)) skipped.push(y);
    const say1 = !peakYear ? `${who} ไม่มียอดสุทธิในรายงานเก่าทุกปี`
      : picked ? `ปี ${picked.year} ซื้อ ${picked.net === null ? 'ไม่มียอด' : words(picked.net)} จาก ${count(picked.orders)} · ปีที่ซื้อมากที่สุดคือ ${peakYear.year} (${words(peakYear.net)})`
        : `ปี ${peakYear.year} ซื้อมากที่สุด: ${words(peakYear.net)} จาก ${count(peakYear.orders)}`
          + (lastYear.year !== peakYear.year ? ` · ปีล่าสุด ${lastYear.year} ซื้อ ${lastYear.net === null ? 'ไม่มียอด' : words(lastYear.net)} จาก ${count(lastYear.orders)}` : '');
    const chart1 = card('years', `แต่ละปีซื้อไปเท่าไร${state.buyer ? ' · ' + state.buyer : ''}`, say1,
      h('div', { class: 'exec-body' },
        h('div', { class: 'exec-unit' }, 'หน่วย: ' + unitY.label + ' · ใต้ปีคือจำนวนใบ'),
        h('div', { class: 'mbars pho-years', role: 'list', style: `--n:${d.years.length}` }, d.years.map((y) => h('a', {
          class: 'mbar' + (y.year === hiYear ? ' hi' : ''), role: 'listitem', href: historyHref({ year: y.year, buyer: state.buyer }), 'data-k': 'year-bar-' + y.year,
          title: `ปี ${y.year}: ${y.net === null ? 'ไม่มียอดสุทธิ' : exactBaht(y.net)} · ${count(y.orders)}` + (y.no_net ? ` (ไม่มียอด ${count(y.no_net)})` : ''),
        },
        h('span', { class: 'mbar-val' }, y.net === null ? '—' : unitY.text(Number(y.net))),
        h('span', { class: 'mbar-track', 'aria-hidden': 'true', style: `--p:${(Math.max(0, Number(y.net) || 0) / maxY * 100).toFixed(2)}` }, h('i')),
        h('span', { class: 'mbar-name' }, String(y.year), h('small', null, count(y.orders))),
        h('span', { class: 'sr-only' }, 'เปิดรายการของปีนี้ในทะเบียน'))))),
      note('กดที่แท่งเพื่อเปิดรายการของปีนั้นในทะเบียน · ปีคือปีของรายงานเก่า'
        + (skipped.length ? ` · ไม่มีรายงานปี ${skipped.join(', ')}` : '')
        + (d.years.some((y) => y.no_net) ? ' · ยอดเงินไม่รวมใบที่ไม่มียอดสุทธิ' : '')));

    /* --- chart 2: who bought (the selected year) */
    const allBuyers = d.buyers.reduce((n, r) => n + (Number(r.net) || 0), 0);
    const buyerRows = d.buyers.map((b) => ({
      k: 'buyer-bar-' + b.buyer, name: b.buyer, value: Number(b.net) || 0, text: b.net === null ? 'ไม่มียอด' : words(b.net),
      sub: count(b.orders) + (share(b.net, allBuyers) === null ? '' : ' · ' + percent(share(b.net, allBuyers), b.net)),
      href: historyHref({ year: state.year, buyer: b.buyer }) }));
    const topBuyer = d.buyers[0];
    const ofWhen = 'ของ' + (when === 'ทุกปี' ? 'ทุกปีรวมกัน' : when);
    // the chosen company first: the chart keeps every company, so the sentence says where the chosen one stands
    const mine = state.buyer ? d.buyers.find((b) => b.buyer === state.buyer) : null;
    const say2 = !topBuyer || topBuyer.net === null ? `${when} ไม่มียอดสุทธิให้แบ่งตามบริษัท`
      : d.buyers.length === 1 ? `${when} มีบริษัทเดียวที่ซื้อ: ${topBuyer.buyer} ${words(topBuyer.net)}`
        : mine && mine !== topBuyer && mine.net !== null
          ? `${mine.buyer} ซื้อ ${words(mine.net)} หรือ ${percent(share(mine.net, allBuyers), mine.net)} ${ofWhen} (อันดับ ${d.buyers.indexOf(mine) + 1} จาก ${d.buyers.length} บริษัท) · มากที่สุดคือ ${topBuyer.buyer} ${words(topBuyer.net)}`
          : `${topBuyer.buyer} ซื้อมากที่สุด: ${words(topBuyer.net)} หรือ ${percent(share(topBuyer.net, allBuyers), topBuyer.net)} ${ofWhen}`;
    const chart2 = card('buyers', `บริษัทไหนซื้อเท่าไร${state.year ? ' · ปี ' + state.year : ''}`, say2,
      bars(buyerRows, 'เปิดรายการของบริษัทนี้ในทะเบียน', mine ? d.buyers.indexOf(mine) : 0),
      note('กดที่บริษัทเพื่อเปิดรายการในทะเบียน · เปอร์เซ็นต์คิดจากยอดสุทธิของทุกบริษัท' + (state.year ? `ในปี ${state.year}` : '')));

    /* --- chart 3: the months of the selected year */
    let chart3 = null;
    if (state.year && d.months) {
      const series = monthSeries(d.months), peakMonth = highest(d.months);
      const unitM = chartUnit(Math.max(0, ...d.months.map((m) => Number(m.net) || 0)));
      const maxM = Math.max(1, ...d.months.map((m) => Number(m.net) || 0));
      const say3 = !d.months.length ? `ปี ${state.year} ไม่มีใบที่ระบุวันที่ จึงแยกเดือนไม่ได้`
        : !peakMonth ? `ปี ${state.year} ไม่มียอดสุทธิให้แยกรายเดือน`
          : `${months[peakMonth.month - 1]} ซื้อมากที่สุด: ${words(peakMonth.net)} จาก ${count(peakMonth.orders)}`;
      chart3 = card('months', `ปี ${state.year} เดือนไหนซื้อมาก`, say3,
        h('div', { class: 'exec-body' },
          h('div', { class: 'exec-unit' }, 'หน่วย: ' + unitM.label),
          h('div', { class: 'mbars', role: 'list' }, series.map((m, i) => h('div', {
            class: 'mbar' + (m && peakMonth && m.month === peakMonth.month ? ' hi' : '') + (m ? '' : ' future'), role: 'listitem',
            title: m ? `${months[i]}: ${m.net === null ? 'ไม่มียอดสุทธิ' : exactBaht(m.net)} · ${count(m.orders)}` : `${months[i]}: ไม่มีใบสั่งซื้อ`,
          },
          h('span', { class: 'mbar-val' }, !m ? '' : m.net === null ? '—' : unitM.text(Number(m.net))),
          h('span', { class: 'mbar-track', 'aria-hidden': 'true', style: `--p:${(Math.max(0, Number(m?.net) || 0) / maxM * 100).toFixed(2)}` }, h('i')),
          h('span', { class: 'mbar-name' }, months[i]))))),
        note('เดือนตามวันที่ในใบสั่งซื้อ' + (c.noDate ? ` · ไม่รวม ${count(c.noDate)}ที่ไม่มีวันที่` : '') + ' · เดือนที่ว่างคือไม่มีใบสั่งซื้อ'));
    }

    /* --- chart 4: vendors */
    const byValue = state.vendorBy === 'value';
    const vendorList = byValue ? d.vendors : d.vendors_by_orders;
    const vendorRows = vendorList.map((v) => ({
      k: 'vendor-bar-' + v.vendor, name: v.vendor, value: byValue ? Number(v.net) || 0 : v.orders,
      text: byValue ? words(v.net) : count(v.orders), sub: byValue ? count(v.orders) : v.net === null ? 'ไม่มียอด' : words(v.net),
      href: register({ vendor_is: v.vendor }) }));
    const v0 = vendorList[0];
    const say4 = !v0 ? (byValue ? 'ไม่มีใบที่ระบุทั้งผู้ขายและยอดสุทธิ' : 'ไม่มีใบที่ระบุผู้ขาย')
      : byValue ? `“${v0.vendor}” คือผู้ขายที่ซื้อมากที่สุด: ${words(v0.net)} จาก ${count(v0.orders)}`
        + (share(v0.net, net) === null ? '' : ` (${percent(share(v0.net, net), v0.net)} ของยอดที่เลือก)`)
        : `“${v0.vendor}” คือผู้ขายที่สั่งซื้อบ่อยที่สุด: ${count(v0.orders)}` + (v0.net === null ? '' : ` รวม ${words(v0.net)}`);
    const chart4 = card('vendors', 'ซื้อจากผู้ขายรายไหนมากที่สุด', say4,
      toggle('จัดอันดับผู้ขายตาม', [['value', 'มูลค่าสูงสุด'], ['orders', 'จำนวนใบมากที่สุด']], state.vendorBy, (v) => { state.vendorBy = v; draw(); }, 'vendor-by'),
      vendorRows.length ? bars(vendorRows, 'เปิดรายการของผู้ขายนี้ในทะเบียน') : null,
      note(`แสดง ${vendorRows.length} อันดับแรกจากผู้ขาย ${fmt.num(t.vendors)} ราย` + (t.no_vendor ? ` · ${count(t.no_vendor)}ไม่ระบุผู้ขาย` : '')
        + ' · ชื่อผู้ขายนับตามที่พิมพ์ในรายงานเก่า ชื่อที่สะกดต่างกันนับแยกกัน'));

    /* --- chart 5: items */
    const byOrders = state.itemBy === 'orders';
    const itemList = byOrders ? d.items_by_orders : d.items_by_value;
    const itemRows = itemList.map((it) => ({
      k: 'item-bar-' + it.name, name: it.name, value: byOrders ? it.orders : Number(it.amount) || 0,
      text: byOrders ? count(it.orders) : words(it.amount), sub: byOrders ? (it.amount === null ? 'ไม่มีจำนวนเงิน' : words(it.amount)) : count(it.orders),
      href: register({ item_is: it.name }) }));
    const i0 = itemList[0], il = d.item_lines;
    const say5 = !i0 ? 'ไม่มีรายการสินค้าในใบที่เลือก'
      : byOrders ? `“${i0.name}” ถูกสั่งซื้อบ่อยที่สุด: อยู่ในใบสั่งซื้อ ${count(i0.orders)}` + (i0.amount === null ? '' : ` รวม ${words(i0.amount)}`)
        : `“${i0.name}” มีมูลค่าสูงที่สุด: ${words(i0.amount)} จาก ${count(i0.orders)}`;
    const chart5 = card('items', 'สินค้าอะไรซื้อบ่อย อะไรมูลค่าสูง', say5,
      toggle('จัดอันดับสินค้าตาม', [['orders', 'ซื้อบ่อยที่สุด'], ['value', 'มูลค่าสูงสุด']], state.itemBy, (v) => { state.itemBy = v; draw(); }, 'item-by'),
      itemRows.length ? bars(itemRows, 'เปิดใบสั่งซื้อที่มีสินค้านี้ในทะเบียน') : null,
      note(`แสดง ${itemRows.length} อันดับแรกจากชื่อสินค้า ${fmt.num(il.names)} ชื่อ · มูลค่าสินค้าคือจำนวนเงินตามบรรทัดรายการ (ก่อนภาษีและส่วนลดท้ายใบ) จึงไม่เท่ายอดสุทธิของใบ`
        + (il.no_amount ? ` · ${fmt.num(il.no_amount)} จาก ${fmt.num(il.lines)} บรรทัดไม่มีจำนวนเงิน` : '')
        + ' · ชื่อที่สะกดต่างกันนับแยกกัน'));

    box.append(h('div', { class: 'pho-body' }, answers,
      h('div', { class: 'pho-charts' }, chart1, chart2, chart3, chart4, chart5),
      h('div', { class: 'pho-links' },
        h('a', { class: 'btn', href: register(), 'data-k': 'open-register' }, icon('search', 'sm'), `เปิดทะเบียนประวัติ (${scopeWord})`),
        routeAllowed(me, 'quotation-purchase/domestic') ? h('a', { class: 'btn', href: '#/quotation-purchase/domestic' }, icon('cart', 'sm'), 'ใบสั่งซื้อปัจจุบัน (ในประเทศ)') : null,
        routeAllowed(me, 'quotation-purchase/receive') ? h('a', { class: 'btn', href: '#/quotation-purchase/receive/waiting/year/all' }, icon('inbox', 'sm'), 'รายการรอรับของ') : null)));
    if (focused) box.querySelector('[data-k="' + CSS.escape(focused) + '"]')?.focus({ preventScroll: true });
  }

  // an old or hand-written address is replaced by the one this view really has (e.g. after the redirect from "ภาพรวมจัดซื้อ")
  if (location.hash.startsWith('#/' + HISTORY_OVERVIEW_ROUTE) && location.hash !== overviewHref(state.year, state.buyer))
    history.replaceState(history.state, '', overviewHref(state.year, state.buyer));
  load();
  return () => { alive = false; revision++; };
}
