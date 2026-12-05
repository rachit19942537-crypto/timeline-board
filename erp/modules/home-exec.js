import { periodRoute } from '../overview-period.js';
// Executive view of the home page: a period switch, numbers compared with the period before,
// and at most five charts that each answer one plain question with a sentence computed from the data.
// - Numbers and sentences come from erp/exec-data.js (pure functions, checked by hand); this file only reads rows and draws.
// - Charts are plain HTML bars with the value written beside each bar: no legend to decode, readable on a phone and on paper.
// - A block loads only when its menu is visible. Every block loads and fails on its own.
import { h, icon, fmt, dbError } from '../core.js';
import { context, documentDate, dateKey, amount, poBaht } from '../chart-data.js';
import * as X from '../exec-data.js';
import { exactRow, barTips } from '../charts.js';

const PERIOD_KEY = 'erp-home-period';
const KINDS = [['month', 'เดือนนี้'], ['year', 'ปีนี้'], ['lastyear', 'ปีก่อน']];
const PO_WAITING = ['issued', 'sent', 'ordered', 'partial'];

/* ---------- rows: each table is read once per page view, on first use */
function sources(today) {
  const env = context({ today });
  const memo = new Map();
  const once = (key, run) => () => { if (!memo.has(key)) memo.set(key, run()); return memo.get(key); };
  const num = (v) => amount(v) ?? 0;
  return {
    // drafts, cancelled and deleted quotations are not "offered" money
    quotes: once('quotes', async () => (await env.rows('erp_quotations', 'doc_date,date_label,total',
      (q) => q.is('deleted_at', null).not('status', 'in', '(draft,cancelled)'))).map((r) => ({ d: documentDate(r), v: num(r.total) }))),
    invoices: once('invoices', () => env.rows('erp_invoices', 'doc_date,due_date,total,paid_amount,status', (q) => q.in('status', ['issued', 'partial', 'paid']))),
    receipts: once('receipts', async () => (await env.rows('erp_receipts', 'doc_date,amount')).map((r) => ({ d: r.doc_date, v: num(r.amount) }))),
    expenses: once('expenses', async () => X.paidExpenseRows(await env.rows('erp_expenses', 'paid,paid_date,amount,vat_amount', q => q.eq('paid', true).not('paid_date', 'is', null)))),
    orders: once('orders', async () => (await env.rows('erp_purchase_orders', 'status,total,currency,exchange_rate,expected_date,purchase_type',
      (q) => q.is('deleted_at', null).in('status', PO_WAITING))).map((r) => ({ status: r.status, baht: poBaht(r), due: r.expected_date || null, type: r.purchase_type || '' }))),
    jobs: once('jobs', async () => (await env.rows('erp_cost_reports', 'job_name,cost_date,net')).map((r) => ({ d: dateKey(r.cost_date), name: r.job_name, net: amount(r.net) }))),
  };
}

/* ---------- small pieces */
const splitMoney = (baht) => { const t = X.plainMoney(baht); const i = t.indexOf(' '); return [t.slice(0, i), t.slice(i + 1)]; };
const exact = (baht) => fmt.money(baht) + ' บาท';
const trendIcon = (dir) => icon(dir === 'up' || dir === 'new' ? 'trend-up' : dir === 'down' ? 'trend-down' : 'minus');

/** Horizontal bars: name, bar, value. values may be negative (drawn as a loss). */
function hbars(labels, values, { text, sub, hi = -1, tone = '', full }) {
  const max = Math.max(...values.map((v) => Math.abs(v)), 0) || 1;
  const list = h('div', { class: 'hbars', role: 'list' }, labels.map((name, i) => {
    const v = values[i] || 0;
    const pct = v ? Math.max((Math.abs(v) / max) * 100, 1.5) : 0;
    const row = h('div', { class: 'hbar' + (i === hi ? ' hi' : '') + (v < 0 ? ' neg' : '') + (i === hi && tone ? ' ' + tone : ''), role: 'listitem' },
      h('span', { class: 'hbar-name' }, name),
      h('span', { class: 'hbar-track', 'aria-hidden': 'true' }, h('i', { style: `width:${pct.toFixed(2)}%` })),
      h('span', { class: 'hbar-val' }, (v < 0 ? 'ขาดทุน ' : '') + text(Math.abs(v)), sub && sub(i) ? h('small', null, sub(i)) : null));
    // money bars are rounded: the full amount opens from the row by hover, tap or keyboard
    return full && v ? exactRow(row, [name, (v < 0 ? 'ขาดทุน ' : '') + full(Math.abs(v)), sub && sub(i)].filter(Boolean).join(' · ')) : row;
  }));
  return full ? barTips(list) : list;
}

/** Twelve months: columns on a wide card, rows on a narrow one (the CSS decides; the markup is the same). */
function mbars(labels, values, { text, hi = -1, future = [] }) {
  const max = Math.max(...values, 0) || 1;
  return barTips(h('div', { class: 'mbars', role: 'list' }, labels.map((name, i) => {
    const v = values[i] || 0;
    const pct = v ? Math.max((v / max) * 100, 1.5) : 0;
    const shown = future[i] ? '' : v ? text(v).replace('น้อยกว่า ', '<') : '–';
    const row = h('div', { class: 'mbar' + (i === hi ? ' hi' : '') + (future[i] ? ' future' : ''), role: 'listitem', title: future[i] ? `${name}: ยังไม่ถึง` : null },
      h('span', { class: 'mbar-val' }, shown),
      h('span', { class: 'mbar-track', 'aria-hidden': 'true', style: `--p:${pct.toFixed(2)}` }, h('i')),
      h('span', { class: 'mbar-name' }, name));
    return future[i] || !v ? row : exactRow(row, `${name} · ${exact(v)}`);   // a zero is already exact: no tab stop for it
  })));
}

const executiveMenus = {
  quotation: 'quotation/quotes',
  invoices: 'finance/invoices',
  receipts: 'finance/receipts',
  expenses: 'finance/expenses',
  purchase: 'quotation-purchase/receive',
  cost: 'cost/history',
};
export const hasExecMenu = (visible) => Object.values(executiveMenus).some(visible);

/* ---------- the view */
/**
 * Draws the executive view into el. opts: { today: 'YYYY-MM-DD', visible(route) }.
 * → cleanup function (stops late answers from drawing into a page that is gone).
 */
export function mountExec(el, { today, visible }) {
  const show = Object.fromEntries(Object.entries(executiveMenus).map(([key, route]) => [key, visible(route)]));
  if (!Object.values(show).some(Boolean)) return () => {};
  let alive = true;
  let src = sources(today);
  const thisYear = Number(today.slice(0, 4));
  let kind = 'month', pickYear = null;
  try {
    const saved = JSON.parse(localStorage.getItem(PERIOD_KEY) || 'null');
    if (saved && ['month', 'year', 'lastyear', 'pick'].includes(saved.kind)) { kind = saved.kind; pickYear = Number.isInteger(saved.year) ? saved.year : null; }
    if (kind === 'pick' && !(pickYear < thisYear - 1)) kind = 'month';
  } catch {}

  /* --- period switch: one choice for the numbers and the charts */
  const segButtons = KINDS.map(([k, label]) => h('button', { type: 'button', class: 'seg-btn', 'data-kind': k, onclick: () => choose(k, null) }, label));
  const yearSel = h('select', { class: 'input seg-year', 'aria-label': 'เลือกปีอื่น', onchange: () => { if (yearSel.value) choose('pick', Number(yearSel.value)); } },
    h('option', { value: '' }, 'เลือกปี…'));
  yearSel.hidden = true;
  // Older years are offered only when the data has them (this year and last year have their own buttons).
  async function fillYears() {
    const lists = await Promise.allSettled([show.quotation && src.quotes(), show.invoices && src.invoices(), show.receipts && src.receipts(),
      show.expenses && src.expenses(), show.cost && src.jobs()]);
    if (!alive) return;
    const years = new Set(kind === 'pick' && pickYear ? [pickYear] : []);
    for (const r of lists) if (r.status === 'fulfilled' && Array.isArray(r.value))
      for (const row of r.value) { const y = Number(String(row.d || row.doc_date || '').slice(0, 4)); if (y > 1990 && y < thisYear - 1) years.add(y); }
    const list = [...years].sort((a, b) => b - a);
    yearSel.replaceChildren(h('option', { value: '' }, 'เลือกปี…'), ...list.map((y) => h('option', { value: String(y) }, `ปี ${y + 543}`)));
    yearSel.hidden = !list.length;
    yearSel.value = kind === 'pick' ? String(pickYear) : '';
  }
  const now = h('span', { class: 'exec-period-now', role: 'status' });
  const kpiHost = h('div', { class: 'kpi-grid exec-kpis' });
  const grid = h('div', { class: 'exec-grid' });
  const questions = h('div', { class: 'section-head' }, h('h3', null, 'คำถามที่ผู้บริหารถามบ่อย'), h('span', { class: 'note' }, 'ประโยคใต้หัวข้อคือคำตอบ กราฟช่วยให้เห็นภาพ'));
  el.append(
    h('div', { class: 'exec-period', role: 'group', 'aria-label': 'ช่วงเวลาที่แสดง' },
      h('span', { class: 'exec-period-label' }, 'ดูตัวเลขของ'), h('div', { class: 'seg' }, segButtons), yearSel, now),
    kpiHost,
    questions,
    grid);

  function choose(k, year) {
    kind = k; pickYear = year;
    try { localStorage.setItem(PERIOD_KEY, JSON.stringify({ kind, year: pickYear })); } catch {}
    draw();
  }
  const failed = (e) => h('div', { class: 'empty small' }, h('div', null, 'โหลดข้อมูลส่วนนี้ไม่สำเร็จ'), h('div', { class: 'dim' }, dbError(e)),
    h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn small', type: 'button', onclick: () => { src = sources(today); draw(); } }, 'ลองใหม่')));

  /* --- one number with its comparison */
  function kpi({ label, ico, to, unit, hint, load }, period) {
    const value = h('div', { class: 'kpi-value' }, h('span', { class: 'skeleton', style: 'display:inline-block;width:96px;height:24px' }));
    const delta = h('div', { class: 'kpi-delta' }, ' ');
    const note = h('div', { class: 'kpi-hint' }, hint);
    const card = h('a', { class: 'kpi', dataset: { metric: ico }, href: '#/' + periodRoute(to, period) }, h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon(ico)), h('span', null, label)), value, delta, note);
    load(period).then(({ sum, cmp }) => {
      if (!alive || !card.isConnected) return;
      const [n, u] = splitMoney(sum.baht);
      value.replaceChildren(n, h('small', null, u));
      value.title = exact(sum.baht);
      delta.className = 'kpi-delta ' + (cmp.tone || 'flat');
      delta.replaceChildren(...[cmp.dir === 'none' ? null : trendIcon(cmp.dir), h('span', null, cmp.text), cmp.word ? h('b', null, cmp.word) : null].filter(Boolean));
      note.textContent = `${X.count(sum.count)} ${unit} · ${hint}`;
    }).catch((e) => {
      if (!alive || !card.isConnected) return;
      console.warn('home: ' + label, e);
      value.textContent = '—';
      delta.textContent = '';
      note.textContent = 'โหลดไม่สำเร็จ: ' + dbError(e);
    });
    return card;
  }
  const pair = (rows, period, mode) => {
    const sum = X.sumRange(rows, period.from, period.to), prev = X.sumRange(rows, period.prevFrom, period.prevTo);
    return { sum, cmp: X.compare(sum.baht, prev.baht, period.prevPhrase, mode) };
  };
  const invoicedRows = async () => (await src.invoices()).map((r) => ({ d: r.doc_date, v: amount(r.total) ?? 0 }));

  /* --- one question, one sentence, one chart */
  function card({ q, how, list, more, emptyText, load, area, symbol }, period) {
    const say = h('p', { class: 'exec-say' }, h('span', { class: 'skeleton', style: 'display:inline-block;width:70%;height:18px' }));
    const body = h('div', { class: 'exec-body', 'aria-busy': 'true' });
    const foot = h('div', { class: 'exec-foot' },
      h('a', { class: 'exec-link', href: '#/' + list[1] }, list[0], icon('arrow')),
      more && visible(more[1]) ? h('a', { class: 'exec-link quiet', href: '#/' + more[1] }, more[0]) : null,
      h('details', { class: 'exec-how' }, h('summary', null, 'อ่านกราฟนี้อย่างไร'), h('p', null, how)));
    const box = h('section', { class: 'card exec-card', dataset: { area } },
      h('h3', { class: 'exec-q' }, h('span', { class: 'question-symbol', 'aria-hidden': 'true' }, icon(symbol)), q), say, body, foot);
    load(period).then((res) => {
      if (!alive || !box.isConnected) return;
      body.setAttribute('aria-busy', 'false');
      say.textContent = res.story.say;
      say.className = 'exec-say' + (res.story.tone ? ' ' + res.story.tone : '');
      if (res.story.empty) { body.replaceChildren(h('div', { class: 'exec-empty' }, icon('chart'), h('span', null, emptyText))); return; }
      body.replaceChildren(...[
        res.unit ? h('div', { class: 'exec-unit' }, 'หน่วย: ' + res.unit) : null,
        res.chart,
        res.story.note ? h('p', { class: 'exec-note' }, icon('info'), h('span', null, res.story.note)) : null,
        res.story.more ? h('p', { class: 'exec-note' }, h('span', null, res.story.more)) : null,
      ].filter(Boolean));
    }).catch((e) => {
      if (!alive || !box.isConnected) return;
      console.warn('home: ' + q, e);
      body.setAttribute('aria-busy', 'false');
      say.textContent = '';
      body.replaceChildren(failed(e));
    });
    return box;
  }

  function draw() {
    const period = X.makePeriod(kind, today, pickYear);
    for (const b of segButtons) { const on = b.dataset.kind === kind; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    yearSel.value = kind === 'pick' ? String(period.year) : '';
    yearSel.classList.toggle('on', kind === 'pick');
    now.textContent = `${period.label} · เทียบกับ${period.prevPhrase}`;

    const kpis = [];
    if (show.quotation) kpis.push(kpi({ label: 'เสนอราคา', ico: 'quote', to: 'quotation/quotes', unit: 'ใบ', hint: 'ไม่นับฉบับร่างและที่ยกเลิก', load: async (p) => pair(await src.quotes(), p) }, period));
    if (show.invoices) kpis.push(kpi({ label: 'วางบิลลูกค้า', ico: 'money', to: 'finance/invoices', unit: 'ใบ', hint: 'ใบแจ้งหนี้ที่ออกแล้ว รวม VAT', load: async (p) => pair(await invoicedRows(), p) }, period));
    if (show.receipts) kpis.push(kpi({ label: 'รับเงินแล้ว', ico: 'check', to: 'finance/receipts/history', unit: 'รายการ', hint: 'เงินที่ได้รับจริง', load: async (p) => pair(await src.receipts(), p) }, period));
    if (show.expenses) kpis.push(kpi({ label: 'จ่ายค่าใช้จ่าย', ico: 'cart', to: 'finance/expenses', unit: 'รายการ', hint: 'จ่ายเงินจริงตามวันที่จ่าย รวม VAT', load: async (p) => pair(await src.expenses(), p, 'expense') }, period));
    kpiHost.replaceChildren(...kpis);
    kpiHost.hidden = !kpis.length;

    const cards = [];
    if (show.quotation) cards.push(card({
      area: 'quotation', symbol: 'quote',
      q: 'เสนอราคาไปเท่าไรในแต่ละเดือน',
      how: 'แต่ละแท่งคือยอดเสนอราคารวมของหนึ่งเดือน แท่งยาวคือเดือนที่เสนอราคามาก แท่งสีเข้มคือเดือนที่ควรดู ตัวเลขที่กำกับคือยอดของเดือนนั้น',
      list: ['ดูรายการที่เสนอราคาในช่วงนี้', periodRoute('quotation/quotes', period)], more: ['ดูรายละเอียด', `quotation/dashboard/year/${period.year}`],
      emptyText: 'ยังไม่มีใบเสนอราคาในช่วง 12 เดือนนี้ เมื่อสร้างใบเสนอราคาแล้ว กราฟจะแสดงที่นี่',
      load: async (p) => {
        const story = X.quoteStory(await src.quotes(), p, today);
        const unit = X.chartUnit(Math.max(...story.values, 0));
        return { story, unit: unit.label, chart: mbars(story.labels, story.values, { text: unit.text, hi: story.hi, future: story.future }) };
      },
    }, period));
    if (show.invoices && show.receipts && show.expenses) {
      cards.push(card({
        area: 'finance', symbol: 'trend-up',
        q: 'เงินเข้าและเงินออกเป็นอย่างไร',
        how: 'แท่งยาวคือยอดมาก เทียบแท่ง “รับเงินแล้ว” กับ “จ่ายค่าใช้จ่าย” เพื่อดูว่าเงินเข้ามากกว่าเงินออกหรือไม่ ค่าใช้จ่ายนับเฉพาะที่จ่ายแล้วตามวันที่จ่าย รวม VAT ไม่รวมยอดใบสั่งซื้อ',
        list: ['ดูรายการรับเงินในช่วงนี้', periodRoute('finance/receipts/history', period)], more: ['ดูรายการจ่ายในช่วงนี้', periodRoute('finance/expenses', period)],
        emptyText: 'ช่วงนี้ยังไม่มีใบแจ้งหนี้ การรับเงิน หรือค่าใช้จ่าย เมื่อบันทึกแล้ว กราฟจะแสดงที่นี่',
        load: async (p) => {
          const story = X.cashStory(await invoicedRows(), await src.receipts(), await src.expenses(), p);
          const unit = X.chartUnit(Math.max(...story.values, 0));
          return { story, unit: unit.label, chart: hbars(story.labels, story.values, { text: unit.text, full: exact, hi: story.hi, sub: (i) => `${X.count(story.counts[i])} รายการ` }) };
        },
      }, period));
    }
    if (show.receipts) {
      cards.push(card({
        area: 'finance', symbol: 'money',
        q: 'ลูกค้าค้างจ่ายเท่าไร และค้างนานแค่ไหน',
        how: 'แต่ละแท่งคือยอดที่ลูกค้ายังไม่จ่าย แยกตามจำนวนวันที่เลยกำหนดชำระ ใบที่ไม่กำหนดวันครบแสดงแยกออกมาและไม่นับว่าเกินกำหนด ตัวเลขนี้เป็นยอด ณ วันนี้ ไม่ขึ้นกับช่วงเวลาที่เลือก',
        list: ['ดูรายการลูกหนี้ค้างชำระ', 'finance/receipts/outstanding'], more: null,
        emptyText: 'เมื่อออกใบแจ้งหนี้แล้วลูกค้ายังไม่จ่าย ยอดค้างจะแสดงที่นี่ แยกตามจำนวนวันที่เลยกำหนด',
        load: async () => {
          const story = X.agingStory((await src.invoices()).filter((r) => r.status !== 'paid')
            .map((r) => ({ due: r.due_date, out: (X.satang(r.total) - X.satang(r.paid_amount)) / 100 })), today);
          const unit = X.chartUnit(Math.max(...story.values, 0));
          return { story, unit: unit.label, chart: hbars(story.labels, story.values, { text: unit.text, full: exact, hi: story.hi, tone: story.hi === 4 ? 'danger' : 'warn', sub: (i) => (story.counts[i] ? `${X.count(story.counts[i])} ใบ` : '') }) };
        },
      }, period));
    }
    if (show.purchase) cards.push(card({
      area: 'purchase', symbol: 'cart',
      q: 'ใบสั่งซื้อที่ยังรอของมีกี่ใบ',
      how: 'แต่ละแท่งคือจำนวนใบสั่งซื้อที่ยังรับของไม่ครบ แยกตามขั้นตอนที่ค้างอยู่ ตัวเลขนี้เป็นสถานะ ณ วันนี้ ไม่ขึ้นกับช่วงเวลาที่เลือก',
      list: ['ดูรายการรอรับของ', 'quotation-purchase/receive/waiting/year/all'], more: ['ดูรายละเอียด', 'quotation-purchase/dashboard'],
      emptyText: 'เมื่อออกใบสั่งซื้อแล้ว ใบที่ยังรับของไม่ครบจะแสดงที่นี่',
      load: async () => {
        const story = X.poStory(await src.orders(), today);
        return { story, unit: '', chart: hbars(story.labels, story.values, { text: (v) => `${X.count(v)} ใบ`, hi: story.hi, sub: (i) => story.subs[i] }) };
      },
    }, period));
    if (show.cost) cards.push(card({
      area: 'cost', symbol: 'calculator',
      q: 'กำไรแต่ละงานเป็นอย่างไร',
      how: 'แต่ละแท่งคือกำไรสุทธิของหนึ่งงานที่บันทึกไว้ในหน้าคิดต้นทุนนำเข้า แท่งยาวคือกำไรมาก แท่งสีแดงคืองานที่ขาดทุน',
      list: ['ดูงานที่คิดต้นทุนในช่วงนี้', periodRoute('cost/history', period)], more: null,
      emptyText: 'ช่วงนี้ยังไม่มีงานที่บันทึกต้นทุน บันทึกงานในหน้า คิดต้นทุนนำเข้า แล้วกำไรของแต่ละงานจะแสดงที่นี่',
      load: async (p) => {
        const story = X.jobStory(await src.jobs(), p);
        const unit = X.chartUnit(Math.max(...story.values.map((v) => Math.abs(v)), 0));
        return { story, unit: unit.label, chart: hbars(story.labels, story.values, { text: unit.text, full: exact, hi: story.hi }) };
      },
    }, period));
    questions.hidden = !cards.length;
    grid.hidden = !cards.length;
    grid.replaceChildren(...cards);
  }
  draw();
  fillYears();
  return () => { alive = false; };
}
